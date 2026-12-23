"use server";

import { auth } from "@/auth";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import {
  buscarPorReferencia,
  cancelarDocumento,
  descargarArchivo,
  simularFirma,
  simularNotaria,
} from "@/lib/firmatudocu";
import { mensajeDeError } from "@/lib/promesas/servicio";
import { abrirAcceso, cerrarAcceso, claveConfigurada, claveCorrecta, tieneAcceso } from "@/lib/anexos/acceso";
import {
  MAXIMO_BYTES,
  anexosConfigurados,
  anotar,
  credDeFila,
  enviarAnexoAFirma,
  entornoAnexos,
  faltaConfigurar,
  refrescarAnexo,
  repetirEnProduccion,
  revisarCuando,
  revisarFirmantes,
  sincronizarAnexo,
  type Ambiente,
  type Cuando,
  type FirmanteEntrada,
} from "@/lib/anexos/servicio";
import { formatoFechaHoraChile } from "@/lib/horaChile";
import { nombreTramite, tramiteValido } from "@/lib/tramiteNotarial";

/**
 * Modulo "Firma de anexos" (/admin/anexos). Dos candados: hay que ser ADMIN
 * del portal Y escribir la clave del modulo (FIRMA_ANEXOS_PASSWORD). Cada
 * envio sale por la cuenta de produccion de FirmaTuDocu y se cobra, asi que
 * todo queda en Auditoria: quien entro, quien envio, quien firmo y quien
 * cancelo.
 */

type Usuario = { id: string; email: string; name?: string; role: string };

async function admin(): Promise<Usuario | null> {
  const session = await auth();
  const user = session?.user as any;
  if (!session?.user || user?.role !== "ADMIN") return null;
  return user as Usuario;
}

/** ADMIN con el modulo abierto. Todo lo que toca anexos pasa por aca. */
async function conAcceso(): Promise<{ user: Usuario } | { error: string }> {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  if (!(await tieneAcceso(user.email))) return { error: "Escribe la clave del módulo para continuar." };
  return { user };
}

function vista(a: any) {
  return {
    id: a.id as string,
    titulo: a.titulo as string,
    estado: a.estado as string,
    entorno: a.entorno as string,
    tramite: a.tramite_notarial as string,
    codigo: (a.ftd_codigo as string | null) ?? null,
    urlVerificacion: (a.url_verificacion as string | null) ?? null,
    archivoNombre: a.archivo_nombre as string,
    archivoBytes: a.archivo_bytes as number,
    archivoSha256: a.archivo_sha256 as string,
    tieneNotariado: false,
    // Un ensayo con su PDF y sus firmantes guardados se puede repetir tal cual.
    sePuedeRepetir: a.entorno === "pruebas" && Boolean(((a.firmantes_pedidos as any[]) || []).length),
    nota: (a.nota as string | null) ?? null,
    error: (a.error as string | null) ?? null,
    enviadoPor: (a.enviado_por as string | null) ?? null,
    creadoEn: a.created_at ? new Date(a.created_at).toISOString() : null,
    programadoPara: a.programado_para ? new Date(a.programado_para).toISOString() : null,
    enviadoEn: a.enviado_en ? new Date(a.enviado_en).toISOString() : null,
    firmadoEn: a.firmado_en ? new Date(a.firmado_en).toISOString() : null,
    notariadoEn: a.notariado_en ? new Date(a.notariado_en).toISOString() : null,
    canceladoEn: a.cancelado_en ? new Date(a.cancelado_en).toISOString() : null,
    firmantes: ((a.firmantes as any[]) || []).map((f) => ({
      id: String(f.id ?? ""),
      nombre: String(f.nombre ?? ""),
      rut: String(f.rut ?? ""),
      email: String(f.email ?? ""),
      rol: String(f.rol ?? ""),
      estado: String(f.estado ?? "PENDIENTE"),
      firmadoEn: f.firmadoEn ? String(f.firmadoEn) : null,
    })),
  };
}

/** Estado de la pantalla: si el modulo esta configurado y si hay acceso. */
export async function estadoAnexos() {
  const user = await admin();
  if (!user) return { error: "No autorizado" as const };
  return {
    // Produccion: la firma de verdad. Ensayo: la cuenta sandbox, la misma que
    // usan el contrato de reserva y la promesa.
    configurado: anexosConfigurados("produccion"),
    faltan: faltaConfigurar("produccion"),
    entorno: anexosConfigurados("produccion") ? entornoAnexos("produccion") : null,
    ensayoDisponible: anexosConfigurados("pruebas") && entornoAnexos("pruebas") === "pruebas",
    claveLista: claveConfigurada(),
    acceso: await tieneAcceso(user.email),
    correoAdmin: user.email,
    maximoBytes: MAXIMO_BYTES,
  };
}

/** Abre el modulo. Deja en Auditoria tanto el acierto como el intento fallido. */
export async function entrarAModuloAnexos(clave: string) {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  if (!claveConfigurada()) {
    return { error: "Falta configurar FIRMA_ANEXOS_PASSWORD en el servidor." };
  }
  const bien = claveCorrecta(String(clave || ""));
  await prisma.auditLog
    .create({
      data: {
        action: bien ? "LOGIN" : "OTHER",
        entity: "AnexoFirma",
        entity_id: null,
        details: bien ? "Entró al módulo de firma de anexos" : "Clave incorrecta en el módulo de firma de anexos",
        user_id: user.id,
        user_email: user.email,
      },
    })
    .catch(() => {});
  if (!bien) return { error: "Clave incorrecta." };
  await abrirAcceso(user.email);
  return { success: true };
}

export async function salirDeModuloAnexos() {
  const user = await admin();
  if (!user) return { error: "No autorizado" };
  await cerrarAcceso();
  return { success: true };
}

/** Historial completo del modulo, lo mas nuevo arriba. */
export async function listarAnexos() {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error, anexos: [] as ReturnType<typeof vista>[] };
  try {
    const filas = await prisma.anexoFirma.findMany({
      orderBy: { created_at: "desc" },
      take: 200,
      select: {
        id: true,
        titulo: true,
        estado: true,
        entorno: true,
        ftd_codigo: true,
        tramite_notarial: true,
        url_verificacion: true,
        archivo_nombre: true,
        archivo_bytes: true,
        archivo_sha256: true,
        firmantes: true,
        firmantes_pedidos: true,
        nota: true,
        error: true,
        enviado_por: true,
        created_at: true,
        programado_para: true,
        enviado_en: true,
        firmado_en: true,
        notariado_en: true,
        cancelado_en: true,
      },
    });
    // El PDF notariado no se trae entero para listar: solo si existe.
    const conPdf = await prisma.anexoFirma.findMany({
      where: { notariado: { not: null } },
      select: { id: true },
    });
    const tienen = new Set(conPdf.map((x) => x.id));
    return { anexos: filas.map((f) => ({ ...vista(f), tieneNotariado: tienen.has(f.id) })) };
  } catch (e) {
    return { error: mensajeDeError(e), anexos: [] as ReturnType<typeof vista>[] };
  }
}

/** Revisa los firmantes sin enviar nada, para avisar antes de gastar un envío. */
export async function revisarFirmantesAnexo(firmantes: FirmanteEntrada[]) {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  const r = revisarFirmantes(firmantes || []);
  if ("error" in r) return { error: r.error };
  return { ok: true, avisos: r.avisos, firmantes: r.firmantes.map((f) => ({ nombre: f.nombre, rut: f.rut, email: f.email })) };
}

/** Sube el anexo y lo manda a firma. */
export async function enviarAnexo(datos: {
  titulo: string;
  archivoNombre: string;
  pdfBase64: string;
  nota?: string;
  firmantes: FirmanteEntrada[];
  /** Que hace el notario; define el precio. */
  tramite: string;
  ambiente?: Ambiente;
  correoEnsayo?: string;
  /** Solo en ensayo: mandar a los correos de verdad en vez de al de quien ensaya. */
  correosReales?: boolean;
  /** Fecha y hora de Chile para que salga solo. Sin esto, sale ahora. */
  cuando?: Cuando;
}) {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  const user = acc.user;

  const tramite = tramiteValido(datos?.tramite);
  if (!tramite) return { error: "Elige el trámite notarial. Si acabas de actualizar el portal, recarga la página." };

  const revisados = revisarFirmantes(datos?.firmantes || []);
  if ("error" in revisados) return { error: revisados.error };

  let programadoPara: Date | undefined;
  if (datos.cuando) {
    const c = revisarCuando(datos.cuando);
    if ("error" in c) return { error: c.error };
    programadoPara = c.fecha;
  }

  let pdf: Buffer;
  try {
    pdf = Buffer.from(String(datos.pdfBase64 || "").replace(/^data:[^,]+,/, ""), "base64");
  } catch {
    return { error: "No se pudo leer el archivo." };
  }

  const ambiente: Ambiente = datos.ambiente === "pruebas" ? "pruebas" : "produccion";
  const r = await enviarAnexoAFirma({
    titulo: datos.titulo,
    pdf,
    archivoNombre: datos.archivoNombre,
    firmantes: revisados.firmantes,
    nota: datos.nota,
    enviadoPor: user.email,
    tramite,
    ambiente,
    // El ensayo manda todos los correos a quien ensaya; por defecto, el suyo.
    // Sin correo de ensayo no hay reemplazo: cada firmante recibe el suyo.
    correoEnsayo: datos.correosReales ? undefined : (datos.correoEnsayo || "").trim() || user.email,
    programadoPara,
  });
  if ("error" in r) return { error: r.error };

  const fila = await prisma.anexoFirma.findUnique({ where: { id: r.id } });
  if (fila) {
    await anotar(
      fila,
      "CREATE",
      `Anexo ${ambiente === "pruebas" ? (datos.correosReales ? "ensayado con correos reales" : "ensayado") : "enviado a firma"}${programadoPara ? ` (programado para el ${formatoFechaHoraChile(programadoPara)}, hora de Chile)` : ""} por ${user.email} con ${nombreTramite(tramite).toLowerCase()} — archivo "${fila.archivo_nombre}" (${Math.round(fila.archivo_bytes / 1024)} KB, sha256 ${fila.archivo_sha256.slice(0, 12)}…), firmantes: ${revisados.firmantes
        .map((f) => `${f.nombre} <${f.email}>`)
        .join("; ")}`,
      user,
    );
  }
  revalidatePath("/admin/anexos");
  return { success: true, id: r.id, codigo: r.codigo, avisos: revisados.avisos };
}

/** Trae el estado desde FirmaTuDocu (por si un aviso no llegó). */
export async function actualizarAnexo(id: string) {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  try {
    const fila = await prisma.anexoFirma.findUnique({ where: { id } });
    if (!fila) return { error: "Envío no encontrado" };
    const actual = await refrescarAnexo(fila);
    const tiene = await prisma.anexoFirma.findFirst({ where: { id, notariado: { not: null } }, select: { id: true } });
    return { success: true, anexo: { ...vista(actual), tieneNotariado: Boolean(tiene) } };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

export async function cancelarAnexo(id: string) {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  const user = acc.user;
  try {
    const fila = await prisma.anexoFirma.findUnique({ where: { id } });
    if (!fila) return { error: "Envío no encontrado" };
    if (fila.estado === "PROGRAMADO") {
      // Todavia no sale: se cancela solo aca, si el programador no lo tomo recien.
      const r = await prisma.anexoFirma.updateMany({
        where: { id: fila.id, estado: "PROGRAMADO" },
        data: { estado: "CANCELADO", cancelado_en: new Date() },
      });
      if (!r.count) return { error: "Este envío acaba de salir. Aprieta \"Actualizar\" y cancélalo desde ahí." };
      await anotar(fila, "DELETE", `Envío programado cancelado por ${user.email} antes de salir`, user);
      revalidatePath("/admin/anexos");
      return { success: true };
    }
    let ftdId = fila.ftd_document_id;
    if (!ftdId) {
      // Envio cortado a medias: puede que FirmaTuDocu si lo haya creado.
      const existente = await buscarPorReferencia(fila.id, credDeFila(fila.entorno)).catch(() => null);
      if (!existente) {
        await prisma.anexoFirma.update({
          where: { id: fila.id },
          data: { estado: "CANCELADO", cancelado_en: new Date() },
        });
        await anotar(fila, "DELETE", `Envío cancelado por ${user.email} (nunca llegó a FirmaTuDocu)`, user);
        return { success: true };
      }
      ftdId = existente.id;
    }
    const doc = await cancelarDocumento(ftdId, credDeFila(fila.entorno));
    await anotar(fila, "DELETE", `Anexo cancelado por ${user.email}`, user);
    await sincronizarAnexo(fila, doc);
    revalidatePath("/admin/anexos");
    return { success: true };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * PDF para ver o guardar: "original" es el que se subió (sale de la base, sin
 * pedírselo a FirmaTuDocu); "notariado" y "firmado" vienen de FirmaTuDocu, y
 * el notariado queda guardado apenas vuelve del notario.
 */
export async function descargarAnexoPdf(id: string, cual: "original" | "firmado" | "notariado") {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  try {
    const fila = await prisma.anexoFirma.findUnique({ where: { id } });
    if (!fila) return { error: "Envío no encontrado" };

    if (cual === "original" && fila.original) {
      return { pdfBase64: Buffer.from(fila.original).toString("base64"), nombre: fila.archivo_nombre };
    }
    if (cual === "notariado" && fila.notariado) {
      return { pdfBase64: Buffer.from(fila.notariado).toString("base64"), nombre: `${fila.titulo} (notariado).pdf` };
    }
    if (!fila.ftd_document_id) return { error: "Este envío no alcanzó a llegar a FirmaTuDocu." };
    const pdf = await descargarArchivo(fila.ftd_document_id, cual, credDeFila(fila.entorno));
    await anotar(fila, "OTHER", `Descargó el PDF ${cual} ${acc.user.email}`, acc.user);
    return { pdfBase64: pdf.toString("base64"), nombre: `${fila.titulo} (${cual}).pdf` };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * Solo en el ensayo: firma por los que faltan o da el documento por vuelto del
 * notario, para ver el flujo completo sin esperar a nadie. En produccion no
 * existe: ahi firman las personas.
 */
export async function simularPasoAnexo(id: string, paso: "firmar" | "notariar") {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  try {
    const fila = await prisma.anexoFirma.findUnique({ where: { id } });
    if (!fila) return { error: "Envío no encontrado" };
    if (fila.entorno !== "pruebas") return { error: "Solo se puede simular en el ensayo." };
    if (!fila.ftd_document_id) return { error: "Este ensayo no alcanzó a llegar a FirmaTuDocu." };

    // "Firmar" firma de una vez por todas las partes que faltan (el sandbox
    // firma de a una). Tope de 10, que es el maximo de firmantes.
    let doc = paso === "firmar" ? await simularFirma(fila.ftd_document_id) : await simularNotaria(fila.ftd_document_id);
    for (let i = 0; paso === "firmar" && doc.estado === "EN_FIRMA" && i < 10; i++) {
      doc = await simularFirma(fila.ftd_document_id);
    }
    const actual = await sincronizarAnexo(fila, doc);
    const tiene = await prisma.anexoFirma.findFirst({ where: { id, notariado: { not: null } }, select: { id: true } });
    return { success: true, anexo: { ...vista(actual), tieneNotariado: Boolean(tiene) } };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}

/**
 * Manda a produccion el mismo anexo que ya se ensayo: mismo PDF y los
 * firmantes con sus correos de verdad. Este si se firma y se cobra.
 */
export async function repetirAnexoEnProduccion(id: string, tramitePedido: string, cuando?: Cuando) {
  const acc = await conAcceso();
  if ("error" in acc) return { error: acc.error };
  const user = acc.user;
  const tramite = tramiteValido(tramitePedido);
  if (!tramite) return { error: "Elige el trámite notarial. Si acabas de actualizar el portal, recarga la página." };
  try {
    const fila = await prisma.anexoFirma.findUnique({ where: { id } });
    if (!fila) return { error: "Envío no encontrado" };
    let programadoPara: Date | undefined;
    if (cuando) {
      const c = revisarCuando(cuando);
      if ("error" in c) return { error: c.error };
      programadoPara = c.fecha;
    }
    const r = await repetirEnProduccion(fila, user.email, tramite, programadoPara);
    if ("error" in r) return { error: r.error };

    const nueva = await prisma.anexoFirma.findUnique({ where: { id: r.id } });
    if (nueva) {
      await anotar(
        nueva,
        "CREATE",
        `Anexo ${programadoPara ? `programado en producción para el ${formatoFechaHoraChile(programadoPara)} (hora de Chile)` : "enviado a producción"} por ${user.email} con ${nombreTramite(tramite).toLowerCase()}, repitiendo el ensayo ${fila.ftd_codigo || fila.id}`,
        user,
      );
    }
    revalidatePath("/admin/anexos");
    return { success: true, id: r.id, codigo: r.codigo };
  } catch (e) {
    return { error: mensajeDeError(e) };
  }
}
