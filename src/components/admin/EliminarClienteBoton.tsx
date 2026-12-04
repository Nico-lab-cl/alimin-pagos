"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";
import { eliminarCliente, resumenParaEliminarCliente } from "@/actions/eliminarCliente";

const clp = (n: number) => "$" + Math.round(n || 0).toLocaleString("es-CL");

/** Boton "Eliminar cliente" de la ficha, con resumen de lo que se borra y confirmacion escrita. */
export default function EliminarClienteBoton({
  reservationId,
  onEliminado,
}: {
  reservationId: string;
  onEliminado: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [resumen, setResumen] = useState<any>(null);
  const [cargando, setCargando] = useState(false);
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [borrando, setBorrando] = useState(false);
  const enCurso = useRef(false);

  const abrir = async () => {
    setAbierto(true);
    setTexto("");
    setError(null);
    setResumen(null);
    setCargando(true);
    const r: any = await resumenParaEliminarCliente(reservationId);
    setCargando(false);
    if (r?.error) setError(r.error);
    else setResumen(r);
  };

  const confirmar = async () => {
    if (enCurso.current) return;
    enCurso.current = true;
    setBorrando(true);
    setError(null);
    try {
      const r: any = await eliminarCliente(reservationId, texto);
      if (r?.error) {
        setError(r.error);
        return;
      }
      setAbierto(false);
      onEliminado();
    } finally {
      enCurso.current = false;
      setBorrando(false);
    }
  };

  const palabra = resumen?.palabra || "ELIMINAR";
  const listo = !!resumen && !resumen.bloqueo && texto.trim().toUpperCase() === palabra;

  return (
    <>
      <button
        onClick={abrir}
        className="px-4 py-2 rounded-xl bg-white border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
        Eliminar cliente
      </button>

      {abierto && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-5">
              <div className="flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-red-600" />
                <h3 className="text-base font-bold text-slate-800 uppercase tracking-wider">Eliminar cliente</h3>
              </div>
              <button
                type="button"
                onClick={() => setAbierto(false)}
                className="p-1.5 rounded-lg hover:bg-slate-50 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cargando && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" /> Revisando la ficha…
              </div>
            )}

            {resumen && (
              <div className="space-y-4 text-xs text-slate-700">
                <p className="font-semibold">
                  {resumen.nombre} · Lote {resumen.lote} · {resumen.proyecto}
                </p>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-[11px] space-y-1">
                  <p>Se borra la ficha completa y todo lo suyo:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>{resumen.comprobantes} comprobante(s) de pago</li>
                    <li>
                      {resumen.movimientosCaja} movimiento(s) de caja
                      {resumen.movimientosCaja > 0 && ` por ${clp(resumen.montoCaja)}`} (salen de la recaudación)
                    </li>
                    <li>{resumen.documentos} documento(s)</li>
                    {resumen.coTitulares > 0 && <li>{resumen.coTitulares} co-titular(es)</li>}
                    <li>Bitácora, mensajes y promesas de prueba</li>
                  </ul>
                  <p>El lote vuelve a quedar disponible y la cuenta de acceso del cliente se borra.</p>
                </div>

                {resumen.bloqueo ? (
                  <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-[11px] font-semibold text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{resumen.bloqueo}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5 text-[11px] font-semibold text-red-700">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>No se puede deshacer. Úsalo solo para clientes de prueba o creados por error.</span>
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-[10px] uppercase tracking-wider text-red-500 font-bold">
                        Escribe {palabra} para confirmar
                      </label>
                      <input
                        value={texto}
                        onChange={(e) => setTexto(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-800 focus:border-red-400 outline-none"
                        autoFocus
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {error && <p className="mt-4 text-[11px] font-semibold text-red-600">{error}</p>}

            <div className="flex gap-3 pt-5">
              <button
                type="button"
                onClick={() => setAbierto(false)}
                className="flex-1 py-3 bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 rounded-xl font-bold text-xs cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmar}
                disabled={!listo || borrando}
                className="flex-1 py-3 bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {borrando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                Eliminar definitivamente
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
