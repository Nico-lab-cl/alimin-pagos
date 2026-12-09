import { prisma } from "@/lib/prisma";
import { getInstallmentDueDate, getChileToday, getNominalInstallmentAmount } from "@/lib/financials";

/**
 * Datos de una ficha listos para rellenar la promesa de compraventa.
 *
 * Los montos salen de la misma fuente que la pestaña "Finanzas y Mora":
 * valor total, cuotas y valor de cuota del lote; reserva y ultima cuota de la
 * ficha (o del lote si la ficha no los tiene). El pie se calcula como
 * total - cuotas, para que el plan cuadre al peso (regla de postventa: la
 * reserva es parte del pie). Si el pie anotado en la ficha no calza ni bruto
 * ni neto con ese calculo, se avisa en `avisos` para revisarlo antes de enviar.
 */

export interface ParteCompradora {
  nombre: string;
  rut: string | null;
  email: string | null;
  celular: string | null;
  nacionalidad: string | null;
  estadoCivil: string | null;
  profesion: string | null;
  domicilio: string | null;
  /** "titular" o "co-titular": solo informativo. */
  calidad: "titular" | "co-titular";
}

export interface DatosPromesa {
  reservationId: string;
  projectSlug: string;
  projectName: string;
  lote: string;
  etapa: string | null;
  superficieM2: number | null;
  rolAvaluo: string | null;
  compradores: ParteCompradora[];
  precioTotal: number;
  reserva: number;
  pieBruto: number;
  /** Pie sin la reserva: lo que se paga "por concepto de pie". */
  pieNeto: number;
  cuotas: number;
  valorCuota: number;
  ultimaCuota: number;
  /** Suma de todas las cuotas (respeta los tramos de la ficha). */
  saldoEnCuotas: number;
  /** true si la ficha tiene tramos: las cuotas no son todas iguales. */
  hayTramos: boolean;
  /** Las cuotas agrupadas por año y monto, como la tabla de los contratos. */
  tablaCuotas: FilaCuotas[];
  diaVencimiento: number;
  primeraCuota: Date | null;
  multaDiaria: number | null;
  banco: {
    nombre: string | null;
    tipo: string | null;
    cuenta: string | null;
    titular: string | null;
    rut: string | null;
    email: string | null;
  };
  fecha: Date;
}

export interface FilaCuotas {
  /** Año del plazo (cuotas 1 a 12 = año 1). */
  anio: number;
  desde: number;
  hasta: number;
  monto: number;
  esUltima: boolean;
}

/**
 * Agrupa las cuotas como en la tabla de los contratos: por año y monto, con
 * la última aparte ("56 (última)").
 */
export function tablaDeCuotas(montos: number[]): FilaCuotas[] {
  const filas: FilaCuotas[] = [];
  montos.forEach((monto, i) => {
    const n = i + 1;
    const anio = Math.ceil(n / 12);
    const esUltima = n === montos.length && montos.length > 1;
    const prev = filas[filas.length - 1];
    if (prev && !esUltima && !prev.esUltima && prev.anio === anio && prev.monto === monto && prev.hasta === n - 1) {
      prev.hasta = n;
    } else {
      filas.push({ anio, desde: n, hasta: n, monto, esUltima });
    }
  });
  return filas;
}

export interface ResultadoDatos {
  datos: DatosPromesa;
  /** Datos que faltan y bloquean el envio (sin ellos FirmaTuDocu lo rechaza). */
  faltantes: string[];
  /** Cosas a revisar que no bloquean: el PDF sale con el dato en blanco. */
  avisos: string[];
}

function limpio(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return s ? s : null;
}

function domicilioDeLaFicha(r: {
  address_street: string | null;
  address_number: string | null;
  address_commune: string | null;
  address_region: string | null;
}): string | null {
  const calle = [limpio(r.address_street), limpio(r.address_number)].filter(Boolean).join(" ");
  const partes = [calle, limpio(r.address_commune), limpio(r.address_region)].filter(Boolean);
  return partes.length ? partes.join(", ") : null;
}

export async function datosPromesaDeLaFicha(reservationId: string): Promise<ResultadoDatos | null> {
  const r = await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: { lot: true, project: true, coOwners: { orderBy: { created_at: "asc" } } },
  });
  if (!r) return null;

  const faltantes: string[] = [];
  const avisos: string[] = [];
  const lot = r.lot;

  const titular: ParteCompradora = {
    nombre: [limpio(r.name), limpio(r.last_name)].filter(Boolean).join(" "),
    rut: limpio(r.rut),
    email: limpio(r.email),
    celular: limpio(r.phone),
    nacionalidad: limpio(r.nationality),
    estadoCivil: limpio(r.marital_status),
    profesion: limpio(r.profession),
    domicilio: domicilioDeLaFicha(r),
    calidad: "titular",
  };
  const coTitulares: ParteCompradora[] = r.coOwners.map((c) => ({
    nombre: limpio(c.name) || "",
    rut: limpio(c.rut),
    email: limpio(c.email),
    celular: limpio(c.phone),
    nacionalidad: limpio(c.nationality),
    estadoCivil: limpio(c.marital_status),
    profesion: limpio(c.profession),
    domicilio: limpio(c.address),
    calidad: "co-titular",
  }));
  const compradores = [titular, ...coTitulares];

  for (const c of compradores) {
    const quien = c.calidad === "titular" ? "del titular" : `del co-titular ${c.nombre || ""}`.trim();
    if (!c.nombre) faltantes.push(`Nombre ${quien}`);
    if (!c.rut) faltantes.push(`RUT ${quien}`);
    if (!c.email) faltantes.push(`Correo ${quien}`);
    if (!c.estadoCivil) avisos.push(`Falta el estado civil ${quien}`);
    if (!c.profesion) avisos.push(`Falta la profesión ${quien}`);
    if (!c.domicilio) avisos.push(`Falta el domicilio ${quien}`);
  }

  const precioTotal = lot.price_total_clp || 0;
  const cuotas = lot.cuotas || 0;
  const valorCuota = lot.valor_cuota || 0;
  const ultimaCuota = cuotas > 0 ? r.last_installment_value || lot.last_installment_amount || valorCuota : 0;
  const tramos = r.installment_ranges
    ? typeof r.installment_ranges === "string"
      ? JSON.parse(r.installment_ranges)
      : r.installment_ranges
    : null;
  const hayTramos = Array.isArray(tramos) && tramos.length > 0;
  // Monto de cada cuota segun los tramos pactados (o el valor de cuota
  // general); la ultima es la de la ficha.
  const montosCuotas = Array.from({ length: cuotas }, (_, i) =>
    i + 1 === cuotas ? ultimaCuota : getNominalInstallmentAmount(tramos, i + 1, valorCuota),
  );
  const saldoEnCuotas = montosCuotas.reduce((a, m) => a + m, 0);
  const reserva = r.reservation_price || lot.reservation_amount_clp || 0;
  const pieBruto = precioTotal - saldoEnCuotas;
  const pieNeto = pieBruto - reserva;

  if (!precioTotal) faltantes.push("Valor total del lote");
  if (cuotas > 0 && !valorCuota) faltantes.push("Valor de la cuota");
  if (pieBruto < 0) {
    faltantes.push("El plan no cuadra: las cuotas suman más que el valor total del lote");
  } else if (pieNeto < 0) {
    avisos.push("La reserva es mayor que el pie calculado (total − cuotas)");
  }
  const pieAnotado = r.pie || 0;
  if (pieAnotado && pieAnotado !== pieBruto && pieAnotado !== pieNeto) {
    avisos.push(
      `El pie anotado en la ficha ($${pieAnotado.toLocaleString("es-CL")}) no calza con total − cuotas ` +
        `($${pieBruto.toLocaleString("es-CL")}). La promesa usa el calculado.`,
    );
  }

  const diaVencimiento = r.due_day || r.project.due_day_of_month || 5;
  const primeraCuota =
    cuotas > 0 && r.installment_start_date ? getInstallmentDueDate(r.installment_start_date, 1, diaVencimiento) : null;
  if (cuotas > 0 && !primeraCuota) avisos.push("Falta la fecha de inicio de las cuotas");

  return {
    datos: {
      reservationId: r.id,
      projectSlug: r.project.slug,
      projectName: r.project.name,
      lote: lot.number,
      etapa: limpio(lot.stage),
      superficieM2: lot.area_m2 ?? null,
      rolAvaluo: null,
      compradores,
      precioTotal,
      reserva,
      pieBruto,
      pieNeto,
      cuotas,
      valorCuota,
      ultimaCuota,
      saldoEnCuotas,
      hayTramos,
      tablaCuotas: tablaDeCuotas(montosCuotas),
      diaVencimiento,
      primeraCuota,
      multaDiaria: r.daily_penalty ?? null,
      banco: {
        nombre: limpio(r.project.bank_name),
        tipo: limpio(r.project.bank_type),
        cuenta: limpio(r.project.bank_account),
        titular: limpio(r.project.bank_holder),
        rut: limpio(r.project.bank_rut),
        email: limpio(r.project.bank_email),
      },
      fecha: getChileToday(),
    },
    faltantes,
    avisos,
  };
}

// ---------------------------------------------------------------- formato

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** "4 de diciembre de 2026" (la fecha se lee en UTC: viene fijada a mediodia UTC). */
export function fechaLarga(d: Date): string {
  return `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
}

/** "$52.990.000" */
export function pesos(n: number): string {
  return `$${Math.round(n).toLocaleString("es-CL")}`;
}

export { rutConPuntos } from "@/lib/clienteContrato";
