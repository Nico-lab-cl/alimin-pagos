"use client";

import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Copy,
  CreditCard,
  FileCheck,
  Info,
  Loader2,
  Lock,
  Minus,
  Plus,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { formatCLP, formatInstallmentsLabel, cn } from "@/lib/utils";
import { reglasDePago, totalParaItems } from "@/lib/planDePago";
import { claseBoton, CuadroIcono, Encabezado, Etiqueta, fechaCorta, Pastilla, Subtitulo, Tarjeta } from "./ui";
import type { Destino } from "./InicioCliente";
import { MarcasTarjeta } from "./MarcasTarjeta";

/**
 * Pantalla de pago del cliente con el diseño de la app movil (Pagar de
 * alimin-app): cuanto pagar, detalle de cada cuota y el total, mas los dos
 * caminos para pagar (tarjeta y transferencia con comprobante). La usan
 * /user/pay/[id] y la "Vista Cliente" del admin.
 *
 * Solo presentacion. Cuantas cuotas se pueden elegir y los montos salen de
 * src/lib/planDePago.ts, igual que antes; el envio del comprobante y el pago
 * con tarjeta los hace la pantalla que usa este componente.
 */

async function copiar(texto: string, etiqueta: string) {
  if (!texto) return;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
    } else {
      const area = document.createElement("textarea");
      area.value = texto;
      area.style.position = "fixed";
      area.style.left = "-999999px";
      area.style.top = "-999999px";
      document.body.appendChild(area);
      area.focus();
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    toast.success(`${etiqueta} copiado al portapapeles`);
  } catch {
    toast.error("No se pudo copiar al portapapeles");
  }
}

function estadoCuota(c: any) {
  if (c.lateDays >= 90) return <Pastilla estado="vencida">+90 días</Pastilla>;
  if (c.isOverdue || c.lateDays > 0) return <Pastilla estado="pendiente">Vencida</Pastilla>;
  return <Pastilla estado="ok">Al día</Pastilla>;
}

function diaAnterior(valor: any) {
  if (!valor) return null;
  const d = new Date(valor);
  d.setDate(d.getDate() - 1);
  return d;
}

export default function PagoCliente({
  lot,
  installmentsCount,
  onCambiarCantidad,
  volver,
  tarjeta,
  comprobante,
  pie,
}: {
  lot: any;
  installmentsCount: number;
  onCambiarCantidad: (n: number) => void;
  volver?: Destino;
  /** Pago con tarjeta (Banchile). Se muestra solo si lot.pagoConTarjeta. */
  tarjeta: { onPagar: () => void; pagando: boolean; nota?: ReactNode };
  /** Comprobante de transferencia. */
  comprobante: {
    cargado: boolean;
    nombreArchivo?: string | null;
    onArchivo: (archivo: File) => void;
    onEnviar: () => void;
    enviando: boolean;
    idInput?: string;
  };
  /** Algo bajo el botón de enviar (aviso de la vista previa del admin). */
  pie?: ReactNode;
}) {
  const [arrastrando, setArrastrando] = useState(false);
  const [verPorQue, setVerPorQue] = useState(false);

  // Misma regla que la app movil (src/lib/planDePago.ts): mora historica (si
  // hay) + todas las cuotas vencidas, minimo una cuota.
  const reglas = reglasDePago(lot.upcomingInstallments);
  const overdueCount = reglas.cuotasVencidas;
  const mandatoryCount = reglas.minimoItems;
  const maxInstallmentsCount = reglas.maximoItems;

  const selectedInstallments = lot.upcomingInstallments?.slice(0, installmentsCount) || [];
  const realCuotas = selectedInstallments.filter((c: any) => c.number > 0);
  const cuotasBaseSum = realCuotas.reduce((acc: number, c: any) => acc + (c.baseAmount || c.amount), 0);
  const totalMoraCuotas = realCuotas.reduce((acc: number, c: any) => acc + (c.penaltyAmount || 0), 0);
  const { penaltyAmount, moraHistorica, totalAmount } = totalParaItems(lot.upcomingInstallments, installmentsCount);
  const minimo = totalParaItems(lot.upcomingInstallments, mandatoryCount);

  const hasMoraOrPenalty = penaltyAmount > 0 || moraHistorica > 0;
  const conTarjeta = !!lot.pagoConTarjeta;
  const alDia = lot.isUpToDate && !hasMoraOrPenalty;

  // Datos de la cuenta, con los mismos valores por defecto que antes.
  const bankName = lot.bank?.name || "Banco BCI";
  const bankType = lot.bank?.type || "Corriente";
  const bankAccount = lot.bank?.account || "12345678";
  const bankHolder = lot.bank?.holder || "Alimin SpA";
  const bankRut = lot.bank?.rut || "76.543.210-1";
  const bankEmail = lot.bank?.email || "inmobiliaria@aliminspa.cl";

  // Opciones del selector: las mismas que tenia cada variante de la pantalla.
  // Con mora se puede llegar hasta la ultima cuota; sin mora, hasta 12.
  const hastaOpciones = hasMoraOrPenalty ? maxInstallmentsCount : Math.min(12, lot.upcomingInstallments?.length || 1);
  const todasLasOpciones = Array.from({ length: Math.max(1, hastaOpciones - mandatoryCount + 1) }, (_, i) => {
    const q = mandatoryCount + i;
    const sel = lot.upcomingInstallments?.slice(0, q) || [];
    const reales = sel.filter((c: any) => c.number > 0);
    const total = totalParaItems(lot.upcomingInstallments, q).totalAmount;
    const label = formatInstallmentsLabel(reales) || `${reales.length} ${reales.length === 1 ? "Cuota" : "Cuotas"}`;
    return { q, cuotas: reales.length, total, label };
  });
  // Tope por pago con tarjeta (BANCHILE_MONTO_MAXIMO). Con tope, no se ofrecen
  // montos mayores; el minimo obligatorio siempre queda, aunque lo supere
  // (en ese caso se paga por transferencia).
  const tope: number | null = conTarjeta && lot.topeTarjeta ? Number(lot.topeTarjeta) : null;
  const opciones = tope ? todasLasOpciones.filter((o) => o.q === mandatoryCount || o.total <= tope) : todasLasOpciones;
  const minimoSuperaTope = !!tope && minimo.totalAmount > tope;
  const ultimaOpcion = opciones[opciones.length - 1]?.q ?? mandatoryCount;
  const cuotasElegidas = realCuotas.length;
  const cuotasMinimas = opciones[0]?.cuotas ?? 1;
  const adelantadas = Math.max(0, cuotasElegidas - cuotasMinimas);
  const puedeSumar = installmentsCount < ultimaOpcion;
  const puedeRestar = installmentsCount > mandatoryCount;
  const atajos = [0, 1, 2, 3, 5]
    .map((extra) => opciones.find((o) => o.cuotas === cuotasMinimas + extra))
    .filter((o): o is (typeof opciones)[number] => !!o);

  const idInput = comprobante.idInput || "receipt";
  const soltar = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setArrastrando(false);
    if (e.dataTransfer.files?.[0]) comprobante.onArchivo(e.dataTransfer.files[0]);
  };
  const arrastre = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") setArrastrando(true);
    else if (e.type === "dragleave") setArrastrando(false);
  };

  return (
    <div className="space-y-5 lg:space-y-6 animate-fade-in">
      <Encabezado
        titulo="Pagar"
        subtitulo={`${lot.projectName} · Lote ${lot.lotNumber}`}
        volver={volver}
        derecha={
          <Pastilla estado={alDia ? "ok" : "pendiente"} className="hidden sm:inline-flex">
            <span className={cn("w-1.5 h-1.5 rounded-full", alDia ? "bg-emerald-500" : "bg-amber-500")} />
            {alDia ? "Al día" : "Pago pendiente"}
          </Pastilla>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_420px] gap-5 lg:gap-6 items-start">
        {/* Izquierda: cuánto pagar y el detalle */}
        <div className="space-y-5">
          <Tarjeta className="p-5 sm:p-6 space-y-4 rounded-[24px]">
            <div>
              <Subtitulo className="text-base">¿Cuánto quieres pagar?</Subtitulo>
              <p className="text-[13px] text-tinta-2 mt-1">
                {hasMoraOrPenalty
                  ? "Primero se pagan las cuotas vencidas con su mora. Si quieres, puedes adelantar cuotas."
                  : "Paga tu próxima cuota o adelanta las que quieras."}
              </p>
            </div>

            {hasMoraOrPenalty ? (
              <div className="rounded-2xl p-3.5 bg-red-50 border border-red-200 flex items-center gap-3">
                <span className="w-9 h-9 rounded-[11px] bg-red-700 text-white flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-[18px] h-[18px]" strokeWidth={2.5} />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-titulo text-sm font-bold text-tinta">
                    {overdueCount === 1
                      ? "1 cuota vencida incluida"
                      : overdueCount > 1
                        ? `${overdueCount} cuotas vencidas incluidas`
                        : "Mora pendiente incluida"}
                    {moraHistorica > 0 && overdueCount > 0 ? " · más mora pendiente" : ""}
                  </p>
                  <p className="text-[12.5px] text-red-900">Se pagan sí o sí para quedar al día</p>
                </div>
                <span className="font-titulo text-sm font-bold text-tinta tabular-nums">{formatCLP(minimo.totalAmount)}</span>
              </div>
            ) : null}

            <div className="space-y-3">
              <p className="font-titulo text-[11px] font-bold uppercase tracking-[0.12em] text-suave">
                Cuotas a pagar
                {overdueCount > 0 ? ` (mínimo ${overdueCount} vencida${overdueCount > 1 ? "s" : ""})` : ""}
              </p>

              <div className="rounded-2xl border border-linea bg-fondo p-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onCambiarCantidad(installmentsCount - 1)}
                  disabled={!puedeRestar}
                  aria-label="Quitar una cuota"
                  className="w-12 h-12 rounded-xl bg-white border border-linea text-tinta flex items-center justify-center shrink-0 cursor-pointer hover:border-brand-300 hover:text-brand-600 disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <Minus className="w-5 h-5" strokeWidth={2.5} />
                </button>
                <div className="flex-1 min-w-0 text-center px-1">
                  <p className="font-titulo text-lg font-black text-tinta leading-tight">
                    {cuotasElegidas === 1 ? "1 cuota" : `${cuotasElegidas} cuotas`}
                    {adelantadas > 0 ? (
                      <span className="text-brand-600"> · {adelantadas} adelantada{adelantadas > 1 ? "s" : ""}</span>
                    ) : null}
                  </p>
                  <p className="text-[12px] text-suave truncate">
                    {opciones.find((o) => o.q === installmentsCount)?.label || ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onCambiarCantidad(installmentsCount + 1)}
                  disabled={!puedeSumar}
                  aria-label="Sumar una cuota"
                  className="w-12 h-12 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0 cursor-pointer hover:bg-brand-700 shadow-sm disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <Plus className="w-5 h-5" strokeWidth={2.5} />
                </button>
              </div>

              {opciones.length > 1 ? (
                <>
                  <p className="text-[12.5px] text-tinta-2 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-brand-600 shrink-0" strokeWidth={3} />
                    {puedeSumar
                      ? "Puedes pagar más de una cuota: toca + o elige una opción."
                      : tope
                        ? `Llegaste al máximo que se puede pagar con tarjeta (${formatCLP(tope)}).`
                        : "Llegaste al máximo de cuotas que puedes pagar ahora."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {atajos.map((o, i) => {
                      const activo = o.q === installmentsCount;
                      return (
                        <button
                          key={o.q}
                          type="button"
                          onClick={() => onCambiarCantidad(o.q)}
                          aria-pressed={activo}
                          className={cn(
                            "rounded-xl border px-3 py-2 text-left cursor-pointer transition-colors",
                            activo ? "border-brand-500 bg-brand-50 ring-2 ring-brand-500/15" : "border-linea bg-white hover:border-brand-300"
                          )}
                        >
                          <span className="block font-titulo text-[12.5px] font-bold text-tinta">
                            {i === 0
                              ? hasMoraOrPenalty
                                ? "Solo lo vencido"
                                : o.cuotas === 1
                                  ? "1 cuota"
                                  : `${o.cuotas} cuotas`
                              : `+${o.cuotas - cuotasMinimas} cuota${o.cuotas - cuotasMinimas > 1 ? "s" : ""}`}
                          </span>
                          <span className="block text-[12px] text-suave tabular-nums">{formatCLP(o.total)}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}

              {opciones.length > atajos.length ? (
                <div className="relative">
                  <label htmlFor="cuotasSelect" className="sr-only">
                    Todas las opciones de cuotas
                  </label>
                  <select
                    id="cuotasSelect"
                    value={installmentsCount}
                    onChange={(e) => onCambiarCantidad(Number(e.target.value))}
                    className="w-full min-h-[46px] pl-4 pr-11 bg-white border border-linea rounded-xl text-[12.5px] font-semibold text-tinta-2 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10 focus:outline-none cursor-pointer appearance-none"
                  >
                    {opciones.map((o) => (
                      <option key={o.q} value={o.q}>
                        {o.label} — {formatCLP(o.total)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-5 h-5 text-tinta-2 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              ) : null}
            </div>
          </Tarjeta>

          <Tarjeta className="overflow-hidden rounded-[24px]">
            <div className="px-5 sm:px-6 pt-5 pb-2 flex items-center justify-between gap-3">
              <Subtitulo className="text-[15px]">Detalle del pago</Subtitulo>
              <span className="text-xs text-suave">
                {realCuotas.length === 1 ? "1 cuota" : `${realCuotas.length} cuotas`}
              </span>
            </div>

            {moraHistorica > 0 ? (
              <div className="px-5 sm:px-6 py-3.5 border-b border-linea-suave flex items-start justify-between gap-3">
                <div>
                  <p className="font-titulo text-sm font-bold text-tinta">Intereses anteriores</p>
                  <p className="text-[12.5px] text-red-700">Mora histórica acumulada (acuerdo fijo)</p>
                </div>
                <span className="font-titulo text-sm font-bold text-red-700 tabular-nums">{formatCLP(moraHistorica)}</span>
              </div>
            ) : null}

            {realCuotas.map((c: any) => {
              const base = c.baseAmount || c.amount;
              const enGracia = c.isOverdue && !c.hasPenalty && !(c.penaltyAmount > 0);
              return (
                <div key={c.number} className="px-5 sm:px-6 py-3.5 border-b border-linea-suave space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-titulo text-sm font-bold text-tinta">
                        Cuota #{c.number} <span className="text-suave font-semibold">de {lot.totalCuotas}</span>
                      </p>
                      {estadoCuota(c)}
                    </div>
                    <span className="font-titulo text-sm font-bold text-tinta tabular-nums">{formatCLP(base + (c.penaltyAmount || 0))}</span>
                  </div>
                  {c.cuotaUF ? (
                    <>
                      {/* Cuota con parte en UF (anexo): la cuota en pesos y las
                          UF pasadas a pesos con la UF del dia 5 de ese mes. */}
                      <div className="flex justify-between gap-3 text-[12.5px] text-suave">
                        <span>
                          Cuota base · {c.isOverdue ? "venció" : "vence"} {fechaCorta(c.interestStartDate || c.dueDate)}
                        </span>
                        <span className="tabular-nums">{formatCLP(c.cuotaUF.montoPesos)}</span>
                      </div>
                      <div className="flex justify-between gap-3 text-[12.5px] text-suave">
                        <span>
                          Cuota UF · {c.cuotaUF.uf.toLocaleString("es-CL", { maximumFractionDigits: 4 })} UF ×{" "}
                          {c.cuotaUF.valorUF != null
                            ? `$${c.cuotaUF.valorUF.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                            : "UF pendiente"}
                          {c.cuotaUF.estimado ? " (estimada)" : ` (UF del ${fechaCorta(c.cuotaUF.fechaUF + "T12:00:00Z")})`}
                        </span>
                        <span className="tabular-nums">{formatCLP(c.cuotaUF.montoUF)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between gap-3 text-[12.5px] text-suave">
                      <span>
                        Cuota base · {c.isOverdue ? "venció" : "vence"} {fechaCorta(c.interestStartDate || c.dueDate)}
                      </span>
                      <span className="tabular-nums">{formatCLP(base)}</span>
                    </div>
                  )}
                  {c.penaltyAmount > 0 || c.lateDays > 0 ? (
                    <div className="flex justify-between gap-3 text-[12.5px] text-red-700">
                      <span>
                        Mora · {c.lateDays || 0} días × {formatCLP(c.dailyPenalty || lot.dailyPenalty || 1500)}
                      </span>
                      <span className="tabular-nums">{formatCLP(c.penaltyAmount || 0)}</span>
                    </div>
                  ) : enGracia ? (
                    <p className="text-[12.5px] text-emerald-700">
                      Sin multa hasta el {fechaCorta(diaAnterior(c.interestStartDate), false)}
                    </p>
                  ) : null}
                  {c.moraCredit > 0 ? (
                    <div className="flex justify-between gap-3 text-[12.5px] text-emerald-700">
                      <span>Abono a intereses ya aplicado</span>
                      <span className="tabular-nums">-{formatCLP(c.moraCredit)}</span>
                    </div>
                  ) : null}
                </div>
              );
            })}

            {hasMoraOrPenalty ? (
              <div className="px-5 sm:px-6 py-4 space-y-3">
                <button
                  type="button"
                  aria-expanded={verPorQue}
                  onClick={() => setVerPorQue((v) => !v)}
                  className="font-titulo text-[13px] font-bold text-brand-600 hover:text-brand-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Por qué se paga primero la mora
                  <ChevronDown className={cn("w-4 h-4 transition-transform", verPorQue && "rotate-180")} />
                </button>
                {verPorQue ? (
                  <div className="grid gap-3">
                    <div className="rounded-2xl bg-fondo border border-linea-suave p-4">
                      <p className="font-titulo text-[13px] font-bold text-tinta">Artículo 1559 del Código Civil: Intereses moratorios</p>
                      <p className="text-[12.5px] text-tinta-2 mt-1 leading-relaxed">
                        Establece que los intereses moratorios siguen corriendo hasta el pago íntegro de la obligación. Si el pago no
                        incluye los intereses, la obligación no está extinguida y los intereses continúan devengándose.
                      </p>
                    </div>
                    <div className="rounded-2xl bg-fondo border border-linea-suave p-4">
                      <p className="font-titulo text-[13px] font-bold text-tinta">Artículo 1595 del Código Civil: Imputación del pago</p>
                      <p className="text-[12.5px] text-tinta-2 mt-1 leading-relaxed">
                        Cuando hay capital e intereses, el pago se imputa primero a los intereses y luego al capital. Esto significa que si
                        alguien paga solo la cuota sin los intereses, está cubriendo los intereses.
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Tarjeta>
        </div>

        {/* Derecha: total y cómo pagar */}
        <div className="space-y-5 xl:sticky xl:top-6">
          <Tarjeta className="rounded-[24px] shadow-tarjeta overflow-hidden">
            <div className="p-5 sm:p-6 space-y-3">
              <Etiqueta className="text-suave">Total a pagar</Etiqueta>
              <p className="font-titulo text-[34px] leading-none font-black text-tinta tabular-nums">{formatCLP(totalAmount)}</p>
              <div className="pt-2 space-y-1.5 text-[13px]">
                <div className="flex justify-between gap-3 text-tinta-2">
                  <span>
                    {realCuotas.length > 1 && realCuotas.some((c: any) => c.cuotaUF)
                      ? `Cuotas (${realCuotas.length}, con UF)`
                      : `Cuotas (${realCuotas.length} × ${formatCLP(realCuotas[0]?.baseAmount || realCuotas[0]?.amount || 0)})`}
                  </span>
                  <span className="font-titulo font-bold text-tinta tabular-nums">{formatCLP(cuotasBaseSum)}</span>
                </div>
                {totalMoraCuotas > 0 ? (
                  <div className="flex justify-between gap-3 text-tinta-2">
                    <span>Mora de las cuotas</span>
                    <span className="font-titulo font-bold text-red-700 tabular-nums">{formatCLP(totalMoraCuotas)}</span>
                  </div>
                ) : null}
                {moraHistorica > 0 ? (
                  <div className="flex justify-between gap-3 text-tinta-2">
                    <span>Mora histórica</span>
                    <span className="font-titulo font-bold text-red-700 tabular-nums">{formatCLP(moraHistorica)}</span>
                  </div>
                ) : null}
              </div>
            </div>

            {conTarjeta ? (
              <div className="p-5 sm:p-6 pt-5 border-t border-linea-suave bg-gradient-to-b from-brand-50/60 to-white space-y-4">
                <div className="flex items-start gap-3">
                  <CuadroIcono icono={CreditCard} className="bg-white border border-brand-100" />
                  <div>
                    <h4 className="font-titulo text-sm font-bold text-tinta">Paga con tarjeta de crédito o débito</h4>
                    <p className="text-[12.5px] text-tinta-2 mt-0.5">
                      Pago seguro en Banchile Pagos. Se confirma al instante y tu recibo queda en Documentos.
                    </p>
                  </div>
                </div>
                <MarcasTarjeta />
                {minimoSuperaTope ? (
                  <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-[12.5px] text-amber-900">
                    Lo que tienes vencido ({formatCLP(minimo.totalAmount)}) supera el máximo de {formatCLP(tope!)} por pago con
                    tarjeta. Págalo por transferencia y adjunta tu comprobante.
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={tarjeta.onPagar}
                  disabled={tarjeta.pagando || (!!tope && totalAmount > tope)}
                  className={claseBoton("principal", "w-full disabled:cursor-not-allowed disabled:opacity-60")}
                >
                  {tarjeta.pagando ? (
                    <>
                      <Loader2 className="w-[18px] h-[18px] animate-spin" />
                      Conectando con el banco...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-[18px] h-[18px]" strokeWidth={2.4} />
                      Pagar {formatCLP(totalAmount)} con tarjeta
                    </>
                  )}
                </button>
                <p className="flex items-center justify-center gap-1.5 text-[11.5px] text-suave">
                  <Lock className="w-3.5 h-3.5" /> Tus datos de tarjeta los recibe el banco, no Alimin.
                </p>
                {tarjeta.nota}
              </div>
            ) : null}
          </Tarjeta>

          {/* Transferencia */}
          <Tarjeta className="rounded-[24px] overflow-hidden">
            <div className="px-5 sm:px-6 pt-5 pb-3">
              <h4 className="font-titulo text-sm font-bold text-tinta">
                {conTarjeta
                  ? "¿Problemas con la tarjeta? Transfiere a estos datos y adjunta tu comprobante"
                  : "Realiza tu transferencia a estos datos"}
              </h4>
            </div>
            <div>
              {[
                { label: "Banco", value: bankName },
                { label: "Tipo de cuenta", value: `${bankType} #${bankAccount}` },
                { label: "RUT", value: bankRut },
                { label: "Nombre", value: bankHolder },
                { label: "Correo", value: bankEmail },
              ].map((item) => (
                <div key={item.label} className="px-5 sm:px-6 py-2.5 border-t border-linea-suave flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11.5px] text-suave">{item.label}</p>
                    <p className="font-titulo text-sm font-bold text-tinta truncate">{item.value}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copiar(item.value, item.label)}
                    className="w-9 h-9 rounded-xl text-suave hover:text-brand-600 hover:bg-brand-50 flex items-center justify-center shrink-0 cursor-pointer"
                    title="Copiar"
                    aria-label={`Copiar ${item.label}`}
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <p className="mx-5 sm:mx-6 mb-5 mt-2 rounded-xl bg-brand-50 px-3 py-2.5 text-[12.5px] text-brand-700 font-medium flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-px" />
              Transfiere exactamente el monto indicado para facilitar la conciliación
            </p>
          </Tarjeta>

          {/* Comprobante */}
          <Tarjeta id="comprobante" className="rounded-[24px] p-5 sm:p-6 space-y-4 scroll-mt-24">
            <h4 className="font-titulo text-sm font-bold text-tinta">Sube tu comprobante de transferencia</h4>
            <input
              type="file"
              id={idInput}
              accept="image/*,.pdf"
              onChange={(e) => {
                const archivo = e.target.files?.[0];
                if (archivo) comprobante.onArchivo(archivo);
              }}
              className="hidden"
            />
            <label
              htmlFor={idInput}
              onDragEnter={arrastre}
              onDragOver={arrastre}
              onDragLeave={arrastre}
              onDrop={soltar}
              className={cn(
                "flex flex-col items-center justify-center py-8 px-4 border-2 border-dashed rounded-2xl cursor-pointer transition-all text-center",
                comprobante.cargado ? "border-brand-500 bg-brand-50/40" : "border-linea hover:border-brand-300 bg-fondo/60",
                arrastrando && "border-brand-500 bg-brand-50"
              )}
            >
              {comprobante.cargado ? (
                <>
                  <span className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mb-3 border border-emerald-200">
                    <FileCheck className="w-6 h-6" />
                  </span>
                  <p className="font-titulo text-[13px] font-bold text-tinta">Comprobante cargado</p>
                  <p className="text-[12px] text-suave mt-0.5">{comprobante.nombreArchivo || "Haz clic o arrastra otro para reemplazarlo"}</p>
                </>
              ) : (
                <>
                  <span className="w-12 h-12 rounded-2xl bg-white text-brand-600 flex items-center justify-center mb-3 border border-linea">
                    <Upload className="w-5 h-5" />
                  </span>
                  <p className="font-titulo text-[13px] font-bold text-tinta">Arrastra tu archivo o haz clic aquí</p>
                  <p className="text-[12px] text-suave mt-0.5">PDF, JPG o PNG (máx. 10 MB)</p>
                </>
              )}
            </label>
            <button
              type="button"
              onClick={comprobante.onEnviar}
              disabled={comprobante.enviando || !comprobante.cargado}
              className={claseBoton(comprobante.cargado ? "oscuro" : "secundario", "w-full")}
            >
              {comprobante.enviando ? (
                <>
                  <Loader2 className="w-[18px] h-[18px] animate-spin" /> Enviando comprobante...
                </>
              ) : (
                "Enviar comprobante de pago"
              )}
            </button>
            <p className="text-[12px] text-suave text-center">El equipo revisará y confirmará tu pago en menos de 24 horas.</p>
            {pie}
          </Tarjeta>
        </div>
      </div>
    </div>
  );
}
