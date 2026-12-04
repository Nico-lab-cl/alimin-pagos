/**
 * Que datos necesita un cliente nuevo para que su promesa de compraventa salga
 * completa desde el portal (cualquier proyecto). Lo usan el formulario
 * "Asignar dueño" y assignLotOwner en el servidor, para que la regla sea una.
 *
 * Sin imports de servidor: se carga tambien en el navegador.
 */

/** Normaliza un RUT a "12.345.678-9". Devuelve null si el digito verificador no calza. */
export function rutConPuntos(rut: string): string | null {
  const s = rut.replace(/[^0-9kK]/g, "").toUpperCase();
  if (s.length < 2) return null;
  const cuerpo = s.slice(0, -1);
  const dv = s.slice(-1);
  let suma = 0;
  let mult = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * mult;
    mult = mult === 7 ? 2 : mult + 1;
  }
  const r = 11 - (suma % 11);
  const esperado = r === 11 ? "0" : r === 10 ? "K" : String(r);
  if (esperado !== dv) return null;
  return `${Number(cuerpo).toLocaleString("es-CL")}-${dv}`;
}

/** Como se escribe en la promesa ("estado civil soltero"). */
export const ESTADOS_CIVILES = [
  "soltero",
  "soltera",
  "casado",
  "casada",
  "divorciado",
  "divorciada",
  "viudo",
  "viuda",
  "conviviente civil",
  "separado judicialmente",
  "separada judicialmente",
];

export interface ClienteNuevo {
  name: string;
  lastName?: string;
  email: string;
  phone?: string;
  rut?: string;
  marital_status?: string;
  profession?: string;
  nationality?: string;
  address_street?: string;
  address_number?: string;
  address_commune?: string;
  address_region?: string;
  price_total_clp?: number;
  reservation_price?: number;
  cuotas?: number;
  valor_cuota?: number;
  last_installment_value?: number;
  installment_start_date?: string;
}

const vacio = (v: unknown) => v === undefined || v === null || String(v).trim() === "";

/**
 * Lista de lo que falta o esta mal, en palabras para postventa. Vacia = el
 * cliente queda listo para su contrato.
 */
export function faltantesParaContrato(c: ClienteNuevo): string[] {
  const f: string[] = [];
  if (vacio(c.name)) f.push("Nombres");
  if (vacio(c.lastName)) f.push("Apellidos");
  if (vacio(c.rut)) f.push("RUT");
  else if (!rutConPuntos(String(c.rut))) f.push("RUT válido (el dígito verificador no calza)");
  if (vacio(c.email)) f.push("Correo");
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email).trim())) f.push("Correo válido");
  if (vacio(c.marital_status)) f.push("Estado civil");
  if (vacio(c.profession)) f.push("Profesión u oficio");
  if (vacio(c.nationality)) f.push("Nacionalidad");
  if (vacio(c.address_street)) f.push("Calle del domicilio");
  if (vacio(c.address_number)) f.push("Número del domicilio");
  if (vacio(c.address_commune)) f.push("Comuna");
  if (vacio(c.address_region)) f.push("Región");

  const total = Number(c.price_total_clp) || 0;
  const cuotas = Number(c.cuotas) || 0;
  const valorCuota = Number(c.valor_cuota) || 0;
  if (total <= 0) f.push("Valor total del lote");
  if (cuotas < 0) f.push("Total de cuotas (no puede ser negativo)");
  if (cuotas > 0) {
    if (valorCuota <= 0) f.push("Valor de la cuota");
    if (vacio(c.installment_start_date)) f.push("Fecha de la primera cuota");
    const ultima = Number(c.last_installment_value) || valorCuota;
    if (total > 0 && valorCuota > 0 && valorCuota * (cuotas - 1) + ultima > total) {
      f.push("Plan de pago: las cuotas suman más que el valor total");
    }
  }
  return f;
}

/** Pie bruto que sale del plan (la reserva es parte del pie): total - lo que se paga en cuotas. */
export function pieDelPlan(c: ClienteNuevo): number | null {
  const total = Number(c.price_total_clp) || 0;
  const cuotas = Number(c.cuotas) || 0;
  const valorCuota = Number(c.valor_cuota) || 0;
  if (total <= 0) return null;
  if (cuotas <= 0) return total;
  const ultima = Number(c.last_installment_value) || valorCuota;
  return total - (valorCuota * (cuotas - 1) + ultima);
}
