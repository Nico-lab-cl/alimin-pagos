import { NextRequest } from "next/server";
import { manejarAviso } from "@/lib/webhookFirmas";

/**
 * Avisos del ambiente de PRODUCCION (firma de anexos). Se configura en el
 * portal de FirmaTuDocu, pestaña API → Producción, apuntando a
 * https://pagos.aliminspa.cl/api/webhooks/firmatudocu/produccion, y el secreto
 * whsec_... que entrega va en FTD_WEBHOOK_SECRET_PROD.
 *
 * Va aparte del de pruebas porque cada ambiente firma sus avisos con un
 * secreto distinto: asi cada direccion verifica con el suyo y en los registros
 * se ve de cual vino.
 */

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return manejarAviso(req, process.env.FTD_WEBHOOK_SECRET_PROD || "", "produccion");
}
