import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import type { PromesaFirma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { memoryCache } from "@/lib/cache";
import { normalizePhone } from "@/lib/phone";
import { PromesaPDF } from "@/components/pdf/PromesaPDF";
import { datosPromesaDeLaFicha, rutConPuntos, type DatosPromesa } from "./datos";
import { plantillaDelProyecto, type Bloque } from "./plantillas";
import {
  VENDEDORAS_RESERVA,
  armarContratoReserva,
  avisosReserva,
  faltantesReserva,
  planDeLaFicha,
} from "./reserva";
import {
  FirmaTuDocuError,
  buscarPorReferencia,
  crearDocumento,
  descargarArchivo,
  esAmbienteDePruebas,
  firmaTuDocuConfigurado,
  type FtdDocumento,
  type FtdNuevoFirmante,
} from "@/lib/firmatudocu";
import { TRAMITE_POR_DEFECTO, nombreTramite, type TramiteNotarial } from "@/lib/tramiteNotarial";

/**
 * Documentos que se firman con FirmaTuDocu desde la ficha, en este orden:
 *   1. "reserva": el contrato de reserva, apenas el cliente paga la reserva.
 *   2. "promesa": la promesa de compraventa. Solo se puede enviar con la
 *      reserva ya firmada por todos, y sale sola cuando eso pasa.
 * Los dos viven en pagos.promesa_firmas (columna tipo, migracion 17).
 */
export type TipoFirma = "reserva" | "promesa";

const NOMBRE: Record<TipoFirma, { corto: string; largo: string }> = {
  reserva: { corto: "Contrato de reserva", largo: "Contrato de reserva" },
  promesa: { corto: "Promesa", largo: "Promesa de compraventa" },
};

/**
 * Estados que bloquean un envio nuevo del mismo tipo en la misma ficha y
 * ambiente: sigue en curso o ya quedo firmado. Solo CANCELADO y ERROR dejan
 * volver a enviar. La base lo asegura con uq_firmas_una_por_ficha_y_tipo.
 */
export const ESTADOS_ACTIVOS = ["PREPARANDO", "EN_FIRMA", "EN_NOTARIA", "COMPLETADO"];

/** Firmado por todas las partes (la notaria ya no cambia lo firmado). */
const FIRMADO_POR_TODOS = ["EN_NOTARIA", "COMPLETADO"];

export interface FirmanteVista {
  nombre: string;
  rol: string;
  email: string;
}

export interface DocumentoGenerado {
  tipo: TipoFirma;
  pdf: Buffer;
  datos: DatosPromesa;
  /** Nombre de la plantilla, para mostrar en la ficha. */
  plantilla: string;
  faltantes: string[];
  avisos: string[];
  titulo: string;
  firmantes: FtdNuevoFirmante[];
}

function entornoActual(): "pruebas" | "produccion" {
  return esAmbienteDePruebas() ? "pruebas" : "produccion";
}

/**
 * Los firmantes van siempre a sus correos de verdad: el comprador al de su
 * ficha y la inmobiliaria a inmobiliaria@aliminspa.cl, tambien en pruebas
 * (decidido por el usuario el 04-12-2026). Por eso en pruebas se usa solo un
 * cliente de prueba. Lo unico que se omite en pruebas es el celular.
 * La inmobiliaria firma al final, cuando ya firmaron los compradores.
 */
function armarFirmantes(
  datos: DatosPromesa,
  rolComprador: string,
  inmobiliaria: FtdNuevoFirmante,
  enPruebas: boolean,
): FtdNuevoFirmante[] {
  const compradores: FtdNuevoFirmante[] = datos.compradores.map((c) => {
    const tel = normalizePhone(c.celular);
    return {
      nombre: c.nombre,
      rut: (c.rut && rutConPuntos(c.rut)) || c.rut || "",
      email: c.email || "",
      ...(!enPruebas && tel.ok ? { celular: `+${tel.e164}` } : {}),
      rol: rolComprador,
    };
  });
  return [...compradores, inmobiliaria];
}

async function pdfDe(bloques: Bloque[], titulo: string, enPruebas: boolean): Promise<Buffer> {
  const aviso = enPruebas ? "DOCUMENTO DE PRUEBA — SIN VALOR LEGAL" : null;
  return renderToBuffer(React.createElement(PromesaPDF, { bloques, aviso, titulo }) as any);
}

/** Arma el PDF del contrato de reserva o de la promesa de una ficha. */
export async function generarDocumento(
  reservationId: string,
  tipo: TipoFirma,
): Promise<DocumentoGenerado | { error: string }> {
  const r = await datosPromesaDeLaFicha(reservationId);
  if (!r) return { error: "Ficha no encontrada" };
  const enPruebas = esAmbienteDePruebas();
  const d = r.datos;

  if (tipo === "reserva") {
    const ven = VENDEDORAS_RESERVA[d.projectSlug];
    if (!ven) return { error: `El proyecto ${d.projectName} todavía no tiene contrato de reserva.` };
    const plan = planDeLaFicha(d);
    const titulo = `Contrato de reserva — ${d.projectName} — Sitio ${d.lote}`;
    const pdf = await pdfDe(armarContratoReserva(d, ven, plan), "Contrato de reserva", enPruebas);
    return {
      tipo,
      pdf,
      datos: d,
      plantilla: plan ? `Contrato de reserva ${plan.nombre} ${plan.superficieM2} m²` : `Contrato de reserva ${d.projectName}`,
      faltantes: [...r.faltantes, ...faltantesReserva(d)],
      avisos: [...avisosReserva(d, plan), ...r.avisos],
      titulo,
      firmantes: armarFirmantes(
        d,
        "Parte reservante",
        { ...ven.firmante, rol: `Parte vendedora (p.p. ${ven.sociedad})` },
        enPruebas,
      ),
    };
  }

  const elegida = plantillaDelProyecto(d.projectSlug, enPruebas);
  if (!elegida) return { error: `El proyecto ${d.projectName} todavía no tiene plantilla de promesa.` };
  const { plantilla, esPrestada } = elegida;
  const avisos = [...r.avisos];
  if (esPrestada) {
    avisos.unshift(`${d.projectName} aún no tiene plantilla propia: en pruebas se usa la de Arena y Sol.`);
  }
  const titulo = `Promesa de compraventa — ${d.projectName} — Sitio ${d.lote}`;
  const pdf = await pdfDe(plantilla.armar(d, plantilla.vendedora), "Promesa de compraventa", enPruebas);
  const rep = plantilla.vendedora.representante;
  return {
    tipo,
    pdf,
    datos: d,
    plantilla: plantilla.nombre,
    faltantes: r.faltantes,
    avisos,
    titulo,
    firmantes: armarFirmantes(
      d,
      "Promitente comprador",
      { nombre: rep.nombre, rut: rep.rut, email: rep.email, rol: "Promitente vendedora" },
      enPruebas,
    ),
  };
}

/** true si la ficha tiene su contrato de reserva firmado por todos en este ambiente. */
export async function reservaFirmada(reservationId: string, entorno = entornoActual()): Promise<boolean> {
  const n = await prisma.promesaFirma.count({
    where: { reservation_id: reservationId, entorno, tipo: "reserva", estado: { in: FIRMADO_POR_TODOS } },
  });
  return n > 0;
}

export function mensajeDeError(e: unknown): string {
  if (e instanceof FirmaTuDocuError) {
    const det = e.detalles?.length ? ` (${e.detalles.map((d) => `${d.campo}: ${d.mensaje}`).join("; ")})` : "";
    return `FirmaTuDocu: ${e.message}${det}`;
  }
  const code = (e as any)?.code;
  if (code === "P2021") return "Falta aplicar la migración 16 (firmas con FirmaTuDocu) en la base de datos.";
  if (code === "P2022") return "Falta aplicar una migración de firmas (17, 19, 22 o 23) en la base de datos.";
  console.error("[firmas]", e);
  return "Error inesperado. Revisa los registros del servidor.";
}

export type ResultadoEnvio = { success: true; codigo: string; enPruebas: boolean } | { error: string };

/**
 * Genera el documento y lo manda a firma. FirmaTuDocu les escribe a los
 * firmantes (correo y WhatsApp) en orden: primero los compradores, al final
 * la inmobiliaria. Lo usan el boton de la ficha, la reserva web y la cadena
 * automatica (reserva firmada -> promesa); la autorizacion la ve quien llama.
 *
 * Si un envio anterior quedo a medias (PREPARANDO: se corto la conexion antes
 * de la respuesta), se reintenta con la MISMA llave de idempotencia y
 * FirmaTuDocu devuelve el documento ya creado en vez de crear otro.
 */
export async function enviarAFirma(
  reservationId: string,
  tipo: TipoFirma,
  enviadoPor: string,
  tramite: TramiteNotarial = TRAMITE_POR_DEFECTO,
): Promise<ResultadoEnvio> {
  if (!firmaTuDocuConfigurado()) return { error: "FirmaTuDocu no está configurado en el servidor." };
  const nombre = NOMBRE[tipo];
  try {
    const entorno = entornoActual();
    const enPruebas = entorno === "pruebas";

    if (tipo === "promesa" && !(await reservaFirmada(reservationId, entorno))) {
      return {
        error:
          "Primero el cliente tiene que firmar su contrato de reserva. La promesa sale sola cuando todos lo firmen.",
      };
    }

    const activa = await prisma.promesaFirma.findFirst({
      where: { reservation_id: reservationId, entorno, tipo, estado: { in: ESTADOS_ACTIVOS } },
      orderBy: { created_at: "desc" },
    });
    if (activa && activa.estado !== "PREPARANDO") {
      const que = nombre.corto.toLowerCase();
      const o = tipo === "promesa" ? "a" : "o";
      return activa.estado === "EN_FIRMA"
        ? { error: `Esta ficha ya tiene ${tipo === "promesa" ? "una" : "un"} ${que} en firma. Cancélal${o} antes de enviar otr${o}.` }
        : { error: `Esta ficha ya tiene su ${que} firmad${o}. No se envía otr${o}.` };
    }
    // Un envio que empezo hace menos de 2 minutos todavia puede estar
    // esperando a FirmaTuDocu (doble clic, otra pestaña): no se pisa.
    if (activa && activa.created_at && Date.now() - activa.created_at.getTime() < 2 * 60_000 && !activa.error) {
      return { error: "Se está enviando en este momento. Espera un minuto y aprieta Actualizar." };
    }

    const g = await generarDocumento(reservationId, tipo);
    if ("error" in g) return { error: g.error };
    if (g.faltantes.length) return { error: `Faltan datos en la ficha: ${g.faltantes.join(", ")}.` };
    const sinRutValido = g.firmantes.filter((f) => !rutConPuntos(f.rut));
    if (sinRutValido.length) {
      return { error: `RUT inválido: ${sinRutValido.map((f) => `${f.nombre} (${f.rut || "vacío"})`).join(", ")}.` };
    }

    let fila = activa;
    if (!fila) {
      try {
        fila = await prisma.promesaFirma.create({
          data: {
            reservation_id: reservationId,
            project_slug: g.datos.projectSlug,
            tipo,
            entorno,
            tramite_notarial: tramite,
            idempotency_key: `${tipo}-${reservationId}-${Date.now()}`,
            titulo: g.titulo.slice(0, 200),
            estado: "PREPARANDO",
            enviado_por: enviadoPor,
          },
        });
      } catch (e) {
        // Otro envio de esta misma ficha gano la carrera (indice unico).
        if ((e as { code?: string })?.code === "P2002") {
          return { error: "Ya se está enviando desde otra pestaña o por otra persona." };
        }
        throw e;
      }
    }

    // Reintento de un envio que quedo a medias: si FirmaTuDocu alcanzo a
    // crearlo, se retoma ese mismo documento en vez de crear otro.
    if (activa) {
      const existente = await buscarPorReferencia(activa.id).catch(() => null);
      if (existente) {
        await sincronizarFirma(activa, existente);
        return { success: true, codigo: existente.codigo, enPruebas };
      }
    }

    let doc;
    try {
      doc = await crearDocumento(
        {
          titulo: g.titulo.slice(0, 200),
          pdf: g.pdf,
          firmantes: g.firmantes,
          tramiteNotarial: tramite,
          firmaEnOrden: true,
          avisarFirmantes: true,
          referenciaExterna: fila.id,
          metadatos: { reserva: reservationId, proyecto: g.datos.projectSlug, lote: g.datos.lote, tipo },
        },
        fila.idempotency_key,
      );
    } catch (e) {
      // La llave ya creo un documento (un intento anterior que si llego, con
      // un PDF regenerado distinto): se retoma ese en vez de marcar error.
      if (e instanceof FirmaTuDocuError && e.codigo === "idempotencia_en_conflicto") {
        const existente = await buscarPorReferencia(fila.id).catch(() => null);
        if (existente) {
          await sincronizarFirma(fila, existente);
          return { success: true, codigo: existente.codigo, enPruebas };
        }
      }
      const msg = mensajeDeError(e);
      // 4xx (salvo 429): FirmaTuDocu no creo nada. La fila queda en ERROR con
      // el motivo y el proximo envio parte de cero. 5xx, 429 o conexion
      // cortada: queda PREPARANDO y el reintento usa la misma llave.
      const esDefinitivo = e instanceof FirmaTuDocuError && e.status >= 400 && e.status < 500 && e.status !== 429;
      await prisma.promesaFirma.update({
        where: { id: fila.id },
        data: esDefinitivo ? { estado: "ERROR", error: msg } : { error: msg },
      });
      return {
        error: esDefinitivo
          ? msg
          : `${msg} El envío quedó pendiente: vuelve a apretar "Enviar a firma" y se reintenta sin duplicarlo.`,
      };
    }

    await sincronizarFirma(fila, doc);
    return { success: true, codigo: doc.codigo, enPruebas };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

function fecha(s: string | null | undefined): Date | null {
  return s ? new Date(s) : null;
}

/** Orden de avance: un aviso atrasado no puede devolver el documento a un estado anterior. */
const AVANCE: Record<string, number> = {
  ERROR: 0,
  PREPARANDO: 0,
  PROCESANDO: 0,
  EN_FIRMA: 1,
  EN_NOTARIA: 2,
  COMPLETADO: 3,
  CANCELADO: 3,
};

function tipoDe(f: PromesaFirma): TipoFirma {
  return (f as { tipo?: string }).tipo === "reserva" ? "reserva" : "promesa";
}

/**
 * Lleva a la fila local lo que dice FirmaTuDocu del documento (estado, fechas,
 * firmantes). Si ya volvio del notario y es de produccion, descarga el PDF
 * notariado y lo deja en los documentos de la ficha (categoria Contratos).
 * En pruebas NO se guarda en la ficha: el cliente lo veria en su portal.
 *
 * Cuando un contrato de reserva queda firmado por todos, manda la promesa.
 *
 * La usan el webhook y el boton "Actualizar" de la ficha; es segura de
 * repetir: cada nota, el PDF y la promesa salen una sola vez.
 */
export async function sincronizarFirma(
  recibida: PromesaFirma,
  doc: FtdDocumento,
  opciones: { canceladaPor?: { email: string; nombre: string } } = {},
): Promise<PromesaFirma> {
  // Se compara contra la fila tal como esta AHORA en la base, no contra la
  // copia que trajo quien llama: el webhook y los botones pueden llegar casi a
  // la vez, y asi cada firma y cada cambio de estado se anota una sola vez.
  const previa = (await prisma.promesaFirma.findUnique({ where: { id: recibida.id } })) ?? recibida;
  if ((AVANCE[doc.estado] ?? 0) < (AVANCE[previa.estado] ?? 0)) {
    // Aviso desordenado (llego despues de uno mas nuevo): no se retrocede.
    return previa;
  }
  const firmaronAntes = ((previa.firmantes as any[]) || []).filter((f) => f?.estado === "FIRMADO").length;
  const firmaronAhora = doc.firmantes.filter((f) => f.estado === "FIRMADO").length;
  if (doc.estado === previa.estado && firmaronAhora < firmaronAntes) return previa;
  const firmantes = doc.firmantes.map((f) => ({ ...f, urlFirma: null }));
  const nuevoEstado = doc.estado === "PROCESANDO" ? "PREPARANDO" : doc.estado;

  // Solo una llamada gana el cambio de estado (updateMany con el estado
  // anterior como condicion): la que lo gana escribe la nota y, si es una
  // reserva recien firmada, manda la promesa.
  const datos = {
    ftd_document_id: doc.id,
    ftd_codigo: doc.codigo,
    // El que FirmaTuDocu dice que tiene, no el que se pidio.
    tramite_notarial: doc.tramiteNotarial || previa.tramite_notarial,
    estado: nuevoEstado,
    firmantes: firmantes as any,
    url_verificacion: doc.urlVerificacion,
    enviado_en: fecha(doc.enviadoEn) ?? previa.enviado_en,
    firmado_en: fecha(doc.firmadoEn),
    notariado_en: fecha(doc.notariadoEn),
    cancelado_en: doc.estado === "CANCELADO" ? previa.cancelado_en ?? new Date() : previa.cancelado_en,
    error: null,
  };
  const ganada = await prisma.promesaFirma.updateMany({
    where: { id: previa.id, estado: previa.estado },
    data: datos,
  });
  if (ganada.count === 0) {
    // Otro aviso cambio el estado mientras tanto: ese se encarga de las notas.
    return prisma.promesaFirma.findUniqueOrThrow({ where: { id: previa.id } });
  }
  let actual = await prisma.promesaFirma.findUniqueOrThrow({ where: { id: previa.id } });
  const tipo = tipoDe(actual);
  const nombre = NOMBRE[tipo];

  // Cada firma nueva, en el orden en que firmaron. Va antes que el cambio de
  // estado para que en la bitacora (lo mas nuevo arriba) el estado quede encima.
  const yaFirmados = new Set(
    ((previa.firmantes as any[]) || []).filter((f) => f?.estado === "FIRMADO").map((f) => f.id),
  );
  const nuevasFirmas = doc.firmantes
    .filter((f) => f.estado === "FIRMADO" && !yaFirmados.has(f.id))
    .sort((a, b) => String(a.firmadoEn || "").localeCompare(String(b.firmadoEn || "")));
  const prueba = actual.entorno === "pruebas" ? " [prueba]" : "";
  for (const f of nuevasFirmas) {
    const rol = f.rol ? ` (${f.rol.toLowerCase()})` : "";
    await registrarEnBitacora(actual.reservation_id, `Firmó ${articulo(tipo)} ${nombre.corto.toLowerCase()} ${f.nombre}${rol}${prueba}`);
  }

  if (previa.estado !== actual.estado) {
    const quien = actual.estado === "CANCELADO" ? opciones.canceladaPor : undefined;
    if (quien) {
      const codigo = actual.ftd_codigo ? ` (${actual.ftd_codigo})` : "";
      await registrarEnBitacora(
        actual.reservation_id,
        `${nombre.corto} cancelad${tipo === "promesa" ? "a" : "o"} por ${quien.email}${codigo}${prueba}`,
        quien.nombre,
      );
    } else {
      await registrarEnBitacora(actual.reservation_id, textoDeEstado(actual, tipo));
    }

    const recienFirmada =
      FIRMADO_POR_TODOS.includes(actual.estado) && !FIRMADO_POR_TODOS.includes(previa.estado);
    if (tipo === "reserva" && recienFirmada) {
      await enviarPromesaAutomatica(actual);
    }
  }

  if (actual.estado === "COMPLETADO" && actual.entorno === "produccion" && !actual.documento_id) {
    actual = await guardarNotariadoEnLaFicha(actual, tipo);
  }
  return actual;
}

/** Compatibilidad: el nombre anterior. */
export const sincronizarPromesa = sincronizarFirma;

function articulo(tipo: TipoFirma) {
  return tipo === "promesa" ? "la" : "el";
}

/**
 * Reserva recien firmada por todos: sale la promesa, siempre que la ficha
 * este completa. Si falta algo, queda anotado en la bitacora para que
 * postventa lo complete y la envie desde la ficha.
 */
async function enviarPromesaAutomatica(reserva: PromesaFirma) {
  const prueba = reserva.entorno === "pruebas" ? " [prueba]" : "";
  // La reserva se firmo en otro ambiente (se cambio la clave entre medio).
  if (reserva.entorno !== entornoActual()) return;
  try {
    const g = await generarDocumento(reserva.reservation_id, "promesa");
    const pendiente =
      "error" in g ? [g.error] : [...g.faltantes, ...g.avisos.filter((a) => !a.includes("en pruebas se usa"))];
    if (pendiente.length) {
      await registrarEnBitacora(
        reserva.reservation_id,
        `Contrato de reserva firmado: la promesa NO salió sola porque falta revisar: ${pendiente.join("; ")}. ` +
          `Complétalo y envíala desde Documentos${prueba}`,
      );
      return;
    }
    const r = await enviarAFirma(reserva.reservation_id, "promesa", "automático (reserva firmada)");
    if ("error" in r) {
      await registrarEnBitacora(
        reserva.reservation_id,
        `Contrato de reserva firmado, pero la promesa no se pudo enviar: ${r.error}${prueba}`,
      );
    }
  } catch (e) {
    console.error("[firmas] promesa automatica", reserva.reservation_id, e);
    await registrarEnBitacora(
      reserva.reservation_id,
      `Contrato de reserva firmado, pero la promesa no se pudo enviar: ${mensajeDeError(e)}${prueba}`,
    );
  }
}

async function guardarNotariadoEnLaFicha(fila: PromesaFirma, tipo: TipoFirma): Promise<PromesaFirma> {
  if (!fila.ftd_document_id) return fila;
  const pdf = await descargarArchivo(fila.ftd_document_id, "notariado");
  const reserva = await prisma.reservation.findUnique({
    where: { id: fila.reservation_id },
    select: { lot: { select: { number: true } } },
  });
  const nombre = `${NOMBRE[tipo].largo} firmado y notariado - Lote ${reserva?.lot.number ?? ""} (${fila.ftd_codigo ?? ""}).pdf`;

  const creado = await prisma.reservationDocument.create({
    data: {
      reservation_id: fila.reservation_id,
      name: nombre,
      file_type: "application/pdf",
      base64_content: `data:application/pdf;base64,${pdf.toString("base64")}`,
    },
  });
  // Si el webhook y el boton "Actualizar" llegan a la vez, gana uno solo.
  const tomado = await prisma.promesaFirma.updateMany({
    where: { id: fila.id, documento_id: null },
    data: { documento_id: creado.id },
  });
  if (tomado.count === 0) {
    await prisma.reservationDocument.delete({ where: { id: creado.id } });
  } else {
    memoryCache.deleteByPrefix("user_data_");
    await registrarEnBitacora(fila.reservation_id, `${NOMBRE[tipo].corto} notariado guardado en Documentos: ${nombre}`);
  }
  return prisma.promesaFirma.findUniqueOrThrow({ where: { id: fila.id } });
}

function textoDeEstado(f: PromesaFirma, tipo: TipoFirma): string {
  const codigo = f.ftd_codigo ? ` (${f.ftd_codigo})` : "";
  const prueba = f.entorno === "pruebas" ? " [prueba]" : "";
  const n = NOMBRE[tipo].corto;
  const a = tipo === "promesa" ? "a" : "o";
  switch (f.estado) {
    case "EN_FIRMA":
      return `${n} enviad${a} a firma electrónica con ${nombreTramite(f.tramite_notarial).toLowerCase()}${codigo}${prueba}`;
    case "EN_NOTARIA":
      return `${n} firmad${a} por todas las partes; pasó a la notaría${codigo}${prueba}`;
    case "COMPLETADO":
      return `${n} certificad${a} por el notario${codigo}${prueba}`;
    case "CANCELADO":
      return `${n} cancelad${a}${codigo}${prueba}`;
    default:
      return `${n}: ${f.estado}${codigo}${prueba}`;
  }
}

/**
 * Nota en la bitacora de la ficha. Se escribe directo (no via logSystemNote)
 * porque el webhook no tiene sesion; el autor queda "FirmaTuDocu".
 */
export async function registrarEnBitacora(reservationId: string, text: string, autor = "FirmaTuDocu") {
  try {
    const r = await prisma.reservation.findUnique({ where: { id: reservationId }, select: { notes: true } });
    let notas: any[] = [];
    try {
      notas = r?.notes ? JSON.parse(r.notes) : [];
      if (!Array.isArray(notas)) notas = [];
    } catch {
      notas = [];
    }
    notas.unshift({
      id: Math.random().toString(36).substring(7),
      text,
      type: "Registro",
      date: new Date().toISOString(),
      author: autor,
    });
    await prisma.reservation.update({ where: { id: reservationId }, data: { notes: JSON.stringify(notas) } });
  } catch (e) {
    console.error("[firmas] no se pudo escribir en la bitácora:", e);
  }
}
