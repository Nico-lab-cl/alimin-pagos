import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { ingestInboundEmail } from "@/lib/correoRespuestas";

/**
 * Correos que llegan a las cuentas de Gmail de postventa. Lo llama n8n
 * (workflow "Alimin | Respuestas correo portal") por cada correo nuevo de la
 * bandeja de entrada. Se autentica con el MISMO header y secreto con que el
 * portal llama al webhook de envio de n8n (N8N_EMAIL_WEBHOOK_AUTH_*): en n8n es
 * la misma credencial "Header Auth", asi que no hay un secreto nuevo que
 * configurar.
 *
 * Siempre responde 200 a lo que no es respuesta de un cliente (lo descarta),
 * para que n8n no lo reintente ni marque la ejecucion como fallida.
 */

export const dynamic = "force-dynamic";

function authorized(req: NextRequest): boolean {
  const header = process.env.N8N_EMAIL_WEBHOOK_AUTH_HEADER;
  const secret = process.env.N8N_EMAIL_WEBHOOK_AUTH_VALUE;
  if (!header || !secret) return false;
  const provided = req.headers.get(header) || "";
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  try {
    const result = await ingestInboundEmail({
      buzon: body?.buzon,
      gmailMessageId: body?.gmail_message_id,
      gmailThreadId: body?.gmail_thread_id,
      from: body?.from,
      to: body?.to,
      subject: body?.subject,
      text: body?.text,
      html: body?.html,
      date: body?.date,
      hasAttachments: Boolean(body?.has_attachments),
    });
    return NextResponse.json(result);
  } catch (error: any) {
    if (error?.code === "P2021") {
      // Falta la migracion 15. Se responde 503 para que se note en n8n.
      return NextResponse.json({ error: "Falta aplicar la migración 15 (respuestas de correo)" }, { status: 503 });
    }
    console.error("[correo-entrante] error guardando la respuesta:", error);
    return NextResponse.json({ error: "Error al guardar la respuesta" }, { status: 500 });
  }
}
