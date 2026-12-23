"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  CreditCard,
  Download,
  FileText,
  Landmark,
  MessageCircle,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { formatCLP, downloadDocument, comprobanteCubreCuota, urlReciboOficial, cn } from "@/lib/utils";
import { fechaDePagoComprobante } from "@/lib/receiptDocs";
import { reglasDePago, totalParaItems } from "@/lib/planDePago";
import { soporteDe } from "@/lib/soporteCliente";
import HistorialTarjeta from "./HistorialTarjeta";
import { claseBoton, CuadroIcono, fechaCorta, Fila, iniciales, nombreVisible, Pastilla, saludo, Subtitulo, Tarjeta } from "./ui";

/**
 * Inicio del portal del cliente, con el diseño de la app movil (pantalla
 * Inicio de alimin-app): tarjeta verde con el saldo, aviso de cuotas vencidas,
 * atajos, ultimos movimientos y documentos. La usan /user y la "Vista Cliente"
 * del admin, para que las dos se vean igual.
 *
 * Solo presentacion: los montos vienen del servidor (cargarTerrenosDelUsuario)
 * y el minimo para quedar al dia sale de las mismas reglas que la pantalla de
 * pago (src/lib/planDePago.ts).
 */

/** Ir a otra pantalla: un link en el portal, un cambio de pestaña en el admin. */
export type Destino = string | (() => void);

/**
 * Historial de cuotas pagadas mas la proxima pendiente. Es el mismo armado que
 * tenia la tabla "Historial de Pagos" del portal y de la vista del admin.
 */
export function armarHistorial(lot: any) {
  const historial: any[] = [];

  // 1. Cuotas pagadas
  for (let i = lot.paidCuotas; i >= 1; i--) {
    const matchingReceipt = lot.receipts?.find((r: any) => comprobanteCubreCuota(r, i));

    // Vencimiento pactado de la cuota: a qué mes corresponde. Si la reserva no
    // tiene fecha de inicio de cuotas, se estima retrocediendo desde la próxima.
    let dueDate = new Date(lot.nextDueDate || new Date());
    dueDate.setMonth(dueDate.getMonth() - (lot.paidCuotas - i + 1));
    if (lot.paidInstallmentDueDates?.[i]) {
      dueDate = new Date(lot.paidInstallmentDueDates[i]);
    }

    // Fecha en que el cliente pagó. Solo existe si hay un comprobante detrás:
    // una cuota migrada o registrada a mano no tiene nada que mostrar.
    const payDate = fechaDePagoComprobante(matchingReceipt);

    historial.push({
      numero: i,
      cuota: `Cuota #${String(i).padStart(2, "0")}`,
      vencimiento: fechaCorta(dueDate),
      fechaPago: payDate ? fechaCorta(payDate) : "—",
      // Monto PACTADO de esta cuota, no el total del comprobante: una sola
      // transferencia puede cubrir varias cuotas (y traer los intereses de la
      // mora encima), y usar su total repetía la suma completa en cada fila.
      monto: formatCLP(lot.paidInstallmentAmounts?.[i] || matchingReceipt?.amount_clp || lot.valor_cuota),
      estado: "Pagado",
      // El recibo oficial siempre está disponible para una cuota pagada: se
      // emite al vuelo, con o sin comprobante del cliente detrás.
      comprobanteDigital: urlReciboOficial(lot.reservationId, i, matchingReceipt?.id),
      comprobanteCliente: matchingReceipt ? `/api/documents/${matchingReceipt.id}` : null,
    });
  }

  // 2. Próxima cuota pendiente (si el plan no está terminado)
  if (lot.paidCuotas < lot.totalCuotas) {
    const nextInstallment = lot.upcomingInstallments?.find((c: any) => c.number === lot.paidCuotas + 1);
    historial.push({
      numero: lot.paidCuotas + 1,
      cuota: `Cuota #${String(lot.paidCuotas + 1).padStart(2, "0")}`,
      vencimiento: fechaCorta(lot.nextDueDate),
      fechaPago: "—",
      monto: formatCLP(nextInstallment?.amount || lot.valor_cuota),
      estado: "Pendiente",
      comprobante: null,
    });
  }

  return historial;
}

function irA(destino: Destino, clase: string, contenido: ReactNode, etiqueta?: string) {
  return typeof destino === "string" ? (
    <Link href={destino} className={clase} aria-label={etiqueta}>
      {contenido}
    </Link>
  ) : (
    <button type="button" onClick={destino} className={clase} aria-label={etiqueta}>
      {contenido}
    </button>
  );
}

export default function InicioCliente({
  lot,
  lots = [lot],
  onCambiarLote,
  nombre,
  pagar,
  subirComprobante,
  documentos,
  notificaciones = [],
  onLeerNotificacion,
  accionHistorial,
  abajo,
}: {
  lot: any;
  lots?: any[];
  onCambiarLote?: (indice: number) => void;
  nombre?: string | null;
  pagar: Destino;
  subirComprobante?: Destino;
  documentos: Destino;
  notificaciones?: any[];
  onLeerNotificacion?: (id: string) => void;
  /** Botones extra por fila del historial (postventa: adjuntar comprobante). */
  accionHistorial?: (item: any) => ReactNode;
  /** Algo para mostrar al final (la encuesta NPS en el portal). */
  abajo?: ReactNode;
}) {
  const [paginaHistorial, setPaginaHistorial] = useState(1);
  const [eligiendoLote, setEligiendoLote] = useState(false);

  const cuotas = lot.upcomingInstallments || [];
  const reglas = reglasDePago(cuotas);
  const minimo = totalParaItems(cuotas, reglas.minimoItems);
  const conMora = reglas.cuotasConMulta > 0 || reglas.tieneHistorica;
  const vencidas = reglas.cuotasConMulta;
  // Lo que se exige para quedar al dia, cuota por cuota (mismo minimo que la
  // pantalla de pago), para mostrar de donde sale cada peso.
  const desglose = cuotas.slice(0, reglas.minimoItems);
  const historica = desglose.find((c: any) => c.number === 0 || c.isHistorical);
  const atrasadas = desglose.filter((c: any) => c.number > 0);
  const MAX_FILAS = 3;
  const proxima = cuotas.find((c: any) => c.number > 0);
  const planTerminado = lot.paidCuotas >= lot.totalCuotas;
  const saldo = (lot.pendingBalance || 0) + (conMora ? lot.penaltyAmount || 0 : 0);
  const progreso = Math.min(100, Math.max(0, Number(lot.acquisitionProgress) || 0));
  const soporte = soporteDe(lot.projectSlug);
  const linkSoporte = soporte.link(
    `Hola ${soporte.nombre}, te escribo desde el portal de pagos por mi Lote ${lot.lotNumber} de ${lot.projectName}`
  );

  const historial = armarHistorial(lot);
  const paginas = Math.max(1, Math.ceil(historial.length / 5));

  const contratoDoc = lot.documents?.find(
    (d: any) => d.name?.toLowerCase().includes("contrato") || d.category?.toLowerCase().includes("contrato")
  );
  const certificadoDoc = lot.documents?.find(
    (d: any) => d.name?.toLowerCase().includes("certificado") || d.category?.toLowerCase().includes("certificado")
  );
  const fichaDoc = lot.documents?.find(
    (d: any) =>
      d.name?.toLowerCase().includes("ficha") ||
      d.name?.toLowerCase().includes("tecnica") ||
      d.category?.toLowerCase().includes("ficha")
  );

  const noLeidas = notificaciones.filter((n: any) => !n.read);
  const hoy = new Date();
  const diasProxima = proxima?.dueDate
    ? Math.round((new Date(proxima.dueDate).setHours(0, 0, 0, 0) - new Date(hoy).setHours(0, 0, 0, 0)) / 86_400_000)
    : null;

  return (
    <div className="space-y-5 lg:space-y-6">
      {/* Avisos sin leer */}
      {noLeidas.map((n: any) => (
        <Tarjeta key={n.id} className="p-4 sm:p-5 flex items-start sm:items-center gap-4 border-red-200">
          <CuadroIcono icono={AlertTriangle} className="bg-red-50 text-red-700" />
          <div className="flex-1 min-w-0">
            <p className="font-titulo text-sm font-bold text-tinta">{n.title}</p>
            <p className="text-[13px] text-tinta-2 mt-0.5">{n.message}</p>
          </div>
          {onLeerNotificacion ? (
            <button
              onClick={() => onLeerNotificacion(n.id)}
              className="px-4 py-2 rounded-xl bg-white border border-linea font-titulo text-xs font-bold text-tinta hover:bg-fondo shrink-0 cursor-pointer"
            >
              Entendido
            </button>
          ) : null}
        </Tarjeta>
      ))}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-5 lg:gap-6 items-stretch">
        {/* Tarjeta verde: saludo, terreno, saldo y avance */}
        <section
          className={cn(
            "relative overflow-hidden rounded-[28px] bg-hero text-white px-5 sm:px-7 pt-6 flex flex-col gap-5",
            conMora ? "pb-[76px] lg:pb-7" : "pb-7"
          )}
        >
          {/* Brillo suave de fondo, como la tarjeta de un banco */}
          <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 w-72 h-72 rounded-full bg-white/10" />
          <div aria-hidden className="pointer-events-none absolute right-24 -bottom-32 w-64 h-64 rounded-full bg-white/[0.06]" />

          <div className="relative flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-white/20 border border-white/35 flex items-center justify-center font-titulo text-[15px] font-bold">
              {iniciales(nombre || lot.clientName)}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[13px] text-white/90">{saludo()},</p>
              <p className="font-titulo text-lg font-extrabold truncate">{nombreVisible(nombre || lot.clientName)}</p>
            </div>
            {noLeidas.length ? (
              <span className="relative w-11 h-11 rounded-[14px] bg-white/20 border border-white/30 flex items-center justify-center" title={`${noLeidas.length} aviso(s) sin leer`}>
                <Bell className="w-5 h-5" />
                <span className="absolute top-2 right-2.5 w-2.5 h-2.5 rounded-full bg-red-400" />
              </span>
            ) : null}
          </div>

          <div className="relative">
            <button
              type="button"
              disabled={lots.length < 2 || !onCambiarLote}
              onClick={() => setEligiendoLote((v) => !v)}
              className="max-w-full min-h-[34px] pl-2.5 pr-3 rounded-full bg-white/20 border border-white/30 inline-flex items-center gap-2 font-titulo text-[12.5px] font-bold enabled:cursor-pointer enabled:hover:bg-white/25"
              aria-expanded={eligiendoLote}
            >
              <span className={cn("w-2 h-2 rounded-full shrink-0", conMora ? "bg-red-400" : "bg-white")} />
              <span className="truncate">{lot.projectName} · Lote {lot.lotNumber}</span>
              {lots.length > 1 && onCambiarLote ? <ChevronDown className="w-3.5 h-3.5" strokeWidth={2.5} /> : null}
            </button>
            {eligiendoLote && lots.length > 1 && onCambiarLote ? (
              <div className="absolute z-20 mt-2 w-72 max-w-full bg-white rounded-2xl shadow-flotante border border-linea overflow-hidden text-tinta">
                <p className="px-4 pt-3 pb-1 font-titulo text-[11px] font-bold uppercase tracking-wider text-suave">Tus terrenos</p>
                {lots.map((l: any, i: number) => (
                  <button
                    key={l.reservationId}
                    type="button"
                    onClick={() => {
                      onCambiarLote(i);
                      setEligiendoLote(false);
                      setPaginaHistorial(1);
                    }}
                    className={cn(
                      "w-full text-left px-4 py-3 flex items-center justify-between gap-2 hover:bg-fondo cursor-pointer",
                      l.reservationId === lot.reservationId && "bg-brand-50"
                    )}
                  >
                    <span className="font-titulo text-sm font-bold">Lote {l.lotNumber}</span>
                    <span className="text-xs text-suave truncate">{l.projectName}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="relative">
            <p className="text-[13px] text-white/90">Saldo por pagar</p>
            <p className="font-titulo text-[36px] sm:text-[42px] leading-[1.1] font-black tracking-tight tabular-nums">{formatCLP(saldo)}</p>
            {!conMora ? (
              <span className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 text-brand-700 font-titulo text-xs font-bold">
                <Check className="w-3.5 h-3.5" strokeWidth={3} /> Estás al día
              </span>
            ) : null}
          </div>

          {/* Datos del plan, como el detalle de una cuenta en la app de un banco */}
          <div className="relative hidden sm:grid grid-cols-3 gap-2.5 mt-auto">
            {[
              { etiqueta: "Valor cuota", valor: formatCLP(proxima?.cuotaUF?.total ?? lot.valor_cuota) },
              { etiqueta: "Cuotas restantes", valor: String(Math.max(0, lot.totalCuotas - lot.paidCuotas)) },
              {
                etiqueta: proxima?.isOverdue ? "Vencida desde" : "Próximo vencimiento",
                valor: planTerminado ? "—" : fechaCorta(proxima?.dueDate || lot.nextDueDate),
              },
            ].map((d) => (
              <div key={d.etiqueta} className="rounded-2xl bg-white/15 border border-white/20 px-3.5 py-2.5 backdrop-blur-[2px]">
                <p className="text-[11.5px] text-white/85">{d.etiqueta}</p>
                <p className="font-titulo text-[15px] font-bold tabular-nums truncate">{d.valor}</p>
              </div>
            ))}
          </div>

          <div className="relative space-y-2 sm:mt-0 mt-auto">
            <div
              className="h-2.5 rounded-full bg-white/25 overflow-hidden"
              role="progressbar"
              aria-valuenow={progreso}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Plan pagado al ${progreso} por ciento`}
            >
              <div className="h-full rounded-full bg-white transition-all duration-700" style={{ width: `${progreso}%` }} />
            </div>
            <div className="flex justify-between gap-3 text-[12.5px] text-white/90">
              <span>
                <b className="font-titulo text-white">{lot.paidCuotas}</b> de {lot.totalCuotas} cuotas · {progreso}%
              </span>
              <span>
                Pagado <b className="font-titulo text-white">{formatCLP(lot.totalPaid)}</b>
              </span>
            </div>
          </div>
        </section>

        {/* Al lado (escritorio) o encima del borde de la tarjeta verde (celular) */}
        {conMora ? (
          <Tarjeta className="relative z-10 -mt-[60px] mx-2 sm:mx-4 lg:m-0 rounded-[26px] border-red-200 shadow-tarjeta overflow-hidden flex flex-col">
            <div className="p-5 space-y-4 flex-1">
              <div className="flex items-center justify-between">
                <Pastilla estado="vencida">
                  {vencidas === 1 ? "1 cuota vencida" : vencidas > 1 ? `${vencidas} cuotas vencidas` : "Intereses pendientes"}
                </Pastilla>
                {lot.lateDays ? <span className="font-titulo text-xs font-bold text-red-700">Con multa</span> : null}
              </div>
              <div>
                <p className="text-[13px] text-tinta-2">Para quedar al día</p>
                <p className="font-titulo text-[34px] leading-tight font-black text-tinta tabular-nums">{formatCLP(minimo.totalAmount)}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-[14px] bg-[#f6f8f5] px-3 py-2.5">
                  <p className="text-[12.5px] text-suave">Cuotas</p>
                  <p className="font-titulo text-[15px] font-bold text-tinta tabular-nums">{formatCLP(minimo.baseAmount)}</p>
                </div>
                <div className="rounded-[14px] bg-red-50 px-3 py-2.5">
                  <p className="text-[12.5px] text-red-800">Mora</p>
                  <p className="font-titulo text-[15px] font-bold text-red-700 tabular-nums">
                    {formatCLP(minimo.penaltyAmount + minimo.moraHistorica)}
                  </p>
                </div>
              </div>
              <div className="rounded-[16px] border border-linea-suave divide-y divide-linea-suave">
                <p className="px-3.5 pt-3 pb-2 font-titulo text-[11px] font-bold uppercase tracking-[0.12em] text-suave">
                  De dónde sale este monto
                </p>
                {historica ? (
                  <div className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-titulo text-[13px] font-bold text-tinta">Intereses anteriores</p>
                      <p className="text-[12px] text-suave">Mora acumulada de atrasos pasados</p>
                    </div>
                    <span className="font-titulo text-[13px] font-bold text-red-700 tabular-nums">
                      {formatCLP(historica.penaltyAmount || historica.amount || 0)}
                    </span>
                  </div>
                ) : null}
                {atrasadas.slice(0, MAX_FILAS).map((c: any) => {
                  const base = c.baseAmount || c.amount || 0;
                  const interes = c.penaltyAmount || 0;
                  const dias = c.lateDays || 0;
                  const tasa = c.dailyPenalty || lot.dailyPenalty;
                  const sinInteresHasta = c.interestStartDate
                    ? new Date(new Date(c.interestStartDate).getTime() - 24 * 60 * 60 * 1000)
                    : null;
                  return (
                    <div key={c.number} className="px-3.5 py-2.5 space-y-1">
                      <div className="flex items-start justify-between gap-3">
                        <p className="font-titulo text-[13px] font-bold text-tinta">
                          Cuota #{c.number}
                          <span className="font-semibold text-suave"> · venció el {fechaCorta(c.dueDate, false)}</span>
                        </p>
                        <span className="font-titulo text-[13px] font-bold text-tinta tabular-nums">{formatCLP(base + interes)}</span>
                      </div>
                      <div className="flex justify-between gap-3 text-[12px] text-tinta-2">
                        <span>Valor de la cuota</span>
                        <span className="tabular-nums">{formatCLP(base)}</span>
                      </div>
                      {interes > 0 ? (
                        <div className="text-[12px] text-red-700">
                          <div className="flex justify-between gap-3">
                            <span>Interés: {dias > 0 ? `${dias} ${dias === 1 ? "día" : "días"} × ${formatCLP(tasa)}` : "por atraso"}</span>
                            <span className="tabular-nums">+{formatCLP(interes)}</span>
                          </div>
                          {c.interestStartDate || c.moraCredit > 0 ? (
                            <p className="text-[11.5px] text-suave">
                              {c.interestStartDate ? `Contado desde el ${fechaCorta(c.interestStartDate, false)}, pasados los días de gracia` : ""}
                              {c.moraCredit > 0 ? `${c.interestStartDate ? ". " : ""}Ya descontamos tu abono de ${formatCLP(c.moraCredit)}` : ""}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-[12px] text-emerald-700">
                          {sinInteresHasta ? `Sin interés si pagas hasta el ${fechaCorta(sinInteresHasta, false)}` : "Todavía sin interés"}
                        </p>
                      )}
                    </div>
                  );
                })}
                {atrasadas.length > MAX_FILAS ? (
                  <p className="px-3.5 py-2.5 text-[12px] text-suave">
                    y {atrasadas.length - MAX_FILAS} cuota{atrasadas.length - MAX_FILAS > 1 ? "s" : ""} más: el detalle completo está en Pagar.
                  </p>
                ) : null}
              </div>
              <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-tinta-2">
                <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-red-700" />
                Cada cuota tiene unos días de gracia sin interés. Después suma {formatCLP(lot.dailyPenalty)} por día hasta que la pagues.
              </p>
            </div>
            <div className="p-5 pt-4 border-t border-[#f3e1e1] grid gap-2">
              {irA(pagar, claseBoton("principal"), <>Ponerme al día <ArrowRight className="w-[18px] h-[18px]" strokeWidth={2.4} /></>)}
              {irA(subirComprobante || pagar, claseBoton("secundario"), <>Ya pagué, subir comprobante</>)}
            </div>
          </Tarjeta>
        ) : planTerminado ? (
          <Tarjeta className="p-6 shadow-tarjeta flex flex-col items-center justify-center text-center gap-3 rounded-[26px]">
            <CuadroIcono icono={CheckCircle2} tamano="w-14 h-14" className="rounded-2xl" />
            <Subtitulo>Plan completado</Subtitulo>
            <p className="text-sm text-tinta-2">Pagaste todas tus cuotas. ¡Felicitaciones!</p>
          </Tarjeta>
        ) : (
          <Tarjeta className="p-5 sm:p-6 shadow-tarjeta flex flex-col justify-between gap-5 rounded-[26px]">
            <div className="flex items-center gap-4">
              <div className="w-[58px] h-16 rounded-2xl bg-brand-50 border border-brand-200 flex flex-col items-center justify-center shrink-0">
                <span className="font-titulo text-[11px] font-bold tracking-wider text-brand-600">
                  {proxima?.dueDate ? fechaCorta(proxima.dueDate, false).split(" ")[1]?.toUpperCase() : "—"}
                </span>
                <span className="font-titulo text-2xl font-black text-brand-700 leading-none">
                  {proxima?.dueDate ? fechaCorta(proxima.dueDate, false).split(" ")[0] : "—"}
                </span>
              </div>
              <div className="min-w-0">
                <p className="font-titulo text-[11px] font-bold uppercase tracking-[0.12em] text-suave">
                  Próxima cuota{proxima ? ` · N° ${proxima.number}` : ""}
                </p>
                <p className="font-titulo text-2xl font-black text-tinta tabular-nums">
                  {formatCLP(proxima?.amount || lot.valor_cuota)}
                </p>
                <p className="text-[12.5px] text-tinta-2">
                  {diasProxima === null
                    ? ""
                    : diasProxima > 0
                      ? `Vence en ${diasProxima} día${diasProxima === 1 ? "" : "s"} · sin intereses`
                      : diasProxima === 0
                        ? "Vence hoy"
                        : `Venció el ${fechaCorta(proxima?.dueDate, false)} · en gracia`}
                </p>
              </div>
            </div>
            {irA(pagar, claseBoton("principal", "w-full"), <>{lot.pagoConTarjeta ? "Pagar cuota" : "Transferir cuota"} <ArrowRight className="w-[18px] h-[18px]" strokeWidth={2.4} /></>)}
          </Tarjeta>
        )}
      </div>

      {/* Atajos, como la fila de botones de la app */}
      <nav aria-label="Atajos" className="grid grid-cols-4 gap-2 sm:gap-4">
        {[
          // Sin tarjeta (mientras Banchile esta en pruebas, todo cliente real) no
          // decir "Pagar" con icono de tarjeta: se paga por transferencia.
          { icono: lot.pagoConTarjeta ? CreditCard : Landmark, texto: lot.pagoConTarjeta ? "Pagar cuota" : "Transferir", destino: pagar, principal: true },
          { icono: Upload, texto: "Subir comprobante", destino: subirComprobante || pagar },
          { icono: FileText, texto: "Documentos", destino: documentos },
        ].map((a) => (
          <div key={a.texto}>
            {irA(
              a.destino,
              "group w-full flex flex-col sm:flex-row items-center gap-2 sm:gap-3 sm:bg-white sm:border sm:border-linea sm:rounded-[20px] sm:p-3.5 sm:hover:border-brand-200 sm:hover:shadow-tarjeta transition-all cursor-pointer",
              <>
                <span
                  className={cn(
                    "w-14 h-14 sm:w-11 sm:h-11 rounded-[18px] sm:rounded-[14px] flex items-center justify-center border shrink-0 transition-transform group-active:scale-95",
                    a.principal ? "bg-brand-500 border-brand-500 text-white shadow-boton" : "bg-white border-linea text-brand-600 sm:bg-brand-50 sm:border-brand-50"
                  )}
                >
                  <a.icono className="w-6 h-6 sm:w-5 sm:h-5" />
                </span>
                <span className="font-titulo text-[11.5px] sm:text-sm font-semibold sm:font-bold text-tinta text-center sm:text-left leading-tight">{a.texto}</span>
              </>
            )}
          </div>
        ))}
        <a
          href={linkSoporte}
          target="_blank"
          rel="noopener noreferrer"
          className="group w-full flex flex-col sm:flex-row items-center gap-2 sm:gap-3 sm:bg-white sm:border sm:border-linea sm:rounded-[20px] sm:p-3.5 sm:hover:border-brand-200 sm:hover:shadow-tarjeta transition-all"
        >
          <span className="w-14 h-14 sm:w-11 sm:h-11 rounded-[18px] sm:rounded-[14px] flex items-center justify-center border bg-white border-linea sm:bg-emerald-50 sm:border-emerald-50 text-whatsapp shrink-0 transition-transform group-active:scale-95">
            <MessageCircle className="w-6 h-6 sm:w-5 sm:h-5" />
          </span>
          <span className="font-titulo text-[11.5px] sm:text-sm font-semibold sm:font-bold text-tinta text-center sm:text-left leading-tight">
            Hablar con {soporte.nombre}
          </span>
        </a>
      </nav>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-5 lg:gap-6 items-start">
        {/* Movimientos: cuotas pagadas y la próxima */}
        <section className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <Subtitulo>Movimientos</Subtitulo>
            <span className="text-xs text-suave">{lot.paidCuotas} cuota{lot.paidCuotas === 1 ? "" : "s"} pagada{lot.paidCuotas === 1 ? "" : "s"}</span>
          </div>
          <Tarjeta className="overflow-hidden">
            {historial.length === 0 ? (
              <p className="p-5 text-sm text-tinta-2">Todavía no hay cuotas pagadas.</p>
            ) : (
              historial.slice((paginaHistorial - 1) * 5, paginaHistorial * 5).map((item, i, filas) => {
                const pagada = item.estado === "Pagado";
                return (
                  <div
                    key={item.cuota}
                    className={cn("flex items-center gap-3 px-4 py-3.5", i < filas.length - 1 && "border-b border-linea-suave")}
                  >
                    <CuadroIcono
                      icono={pagada ? Check : Clock}
                      className={pagada ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-titulo text-sm font-bold text-tinta">
                        {item.cuota} {pagada ? <span className="text-emerald-700 font-semibold">· pagada</span> : <span className="text-amber-700 font-semibold">· pendiente</span>}
                      </p>
                      <p className="text-[12.5px] text-suave">
                        Vence {item.vencimiento}
                        {pagada && item.fechaPago !== "—" ? ` · Pagada el ${item.fechaPago}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                      <span className="font-titulo text-[14.5px] font-bold text-tinta tabular-nums">{item.monto}</span>
                      {pagada ? (
                        <div className="flex items-center gap-1.5">
                          {item.comprobanteDigital ? (
                            <button
                              onClick={() =>
                                downloadDocument(item.comprobanteDigital, `recibo_oficial_${item.cuota.replace("#", "")}.pdf`, "application/pdf")
                              }
                              className="w-9 h-9 rounded-xl border border-brand-100 bg-brand-50/60 text-brand-600 hover:bg-brand-50 flex items-center justify-center cursor-pointer"
                              title="Descargar recibo oficial (PDF)"
                              aria-label={`Descargar recibo oficial de la ${item.cuota}`}
                            >
                              <FileText className="w-4 h-4" />
                            </button>
                          ) : null}
                          {item.comprobanteCliente ? (
                            <button
                              onClick={() => downloadDocument(item.comprobanteCliente, `comprobante_cliente_${item.cuota.replace("#", "")}`)}
                              className="w-9 h-9 rounded-xl border border-brand-100 bg-brand-50/60 text-brand-600 hover:bg-brand-50 flex items-center justify-center cursor-pointer"
                              title="Descargar tu comprobante"
                              aria-label={`Descargar tu comprobante de la ${item.cuota}`}
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          ) : null}
                          {accionHistorial?.(item)}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
            {historial.length > 5 ? (
              <div className="px-4 py-3 border-t border-linea-suave bg-fondo/50 flex items-center justify-between gap-3">
                <button
                  onClick={() => setPaginaHistorial((p) => Math.max(1, p - 1))}
                  disabled={paginaHistorial === 1}
                  className="px-4 py-2 rounded-xl bg-white border border-linea font-titulo text-xs font-bold text-tinta disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Anterior
                </button>
                <span className="text-xs text-suave font-medium">
                  Página {paginaHistorial} de {paginas}
                </span>
                <button
                  onClick={() => setPaginaHistorial((p) => Math.min(paginas, p + 1))}
                  disabled={paginaHistorial === paginas}
                  className="px-4 py-2 rounded-xl bg-white border border-linea font-titulo text-xs font-bold text-tinta disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Siguiente
                </button>
              </div>
            ) : null}
          </Tarjeta>
          <HistorialTarjeta reservationId={lot.reservationId} />
        </section>

        {/* Documentos importantes y ayuda */}
        <section className="space-y-3">
          <Subtitulo>Documentos importantes</Subtitulo>
          <Tarjeta className="overflow-hidden">
            {[
              { titulo: "Contrato de Compraventa", icono: FileText, doc: contratoDoc },
              { titulo: "Certificado Cuotas al Día", icono: ShieldCheck, doc: certificadoDoc },
              { titulo: "Ficha Técnica del Inmueble", icono: Compass, doc: fichaDoc },
            ].map((d, i, todos) => (
              <Fila
                key={d.titulo}
                icono={d.icono}
                titulo={d.titulo}
                detalle={d.doc ? "PDF listo para descargar" : "Ver en Documentos"}
                derecha={d.doc ? <Download className="w-5 h-5 text-brand-600" /> : <ChevronRight className="w-5 h-5 text-suave" />}
                onClick={
                  d.doc
                    ? () => downloadDocument(d.doc.url, d.doc.name, d.doc.fileType)
                    : typeof documentos === "function"
                      ? documentos
                      : undefined
                }
                href={!d.doc && typeof documentos === "string" ? documentos : undefined}
                ultima={i === todos.length - 1}
              />
            ))}
          </Tarjeta>

          <Tarjeta className="p-5 flex items-center gap-4">
            <CuadroIcono icono={MessageCircle} className="bg-emerald-50 text-whatsapp" tamano="w-11 h-11" />
            <div className="flex-1 min-w-0">
              <p className="font-titulo text-sm font-bold text-tinta">¿Dudas con tu cuenta?</p>
              <p className="text-[12.5px] text-suave">
                {soporte.nombre} de postventa · {soporte.visible}
              </p>
            </div>
            <a
              href={linkSoporte}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl bg-whatsapp text-white font-titulo text-xs font-bold hover:brightness-95 shrink-0"
            >
              WhatsApp
            </a>
          </Tarjeta>
        </section>
      </div>

      {abajo}
    </div>
  );
}
