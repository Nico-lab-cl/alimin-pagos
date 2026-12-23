"use client";

import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Piezas del diseño "banco" del portal del cliente. Copian a la app movil de
 * clientes (alimin-app: src/components/ui.tsx y src/lib/theme.ts) para que el
 * cliente vea lo mismo en el celular y en el computador. Las usan el portal
 * (/user) y la "Vista Cliente" del admin.
 */

export const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

/** 05 Nov 2026 (en la hora del navegador, como lo mostraba el portal). */
export function fechaCorta(valor: any, conAnio = true): string {
  if (!valor) return "—";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "—";
  return `${String(d.getDate()).padStart(2, "0")} ${MESES[d.getMonth()]}${conAnio ? ` ${d.getFullYear()}` : ""}`;
}

/** 23-12-2026 18:50 hrs, siempre en hora de Chile: es la hora de una transaccion. */
export function fechaHora(valor: any): string {
  const d = new Date(valor || NaN);
  if (Number.isNaN(d.getTime())) return "—";
  const partes = new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? "";
  return `${p("day")}-${p("month")}-${p("year")} ${p("hour")}:${p("minute")} hrs`;
}

export function saludo(): string {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches";
}

export function iniciales(nombre?: string | null): string {
  const limpio = (nombre || "").replace(/\(.*?\)/g, "").trim();
  if (!limpio) return "AL";
  return limpio.split(/\s+/).filter(Boolean).map((n) => n[0]).join("").substring(0, 2).toUpperCase();
}

/** Nombre para el saludo: sin lo que va entre paréntesis ("(Cuenta de Pruebas)"). */
export function nombreVisible(nombre?: string | null): string {
  return (nombre || "").replace(/\(.*?\)/g, "").trim() || "Propietario";
}

export function Tarjeta({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...props} className={cn("bg-white border border-linea rounded-[22px]", className)}>
      {children}
    </div>
  );
}

export function Etiqueta({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p className={cn("font-titulo text-[11px] font-bold uppercase tracking-[0.12em] text-brand-600", className)}>
      {children}
    </p>
  );
}

export function Subtitulo({ className, children }: { className?: string; children: ReactNode }) {
  return <h3 className={cn("font-titulo text-[17px] font-extrabold text-tinta", className)}>{children}</h3>;
}

export type Estado = "ok" | "revision" | "pendiente" | "rechazado" | "vencida";
const ESTADOS: Record<Estado, string> = {
  ok: "bg-emerald-50 text-emerald-700",
  revision: "bg-blue-50 text-blue-700",
  pendiente: "bg-amber-50 text-amber-700",
  rechazado: "bg-red-50 text-red-700",
  vencida: "bg-red-50 text-red-700",
};

export function Pastilla({ estado, children, className }: { estado: Estado; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-titulo text-[11.5px] font-bold", ESTADOS[estado], className)}>
      {children}
    </span>
  );
}

type TipoBoton = "principal" | "secundario" | "oscuro" | "peligro";

/** Clases del botón grande de la app: degradado verde, blanco, oscuro o rojo. */
export function claseBoton(tipo: TipoBoton = "principal", className?: string) {
  return cn(
    "min-h-[52px] px-5 rounded-2xl inline-flex items-center justify-center gap-2 font-titulo text-[15px] font-extrabold transition-all active:scale-[0.985] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed disabled:active:scale-100",
    tipo === "principal" && "bg-boton text-white shadow-boton hover:brightness-[1.04]",
    tipo === "secundario" && "bg-white text-tinta border border-linea hover:border-brand-200 hover:bg-brand-50/40",
    tipo === "oscuro" && "bg-tinta text-white hover:bg-[#1f3527]",
    tipo === "peligro" && "bg-white text-red-700 border border-red-200 hover:bg-red-50",
    className
  );
}

/** Icono en su cuadro redondeado, como en las filas de la app. */
export function CuadroIcono({
  icono: Icono,
  className,
  tamano = "w-10 h-10",
}: {
  icono: ComponentType<{ className?: string }>;
  className?: string;
  tamano?: string;
}) {
  return (
    <span className={cn("rounded-[13px] flex items-center justify-center shrink-0 bg-brand-50 text-brand-600", tamano, className)}>
      <Icono className="w-[18px] h-[18px]" />
    </span>
  );
}

/** Fila de lista: icono a la izquierda, título y detalle, algo a la derecha. */
export function Fila({
  icono,
  claseIcono,
  titulo,
  detalle,
  derecha,
  onClick,
  href,
  ultima,
}: {
  icono: ComponentType<{ className?: string }>;
  claseIcono?: string;
  titulo: ReactNode;
  detalle?: ReactNode;
  derecha?: ReactNode;
  onClick?: () => void;
  href?: string;
  ultima?: boolean;
}) {
  const cuerpo = (
    <>
      <CuadroIcono icono={icono} className={claseIcono} />
      <div className="flex-1 min-w-0">
        <p className="font-titulo text-sm font-bold text-tinta truncate">{titulo}</p>
        {detalle ? <p className="text-[12.5px] text-suave mt-0.5">{detalle}</p> : null}
      </div>
      {derecha}
    </>
  );
  const clase = cn(
    "w-full flex items-center gap-3 px-4 py-3.5 text-left",
    !ultima && "border-b border-linea-suave",
    (onClick || href) && "hover:bg-fondo/70 transition-colors cursor-pointer"
  );
  if (href) return <Link href={href} className={clase}>{cuerpo}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={clase}>{cuerpo}</button>;
  return <div className={clase}>{cuerpo}</div>;
}

/** Encabezado de pantalla interna: botón atrás, título y subtítulo. */
export function Encabezado({
  titulo,
  subtitulo,
  volver,
  derecha,
}: {
  titulo: string;
  subtitulo?: string;
  volver?: string | (() => void);
  derecha?: ReactNode;
}) {
  const claseAtras =
    "w-11 h-11 rounded-[14px] bg-white border border-linea flex items-center justify-center text-tinta hover:border-brand-200 transition-colors shrink-0 cursor-pointer";
  return (
    <div className="flex items-center gap-3">
      {typeof volver === "string" ? (
        <Link href={volver} aria-label="Volver" className={claseAtras}>
          <ArrowLeft className="w-5 h-5" strokeWidth={2.5} />
        </Link>
      ) : volver ? (
        <button type="button" onClick={volver} aria-label="Volver" className={claseAtras}>
          <ArrowLeft className="w-5 h-5" strokeWidth={2.5} />
        </button>
      ) : null}
      <div className="flex-1 min-w-0">
        <h1 className="font-titulo text-xl md:text-2xl font-extrabold text-tinta leading-tight">{titulo}</h1>
        {subtitulo ? <p className="text-[13px] text-suave">{subtitulo}</p> : null}
      </div>
      {derecha}
    </div>
  );
}

/** Pantalla de carga con el esqueleto suave de la app. */
/** Cuando la carga falla: recargar suele bastar (pagina vieja tras un deploy). */
export function NoCargo() {
  return (
    <div className="flex flex-col items-center justify-center py-32 gap-4 text-center px-6">
      <p className="font-titulo text-sm font-bold text-tinta">No pudimos cargar tu información</p>
      <p className="text-xs text-tinta-2 max-w-xs">Recarga la página. Si sigue igual, escríbele al equipo de postventa.</p>
      <button
        onClick={() => window.location.reload()}
        className="mt-1 px-5 py-2.5 rounded-2xl bg-boton text-white font-titulo text-sm font-bold active:scale-95 transition-transform cursor-pointer"
      >
        Recargar
      </button>
    </div>
  );
}

export function Cargando({ texto }: { texto: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-40 gap-4">
      <div className="w-12 h-12 rounded-full border-4 border-brand-100 border-t-brand-500 animate-spin" />
      <p className="font-titulo text-xs font-bold text-suave">{texto}</p>
    </div>
  );
}
