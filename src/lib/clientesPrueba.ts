/**
 * Cuando una ficha es de prueba: la palabra "Prueba" en el nombre del cliente
 * ("PRUEBA Juan", "Nicolas Cabrera (Prueba Arena)") o un lote que empieza con
 * "PRUEBA" (PRUEBA-01). Las fichas de prueba no salen en los listados normales
 * de Clientes ni Lotes (van al filtro/pestana "Pruebas") ni entre los morosos.
 *
 * Antes se reconocian por "nicolas" en el nombre o el correo, y eso escondia a
 * clientes reales que se llaman Nicolas (p. ej. dos lotes de Lomas del Mar).
 * Sin imports de servidor: se usa tambien en el navegador.
 */
export function esClienteDePrueba(nombre?: string | null, lote?: string | number | null): boolean {
  if (nombre && /\bprueba\b/i.test(nombre)) return true;
  if (lote !== undefined && lote !== null && /^prueba/i.test(String(lote).trim())) return true;
  return false;
}
