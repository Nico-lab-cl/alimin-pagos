"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { normalizePhone } from "@/lib/phone";
import {
  FirmaTuDocuError,
  buscarPorReferencia,
  cancelarDocumento,
  crearDocumento,
  descargarArchivo,
  esAmbienteDePruebas,
  firmaTuDocuConfigurado,
  obtenerDocumento,
  reenviarAviso,
  simularFirma,
  simularNotaria,
  type FtdNuevoFirmante,
} from "@/lib/firmatudocu";
import { rutConPuntos } from "@/lib/promesas/datos";
import {
  ESTADOS_ACTIVOS,
  generarPromesa,
  sincronizarPromesa,
} from "@/lib/promesas/servicio";

/**
 * Promesas de compraventa con firma electronica (FirmaTuDocu), desde la
 * pestaña Documentos de la ficha. Solo ADMIN, y solo de sus proyectos.
 *
 * En el ambiente de pruebas TODOS los firmantes reciben los correos en la
 * casilla de quien envia (nunca en la del cliente) y no se manda celular:
 * FirmaTuDocu si despacha correos y WhatsApp desde el sandbox.
 */

type Usuario = { id: string; email: string; name?: string; role: string; allowedProjects?: string[] | null };

async function admin(): Promise<Usuario | null> {
  const session = await auth();
  const user = session?.user as any;
  if (!session?.user || user?.role !== "ADMIN") return null;
  return user as Usuario;
}

async function fichaPermitida(user: Usuario, reservationId: string) {
  const ficha = await prisma.reservation.findUnique({
    where: { id: reservationId },
    select: { id: true, project: { select: { slug: true } } },
  });
  if (!ficha) return { error: "Ficha no encontrada" as const };
  if (user.allowedProjects && !user.allowedProjects.includes(ficha.project.slug)) {
    return { error: "No tienes acceso a este proyecto" as const };
  }
  return { ficha };
}

async function promesaPermitida(user: Usuario, promesaId: string) {
  const promesa = await prisma.promesaFirma.findUnique({ where: { id: promesaId } });
  if (!promesa) return { error: "Envío no encontrado" as const };
  if (user.allowedProjects && !user.allowedProjects.includes(promesa.project_slug)) {
    return { error: "No tienes acceso a este proyecto" as const };
  }
  return { promesa };
}

function mensajeDeError(e: unknown): string {
  if (e instanceof FirmaTuDocuError) {
    const det = e.detalles?.length ? ` (${e.detalles.map((d) => `${d.campo}: ${d.mensaje}`).join("; ")})` : "";
    return `FirmaTuDocu: ${e.message}${det}`;
  }
  if ((e as any)?.code === "P2021") return "Falta aplicar la migración 16 (promesas con firma) en la base de datos.";
  console.error("[promesas]", e);
  return "Error inesperado. Revisa los registros del servidor.";
}

function vistaPromesa(p: any) {
  return {
    id: p.id as string,
    estado: p.estado as string,
    entorno: p.entorno as string,
    titulo: p.titulo as string,
    codigo: (p.ftd_codigo as string | null) ?? null,
    urlVerificacion: (p.url_verificacion as string | null) ?? null,
    documentoId: (p.documento_id as string | null) ?? null,
    error: (p.error as string | null) ?? null,
    enviadoPor: (p.enviado_por as string | null) ?? null,
    creadoEn: p.created_at ? new Date(p.created_at).toISOString() : null,
    enviadoEn: p.enviado_en ? new Date(p.enviado_en).toISOString() : null,
    firmadoEn: p.firmado_en ? new Date(p.firmado_en).toISOString() : null,
    notariadoEn: p.notariado_en ? new Date(p.notariado_en).toISOString() : null,
    firmantes: ((p.firmantes as any[]) || []).map((f) => ({
      id: String(f.id),
      orden: Number(f.orden),
      nombre: String(f.nombre),
      rol: String(f.rol),
      email: String(f.email),
      estado: String(f.estado),
      enTurno: Boolean(f.enTurno),
      firmadoEn: f.firmadoEn ? String(f.firmadoEn) : null,
    })),
  };
}

/** Estado para la tarjeta de la ficha: configuracion y envios anteriores. */
export async function obtenerPromesasDeLaFicha(reservationId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await fichaPermitida(user, reservationId);
  if ("error" in acc) return { error: acc.error };

  const configurado = firmaTuDocuConfigurado();
  try {
    const envios = await prisma.promesaFirma.findMany({
      where: { reservation_id: reservationId },
      orderBy: { created_at: "desc" },
    });
    return {
      configurado,
      entorno: configurado ? (esAmbienteDePruebas() ? "pruebas" : "produccion") : null,
      envios: envios.map(vistaPromesa),
    };
  } catch (e) {
    return { configurado, entorno: null, envios: [], error: mensajeDeError(e) };
  }
}

/** Arma el PDF sin enviarlo, para revisarlo antes. */
export async function previsualizarPromesa(reservationId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await fichaPermitida(user, reservationId);
  if ("error" in acc) return { error: acc.error };

  try {
    const g = await generarPromesa(reservationId);
    if ("error" in g) return { error: g.error };
    const enPruebas = esAmbienteDePruebas();
    return {
      pdfBase64: g.pdf.toString("base64"),
      titulo: g.titulo,
      plantilla: g.plantilla.nombre,
      faltantes: g.faltantes,
      avisos: g.avisos,
      firmantes: armarFirmantes(g, enPruebas).map((f) => ({ nombre: f.nombre, rol: f.rol || "", email: f.email })),
      enPruebas,
    };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * Los firmantes van siempre a sus correos de verdad: el comprador al de su
 * ficha y la inmobiliaria a inmobiliaria@aliminspa.cl, tambien en pruebas
 * (decidido por el usuario el 04-12-2026). Por eso en pruebas se usa solo un
 * cliente de prueba. Lo unico que se omite en pruebas es el celular.
 */
function armarFirmantes(
  g: Exclude<Awaited<ReturnType<typeof generarPromesa>>, { error: string }>,
  enPruebas: boolean,
): FtdNuevoFirmante[] {
  const compradores: FtdNuevoFirmante[] = g.datos.compradores.map((c) => {
    const tel = normalizePhone(c.celular);
    return {
      nombre: c.nombre,
      rut: (c.rut && rutConPuntos(c.rut)) || c.rut || "",
      email: c.email || "",
      ...(!enPruebas && tel.ok ? { celular: `+${tel.e164}` } : {}),
      rol: "Promitente comprador",
    };
  });
  const rep = g.plantilla.vendedora.representante;
  // La inmobiliaria firma al final, cuando ya firmaron los compradores.
  const vendedora: FtdNuevoFirmante = {
    nombre: rep.nombre,
    rut: rep.rut,
    email: rep.email,
    rol: "Promitente vendedora",
  };
  return [...compradores, vendedora];
}

/**
 * Genera la promesa y la manda a firma. FirmaTuDocu les escribe a los
 * firmantes (correo y WhatsApp) en orden: primero los compradores, al final
 * la inmobiliaria.
 *
 * Si un envio anterior quedo a medias (PREPARANDO: se corto la conexion antes
 * de la respuesta), se reintenta con la MISMA llave de idempotencia y
 * FirmaTuDocu devuelve el documento ya creado en vez de crear otro.
 */
export async function enviarPromesaAFirma(reservationId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await fichaPermitida(user, reservationId);
  if ("error" in acc) return { error: acc.error };
  if (!firmaTuDocuConfigurado()) return { error: "FirmaTuDocu no está configurado en el servidor." };

  try {
    const entorno = esAmbienteDePruebas() ? "pruebas" : "produccion";
    const activa = await prisma.promesaFirma.findFirst({
      where: { reservation_id: reservationId, entorno, estado: { in: ESTADOS_ACTIVOS } },
      orderBy: { created_at: "desc" },
    });
    if (activa?.estado === "COMPLETADO") {
      return { error: "Esta ficha ya tiene su promesa firmada y notariada. No se envía otra." };
    }
    if (activa && activa.estado !== "PREPARANDO") {
      return { error: "Esta ficha ya tiene una promesa en curso. Cancélala antes de enviar otra." };
    }
    // Un envio que empezo hace menos de 2 minutos todavia puede estar
    // esperando a FirmaTuDocu (doble clic, otra pestaña): no se pisa.
    if (activa && activa.created_at && Date.now() - activa.created_at.getTime() < 2 * 60_000 && !activa.error) {
      return { error: "Esta promesa se está enviando en este momento. Espera un minuto y aprieta Actualizar." };
    }

    const g = await generarPromesa(reservationId);
    if ("error" in g) return { error: g.error };
    if (g.faltantes.length) {
      return { error: `Faltan datos en la ficha: ${g.faltantes.join(", ")}.` };
    }
    const enPruebas = esAmbienteDePruebas();
    const firmantes = armarFirmantes(g, enPruebas);
    const sinRutValido = firmantes.filter((f) => !rutConPuntos(f.rut));
    if (sinRutValido.length) {
      return { error: `RUT inválido: ${sinRutValido.map((f) => `${f.nombre} (${f.rut || "vacío"})`).join(", ")}.` };
    }

    let promesa = activa;
    if (!promesa) {
      try {
        promesa = await prisma.promesaFirma.create({
          data: {
            reservation_id: reservationId,
            project_slug: g.datos.projectSlug,
            entorno,
            idempotency_key: `promesa-${reservationId}-${Date.now()}`,
            titulo: g.titulo.slice(0, 200),
            estado: "PREPARANDO",
            enviado_por: user.email,
          },
        });
      } catch (e) {
        // Otro envio de esta misma ficha gano la carrera (indice unico).
        if ((e as { code?: string })?.code === "P2002") {
          return { error: "Esta promesa ya se está enviando desde otra pestaña o por otra persona." };
        }
        throw e;
      }
    }

    // Reintento de un envio que quedo a medias: si FirmaTuDocu alcanzo a
    // crearlo, se retoma ese mismo documento en vez de crear otro.
    if (activa) {
      const existente = await buscarPorReferencia(activa.id).catch(() => null);
      if (existente) {
        await sincronizarPromesa(activa, existente);
        revalidatePath("/admin/clients");
        return { success: true, codigo: existente.codigo, enPruebas };
      }
    }

    let doc;
    try {
      doc = await crearDocumento(
        {
          titulo: g.titulo.slice(0, 200),
          pdf: g.pdf,
          firmantes,
          firmaEnOrden: true,
          avisarFirmantes: true,
          referenciaExterna: promesa.id,
          metadatos: { reserva: reservationId, proyecto: g.datos.projectSlug, lote: g.datos.lote },
        },
        promesa.idempotency_key,
      );
    } catch (e) {
      // La llave ya creo un documento (un intento anterior que si llego, con
      // un PDF regenerado distinto): se retoma ese en vez de marcar error.
      if (e instanceof FirmaTuDocuError && e.codigo === "idempotencia_en_conflicto") {
        const existente = await buscarPorReferencia(promesa.id).catch(() => null);
        if (existente) {
          await sincronizarPromesa(promesa, existente);
          revalidatePath("/admin/clients");
          return { success: true, codigo: existente.codigo, enPruebas };
        }
      }
      const msg = mensajeDeError(e);
      // 4xx (salvo 429): FirmaTuDocu no creo nada. La fila queda en ERROR con
      // el motivo y el proximo envio parte de cero. 5xx, 429 o conexion
      // cortada: queda PREPARANDO y el reintento usa la misma llave.
      const esDefinitivo = e instanceof FirmaTuDocuError && e.status >= 400 && e.status < 500 && e.status !== 429;
      await prisma.promesaFirma.update({
        where: { id: promesa.id },
        data: esDefinitivo ? { estado: "ERROR", error: msg } : { error: msg },
      });
      return {
        error: esDefinitivo
          ? msg
          : `${msg} El envío quedó pendiente: vuelve a apretar "Enviar a firma" y se reintenta sin duplicarlo.`,
      };
    }

    await sincronizarPromesa(promesa, doc);
    revalidatePath("/admin/clients");
    return { success: true, codigo: doc.codigo, enPruebas };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/** Trae el estado desde FirmaTuDocu (por si un aviso no llego). */
export async function actualizarPromesa(promesaId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  if (!acc.promesa.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    const doc = await obtenerDocumento(acc.promesa.ftd_document_id);
    const p = await sincronizarPromesa(acc.promesa, doc);
    return { success: true, promesa: vistaPromesa(p) };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

export async function cancelarPromesa(promesaId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  const p = acc.promesa;
  try {
    let ftdId = p.ftd_document_id;
    if (!ftdId) {
      // Envio cortado a medias: puede que FirmaTuDocu si lo haya creado y
      // este pidiendo firmas. Se busca antes de darlo por cancelado.
      const existente = await buscarPorReferencia(p.id);
      if (!existente) {
        await prisma.promesaFirma.update({ where: { id: p.id }, data: { estado: "CANCELADO", cancelado_en: new Date() } });
        return { success: true };
      }
      ftdId = existente.id;
    }
    const doc = await cancelarDocumento(ftdId);
    // Una sola nota, con quien cancelo. Si el aviso de FirmaTuDocu gano la
    // carrera, ya hay una nota "Promesa cancelada" y no se agrega otra.
    await sincronizarPromesa(p, doc, { canceladaPor: { email: user.email, nombre: user.name || user.email } });
    return { success: true };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

export async function reenviarAvisoPromesa(promesaId: string, firmanteId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  if (!acc.promesa.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    await reenviarAviso(acc.promesa.ftd_document_id, firmanteId);
    return { success: true };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/** Solo en pruebas: simula la firma del siguiente firmante o la vuelta del notario. */
export async function simularPasoPromesa(promesaId: string, paso: "firmar" | "notariar") {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  const p = acc.promesa;
  if (p.entorno !== "pruebas" || !esAmbienteDePruebas()) return { error: "Solo disponible en el ambiente de pruebas." };
  if (!p.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    // "Firmar" firma de una vez por todas las partes que faltan (el sandbox
    // firma de a una, en orden). Tope de 10: es el maximo de firmantes.
    let doc = paso === "firmar" ? await simularFirma(p.ftd_document_id) : await simularNotaria(p.ftd_document_id);
    for (let i = 0; paso === "firmar" && doc.estado === "EN_FIRMA" && i < 10; i++) {
      doc = await simularFirma(p.ftd_document_id);
    }
    const actual = await sincronizarPromesa(p, doc);
    return { success: true, promesa: vistaPromesa(actual) };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * PDF de FirmaTuDocu para ver en la ficha: el firmado (desde EN_NOTARIA) o el
 * notariado. En pruebas es la unica forma de verlo: no se guarda en la ficha.
 */
export async function descargarPdfPromesa(promesaId: string, tipo: "notariado" | "firmado" | "original") {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  if (!acc.promesa.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    const pdf = await descargarArchivo(acc.promesa.ftd_document_id, tipo);
    return { pdfBase64: pdf.toString("base64") };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}
