"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  FileSignature, Loader2, Eye, Send, RefreshCw, XCircle, CheckCircle2, Clock, AlertTriangle,
  ExternalLink, FlaskConical, Bell, ChevronDown, ChevronUp,
} from "lucide-react";
import PreviewModal from "@/components/shared/PreviewModal";
import SelectorTramite from "@/components/admin/SelectorTramite";
import { TRAMITE_POR_DEFECTO, nombreTramite, type TramiteNotarial } from "@/lib/tramiteNotarial";
import {
  obtenerPromesasDeLaFicha, previsualizarPromesa, enviarPromesaAFirma, actualizarPromesa,
  cancelarPromesa, reenviarAvisoPromesa, simularPasoPromesa, descargarPdfPromesa,
} from "@/actions/promesas";

/**
 * Contrato de reserva o promesa de compraventa con firma electronica
 * (FirmaTuDocu), en la pestaña Documentos de la ficha. Postventa lo revisa en
 * PDF y lo envia; firman los compradores y al final la inmobiliaria, pasa por
 * el notario y el PDF final queda en los documentos del cliente.
 *
 * Orden: primero la reserva. La promesa sale sola cuando la reserva queda
 * firmada por todos; el boton queda para enviarla a mano si no salio.
 */

type Tipo = "reserva" | "promesa";
const TEXTOS: Record<Tipo, {
  titulo: string; bajada: string; preparar: string; enviada: string; cancelar: string; cancelada: string;
  guardada: string; notariada: string; firmadaPorTodos: string;
}> = {
  reserva: {
    titulo: "Contrato de reserva con firma electrónica",
    bajada: "Lo primero que firma el cliente al pagar la reserva. Al firmarlo todos, sale la promesa.",
    preparar: "Preparar contrato de reserva",
    enviada: "Contrato de reserva enviado a firma",
    cancelar: "¿Cancelar este contrato de reserva? Los enlaces de firma dejan de servir. El envío se factura igual.",
    cancelada: "Contrato de reserva cancelado",
    guardada: "Guardado en los documentos del cliente",
    notariada: "Notariado",
    firmadaPorTodos: "Firmado por todos el",
  },
  promesa: {
    titulo: "Promesa con firma electrónica",
    bajada: "Sale sola cuando el cliente firma su contrato de reserva. Firman los compradores y al final la inmobiliaria; después notario.",
    preparar: "Preparar promesa",
    enviada: "Promesa enviada a firma",
    cancelar: "¿Cancelar esta promesa? Los enlaces de firma dejan de servir. El envío se factura igual.",
    cancelada: "Promesa cancelada",
    guardada: "Guardada en los documentos del cliente",
    notariada: "Notariada",
    firmadaPorTodos: "Firmada por todos el",
  },
};

type Envio = NonNullable<Awaited<ReturnType<typeof obtenerPromesasDeLaFicha>>["envios"]>[number];
type Previa = {
  pdfBase64: string;
  titulo: string;
  plantilla: string;
  faltantes: string[];
  avisos: string[];
  firmantes: { nombre: string; rol: string; email: string }[];
  enPruebas: boolean;
};

const ESTADOS: Record<string, { label: string; cls: string }> = {
  PREPARANDO: { label: "Enviando", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  EN_FIRMA: { label: "En firma", cls: "bg-blue-50 text-blue-700 border-blue-100" },
  EN_NOTARIA: { label: "En notaría", cls: "bg-violet-50 text-violet-700 border-violet-100" },
  COMPLETADO: { label: "Notariada", cls: "bg-emerald-50 text-emerald-700 border-emerald-100" },
  CANCELADO: { label: "Cancelada", cls: "bg-slate-100 text-slate-500 border-slate-200" },
  ERROR: { label: "No se envió", cls: "bg-red-50 text-red-700 border-red-100" },
};

/** Con una promesa en estos estados (en el mismo ambiente) no se puede enviar otra. */
const BLOQUEAN = ["PREPARANDO", "EN_FIRMA", "EN_NOTARIA", "COMPLETADO"];

function fechaCorta(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleString("es-CL", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function blobUrl(base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

export default function PromesaFirmaCard({
  reservationId,
  onCambio,
  tipo = "promesa",
}: {
  reservationId: string;
  onCambio?: () => void;
  tipo?: Tipo;
}) {
  const tx = TEXTOS[tipo];
  const [cargando, setCargando] = useState(true);
  const [info, setInfo] = useState<Awaited<ReturnType<typeof obtenerPromesasDeLaFicha>> | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [tramite, setTramite] = useState<TramiteNotarial>(TRAMITE_POR_DEFECTO);
  const [visor, setVisor] = useState<{ url: string; titulo: string } | null>(null);
  const [verAnteriores, setVerAnteriores] = useState(false);
  const enviandoRef = useRef(false);

  const cargar = useCallback(async () => {
    const r = await obtenerPromesasDeLaFicha(reservationId, tipo);
    setInfo(r);
    setCargando(false);
  }, [reservationId, tipo]);

  useEffect(() => {
    setCargando(true);
    setPrevia(null);
    setConfirmando(false);
    setTramite(TRAMITE_POR_DEFECTO);
    cargar();
  }, [cargar]);

  const abrirVisor = (base64: string, titulo: string) => {
    if (visor) URL.revokeObjectURL(visor.url);
    setVisor({ url: blobUrl(base64), titulo });
  };
  const cerrarVisor = () => {
    if (visor) URL.revokeObjectURL(visor.url);
    setVisor(null);
  };

  const preparar = async () => {
    setOcupado("previa");
    try {
      const r = await previsualizarPromesa(reservationId, tipo);
      if ("error" in r && r.error) { toast.error(r.error); return; }
      setPrevia(r as Previa);
      setConfirmando(false);
    } finally {
      setOcupado(null);
    }
  };

  const enviar = async () => {
    // Candado inmediato: el estado de React tarda un render en deshabilitar
    // el boton, y un doble clic alcanzaria a mandar dos veces.
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setOcupado("enviar");
    try {
      const r = await enviarPromesaAFirma(reservationId, tipo, tramite);
      if ("error" in r && r.error) { toast.error(r.error, { duration: 9000 }); await cargar(); return; }
      toast.success(`${tx.enviada}${"codigo" in r && r.codigo ? ` (${r.codigo})` : ""}`, {
        description: "enPruebas" in r && r.enPruebas
          ? "Ambiente de pruebas: el correo de firma le llega al cliente de la ficha; después, a la inmobiliaria."
          : "FirmaTuDocu le avisa a cada firmante por correo y WhatsApp.",
        duration: 8000,
      });
      setPrevia(null);
      setConfirmando(false);
      await cargar();
      onCambio?.();
    } finally {
      enviandoRef.current = false;
      setOcupado(null);
    }
  };

  const accion = async (clave: string, fn: () => Promise<any>, ok: string) => {
    setOcupado(clave);
    try {
      const r = await fn();
      if (r?.error) { toast.error(r.error, { duration: 8000 }); return; }
      toast.success(ok);
      await cargar();
      onCambio?.();
    } finally {
      setOcupado(null);
    }
  };

  const verPdf = async (e: Envio, tipo: "notariado" | "firmado" | "original") => {
    setOcupado(`pdf-${e.id}`);
    try {
      const r = await descargarPdfPromesa(e.id, tipo);
      if ("error" in r && r.error) { toast.error(r.error); return; }
      if ("pdfBase64" in r && r.pdfBase64) abrirVisor(r.pdfBase64, `${e.titulo} (${tipo}).pdf`);
    } finally {
      setOcupado(null);
    }
  };

  if (cargando) {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 flex justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
      </div>
    );
  }

  const envios = info && "envios" in info ? info.envios ?? [] : [];
  const configurado = info && "configurado" in info ? info.configurado : false;
  const entorno = info && "entorno" in info ? info.entorno : null;
  const errorCarga = info && "error" in info ? info.error : null;
  // Solo para la promesa: false = la reserva todavia no esta firmada por todos.
  const esperaReserva = tipo === "promesa" && info && "reservaFirmada" in info && info.reservaFirmada === false;
  const activa = envios.find((e) => e.entorno === entorno && BLOQUEAN.includes(e.estado));
  const [ultima, ...anteriores] = envios;

  return (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-5">
      <div className="flex items-center justify-between border-b border-slate-100 pb-4 gap-3">
        <div className="flex items-center gap-3">
          <FileSignature className="w-4.5 h-4.5 text-slate-400" />
          <div>
            <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider">{tx.titulo}</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">{tx.bajada}</p>
          </div>
        </div>
        {entorno === "pruebas" && (
          <span className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-100 text-[9px] font-bold uppercase tracking-widest shrink-0">
            <FlaskConical className="w-3 h-3" /> Pruebas
          </span>
        )}
      </div>

      {errorCarga && (
        <p className="text-xs font-semibold text-red-600 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5" /> {errorCarga}
        </p>
      )}

      {!configurado ? (
        <p className="text-xs font-semibold text-slate-400">
          FirmaTuDocu no está configurado en el servidor (faltan FTD_API_URL y FTD_API_KEY).
        </p>
      ) : (
        <>
          {entorno === "pruebas" && (
            <p className="text-[11px] font-semibold text-amber-700 bg-amber-50/60 border border-amber-100 rounded-lg px-3 py-2">
              Ambiente de pruebas: nada se firma de verdad ni se cobra. Los correos de firma
              sí llegan de verdad al correo de la ficha y a la inmobiliaria: úsalo solo con un cliente de prueba. El PDF
              no se guarda en sus documentos.
            </p>
          )}

          {esperaReserva && !activa && (
            <p className="text-[11px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              Primero el cliente firma su contrato de reserva (tarjeta de arriba). Cuando todos lo firmen, la promesa
              sale sola; puedes prepararla para revisarla, pero no enviarla todavía.
            </p>
          )}

          {!activa && !previa && (
            <button
              onClick={preparar}
              disabled={ocupado !== null}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-[11px] font-bold uppercase tracking-wider transition-colors cursor-pointer"
            >
              {ocupado === "previa" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
              {tx.preparar}
            </button>
          )}

          {previa && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-4 text-xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-slate-800">{previa.titulo}</p>
                  <p className="font-semibold text-slate-500">{previa.plantilla}</p>
                </div>
                <button
                  onClick={() => abrirVisor(previa.pdfBase64, `${previa.titulo}.pdf`)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-bold uppercase tracking-wider cursor-pointer shrink-0"
                >
                  <Eye className="w-3 h-3" /> Ver PDF
                </button>
              </div>

              {previa.faltantes.length > 0 && (
                <div className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-red-700">
                  <p className="font-bold mb-1">Falta completar en la ficha (no se puede enviar):</p>
                  <ul className="list-disc pl-4 space-y-0.5 font-semibold">
                    {previa.faltantes.map((f) => <li key={f}>{f}</li>)}
                  </ul>
                </div>
              )}
              {previa.avisos.length > 0 && (
                <div className="rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-amber-800">
                  <p className="font-bold mb-1">Revisa antes de enviar:</p>
                  <ul className="list-disc pl-4 space-y-0.5 font-semibold">
                    {previa.avisos.map((a) => <li key={a}>{a}</li>)}
                  </ul>
                </div>
              )}

              <div>
                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Firman, en este orden</p>
                <ol className="space-y-1">
                  {previa.firmantes.map((f, i) => (
                    <li key={i} className="font-semibold text-slate-700">
                      {i + 1}. {f.nombre} <span className="text-slate-400">· {f.rol} · {f.email}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div>
                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Trámite notarial</p>
                <SelectorTramite valor={tramite} onCambio={setTramite} disabled={ocupado !== null} />
                {tipo === "reserva" && (
                  <p className="text-[10px] font-semibold text-slate-500 mt-1.5">
                    Vale para este contrato. La promesa que sale sola después va siempre con {nombreTramite(TRAMITE_POR_DEFECTO).toLowerCase()}.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                {!confirmando ? (
                  <button
                    onClick={() => setConfirmando(true)}
                    disabled={previa.faltantes.length > 0 || ocupado !== null || !!esperaReserva}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                  >
                    <Send className="w-3 h-3" /> Enviar a firma
                  </button>
                ) : (
                  <>
                    <button
                      onClick={enviar}
                      disabled={ocupado !== null}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                    >
                      {ocupado === "enviar" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                      {previa.enPruebas ? "Sí, enviar (prueba)" : "Sí, enviar a firma"}
                    </button>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {previa.enPruebas
                        ? `Es una prueba, pero el correo le llega de verdad a ${previa.firmantes[0]?.email}.`
                        : "Cada envío se factura, aunque después se cancele."}
                    </span>
                  </>
                )}
                <button
                  onClick={() => { setPrevia(null); setConfirmando(false); }}
                  disabled={ocupado === "enviar"}
                  className="px-3 py-2 rounded-lg text-slate-500 hover:bg-white text-[10px] font-bold uppercase tracking-wider cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          )}

          {ultima && (
            <EnvioFila
              envio={ultima}
              tx={tx}
              ocupado={ocupado}
              onActualizar={() => accion(`act-${ultima.id}`, () => actualizarPromesa(ultima.id), "Estado actualizado")}
              onCancelar={() => {
                if (!window.confirm(tx.cancelar)) return;
                accion(`can-${ultima.id}`, () => cancelarPromesa(ultima.id), tx.cancelada);
              }}
              onReenviar={(firmanteId) => accion(`re-${firmanteId}`, () => reenviarAvisoPromesa(ultima.id, firmanteId), "Aviso reenviado")}
              onSimular={(paso) => accion(`sim-${ultima.id}`, () => simularPasoPromesa(ultima.id, paso), paso === "firmar" ? "Firmas simuladas: pasa a la notaría" : "Vuelta del notario simulada")}
              onVerPdf={(tipo) => verPdf(ultima, tipo)}
            />
          )}

          {anteriores.length > 0 && (
            <div>
              <button
                onClick={() => setVerAnteriores((v) => !v)}
                className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {verAnteriores ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                Envíos anteriores ({anteriores.length})
              </button>
              {verAnteriores && (
                <div className="mt-2 space-y-1.5">
                  {anteriores.map((e) => (
                    <div key={e.id} className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                      <span>{fechaCorta(e.creadoEn)} · {e.codigo || "sin código"}{e.entorno === "pruebas" ? " · prueba" : ""}</span>
                      <span className={`px-2 py-0.5 rounded-full border text-[9px] font-bold uppercase ${ESTADOS[e.estado]?.cls || ""}`}>
                        {ESTADOS[e.estado]?.label || e.estado}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <PreviewModal
        isOpen={!!visor}
        onClose={cerrarVisor}
        url={visor?.url || ""}
        title={visor?.titulo || ""}
        fileType="application/pdf"
      />
    </div>
  );
}

function EnvioFila({
  envio: e, tx, ocupado, onActualizar, onCancelar, onReenviar, onSimular, onVerPdf,
}: {
  envio: Envio;
  tx: (typeof TEXTOS)[Tipo];
  ocupado: string | null;
  onActualizar: () => void;
  onCancelar: () => void;
  onReenviar: (firmanteId: string) => void;
  onSimular: (paso: "firmar" | "notariar") => void;
  onVerPdf: (tipo: "notariado" | "firmado" | "original") => void;
}) {
  const est = ESTADOS[e.estado] || { label: e.estado, cls: "bg-slate-100 text-slate-600 border-slate-200" };
  const enPruebas = e.entorno === "pruebas";
  const btn = "flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-[10px] font-bold uppercase tracking-wider cursor-pointer";

  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4 space-y-3 text-xs">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-bold text-slate-800">{e.titulo}</p>
          <p className="font-semibold text-slate-500">
            {e.codigo || "Sin código"} · enviada {fechaCorta(e.enviadoEn || e.creadoEn)}
            {e.enviadoPor ? ` por ${e.enviadoPor}` : ""}
          </p>
          <p className="font-semibold text-slate-500">{nombreTramite(e.tramite)}</p>
          {e.notariadoEn && <p className="font-semibold text-emerald-700">{tx.notariada} el {fechaCorta(e.notariadoEn)}</p>}
          {!e.notariadoEn && e.firmadoEn && <p className="font-semibold text-violet-700">{tx.firmadaPorTodos} {fechaCorta(e.firmadoEn)}</p>}
        </div>
        <span className={`px-2.5 py-1 rounded-full border text-[9px] font-bold uppercase tracking-widest shrink-0 ${est.cls}`}>
          {est.label}{enPruebas ? " · prueba" : ""}
        </span>
      </div>

      {e.error && (
        <p className="font-semibold text-red-600 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {e.error}
        </p>
      )}

      {e.firmantes.length > 0 && (
        <ol className="space-y-1">
          {e.firmantes.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                {f.estado === "FIRMADO" ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Clock className={`w-3.5 h-3.5 ${f.enTurno ? "text-blue-600" : "text-slate-300"}`} />
                )}
                {f.orden}. {f.nombre} <span className="text-slate-400">· {f.rol}</span>
                {f.estado === "FIRMADO" && f.firmadoEn && (
                  <span className="text-slate-400">· firmó {fechaCorta(f.firmadoEn)}</span>
                )}
                {f.estado !== "FIRMADO" && f.enTurno && e.estado === "EN_FIRMA" && (
                  <span className="text-blue-600">· le toca firmar</span>
                )}
              </span>
              {f.estado !== "FIRMADO" && f.enTurno && e.estado === "EN_FIRMA" && (
                <button onClick={() => onReenviar(f.id)} disabled={ocupado !== null} title="Reenviar el aviso con su enlace" className="p-1 rounded text-slate-400 hover:text-brand-600 cursor-pointer">
                  {ocupado === `re-${f.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {e.codigo && (
          <button onClick={onActualizar} disabled={ocupado !== null} className={btn}>
            {ocupado === `act-${e.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
            Actualizar
          </button>
        )}
        {e.estado === "COMPLETADO" && (
          <button onClick={() => onVerPdf("notariado")} disabled={ocupado !== null} className={btn}>
            <Eye className="w-3 h-3" /> Ver notariada
          </button>
        )}
        {e.estado === "EN_NOTARIA" && (
          <button onClick={() => onVerPdf("firmado")} disabled={ocupado !== null} className={btn}>
            <Eye className="w-3 h-3" /> Ver firmada
          </button>
        )}
        {e.estado === "EN_FIRMA" && (
          <button onClick={() => onVerPdf("original")} disabled={ocupado !== null} className={btn}>
            <Eye className="w-3 h-3" /> Ver enviada
          </button>
        )}
        {e.urlVerificacion && !enPruebas && (
          <a href={e.urlVerificacion} target="_blank" rel="noreferrer" className={btn}>
            <ExternalLink className="w-3 h-3" /> Verificar
          </a>
        )}
        {enPruebas && e.estado === "EN_FIRMA" && (
          <button onClick={() => onSimular("firmar")} disabled={ocupado !== null} className={`${btn} border-amber-200 text-amber-800`}>
            <FlaskConical className="w-3 h-3" /> Simular que todos firmaron
          </button>
        )}
        {enPruebas && e.estado === "EN_NOTARIA" && (
          <button onClick={() => onSimular("notariar")} disabled={ocupado !== null} className={`${btn} border-amber-200 text-amber-800`}>
            <FlaskConical className="w-3 h-3" /> Simular notario
          </button>
        )}
        {(e.estado === "EN_FIRMA" || e.estado === "PREPARANDO") && (
          <button onClick={onCancelar} disabled={ocupado !== null} className={`${btn} text-red-600 hover:bg-red-50`}>
            {ocupado === `can-${e.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <XCircle className="w-3 h-3" />}
            Cancelar
          </button>
        )}
        {e.documentoId && (
          <span className="text-[10px] font-semibold text-emerald-700">{tx.guardada}</span>
        )}
      </div>
    </div>
  );
}
