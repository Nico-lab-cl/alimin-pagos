import { prisma } from "@/lib/prisma";

/**
 * true si la cuenta admin NO puede operar sobre el proyecto `slug`.
 *
 * `allowedProjects` viene de `allowed_projects` en la sesión: null = acceso a
 * todo; un arreglo de slugs = solo esos. Cualquier otra cosa (dato corrupto)
 * se trata como sin acceso, para no abrir todo por un valor raro.
 *
 * Las acciones que reciben el id de un comprobante, documento o ficha tienen
 * que pasar por acá: las pantallas solo listan los proyectos de la cuenta,
 * pero la acción se puede llamar con cualquier id.
 */
export function sinAccesoAlProyecto(user: any, slug: string | null | undefined): boolean {
  const permitidos = user?.allowedProjects;
  if (permitidos == null) return false;
  if (!Array.isArray(permitidos)) return true;
  return !slug || !permitidos.includes(slug);
}

/**
 * Igual que `sinAccesoAlProyecto`, pero a partir del id de la ficha. Una ficha
 * que no existe cuenta como sin acceso.
 */
export async function sinAccesoALaFicha(user: any, reservationId: string | null | undefined): Promise<boolean> {
  if (user?.allowedProjects == null) return false;
  if (!reservationId) return true;
  const ficha = await prisma.reservation.findUnique({
    where: { id: reservationId },
    select: { project: { select: { slug: true } } },
  });
  return sinAccesoAlProyecto(user, ficha?.project?.slug);
}
