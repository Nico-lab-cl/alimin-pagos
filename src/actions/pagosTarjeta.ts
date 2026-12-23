"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { filtroReservasDelUsuario } from "@/lib/coTitulares";
import { sinAccesoALaFicha } from "@/lib/accesoProyecto";
import { listarPagosTarjeta } from "@/lib/pasarela/historialTarjeta";
import { iniciarPagoTarjeta, leerPagoDelUsuario, sincronizarPago } from "@/lib/pasarela/pagosTarjeta";

// Ojo: un archivo "use server" solo puede exportar funciones async. Los tipos
// viven en lib/pasarela/pagosTarjeta.ts y no se re-exportan desde aca.

/** Origen publico del portal, para la URL de retorno del banco. */
async function origenDelPortal(h: Headers) {
  const host = h.get("x-forwarded-host") || h.get("host");
  if (host) {
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    const proto = h.get("x-forwarded-proto") || (local ? "http" : "https");
    return `${proto.split(",")[0].trim()}://${host}`;
  }
  return (process.env.NEXT_PUBLIC_BASE_URL || process.env.AUTH_URL || "https://pagos.aliminspa.cl").replace(/\/$/, "");
}

/**
 * El cliente eligio cuantas cuotas pagar con tarjeta. Devuelve la URL del
 * Web Checkout de Banchile a la que hay que mandarlo.
 */
export async function iniciarPagoConTarjeta(input: { reservationId: string; items: number; montoEsperado: number }) {
  const session = await auth();
  const user = session?.user as any;
  if (!user?.id) return { error: "No autorizado" };

  const h = await headers();
  const ip = (h.get("x-forwarded-for") || h.get("x-real-ip") || "127.0.0.1").split(",")[0].trim();

  try {
    return await iniciarPagoTarjeta({
      userId: user.id,
      isAdmin: user.role === "ADMIN",
      admin: user.role === "ADMIN" ? { email: user.email, name: user.name, allowedProjects: user.allowedProjects } : null,
      reservationId: String(input.reservationId),
      items: Number(input.items),
      montoEsperado: Number(input.montoEsperado),
      baseUrl: await origenDelPortal(h),
      ipAddress: ip,
      userAgent: h.get("user-agent") || "Portal de pagos Alimin",
    });
  } catch (e: any) {
    console.error("[pasarela] iniciarPagoConTarjeta:", e?.message);
    if (e?.code === "P2021") return { error: "El pago con tarjeta aún no está activo" };
    return { error: "No pudimos iniciar el pago. Intenta de nuevo o paga por transferencia." };
  }
}

/**
 * Al volver del banco: consulta el estado real en Banchile y, si se aprobo,
 * lo aplica. Se puede llamar varias veces (la pagina reintenta mientras el
 * banco diga PENDING).
 */
export async function confirmarPagoConTarjeta(pagoId: string) {
  const session = await auth();
  const user = session?.user as any;
  if (!user?.id) return { error: "No autorizado" };

  try {
    const pago = await leerPagoDelUsuario(String(pagoId), user.id, user.role === "ADMIN");
    if (!pago) return { error: "Pago no encontrado" };
    const estado = await sincronizarPago(pago.id, "retorno del cliente");
    if (!estado) return { error: "Pago no encontrado" };
    if (estado.estado === "APROBADO") {
      revalidatePath("/user");
      revalidatePath("/admin");
    }
    return { pago: estado };
  } catch (e: any) {
    console.error("[pasarela] confirmarPagoConTarjeta:", e?.message);
    return { error: "No pudimos confirmar el pago con el banco. Vuelve a intentarlo en un momento." };
  }
}

/** Historial de pagos con tarjeta de un terreno: aprobados, pendientes y rechazados. */
export async function historialPagosConTarjeta(reservationId: string) {
  const session = await auth();
  const user = session?.user as any;
  if (!user?.id) return { error: "No autorizado", pagos: [] };

  try {
    const id = String(reservationId);
    if (user.role === "ADMIN") {
      if (await sinAccesoALaFicha(user, id)) return { error: "No tienes acceso a este proyecto", pagos: [] };
    } else {
      const propia = await prisma.reservation.findFirst({
        where: { id, ...(await filtroReservasDelUsuario(user.id)) },
        select: { id: true },
      });
      if (!propia) return { error: "Reserva no encontrada", pagos: [] };
    }
    return { pagos: await listarPagosTarjeta(id) };
  } catch (e: any) {
    // P2021: la tabla pagos_pasarela aun no existe (migracion 20 sin correr).
    if (e?.code === "P2021") return { pagos: [] };
    console.error("[pasarela] historialPagosConTarjeta:", e?.message);
    return { error: "No pudimos cargar tus pagos con tarjeta", pagos: [] };
  }
}
