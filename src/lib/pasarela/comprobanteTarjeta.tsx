import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { prisma } from "@/lib/prisma";
import { memoryCache } from "@/lib/cache";
import { getReceiptLegalInfo } from "@/lib/receiptLegalInfo";
import { loadReceiptLogo } from "@/lib/receiptLogo";
import { transaccionAprobada, ultimosDigitos, type SesionBanchile } from "@/lib/pasarela/banchile";
import { ComprobanteTarjetaPDF, type DatosComprobanteTarjeta } from "@/components/pdf/ComprobanteTarjetaPDF";

/**
 * Deja como archivo del comprobante (receipt_url) un PDF con los datos que
 * informa el banco: así el pago con tarjeta queda con su comprobante en
 * Documentos y en la columna "Tu comprobante", igual que una transferencia
 * con su captura.
 *
 * Solo reemplaza el centinela "PASARELA_BANCHILE" (el mismo valor que
 * RECEIPT_URL_TARJETA en pagosTarjeta.ts; no se importa para no hacer un
 * ciclo). Si el comprobante ya tiene un archivo, no lo toca. No cambia montos,
 * cuotas ni caja. Si algo falla devuelve false y el pago queda como estaba.
 */
const SIN_ARCHIVO_TARJETA = "PASARELA_BANCHILE";

const TIPO_TARJETA: Record<string, string> = { C: "Crédito", D: "Débito", P: "Prepago" };

function fechaHoraChile(iso: string | Date | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const partes = new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? "";
  return `${p("day")}-${p("month")}-${p("year")} ${p("hour")}:${p("minute")}:${p("second")} (hora de Chile)`;
}

export async function adjuntarComprobanteTarjeta(pagoId: string): Promise<boolean> {
  try {
    const pago = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
    if (!pago?.receipt_id || !pago.respuesta) return false;
    const receipt = await prisma.paymentReceipt.findUnique({
      where: { id: pago.receipt_id },
      select: {
        id: true,
        receipt_url: true,
        reservation: {
          select: {
            name: true,
            last_name: true,
            rut: true,
            lot: { select: { number: true } },
            project: { select: { name: true, slug: true } },
          },
        },
      },
    });
    if (!receipt || receipt.receipt_url !== SIN_ARCHIVO_TARJETA || !receipt.reservation) return false;

    const sesion = pago.respuesta as unknown as SesionBanchile;
    const t: any = transaccionAprobada(sesion);
    if (!t) return false;
    const campo = (k: string) => (t.processorFields || []).find((f: any) => f?.keyword === k)?.value;

    const res = receipt.reservation;
    const legal = getReceiptLegalInfo(res.project?.slug || "");
    const datos: DatosComprobanteTarjeta = {
      empresa: {
        nombre: legal.legalName,
        rut: legal.rut,
        direccion: legal.address,
        correo: legal.contactEmail,
        color: legal.brandColor,
        logo: await loadReceiptLogo(legal.logoFile),
      },
      cliente: {
        nombre: [res.name, res.last_name].filter(Boolean).join(" "),
        rut: res.rut,
        proyecto: res.project?.name || "",
        lote: res.lot?.number || "",
      },
      concepto: (sesion as any)?.request?.payment?.description || `Pago con tarjeta ${pago.referencia}`,
      montoClp: Number(t.amount?.to?.total ?? t.amount?.from?.total ?? pago.monto_clp),
      fechaTransaccion: fechaHoraChile(t.status?.date || pago.pagado_en),
      medioPago: t.paymentMethodName || pago.medio_pago || "Tarjeta",
      ultimosDigitos: ultimosDigitos(t) || pago.ultimos_digitos,
      tipoTarjeta: TIPO_TARJETA[String(campo("cardType") || "")] || null,
      cuotasBanco: Number(campo("installments")) || null,
      autorizacion: t.authorization ? String(t.authorization) : pago.autorizacion,
      recibo: t.receipt ? String(t.receipt) : null,
      referencia: pago.referencia,
      sesion: pago.request_id,
      referenciaInterna: t.internalReference != null ? String(t.internalReference) : null,
      codigoRespuesta: t.status?.reason ? String(t.status.reason) : null,
      pruebas: pago.ambiente === "pruebas",
    };

    const pdf = await renderToBuffer(<ComprobanteTarjetaPDF d={datos} />);
    // Condicionado al centinela: si entre medio alguien subió un archivo, gana ese.
    const r = await prisma.paymentReceipt.updateMany({
      where: { id: receipt.id, receipt_url: SIN_ARCHIVO_TARJETA },
      data: { receipt_url: `data:application/pdf;base64,${Buffer.from(pdf).toString("base64")}` },
    });
    memoryCache.deleteByPrefix("user_data_");
    memoryCache.deleteByPrefix("receipts_");
    memoryCache.deleteByPrefix("postventa_");
    return r.count > 0;
  } catch (e: any) {
    console.error(`[pasarela] no se pudo armar el comprobante del pago ${pagoId}:`, e?.message);
    return false;
  }
}
