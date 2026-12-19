/**
 * Mora vigente de una ficha, con la misma formula que ve el cliente en
 * pantalla. Vive fuera de actions/ para que la usen tanto la bandeja
 * (actions/postventa.ts) como la aprobacion automatica de los pagos con
 * tarjeta (lib/aprobacionComprobante.ts). Sin sesion ni efectos.
 */
import {
  getInstallmentDueDate,
  calculateTotalInterest,
  calculateAggregatedAutoPenalty,
  tieneMultaFija,
  multaFijaVigente,
  cuotaCubiertaPorAcuerdo,
  MODO_PACTADO,
  getChileToday,
} from "@/lib/financials";

/**
 * Calcula la mora REAL total que un cliente debe hoy (automática + fija),
 * usando exactamente la misma fórmula que ya se le muestra en pantalla al
 * cliente y a postventa (getFullPostventaData / getUserLots). Antes, el
 * cálculo de pagos solo miraba `manual_penalty` (la mora fija guardada) e
 * ignoraba la mora automática acumulada de clientes en modo AUTO — por eso
 * un cliente que pagaba justo su cuota, sin cubrir esa mora, se la veía
 * borrada silenciosamente. Esta función centraliza el cálculo correcto
 * para que approveReceipt, registerManualPayment y las nuevas funciones de
 * abono de intereses usen siempre el mismo número real.
 */
export function calculateCurrentMoraOwed(
  res: {
    installments_paid: number | null;
    lot: { cuotas: number | null };
    installment_start_date: Date | null;
    due_day: number | null;
    mora_frozen: boolean | null;
    grace_days: number | null;
    daily_penalty: number | null;
    penalty_mode: string | null;
    manual_penalty: number | null;
    debt_start_date: Date | null;
    debt_end_date: Date | null;
    next_payment_date: Date | null;
    receipts?: { scope: string; status: string | null; amount_clp: number; created_at?: Date | string | null }[] | null;
  },
  project: {
    due_day_of_month: number | null;
    grace_period_days: number | null;
    daily_penalty_amount: number | null;
    penalty_start_date: Date | null;
  },
  // Fecha de referencia para el calculo (por defecto, hoy). Al REGISTRAR un pago
  // que ocurrio en el pasado, hay que pasar la fecha real del pago para no
  // comparar el monto pagado contra la mora de HOY (que sigue creciendo dia a
  // dia) en vez de la mora vigente el dia que efectivamente se pago.
  asOfDate: Date = getChileToday()
): number {
  const paidCuotas = res.installments_paid || 0;
  const totalCuotas = res.lot.cuotas || 0;
  const fixedMode = tieneMultaFija(res.penalty_mode);
  const currentDate = asOfDate;
  const activeDailyPenalty = res.daily_penalty ?? project.daily_penalty_amount ?? 10000;
  // Mora total (automatica + fija) vigente a una fecha cualquiera.
  const moraAlDia = (fecha: Date): number => {
    const { amount: fixed } = fixedMode
      ? multaFijaVigente(res.penalty_mode, res.manual_penalty, res.debt_start_date, activeDailyPenalty, fecha)
      : { amount: 0 };

    if (paidCuotas >= totalCuotas || !res.installment_start_date) return fixed;

    const { totalPenaltyAmount: auto } = calculateAggregatedAutoPenalty(
      totalCuotas - paidCuotas,
      paidCuotas,
      res.installment_start_date,
      res.due_day ?? project.due_day_of_month ?? 5,
      fecha,
      res.mora_frozen || false,
      res.grace_days ?? project.grace_period_days ?? 5,
      activeDailyPenalty,
      fixedMode ? null : res.debt_start_date,
      project.penalty_start_date,
      res.debt_end_date,
      res.next_payment_date,
      // PACTADO: las cuotas vencidas antes del acuerdo las cubre el monto pactado.
      res.penalty_mode === MODO_PACTADO ? res.debt_start_date : null
    );
    return auto + fixed;
  };

  const moraDeHoy = moraAlDia(currentDate);

  // Abonos/condonaciones de mora (scope=MORA). Igual que en pantalla: cada abono
  // solo puede cubrir la mora que YA existia el dia en que se pago, y se consume
  // una sola vez. Antes se restaba el total historico contra la mora de hoy, con
  // lo que un abono viejo seguia borrando la multa de cada cuota nueva.
  const abonos = (res.receipts || [])
    .filter((r) => r.scope === "MORA" && r.status === "APPROVED")
    .sort(
      (a, b) => new Date(a.created_at ?? 0).getTime() - new Date(b.created_at ?? 0).getTime()
    );

  let cubierto = 0;
  for (const abono of abonos) {
    if (cubierto >= moraDeHoy) break;
    if (!abono.created_at) continue;
    const tope = Math.min(moraAlDia(new Date(abono.created_at)), moraDeHoy);
    const cubrible = tope - cubierto;
    if (cubrible <= 0) continue;
    cubierto += Math.min(abono.amount_clp || 0, cubrible);
  }

  return Math.max(0, moraDeHoy - cubierto);
}

/**
 * Arma un texto legible con el desglose de qué cuota(s) está generando
 * el interés automático vigente y cuántos días de mora lleva cada una.
 * Se usa para dejar registrado en la bitácora, al momento de cristalizar
 * un saldo de mora en manual_penalty, DE DÓNDE viene ese monto — porque
 * una vez guardado como monto fijo, esa trazabilidad se pierde.
 */
export function getMoraBreakdownText(
  res: {
    installments_paid: number | null;
    lot: { cuotas: number | null };
    installment_start_date: Date | null;
    due_day: number | null;
    mora_frozen: boolean | null;
    mora_status: string | null;
    grace_days: number | null;
    daily_penalty: number | null;
    penalty_mode: string | null;
    debt_start_date: Date | null;
    debt_end_date: Date | null;
    next_payment_date: Date | null;
  },
  project: {
    due_day_of_month: number | null;
    grace_period_days: number | null;
    daily_penalty_amount: number | null;
    penalty_start_date: Date | null;
  }
): string {
  const paidCuotas = res.installments_paid || 0;
  const totalCuotas = res.lot.cuotas || 0;
  if (paidCuotas >= totalCuotas || !res.installment_start_date) return "";
  if (res.mora_status === "CONGELADO" || res.mora_frozen) return "";

  const currentDate = getChileToday();
  const activeDailyPenalty = res.daily_penalty ?? project.daily_penalty_amount ?? 10000;
  const graceDays = res.grace_days ?? project.grace_period_days ?? 5;
  const fixedMode = tieneMultaFija(res.penalty_mode);
  const formatMonth = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "America/Santiago" });

  const lines: string[] = [];
  const totalPendingRemaining = totalCuotas - paidCuotas;
  for (let i = 0; i < totalPendingRemaining; i++) {
    const installmentNumber = paidCuotas + 1 + i;
    let currentDue: Date;
    if (i === 0 && res.next_payment_date) {
      currentDue = new Date(res.next_payment_date);
    } else {
      currentDue = getInstallmentDueDate(res.installment_start_date, installmentNumber, res.due_day ?? project.due_day_of_month ?? 5);
    }

    const penaltyForThis = calculateTotalInterest(
      currentDue,
      currentDate,
      false,
      graceDays,
      activeDailyPenalty,
      fixedMode ? null : (i === 0 ? res.debt_start_date : null),
      project.penalty_start_date,
      res.debt_end_date
    );

    // PACTADO: el interés de las cuotas vencidas antes del acuerdo ya está en el monto pactado.
    if (cuotaCubiertaPorAcuerdo(res.penalty_mode, res.debt_start_date, currentDue)) continue;

    if (penaltyForThis > 0) {
      const days = Math.round(penaltyForThis / activeDailyPenalty);
      const monthRaw = formatMonth.format(currentDue);
      const monthName = monthRaw.charAt(0).toUpperCase() + monthRaw.slice(1);
      lines.push(`Cuota #${installmentNumber} (${monthName}, venció ${currentDue.toLocaleDateString("es-CL")}): ${days} día${days === 1 ? "" : "s"} de mora = $${penaltyForThis.toLocaleString("es-CL")}`);
    }
  }

  if (lines.length === 0) return "";
  return `Desglose del interés automático vigente:\n${lines.join("\n")}`;
}
