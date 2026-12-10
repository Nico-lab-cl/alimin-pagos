import { NextRequest } from "next/server";
import { manejarAviso } from "@/lib/webhookFirmas";

/**
 * Avisos del ambiente de PRUEBAS (contrato de reserva y promesa mientras se
 * termina de configurar la pasarela). Su secreto va en FTD_WEBHOOK_SECRET.
 * El de produccion tiene su propia direccion: ./produccion.
 */

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return manejarAviso(req, process.env.FTD_WEBHOOK_SECRET || "", "principal");
}
