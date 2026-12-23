import crypto from "crypto";
import type { AnexoFirma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rutConPuntos } from "@/lib/clienteContrato";
import { normalizePhone } from "@/lib/phone";
import {
  FirmaTuDocuError,
  buscarPorReferencia,
  crearDocumento,
  descargarArchivo,
  entornoDe,
  firmaTuDocuConfigurado,
  obtenerDocumento,
  variablesQueFaltan,
  type Credencial,
  type FtdDocumento,
  type FtdNuevoFirmante,
} from "@/lib/firmatudocu";
import { mensajeDeError } from "@/lib/promesas/servicio";
import { tramiteValido, type TramiteNotarial } from "@/lib/tramiteNotarial";
import { chileLocalToUtc, formatoFechaHoraChile } from "@/lib/horaChile";

/**
 * Firma de anexos de contrato (/admin/anexos).
 *
 * El anexo llega redactado del abogado: el portal no lo arma ni lo rellena,
 * solo lo sube, le pone los firmantes y lo manda a FirmaTuDocu. Siempre por la
 * cuenta de PRODUCCION: estos documentos se firman de verdad y cada uno cuesta
 * segun su tramite notarial (ver tramiteNotarial.ts), que Alimin le cobra al comprador y le paga a FirmaTuDocu a fin de
 * mes. Por eso el modulo pide clave aparte y deja rastro de todo en Auditoria.
 *
 * Todo lo que pasa por FirmaTuDocu va al notario (la API no ofrece firma sin
 * notaria), tambien los anexos, aunque sean documentos privados.
 */

/**
 * Ambiente de cada envio. "produccion" es la firma de verdad; "pruebas" es el
 * ensayo, que usa la cuenta sandbox (la misma de reserva y promesa): los
 * correos salen igual, pero nada se firma ni se cobra.
 */
export type Ambiente = "produccion" | "pruebas";

/** Que juego de credenciales usa cada ambiente. */
export function credDe(ambiente: Ambiente): Credencial {
  return ambiente === "produccion" ? "produccion" : "principal";
}

/** La credencial con la que se mando una fila que ya existe. */
export function credDeFila(entorno: string): Credencial {
  return entorno === "pruebas" ? "principal" : "produccion";
}

/** Compatibilidad: los anexos de verdad siguen saliendo por produccion. */
export const CRED: Credencial = "produccion";

export const ESTADOS_ACTIVOS = ["PROGRAMADO", "PREPARANDO", "EN_FIRMA", "EN_NOTARIA", "COMPLETADO"];

/** Tope de subida: un anexo de verdad pesa unos pocos cientos de KB. */
export const MAXIMO_BYTES = 10 * 1024 * 1024;

export type FirmanteEntrada = { nombre: string; rut: string; email: string; celular?: string; rol?: string };

export type Preparado = { firmantes: FtdNuevoFirmante[]; avisos: string[] };

export function anexosConfigurados(ambiente: Ambiente = "produccion"): boolean {
  return firmaTuDocuConfigurado(credDe(ambiente));
}

export function faltaConfigurar(ambiente: Ambiente = "produccion"): string[] {
  return variablesQueFaltan(credDe(ambiente));
}

/**
 * El ambiente REAL de ese juego de credenciales. No tiene por que coincidir
 * con el que pidio la pantalla: si alguien pone una clave live donde iba la de
 * pruebas, aca se nota y el envio se rechaza antes de salir.
 */
export function entornoAnexos(ambiente: Ambiente = "produccion"): "pruebas" | "produccion" {
  return entornoDe(credDe(ambiente));
}

function limpio(s: string | undefined | null): string {
  return (s ?? "").toString().trim().replace(/\s+/g, " ");
}

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Revisa lo que escribio la persona antes de gastar un envio: nombre, RUT con
 * digito verificador, correo y celular. El celular es opcional para
 * FirmaTuDocu, pero si viene mal escrito se rechaza en vez de adivinarlo.
 */
export function revisarFirmantes(entradas: FirmanteEntrada[]): { error: string } | Preparado {
  const vivos = entradas.filter((f) => limpio(f.nombre) || limpio(f.rut) || limpio(f.email));
  if (!vivos.length) return { error: "Agrega al menos un firmante." };
  if (vivos.length > 10) return { error: "FirmaTuDocu acepta hasta 10 firmantes por documento." };

  const firmantes: FtdNuevoFirmante[] = [];
  const avisos: string[] = [];
  const correosVistos = new Set<string>();

  for (const [i, f] of vivos.entries()) {
    const quien = limpio(f.nombre) || `Firmante ${i + 1}`;
    const nombre = limpio(f.nombre);
    if (!nombre) return { error: `Falta el nombre del firmante ${i + 1}.` };
    if (nombre.length < 5 || !nombre.includes(" ")) {
      return { error: `${quien}: escribe el nombre completo, como aparece en el anexo.` };
    }

    const rut = rutConPuntos(limpio(f.rut));
    if (!rut) return { error: `${quien}: el RUT no es válido (${limpio(f.rut) || "vacío"}).` };

    const email = limpio(f.email).toLowerCase();
    if (!CORREO.test(email)) return { error: `${quien}: el correo no es válido (${email || "vacío"}).` };
    if (correosVistos.has(email)) return { error: `El correo ${email} está repetido: cada firmante necesita el suyo.` };
    correosVistos.add(email);

    let celular: string | undefined;
    const escrito = limpio(f.celular);
    if (escrito) {
      const tel = normalizePhone(escrito);
      if (!tel.ok) return { error: `${quien}: el teléfono no se entiende (${tel.reason}).` };
      celular = `+${tel.e164}`;
      if (tel.kind !== "CL_MOBILE") avisos.push(`${quien}: el teléfono no parece un celular chileno (${tel.display}).`);
    } else {
      avisos.push(`${quien}: sin teléfono. FirmaTuDocu solo le avisará por correo.`);
    }

    firmantes.push({ nombre, rut, email, celular, rol: limpio(f.rol) || undefined });
  }

  return { firmantes, avisos };
}

/**
 * En el ensayo los correos de firma salen igual (el sandbox los manda de
 * verdad), asi que NO pueden ir a los clientes: se reemplazan por el de quien
 * ensaya. Como FirmaTuDocu no acepta dos firmantes con el mismo correo, del
 * segundo en adelante se usa el truco del "+": juan+anexo2@gmail.com llega a
 * la misma bandeja que juan@gmail.com.
 */
export function correosDeEnsayo(firmantes: FtdNuevoFirmante[], destino: string): FtdNuevoFirmante[] {
  const limpio = destino.trim().toLowerCase();
  const arroba = limpio.lastIndexOf("@");
  if (arroba <= 0) return firmantes;
  const antes = limpio.slice(0, arroba);
  const dominio = limpio.slice(arroba);
  return firmantes.map((f, i) => ({
    ...f,
    email: i === 0 ? limpio : `${antes}+anexo${i + 1}${dominio}`,
  }));
}

/** Fecha ("AAAA-MM-DD") y hora ("HH:MM") de Chile, como las escribe la persona. */
export type Cuando = { fecha: string; hora: string };

const PROGRAMAR_MAXIMO_DIAS = 60;
/** Si el servidor estuvo caido mas que esto, el envio ya no sale. */
const VENCE_DESPUES_MS = 6 * 60 * 60 * 1000;
/** Un envio programado que quedo a medias se retoma pasado este rato. */
const RETOMAR_DESPUES_MS = 5 * 60 * 1000;

export function revisarCuando(cuando: Cuando): { error: string } | { fecha: Date } {
  const f = chileLocalToUtc(String(cuando?.fecha || ""), String(cuando?.hora || ""));
  if (!f) return { error: "La fecha u hora programada no es válida." };
  if (f.getTime() < Date.now() + 60_000) return { error: "La hora programada tiene que ser en el futuro (hora de Chile)." };
  if (f.getTime() > Date.now() + PROGRAMAR_MAXIMO_DIAS * 86_400_000) {
    return { error: `No se puede programar a más de ${PROGRAMAR_MAXIMO_DIAS} días.` };
  }
  return { fecha: f };
}

export type ResultadoAnexo = { success: true; id: string; codigo: string } | { error: string };

/**
 * Sube el anexo a FirmaTuDocu y lo manda a firma. Resguardos, porque cada
 * envio se cobra:
 *   - el mismo PDF no se puede mandar dos veces mientras el anterior siga
 *     vivo o ya este firmado (indice unico por huella sha256 y ambiente);
 *   - la fila local se crea ANTES de llamar, con su llave de idempotencia, asi
 *     un reintento retoma el mismo documento en vez de crear (y cobrar) otro.
 */
export async function enviarAnexoAFirma(datos: {
  titulo: string;
  pdf: Buffer;
  archivoNombre: string;
  firmantes: FtdNuevoFirmante[];
  nota?: string;
  enviadoPor: string;
  tramite: TramiteNotarial;
  ambiente?: Ambiente;
  correoEnsayo?: string;
  /** Con hora, no se manda ahora: queda PROGRAMADO y lo manda el servidor. */
  programadoPara?: Date;
}): Promise<ResultadoAnexo> {
  const ambiente: Ambiente = datos.ambiente === "pruebas" ? "pruebas" : "produccion";
  if (!anexosConfigurados(ambiente)) {
    return { error: `Falta configurar ${faltaConfigurar(ambiente).join(" y ")} en el servidor.` };
  }
  // El ambiente que pidio la pantalla tiene que ser el de la clave cargada.
  // Si no calza, el envio se corta aca: es la diferencia entre un ensayo y
  // un documento cobrado a un cliente.
  if (entornoAnexos(ambiente) !== ambiente) {
    return {
      error:
        ambiente === "pruebas"
          ? "La cuenta de ensayo tiene cargada una clave de producción: un envío de prueba se firmaría de verdad. Revisa FTD_API_KEY en el servidor."
          : "La cuenta de producción tiene cargada una clave de pruebas: el documento no tendría validez. Revisa FTD_API_KEY_PROD en el servidor.",
    };
  }
  const titulo = limpio(datos.titulo).slice(0, 200);
  if (!titulo) return { error: "Ponle un título al anexo." };
  if (!datos.pdf?.length) return { error: "Falta el archivo del anexo." };
  if (datos.pdf.length > MAXIMO_BYTES) return { error: "El archivo pasa de 10 MB." };
  if (datos.pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return { error: "El archivo no es un PDF." };
  }

  const entorno = ambiente;
  const sha256 = crypto.createHash("sha256").update(datos.pdf).digest("hex");

  // En el ensayo, los correos van a quien ensaya, no a los firmantes reales.
  const pedidos = datos.firmantes;
  const firmantes =
    ambiente === "pruebas" && datos.correoEnsayo
      ? correosDeEnsayo(pedidos, datos.correoEnsayo)
      : pedidos;

  try {
    const repetido = await prisma.anexoFirma.findFirst({
      where: { archivo_sha256: sha256, entorno, estado: { in: ESTADOS_ACTIVOS } },
      orderBy: { created_at: "desc" },
    });
    if (repetido) {
      const donde = ambiente === "pruebas" ? "en el ensayo" : "en producción";
      return {
        error:
          repetido.estado === "COMPLETADO"
            ? `Este mismo PDF ya se firmó ${donde} (${repetido.ftd_codigo || repetido.titulo}). Si de verdad va otra vez, cancela el envío anterior.`
            : repetido.estado === "PROGRAMADO"
              ? `Este mismo PDF ya está programado ${donde} para el ${formatoFechaHoraChile(repetido.programado_para)} (hora de Chile). Cancélalo primero si quieres cambiarlo.`
              : `Este mismo PDF ya está en firma ${donde} (${repetido.ftd_codigo || repetido.titulo}).${ambiente === "produccion" ? " Reenviarlo cuesta otro documento." : ""}`,
      };
    }

    let fila: AnexoFirma;
    try {
      fila = await prisma.anexoFirma.create({
        data: {
          titulo,
          entorno,
          tramite_notarial: datos.tramite,
          idempotency_key: `anexo-${sha256.slice(0, 24)}-${Date.now()}`,
          estado: datos.programadoPara ? "PROGRAMADO" : "PREPARANDO",
          programado_para: datos.programadoPara ?? null,
          // A quien le va a llegar: se ve en el historial mientras espera, y
          // es lo que usa el programador al enviar.
          firmantes: datos.programadoPara
            ? (firmantes.map((f) => ({ ...f, estado: "PENDIENTE" })) as any)
            : undefined,
          archivo_nombre: limpio(datos.archivoNombre).slice(0, 255) || "anexo.pdf",
          archivo_bytes: datos.pdf.length,
          archivo_sha256: sha256,
          original: datos.pdf,
          firmantes_pedidos: pedidos as any,
          nota: limpio(datos.nota) || null,
          enviado_por: datos.enviadoPor,
        },
      });
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") {
        return { error: "Este mismo PDF se está enviando desde otra pestaña o por otra persona." };
      }
      throw e;
    }

    if (datos.programadoPara) return { success: true, id: fila.id, codigo: "" };
    return await despacharAnexo(fila, datos.pdf, firmantes, ambiente);
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/** Llama a FirmaTuDocu con una fila que ya esta en PREPARANDO. */
async function despacharAnexo(
  fila: AnexoFirma,
  pdf: Buffer,
  firmantes: FtdNuevoFirmante[],
  ambiente: Ambiente,
): Promise<ResultadoAnexo> {
  const cred = credDe(ambiente);
  try {
    let doc: FtdDocumento;
    try {
      doc = await crearDocumento(
        {
          titulo: fila.titulo,
          pdf,
          firmantes,
          // El que quedo guardado al crear o programar el envio.
          tramiteNotarial: tramiteValido(fila.tramite_notarial) ?? "COPIA_AUTORIZADA",
          firmaEnOrden: false,
          avisarFirmantes: true,
          referenciaExterna: fila.id,
          metadatos: { origen: "portal-pagos", modulo: "anexos", ambiente },
        },
        fila.idempotency_key,
        cred,
      );
    } catch (e) {
      if (e instanceof FirmaTuDocuError && e.codigo === "idempotencia_en_conflicto") {
        const existente = await buscarPorReferencia(fila.id, cred).catch(() => null);
        if (existente) {
          const act = await sincronizarAnexo(fila, existente);
          return { success: true, id: act.id, codigo: existente.codigo };
        }
      }
      const msg = mensajeDeError(e);
      // 4xx (salvo 429): FirmaTuDocu no creo nada, la fila queda en ERROR y
      // libera la huella para volver a intentarlo. 5xx o conexion cortada:
      // queda PREPARANDO, porque el documento pudo haberse creado igual.
      const definitivo = e instanceof FirmaTuDocuError && e.status >= 400 && e.status < 500 && e.status !== 429;
      await prisma.anexoFirma.update({
        where: { id: fila.id },
        data: definitivo ? { estado: "ERROR", error: msg } : { error: msg },
      });
      return {
        error: definitivo
          ? msg
          : `${msg} El envío quedó pendiente: aprieta "Actualizar" en el historial antes de volver a enviarlo, para no pagarlo dos veces.`,
      };
    }

    const actual = await sincronizarAnexo(fila, doc);
    return { success: true, id: actual.id, codigo: doc.codigo };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

function fecha(s: string | null | undefined): Date | null {
  return s ? new Date(s) : null;
}

/** Un aviso atrasado no devuelve el documento a un estado anterior. */
const AVANCE: Record<string, number> = {
  ERROR: 0,
  PROGRAMADO: 0,
  PREPARANDO: 0,
  PROCESANDO: 0,
  EN_FIRMA: 1,
  EN_NOTARIA: 2,
  COMPLETADO: 3,
  CANCELADO: 3,
};

/**
 * Lleva a la fila local lo que dice FirmaTuDocu (estado, fechas, firmantes) y,
 * cuando vuelve del notario, guarda el PDF notariado. Segura de repetir: la
 * usan el webhook y el boton "Actualizar" del historial.
 */
export async function sincronizarAnexo(recibida: AnexoFirma, doc: FtdDocumento): Promise<AnexoFirma> {
  const previa = (await prisma.anexoFirma.findUnique({ where: { id: recibida.id } })) ?? recibida;
  if ((AVANCE[doc.estado] ?? 0) < (AVANCE[previa.estado] ?? 0)) return previa;

  const firmaronAntes = ((previa.firmantes as any[]) || []).filter((f) => f?.estado === "FIRMADO").length;
  const firmaronAhora = doc.firmantes.filter((f) => f.estado === "FIRMADO").length;
  if (doc.estado === previa.estado && firmaronAhora < firmaronAntes) return previa;

  const estado = doc.estado === "PROCESANDO" ? "PREPARANDO" : doc.estado;
  const ganada = await prisma.anexoFirma.updateMany({
    where: { id: previa.id, estado: previa.estado },
    data: {
      ftd_document_id: doc.id,
      ftd_codigo: doc.codigo,
      // El que FirmaTuDocu dice que tiene, no el que se pidio.
      tramite_notarial: doc.tramiteNotarial || previa.tramite_notarial,
      estado,
      firmantes: doc.firmantes.map((f) => ({ ...f, urlFirma: null })) as any,
      url_verificacion: doc.urlVerificacion,
      enviado_en: fecha(doc.enviadoEn) ?? previa.enviado_en,
      firmado_en: fecha(doc.firmadoEn),
      notariado_en: fecha(doc.notariadoEn),
      cancelado_en: doc.estado === "CANCELADO" ? previa.cancelado_en ?? new Date() : previa.cancelado_en,
      error: null,
    },
  });
  if (ganada.count === 0) {
    // Otro aviso se adelanto: ese escribe la auditoria.
    return prisma.anexoFirma.findUniqueOrThrow({ where: { id: previa.id } });
  }
  let actual = await prisma.anexoFirma.findUniqueOrThrow({ where: { id: previa.id } });

  // Auditoria: cada firma nueva, en el orden en que firmaron.
  const yaFirmados = new Set(((previa.firmantes as any[]) || []).filter((f) => f?.estado === "FIRMADO").map((f) => f.id));
  const nuevas = doc.firmantes
    .filter((f) => f.estado === "FIRMADO" && !yaFirmados.has(f.id))
    .sort((a, b) => String(a.firmadoEn || "").localeCompare(String(b.firmadoEn || "")));
  for (const f of nuevas) {
    await anotar(actual, "UPDATE", `Firmó el anexo ${f.nombre}${f.rol ? ` (${f.rol})` : ""} <${f.email}>`);
  }
  if (previa.estado !== actual.estado) {
    await anotar(actual, actual.estado === "CANCELADO" ? "DELETE" : "UPDATE", `Anexo ${ETIQUETA[actual.estado] || actual.estado}`);
  }

  // Volvio del notario: se guarda el PDF final junto al original.
  if (actual.estado === "COMPLETADO" && !actual.notariado && actual.ftd_document_id) {
    try {
      const pdf = await descargarArchivo(actual.ftd_document_id, "notariado", credDeFila(actual.entorno));
      actual = await prisma.anexoFirma.update({ where: { id: actual.id }, data: { notariado: pdf } });
      await anotar(actual, "UPDATE", "PDF notariado guardado en el módulo");
    } catch (e) {
      console.error("[anexos] no se pudo guardar el PDF notariado", actual.id, e);
      await prisma.anexoFirma
        .update({ where: { id: actual.id }, data: { error: 'No se pudo guardar el PDF notariado: aprieta "Actualizar".' } })
        .catch(() => {});
    }
  }

  return actual;
}

export const ETIQUETA: Record<string, string> = {
  PROGRAMADO: "programado",
  PREPARANDO: "preparándose",
  EN_FIRMA: "en firma",
  EN_NOTARIA: "firmado por todos, en la notaría",
  COMPLETADO: "completado (vuelto del notario)",
  CANCELADO: "cancelado",
  ERROR: "con error",
};

/**
 * Deja el rastro en Auditoria (/admin/audit). Sin user_id: los avisos de
 * FirmaTuDocu no los dispara ninguna persona. Nunca tumba el flujo.
 */
export async function anotar(
  anexo: Pick<AnexoFirma, "id" | "titulo" | "ftd_codigo" | "entorno">,
  accion: "CREATE" | "UPDATE" | "DELETE" | "OTHER",
  detalle: string,
  quien?: { id?: string | null; email?: string | null },
): Promise<void> {
  const codigo = anexo.ftd_codigo ? ` (${anexo.ftd_codigo})` : "";
  const prueba = anexo.entorno === "pruebas" ? " [ambiente de pruebas]" : "";
  try {
    await prisma.auditLog.create({
      data: {
        action: accion,
        entity: "AnexoFirma",
        entity_id: anexo.id,
        details: `${detalle} — "${anexo.titulo}"${codigo}${prueba}`,
        user_id: quien?.id || null,
        user_email: quien?.email || null,
      },
    });
  } catch (e) {
    console.error("[anexos] no se pudo escribir la auditoría", e);
  }
}

/** Trae de FirmaTuDocu el estado de un envio (lo usa el boton "Actualizar"). */
export async function refrescarAnexo(fila: AnexoFirma): Promise<AnexoFirma> {
  // Un programado todavia no existe en FirmaTuDocu.
  if (fila.estado === "PROGRAMADO") return fila;
  const cred = credDeFila(fila.entorno);
  if (!fila.ftd_document_id) {
    const existente = await buscarPorReferencia(fila.id, cred);
    if (!existente) return fila;
    return sincronizarAnexo(fila, existente);
  }
  const doc = await obtenerDocumento(fila.ftd_document_id, cred);
  return sincronizarAnexo(fila, doc);
}

/**
 * Repite en produccion un anexo que ya se ensayo: mismo PDF (el guardado, no
 * uno nuevo) y los firmantes TAL COMO se escribieron, con sus correos de
 * verdad. Asi lo que se firma es exactamente lo que se reviso en el ensayo y
 * nadie retipea un correo.
 */
export async function repetirEnProduccion(
  fila: AnexoFirma,
  enviadoPor: string,
  tramite: TramiteNotarial,
  programadoPara?: Date,
): Promise<ResultadoAnexo> {
  if (fila.entorno !== "pruebas") return { error: "Este envío ya es de producción." };
  if (!fila.original) return { error: "No quedó guardado el PDF de este ensayo: vuelve a subirlo." };
  const pedidos = (fila.firmantes_pedidos as unknown as FtdNuevoFirmante[] | null) || null;
  if (!pedidos?.length) {
    return { error: "Este ensayo es anterior al modo de prueba y no guardó los firmantes: vuelve a cargarlo a mano." };
  }
  return enviarAnexoAFirma({
    titulo: fila.titulo,
    pdf: Buffer.from(fila.original),
    archivoNombre: fila.archivo_nombre,
    firmantes: pedidos,
    nota: fila.nota || undefined,
    enviadoPor,
    tramite,
    ambiente: "produccion",
    programadoPara,
  });
}

/**
 * Una vuelta del programador (src/lib/programadorAnexos.ts): vence los que se
 * pasaron de hora, retoma los que quedaron a medias y manda los que tocan.
 */
export async function revisarAnexosProgramados(): Promise<void> {
  const ahora = Date.now();
  const limite = new Date(ahora - VENCE_DESPUES_MS);

  const vencidos = await prisma.anexoFirma.findMany({
    where: { estado: "PROGRAMADO", programado_para: { lt: limite } },
    select: { id: true, titulo: true, ftd_codigo: true, entorno: true },
  });
  for (const v of vencidos) {
    const r = await prisma.anexoFirma.updateMany({
      where: { id: v.id, estado: "PROGRAMADO" },
      data: { estado: "ERROR", error: "No se pudo enviar a la hora programada y ya pasaron más de 6 horas: no se envió ni se cobró." },
    });
    if (r.count) await anotar(v, "OTHER", "El envío programado venció sin salir");
  }

  // Quedaron a medias (reinicio o corte de red justo al enviar).
  const quieto = new Date(ahora - RETOMAR_DESPUES_MS);
  const aMedias = await prisma.anexoFirma.findMany({
    where: { estado: "PREPARANDO", ftd_document_id: null, programado_para: { gte: limite }, updated_at: { lt: quieto } },
    select: { id: true },
  });
  for (const { id } of aMedias) {
    const r = await prisma.anexoFirma.updateMany({
      where: { id, estado: "PREPARANDO", ftd_document_id: null, updated_at: { lt: quieto } },
      data: { updated_at: new Date() },
    });
    if (r.count) await enviarProgramado(id, true);
  }

  const listos = await prisma.anexoFirma.findMany({
    where: { estado: "PROGRAMADO", programado_para: { gte: limite, lte: new Date(ahora) } },
    select: { id: true, entorno: true },
    orderBy: { programado_para: "asc" },
  });
  for (const { id, entorno } of listos) {
    const ambiente: Ambiente = entorno === "pruebas" ? "pruebas" : "produccion";
    // Sin clave, o con la del otro ambiente, no se manda: queda esperando con
    // el motivo a la vista, por si se corrige antes de que venza.
    if (!anexosConfigurados(ambiente) || entornoAnexos(ambiente) !== ambiente) {
      await prisma.anexoFirma.updateMany({
        where: { id, estado: "PROGRAMADO" },
        data: { error: "La cuenta de FirmaTuDocu no está bien configurada en el servidor: el envío sigue esperando." },
      });
      continue;
    }
    // Tomarlo es atomico: si justo lo cancelaron, no sale.
    const r = await prisma.anexoFirma.updateMany({
      where: { id, estado: "PROGRAMADO" },
      data: { estado: "PREPARANDO", error: null },
    });
    if (r.count) await enviarProgramado(id, false);
  }
}

async function enviarProgramado(id: string, retomando: boolean): Promise<void> {
  const fila = await prisma.anexoFirma.findUnique({ where: { id } });
  if (!fila) return;
  const ambiente: Ambiente = fila.entorno === "pruebas" ? "pruebas" : "produccion";
  try {
    if (retomando) {
      // Primero se pregunta si alcanzo a crearse, para no crear otro.
      const existente = await buscarPorReferencia(fila.id, credDe(ambiente));
      if (existente) {
        await sincronizarAnexo(fila, existente);
        return;
      }
    }
    const firmantes = ((fila.firmantes as any[]) || []).map(
      (f): FtdNuevoFirmante => ({
        nombre: f.nombre,
        rut: f.rut,
        email: f.email,
        celular: f.celular || undefined,
        rol: f.rol || undefined,
      }),
    );
    if (!fila.original || !firmantes.length) {
      await prisma.anexoFirma.update({
        where: { id },
        data: { estado: "ERROR", error: "Al envío programado le falta el PDF o los firmantes: no se envió." },
      });
      return;
    }
    const r = await despacharAnexo(fila, Buffer.from(fila.original), firmantes, ambiente);
    await anotar(
      fila,
      "OTHER",
      "error" in r
        ? `El envío programado por ${fila.enviado_por} no salió: ${r.error}`
        : `Salió el envío programado por ${fila.enviado_por} (${r.codigo})`,
    );
  } catch (e) {
    console.error("[anexos-programados] fallo el envio", id, e);
    await prisma.anexoFirma.update({ where: { id }, data: { error: mensajeDeError(e) } }).catch(() => {});
  }
}
