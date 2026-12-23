"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  FileSignature,
  FileText,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import SelectorTramite from "@/components/admin/SelectorTramite";
import { TRAMITE_POR_DEFECTO, nombreTramite, precioTramite, tramiteValido, type TramiteNotarial } from "@/lib/tramiteNotarial";
import { ahoraEnChile, chileLocalToUtc, formatoFechaHoraChile } from "@/lib/horaChile";
import {
  actualizarAnexo,
  cancelarAnexo,
  descargarAnexoPdf,
  entrarAModuloAnexos,
  enviarAnexo,
  estadoAnexos,
  repetirAnexoEnProduccion,
  simularPasoAnexo,
  listarAnexos,
  salirDeModuloAnexos,
} from "@/actions/anexos";

/**
 * Firma de anexos de contrato. El anexo llega redactado del abogado: aca solo
 * se sube, se escriben los firmantes y sale a firma por FirmaTuDocu, con la
 * cuenta de PRODUCCION (firma real). Cada envio se cobra, asi que la
 * pantalla pide clave, avisa antes de enviar y deja todo en Auditoria.
 */

type Firmante = { nombre: string; rut: string; email: string; celular: string; rol: string };

type Anexo = {
  id: string;
  titulo: string;
  estado: string;
  entorno: string;
  tramite: string;
  sePuedeRepetir?: boolean;
  codigo: string | null;
  urlVerificacion: string | null;
  archivoNombre: string;
  archivoBytes: number;
  archivoSha256: string;
  tieneNotariado: boolean;
  nota: string | null;
  error: string | null;
  enviadoPor: string | null;
  creadoEn: string | null;
  programadoPara: string | null;
  enviadoEn: string | null;
  firmadoEn: string | null;
  notariadoEn: string | null;
  canceladoEn: string | null;
  firmantes: { id: string; nombre: string; rut: string; email: string; rol: string; estado: string; firmadoEn: string | null }[];
};

const VACIO: Firmante = { nombre: "", rut: "", email: "", celular: "", rol: "" };

const COLOR: Record<string, string> = {
  PROGRAMADO: "bg-violet-50 text-violet-700 border-violet-200",
  PREPARANDO: "bg-slate-100 text-slate-600 border-slate-200",
  EN_FIRMA: "bg-amber-50 text-amber-700 border-amber-200",
  EN_NOTARIA: "bg-blue-50 text-blue-700 border-blue-200",
  COMPLETADO: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CANCELADO: "bg-slate-100 text-slate-500 border-slate-200",
  ERROR: "bg-red-50 text-red-700 border-red-200",
};

const TEXTO: Record<string, string> = {
  PROGRAMADO: "Programado",
  PREPARANDO: "Preparando",
  EN_FIRMA: "En firma",
  EN_NOTARIA: "En la notaría",
  COMPLETADO: "Completado",
  CANCELADO: "Cancelado",
  ERROR: "Error",
};

function fecha(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });
}

function pesos(bytes: number): string {
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function abrirPdf(base64: string, nombre: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre.toLowerCase().endsWith(".pdf") ? nombre : `${nombre}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function AnexosPage() {
  const [cargando, setCargando] = useState(true);
  const [estado, setEstado] = useState<any>(null);
  const [clave, setClave] = useState("");
  const [entrando, setEntrando] = useState(false);

  const [titulo, setTitulo] = useState("");
  const [nota, setNota] = useState("");
  const [archivo, setArchivo] = useState<{ nombre: string; bytes: number; base64: string } | null>(null);
  const [firmantes, setFirmantes] = useState<Firmante[]>([{ ...VACIO }]);
  const [enviando, setEnviando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  // "produccion" es la firma de verdad; "pruebas" es el ensayo. Arranca
  // SIEMPRE en produccion: que equivocarse cueste un clic deliberado.
  const [ambiente, setAmbiente] = useState<"produccion" | "pruebas">("produccion");
  const [correoEnsayo, setCorreoEnsayo] = useState("");
  // En el ensayo, mandar a los correos de verdad en vez de al de quien ensaya.
  const [correosReales, setCorreosReales] = useState(false);
  // Cuando sale: ahora, o solo a una fecha y hora de Chile.
  const [programar, setProgramar] = useState(false);
  const [fechaProg, setFechaProg] = useState(() => ahoraEnChile().fecha);
  const [horaProg, setHoraProg] = useState("10:00");
  // Que hace el notario. Vale igual para firma real y ensayo.
  const [tramite, setTramite] = useState<TramiteNotarial>(TRAMITE_POR_DEFECTO);
  // Ensayo que se va a mandar a produccion: ahora, o programado.
  const [paraProduccion, setParaProduccion] = useState<{ anexo: Anexo; programar: boolean; tramite: TramiteNotarial } | null>(null);
  const inputArchivo = useRef<HTMLInputElement>(null);

  const [anexos, setAnexos] = useState<Anexo[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);

  async function cargar() {
    const e = await estadoAnexos();
    setEstado(e);
    setCorreoEnsayo((prev) => prev || (e as any)?.correoAdmin || "");
    if ((e as any)?.acceso) {
      const r = await listarAnexos();
      if (!("error" in r) || !r.error) setAnexos((r.anexos || []) as Anexo[]);
      else toast.error(r.error);
    }
    setCargando(false);
  }

  useEffect(() => {
    cargar();
  }, []);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setEntrando(true);
    const r = await entrarAModuloAnexos(clave);
    setEntrando(false);
    if ((r as any).error) return toast.error((r as any).error);
    setClave("");
    setCargando(true);
    await cargar();
  }

  async function salir() {
    await salirDeModuloAnexos();
    setAnexos([]);
    setCargando(true);
    await cargar();
  }

  function tomarArchivo(file: File | null) {
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      return toast.error("El anexo tiene que ser un PDF.");
    }
    const tope = estado?.maximoBytes || 10 * 1024 * 1024;
    if (file.size > tope) return toast.error(`El archivo pasa de ${pesos(tope)}.`);
    const lector = new FileReader();
    lector.onload = () => {
      const base64 = String(lector.result || "").split(",")[1] || "";
      setArchivo({ nombre: file.name, bytes: file.size, base64 });
      if (!titulo.trim()) setTitulo(file.name.replace(/\.pdf$/i, "").slice(0, 200));
    };
    lector.onerror = () => toast.error("No se pudo leer el archivo.");
    lector.readAsDataURL(file);
  }

  function cambiar(i: number, campo: keyof Firmante, valor: string) {
    setFirmantes((prev) => prev.map((f, j) => (i === j ? { ...f, [campo]: valor } : f)));
  }

  async function enviar() {
    if (!archivo) return toast.error("Falta el PDF del anexo.");
    setEnviando(true);
    const r = await enviarAnexo({
      titulo,
      archivoNombre: archivo.nombre,
      pdfBase64: archivo.base64,
      nota,
      firmantes,
      tramite,
      ambiente,
      correoEnsayo,
      correosReales: ambiente === "pruebas" && correosReales,
      cuando: programar ? { fecha: fechaProg, hora: horaProg } : undefined,
    });
    setEnviando(false);
    setConfirmar(false);
    if ((r as any).error) return toast.error((r as any).error, { duration: 8000 });
    for (const aviso of ((r as any).avisos || []) as string[]) toast.warning(aviso, { duration: 7000 });
    toast.success(
      programar
        ? `Programado para el ${momento} (hora de Chile). Sale solo.`
        : ambiente === "pruebas"
        ? correosReales
          ? `Ensayo enviado (${(r as any).codigo}). Les llegó a los correos de verdad.`
          : `Ensayo enviado (${(r as any).codigo}). El correo te llegó a ti, no al cliente.`
        : `Anexo enviado a firma (${(r as any).codigo}). Ya les llegó el correo.`,
    );
    setProgramar(false);
    setTramite(TRAMITE_POR_DEFECTO);
    setTitulo("");
    setNota("");
    setArchivo(null);
    setFirmantes([{ ...VACIO }]);
    if (inputArchivo.current) inputArchivo.current.value = "";
    const l = await listarAnexos();
    setAnexos((l.anexos || []) as Anexo[]);
  }

  async function simular(a: Anexo, paso: "firmar" | "notariar") {
    setOcupado(a.id);
    const r = await simularPasoAnexo(a.id, paso);
    setOcupado(null);
    if ((r as any).error) return toast.error((r as any).error);
    setAnexos((prev) => prev.map((x) => (x.id === a.id ? ((r as any).anexo as Anexo) : x)));
    toast.success(paso === "firmar" ? "Firmado (de mentira)." : "Vuelto del notario (de mentira).");
  }

  /** Abre la confirmacion con el tramite que se uso en el ensayo. */
  function pedirProduccion(a: Anexo, programar: boolean) {
    setParaProduccion({ anexo: a, programar, tramite: tramiteValido(a.tramite) ?? TRAMITE_POR_DEFECTO });
  }

  async function mandarAProduccion() {
    if (!paraProduccion) return;
    const { anexo: a, programar: conHora, tramite: elegido } = paraProduccion;
    setOcupado(a.id);
    const r = await repetirAnexoEnProduccion(a.id, elegido, conHora ? { fecha: fechaProg, hora: horaProg } : undefined);
    setOcupado(null);
    if ((r as any).error) return toast.error((r as any).error, { duration: 8000 });
    setParaProduccion(null);
    toast.success(
      conHora
        ? `Programado en producción para el ${momento} (hora de Chile). Sale solo.`
        : `Mandado a producción (${(r as any).codigo}). Ahora sí les llegó a ellos.`,
    );
    const l = await listarAnexos();
    setAnexos((l.anexos || []) as Anexo[]);
  }

  async function refrescar(id: string) {
    setOcupado(id);
    const r = await actualizarAnexo(id);
    setOcupado(null);
    if ((r as any).error) return toast.error((r as any).error);
    setAnexos((prev) => prev.map((a) => (a.id === id ? ((r as any).anexo as Anexo) : a)));
    toast.success("Estado actualizado.");
  }

  async function cancelar(a: Anexo) {
    if (!confirm(`¿Cancelar "${a.titulo}"? Los firmantes ya no podrán firmarlo.`)) return;
    setOcupado(a.id);
    const r = await cancelarAnexo(a.id);
    setOcupado(null);
    if ((r as any).error) return toast.error((r as any).error);
    toast.success("Anexo cancelado.");
    const l = await listarAnexos();
    setAnexos((l.anexos || []) as Anexo[]);
  }

  async function bajar(a: Anexo, cual: "original" | "firmado" | "notariado") {
    setOcupado(a.id);
    const r = await descargarAnexoPdf(a.id, cual);
    setOcupado(null);
    if ((r as any).error) return toast.error((r as any).error);
    abrirPdf((r as any).pdfBase64, (r as any).nombre);
  }

  const instante = chileLocalToUtc(fechaProg, horaProg);
  const momento = formatoFechaHoraChile(instante);

  if (cargando) {
    return (
      <div className="flex items-center justify-center py-32 text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (estado?.error) {
    return <p className="text-sm text-red-600">{estado.error}</p>;
  }

  /* ---------------------------------------------------------------- clave */
  if (!estado?.acceso) {
    return (
      <div className="max-w-md mx-auto mt-10">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-brand-50 border border-brand-100 flex items-center justify-center mb-5">
            <Lock className="w-5 h-5 text-brand-600" />
          </div>
          <h1 className="text-lg font-bold text-slate-800">Firma de anexos</h1>
          <p className="text-sm text-slate-500 mt-2 leading-relaxed">
            Este módulo manda documentos a firma de verdad y cada envío se cobra. Escribe la clave del módulo para
            entrar; queda registrado en Auditoría.
          </p>
          {!estado?.claveLista && (
            <p className="mt-4 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Falta configurar FIRMA_ANEXOS_PASSWORD en el servidor.
            </p>
          )}
          <form onSubmit={entrar} className="mt-6 space-y-3">
            <input
              type="password"
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              placeholder="Clave del módulo"
              autoFocus
              className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-brand-500"
            />
            <button
              type="submit"
              disabled={entrando || !clave}
              className="w-full bg-brand-600 text-white rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {entrando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              Entrar
            </button>
          </form>
        </div>
      </div>
    );
  }

  const listos = firmantes.filter((f) => f.nombre.trim() || f.rut.trim() || f.email.trim());
  const puedeEnviar = Boolean(
    archivo && titulo.trim() && listos.length && estado?.configurado && (!programar || instante),
  );
  const camposHora = (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="date"
        aria-label="Fecha del envío"
        value={fechaProg}
        onChange={(e) => setFechaProg(e.target.value)}
        className="border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-brand-500"
      />
      <input
        type="time"
        aria-label="Hora del envío"
        value={horaProg}
        onChange={(e) => setHoraProg(e.target.value)}
        className="border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-brand-500"
      />
      <span className="text-xs text-slate-500">hora de Chile</span>
    </div>
  );

  /* ------------------------------------------------------------- módulo */
  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <FileSignature className="w-6 h-6 text-brand-600" />
            Firma de anexos
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Anexos de contrato que llegan redactados del abogado. El portal solo los manda a firma.
          </p>
        </div>
        <button
          onClick={salir}
          className="flex items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-800 border border-slate-200 rounded-xl px-3 py-2"
        >
          <LogOut className="w-3.5 h-3.5" /> Cerrar módulo
        </button>
      </div>

      {!estado?.configurado && (
        <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-semibold">Falta la cuenta de producción de FirmaTuDocu.</p>
            <p className="mt-1">
              Sin {estado?.faltan?.join(" y ")} en el servidor no se puede enviar nada. Las variables van en EasyPanel.
            </p>
          </div>
        </div>
      )}

      {estado?.configurado && estado?.entorno === "pruebas" && (
        <div className="flex items-start gap-3 bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <p>
            La clave cargada es de <b>pruebas</b>: los correos salen igual, pero nada se firma de verdad ni se cobra.
          </p>
        </div>
      )}

      {/* ----------------------------------------------------- formulario */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-800 uppercase tracking-tight">Nuevo anexo</h2>
          {/* El ensayo usa la cuenta sandbox: nada se firma y nada se cobra. */}
          {estado?.ensayoDisponible && (
            <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setAmbiente("produccion")}
                className={cn(
                  "text-xs font-bold rounded-lg px-3 py-1.5 transition",
                  ambiente === "produccion" ? "bg-white text-slate-800 shadow-sm" : "text-slate-500",
                )}
              >
                Firma real
              </button>
              <button
                type="button"
                onClick={() => setAmbiente("pruebas")}
                className={cn(
                  "text-xs font-bold rounded-lg px-3 py-1.5 transition",
                  ambiente === "pruebas" ? "bg-white text-blue-700 shadow-sm" : "text-slate-500",
                )}
              >
                Ensayo
              </button>
            </div>
          )}
        </div>

        {ambiente === "pruebas" && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
            <p className="text-sm text-blue-800">
              <b>Ensayo.</b> Nada se firma de verdad y no se cobra. Los correos sí salen, así que por defecto van todos
              a ti, no a los firmantes. Después, con un botón, mandas este mismo anexo a producción.
            </p>
            <label className="flex items-start gap-2 text-sm text-blue-900 cursor-pointer">
              <input
                type="checkbox"
                checked={correosReales}
                onChange={(e) => setCorreosReales(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Mandar a los correos de verdad de cada firmante.
                {correosReales && (
                  <b className="block text-amber-700 mt-1">
                    Les va a llegar una solicitud de firma real por un documento que es solo ensayo. Avísales antes, y
                    ten claro que cuando lo mandes a producción les va a llegar una segunda.
                  </b>
                )}
              </span>
            </label>
            <div className={cn(correosReales && "opacity-40 pointer-events-none")}>
              <label className="text-xs font-bold text-blue-700 uppercase">Correo del ensayo</label>
              <input
                type="email"
                value={correoEnsayo}
                onChange={(e) => setCorreoEnsayo(e.target.value)}
                placeholder="tucorreo@aliminspa.cl"
                className="w-full mt-1 border border-blue-200 bg-white rounded-xl px-3 py-2 text-sm"
              />
              <p className="text-[11px] text-blue-600 mt-1">
                Si hay más de un firmante, al resto les toca una variante con “+” del mismo correo: llegan todas a tu
                bandeja.
              </p>
            </div>
          </div>
        )}

        <div>
          <label className="text-xs font-bold text-slate-500 uppercase">Documento (PDF)</label>
          <input
            ref={inputArchivo}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => tomarArchivo(e.target.files?.[0] || null)}
            className="hidden"
          />
          {archivo ? (
            <div className="mt-2 flex items-center gap-3 border border-slate-200 rounded-xl px-4 py-3">
              <FileText className="w-4 h-4 text-brand-600 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-slate-800 truncate">{archivo.nombre}</p>
                <p className="text-[11px] text-slate-400">{pesos(archivo.bytes)}</p>
              </div>
              <button
                onClick={() => {
                  setArchivo(null);
                  if (inputArchivo.current) inputArchivo.current.value = "";
                }}
                className="text-slate-400 hover:text-red-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => inputArchivo.current?.click()}
              className="mt-2 w-full border-2 border-dashed border-slate-200 rounded-xl py-8 text-sm text-slate-500 hover:border-brand-400 hover:text-brand-600 flex flex-col items-center gap-2"
            >
              <Upload className="w-5 h-5" />
              Elegir el PDF del anexo
            </button>
          )}
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase">Título</label>
            <input
              value={titulo}
              onChange={(e) => setTitulo(e.target.value.slice(0, 200))}
              placeholder="Anexo de contrato — convenio de pago"
              className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-brand-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">Es lo que ven los firmantes en el correo.</p>
          </div>
          <div>
            <label className="text-xs font-bold text-slate-500 uppercase">Nota interna (opcional)</label>
            <input
              value={nota}
              onChange={(e) => setNota(e.target.value.slice(0, 500))}
              placeholder="Para qué es este anexo"
              className="mt-2 w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-brand-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">Solo se ve en este módulo, no sale en el documento.</p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-500 uppercase">Firmantes</label>
            <button
              onClick={() => setFirmantes((p) => [...p, { ...VACIO }])}
              disabled={firmantes.length >= 10}
              className="flex items-center gap-1 text-xs font-semibold text-brand-600 disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> Agregar firmante
            </button>
          </div>
          <div className="mt-2 space-y-3">
            {firmantes.map((f, i) => (
              <div key={i} className="border border-slate-200 rounded-xl p-4 grid md:grid-cols-5 gap-3 relative">
                <input
                  value={f.nombre}
                  onChange={(e) => cambiar(i, "nombre", e.target.value)}
                  placeholder="Nombre completo"
                  className="md:col-span-2 border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-brand-500"
                />
                <input
                  value={f.rut}
                  onChange={(e) => cambiar(i, "rut", e.target.value)}
                  placeholder="RUT (12.345.678-9)"
                  className="border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-brand-500"
                />
                <input
                  value={f.email}
                  onChange={(e) => cambiar(i, "email", e.target.value)}
                  placeholder="correo@ejemplo.cl"
                  className="border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-brand-500"
                />
                <input
                  value={f.celular}
                  onChange={(e) => cambiar(i, "celular", e.target.value)}
                  placeholder="+56 9 1234 5678"
                  className="border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-brand-500"
                />
                {firmantes.length > 1 && (
                  <button
                    onClick={() => setFirmantes((p) => p.filter((_, j) => j !== i))}
                    className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-white border border-slate-200 text-slate-400 hover:text-red-600 flex items-center justify-center"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            FirmaTuDocu pide nombre, RUT y correo de cada firmante; el celular es opcional y sirve para avisarle por
            WhatsApp. Si Alimin también firma, agrégala como un firmante más.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-bold text-slate-500 uppercase">Trámite notarial</p>
          <SelectorTramite valor={tramite} onCambio={setTramite} disabled={enviando} />
        </div>

        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={programar} onChange={(e) => setProgramar(e.target.checked)} />
            Programar el envío para una fecha y hora
          </label>
          {programar && camposHora}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <p className="text-xs text-slate-500">
            {ambiente === "pruebas" ? (
              <>Ensayo: no pasa por notario y no se cobra.</>
            ) : (
              <>Con {nombreTramite(tramite).toLowerCase()}, este documento cuesta <b>{precioTramite(tramite)}</b>.</>
            )}
          </p>
          <button
            onClick={() => setConfirmar(true)}
            disabled={!puedeEnviar || enviando}
            className="bg-brand-600 text-white rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-40 flex items-center gap-2"
          >
            <Send className="w-4 h-4" />{" "}
            {programar
              ? ambiente === "pruebas"
                ? "Programar ensayo"
                : "Programar firma"
              : ambiente === "pruebas"
                ? "Enviar ensayo"
                : "Enviar a firma"}
          </button>
        </div>
      </div>

      {/* ------------------------------------------------------ historial */}
      <div>
        <h2 className="text-sm font-bold text-slate-800 uppercase tracking-tight mb-3">Historial</h2>
        {!anexos.length ? (
          <p className="text-sm text-slate-400 bg-white border border-slate-200 rounded-2xl p-8 text-center">
            Todavía no se ha mandado ningún anexo.
          </p>
        ) : (
          <div className="space-y-3">
            {anexos.map((a) => (
              <div key={a.id} className="bg-white border border-slate-200 rounded-2xl p-5">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-800">{a.titulo}</h3>
                      <span className={cn("text-[10px] font-bold uppercase border rounded-full px-2 py-0.5", COLOR[a.estado] || COLOR.PREPARANDO)}>
                        {TEXTO[a.estado] || a.estado}
                      </span>
                      {a.entorno === "pruebas" && (
                        <span className="text-[10px] font-bold uppercase border border-blue-200 bg-blue-50 text-blue-700 rounded-full px-2 py-0.5">
                          Prueba
                        </span>
                      )}
                      <span className="text-[10px] font-bold uppercase border border-slate-200 bg-slate-50 text-slate-600 rounded-full px-2 py-0.5">
                        {nombreTramite(a.tramite)}
                      </span>
                      {a.codigo && <span className="text-[11px] font-mono text-slate-400">{a.codigo}</span>}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {a.archivoNombre} · {pesos(a.archivoBytes)} · enviado por {a.enviadoPor || "—"} el {fecha(a.creadoEn)}
                    </p>
                    {a.programadoPara && (
                      <p className={cn("text-xs mt-1", a.estado === "PROGRAMADO" ? "font-bold text-violet-700" : "text-slate-400")}>
                        {a.estado === "PROGRAMADO" ? "Sale solo el" : "Programado para el"}{" "}
                        {formatoFechaHoraChile(a.programadoPara)} (hora de Chile)
                      </p>
                    )}
                    {a.nota && <p className="text-xs text-slate-500 mt-1 italic">{a.nota}</p>}
                    {a.error && <p className="text-xs text-red-600 mt-1">{a.error}</p>}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => refrescar(a.id)}
                      disabled={ocupado === a.id}
                      className="text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5 disabled:opacity-40"
                    >
                      {ocupado === a.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      Actualizar
                    </button>
                    <button
                      onClick={() => bajar(a, "original")}
                      disabled={ocupado === a.id}
                      className="text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg px-3 py-1.5 disabled:opacity-40"
                    >
                      PDF enviado
                    </button>
                    {(a.estado === "EN_NOTARIA" || a.estado === "COMPLETADO") && (
                      <button
                        onClick={() => bajar(a, a.tieneNotariado || a.estado === "COMPLETADO" ? "notariado" : "firmado")}
                        disabled={ocupado === a.id}
                        className="text-xs font-semibold text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-lg px-3 py-1.5 disabled:opacity-40"
                      >
                        {a.estado === "COMPLETADO" ? "PDF notariado" : "PDF firmado"}
                      </button>
                    )}
                    {/* Solo en el ensayo: avanzar el flujo sin esperar a nadie. */}
                    {a.entorno === "pruebas" && ["EN_FIRMA", "EN_NOTARIA"].includes(a.estado) && (
                      <button
                        onClick={() => simular(a, a.estado === "EN_FIRMA" ? "firmar" : "notariar")}
                        disabled={ocupado === a.id}
                        className="text-xs font-semibold text-blue-700 border border-blue-200 bg-blue-50 rounded-lg px-3 py-1.5 disabled:opacity-40"
                      >
                        {a.estado === "EN_FIRMA" ? "Simular firma" : "Simular notaría"}
                      </button>
                    )}
                    {a.sePuedeRepetir && (
                      <button
                        onClick={() => pedirProduccion(a, false)}
                        disabled={ocupado === a.id}
                        className="text-xs font-semibold text-white bg-brand-600 rounded-lg px-3 py-1.5 flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <Send className="w-3.5 h-3.5" /> Mandar a producción
                      </button>
                    )}
                    {a.sePuedeRepetir && (
                      <button
                        onClick={() => pedirProduccion(a, true)}
                        disabled={ocupado === a.id}
                        className="text-xs font-semibold text-violet-700 border border-violet-200 bg-violet-50 rounded-lg px-3 py-1.5 flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <CalendarClock className="w-3.5 h-3.5" /> Programar producción
                      </button>
                    )}
                    {["PROGRAMADO", "PREPARANDO", "EN_FIRMA"].includes(a.estado) && (
                      <button
                        onClick={() => cancelar(a)}
                        disabled={ocupado === a.id}
                        className="text-xs font-semibold text-red-600 border border-red-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Cancelar
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-4 border-t border-slate-100 pt-3 grid md:grid-cols-2 gap-2">
                  {a.firmantes.map((f) => (
                    <div key={f.id || f.email} className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">
                        <b className="text-slate-800">{f.nombre}</b>
                        {f.rol ? ` (${f.rol})` : ""} · {f.email}
                      </span>
                      <span className={cn("font-bold", f.estado === "FIRMADO" ? "text-emerald-600" : "text-slate-400")}>
                        {f.estado === "FIRMADO" ? `Firmó ${fecha(f.firmadoEn)}` : "Pendiente"}
                      </span>
                    </div>
                  ))}
                </div>

                {a.urlVerificacion && (
                  <a
                    href={a.urlVerificacion}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block mt-3 text-[11px] font-semibold text-brand-600 hover:underline"
                  >
                    Ver verificación en FirmaTuDocu
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ------------------------- mandar o programar un ensayo en vivo */}
      {paraProduccion && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold text-slate-800">
              {paraProduccion.programar ? "Programar en producción" : "Mandar a producción"}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              <b>{paraProduccion.anexo.titulo}</b> sale {paraProduccion.programar ? "solo a esa hora" : "ahora mismo"}, con el
              mismo PDF del ensayo y los correos reales de los firmantes. Es firma real y{" "}
              <b>se cobra ({precioTramite(paraProduccion.tramite)})</b>.
              {paraProduccion.programar && " Se puede cancelar antes de que salga."}
            </p>
            <SelectorTramite
              valor={paraProduccion.tramite}
              onCambio={(t) => setParaProduccion((p) => p && { ...p, tramite: t })}
              disabled={ocupado === paraProduccion.anexo.id}
            />
            {paraProduccion.programar && (
              <>
                {camposHora}
                <p className="text-sm font-bold text-violet-700">{momento || "Falta la fecha o la hora"}</p>
              </>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setParaProduccion(null)} className="text-sm font-semibold text-slate-500 px-4 py-2">
                Volver
              </button>
              <button
                onClick={mandarAProduccion}
                disabled={(paraProduccion.programar && !instante) || ocupado === paraProduccion.anexo.id}
                className="bg-brand-600 text-white rounded-xl px-5 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {paraProduccion.programar ? "Sí, programar" : "Sí, enviar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------- confirmación */}
      {confirmar && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full">
            <h3 className="text-base font-bold text-slate-800">Confirmar el envío</h3>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Se va a mandar <b>{titulo}</b> a {listos.length} firmante{listos.length === 1 ? "" : "s"}, con{" "}
              <b>{nombreTramite(tramite).toLowerCase()}</b>.
              {ambiente === "produccion" ? (
                <>
                  {" "}
                  Es firma real: les llega el correo y el documento <b>se cobra ({precioTramite(tramite)})</b>.
                </>
              ) : (
                <>
                  {" "}
                  Es un <b>ensayo</b>: no se firma y no se cobra.{" "}
                  {correosReales ? (
                    <>
                      Los correos llegan a <b>cada firmante de verdad</b>.
                    </>
                  ) : (
                    <>
                      Los correos llegan a <b>{correoEnsayo || "tu cuenta"}</b>.
                    </>
                  )}
                </>
              )}
            </p>
            {programar && (
              <p className="mt-3 text-sm font-bold text-violet-700">Sale solo el {momento} (hora de Chile).</p>
            )}
            <ul className="mt-3 space-y-1 text-xs text-slate-500">
              {listos.map((f, i) => (
                <li key={i}>
                  {f.nombre || "(sin nombre)"} · {f.email || "(sin correo)"}
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setConfirmar(false)} className="text-sm font-semibold text-slate-500 px-4 py-2">
                Volver
              </button>
              <button
                onClick={enviar}
                disabled={enviando}
                className="bg-brand-600 text-white rounded-xl px-5 py-2 text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
              >
                {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {programar ? "Sí, programar" : ambiente === "pruebas" ? "Sí, ensayar" : "Sí, enviar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
