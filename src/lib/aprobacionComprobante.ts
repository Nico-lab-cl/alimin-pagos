/**
 * Aplicar un comprobante aprobado: marca el comprobante, mueve la ficha
 * (pie o cuotas, con la mora repartida cuota primero y despues interes),
 * escribe la caja y avisa al cliente.
 *
 * Es el cuerpo de approveReceipt (actions/postventa.ts) SIN revisar la sesion,
 * para que la bandeja y los pagos con tarjeta usen exactamente la misma
 * logica. Vive fuera de actions/ a proposito: un "use server" lo dejaria
 * expuesto como accion publica. Quien la llame tiene que haber verificado
 * antes que puede aprobar ese comprobante.
 *
 * No llama revalidatePath: eso queda en quien la llama.
 */
import { prisma } from "@/lib/prisma";
import { MODO_PACTADO, getChileToday, getSantiagoUTCDate, getNominalInstallmentAmount } from "@/lib/financials";
import { aplicarUFEnFichas } from "@/lib/cuotasUF";
import { memoryCache } from "@/lib/cache";
import { notifyPaymentApproved } from "@/lib/whatsappPaymentNotice";
import { usuariosCoTitulares } from "@/lib/coTitulares";
import { calculateCurrentMoraOwed, getMoraBreakdownText } from "@/lib/moraVigente";
import { registrarNotaDeSistema, type AutorNota } from "@/lib/notasSistema";

export type DatosRealesPago = { paidAt?: string; amount?: number; installmentsCount?: number };

export async function aplicarAprobacionComprobante(
  receiptId: string,
  datosReales: DatosRealesPago | undefined,
  aprobadoPor: AutorNota
): Promise<{ success?: boolean; error?: string }> {
  const receipt = await prisma.paymentReceipt.findUnique({
    where: { id: receiptId },
    include: {
      reservation: {
        include: {
          user: true,
          project: true,
          lot: true,
          receipts: true
        }
      }
    },
  });

  if (!receipt) return { error: "Comprobante no encontrado" };

  // Cuotas en UF (anexo de repactacion): lo esperado de cada cuota incluye la
  // UF del dia 5 de su mes. Solo cambia el objeto leido; la transaccion de
  // abajo no guarda los tramos.
  if (receipt.reservation) {
    await aplicarUFEnFichas([receipt.reservation], (r) => r.project?.due_day_of_month ?? 5);
  }

  // Fecha en que el cliente efectivamente pagó. La declarada manda; si no
  // viene, se cae a la de subida del comprobante — que ya era mejor que la de
  // aprobación, porque la bandeja se revisa días después y medir contra la
  // mora de HOY le cobraba al cliente los días que su comprobante estuvo
  // esperando revisión.
  let paymentDate = getSantiagoUTCDate(
    receipt.created_at ? new Date(receipt.created_at) : new Date()
  );
  if (datosReales?.paidAt) {
    const declarada = new Date(datosReales.paidAt + "T12:00:00");
    if (Number.isNaN(declarada.getTime())) {
      return { error: "Fecha de pago inválida" };
    }
    paymentDate = getSantiagoUTCDate(declarada);
    if (paymentDate.getTime() > getChileToday().getTime()) {
      return { error: "La fecha del pago no puede ser futura" };
    }
  }

  // Monto que realmente entró a la cuenta. Reemplaza al estampado por el
  // portal, así la caja, el recibo oficial y el aviso al cliente dicen los
  // tres lo mismo que la cartola del banco.
  if (datosReales?.amount != null && !(datosReales.amount > 0)) {
    return { error: "El monto del pago debe ser mayor a cero" };
  }
  const montoReal = datosReales?.amount ?? receipt.amount_clp;
  const montoCorregido = montoReal !== receipt.amount_clp;

  // IMPORTANTE: el marcado del recibo como APROBADO se hace DENTRO de la misma
  // transacción que actualiza la reserva (incremento de cuotas / pie) + ledger.
  // Así es atómico: si el incremento falla (p.ej. por los triggers de protección
  // financiera), el recibo tampoco queda aprobado y no se desincroniza en silencio.

  // Cuota que este pago amortiza DE VERDAD, calculada al aprobar.
  //
  // El número que trae el comprobante (`nominal_installment_number`) se estampó
  // cuando el cliente lo subió, con las cuotas que llevaba pagadas EN ESE
  // MOMENTO. Si sube dos comprobantes antes de que le aprueben el primero, los
  // dos quedan marcados como la misma cuota, y después de aprobar ambos el
  // segundo sigue diciendo "Cuota 1" en la bandeja y en su PDF aunque haya
  // pagado la 2. Por eso manda el conteo vivo y no el estampado al subir.
  const installmentsInReceipt = datosReales?.installmentsCount ?? (receipt.installments_count || 1);
  if (!Number.isInteger(installmentsInReceipt) || installmentsInReceipt < 1) {
    return { error: "La cantidad de cuotas debe ser un número entero mayor a cero" };
  }
  const totalCuotas = receipt.reservation?.lot?.cuotas || 0;
  const cuotasPendientes = totalCuotas - (receipt.reservation?.installments_paid || 0);
  if (receipt.scope === "INSTALLMENT" && totalCuotas > 0 && installmentsInReceipt > cuotasPendientes) {
    return { error: `Al cliente le quedan ${Math.max(0, cuotasPendientes)} cuotas por pagar` };
  }
  const cuentaCorregida = installmentsInReceipt !== (receipt.installments_count || 1);
  const approvedInstNum = (receipt.reservation?.installments_paid || 0) + 1;
  const approvedInstRange = installmentsInReceipt > 1
    ? `${approvedInstNum}-${approvedInstNum + installmentsInReceipt - 1}`
    : null;

  // Update reservation state and Ledger
  if (receipt.scope === "PIE") {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL app.postventa_authorized = 'true'`);
      await tx.paymentReceipt.update({
        where: { id: receiptId },
        data: {
          status: "APPROVED",
          processed_at: new Date(),
          paid_at: paymentDate,
          amount_clp: montoReal,
        },
      });
      await tx.reservation.update({
        where: { id: receipt.reservation_id },
        data: { pie_status: "PAID" },
      });
      await tx.financialLedger.create({
        data: {
          reservation_id: receipt.reservation_id,
          amount_clp: montoReal,
          category: "PIE",
          description: "Pago de Pie Aprobado",
          paid_at: paymentDate,
        }
      });
    });
  } else if (receipt.scope === "INSTALLMENT") {
    // Get reservation with lot to calculate expected amount
    const res = receipt.reservation;

    if (res) {
      // Calculate what should have been paid (cuota base + penalty)
      let expectedCuotaBase = res.lot.valor_cuota || 0;
      const ranges = res.installment_ranges
        ? (typeof res.installment_ranges === "string"
            ? JSON.parse(res.installment_ranges)
            : res.installment_ranges)
        : [];
      const nextInstNum = (res.installments_paid || 0) + 1;
      const range = (ranges as any[]).find((r: any) => nextInstNum >= Number(r.from) && nextInstNum <= Number(r.to));
      if (range) expectedCuotaBase = Number(range.amount);

      // Con cuotas en UF cada cuota vale distinto (cambia la UF del mes): se
      // suman una por una. Sin UF queda igual que siempre.
      let totalExpectedPerCuota = expectedCuotaBase * (installmentsInReceipt);
      if ((res as any).cuotas_uf) {
        totalExpectedPerCuota = 0;
        for (let n = nextInstNum; n < nextInstNum + installmentsInReceipt; n++) {
          totalExpectedPerCuota += getNominalInstallmentAmount(res.installment_ranges, n, res.lot.valor_cuota || 0);
        }
      }
      // Mora REAL que debía A LA FECHA DEL PAGO (automática + fija, menos los
      // abonos de mora ya hechos). Lo único que cambia respecto de antes es la
      // fecha de corte: sigue siendo el mismo cálculo, así que una multa
      // pactada anterior se preserva igual que siempre en el faltante.
      const currentPenalty = calculateCurrentMoraOwed(res, res.project, paymentDate);
      // User requested: "primero a la cuota y luego al interes"
      const paid = montoReal;
      const cuotaPaidAmount = Math.min(paid, totalExpectedPerCuota);
      const penaltyPaidAmount = Math.max(0, paid - totalExpectedPerCuota);

      const totalExpected = totalExpectedPerCuota + currentPenalty;
      const shortfall = totalExpected - paid;

      let nextPenaltyMode = "AUTO";
      if (shortfall > 0) {
        nextPenaltyMode = res.penalty_mode === "MIXED" || res.penalty_mode === MODO_PACTADO ? res.penalty_mode : "FIXED";
      }
      // Capturar el desglose ANTES de la transacción, con el estado pre-pago,
      // porque una vez guardado el shortfall como manual_penalty se pierde de qué cuota venía.
      const moraBreakdownText = shortfall > 0 ? getMoraBreakdownText(res, res.project) : "";

      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL app.postventa_authorized = 'true'`);
        await tx.paymentReceipt.update({
          where: { id: receiptId },
          data: {
            status: "APPROVED",
            processed_at: new Date(),
            // La fecha de la transferencia y lo que realmente llegó: es lo que
            // el cliente ve como Fecha de Pago y lo que imprime su recibo.
            paid_at: paymentDate,
            amount_clp: montoReal,
            // Se re-estampa con la cuota real que amortiza (ver arriba).
            nominal_installment_number: approvedInstNum,
            nominal_installment_range: approvedInstRange,
            // Lo que se suma a installments_paid: eliminar el comprobante
            // descuenta este mismo número.
            installments_count: installmentsInReceipt,
          },
        });
        await tx.reservation.update({
          where: { id: receipt.reservation_id },
          data: {
            installments_paid: {
              increment: installmentsInReceipt,
            },
            next_payment_date: null,
            manual_penalty: shortfall > 0 ? shortfall : null,
            penalty_mode: nextPenaltyMode,
            // El faltante se calculó A LA FECHA DEL PAGO, así que crece desde
            // ese mismo día y no desde hoy (ver registerManualPayment).
            debt_start_date: shortfall > 0 ? paymentDate : null,
            debt_end_date: null,
          },
        });

        if (cuotaPaidAmount > 0) {
          await tx.financialLedger.create({
            data: {
              reservation_id: receipt.reservation_id,
              amount_clp: cuotaPaidAmount,
              category: "CUOTA",
              description: `Pago Cuota x${installmentsInReceipt} Aprobado`,
              paid_at: paymentDate,
            }
          });
        }

        if (penaltyPaidAmount > 0) {
          await tx.financialLedger.create({
            data: {
              reservation_id: receipt.reservation_id,
              amount_clp: penaltyPaidAmount,
              category: "PENALTY",
              description: `Pago Mora Aprobada`,
              paid_at: paymentDate,
            }
          });
        }
      });

      if (cuentaCorregida) {
        await registrarNotaDeSistema(
          receipt.reservation_id,
          `Cuotas corregidas al aprobar: el cliente marcó ${receipt.installments_count || 1} y la transferencia cubre ${installmentsInReceipt}. Se sumaron ${installmentsInReceipt}.`,
          "PaymentReceipt",
          aprobadoPor
        );
      }

      if (montoCorregido) {
        await registrarNotaDeSistema(
          receipt.reservation_id,
          `Monto corregido al aprobar: el portal había estampado ${receipt.amount_clp.toLocaleString("es-CL")} y la transferencia dice ${montoReal.toLocaleString("es-CL")}. Se registró el monto de la transferencia.`,
          "PaymentReceipt",
          aprobadoPor
        );
      }

      if (shortfall > 0) {
        const noteText = `Multa fija actualizada a $${shortfall.toLocaleString("es-CL")} (el pago cubrió la cuota pero no el interés acumulado).${moraBreakdownText ? "\n\n" + moraBreakdownText : ""}`;
        await registrarNotaDeSistema(receipt.reservation_id, noteText, "Reservation", aprobadoPor);
      }
    } else {
      // Fallback if reservation not found
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL app.postventa_authorized = 'true'`);
        await tx.paymentReceipt.update({
          where: { id: receiptId },
          data: {
            status: "APPROVED",
            processed_at: new Date(),
            nominal_installment_number: approvedInstNum,
            nominal_installment_range: approvedInstRange,
            installments_count: installmentsInReceipt,
          },
        });
        await tx.reservation.update({
          where: { id: receipt.reservation_id },
          data: {
            installments_paid: {
              increment: installmentsInReceipt,
            },
            next_payment_date: null,
            manual_penalty: null,
            penalty_mode: "AUTO",
            debt_start_date: null,
            debt_end_date: null,
          },
        });
        await tx.financialLedger.create({
          data: {
            reservation_id: receipt.reservation_id,
            amount_clp: receipt.amount_clp,
            category: "CUOTA",
            description: `Pago Cuota (Fallback) Aprobado`
          }
        });
      });
    }
  }

  // Notificación: se envía solo si la transacción anterior tuvo éxito (si hubiese
  // fallado, ya habríamos salido por el catch y el recibo seguiría PENDIENTE).
  // Al titular y a los co-titulares, en la bandeja y al telefono. Solo PIE e
  // INSTALLMENT, por lo mismo que el aviso de WhatsApp de mas abajo.
  if (receipt.scope === "PIE" || receipt.scope === "INSTALLMENT") {
    const { avisarAClientes, pesos } = await import("@/lib/avisosCliente");
    const queCubre =
      receipt.scope === "PIE"
        ? "tu pie"
        : installmentsInReceipt > 1
          ? `las cuotas #${approvedInstNum} a #${approvedInstNum + installmentsInReceipt - 1}`
          : `tu cuota #${approvedInstNum}`;
    await avisarAClientes(
      [receipt.reservation.user_id, ...(await usuariosCoTitulares(receipt.reservation_id).catch(() => []))],
      {
        tipo: "PAYMENT_APPROVED",
        titulo: "Pago confirmado",
        mensaje: `Aprobamos tu pago de ${pesos(montoReal)} por ${queCubre}. Tu recibo oficial ya está en Documentos.`,
        ruta: "/movimientos",
      }
    );
  }

  // Acá se guardaba un segundo PDF del pago, con el diseño antiguo. El recibo
  // oficial hoy es uno solo y se emite al vuelo desde este mismo comprobante
  // (ver /api/documents/official-*), así que no hay nada que generar ni que
  // guardar: el cliente lo descarga siempre actualizado y con el formato de
  // Lomas del Mar.

  // Aviso por WhatsApp. Va después de todo lo demás y nunca lanza: el pago ya
  // está aprobado y esa es la operación que importa. El número de cuota es el
  // MISMO que se acaba de imprimir en el comprobante (valor pre-aprobación),
  // para que el mensaje y el PDF no se contradigan.
  //
  // Solo PIE e INSTALLMENT: son los dos únicos scope que esta función procesa
  // (las ramas de arriba). Un comprobante con otro scope —los "MORA" que
  // llegaron importados desde Lomas, por ejemplo— sale de acá sin haber
  // movido nada, y avisarle al cliente que su pago fue aprobado sería
  // confirmarle algo que no ocurrió.
  if (receipt.scope === "PIE" || receipt.scope === "INSTALLMENT") {
    await notifyPaymentApproved({
      eventKey: `receipt:${receipt.id}`,
      reservationId: receipt.reservation_id,
      kind: receipt.scope === "PIE" ? "PIE" : "CUOTA",
      source: "RECEIPT",
      amount: montoReal,
      paidAt: paymentDate,
      firstInstallmentNumber: approvedInstNum,
      installmentsCount: installmentsInReceipt,
      sentBy: aprobadoPor.email ?? undefined,
    });
  }

  memoryCache.deleteByPrefix("postventa_");
  memoryCache.deleteByPrefix("user_data_");
  memoryCache.deleteByPrefix("receipts_");

  return { success: true };
}
