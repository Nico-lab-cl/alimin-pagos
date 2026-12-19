import { prisma } from "@/lib/prisma";

export type AutorNota = { id?: string | null; email?: string | null; name?: string | null };

/**
 * Nota de sistema en la Bitacora del cliente y su espejo en AuditLog.
 * Es el cuerpo de `logSystemNote` (actions/postventa.ts) sin leer la sesion:
 * la usan tambien procesos sin usuario conectado, como la aprobacion de un
 * pago con tarjeta que confirma el banco. Nunca lanza.
 */
export async function registrarNotaDeSistema(
  reservationId: string,
  text: string,
  entity: string = "Reservation",
  autor?: AutorNota | null
) {
  try {
    const reservation = await prisma.reservation.findUnique({
      where: { id: reservationId },
      select: { notes: true },
    });

    let currentNotes: any[] = [];
    if (reservation?.notes) {
      try {
        currentNotes = JSON.parse(reservation.notes);
      } catch {
        currentNotes = [];
      }
    }

    const newNote = {
      id: Math.random().toString(36).substring(7),
      text,
      type: "Registro",
      date: new Date().toISOString(),
      author: autor?.name || autor?.email || "Sistema",
    };
    currentNotes.unshift(newNote);

    await prisma.reservation.update({
      where: { id: reservationId },
      data: { notes: JSON.stringify(currentNotes) },
    });

    await prisma.auditLog.create({
      data: {
        action: "DELETE",
        entity,
        entity_id: reservationId,
        details: text,
        user_id: autor?.id || null,
        user_email: autor?.email || null,
      },
    });
  } catch (err) {
    console.error("Error logging system note:", err);
  }
}
