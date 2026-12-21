// Busqueda de clientes por la lupa (directorio y encabezado del admin).
//
// Si lo escrito parece un numero de lote ("32", "L-32", "lote 32", "L32A"), se
// buscan solo los lotes cuyo numero es exactamente ese: "32" trae el L-32 y no
// el L-132 ni los RUT que contienen 32. Un numero de 4 o mas digitos se trata
// como RUT/telefono y sigue la busqueda normal por texto.

const PATRON_LOTE = /^(?:lote\s*)?(?:l\s*-?\s*)?(\d{1,3})\s*([a-z])?$/i;

function numeroDeLote(lote: unknown): { num: number; sufijo: string } | null {
  const m = String(lote ?? "").match(/(\d+)\s*([a-z])?/i);
  if (!m) return null;
  return { num: parseInt(m[1], 10), sufijo: (m[2] || "").toUpperCase() };
}

export function coincideBusquedaCliente(
  c: { clientName?: string | null; clientEmail?: string | null; rut?: string | null; lotNumber?: unknown },
  busqueda: string,
): boolean {
  const termino = busqueda.trim();
  if (!termino) return true;

  const lote = termino.match(PATRON_LOTE);
  if (lote) {
    const buscado = parseInt(lote[1], 10);
    const sufijo = (lote[2] || "").toUpperCase();
    const delCliente = numeroDeLote(c.lotNumber);
    if (!delCliente || delCliente.num !== buscado) return false;
    return !sufijo || delCliente.sufijo === sufijo;
  }

  const t = termino.toLowerCase();
  return Boolean(
    c.clientName?.toLowerCase().includes(t) ||
    c.clientEmail?.toLowerCase().includes(t) ||
    c.rut?.toLowerCase().includes(t) ||
    String(c.lotNumber ?? "").toLowerCase().includes(t),
  );
}
