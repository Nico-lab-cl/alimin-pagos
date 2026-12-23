"use client";

import { useEffect, useState } from "react";
import { Check, Clock, X } from "lucide-react";
import { historialPagosConTarjeta } from "@/actions/pagosTarjeta";
import type { EstadoVisible, PagoTarjetaVisible } from "@/lib/pasarela/historialTarjeta";
import { cn, formatCLP } from "@/lib/utils";
import { CuadroIcono, fechaHora, Pastilla, Subtitulo, Tarjeta } from "./ui";

/**
 * Pagos con tarjeta del terreno, del mas nuevo al mas antiguo, incluidos los
 * pendientes y los rechazados (que no aparecen en Movimientos). Los lee aparte
 * del resto del inicio, sin cache, para que un pago recien hecho ya se vea.
 *
 * Quien nunca pago con tarjeta no ve nada: el recuadro no se dibuja.
 */

const POR_PAGINA = 5;

const ESTADOS: Record<EstadoVisible, { texto: string; pastilla: "ok" | "pendiente" | "rechazado"; icono: typeof Check; clase: string }> = {
  APROBADO: { texto: "Aprobado", pastilla: "ok", icono: Check, clase: "bg-emerald-50 text-emerald-700" },
  PENDIENTE: { texto: "Pendiente", pastilla: "pendiente", icono: Clock, clase: "bg-amber-50 text-amber-700" },
  RECHAZADO: { texto: "Rechazado", pastilla: "rechazado", icono: X, clase: "bg-red-50 text-red-700" },
};

function queCubre(p: PagoTarjetaVisible) {
  if (!p.primeraCuota) return p.cuotas > 1 ? `${p.cuotas} cuotas` : "1 cuota";
  return p.cuotas > 1 ? `Cuotas #${p.primeraCuota} a #${p.primeraCuota + p.cuotas - 1}` : `Cuota #${p.primeraCuota}`;
}

export default function HistorialTarjeta({ reservationId }: { reservationId: string }) {
  const [datos, setDatos] = useState<{ ficha: string; pagos: PagoTarjetaVisible[]; error?: string } | null>(null);
  const [pagina, setPagina] = useState(1);

  useEffect(() => {
    let vivo = true;
    historialPagosConTarjeta(reservationId)
      .then((r) => vivo && setDatos({ ficha: reservationId, pagos: r.pagos, error: r.error }))
      .catch(() => vivo && setDatos({ ficha: reservationId, pagos: [], error: "No pudimos cargar tus pagos con tarjeta" }))
      .finally(() => vivo && setPagina(1));
    return () => {
      vivo = false;
    };
  }, [reservationId]);

  // Al cambiar de terreno no se muestran los pagos del anterior.
  if (!datos || datos.ficha !== reservationId) return null;
  if (datos.error) return <p className="text-[12.5px] text-suave px-1">{datos.error}. Recarga la página.</p>;
  if (datos.pagos.length === 0) return null;

  const paginas = Math.ceil(datos.pagos.length / POR_PAGINA);
  const visibles = datos.pagos.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const claseBotonPagina =
    "px-4 py-2 rounded-xl bg-white border border-linea font-titulo text-xs font-bold text-tinta disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed";

  return (
    <div className="space-y-3 pt-3">
      <Subtitulo>Pagos con tarjeta</Subtitulo>
      <Tarjeta className="overflow-hidden">
        {visibles.map((p, i) => {
          const e = ESTADOS[p.estado];
          return (
            <div key={p.id} className={cn("flex items-start gap-3 px-4 py-3.5", i < visibles.length - 1 && "border-b border-linea-suave")}>
              <CuadroIcono icono={e.icono} className={e.clase} />
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-titulo text-sm font-bold text-tinta">{queCubre(p)}</p>
                  <span className="font-titulo text-[14.5px] font-bold text-tinta tabular-nums whitespace-nowrap">
                    {formatCLP(p.monto)} <span className="text-[11px] text-suave">CLP</span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 mt-0.5">
                  <p className="text-[12.5px] text-suave">{fechaHora(p.fecha)}</p>
                  <Pastilla estado={e.pastilla}>{e.texto}</Pastilla>
                </div>
                <p className="text-[12.5px] text-suave mt-0.5 break-words">
                  Ref. {p.referencia}
                  {p.autorizacion ? ` · Autorización ${p.autorizacion}` : ""}
                  {p.ultimosDigitos ? ` · ${p.medioPago || "Tarjeta"} terminada en ${p.ultimosDigitos}` : ""}
                </p>
                {p.motivo ? <p className="text-[12.5px] text-tinta-2 mt-0.5">{p.motivo}</p> : null}
                {p.ambiente === "pruebas" ? (
                  <p className="text-[11.5px] font-semibold text-amber-700 mt-0.5">Ambiente de pruebas, sin cobro real</p>
                ) : null}
              </div>
            </div>
          );
        })}
        {paginas > 1 ? (
          <div className="px-4 py-3 border-t border-linea-suave bg-fondo/50 flex items-center justify-between gap-3">
            <button type="button" onClick={() => setPagina((n) => Math.max(1, n - 1))} disabled={pagina === 1} className={claseBotonPagina}>
              Anterior
            </button>
            <span className="text-xs text-suave font-medium">
              Página {pagina} de {paginas}
            </span>
            <button type="button" onClick={() => setPagina((n) => Math.min(paginas, n + 1))} disabled={pagina === paginas} className={claseBotonPagina}>
              Siguiente
            </button>
          </div>
        ) : null}
      </Tarjeta>
    </div>
  );
}
