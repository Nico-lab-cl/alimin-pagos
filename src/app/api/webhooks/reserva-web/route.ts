import crypto from "crypto";
import { NextRequest, NextResponse, after } from "next/server";
import { crearFichaReservaWeb, enviarContratoReservaWeb, validarEntrada } from "@/lib/reservaWeb";

/**
 * Entrada de las reservas pagadas en linea (ver lib/reservaWeb.ts).
 *
 *   POST /api/webhooks/reserva-web
 *   Authorization: Bearer <RESERVAS_WEB_SECRET>
 *   { folio, proyecto, lote, etapa?, promocion?, forma_pago?, monto, pasarela?,
 *     pagada_en?, nombre, apellido?, rut, email, celular, estado_civil,
 *     profesion, nacionalidad?, calle, numero, comuna, region }
 *
 * 200 { reservationId, repetida, plan, contrato } · 400 datos · 401 clave ·
 * 404 lote · 409 el lote ya es de otra persona. El contrato de reserva sale
 * despues de responder: el sitio no espera a FirmaTuDocu.
 */

export const dynamic = "force-dynamic";

function claveValida(req: NextRequest): boolean {
  const secreto = process.env.RESERVAS_WEB_SECRET || "";
  const recibida = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!secreto || !recibida) return false;
  const a = crypto.createHash("sha256").update(recibida).digest();
  const b = crypto.createHash("sha256").update(secreto).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!claveValida(req)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const v = validarEntrada(body);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });

  try {
    const r = await crearFichaReservaWeb(v.e);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    if (!r.repetida && r.contrato === "se envía") {
      after(async () => {
        try {
          await enviarContratoReservaWeb(r.reservationId);
        } catch (e) {
          console.error("[reserva-web] contrato de reserva", r.reservationId, e);
        }
      });
    }
    return NextResponse.json(r);
  } catch (e) {
    console.error("[reserva-web] error:", e);
    return NextResponse.json({ error: "Error interno" }, { status: 500 });
  }
}
