/**
 * Cliente del webhook de correo (n8n).
 *
 * El portal NO manda correos: llama a un webhook de n8n que tiene, por dentro,
 * un Switch que reparte por "buzon" (cindy | denisse) hacia el nodo Gmail de
 * la cuenta que corresponde, y esas si mandan el correo real desde
 * postventa@lomasdelmar.cl o postventa@libertadyalegria.cl. El portal nunca
 * ve ni guarda ninguna credencial de Google.
 *
 * Que proyecto sale por que buzon es una regla de negocio (Arena y Sol sale
 * por la cuenta de Lomas del Mar), no un dato de conexion, asi que vive acá
 * igual que PROJECT_INSTANCE en evolution.ts.
 */

export type Buzon = "cindy" | "denisse";

const BUZON_BY_PROJECT: Record<string, Buzon> = {
  "libertad-y-alegria": "denisse",
  "arena-y-sol": "cindy",
  "lomas-del-mar": "cindy",
};

const DEFAULT_TIMEOUT_MS = 20_000;
/** Con adjuntos el cuerpo pesa varios MB y Gmail tarda mas en aceptarlo. */
const ATTACHMENT_TIMEOUT_MS = 60_000;

export function knownEmailProjectSlugs(): string[] {
  return Object.keys(BUZON_BY_PROJECT);
}

export function buzonForProject(projectSlug: string): Buzon | null {
  return BUZON_BY_PROJECT[projectSlug] ?? null;
}

function webhookUrl(): string {
  return process.env.N8N_EMAIL_WEBHOOK_URL || "";
}

/**
 * true cuando estan las tres variables que hacen falta para poder llamar al
 * webhook. Se separa de sendEmail para que la pantalla pueda avisar "falta
 * configurar" en vez de que cada envio reviente con un error críptico.
 */
export function emailWebhookConfigured(): boolean {
  return Boolean(
    process.env.N8N_EMAIL_WEBHOOK_URL &&
      process.env.N8N_EMAIL_WEBHOOK_AUTH_HEADER &&
      process.env.N8N_EMAIL_WEBHOOK_AUTH_VALUE
  );
}

export type EmailPayload = {
  buzon: Buzon;
  modo: "REAL" | "PRUEBA";
  to: string;
  /**
   * Copia oculta, direcciones separadas por coma ("" = sin copia). En n8n el
   * nodo Gmail la toma en Options → BCC desde body.bcc.
   */
  bcc?: string;
  subject: string;
  html: string;
  texto: string;
  proyectoSlug: string;
  proyectoNombre: string;
  clienteNombre: string;
  clienteRut: string;
  clienteLote: string;
  clienteEtapa: string;
  reservaId: string | null;
  mensajeId: string;
  tandaId: string;
  indice: number;
  total: number;
  enviadoPor: string;
  /**
   * Archivos adjuntos en base64 (sin el prefijo "data:"). En n8n, el nodo
   * "Adjuntos a binario" los convierte en binarios adjunto_0, adjunto_1...
   * que el nodo Gmail adjunta al correo.
   */
  adjuntos?: EmailAttachmentPayload[];
};

export type EmailAttachmentPayload = { nombre: string; mimetype: string; base64: string };

/**
 * Referencia de Gmail del correo que salio. n8n la devuelve porque el Webhook
 * responde "When Last Node Finishes" con la salida del nodo Gmail ({id,
 * threadId}). Puede venir vacia si n8n todavia responde al recibir: el envio
 * igual cuenta como hecho, solo que esa respuesta no queda amarrada al hilo.
 */
export type GmailRef = { messageId: string; threadId: string };

export type SendResult = { ok: true; gmail: GmailRef | null } | { ok: false; error: string };

/** Saca {id, threadId} de lo que respondio n8n, venga como objeto o como lista. */
function readGmailRef(data: any): GmailRef | null {
  const item = Array.isArray(data) ? data[0] : data;
  const src = item?.json ?? item;
  const messageId = typeof src?.id === "string" ? src.id : null;
  const threadId = typeof src?.threadId === "string" ? src.threadId : null;
  if (!messageId || !threadId) return null;
  return { messageId: messageId.slice(0, 100), threadId: threadId.slice(0, 100) };
}

async function postToWebhook(body: Record<string, unknown>, timeoutMs: number): Promise<SendResult> {
  const url = webhookUrl();
  const authHeader = process.env.N8N_EMAIL_WEBHOOK_AUTH_HEADER;
  const authValue = process.env.N8N_EMAIL_WEBHOOK_AUTH_VALUE;

  if (!url || !authHeader || !authValue) {
    return { ok: false, error: "Falta configurar el webhook de correo (N8N_EMAIL_WEBHOOK_*)" };
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [authHeader]: authValue,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    const text = await res.text().catch(() => "");

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ok: false, error: "El webhook rechazó la autorización (revisa el secreto)" };
      }
      return {
        ok: false,
        error: text ? `n8n respondió ${res.status}: ${text.slice(0, 300)}` : `n8n respondió ${res.status}`,
      };
    }

    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: true, gmail: readGmailRef(data) };
  } catch (error: any) {
    const reason =
      error?.name === "TimeoutError" || error?.name === "AbortError"
        ? `El webhook no respondió en ${timeoutMs / 1000}s`
        : error?.message || "No se pudo contactar el webhook de correo";
    return { ok: false, error: reason };
  }
}

/**
 * Llama al webhook de n8n para un solo correo. El nodo Webhook de n8n esta
 * configurado en "When Last Node Finishes", asi que la respuesta HTTP refleja
 * si Gmail realmente acepto el envio, no solo si n8n recibio la llamada.
 */
export async function sendEmail(payload: EmailPayload): Promise<SendResult> {
  const body = {
    buzon: payload.buzon,
    modo: payload.modo,
    to: payload.to,
    bcc: payload.bcc ?? "",
    subject: payload.subject,
    html: payload.html,
    texto: payload.texto,
    proyecto_slug: payload.proyectoSlug,
    proyecto_nombre: payload.proyectoNombre,
    cliente_nombre: payload.clienteNombre,
    cliente_rut: payload.clienteRut,
    cliente_lote: payload.clienteLote,
    cliente_etapa: payload.clienteEtapa,
    reserva_id: payload.reservaId,
    mensaje_id: payload.mensajeId,
    tanda_id: payload.tandaId,
    indice: payload.indice,
    total: payload.total,
    enviado_por: payload.enviadoPor,
    adjuntos: payload.adjuntos ?? [],
    cantidad_adjuntos: payload.adjuntos?.length ?? 0,
  };
  return postToWebhook(body, payload.adjuntos?.length ? ATTACHMENT_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
}

/**
 * Contesta un correo del cliente dentro del mismo hilo de Gmail. En n8n la
 * rama "RESPUESTA" usa la operacion Reply del nodo Gmail sobre el mensaje del
 * cliente (gmail_message_id), asi que Gmail le pone "Re:" y los encabezados
 * de hilo, y al cliente le aparece dentro de la misma conversacion.
 */
export async function sendEmailReply(payload: {
  buzon: Buzon;
  /** Id de Gmail del mensaje del cliente al que se responde. */
  gmailMessageId: string;
  html: string;
  texto: string;
  proyectoSlug: string;
  mensajeId: string;
  enviadoPor: string;
}): Promise<SendResult> {
  return postToWebhook(
    {
      buzon: payload.buzon,
      modo: "RESPUESTA",
      responder_a: payload.gmailMessageId,
      html: payload.html,
      texto: payload.texto,
      proyecto_slug: payload.proyectoSlug,
      mensaje_id: payload.mensajeId,
      enviado_por: payload.enviadoPor,
      adjuntos: [],
      cantidad_adjuntos: 0,
    },
    DEFAULT_TIMEOUT_MS
  );
}
