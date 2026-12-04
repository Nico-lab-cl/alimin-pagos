"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { memoryCache } from "@/lib/cache";

/**
 * Borrar un cliente (su ficha) desde el portal. Pensado para fichas de prueba
 * o creadas por error: se va TODO lo de la ficha (comprobantes, caja,
 * documentos, co-titulares, promesas, mensajes y su auditoria), el lote vuelve
 * a quedar disponible y la cuenta de acceso se borra si no tiene otras fichas.
 * Queda un solo registro en la auditoria diciendo quien la borro.
 *
 * No se puede borrar mientras haya una promesa en firma o en la notaria
 * (hay que cancelarla primero), ni si ya hay una promesa real notariada.
 */

const PALABRA = "ELIMINAR";

async function adminConAcceso(reservationId: string) {
  const session = await auth();
  const user = session?.user as any;
  if (!user || user.role !== "ADMIN") return { error: "No autorizado" as const };
  const ficha = await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: { project: { select: { slug: true, name: true } }, lot: { select: { id: true, number: true } } },
  });
  if (!ficha) return { error: "La ficha ya no existe" as const };
  if (Array.isArray(user.allowedProjects) && !user.allowedProjects.includes(ficha.project.slug)) {
    return { error: "No tienes acceso a este proyecto" as const };
  }
  return { user, ficha };
}

async function bloqueoPorPromesa(reservationId: string): Promise<string | null> {
  try {
    const promesas = await prisma.promesaFirma.findMany({
      where: { reservation_id: reservationId },
      select: { estado: true, entorno: true, ftd_codigo: true },
    });
    const enCurso = promesas.find((p) => ["PREPARANDO", "EN_FIRMA", "EN_NOTARIA"].includes(p.estado));
    if (enCurso) {
      return `Tiene una promesa ${enCurso.estado === "EN_NOTARIA" ? "en la notaría" : "en firma"}${enCurso.ftd_codigo ? ` (${enCurso.ftd_codigo})` : ""}. Cancélala primero en Documentos.`;
    }
    const firmadaReal = promesas.find((p) => p.estado === "COMPLETADO" && p.entorno === "produccion");
    if (firmadaReal) {
      return "Tiene una promesa real firmada y notariada: no se puede eliminar desde el portal.";
    }
  } catch (e: any) {
    // Sin la migracion 16 la tabla no existe: no hay promesas que revisar.
    if (e?.code !== "P2021") throw e;
  }
  return null;
}

export async function resumenParaEliminarCliente(reservationId: string) {
  const acceso = await adminConAcceso(reservationId);
  if ("error" in acceso) return { error: acceso.error };
  const { ficha } = acceso;
  const [comprobantes, caja, documentos, coTitulares] = await Promise.all([
    prisma.paymentReceipt.count({ where: { reservation_id: ficha.id } }),
    prisma.financialLedger.aggregate({
      where: { reservation_id: ficha.id },
      _count: true,
      _sum: { amount_clp: true },
    }),
    prisma.reservationDocument.count({ where: { reservation_id: ficha.id } }),
    prisma.reservationCoOwner.count({ where: { reservation_id: ficha.id } }).catch(() => 0),
  ]);
  return {
    nombre: `${ficha.name} ${ficha.last_name || ""}`.trim(),
    lote: ficha.lot.number,
    proyecto: ficha.project.name,
    comprobantes,
    movimientosCaja: caja._count,
    montoCaja: caja._sum.amount_clp || 0,
    documentos,
    coTitulares,
    bloqueo: await bloqueoPorPromesa(ficha.id),
    palabra: PALABRA,
  };
}

export async function eliminarCliente(reservationId: string, confirmacion: string) {
  if ((confirmacion || "").trim().toUpperCase() !== PALABRA) {
    return { error: `Escribe ${PALABRA} para confirmar.` };
  }
  const acceso = await adminConAcceso(reservationId);
  if ("error" in acceso) return { error: acceso.error };
  const { user, ficha } = acceso;

  const bloqueo = await bloqueoPorPromesa(ficha.id);
  if (bloqueo) return { error: bloqueo };

  try {
    const coTitulares = await prisma.reservationCoOwner
      .findMany({ where: { reservation_id: ficha.id }, select: { user_id: true } })
      .catch(() => [] as { user_id: string }[]);
    const posiblesUsuarios = [ficha.user_id, ...coTitulares.map((c) => c.user_id)];

    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL app.postventa_authorized = 'true'`);

      // Estas tablas dejarian la fila huerfana (SET NULL): se borran a mano.
      await tx.whatsappMessage.deleteMany({ where: { reservation_id: ficha.id } });
      await tx.emailMessage.deleteMany({ where: { reservation_id: ficha.id } });
      await tx.feedback.deleteMany({ where: { reservation_id: ficha.id } });
      await tx.auditLog.deleteMany({ where: { entity_id: ficha.id } });

      // Comprobantes, caja, documentos, co-titulares y promesas caen en cascada.
      await tx.reservation.delete({ where: { id: ficha.id } });

      const otraEnElLote = await tx.reservation.count({ where: { lot_id: ficha.lot_id } });
      if (otraEnElLote === 0) {
        await tx.lot.update({ where: { id: ficha.lot_id }, data: { status: "available" } });
      }

      // La cuenta de acceso se va solo si es de cliente y no le queda nada.
      for (const userId of new Set(posiblesUsuarios)) {
        const u = await tx.user.findUnique({
          where: { id: userId },
          select: { role: true, _count: { select: { reservations: true, coOwnerships: true } } },
        });
        if (u && u.role === "USER" && u._count.reservations === 0 && u._count.coOwnerships === 0) {
          await tx.user.delete({ where: { id: userId } });
        }
      }

      await tx.auditLog.create({
        data: {
          action: "DELETE",
          entity: "Reservation",
          entity_id: null,
          details: `Cliente eliminado: ${ficha.name} ${ficha.last_name || ""} (${ficha.rut || "sin RUT"}), lote ${ficha.lot.number} de ${ficha.project.name}`,
          user_id: user.id,
          user_email: user.email,
        },
      });
    });
  } catch (e) {
    console.error("[eliminarCliente]", e);
    return { error: "No se pudo eliminar el cliente. No se borró nada." };
  }

  memoryCache.deleteByPrefix("postventa_");
  memoryCache.deleteByPrefix("user_data_");
  revalidatePath("/admin");
  revalidatePath("/admin/clients");
  revalidatePath("/admin/lots");
  return { ok: true };
}
