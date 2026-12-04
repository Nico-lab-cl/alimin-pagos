import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import type { PromesaFirma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { memoryCache } from "@/lib/cache";
import { PromesaPDF } from "@/components/pdf/PromesaPDF";
import { datosPromesaDeLaFicha, type DatosPromesa } from "./datos";
import { plantillaDelProyecto, type Plantilla } from "./plantillas";
import { descargarArchivo, esAmbienteDePruebas, type FtdDocumento } from "@/lib/firmatudocu";

/**
 * Estados que bloquean un envio nuevo en la misma ficha y ambiente: la
 * promesa sigue en curso o ya quedo firmada. Solo CANCELADO y ERROR dejan
 * volver a enviar. La base lo asegura con uq_promesa_firmas_una_por_ficha.
 */
export const ESTADOS_ACTIVOS = ["PREPARANDO", "EN_FIRMA", "EN_NOTARIA", "COMPLETADO"];

export interface PromesaGenerada {
  pdf: Buffer;
  datos: DatosPromesa;
  plantilla: Plantilla;
  esPrestada: boolean;
  faltantes: string[];
  avisos: string[];
  titulo: string;
}

/** Arma el PDF de la promesa de una ficha. null si la ficha no existe. */
export async function generarPromesa(reservationId: string): Promise<PromesaGenerada | { error: string }> {
  const r = await datosPromesaDeLaFicha(reservationId);
  if (!r) return { error: "Ficha no encontrada" };
  const enPruebas = esAmbienteDePruebas();
  const elegida = plantillaDelProyecto(r.datos.projectSlug, enPruebas);
  if (!elegida) {
    return { error: `El proyecto ${r.datos.projectName} todavía no tiene plantilla de promesa.` };
  }
  const { plantilla, esPrestada } = elegida;

  const avisos = [...r.avisos];
  if (esPrestada) {
    avisos.unshift(
      `${r.datos.projectName} aún no tiene plantilla propia: en pruebas se usa la de Arena y Sol.`,
    );
  }
  const avisoPdf = enPruebas
    ? "DOCUMENTO DE PRUEBA — SIN VALOR LEGAL"
    : null;

  const bloques = plantilla.armar(r.datos, plantilla.vendedora);
  const pdf = await renderToBuffer(React.createElement(PromesaPDF, { bloques, aviso: avisoPdf }) as any);

  const titulo = `Promesa de compraventa — ${r.datos.projectName} — Sitio ${r.datos.lote}`;
  return { pdf, datos: r.datos, plantilla, esPrestada, faltantes: r.faltantes, avisos, titulo };
}

function fecha(s: string | null | undefined): Date | null {
  return s ? new Date(s) : null;
}

/**
 * Lleva a la fila local lo que dice FirmaTuDocu del documento (estado, fechas,
 * firmantes). Si ya volvio del notario y es de produccion, descarga el PDF
 * notariado y lo deja en los documentos de la ficha (categoria Contratos).
 * En pruebas NO se guarda en la ficha: el cliente lo veria en su portal.
 *
 * La usan el webhook y el boton "Actualizar" de la ficha; es segura de
 * repetir: el PDF se guarda una sola vez.
 */
/** Orden de avance: un aviso atrasado no puede devolver la promesa a un estado anterior. */
const AVANCE: Record<string, number> = {
  ERROR: 0,
  PREPARANDO: 0,
  PROCESANDO: 0,
  EN_FIRMA: 1,
  EN_NOTARIA: 2,
  COMPLETADO: 3,
  CANCELADO: 3,
};

export async function sincronizarPromesa(
  recibida: PromesaFirma,
  doc: FtdDocumento,
  opciones: { canceladaPor?: { email: string; nombre: string } } = {},
): Promise<PromesaFirma> {
  // Se compara contra la fila tal como esta AHORA en la base, no contra la
  // copia que trajo quien llama: el webhook y los botones pueden llegar casi a
  // la vez, y asi cada firma y cada cambio de estado se anota una sola vez.
  const promesa = (await prisma.promesaFirma.findUnique({ where: { id: recibida.id } })) ?? recibida;
  if ((AVANCE[doc.estado] ?? 0) < (AVANCE[promesa.estado] ?? 0)) {
    // Aviso desordenado (llego despues de uno mas nuevo): no se retrocede.
    return promesa;
  }
  const firmaronAntes = ((promesa.firmantes as any[]) || []).filter((f) => f?.estado === "FIRMADO").length;
  const firmaronAhora = doc.firmantes.filter((f) => f.estado === "FIRMADO").length;
  if (doc.estado === promesa.estado && firmaronAhora < firmaronAntes) return promesa;
  const firmantes = doc.firmantes.map((f) => ({ ...f, urlFirma: null }));
  let actual = await prisma.promesaFirma.update({
    where: { id: promesa.id },
    data: {
      ftd_document_id: doc.id,
      ftd_codigo: doc.codigo,
      estado: doc.estado === "PROCESANDO" ? "PREPARANDO" : doc.estado,
      firmantes: firmantes as any,
      url_verificacion: doc.urlVerificacion,
      enviado_en: fecha(doc.enviadoEn) ?? promesa.enviado_en,
      firmado_en: fecha(doc.firmadoEn),
      notariado_en: fecha(doc.notariadoEn),
      cancelado_en: doc.estado === "CANCELADO" ? promesa.cancelado_en ?? new Date() : promesa.cancelado_en,
      error: null,
    },
  });

  // Cada firma nueva, en el orden en que firmaron. Va antes que el cambio de
  // estado para que en la bitacora (lo mas nuevo arriba) el estado quede encima.
  const yaFirmados = new Set(
    ((promesa.firmantes as any[]) || []).filter((f) => f?.estado === "FIRMADO").map((f) => f.id),
  );
  const nuevasFirmas = doc.firmantes
    .filter((f) => f.estado === "FIRMADO" && !yaFirmados.has(f.id))
    .sort((a, b) => String(a.firmadoEn || "").localeCompare(String(b.firmadoEn || "")));
  const prueba = actual.entorno === "pruebas" ? " [prueba]" : "";
  for (const f of nuevasFirmas) {
    const rol = f.rol ? ` (${f.rol.toLowerCase()})` : "";
    await registrarEnBitacora(actual.reservation_id, `Firmó la promesa ${f.nombre}${rol}${prueba}`);
  }

  const yaCambio = promesa.estado !== actual.estado;
  if (yaCambio) {
    const quien = actual.estado === "CANCELADO" ? opciones.canceladaPor : undefined;
    if (quien) {
      const codigo = actual.ftd_codigo ? ` (${actual.ftd_codigo})` : "";
      await registrarEnBitacora(
        actual.reservation_id,
        `Promesa cancelada por ${quien.email}${codigo}${prueba}`,
        quien.nombre,
      );
    } else {
      await registrarEnBitacora(actual.reservation_id, textoDeEstado(actual));
    }
  }

  if (actual.estado === "COMPLETADO" && actual.entorno === "produccion" && !actual.documento_id) {
    actual = await guardarNotariadoEnLaFicha(actual);
  }
  return actual;
}

async function guardarNotariadoEnLaFicha(promesa: PromesaFirma): Promise<PromesaFirma> {
  if (!promesa.ftd_document_id) return promesa;
  const pdf = await descargarArchivo(promesa.ftd_document_id, "notariado");
  const reserva = await prisma.reservation.findUnique({
    where: { id: promesa.reservation_id },
    select: { lot: { select: { number: true } } },
  });
  const nombre = `Promesa firmada y notariada - Lote ${reserva?.lot.number ?? ""} (${promesa.ftd_codigo ?? ""}).pdf`;

  const creado = await prisma.reservationDocument.create({
    data: {
      reservation_id: promesa.reservation_id,
      name: nombre,
      file_type: "application/pdf",
      base64_content: `data:application/pdf;base64,${pdf.toString("base64")}`,
    },
  });
  // Si el webhook y el boton "Actualizar" llegan a la vez, gana uno solo.
  const tomado = await prisma.promesaFirma.updateMany({
    where: { id: promesa.id, documento_id: null },
    data: { documento_id: creado.id },
  });
  if (tomado.count === 0) {
    await prisma.reservationDocument.delete({ where: { id: creado.id } });
  } else {
    memoryCache.deleteByPrefix("user_data_");
    await registrarEnBitacora(promesa.reservation_id, `Promesa notariada guardada en Documentos: ${nombre}`);
  }
  return prisma.promesaFirma.findUniqueOrThrow({ where: { id: promesa.id } });
}

function textoDeEstado(p: PromesaFirma): string {
  const codigo = p.ftd_codigo ? ` (${p.ftd_codigo})` : "";
  const prueba = p.entorno === "pruebas" ? " [prueba]" : "";
  switch (p.estado) {
    case "EN_FIRMA":
      return `Promesa enviada a firma electrónica${codigo}${prueba}`;
    case "EN_NOTARIA":
      return `Promesa firmada por todas las partes; pasó a la notaría${codigo}${prueba}`;
    case "COMPLETADO":
      return `Promesa certificada por el notario${codigo}${prueba}`;
    case "CANCELADO":
      return `Promesa cancelada${codigo}${prueba}`;
    default:
      return `Promesa: ${p.estado}${codigo}${prueba}`;
  }
}

/**
 * Nota en la bitacora de la ficha. Se escribe directo (no via logSystemNote)
 * porque el webhook no tiene sesion; el autor queda "FirmaTuDocu".
 */
export async function registrarEnBitacora(reservationId: string, text: string, autor = "FirmaTuDocu") {
  try {
    const r = await prisma.reservation.findUnique({ where: { id: reservationId }, select: { notes: true } });
    let notas: any[] = [];
    try {
      notas = r?.notes ? JSON.parse(r.notes) : [];
      if (!Array.isArray(notas)) notas = [];
    } catch {
      notas = [];
    }
    notas.unshift({
      id: Math.random().toString(36).substring(7),
      text,
      type: "Registro",
      date: new Date().toISOString(),
      author: autor,
    });
    await prisma.reservation.update({ where: { id: reservationId }, data: { notes: JSON.stringify(notas) } });
  } catch (e) {
    console.error("[promesas] no se pudo escribir en la bitácora:", e);
  }
}
