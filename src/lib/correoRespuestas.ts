/**
 * Respuestas de los clientes al correo masivo.
 *
 * n8n revisa cada minuto la bandeja de entrada de las dos cuentas de Gmail
 * (buzon cindy y denisse) y le pasa cada correo nuevo a
 * /api/webhooks/correo-entrante, que llama a ingestInboundEmail. Aca se decide
 * si es la respuesta de un cliente a un correo del portal y, si lo es, se
 * guarda en email_replies. Lo que no se puede amarrar a un envio del portal
 * (publicidad, correos de otra gente) se descarta y NO se guarda: el portal no
 * es una copia de la bandeja de Gmail.
 *
 * Vive fuera de actions/ a proposito: no revisa sesion (la revisa quien llama).
 */

import { prisma } from "@/lib/prisma";
import { knownEmailProjectSlugs, type Buzon } from "@/lib/emailWebhook";
import { bareEmail } from "@/lib/correoHilo";

/** Hasta cuantos dias atras se busca el envio por la direccion del cliente. */
const MATCH_BY_EMAIL_DAYS = 120;
const BODY_TEXT_MAX = 50_000;
const BODY_HTML_MAX = 200_000;

export type InboundEmail = {
  buzon: string;
  gmailMessageId: string;
  gmailThreadId: string;
  from: string;
  to?: string | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  date?: string | null;
  hasAttachments?: boolean;
};

export type IngestResult =
  | { status: "saved"; id: string; matchedBy: "THREAD" | "EMAIL" }
  | { status: "duplicate" }
  | { status: "ignored"; reason: string };

type Match = {
  emailMessageId: string | null;
  reservationId: string | null;
  projectSlug: string;
  clientName: string | null;
  method: "THREAD" | "EMAIL";
};

/** 1) Por el hilo de Gmail: exacto, sirve para todo lo enviado despues de este cambio. */
async function matchByThread(threadId: string): Promise<Match | null> {
  const ref = await prisma.emailGmailRef.findFirst({ where: { gmail_thread_id: threadId } });
  if (ref) {
    const msg = await prisma.emailMessage.findUnique({
      where: { id: ref.email_message_id },
      select: { id: true, reservation_id: true, project_slug: true, client_name: true },
    });
    if (msg) {
      return {
        emailMessageId: msg.id,
        reservationId: msg.reservation_id,
        projectSlug: msg.project_slug,
        clientName: msg.client_name,
        method: "THREAD",
      };
    }
  }
  // Un hilo que ya tiene mensajes guardados (por ejemplo, el cliente responde
  // de nuevo a lo que postventa le contesto).
  const prev = await prisma.emailReply.findFirst({
    where: { gmail_thread_id: threadId },
    orderBy: { message_at: "asc" },
  });
  if (prev) {
    return {
      emailMessageId: prev.email_message_id,
      reservationId: prev.reservation_id,
      projectSlug: prev.project_slug,
      clientName: prev.client_name,
      method: (prev.match_method as "THREAD" | "EMAIL") || "THREAD",
    };
  }
  return null;
}

/**
 * 2) Por la direccion del cliente: el ultimo correo que el portal le mando a
 * esa direccion desde la misma cuenta. Cubre lo enviado antes de guardar la
 * referencia de Gmail. Se compara la direccion exacta (no "contiene"), para
 * que ana@x.cl no se confunda con juana@x.cl.
 */
async function matchByEmail(buzon: string, from: string): Promise<Match | null> {
  const since = new Date(Date.now() - MATCH_BY_EMAIL_DAYS * 86_400_000);
  const candidates = await prisma.emailMessage.findMany({
    where: {
      buzon,
      status: "SENT",
      reservation_id: { not: null },
      created_at: { gte: since },
      to_email: { contains: from, mode: "insensitive" },
    },
    orderBy: { created_at: "desc" },
    take: 25,
    select: { id: true, reservation_id: true, project_slug: true, client_name: true, to_email: true },
  });
  const hit = candidates.find((c) =>
    c.to_email
      .split(/[,;]/)
      .map((e) => bareEmail(e))
      .includes(from)
  );
  if (!hit) return null;
  return {
    emailMessageId: hit.id,
    reservationId: hit.reservation_id,
    projectSlug: hit.project_slug,
    clientName: hit.client_name,
    method: "EMAIL",
  };
}

export async function ingestInboundEmail(input: InboundEmail): Promise<IngestResult> {
  const buzon = String(input.buzon || "").trim() as Buzon;
  if (buzon !== "cindy" && buzon !== "denisse") return { status: "ignored", reason: "buzon desconocido" };

  const gmailMessageId = String(input.gmailMessageId || "").slice(0, 100);
  const gmailThreadId = String(input.gmailThreadId || "").slice(0, 100);
  const from = bareEmail(input.from);
  if (!gmailMessageId || !gmailThreadId || !from) return { status: "ignored", reason: "faltan datos" };

  const exists = await prisma.emailReply.findUnique({ where: { gmail_message_id: gmailMessageId } });
  if (exists) return { status: "duplicate" };

  const match = (await matchByThread(gmailThreadId)) || (await matchByEmail(buzon, from));
  if (!match) return { status: "ignored", reason: "no es respuesta a un correo del portal" };
  if (!knownEmailProjectSlugs().includes(match.projectSlug)) {
    return { status: "ignored", reason: "proyecto sin correo" };
  }

  const date = input.date ? new Date(input.date) : new Date();

  try {
    const row = await prisma.emailReply.create({
      data: {
        direction: "IN",
        project_slug: match.projectSlug,
        buzon,
        reservation_id: match.reservationId,
        email_message_id: match.emailMessageId,
        match_method: match.method,
        gmail_message_id: gmailMessageId,
        gmail_thread_id: gmailThreadId,
        client_name: match.clientName,
        from_email: from.slice(0, 255),
        to_email: input.to ? String(input.to).slice(0, 500) : null,
        subject: input.subject ? String(input.subject).slice(0, 500) : null,
        body_text: input.text ? String(input.text).slice(0, BODY_TEXT_MAX) : null,
        body_html: input.html ? String(input.html).slice(0, BODY_HTML_MAX) : null,
        has_attachments: Boolean(input.hasAttachments),
        status: "RECEIVED",
        message_at: Number.isNaN(date.getTime()) ? new Date() : date,
      },
      select: { id: true },
    });
    return { status: "saved", id: row.id, matchedBy: match.method };
  } catch (error: any) {
    // Dos llamadas casi simultaneas por el mismo mensaje: la segunda choca con el indice unico.
    if (error?.code === "P2002") return { status: "duplicate" };
    throw error;
  }
}
