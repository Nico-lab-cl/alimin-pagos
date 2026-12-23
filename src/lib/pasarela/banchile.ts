/**
 * Cliente de la API Web Checkout de Banchile Pagos.
 * Doc: https://developers.banchilepagos.cl/documentacion#web-checkout
 *
 * Solo servidor: la secretKey nunca debe llegar al navegador.
 *
 * Ambientes:
 *  - pruebas:    https://checkout.test.banchilepagos.cl, con las credenciales
 *                genericas que Banchile publica en su guia de implementacion
 *                (son de todos los comercios, no mueven plata).
 *  - produccion: https://checkout.banchilepagos.cl, con BANCHILE_LOGIN y
 *                BANCHILE_SECRET_KEY, que llegan por correo despues de la
 *                certificacion.
 *
 * Sin BANCHILE_AMBIENTE=produccion siempre se usa pruebas.
 */
import crypto from "crypto";

export type AmbientePasarela = "pruebas" | "produccion";

// Credenciales PUBLICAS del sandbox, copiadas de la Guia de Implementacion de
// Banchile Pagos. No son secretas: cualquier comercio las usa para integrarse.
const LOGIN_PRUEBAS = "ffb78b93826239e1aa85a515aa961bd9";
const SECRET_PRUEBAS = "U87nG0kcCsjb61Mj";

const URLS: Record<AmbientePasarela, string> = {
  pruebas: "https://checkout.test.banchilepagos.cl",
  produccion: "https://checkout.banchilepagos.cl",
};

export function ambienteBanchile(): AmbientePasarela {
  return process.env.BANCHILE_AMBIENTE === "produccion" ? "produccion" : "pruebas";
}

function credenciales(ambiente: AmbientePasarela) {
  if (ambiente === "pruebas") {
    return { login: LOGIN_PRUEBAS, secretKey: SECRET_PRUEBAS };
  }
  const login = process.env.BANCHILE_LOGIN;
  const secretKey = process.env.BANCHILE_SECRET_KEY;
  if (!login || !secretKey) {
    throw new Error("Faltan BANCHILE_LOGIN y BANCHILE_SECRET_KEY para produccion");
  }
  return { login, secretKey };
}

/**
 * Objeto `auth` de cada peticion (WS-Security UsernameToken):
 * tranKey = Base64(SHA-256(nonce + seed + secretKey)), con el nonce CRUDO en la
 * formula y en Base64 en el cuerpo. El seed es la hora actual en ISO 8601;
 * Banchile rechaza (codigo 103) si se desvia mas de 5 minutos.
 */
export function autenticacion(ambiente: AmbientePasarela, ahora = new Date()) {
  const { login, secretKey } = credenciales(ambiente);
  const nonceCrudo = crypto.randomBytes(16).toString("hex");
  const seed = ahora.toISOString();
  const tranKey = crypto
    .createHash("sha256")
    .update(nonceCrudo + seed + secretKey)
    .digest("base64");
  return {
    login,
    tranKey,
    nonce: Buffer.from(nonceCrudo).toString("base64"),
    seed,
  };
}

export type EstadoBanchile = {
  status: string; // OK, FAILED, PENDING, APPROVED, REJECTED, APPROVED_PARTIAL, PARTIAL_EXPIRED
  reason?: string;
  message?: string;
  date?: string;
};

export type TransaccionBanchile = {
  status: EstadoBanchile;
  internalReference?: number;
  reference?: string;
  paymentMethod?: string;
  paymentMethodName?: string;
  issuerName?: string;
  amount?: { from?: { currency: string; total: number }; to?: { currency: string; total: number } };
  authorization?: string;
  receipt?: string;
  franchise?: string;
  refunded?: boolean;
  processorFields?: { keyword: string; value: unknown; displayOn?: string }[];
};

export type SesionBanchile = {
  requestId: number;
  status: EstadoBanchile;
  request?: { payment?: { reference?: string; amount?: { currency: string; total: number } } };
  payment?: TransaccionBanchile[] | null;
};

export class ErrorBanchile extends Error {
  estado?: EstadoBanchile;
  httpStatus?: number;
  constructor(message: string, estado?: EstadoBanchile, httpStatus?: number) {
    super(message);
    this.estado = estado;
    this.httpStatus = httpStatus;
  }
}

async function llamar<T>(ambiente: AmbientePasarela, ruta: string, cuerpo: Record<string, unknown>): Promise<T> {
  const res = await fetch(URLS[ambiente] + ruta, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ auth: autenticacion(ambiente), ...cuerpo }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const texto = await res.text();
  let datos: any = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    throw new ErrorBanchile(`Banchile respondio algo que no es JSON (HTTP ${res.status})`, undefined, res.status);
  }
  if (!res.ok || datos?.status?.status === "FAILED") {
    const estado: EstadoBanchile | undefined = datos?.status;
    throw new ErrorBanchile(
      `Banchile ${ruta}: ${estado?.message || "error"} (${estado?.reason || res.status})`,
      estado,
      res.status
    );
  }
  return datos as T;
}

export type DatosSesion = {
  referencia: string;
  descripcion: string;
  montoClp: number;
  expiraEn: Date;
  returnUrl: string;
  cancelUrl?: string;
  notificationUrl?: string;
  ipAddress: string;
  userAgent: string;
  comprador?: {
    rut?: string | null;
    nombre?: string | null;
    apellido?: string | null;
    email?: string | null;
    celular?: string | null;
  };
};

/** RUT como lo espera Banchile (CLRUT): sin puntos ni guion, con el digito verificador. */
function rutParaBanchile(rut?: string | null) {
  const limpio = (rut || "").replace(/[^0-9kK]/g, "").toUpperCase();
  return limpio.length >= 2 ? limpio : null;
}

/** POST /api/session: crea la sesion y devuelve requestId y processUrl. */
export async function crearSesion(ambiente: AmbientePasarela, datos: DatosSesion) {
  const rut = rutParaBanchile(datos.comprador?.rut);
  const buyer: Record<string, string> = {};
  if (rut) {
    buyer.document = rut;
    buyer.documentType = "CLRUT";
  }
  if (datos.comprador?.nombre) buyer.name = datos.comprador.nombre;
  if (datos.comprador?.apellido) buyer.surname = datos.comprador.apellido;
  if (datos.comprador?.email) buyer.email = datos.comprador.email;
  if (datos.comprador?.celular) buyer.mobile = datos.comprador.celular;

  return llamar<{ status: EstadoBanchile; requestId: number; processUrl: string }>(ambiente, "/api/session", {
    locale: "es_CL",
    ...(Object.keys(buyer).length ? { buyer } : {}),
    payment: {
      reference: datos.referencia,
      description: datos.descripcion.slice(0, 255),
      amount: { currency: "CLP", total: datos.montoClp },
      allowPartial: false,
    },
    expiration: datos.expiraEn.toISOString(),
    returnUrl: datos.returnUrl,
    ...(datos.cancelUrl ? { cancelUrl: datos.cancelUrl } : {}),
    ...(datos.notificationUrl ? { notificationUrl: datos.notificationUrl } : {}),
    ipAddress: datos.ipAddress,
    userAgent: datos.userAgent.slice(0, 255),
  });
}

/** POST /api/session/:requestId: estado de la sesion y sus transacciones. */
export async function consultarSesion(ambiente: AmbientePasarela, requestId: number) {
  return llamar<SesionBanchile>(ambiente, `/api/session/${requestId}`, {});
}

/**
 * POST /api/session/:requestId/cancel: cierra una sesion para que ya no se
 * pueda pagar. Banchile solo la acepta si no hay un pago aprobado; si no se
 * puede, responde FAILED (400, o 404 si la sesion no existe) y esto lanza
 * ErrorBanchile. La sesion cancelada queda REJECTED, que es un estado final.
 */
export async function cancelarSesion(ambiente: AmbientePasarela, requestId: number) {
  return llamar<{ status: EstadoBanchile; session?: SesionBanchile }>(ambiente, `/api/session/${requestId}/cancel`, {});
}

/**
 * Firma del aviso (webhook): SHA-256(requestId + status.status + status.date + secretKey),
 * en hex, opcionalmente con el prefijo "sha256:". Se compara en tiempo constante.
 */
export function firmaDeAvisoValida(
  ambiente: AmbientePasarela,
  aviso: { requestId?: number | string; status?: { status?: string; date?: string }; signature?: string }
): boolean {
  if (!aviso?.signature || aviso.requestId == null || !aviso.status?.status || !aviso.status?.date) return false;
  const { secretKey } = credenciales(ambiente);
  const recibida = aviso.signature.replace(/^sha256:/i, "").trim().toLowerCase();
  const esperada = crypto
    .createHash("sha256")
    .update(`${aviso.requestId}${aviso.status.status}${aviso.status.date}${secretKey}`)
    .digest("hex");
  if (recibida.length !== esperada.length) return false;
  return crypto.timingSafeEqual(Buffer.from(recibida), Buffer.from(esperada));
}

/** La transaccion aprobada de la sesion (puede haber rechazadas antes). */
export function transaccionAprobada(sesion: SesionBanchile): TransaccionBanchile | null {
  return (sesion.payment || []).find((t) => t.status?.status === "APPROVED") || null;
}

/**
 * El cliente ya puso la tarjeta y el banco aun no resuelve. La sesion dice
 * PENDING igual que si nadie la hubiera tocado; lo que cambia es que trae una
 * transaccion PENDING.
 */
export function transaccionEnProceso(sesion: SesionBanchile | null): boolean {
  return (sesion?.payment || []).some((t) => t.status?.status === "PENDING");
}

/** Ultimos 4 digitos de la tarjeta, si Banchile los informa. */
export function ultimosDigitos(t: TransaccionBanchile | null): string | null {
  const campo = t?.processorFields?.find((f) => f.keyword === "lastDigits");
  const valor = campo?.value != null ? String(campo.value).replace(/\D/g, "") : "";
  return valor ? valor.slice(-4) : null;
}
