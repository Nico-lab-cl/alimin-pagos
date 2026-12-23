"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import {
  buscarPorReferencia,
  cancelarDocumento,
  descargarArchivo,
  esAmbienteDePruebas,
  firmaTuDocuConfigurado,
  obtenerDocumento,
  reenviarAviso,
  simularFirma,
  simularNotaria,
} from "@/lib/firmatudocu";
import { tramiteValido } from "@/lib/tramiteNotarial";
import {
  enviarAFirma,
  generarDocumento,
  mensajeDeError,
  reservaFirmada,
  sincronizarFirma as sincronizarPromesa,
  type TipoFirma,
} from "@/lib/promesas/servicio";

/**
 * Contrato de reserva y promesa de compraventa con firma electronica
 * (FirmaTuDocu), desde la pestaña Documentos de la ficha. Solo ADMIN, y solo
 * de sus proyectos. La logica esta en lib/promesas/servicio.ts; aca solo se
 * revisa quien llama. El tipo ("reserva" | "promesa") lo elige la tarjeta.
 */

type Usuario = { id: string; email: string; name?: string; role: string; allowedProjects?: string[] | null };

async function admin(): Promise<Usuario | null> {
  const session = await auth();
  const user = session?.user as any;
  if (!session?.user || user?.role !== "ADMIN") return null;
  return user as Usuario;
}

async function fichaPermitida(user: Usuario, reservationId: string) {
  const ficha = await prisma.reservation.findUnique({
    where: { id: reservationId },
    select: { id: true, project: { select: { slug: true } } },
  });
  if (!ficha) return { error: "Ficha no encontrada" as const };
  if (user.allowedProjects && !user.allowedProjects.includes(ficha.project.slug)) {
    return { error: "No tienes acceso a este proyecto" as const };
  }
  return { ficha };
}

async function promesaPermitida(user: Usuario, promesaId: string) {
  const promesa = await prisma.promesaFirma.findUnique({ where: { id: promesaId } });
  if (!promesa) return { error: "Envío no encontrado" as const };
  if (user.allowedProjects && !user.allowedProjects.includes(promesa.project_slug)) {
    return { error: "No tienes acceso a este proyecto" as const };
  }
  return { promesa };
}

function vistaPromesa(p: any) {
  return {
    id: p.id as string,
    estado: p.estado as string,
    tipo: ((p.tipo as string | undefined) ?? "promesa") as TipoFirma,
    entorno: p.entorno as string,
    tramite: p.tramite_notarial as string,
    titulo: p.titulo as string,
    codigo: (p.ftd_codigo as string | null) ?? null,
    urlVerificacion: (p.url_verificacion as string | null) ?? null,
    documentoId: (p.documento_id as string | null) ?? null,
    error: (p.error as string | null) ?? null,
    enviadoPor: (p.enviado_por as string | null) ?? null,
    creadoEn: p.created_at ? new Date(p.created_at).toISOString() : null,
    enviadoEn: p.enviado_en ? new Date(p.enviado_en).toISOString() : null,
    firmadoEn: p.firmado_en ? new Date(p.firmado_en).toISOString() : null,
    notariadoEn: p.notariado_en ? new Date(p.notariado_en).toISOString() : null,
    firmantes: ((p.firmantes as any[]) || []).map((f) => ({
      id: String(f.id),
      orden: Number(f.orden),
      nombre: String(f.nombre),
      rol: String(f.rol),
      email: String(f.email),
      estado: String(f.estado),
      enTurno: Boolean(f.enTurno),
      firmadoEn: f.firmadoEn ? String(f.firmadoEn) : null,
    })),
  };
}

function tipoValido(tipo: unknown): TipoFirma {
  return tipo === "reserva" ? "reserva" : "promesa";
}

/** Estado para la tarjeta de la ficha: configuracion y envios anteriores. */
export async function obtenerPromesasDeLaFicha(reservationId: string, tipoPedido: TipoFirma = "promesa") {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await fichaPermitida(user, reservationId);
  if ("error" in acc) return { error: acc.error };
  const tipo = tipoValido(tipoPedido);

  const configurado = firmaTuDocuConfigurado();
  try {
    const envios = await prisma.promesaFirma.findMany({
      where: { reservation_id: reservationId, tipo },
      orderBy: { created_at: "desc" },
    });
    return {
      configurado,
      entorno: configurado ? (esAmbienteDePruebas() ? "pruebas" : "produccion") : null,
      // La promesa espera a que la reserva este firmada por todos.
      reservaFirmada: tipo === "promesa" && configurado ? await reservaFirmada(reservationId) : null,
      envios: envios.map(vistaPromesa),
    };
  } catch (e) {
    return { configurado, entorno: null, reservaFirmada: null, envios: [], error: mensajeDeError(e) };
  }
}

/** Arma el PDF sin enviarlo, para revisarlo antes. */
export async function previsualizarPromesa(reservationId: string, tipoPedido: TipoFirma = "promesa") {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await fichaPermitida(user, reservationId);
  if ("error" in acc) return { error: acc.error };

  try {
    const g = await generarDocumento(reservationId, tipoValido(tipoPedido));
    if ("error" in g) return { error: g.error };
    return {
      pdfBase64: g.pdf.toString("base64"),
      titulo: g.titulo,
      plantilla: g.plantilla,
      faltantes: g.faltantes,
      avisos: g.avisos,
      firmantes: g.firmantes.map((f) => ({ nombre: f.nombre, rol: f.rol || "", email: f.email })),
      enPruebas: esAmbienteDePruebas(),
    };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * Genera el documento y lo manda a firma (ver enviarAFirma). La promesa solo
 * sale si el contrato de reserva ya esta firmado por todos.
 */
export async function enviarPromesaAFirma(reservationId: string, tipoPedido: TipoFirma, tramitePedido: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const tramite = tramiteValido(tramitePedido);
  if (!tramite) return { error: "Elige el trámite notarial. Si acabas de actualizar el portal, recarga la página." };
  const acc = await fichaPermitida(user, reservationId);
  if ("error" in acc) return { error: acc.error };
  const r = await enviarAFirma(reservationId, tipoValido(tipoPedido), user.email, tramite);
  revalidatePath("/admin/clients");
  return r;
}

/** Trae el estado desde FirmaTuDocu (por si un aviso no llego). */
export async function actualizarPromesa(promesaId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  if (!acc.promesa.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    const doc = await obtenerDocumento(acc.promesa.ftd_document_id);
    const p = await sincronizarPromesa(acc.promesa, doc);
    return { success: true, promesa: vistaPromesa(p) };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

export async function cancelarPromesa(promesaId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  const p = acc.promesa;
  try {
    let ftdId = p.ftd_document_id;
    if (!ftdId) {
      // Envio cortado a medias: puede que FirmaTuDocu si lo haya creado y
      // este pidiendo firmas. Se busca antes de darlo por cancelado.
      const existente = await buscarPorReferencia(p.id);
      if (!existente) {
        await prisma.promesaFirma.update({ where: { id: p.id }, data: { estado: "CANCELADO", cancelado_en: new Date() } });
        return { success: true };
      }
      ftdId = existente.id;
    }
    const doc = await cancelarDocumento(ftdId);
    // Una sola nota, con quien cancelo. Si el aviso de FirmaTuDocu gano la
    // carrera, ya hay una nota "Promesa cancelada" y no se agrega otra.
    await sincronizarPromesa(p, doc, { canceladaPor: { email: user.email, nombre: user.name || user.email } });
    return { success: true };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

export async function reenviarAvisoPromesa(promesaId: string, firmanteId: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  if (!acc.promesa.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    await reenviarAviso(acc.promesa.ftd_document_id, firmanteId);
    return { success: true };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/** Solo en pruebas: simula la firma del siguiente firmante o la vuelta del notario. */
export async function simularPasoPromesa(promesaId: string, paso: "firmar" | "notariar") {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  const p = acc.promesa;
  if (p.entorno !== "pruebas" || !esAmbienteDePruebas()) return { error: "Solo disponible en el ambiente de pruebas." };
  if (!p.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    // "Firmar" firma de una vez por todas las partes que faltan (el sandbox
    // firma de a una, en orden). Tope de 10: es el maximo de firmantes.
    let doc = paso === "firmar" ? await simularFirma(p.ftd_document_id) : await simularNotaria(p.ftd_document_id);
    for (let i = 0; paso === "firmar" && doc.estado === "EN_FIRMA" && i < 10; i++) {
      doc = await simularFirma(p.ftd_document_id);
    }
    const actual = await sincronizarPromesa(p, doc);
    return { success: true, promesa: vistaPromesa(actual) };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * PDF de FirmaTuDocu para ver en la ficha: el firmado (desde EN_NOTARIA) o el
 * notariado. En pruebas es la unica forma de verlo: no se guarda en la ficha.
 */
export async function descargarPdfPromesa(promesaId: string, tipo: "notariado" | "firmado" | "original") {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  const acc = await promesaPermitida(user, promesaId);
  if ("error" in acc) return { error: acc.error };
  if (!acc.promesa.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
  try {
    const pdf = await descargarArchivo(acc.promesa.ftd_document_id, tipo);
    return { pdfBase64: pdf.toString("base64") };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}
