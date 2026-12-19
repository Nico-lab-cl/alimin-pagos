import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { ambienteBanchile, firmaDeAvisoValida } from "@/lib/pasarela/banchile";
import { sincronizarPago } from "@/lib/pasarela/pagosTarjeta";

/**
 * Aviso de Banchile Pagos cuando una sesion de pago termina.
 *
 *   POST /api/webhooks/banchile
 *   { status: { status, reason, message, date }, requestId, reference, signature }
 *
 * - Se valida la firma: SHA-256(requestId + status.status + status.date + secretKey).
 * - No se confia en el estado que trae: se consulta la sesion en Banchile y se
 *   aplica con sincronizarPago, igual que al volver el cliente.
 * - Se responde 200 de inmediato y se procesa despues (after): Banchile no
 *   reintenta y pide responder rapido.
 *
 * En el ambiente de pruebas Banchile no envia avisos; ahi el pago se confirma
 * al volver el cliente o en la conciliacion periodica.
 */

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let aviso: any;
  try {
    aviso = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const ambiente = ambienteBanchile();
  let firmaOk = false;
  try {
    firmaOk = firmaDeAvisoValida(ambiente, aviso);
  } catch (e: any) {
    console.error("[pasarela] no se pudo validar el aviso:", e?.message);
  }
  if (!firmaOk) {
    console.warn(`[pasarela] aviso con firma invalida (requestId ${aviso?.requestId}, ref ${aviso?.reference})`);
    return NextResponse.json({ error: "Firma inválida" }, { status: 401 });
  }

  const requestId = Number(aviso.requestId);
  const pago = Number.isInteger(requestId)
    ? await prisma.pagoPasarela.findUnique({ where: { ambiente_request_id: { ambiente, request_id: requestId } } }).catch(() => null)
    : null;
  if (!pago || (aviso.reference && aviso.reference !== pago.referencia)) {
    console.warn(`[pasarela] aviso de una sesion desconocida (requestId ${aviso?.requestId}, ref ${aviso?.reference})`);
    // 200 igual: no es un error del banco y no tiene sentido que insista.
    return NextResponse.json({ ok: true, conocido: false });
  }

  after(async () => {
    await sincronizarPago(pago.id, "aviso del banco").catch((e) =>
      console.error("[pasarela] fallo al procesar el aviso:", e?.message)
    );
  });
  return NextResponse.json({ ok: true });
}
