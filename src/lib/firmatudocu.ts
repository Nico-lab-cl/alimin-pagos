import crypto from "crypto";
import type { TramiteNotarial } from "@/lib/tramiteNotarial";

/**
 * Cliente de la API v1 de FirmaTuDocu (firma electronica + notario).
 * Documentacion: https://sandbox.firmatudocu.cl/desarrolladores
 *
 * Solo corre en el servidor: la clave permite enviar documentos a nombre de la
 * inmobiliaria. Variables de entorno:
 *   FTD_API_URL         https://sandbox.firmatudocu.cl/api/v1 (pruebas) o
 *                       https://firmatudocu.cl/api/v1 (produccion)
 *   FTD_API_KEY         ftd_test_... o ftd_live_..., segun el ambiente
 *   FTD_WEBHOOK_SECRET  whsec_... del webhook creado en el portal de FirmaTuDocu
 */

export type FtdEstado =
  | "PROCESANDO"
  | "BORRADOR"
  | "EN_FIRMA"
  | "EN_NOTARIA"
  | "COMPLETADO"
  | "CANCELADO";

export interface FtdFirmante {
  id: string;
  orden: number;
  nombre: string;
  rut: string;
  email: string;
  celular: string | null;
  rol: string;
  estado: "PENDIENTE" | "FIRMADO";
  enTurno: boolean;
  firmadoEn: string | null;
  urlFirma: string | null;
}

export interface FtdDocumento {
  id: string;
  codigo: string;
  titulo: string;
  estado: FtdEstado;
  tramiteNotarial: TramiteNotarial;
  notariaExpress: boolean;
  firmaEnOrden: boolean;
  avisarFirmantes: boolean;
  referenciaExterna: string | null;
  metadatos: Record<string, string> | null;
  urlVerificacion: string;
  creadoEn: string;
  enviadoEn: string | null;
  firmadoEn: string | null;
  notariadoEn: string | null;
  firmantes: FtdFirmante[];
  archivos: { original: string | null; firmado: string | null; notariado: string | null };
  sha256: { firmado: string | null; notariado: string | null };
}

export interface FtdCuenta {
  razonSocial: string;
  rut: string;
  entorno: "pruebas" | "produccion";
  modalidad: string;
  enviosDisponibles: number | null;
  notariaExpressDisponible: boolean;
}

export interface FtdNuevoFirmante {
  nombre: string;
  rut: string;
  email: string;
  celular?: string;
  rol?: string;
}

export interface FtdNuevoDocumento {
  titulo: string;
  pdf: Buffer;
  firmantes: FtdNuevoFirmante[];
  /** Obligatorio a proposito: define el precio, no puede quedar por defecto. */
  tramiteNotarial: TramiteNotarial;
  firmaEnOrden?: boolean;
  avisarFirmantes?: boolean;
  referenciaExterna?: string;
  metadatos?: Record<string, string>;
}

/** Error de la API con su `codigo` estable (ver "Errores" en la documentacion). */
export class FirmaTuDocuError extends Error {
  constructor(
    public status: number,
    public codigo: string,
    message: string,
    public detalles?: { campo: string; mensaje: string }[],
  ) {
    super(message);
    this.name = "FirmaTuDocuError";
  }
}

/**
 * FirmaTuDocu habilito los dos ambientes a la vez (10-12-2026), asi que el
 * portal guarda dos juegos de credenciales y cada envio dice cual usa:
 *
 *   "principal"  FTD_API_URL / FTD_API_KEY            contrato de reserva y promesa
 *   "produccion" FTD_API_URL_PROD / FTD_API_KEY_PROD  firma de anexos (firma real)
 *
 * El ambiente ("pruebas" o "produccion") NO se elige: sale de la clave de cada
 * juego, asi que no hay forma de guardar un envio con el ambiente equivocado.
 */
export type Credencial = "principal" | "produccion";

export type Entorno = "pruebas" | "produccion";

const VARIABLES: Record<Credencial, { url: string; key: string }> = {
  principal: { url: "FTD_API_URL", key: "FTD_API_KEY" },
  produccion: { url: "FTD_API_URL_PROD", key: "FTD_API_KEY_PROD" },
};

function leer(cred: Credencial): { url: string; key: string } {
  const v = VARIABLES[cred];
  return { url: (process.env[v.url] || "").replace(/\/+$/, ""), key: process.env[v.key] || "" };
}

export function firmaTuDocuConfigurado(cred: Credencial = "principal"): boolean {
  const { url, key } = leer(cred);
  return Boolean(url && key);
}

/** Las variables que faltan, para decirlo en pantalla sin adivinar. */
export function variablesQueFaltan(cred: Credencial): string[] {
  const { url, key } = leer(cred);
  const v = VARIABLES[cred];
  return [...(url ? [] : [v.url]), ...(key ? [] : [v.key])];
}

/**
 * true si la clave es del ambiente de pruebas. En pruebas nada se firma de
 * verdad, pero los correos SI salen: por eso el portal manda todo a la casilla
 * de quien envia, nunca a los clientes.
 */
export function esAmbienteDePruebas(cred: Credencial = "principal"): boolean {
  const { url, key } = leer(cred);
  return key.startsWith("ftd_test_") || url.includes("sandbox.");
}

/** El ambiente real de ese juego de credenciales, leido de la clave. */
export function entornoDe(cred: Credencial = "principal"): Entorno {
  return esAmbienteDePruebas(cred) ? "pruebas" : "produccion";
}

function base(cred: Credencial = "principal"): { url: string; key: string } {
  const { url, key } = leer(cred);
  if (!url || !key) {
    const faltan = variablesQueFaltan(cred).join(" y ");
    throw new FirmaTuDocuError(0, "sin_configurar", `Falta configurar ${faltan} en el servidor.`);
  }
  return { url, key };
}

async function llamar(
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
  cred: Credencial = "principal",
): Promise<Response> {
  const { url, key } = base(cred);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${key}`);
  if (init.idempotencyKey) headers.set("Idempotency-Key", init.idempotencyKey);

  const res = await fetch(`${url}${path}`, {
    ...init,
    headers,
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(60_000),
  });

  if (!res.ok) {
    let codigo = "error_http";
    let mensaje = `FirmaTuDocu respondió ${res.status}`;
    let detalles: { campo: string; mensaje: string }[] | undefined;
    try {
      const body = await res.json();
      codigo = body?.error?.codigo || codigo;
      mensaje = body?.error?.mensaje || mensaje;
      detalles = body?.error?.detalles;
    } catch {
      // cuerpo no JSON: queda el mensaje generico
    }
    throw new FirmaTuDocuError(res.status, codigo, mensaje, detalles);
  }
  return res;
}

async function json<T>(
  path: string,
  init?: RequestInit & { idempotencyKey?: string },
  cred: Credencial = "principal",
): Promise<T> {
  const res = await llamar(path, init, cred);
  return (await res.json()) as T;
}

export function obtenerCuenta(cred: Credencial = "principal"): Promise<FtdCuenta> {
  return json<FtdCuenta>("/cuenta", undefined, cred);
}

/**
 * Crea el documento y lo envia a firma (POST /documentos, forma JSON con el
 * PDF en base64). `idempotencyKey` es obligatoria aca: un reintento con la
 * misma llave devuelve el documento ya creado en vez de crear (y cobrar) otro.
 */
export function crearDocumento(
  doc: FtdNuevoDocumento,
  idempotencyKey: string,
  cred: Credencial = "principal",
): Promise<FtdDocumento> {
  return json<FtdDocumento>("/documentos", {
    method: "POST",
    idempotencyKey,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      titulo: doc.titulo,
      archivoBase64: doc.pdf.toString("base64"),
      firmantes: doc.firmantes,
      firmaEnOrden: doc.firmaEnOrden ?? false,
      tramiteNotarial: doc.tramiteNotarial,
      notariaExpress: false,
      avisarFirmantes: doc.avisarFirmantes ?? true,
      referenciaExterna: doc.referenciaExterna,
      metadatos: doc.metadatos,
    }),
  }, cred);
}

export function obtenerDocumento(id: string, cred: Credencial = "principal"): Promise<FtdDocumento> {
  return json<FtdDocumento>(`/documentos/${encodeURIComponent(id)}`, undefined, cred);
}

/** Documento con esa referenciaExterna (el id de la fila local), o null. */
export async function buscarPorReferencia(
  referencia: string,
  cred: Credencial = "principal",
): Promise<FtdDocumento | null> {
  const r = await json<{ datos: FtdDocumento[] }>(
    `/documentos?referenciaExterna=${encodeURIComponent(referencia)}&limite=1`,
    undefined,
    cred,
  );
  return r.datos?.[0] ?? null;
}

export function cancelarDocumento(id: string, cred: Credencial = "principal"): Promise<FtdDocumento> {
  return json<FtdDocumento>(`/documentos/${encodeURIComponent(id)}/cancelar`, { method: "POST" }, cred);
}

export function reenviarAviso(
  id: string,
  firmanteId: string,
  cred: Credencial = "principal",
): Promise<{ reenviado: boolean }> {
  return json(
    `/documentos/${encodeURIComponent(id)}/firmantes/${encodeURIComponent(firmanteId)}/reenviar-aviso`,
    { method: "POST" },
    cred,
  );
}

/** Descarga el PDF: "notariado" (el final), "firmado" o "original". */
export async function descargarArchivo(
  id: string,
  tipo: "notariado" | "firmado" | "original" = "notariado",
  cred: Credencial = "principal",
): Promise<Buffer> {
  const res = await llamar(`/documentos/${encodeURIComponent(id)}/archivo?tipo=${tipo}`, undefined, cred);
  return Buffer.from(await res.arrayBuffer());
}

/** Solo en pruebas: firma por el siguiente firmante en turno. */
export function simularFirma(id: string): Promise<FtdDocumento> {
  return json<FtdDocumento>(`/sandbox/documentos/${encodeURIComponent(id)}/firmar`, { method: "POST" });
}

/** Solo en pruebas: da el documento por devuelto del notario (COMPLETADO). */
export function simularNotaria(id: string): Promise<FtdDocumento> {
  return json<FtdDocumento>(`/sandbox/documentos/${encodeURIComponent(id)}/notariar`, { method: "POST" });
}

/**
 * Verifica la cabecera FirmaTuDocu-Firma ("t=...,v1=...") de un webhook:
 * HMAC-SHA256 de `${t}.${cuerpo crudo}` con el secreto, y t a menos de 5
 * minutos. `cuerpo` tiene que ser el body tal como llego, sin re-serializar.
 */
export function verificarFirmaWebhook(
  cabecera: string | null,
  cuerpo: string,
  secreto: string,
  ahoraSeg = Date.now() / 1000,
): boolean {
  if (!cabecera || !secreto) return false;
  const partes: Record<string, string> = {};
  for (const p of cabecera.split(",")) {
    const i = p.indexOf("=");
    if (i > 0) partes[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  const t = partes.t;
  const v1 = partes.v1;
  if (!t || !v1) return false;
  if (!Number.isFinite(Number(t)) || Math.abs(ahoraSeg - Number(t)) > 300) return false;

  const esperada = crypto.createHmac("sha256", secreto).update(`${t}.`).update(cuerpo, "utf8").digest("hex");
  const a = Buffer.from(v1);
  const b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
