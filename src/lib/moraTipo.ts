/**
 * Separa la mora en dos cosas que postventa cobra distinto:
 *
 *  - CUOTAS    : el cliente tiene cuotas vencidas sin pagar. Debe capital.
 *                Es el caso grave: cada mes que pasa suma otra cuota.
 *  - INTERESES : el cliente esta al dia en cuotas, pero arrastra mora de
 *                atrasos anteriores (multa fija, PACTADO, o interes que
 *                quedo debiendose despues de ponerse al dia).
 *
 * Las dos salen como "En Mora" en el panel porque las dos tienen
 * penaltyAmount > 0, y eso mezclaba al que debe tres cuotas con el que solo
 * debe el interes de un atraso ya pagado. Para llamar por telefono no es lo
 * mismo.
 *
 * La regla es el desglose que ya calcula computePostventaData: si quedo
 * alguna cuota vencida en overdueInstallments, debe cuotas. Si la lista esta
 * vacia y aun asi hay mora, lo que debe son solo intereses.
 *
 * Esto NO cambia el estado del cliente ni la plata: status sigue siendo
 * "LATE" en los dos casos, asi que las audiencias de cobranza (correo,
 * WhatsApp, resumen semanal) siguen viendo exactamente lo mismo que antes.
 */
export type TipoDeMora = "CUOTAS" | "INTERESES";

export function tipoDeMora(cliente: {
  status?: string | null;
  penaltyAmount?: number | null;
  overdueInstallments?: unknown[] | null;
}): TipoDeMora | null {
  if (cliente.status !== "LATE") return null;
  if (!(cliente.penaltyAmount && cliente.penaltyAmount > 0)) return null;
  return (cliente.overdueInstallments?.length ?? 0) > 0 ? "CUOTAS" : "INTERESES";
}

export function debeCuotas(cliente: Parameters<typeof tipoDeMora>[0]): boolean {
  return tipoDeMora(cliente) === "CUOTAS";
}

export function soloDebeIntereses(cliente: Parameters<typeof tipoDeMora>[0]): boolean {
  return tipoDeMora(cliente) === "INTERESES";
}
