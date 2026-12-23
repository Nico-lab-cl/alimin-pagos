/**
 * Pago de cuotas con tarjeta (credito o debito) por Banchile Pagos.
 *
 * Flujo:
 *  1. iniciarPagoTarjeta: el SERVIDOR calcula el monto con las mismas reglas
 *     de la pantalla de pago (planDePago.ts), guarda el intento en
 *     pagos_pasarela y crea la sesion en Banchile. El cliente se va a pagar.
 *  2. Al volver (returnUrl), con el aviso del banco (webhook) o con la
 *     conciliacion periodica, sincronizarPago consulta la sesion en Banchile.
 *     Nunca se confia en lo que dice el navegador ni el aviso: siempre se
 *     pregunta al banco.
 *  3. Si el banco aprobo, se crea el comprobante y se aplica con la logica de
 *     la bandeja (aplicarAprobacionComprobante): cuota primero, despues mora,
 *     caja, recibo oficial y avisos. Sin intervencion de postventa.
 *
 * Quien aplica primero gana: el paso a APLICANDO es un update condicionado,
 * asi el retorno, el aviso y la conciliacion no pueden aplicar dos veces.
 *
 * Un solo intento abierto por ficha: antes de crear otro, el anterior se
 * cancela EN EL BANCO (cerrarIntentoAnterior). Si no se logra confirmar que
 * quedo cerrado, no se abre un segundo cobro. Como respaldo, un intento
 * reemplazado que el banco igual apruebe se aplica como cualquier otro.
 *
 * Si el banco aprobo pero el portal no puede aplicarlo solo (las cuotas
 * cambiaron mientras el cliente pagaba, un error de base), el comprobante
 * queda PENDIENTE en la bandeja marcado como pago con tarjeta, para que
 * postventa lo apruebe a mano. La plata nunca queda sin registrar.
 *
 * Sin sesion: quien llame estas funciones tiene que haber verificado antes
 * que el usuario puede operar sobre esa ficha.
 */
import crypto from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { memoryCache } from "@/lib/cache";
import { filtroReservasDelUsuario } from "@/lib/coTitulares";
import { cargarTerrenosDelUsuario } from "@/lib/terrenosCliente";
import { reglasDePago, totalParaItems } from "@/lib/planDePago";
import { montoMaximoTarjeta, tarjetaHabilitadaPara } from "@/lib/pasarela/habilitacion";
import { aplicarAprobacionComprobante } from "@/lib/aprobacionComprobante";
import { registrarNotaDeSistema } from "@/lib/notasSistema";
import { sinAccesoALaFicha } from "@/lib/accesoProyecto";
import { esClienteDePrueba } from "@/lib/clientesPrueba";
import { datosDeTransaccion } from "@/lib/pasarela/historialTarjeta";
import { adjuntarComprobanteTarjeta } from "@/lib/pasarela/comprobanteTarjeta";
import {
  ErrorBanchile,
  ambienteBanchile,
  cancelarSesion,
  consultarSesion,
  crearSesion,
  transaccionAprobada,
  transaccionEnProceso,
  ultimosDigitos,
  type AmbientePasarela,
  type SesionBanchile,
} from "@/lib/pasarela/banchile";

/** Centinela de receipt_url: el pago no tiene archivo, lo respalda el banco. */
export const RECEIPT_URL_TARJETA = "PASARELA_BANCHILE";

/** Cuanto vive la sesion de pago en Banchile (minimo 5 minutos). */
const MINUTOS_SESION = 30;

/** Estados en que el cliente todavia podria estar pagando. */
const ABIERTOS = ["CREADA", "PENDIENTE"];

/**
 * Un intento reemplazado queda RECHAZADO con este motivo. El comienzo del texto
 * es lo que lo distingue de un rechazo del banco (tambien en el historial del
 * cliente), porque un reemplazado se sigue revisando y un rechazado no.
 */
const PREFIJO_REEMPLAZO = "Reemplazado por";
const MOTIVO_REEMPLAZO = `${PREFIJO_REEMPLAZO} un intento nuevo del cliente`;

function esReemplazado(p: { estado: string; motivo: string | null }) {
  return p.estado === "RECHAZADO" && !!p.motivo?.startsWith(PREFIJO_REEMPLAZO);
}

/** Intentos que el banco todavia podria informar como pagados. */
const POR_RESOLVER = {
  receipt_id: null,
  OR: [{ estado: { in: ABIERTOS } }, { estado: "RECHAZADO", motivo: { startsWith: PREFIJO_REEMPLAZO } }],
};

const AUTOR_PASARELA = { name: "Pago con tarjeta (Banchile Pagos)", email: "pasarela-banchile" };

export type EstadoPagoTarjeta = {
  id: string;
  reservationId: string;
  referencia: string;
  /** Fecha y hora de la transaccion en el banco, o del intento si no hubo. */
  fecha: string | null;
  estado: string;
  monto: number;
  cuotas: number;
  primeraCuota: number | null;
  motivo: string | null;
  autorizacion: string | null;
  mensajeBanco: string | null;
  ultimosDigitos: string | null;
  medioPago: string | null;
  ambiente: string;
};

function aEstado(p: any): EstadoPagoTarjeta {
  return {
    id: p.id,
    reservationId: p.reservation_id,
    referencia: p.referencia,
    estado: p.estado,
    monto: p.monto_clp,
    cuotas: p.cuotas,
    primeraCuota: p.primera_cuota ?? null,
    motivo: p.motivo ?? null,
    ...datosDeTransaccion(p),
    ultimosDigitos: p.ultimos_digitos ?? null,
    medioPago: p.medio_pago ?? null,
    ambiente: p.ambiente,
  };
}

function nuevaReferencia() {
  // "AL-" + tiempo + azar: unica, legible y bajo los 32 caracteres de Banchile.
  return `AL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

/** Fecha YYYY-MM-DD en Chile de un instante. */
function fechaChile(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const pesos = (n: number) => "$" + n.toLocaleString("es-CL");

/** Transaccion corta con un candado por ficha: ordena los intentos de un mismo terreno. */
function conCandadoDeFicha<T>(reservationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"pago-tarjeta:" + reservationId}))`;
    return fn(tx);
  });
}

const YA_PAGADO = "Ya recibimos un pago con tarjeta para este terreno. Revisa tus movimientos antes de pagar de nuevo.";
const YA_INICIANDO = "Ya estás iniciando un pago con tarjeta para este terreno. Espera un minuto y vuelve a intentarlo.";
const EN_PROCESO =
  "El banco todavía está procesando tu pago anterior con tarjeta. Espera unos minutos antes de intentar de nuevo, para no cobrarte dos veces.";

function sinCerrar(expiraEn: Date | null) {
  const cuando =
    expiraEn && expiraEn.getTime() > Date.now()
      ? `después de las ${new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(expiraEn.getTime() + 60_000))}`
      : "en unos minutos";
  return `No pudimos cerrar tu intento de pago anterior con el banco, y abrir otro podría cobrarte dos veces. Termina el pago en la pestaña anterior o vuelve a intentarlo ${cuando}.`;
}

/**
 * Deja sin efecto un intento abierto para poder crear otro. Devuelve null si
 * quedo cerrado, o el mensaje para el cliente si no se puede seguir: ya se
 * pago, se esta pagando, o el banco no confirma que la sesion quedo cerrada.
 */
async function cerrarIntentoAnterior(pagoId: string): Promise<string | null> {
  const marcarReemplazado = async (sesion?: SesionBanchile) => {
    // Condicionado: si entre medio se empezo a aplicar, no se pisa. RECHAZADO
    // tambien calza porque el aviso del banco por esta misma cancelacion puede
    // llegar antes que esta linea.
    const r = await prisma.pagoPasarela.updateMany({
      where: { id: pagoId, receipt_id: null, estado: { in: [...ABIERTOS, "RECHAZADO"] } },
      data: {
        estado: "RECHAZADO",
        motivo: MOTIVO_REEMPLAZO,
        ...(sesion
          ? { estado_banco: sesion.status.status.slice(0, 30), respuesta: sesion as any, ultima_consulta_en: new Date() }
          : {}),
      },
    });
    return r.count > 0 ? null : YA_PAGADO;
  };
  /** Pregunta al banco. undefined = la sesion sigue abierta (o no se sabe). */
  const revisar = async () => {
    await sincronizarPago(pagoId, "nuevo intento").catch(() => null);
    const p = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
    if (!p || p.estado === "RECHAZADO") return { p, salida: null };
    if (!ABIERTOS.includes(p.estado) || p.estado_banco === "APPROVED") return { p, salida: YA_PAGADO };
    if (transaccionEnProceso(p.respuesta as SesionBanchile | null)) return { p, salida: EN_PROCESO };
    return { p, salida: undefined };
  };

  const { p: previo, salida } = await revisar();
  if (salida !== undefined || !previo) return salida ?? null;
  if (previo.request_id == null) {
    // La sesion se esta creando en otra pestaña. Si paso mas de un minuto, ese
    // proceso se corto antes de darle la direccion de pago al cliente.
    if (previo.created_at && Date.now() - previo.created_at.getTime() < 60_000) return YA_INICIANDO;
    return marcarReemplazado();
  }

  let noExiste = false;
  try {
    const r = await cancelarSesion(previo.ambiente as AmbientePasarela, previo.request_id);
    if (r.session?.status?.status === "REJECTED") return marcarReemplazado(r.session);
  } catch (e: any) {
    console.error(`[pasarela] no se pudo cancelar ${previo.referencia}:`, e?.message);
    noExiste = e instanceof ErrorBanchile && e.estado?.reason === "request_not_valid";
  }

  // El banco no la cancelo: puede que se haya pagado o vencido recien.
  const despues = await revisar();
  if (despues.salida !== undefined) return despues.salida;
  // El banco no conoce la sesion y su plazo ya paso: nadie la puede pagar.
  if (noExiste && previo.expira_en && previo.expira_en.getTime() < Date.now()) return marcarReemplazado();
  return sinCerrar(previo.expira_en);
}

export async function iniciarPagoTarjeta(args: {
  userId: string;
  isAdmin: boolean;
  /** Sesion del admin cuando paga desde la "Vista Cliente" (allowedProjects, email). */
  admin?: { email?: string | null; name?: string | null; allowedProjects?: unknown } | null;
  reservationId: string;
  /** Items de upcomingInstallments elegidos (incluye la fila de mora historica). */
  items: number;
  /** Lo que el cliente vio en pantalla: si el servidor calcula otra cosa, no se cobra. */
  montoEsperado: number;
  baseUrl: string;
  ipAddress: string;
  userAgent: string;
}): Promise<{ processUrl?: string; error?: string }> {
  const reserva = await prisma.reservation.findFirst({
    where: args.isAdmin
      ? { id: args.reservationId }
      : { id: args.reservationId, ...(await filtroReservasDelUsuario(args.userId)) },
    include: { lot: true, receipts: { where: { status: "PENDING" }, select: { id: true, receipt_url: true } } },
  });
  if (!reserva) return { error: "Reserva no encontrada" };
  if (!tarjetaHabilitadaPara(reserva.name, reserva.lot?.number)) {
    return { error: "El pago con tarjeta aún no está disponible para tu terreno" };
  }
  // Desde la "Vista Cliente" del admin: solo fichas de prueba y del proyecto de
  // la cuenta. El pago se calcula y se registra a nombre del cliente de la ficha.
  if (args.isAdmin) {
    if (await sinAccesoALaFicha(args.admin, reserva.id)) return { error: "No tienes acceso a este proyecto" };
    if (!esClienteDePrueba(`${reserva.name} ${reserva.last_name || ""}`, reserva.lot?.number)) {
      return { error: "Desde la vista previa solo se puede pagar en fichas de prueba" };
    }
  }
  const usuarioCliente = args.isAdmin ? reserva.user_id : args.userId;
  if (!usuarioCliente) return { error: "La ficha no tiene una cuenta de cliente asociada" };
  // Un comprobante esperando revision ya cubre las primeras cuotas: pagar con
  // tarjeta encima seria cobrar dos veces lo mismo.
  if (reserva.receipts.length > 0) {
    return { error: "Tienes un pago en revisión. Cuando postventa lo confirme podrás pagar con tarjeta." };
  }

  // Intentos anteriores que siguen abiertos: si alguno ya se pago, se aplica y
  // se para aca; si no, se cancelan en el banco para que no se puedan pagar
  // despues. Sin esa confirmacion no se abre otro cobro.
  const abiertos = await prisma.pagoPasarela.findMany({
    where: { reservation_id: reserva.id, estado: { in: ABIERTOS } },
    select: { id: true },
  });
  for (const previo of abiertos) {
    const error = await cerrarIntentoAnterior(previo.id);
    if (error) return { error };
  }

  // Monto calculado aca, con datos frescos (sin el cache de 5 minutos).
  memoryCache.delete(`user_data_${usuarioCliente}`);
  const datos: any = await cargarTerrenosDelUsuario(usuarioCliente);
  const terreno = (datos?.lots || []).find((l: any) => l.reservationId === reserva.id);
  if (!terreno) return { error: "No pudimos calcular tu deuda. Recarga la página." };
  const cuotasPorPagar = terreno.upcomingInstallments || [];
  if (cuotasPorPagar.length === 0) return { error: "No tienes cuotas pendientes" };

  const reglas = reglasDePago(cuotasPorPagar);
  if (!Number.isInteger(args.items) || args.items < reglas.minimoItems || args.items > reglas.maximoItems) {
    return { error: "La cantidad de cuotas elegida no es válida. Recarga la página." };
  }
  const { totalAmount } = totalParaItems(cuotasPorPagar, args.items);
  const reales = cuotasPorPagar.slice(0, args.items).filter((c: any) => c.number > 0);
  const cuotas = Math.max(1, reales.length);
  const primeraCuota = reales[0]?.number ?? (reserva.installments_paid || 0) + 1;
  if (!Number.isInteger(totalAmount) || totalAmount <= 0) return { error: "El monto a pagar no es válido" };
  const tope = montoMaximoTarjeta();
  if (tope && totalAmount > tope) {
    return { error: `Con tarjeta se puede pagar hasta ${pesos(tope)} por vez. Elige menos cuotas o paga por transferencia.` };
  }
  if (totalAmount !== args.montoEsperado) {
    return { error: `El monto cambió a ${pesos(totalAmount)} (la mora suma cada día). Recarga la página y vuelve a intentarlo.` };
  }

  const ambiente: AmbientePasarela = ambienteBanchile();
  const referencia = nuevaReferencia();
  const expiraEn = new Date(Date.now() + MINUTOS_SESION * 60 * 1000);
  // Dos pestañas a la vez pasan juntas la revision de arriba: con el candado,
  // solo una alcanza a crear el intento.
  const intento = await conCandadoDeFicha(reserva.id, async (tx) => {
    const enCurso = await tx.pagoPasarela.count({
      where: { reservation_id: reserva.id, estado: { in: [...ABIERTOS, "APLICANDO"] } },
    });
    if (enCurso > 0) return null;
    return tx.pagoPasarela.create({
      data: {
        ambiente,
        reservation_id: reserva.id,
        user_id: usuarioCliente,
        referencia,
        monto_clp: totalAmount,
        cuotas,
        primera_cuota: primeraCuota,
        estado: "CREADA",
        expira_en: expiraEn,
      },
    });
  });
  if (!intento) return { error: YA_INICIANDO };

  const retorno = `${args.baseUrl}/user/pay/${reserva.id}/tarjeta/${intento.id}${args.isAdmin ? "?desde=admin" : ""}`;
  const descripcion =
    cuotas > 1
      ? `Cuotas ${primeraCuota} a ${primeraCuota + cuotas - 1} - Lote ${reserva.lot?.number ?? ""}`
      : `Cuota ${primeraCuota} - Lote ${reserva.lot?.number ?? ""}`;
  // El aviso solo sirve si el banco puede llegar a la URL (https publico).
  const notificationUrl = args.baseUrl.startsWith("https://") ? `${args.baseUrl}/api/webhooks/banchile` : undefined;

  try {
    const sesion = await crearSesion(ambiente, {
      referencia,
      descripcion,
      montoClp: totalAmount,
      expiraEn,
      returnUrl: retorno,
      cancelUrl: retorno,
      notificationUrl,
      ipAddress: args.ipAddress,
      userAgent: args.userAgent,
      comprador: {
        rut: reserva.rut,
        nombre: reserva.name,
        apellido: reserva.last_name,
        email: reserva.email,
        celular: reserva.phone,
      },
    });
    await prisma.pagoPasarela.update({
      where: { id: intento.id },
      data: { estado: "PENDIENTE", request_id: sesion.requestId, process_url: sesion.processUrl },
    });
    if (args.isAdmin) {
      await registrarNotaDeSistema(
        reserva.id,
        `Pago con tarjeta iniciado desde la Vista Cliente del admin por ${args.admin?.email || "un administrador"}: ${pesos(totalAmount)}, ${descripcion}, referencia ${referencia}.`,
        "PaymentReceipt",
        { name: args.admin?.name ?? null, email: args.admin?.email ?? null }
      ).catch(() => null);
    }
    return { processUrl: sesion.processUrl };
  } catch (e: any) {
    console.error("[pasarela] no se pudo crear la sesion:", e?.message);
    await prisma.pagoPasarela.update({
      where: { id: intento.id },
      data: { estado: "RECHAZADO", motivo: `No se pudo crear la sesión: ${e?.message || "error"}`.slice(0, 500) },
    });
    return { error: "No pudimos conectar con el banco. Intenta de nuevo en unos minutos o paga por transferencia." };
  }
}

/** Estado del intento para el cliente que lo inicio (o un admin). */
export async function leerPagoDelUsuario(pagoId: string, userId: string, isAdmin: boolean) {
  const pago = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
  if (!pago) return null;
  if (!isAdmin) {
    const propia = await prisma.reservation.findFirst({
      where: { id: pago.reservation_id, ...(await filtroReservasDelUsuario(userId)) },
      select: { id: true },
    });
    if (!propia) return null;
  }
  return pago;
}

/**
 * Pregunta a Banchile por el intento y, si se aprobo, lo aplica. Idempotente:
 * se puede llamar desde el retorno, el aviso y la conciliacion a la vez.
 * Incluye los reemplazados: si el banco cobro uno, tiene que quedar registrado.
 */
export async function sincronizarPago(pagoId: string, origen: string): Promise<EstadoPagoTarjeta | null> {
  let pago = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
  if (!pago) return null;
  if ((!ABIERTOS.includes(pago.estado) && !esReemplazado(pago)) || pago.request_id == null) return aEstado(pago);

  const ambiente = pago.ambiente as AmbientePasarela;
  let sesion: SesionBanchile;
  try {
    sesion = await consultarSesion(ambiente, pago.request_id);
  } catch (e: any) {
    console.error(`[pasarela] consulta ${pago.referencia} (${origen}) fallo:`, e?.message);
    return aEstado(pago);
  }

  const estadoSesion = sesion.status?.status;
  pago = await prisma.pagoPasarela.update({
    where: { id: pago.id },
    data: {
      estado_banco: estadoSesion?.slice(0, 30) ?? null,
      respuesta: sesion as any,
      ultima_consulta_en: new Date(),
    },
  });

  // La sesion tiene que ser la nuestra: misma referencia.
  const refBanco = sesion.request?.payment?.reference;
  if (refBanco && refBanco !== pago.referencia) {
    console.error(`[pasarela] la sesion ${pago.request_id} trae otra referencia (${refBanco})`);
    return aEstado(pago);
  }

  const aprobada = transaccionAprobada(sesion);
  if (estadoSesion === "APPROVED" && aprobada) {
    return aplicarPagoAprobado(pago.id, sesion, origen);
  }
  if (estadoSesion === "REJECTED") {
    if (esReemplazado(pago)) return aEstado(pago); // conserva su motivo
    const ultima = (sesion.payment || []).at(-1);
    pago = await prisma.pagoPasarela.update({
      where: { id: pago.id },
      data: {
        estado: "RECHAZADO",
        motivo: (ultima?.status?.message || sesion.status?.message || "Pago rechazado o cancelado").slice(0, 500),
      },
    });
    return aEstado(pago);
  }
  if (estadoSesion === "APPROVED_PARTIAL" || estadoSesion === "PARTIAL_EXPIRED") {
    // No pedimos pagos parciales (allowPartial: false). Si aparece, que lo vea una persona.
    pago = await prisma.pagoPasarela.update({
      where: { id: pago.id },
      data: { estado: "ERROR_APLICANDO", motivo: `Banchile informa ${estadoSesion}: revisar en el panel del banco` },
    });
    return aEstado(pago);
  }
  // PENDING: el cliente no ha terminado, o el banco aun valida.
  return aEstado(pago);
}

async function aplicarPagoAprobado(pagoId: string, sesion: SesionBanchile, origen: string): Promise<EstadoPagoTarjeta | null> {
  const t = transaccionAprobada(sesion)!;
  const antes = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
  if (!antes) return null;
  // De a uno por ficha: si el intento reemplazado y el nuevo se pagaron los dos,
  // el segundo tiene que ver las cuotas que ya movio el primero.
  const tomado = await conCandadoDeFicha(antes.reservation_id, async (tx) => {
    const otro = await tx.pagoPasarela.count({
      where: { reservation_id: antes.reservation_id, estado: "APLICANDO", id: { not: pagoId } },
    });
    const r = await tx.pagoPasarela.updateMany({
      where: { id: pagoId, ...POR_RESOLVER },
      // Con otro en curso queda PENDIENTE y lo retoma la conciliacion.
      data: { estado: otro > 0 ? "PENDIENTE" : "APLICANDO", motivo: null },
    });
    return otro === 0 && r.count > 0;
  });

  const pago = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
  if (!pago) return null;
  if (!tomado) return aEstado(pago);
  const avisoReemplazado = esReemplazado(antes)
    ? " El cliente pagó en un intento anterior que ya había reemplazado por otro."
    : "";
  const monto = Number(t.amount?.to?.total ?? t.amount?.from?.total ?? pago.monto_clp);
  const pagadoEn = new Date(t.status?.date || sesion.status?.date || Date.now());
  const digitos = ultimosDigitos(t);
  const datosBanco = {
    estado_banco: "APPROVED",
    internal_reference: t.internalReference != null ? BigInt(t.internalReference) : null,
    autorizacion: t.authorization ? String(t.authorization).slice(0, 30) : null,
    medio_pago: (t.paymentMethodName || t.paymentMethod || t.franchise || "").slice(0, 60) || null,
    ultimos_digitos: digitos,
    pagado_en: pagadoEn,
  };

  const reserva = await prisma.reservation.findUnique({
    where: { id: pago.reservation_id },
    select: { id: true, lot_id: true, installments_paid: true },
  });
  if (!reserva) {
    const r = await prisma.pagoPasarela.update({
      where: { id: pagoId },
      data: { ...datosBanco, estado: "ERROR_APLICANDO", motivo: "La ficha ya no existe" },
    });
    return aEstado(r);
  }

  // El comprobante: sin archivo (lo respalda el banco) y con lo que el banco
  // cobro. Se crea PENDIENTE y se aprueba con la logica de la bandeja.
  const primera = (reserva.installments_paid || 0) + 1;
  const receipt = await prisma.$transaction(async (tx) => {
    const r = await tx.paymentReceipt.create({
      data: {
        amount_clp: monto,
        status: "PENDING",
        receipt_url: RECEIPT_URL_TARJETA,
        scope: "INSTALLMENT",
        installments_count: pago.cuotas,
        nominal_installment_number: primera,
        nominal_installment_range: pago.cuotas > 1 ? `${primera}-${primera + pago.cuotas - 1}` : null,
        reservation_id: reserva.id,
        lot_id: reserva.lot_id,
      },
    });
    await tx.pagoPasarela.update({ where: { id: pagoId }, data: { ...datosBanco, receipt_id: r.id } });
    return r;
  });

  // El comprobante del banco (PDF) como archivo del pago: queda en Documentos
  // y en "Tu comprobante". Si falla, el pago sigue igual y la conciliación lo
  // reintenta.
  await adjuntarComprobanteTarjeta(pagoId);

  const detalle = `${pesos(monto)} con ${datosBanco.medio_pago || "tarjeta"}${digitos ? ` terminada en ${digitos}` : ""}, autorización ${datosBanco.autorizacion || "-"}, referencia ${pago.referencia}`;

  // Si mientras el cliente pagaba se le aprobo otra cuota por otro lado, el
  // pago ya no cubre lo que se calculo: que lo ordene postventa.
  if (pago.primera_cuota != null && pago.primera_cuota !== primera) {
    const motivo = `Al cobrar, la primera cuota pendiente era la ${primera} y no la ${pago.primera_cuota}.${avisoReemplazado} Queda en la bandeja para revisarlo.`;
    await prisma.pagoPasarela.update({ where: { id: pagoId }, data: { estado: "ERROR_APLICANDO", motivo } });
    await registrarNotaDeSistema(reserva.id, `Pago con tarjeta recibido (${detalle}). ${motivo}`, "PaymentReceipt", AUTOR_PASARELA);
    memoryCache.deleteByPrefix("receipts_");
    const r = await prisma.pagoPasarela.findUnique({ where: { id: pagoId } });
    return r ? aEstado(r) : null;
  }

  try {
    const aplicado = await aplicarAprobacionComprobante(
      receipt.id,
      { paidAt: fechaChile(pagadoEn), amount: monto, installmentsCount: pago.cuotas },
      AUTOR_PASARELA
    );
    if (aplicado.error) throw new Error(aplicado.error);
    const r = await prisma.pagoPasarela.update({ where: { id: pagoId }, data: { estado: "APROBADO", motivo: null } });
    await registrarNotaDeSistema(
      reserva.id,
      `Pago con tarjeta aprobado por Banchile Pagos${pago.ambiente === "pruebas" ? " (AMBIENTE DE PRUEBAS, sin cobro real)" : ""}: ${detalle}. Aplicado automáticamente (${origen}).${avisoReemplazado}`,
      "PaymentReceipt",
      AUTOR_PASARELA
    );
    return aEstado(r);
  } catch (e: any) {
    console.error(`[pasarela] el banco aprobo ${pago.referencia} pero no se pudo aplicar:`, e?.message);
    const motivo = `El banco aprobó el pago pero el portal no pudo aplicarlo: ${e?.message || "error"}. Queda en la bandeja para aprobarlo a mano.`.slice(0, 500);
    const r = await prisma.pagoPasarela.update({ where: { id: pagoId }, data: { estado: "ERROR_APLICANDO", motivo } });
    await registrarNotaDeSistema(reserva.id, `Pago con tarjeta recibido (${detalle}). ${motivo}`, "PaymentReceipt", AUTOR_PASARELA);
    memoryCache.deleteByPrefix("receipts_");
    return aEstado(r);
  }
}

/**
 * El aviso de Banchile llega una sola vez y no se reintenta, y en el ambiente
 * de pruebas no llega nunca. Esto revisa los intentos abiertos para que un
 * pago aprobado no quede sin aplicar si el cliente cerro la pestaña.
 */
export async function conciliarPagosPendientes(ahora = new Date()) {
  const hace = (min: number) => new Date(ahora.getTime() - min * 60 * 1000);

  const abiertos = await prisma.pagoPasarela.findMany({
    where: {
      request_id: { not: null },
      created_at: { lt: hace(2), gt: hace(3 * 24 * 60) },
      AND: [
        { OR: [{ ultima_consulta_en: null }, { ultima_consulta_en: { lt: hace(4) } }] },
        {
          OR: [
            { estado: { in: ABIERTOS } },
            // Reemplazados: hasta que el banco los de por cerrados, y una vez
            // mas cuando ya vencio la sesion y nadie la puede pagar.
            {
              estado: "RECHAZADO",
              motivo: { startsWith: PREFIJO_REEMPLAZO },
              OR: [
                { estado_banco: null },
                { estado_banco: { not: "REJECTED" } },
                { expira_en: { lt: ahora }, ultima_consulta_en: { lt: prisma.pagoPasarela.fields.expira_en } },
              ],
            },
          ],
        },
      ],
    },
    take: 50,
  });
  for (const p of abiertos) await sincronizarPago(p.id, "conciliación").catch(() => null);

  // Un APLICANDO de mas de 10 minutos es un proceso que se corto a la mitad.
  const trabados = await prisma.pagoPasarela.findMany({
    where: { estado: "APLICANDO", updated_at: { lt: hace(10) } },
    take: 20,
  });
  for (const p of trabados) {
    if (!p.receipt_id) {
      // No alcanzo a crear el comprobante: se puede reintentar entero.
      await prisma.pagoPasarela.update({ where: { id: p.id }, data: { estado: "PENDIENTE" } });
      continue;
    }
    const r = await prisma.paymentReceipt.findUnique({ where: { id: p.receipt_id }, select: { status: true } });
    await prisma.pagoPasarela.update({
      where: { id: p.id },
      data:
        r?.status === "APPROVED"
          ? { estado: "APROBADO" }
          : { estado: "ERROR_APLICANDO", motivo: "La aplicación se cortó a la mitad. El comprobante quedó en la bandeja para aprobarlo a mano." },
    });
  }

  // Pagos con tarjeta que quedaron sin su comprobante PDF (anteriores a que se
  // generara, o porque fallo al armarlo): se le arma ahora.
  const conRecibo = await prisma.pagoPasarela.findMany({
    where: { receipt_id: { not: null }, estado: { in: ["APROBADO", "ERROR_APLICANDO"] } },
    select: { id: true, receipt_id: true },
    orderBy: { created_at: "desc" },
    take: 200,
  });
  const sinArchivo = conRecibo.length
    ? await prisma.paymentReceipt.findMany({
        where: { id: { in: conRecibo.map((p) => p.receipt_id!) }, receipt_url: RECEIPT_URL_TARJETA },
        select: { id: true },
        take: 20,
      })
    : [];
  const ids = new Set(sinArchivo.map((r) => r.id));
  let comprobantes = 0;
  for (const p of conRecibo) {
    if (ids.has(p.receipt_id!) && (await adjuntarComprobanteTarjeta(p.id))) comprobantes++;
  }

  return { revisados: abiertos.length, trabados: trabados.length, comprobantes };
}
