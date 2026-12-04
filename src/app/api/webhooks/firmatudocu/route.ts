import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { verificarFirmaWebhook, type FtdDocumento } from "@/lib/firmatudocu";
import { sincronizarPromesa } from "@/lib/promesas/servicio";

/**
 * Avisos de FirmaTuDocu: salio a firma, firmo una parte, firmaron todos,
 * volvio del notario, se cancelo. Se configura en el portal de FirmaTuDocu
 * (pestaña API, por ambiente) apuntando a /api/webhooks/firmatudocu, y el
 * secreto whsec_... que entrega va en FTD_WEBHOOK_SECRET.
 *
 * Reglas de FirmaTuDocu: responder 2xx en menos de 10 s (el trabajo pesado,
 * como descargar el PDF notariado, va en after()), no redirigir, y tolerar
 * avisos repetidos o desordenados: cada uno trae el documento completo, asi
 * que se guarda el estado que trae y se ignora el id de evento ya visto.
 */

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const secreto = process.env.FTD_WEBHOOK_SECRET || "";
  // El cuerpo crudo, antes de convertirlo de JSON: la firma se calcula sobre el.
  const cuerpo = await req.text();
  if (!secreto || !verificarFirmaWebhook(req.headers.get("FirmaTuDocu-Firma"), cuerpo, secreto)) {
    return NextResponse.json({ error: "Firma inválida" }, { status: 400 });
  }

  let evento: { id?: string; tipo?: string; datos?: { documento?: FtdDocumento } };
  try {
    evento = JSON.parse(cuerpo);
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const doc = evento?.datos?.documento;
  if (!evento.id || !evento.tipo || !doc?.id) {
    return NextResponse.json({ ok: true, ignorado: "sin documento" });
  }

  try {
    // Un documento que no salio del portal (p. ej. enviado desde la web de
    // FirmaTuDocu): no hay nada que actualizar.
    const promesa = await prisma.promesaFirma.findFirst({
      where: {
        OR: [{ ftd_document_id: doc.id }, ...(doc.referenciaExterna ? [{ id: doc.referenciaExterna }] : [])],
      },
    });

    // Ya procesado: FirmaTuDocu reintenta si respondimos tarde.
    const visto = await prisma.firmaTuDocuEvento.findUnique({ where: { id: evento.id } });
    if (visto) return NextResponse.json({ ok: true, repetido: true });

    await prisma.firmaTuDocuEvento.create({
      data: { id: evento.id, tipo: evento.tipo, ftd_document_id: doc.id },
    });

    if (!promesa) return NextResponse.json({ ok: true, ignorado: "documento ajeno al portal" });

    after(async () => {
      try {
        // Se relee: otro aviso pudo actualizarla mientras tanto.
        const actual = await prisma.promesaFirma.findUnique({ where: { id: promesa.id } });
        if (actual) await sincronizarPromesa(actual, doc);
      } catch (e) {
        // Ya se respondio 200, asi que FirmaTuDocu no lo reintenta: queda el
        // error en la fila y el boton "Actualizar" de la ficha lo recupera.
        console.error("[webhook firmatudocu] error sincronizando", evento.id, e);
        await prisma.promesaFirma
          .update({
            where: { id: promesa.id },
            data: { error: `Aviso ${evento.tipo} recibido pero no se pudo procesar: aprieta "Actualizar".` },
          })
          .catch(() => {});
      }
    });

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    if (e?.code === "P2021") {
      return NextResponse.json({ error: "Falta aplicar la migración 16 (promesas con firma)" }, { status: 503 });
    }
    if (e?.code === "P2002") {
      // Dos entregas del mismo evento a la vez: la otra ya lo tomo.
      return NextResponse.json({ ok: true, repetido: true });
    }
    console.error("[webhook firmatudocu] error:", e);
    return NextResponse.json({ error: "Error interno" }, { status: 500 });
  }
}
