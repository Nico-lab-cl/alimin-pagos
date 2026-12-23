/**
 * Lo que el cliente puede ver de sus pagos con tarjeta: aprobados, pendientes
 * y rechazados. Banchile pide mostrar, por cada uno, referencia, fecha y hora,
 * estado, valor con moneda y codigo de autorizacion.
 *
 * Sin sesion: quien llame a listarPagosTarjeta tiene que haber verificado antes
 * que el usuario puede ver esa ficha.
 */
import { prisma } from "@/lib/prisma";
import type { SesionBanchile } from "@/lib/pasarela/banchile";

export type EstadoVisible = "APROBADO" | "PENDIENTE" | "RECHAZADO";

export type PagoTarjetaVisible = {
  id: string;
  referencia: string;
  estado: EstadoVisible;
  monto: number;
  cuotas: number;
  primeraCuota: number | null;
  fecha: string | null;
  autorizacion: string | null;
  mensajeBanco: string | null;
  medioPago: string | null;
  ultimosDigitos: string | null;
  motivo: string | null;
  ambiente: string;
};

/**
 * Fecha y autorizacion del intento. En los rechazados no hay columnas propias:
 * salen de la ultima transaccion que informo el banco (respuesta). Si el
 * cliente no alcanzo a poner la tarjeta, la fecha es la del intento.
 */
export function datosDeTransaccion(pago: any): {
  fecha: string | null;
  autorizacion: string | null;
  /** Lo que respondio el banco por la ultima transaccion ("Aprobada", "Fondos insuficientes"...). */
  mensajeBanco: string | null;
} {
  const ultima = ((pago.respuesta as SesionBanchile | null)?.payment || []).at(-1);
  const fecha = new Date(pago.pagado_en || ultima?.status?.date || pago.created_at || NaN);
  return {
    fecha: Number.isNaN(fecha.getTime()) ? null : fecha.toISOString(),
    autorizacion: pago.autorizacion || (ultima?.authorization ? String(ultima.authorization) : null),
    mensajeBanco: ultima?.status?.message || null,
  };
}

function estadoVisible(pago: any): EstadoVisible {
  if (pago.estado === "APROBADO") return "APROBADO";
  if (pago.estado === "RECHAZADO") return "RECHAZADO";
  // El banco ya cobro, aunque postventa tenga que terminar de registrarlo.
  if (pago.estado_banco === "APPROVED") return "APROBADO";
  return "PENDIENTE";
}

/** El motivo guardado trae detalles internos que al cliente no le sirven. */
function motivoVisible(pago: any, estado: EstadoVisible): string | null {
  if (pago.estado === "ERROR_APLICANDO") return "Postventa lo está terminando de registrar en tu cuenta";
  if (estado !== "RECHAZADO" || !pago.motivo) return null;
  if (pago.motivo.startsWith("No se pudo crear la sesión")) return "No pudimos conectar con el banco";
  if (pago.motivo.startsWith("Reemplazado por")) return "Lo reemplazaste por otro intento de pago";
  return pago.motivo;
}

/** Pagos con tarjeta de una ficha, del mas nuevo al mas antiguo. */
export async function listarPagosTarjeta(reservationId: string): Promise<PagoTarjetaVisible[]> {
  const pagos = await prisma.pagoPasarela.findMany({
    where: { reservation_id: reservationId },
    orderBy: { created_at: "desc" },
    take: 100,
  });
  return pagos.map((p) => {
    const estado = estadoVisible(p);
    return {
      id: p.id,
      referencia: p.referencia,
      estado,
      monto: p.monto_clp,
      cuotas: p.cuotas,
      primeraCuota: p.primera_cuota ?? null,
      ...datosDeTransaccion(p),
      medioPago: p.medio_pago ?? null,
      ultimosDigitos: p.ultimos_digitos ?? null,
      motivo: motivoVisible(p, estado),
      ambiente: p.ambiente,
    };
  });
}
