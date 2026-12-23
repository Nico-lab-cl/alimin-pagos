import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { verificarFirmaWebhook, type Credencial, type FtdDocumento } from "@/lib/firmatudocu";
import { sincronizarPromesa } from "@/lib/promesas/servicio";
import { sincronizarAnexo } from "@/lib/anexos/servicio";

/**
 * Avisos de FirmaTuDocu, compartidos por los dos ambientes: salio a firma,
 * firmo una parte, firmaron todas, volvio del notario, se cancelo.
 *
 * En el portal de FirmaTuDocu hay un webhook por ambiente, cada uno con su
 * secreto y su direccion:
 *   pruebas     /api/webhooks/firmatudocu             FTD_WEBHOOK_SECRET
 *   produccion  /api/webhooks/firmatudocu/produccion  FTD_WEBHOOK_SECRET_PROD
 *
 * Reglas de FirmaTuDocu: responder 2xx en menos de 10 s (lo pesado, como
 * descargar el PDF notariado, va en after()), no redirigir, y tolerar avisos
 * repetidos o desordenados: cada uno trae el documento completo, asi que se
 * guarda el estado que trae y se ignora el id de evento ya visto.
 *
 * Un aviso puede ser de una promesa/contrato de reserva (pagos.promesa_firmas)
 * o de un anexo (pagos.anexo_firmas): se busca en las dos tablas.
 */
export async function manejarAviso(req: NextRequest, secreto: string, cred: Credencial) {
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
    const donde = { OR: [{ ftd_document_id: doc.id }, ...(doc.referenciaExterna ? [{ id: doc.referenciaExterna }] : [])] };
    // Los anexos solo existen en produccion; la promesa, en cualquiera de los
    // dos. Se buscan los dos igual: el id manda, no el ambiente.
    // Primero el anexo: asi un problema en la tabla de promesas no lo frena
    // (paso en diciembre de 2026, sin la migracion 17 fallaban todos los avisos).
    const anexo = await prisma.anexoFirma.findFirst({ where: donde });
    const promesa = anexo ? null : await prisma.promesaFirma.findFirst({ where: donde });

    // Ya procesado: FirmaTuDocu reintenta si respondimos tarde.
    const visto = await prisma.firmaTuDocuEvento.findUnique({ where: { id: evento.id } });
    if (visto) return NextResponse.json({ ok: true, repetido: true });

    await prisma.firmaTuDocuEvento.create({
      data: { id: evento.id, tipo: evento.tipo, ftd_document_id: doc.id },
    });

    // Un documento que no salio del portal (p. ej. enviado desde la web de
    // FirmaTuDocu): no hay nada que actualizar.
    if (!promesa && !anexo) return NextResponse.json({ ok: true, ignorado: "documento ajeno al portal" });

    after(async () => {
      try {
        if (promesa) {
          // Se relee: otro aviso pudo actualizarla mientras tanto.
          const actual = await prisma.promesaFirma.findUnique({ where: { id: promesa.id } });
          if (actual) await sincronizarPromesa(actual, doc);
        } else if (anexo) {
          const actual = await prisma.anexoFirma.findUnique({ where: { id: anexo.id } });
          if (actual) await sincronizarAnexo(actual, doc);
        }
      } catch (e) {
        // Ya se respondio 200, asi que FirmaTuDocu no lo reintenta: queda el
        // error en la fila y el boton "Actualizar" lo recupera.
        console.error("[webhook firmatudocu] error sincronizando", cred, evento.id, e);
        const aviso = `Aviso ${evento.tipo} recibido pero no se pudo procesar: aprieta "Actualizar".`;
        if (promesa) {
          await prisma.promesaFirma.update({ where: { id: promesa.id }, data: { error: aviso } }).catch(() => {});
        } else if (anexo) {
          await prisma.anexoFirma.update({ where: { id: anexo.id }, data: { error: aviso } }).catch(() => {});
        }
      }
    });

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    if (e?.code === "P2021") {
      return NextResponse.json({ error: "Falta aplicar la migración 16 o la 18 en la base" }, { status: 503 });
    }
    if (e?.code === "P2022") {
      console.error("[webhook firmatudocu] falta una columna en la base:", e?.meta?.column ?? e?.message);
      return NextResponse.json({ error: "Falta aplicar una migración de firmas (17, 19, 22 o 23) en la base" }, { status: 503 });
    }
    if (e?.code === "P2002") {
      // Dos entregas del mismo evento a la vez: la otra ya lo tomo.
      return NextResponse.json({ ok: true, repetido: true });
    }
    console.error("[webhook firmatudocu] error:", e);
    return NextResponse.json({ error: "Error interno" }, { status: 500 });
  }
}
