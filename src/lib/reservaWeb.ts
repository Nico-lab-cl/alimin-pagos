import crypto from "crypto";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { memoryCache } from "@/lib/cache";
import { rutConPuntos } from "@/lib/clienteContrato";
import { esClienteDePrueba } from "@/lib/clientesPrueba";
import { esAmbienteDePruebas, firmaTuDocuConfigurado } from "@/lib/firmatudocu";
import { PLANES_RESERVA, VENDEDORAS_RESERVA, planParaReserva, type PlanReserva } from "@/lib/promesas/reserva";
import { enviarAFirma, registrarEnBitacora } from "@/lib/promesas/servicio";

/**
 * Reserva pagada en linea (aliminspa.cl/reservar/<proyecto>) -> ficha en el
 * portal -> contrato de reserva a firma, sin que nadie toque nada.
 *
 * La llama el sitio cuando la pasarela confirma el pago (hoy Webpay; viene
 * la del Banco de Chile) por POST /api/webhooks/reserva-web. Crea el cliente
 * con el plan del lote o de la promocion (lib/promesas/reserva.ts) y devuelve
 * la ficha; el contrato sale despues de responder. Cuando el cliente lo firma,
 * la promesa sale sola (lib/promesas/servicio.ts).
 *
 * Es segura de repetir: la misma reserva (mismo lote y mismo RUT o correo)
 * devuelve la ficha ya creada. Un lote que ya tiene otro dueño es conflicto:
 * no se toca nada y postventa lo resuelve.
 *
 * Es la misma ficha que crea "Asignar dueño" (assignLotOwner), con dos
 * diferencias: el plan sale del catalogo (precio del lote incluido, con sus
 * tramos anuales), y el pie queda PENDIENTE: solo se pago la reserva.
 */

export interface ReservaWebEntrada {
  /** Folio de la reserva en el sitio (RES-XXXX): queda en la bitacora. */
  folio: string;
  proyecto: string;
  lote: string;
  etapa?: string | null;
  /** "minipie" para la promocion de Lomas del Mar; vacio = plan normal del lote. */
  promocion?: string | null;
  forma_pago?: "credito" | "contado" | null;
  monto: number;
  pasarela?: string | null;
  pagada_en?: string | null;
  nombre: string;
  apellido?: string | null;
  rut: string;
  email: string;
  celular: string;
  estado_civil: string;
  profesion: string;
  nacionalidad?: string | null;
  calle: string;
  numero: string;
  comuna: string;
  region: string;
}

export type ResultadoReservaWeb =
  | { ok: true; reservationId: string; repetida: boolean; plan: string | null; contrato: "se envía" | "no se envía"; motivo?: string }
  | { ok: false; status: number; error: string };

const texto = (v: unknown, max = 120) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** "Juan Pérez Soto" -> nombres "Juan", apellidos "Pérez Soto" (si no vino el apellido aparte). */
function separarNombre(nombre: string, apellido: string): { name: string; lastName: string } {
  if (apellido) return { name: nombre, lastName: apellido };
  const partes = nombre.split(" ");
  if (partes.length >= 4) return { name: partes.slice(0, 2).join(" "), lastName: partes.slice(2).join(" ") };
  return { name: partes[0], lastName: partes.slice(1).join(" ") };
}

/** "Etapa 1", "E1", "1" -> "1". */
function numeroDeEtapa(v: unknown): string | null {
  const m = String(v ?? "").match(/(\d+)/);
  return m ? String(Number(m[1])) : null;
}

export function validarEntrada(b: any): { ok: true; e: ReservaWebEntrada } | { ok: false; error: string } {
  const e: ReservaWebEntrada = {
    folio: texto(b?.folio, 60),
    proyecto: texto(b?.proyecto, 60),
    lote: texto(b?.lote, 20).replace(/^(lote|sitio|p|l)\s*-?\s*/i, ""),
    etapa: numeroDeEtapa(b?.etapa),
    promocion: texto(b?.promocion, 40).toLowerCase() || null,
    forma_pago: b?.forma_pago === "contado" ? "contado" : "credito",
    monto: Math.round(Number(b?.monto) || 0),
    pasarela: texto(b?.pasarela, 40) || null,
    pagada_en: texto(b?.pagada_en, 40) || null,
    nombre: texto(b?.nombre),
    apellido: texto(b?.apellido) || null,
    rut: texto(b?.rut, 20),
    email: texto(b?.email).toLowerCase(),
    celular: texto(b?.celular, 30),
    estado_civil: texto(b?.estado_civil, 40),
    profesion: texto(b?.profesion, 80),
    nacionalidad: texto(b?.nacionalidad, 40) || "Chilena",
    calle: texto(b?.calle),
    numero: texto(b?.numero, 20),
    comuna: texto(b?.comuna, 80),
    region: texto(b?.region, 80),
  };
  const faltan: string[] = [];
  if (!e.folio) faltan.push("folio");
  if (!VENDEDORAS_RESERVA[e.proyecto]) faltan.push("proyecto (lomas-del-mar o arena-y-sol)");
  if (!e.lote) faltan.push("lote");
  if (e.monto <= 0) faltan.push("monto");
  if (!e.nombre) faltan.push("nombre");
  if (!rutConPuntos(e.rut)) faltan.push("rut válido");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.email)) faltan.push("email válido");
  if (!e.celular) faltan.push("celular");
  if (!e.estado_civil) faltan.push("estado_civil");
  if (!e.profesion) faltan.push("profesion");
  if (!e.calle || !e.numero) faltan.push("calle y numero");
  if (!e.comuna || !e.region) faltan.push("comuna y region");
  if (e.promocion && !PLANES_RESERVA.some((p) => p.projectSlug === e.proyecto && p.promocion === e.promocion)) {
    faltan.push(`promocion "${e.promocion}" (no existe en ${e.proyecto})`);
  }
  if (faltan.length) return { ok: false, error: `Faltan o no sirven: ${faltan.join(", ")}.` };
  return { ok: true, e };
}

export async function crearFichaReservaWeb(e: ReservaWebEntrada): Promise<ResultadoReservaWeb> {
  const project = await prisma.project.findUnique({ where: { slug: e.proyecto } });
  if (!project) return { ok: false, status: 400, error: "Proyecto no encontrado en el portal" };

  const candidatos = await prisma.lot.findMany({ where: { project_id: project.id, number: e.lote } });
  const lotes = e.etapa ? candidatos.filter((l) => numeroDeEtapa(l.stage) === e.etapa) : candidatos;
  if (!lotes.length) return { ok: false, status: 404, error: `El lote ${e.lote}${e.etapa ? ` etapa ${e.etapa}` : ""} no existe en el portal` };
  if (lotes.length > 1) return { ok: false, status: 400, error: `El lote ${e.lote} existe en varias etapas: falta la etapa` };
  const lot = lotes[0];

  const rut = rutConPuntos(e.rut)!;
  const { name, lastName } = separarNombre(e.nombre, e.apellido || "");

  // Repetida o conflicto: el lote ya tiene una ficha activa.
  const existente = await prisma.reservation.findFirst({
    where: { lot_id: lot.id, project_id: project.id, status: "active" },
  });
  if (existente) {
    const mismoCliente =
      (existente.rut && rutConPuntos(existente.rut) === rut) ||
      (existente.email || "").toLowerCase() === e.email;
    if (mismoCliente) {
      return { ok: true, reservationId: existente.id, repetida: true, plan: null, contrato: "no se envía", motivo: "ya creada" };
    }
    await prisma.auditLog.create({
      data: {
        action: "OTHER",
        entity: "ReservaWeb",
        entity_id: e.folio,
        details: `Reserva web ${e.folio} de ${name} ${lastName} (${rut}) por el lote ${lot.number}, que ya es de ${existente.name} ${existente.last_name || ""}. No se creó la ficha.`,
        user_email: "reserva-web",
      },
    });
    return { ok: false, status: 409, error: `El lote ${lot.number} ya tiene otro dueño en el portal` };
  }

  const contado = e.forma_pago === "contado";
  const plan: PlanReserva | null = contado ? null : planParaReserva(e.proyecto, lot.area_m2 ?? null, e.promocion);
  if (!contado && !plan) return { ok: false, status: 400, error: "No hay plan de crédito para este lote" };

  // Cliente: si ya existe la cuenta (otro lote, misma persona) se usa esa.
  // Si es nueva, queda con una clave al azar: el acceso se lo da postventa.
  let user = await prisma.user.findUnique({ where: { email: e.email } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: e.email,
        name: `${name} ${lastName}`.trim(),
        password: await hash(crypto.randomBytes(24).toString("hex"), 10),
        role: "USER",
      },
    });
  }

  const pagada = e.pagada_en ? new Date(e.pagada_en) : new Date();
  const nota = {
    id: Math.random().toString(36).substring(7),
    text:
      `Reserva pagada en línea (${e.pasarela || "pasarela"}, folio ${e.folio}) por $${e.monto.toLocaleString("es-CL")}` +
      (plan ? ` · plan ${plan.nombre} ${plan.superficieM2} m²` : " · pago al contado") +
      ". Ficha creada sola desde aliminspa.cl.",
    type: "Registro",
    date: new Date().toISOString(),
    author: "Reserva web",
  };

  const reservation = await prisma.reservation.create({
    data: {
      project_id: project.id,
      lot_id: lot.id,
      user_id: user.id,
      name,
      last_name: lastName || null,
      email: e.email,
      phone: e.celular,
      rut,
      status: "active",
      pie: plan ? plan.pie : 0,
      pie_status: "PENDING",
      reservation_price: e.monto,
      installments_paid: 0,
      // La fecha de la primera cuota la fija la promesa; hasta entonces no
      // hay deuda que corra (sin debt_start_date no hay mora).
      installment_start_date: null,
      debt_start_date: null,
      installment_ranges: plan ? (plan.tramos as any) : undefined,
      last_installment_value: plan ? plan.ultimaCuota : null,
      daily_penalty: project.daily_penalty_amount ?? 10000,
      due_day: project.due_day_of_month ?? 5,
      grace_days: project.grace_period_days ?? 5,
      observation: `Reserva web ${e.folio}${e.promocion ? ` · promoción ${e.promocion}` : ""}`,
      address_street: e.calle,
      address_number: e.numero,
      address_commune: e.comuna,
      address_region: e.region,
      marital_status: e.estado_civil,
      profession: e.profesion,
      nationality: e.nacionalidad || "Chilena",
      notes: JSON.stringify([nota]),
    },
  });

  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL app.postventa_authorized = 'true'`);
    await tx.lot.update({
      where: { id: lot.id },
      data: {
        status: "sold",
        ...(plan
          ? {
              price_total_clp: plan.precioTotal,
              cuotas: plan.cuotas,
              valor_cuota: plan.tramos[0]?.amount ?? plan.ultimaCuota,
              last_installment_amount: plan.ultimaCuota,
            }
          : {}),
      },
    });
  });

  // La reserva es parte del pie: entra a la caja como pago de pie.
  await prisma.financialLedger.create({
    data: {
      reservation_id: reservation.id,
      amount_clp: e.monto,
      category: "PIE",
      description: `Reserva pagada en línea (folio ${e.folio})`,
      paid_at: pagada,
    },
  });

  await prisma.auditLog.create({
    data: {
      action: "CREATE",
      entity: "Reservation",
      entity_id: reservation.id,
      details: `Reserva web ${e.folio}: lote ${lot.number} para ${name} ${lastName} (${e.email})${plan ? `, plan ${plan.id}` : ", contado"}`,
      user_email: "reserva-web",
    },
  });

  memoryCache.deleteByPrefix("postventa_");
  memoryCache.deleteByPrefix("user_data_");

  // ¿Sale el contrato de reserva?
  let motivo: string | undefined;
  if (contado) motivo = "pago al contado: el contrato de reserva es de crédito directo";
  else if (!firmaTuDocuConfigurado()) motivo = "FirmaTuDocu no está configurado";
  else if (esAmbienteDePruebas() && !esClienteDePrueba(`${name} ${lastName}`, lot.number)) {
    // En pruebas los correos de firma llegan de verdad: solo a clientes de prueba.
    motivo = "ambiente de pruebas y no es un cliente de prueba";
  }
  if (motivo) {
    await registrarEnBitacora(reservation.id, `El contrato de reserva no salió solo: ${motivo}. Envíalo desde Documentos.`, "Reserva web");
  }
  return {
    ok: true,
    reservationId: reservation.id,
    repetida: false,
    plan: plan?.id ?? null,
    contrato: motivo ? "no se envía" : "se envía",
    motivo,
  };
}

/** Manda el contrato de reserva de una ficha recien creada; el resultado queda en la bitacora. */
export async function enviarContratoReservaWeb(reservationId: string) {
  const r = await enviarAFirma(reservationId, "reserva", "automático (reserva web)");
  if ("error" in r) {
    await registrarEnBitacora(
      reservationId,
      `El contrato de reserva no se pudo enviar solo: ${r.error} Envíalo desde Documentos.`,
      "Reserva web",
    );
  }
}
