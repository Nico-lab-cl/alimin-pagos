import { prisma } from "@/lib/prisma";
import { getInstallmentDueDate, getChileToday } from "@/lib/financials";

/**
 * Cuotas con una parte en UF (anexo de repactacion).
 *
 * Un tramo de `installment_ranges` puede llevar, ademas de su monto en pesos,
 * una cantidad de UF por cuota:
 *
 *   { from: 8,  to: 33, amount: 400000, uf: 2.4204 }
 *   { from: 34, to: 34, amount: 400000, uf: 0.7252 }   <- la ultima, distinta
 *
 * Cada cuota del tramo vale `amount` + `uf` x (valor de la UF del dia
 * `uf_dia` -5 por defecto- del mes en que vence esa cuota), redondeado al peso.
 * Asi el calendario en UF (cuantas cuotas, cuantas UF, la ultima distinta) se
 * carga con los mismos tramos que postventa ya usa en la ficha.
 *
 * El resto del portal no sabe nada de UF: antes de calcular, cada lugar que
 * arma saldo, mora o cobro cambia los tramos por su version "resuelta"
 * (una entrada por cuota, con el monto ya en pesos). Asi la mora, el saldo,
 * la pantalla de pago del cliente y la bandeja suman lo mismo sin tocar sus
 * formulas.
 *
 * Saldo: en una ficha con UF, el "Valor total del lote" guarda SOLO la parte
 * en pesos. La parte en UF se suma encima (ver `ufTotalClp`): las cuotas ya
 * pagadas con la UF de su mes, las que vienen con la ultima UF conocida.
 *
 * Valor de la UF: se pide a findic.cl (y si falla, a mindicador.cl) y se
 * guarda en pagos.valores_uf, que es el registro de que valor se uso para
 * cada mes. Una UF que todavia no se publica (meses futuros) se estima con la
 * ultima conocida y queda marcada como estimada.
 */

export const DIA_UF_POR_DEFECTO = 5;

export type CuotaUF = {
  numero: number;
  /** Dia cuya UF se usa (YYYY-MM-DD). */
  fechaUF: string;
  uf: number;
  /** Valor de la UF usado (el del dia, o el ultimo conocido si es estimado). */
  valorUF: number | null;
  /** true si la UF de ese dia aun no se publica y se uso la ultima conocida. */
  estimado: boolean;
  /** Parte en pesos fija de la cuota (la cuota normal). */
  montoPesos: number;
  /** La parte en UF pasada a pesos. */
  montoUF: number;
  /** montoPesos + montoUF. */
  total: number;
};

export type ResultadoUF = {
  /** Tramos listos para calcular: una entrada por cuota con UF, el resto igual. */
  rangos: any[];
  cuotas: CuotaUF[];
  /** Suma en pesos de TODAS las cuotas en UF (pagadas y por pagar). */
  ufTotalClp: number;
  /** Suma de UF del plan. */
  ufTotal: number;
  /** La UF de hoy (o la ultima conocida, con su fecha). Referencial: no se cobra con ella. */
  ufHoy?: { fecha: string; valor: number } | null;
};

function parsear(raw: unknown): any[] {
  if (!raw) return [];
  try {
    const data = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function ufDe(r: any): number {
  // Una entrada ya resuelta (ver resolverTramosUF) trae la UF dentro de su
  // monto: no se vuelve a sumar.
  if (r?.uf_resuelto) return 0;
  const n = Number(r?.uf ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** ¿Algun tramo de la ficha tiene parte en UF? */
export function tieneTramosUF(raw: unknown): boolean {
  return parsear(raw).some((r) => ufDe(r) > 0);
}

/** YYYY-MM-DD en UTC. */
function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Dia de conversion de la cuota `numero`: el dia `dia` del mes en que vence. */
export function fechaUFDeCuota(
  installmentStartDate: Date | string,
  numero: number,
  dueDay: number,
  dia: number = DIA_UF_POR_DEFECTO
): string {
  const vence = getInstallmentDueDate(installmentStartDate, numero, dueDay);
  return iso(new Date(Date.UTC(vence.getUTCFullYear(), vence.getUTCMonth(), dia, 12)));
}

/** Fechas de UF que necesita una ficha (vacio si no tiene tramos en UF). */
export function fechasUFDeFicha(res: {
  installment_ranges: unknown;
  installment_start_date: Date | string | null;
  due_day?: number | null;
}, dueDayProyecto: number): string[] {
  if (!res.installment_start_date) return [];
  const fechas: string[] = [];
  for (const r of parsear(res.installment_ranges)) {
    if (ufDe(r) <= 0) continue;
    const desde = Number(r.from ?? r.start ?? 0);
    const hasta = Number(r.to ?? r.end ?? 0);
    const dia = Number(r.uf_dia) || DIA_UF_POR_DEFECTO;
    for (let n = desde; n >= 1 && n <= hasta; n++) {
      fechas.push(fechaUFDeCuota(res.installment_start_date, n, res.due_day ?? dueDayProyecto, dia));
    }
  }
  return fechas;
}

/**
 * Parte pura: arma los tramos resueltos con los valores de UF dados.
 * `valores` trae fecha -> valor; `ultimoValor` se usa para las fechas sin valor.
 */
export function resolverTramosUF(
  raw: unknown,
  installmentStartDate: Date | string | null,
  dueDay: number,
  valores: Map<string, number>,
  ultimoValor: number | null
): ResultadoUF {
  const tramos = parsear(raw);
  const rangos: any[] = [];
  const cuotas: CuotaUF[] = [];
  let ufTotalClp = 0;
  let ufTotal = 0;

  for (const r of tramos) {
    const uf = ufDe(r);
    if (uf <= 0 || !installmentStartDate) {
      rangos.push(r);
      continue;
    }
    const desde = Number(r.from ?? r.start ?? 0);
    const hasta = Number(r.to ?? r.end ?? 0);
    const montoPesos = Number(r.amount ?? r.value ?? 0) || 0;
    const dia = Number(r.uf_dia) || DIA_UF_POR_DEFECTO;
    for (let n = desde; n >= 1 && n <= hasta; n++) {
      const fechaUF = fechaUFDeCuota(installmentStartDate, n, dueDay, dia);
      const delDia = valores.get(fechaUF);
      const valorUF = delDia ?? ultimoValor;
      const montoUF = valorUF ? Math.round(uf * valorUF) : 0;
      const cuota: CuotaUF = {
        numero: n,
        fechaUF,
        uf,
        valorUF: valorUF ?? null,
        estimado: delDia == null,
        montoPesos,
        montoUF,
        total: montoPesos + montoUF,
      };
      cuotas.push(cuota);
      ufTotalClp += montoUF;
      ufTotal += uf;
      rangos.push({
        from: n,
        to: n,
        amount: cuota.total,
        amount_clp: montoPesos,
        uf,
        uf_fecha: fechaUF,
        uf_valor: cuota.valorUF,
        uf_estimado: cuota.estimado,
        uf_resuelto: true,
      });
    }
  }

  return { rangos, cuotas, ufTotalClp, ufTotal: Math.round(ufTotal * 10000) / 10000 };
}

// ---------------------------------------------------------------------------
// Valores de la UF
// ---------------------------------------------------------------------------

/** fecha -> valor, ya leidos en este proceso. */
const enMemoria = new Map<string, number>();
/** fecha -> momento en que se pidio y no estaba publicada (para no repetir). */
const noPublicada = new Map<string, number>();
const REINTENTO_NO_PUBLICADA_MS = 6 * 60 * 60 * 1000;

function ddmmyyyy(fecha: string): string {
  const [y, m, d] = fecha.split("-");
  return `${d}-${m}-${y}`;
}

async function pedirUF(fecha: string): Promise<{ valor: number; fuente: string } | null> {
  const fuentes = [
    { fuente: "findic.cl", url: `https://findic.cl/api/uf/${ddmmyyyy(fecha)}` },
    { fuente: "mindicador.cl", url: `https://mindicador.cl/api/uf/${ddmmyyyy(fecha)}` },
  ];
  let algunaRespondio = false;
  for (const f of fuentes) {
    try {
      const resp = await fetch(f.url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
      if (!resp.ok) continue;
      const json: any = await resp.json();
      algunaRespondio = true;
      const fila = (json?.serie || []).find((s: any) => String(s?.fecha || "").slice(0, 10) === fecha);
      const valor = Number(fila?.valor);
      if (Number.isFinite(valor) && valor > 1000) return { valor, fuente: f.fuente };
    } catch {
      // probar la siguiente fuente
    }
  }
  if (algunaRespondio) noPublicada.set(fecha, Date.now());
  return null;
}

/**
 * Valores de la UF para las fechas pedidas, mas el ultimo valor conocido
 * (para estimar los meses que aun no se publican). Lee la tabla, pide a la
 * fuente lo que falte hasta hoy + 40 dias (la UF se publica por adelantado
 * hasta el 9 del mes siguiente) y guarda lo nuevo.
 */
export async function obtenerValoresUF(
  fechas: string[]
): Promise<{ valores: Map<string, number>; ultimoValor: number | null; ultimaFecha: string | null }> {
  const hoy = iso(getChileToday());
  const pedidas = [...new Set([...fechas, hoy])];
  const valores = new Map<string, number>();

  const faltan = pedidas.filter((f) => {
    const v = enMemoria.get(f);
    if (v) valores.set(f, v);
    return !v;
  });

  // 1) La tabla (si aun no existe, se sigue solo con la fuente externa).
  let tablaDisponible = true;
  if (faltan.length > 0) {
    try {
      const filas = await prisma.valorUF.findMany({
        where: { fecha: { in: faltan.map((f) => new Date(`${f}T00:00:00Z`)) } },
      });
      for (const fila of filas) {
        const f = iso(fila.fecha);
        const v = Number(fila.valor);
        valores.set(f, v);
        enMemoria.set(f, v);
      }
    } catch (e) {
      tablaDisponible = false;
      console.error("[cuotasUF] no se pudo leer pagos.valores_uf:", e);
    }
  }

  // 2) La fuente externa, para lo publicado que aun no tenemos.
  const limite = new Date(`${hoy}T00:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + 40);
  const aPedir = pedidas.filter((f) => {
    if (valores.has(f)) return false;
    if (new Date(`${f}T00:00:00Z`) > limite) return false;
    const marca = noPublicada.get(f);
    return !marca || Date.now() - marca > REINTENTO_NO_PUBLICADA_MS;
  });
  for (const f of aPedir) {
    const r = await pedirUF(f);
    if (!r) continue;
    valores.set(f, r.valor);
    enMemoria.set(f, r.valor);
    if (tablaDisponible) {
      try {
        await prisma.valorUF.upsert({
          where: { fecha: new Date(`${f}T00:00:00Z`) },
          create: { fecha: new Date(`${f}T00:00:00Z`), valor: r.valor, fuente: r.fuente },
          update: {},
        });
      } catch (e) {
        console.error("[cuotasUF] no se pudo guardar la UF de", f, e);
      }
    }
  }

  // 3) Ultimo valor conocido: el de hoy, o el mas reciente guardado.
  let ultimoValor: number | null = valores.get(hoy) ?? null;
  let ultimaFecha: string | null = ultimoValor == null ? null : hoy;
  if (ultimoValor == null) {
    const conocidas = [...valores.entries()].filter(([f]) => f <= hoy).sort(([a], [b]) => (a < b ? 1 : -1));
    ultimoValor = conocidas[0]?.[1] ?? null;
    ultimaFecha = conocidas[0]?.[0] ?? null;
  }
  if (ultimoValor == null && tablaDisponible) {
    try {
      const ultima = await prisma.valorUF.findFirst({ orderBy: { fecha: "desc" } });
      if (ultima) {
        ultimoValor = Number(ultima.valor);
        ultimaFecha = iso(ultima.fecha);
      }
    } catch {
      // sin valor conocido: las cuotas en UF quedan solo con su parte en pesos
    }
  }

  return { valores, ultimoValor, ultimaFecha };
}

/**
 * Resuelve las cuotas en UF de varias fichas de una vez. Las fichas sin tramos
 * en UF no se tocan ni generan consultas. Devuelve id de ficha -> resultado.
 */
export async function resolverUFDeFichas(
  fichas: any[],
  dueDayProyecto: (ficha: any) => number
): Promise<Map<string, ResultadoUF>> {
  const conUF = fichas.filter((f) => tieneTramosUF(f?.installment_ranges));
  const salida = new Map<string, ResultadoUF>();
  if (conUF.length === 0) return salida;

  const fechas = conUF.flatMap((f) => fechasUFDeFicha(f, dueDayProyecto(f)));
  const { valores, ultimoValor, ultimaFecha } = await obtenerValoresUF(fechas);
  const ufHoy = ultimoValor != null && ultimaFecha ? { fecha: ultimaFecha, valor: ultimoValor } : null;
  for (const f of conUF) {
    salida.set(f.id, {
      ...resolverTramosUF(
        f.installment_ranges,
        f.installment_start_date,
        f.due_day ?? dueDayProyecto(f),
        valores,
        ultimoValor
      ),
      ufHoy,
    });
  }
  return salida;
}

/**
 * Para los calculos que NO guardan la ficha (pantalla del cliente, bandeja,
 * cobro con tarjeta): cambia en el mismo objeto los tramos por los resueltos y
 * deja `uf_total_clp` y `cuotas_uf` a mano. Los tramos originales quedan en
 * `installment_ranges_pactados`. NUNCA usar sobre datos que vuelvan a un
 * formulario de edicion: se guardarian los montos ya convertidos.
 */
export async function aplicarUFEnFichas(
  fichas: any[],
  dueDayProyecto: (ficha: any) => number
): Promise<void> {
  const resueltas = await resolverUFDeFichas(fichas, dueDayProyecto);
  for (const f of fichas) {
    const r = resueltas.get(f?.id);
    if (!r || f.installment_ranges_pactados !== undefined) continue;
    f.installment_ranges_pactados = f.installment_ranges;
    f.installment_ranges = r.rangos;
    f.uf_total_clp = r.ufTotalClp;
    f.cuotas_uf = r.cuotas;
  }
}
