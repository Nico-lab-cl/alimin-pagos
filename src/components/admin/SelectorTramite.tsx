"use client";

import { cn } from "@/lib/utils";
import { TRAMITES, type TramiteNotarial } from "@/lib/tramiteNotarial";

/** Elegir que hace el notario: autorizacion de firma o copia autorizada. */
export default function SelectorTramite({
  valor,
  onCambio,
  disabled,
}: {
  valor: TramiteNotarial;
  onCambio: (t: TramiteNotarial) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Trámite notarial" className="grid sm:grid-cols-2 gap-2">
      {TRAMITES.map((t) => (
        <button
          key={t.valor}
          type="button"
          role="radio"
          aria-checked={valor === t.valor}
          disabled={disabled}
          onClick={() => onCambio(t.valor)}
          className={cn(
            "text-left border rounded-xl px-4 py-3 transition cursor-pointer disabled:opacity-50",
            valor === t.valor ? "border-brand-500 bg-brand-50 ring-1 ring-brand-500" : "border-slate-200 bg-white hover:border-slate-300",
          )}
        >
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-bold text-slate-800">{t.nombre}</span>
            <span className="text-xs font-bold text-slate-600">{t.precio}</span>
          </span>
          <span className="block text-[11px] text-slate-500 mt-0.5">{t.descripcion}</span>
        </button>
      ))}
    </div>
  );
}
