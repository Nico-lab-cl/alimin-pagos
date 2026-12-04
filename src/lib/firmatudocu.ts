import crypto from "crypto";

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
  tramiteNotarial: string;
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

export function firmaTuDocuConfigurado(): boolean {
  return Boolean(process.env.FTD_API_URL && process.env.FTD_API_KEY);
}

/**
 * true si la clave es del ambiente de pruebas. En pruebas nada se firma de
 * verdad, pero los correos SI salen: por eso el portal manda todo a la casilla
 * de quien envia, nunca a los clientes.
 */
export function esAmbienteDePruebas(): boolean {
  const key = process.env.FTD_API_KEY || "";
  const url = process.env.FTD_API_URL || "";
  return key.startsWith("ftd_test_") || url.includes("sandbox.");
}

function base(): { url: string; key: string } {
  const url = (process.env.FTD_API_URL || "").replace(/\/+$/, "");
  const key = process.env.FTD_API_KEY || "";
  if (!url || !key) {
    throw new FirmaTuDocuError(0, "sin_configurar", "Falta configurar FTD_API_URL y FTD_API_KEY en el servidor.");
  }
  return { url, key };
}

async function llamar(
  path: string,
  init: RequestInit & { idempotencyKey?: string } = {},
): Promise<Response> {
  const { url, key } = base();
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

async function json<T>(path: string, init?: RequestInit & { idempotencyKey?: string }): Promise<T> {
  const res = await llamar(path, init);
  return (await res.json()) as T;
}

export function obtenerCuenta(): Promise<FtdCuenta> {
  return json<FtdCuenta>("/cuenta");
}

/**
 * Crea el documento y lo envia a firma (POST /documentos, forma JSON con el
 * PDF en base64). `idempotencyKey` es obligatoria aca: un reintento con la
 * misma llave devuelve el documento ya creado en vez de crear (y cobrar) otro.
 */
export function crearDocumento(doc: FtdNuevoDocumento, idempotencyKey: string): Promise<FtdDocumento> {
  return json<FtdDocumento>("/documentos", {
    method: "POST",
    idempotencyKey,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      titulo: doc.titulo,
      archivoBase64: doc.pdf.toString("base64"),
      firmantes: doc.firmantes,
      firmaEnOrden: doc.firmaEnOrden ?? false,
      // Lo que hace FirmaTuDocu por defecto: copia autorizada, sin express.
      tramiteNotarial: "COPIA_AUTORIZADA",
      notariaExpress: false,
      avisarFirmantes: doc.avisarFirmantes ?? true,
      referenciaExterna: doc.referenciaExterna,
      metadatos: doc.metadatos,
    }),
  });
}

export function obtenerDocumento(id: string): Promise<FtdDocumento> {
  return json<FtdDocumento>(`/documentos/${encodeURIComponent(id)}`);
}

/** Documento con esa referenciaExterna (el id de la fila local), o null. */
export async function buscarPorReferencia(referencia: string): Promise<FtdDocumento | null> {
  const r = await json<{ datos: FtdDocumento[] }>(
    `/documentos?referenciaExterna=${encodeURIComponent(referencia)}&limite=1`,
  );
  return r.datos?.[0] ?? null;
}

export function cancelarDocumento(id: string): Promise<FtdDocumento> {
  return json<FtdDocumento>(`/documentos/${encodeURIComponent(id)}/cancelar`, { method: "POST" });
}

export function reenviarAviso(id: string, firmanteId: string): Promise<{ reenviado: boolean }> {
  return json(`/documentos/${encodeURIComponent(id)}/firmantes/${encodeURIComponent(firmanteId)}/reenviar-aviso`, {
    method: "POST",
  });
}

/** Descarga el PDF: "notariado" (el final), "firmado" o "original". */
export async function descargarArchivo(
  id: string,
  tipo: "notariado" | "firmado" | "original" = "notariado",
): Promise<Buffer> {
  const res = await llamar(`/documentos/${encodeURIComponent(id)}/archivo?tipo=${tipo}`);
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
