"use client";
import { useEffect, useRef, useState, use } from "react";
import Link from "next/link";
import { CheckCircle, XCircle, Loader2, Clock, ArrowRight, RotateCcw } from "lucide-react";
import { confirmarPagoConTarjeta } from "@/actions/pagosTarjeta";
import { formatCLP } from "@/lib/utils";

/**
 * A donde vuelve el cliente desde Banchile Pagos (returnUrl y cancelUrl).
 * No confia en nada de la URL: le pide al servidor que consulte la sesion en
 * el banco y, si se aprobo, que la aplique. Mientras el banco diga PENDING
 * reintenta unas veces; si sigue pendiente, la conciliacion del servidor lo
 * termina despues.
 */

type Pago = {
  estado: string;
  monto: number;
  cuotas: number;
  primeraCuota: number | null;
  motivo: string | null;
  autorizacion: string | null;
  ultimosDigitos: string | null;
  medioPago: string | null;
  ambiente: string;
};

const ESPERA_MS = 4000;
const INTENTOS = 15;

export default function ResultadoPagoTarjeta({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; pagoId: string }>;
  searchParams: Promise<{ desde?: string }>;
}) {
  const { id, pagoId } = use(params);
  // Pago iniciado desde la "Vista Cliente" del admin: vuelve al admin.
  const desdeAdmin = use(searchParams)?.desde === "admin";
  const volver = desdeAdmin ? "/admin/clients" : "/user";
  const textoVolver = desdeAdmin ? "Volver a Clientes" : "Volver a Mis Activos";
  const reintentar = desdeAdmin ? "/admin/clients" : `/user/pay/${id}`;
  const [pago, setPago] = useState<Pago | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agotado, setAgotado] = useState(false);
  const intentos = useRef(0);

  useEffect(() => {
    let vivo = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const consultar = async () => {
      intentos.current += 1;
      const r = await confirmarPagoConTarjeta(pagoId);
      if (!vivo) return;
      if ("error" in r && r.error) {
        setError(r.error);
        return;
      }
      const p = (r as any).pago as Pago;
      setPago(p);
      const abierto = p.estado === "PENDIENTE" || p.estado === "CREADA" || p.estado === "APLICANDO";
      if (abierto) {
        if (intentos.current < INTENTOS) timer = setTimeout(consultar, ESPERA_MS);
        else setAgotado(true);
      }
    };
    consultar();
    return () => {
      vivo = false;
      if (timer) clearTimeout(timer);
    };
  }, [pagoId]);

  const queCubre = (p: Pago) =>
    p.primeraCuota
      ? p.cuotas > 1
        ? `cuotas #${p.primeraCuota} a #${p.primeraCuota + p.cuotas - 1}`
        : `cuota #${p.primeraCuota}`
      : p.cuotas > 1
        ? `${p.cuotas} cuotas`
        : "tu cuota";

  const Caja = ({ children }: { children: React.ReactNode }) => (
    <div className="max-w-2xl mx-auto py-20 text-center bg-white border border-slate-200 rounded-3xl shadow-sm px-6">{children}</div>
  );

  if (error) {
    return (
      <Caja>
        <XCircle className="w-12 h-12 text-red-600 mx-auto mb-6" />
        <h2 className="text-2xl font-extrabold text-slate-800 mb-3">No pudimos confirmar tu pago</h2>
        <p className="text-sm text-slate-500 max-w-sm mx-auto mb-8">{error}</p>
        <Link href={volver} className="px-8 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2">
          {textoVolver} <ArrowRight className="w-4 h-4" />
        </Link>
      </Caja>
    );
  }

  if (!pago || ((pago.estado === "PENDIENTE" || pago.estado === "CREADA" || pago.estado === "APLICANDO") && !agotado)) {
    return (
      <Caja>
        <Loader2 className="w-12 h-12 animate-spin text-brand-600 mx-auto mb-6" />
        <h2 className="text-2xl font-extrabold text-slate-800 mb-3">Confirmando tu pago con el banco</h2>
        <p className="text-sm text-slate-500 max-w-sm mx-auto">No cierres esta página, toma solo unos segundos.</p>
      </Caja>
    );
  }

  const aviso = pago.ambiente === "pruebas" ? (
    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 bg-amber-50 border border-amber-200 rounded-lg inline-block px-3 py-1 mb-6">
      Ambiente de pruebas: no se hizo ningún cobro real
    </p>
  ) : null;

  if (pago.estado === "APROBADO") {
    return (
      <Caja>
        <div className="w-20 h-20 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-8">
          <CheckCircle className="w-10 h-10 text-emerald-700" />
        </div>
        {aviso}
        <h2 className="text-3xl font-extrabold text-brand-800 tracking-tight mb-4">¡Pago confirmado!</h2>
        <p className="text-sm text-slate-500 max-w-sm mx-auto leading-relaxed mb-2">
          Recibimos {formatCLP(pago.monto)} por {queCubre(pago)}. Tu recibo oficial ya está en Documentos.
        </p>
        <p className="text-xs text-slate-400 mb-8">
          {pago.medioPago || "Tarjeta"}
          {pago.ultimosDigitos ? ` terminada en ${pago.ultimosDigitos}` : ""}
          {pago.autorizacion ? ` · Autorización ${pago.autorizacion}` : ""}
        </p>
        <Link href={volver} className="px-8 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2">
          {textoVolver} <ArrowRight className="w-4 h-4" />
        </Link>
      </Caja>
    );
  }

  if (pago.estado === "ERROR_APLICANDO" || pago.estado === "APLICANDO") {
    return (
      <Caja>
        <Clock className="w-12 h-12 text-amber-600 mx-auto mb-6" />
        {aviso}
        <h2 className="text-2xl font-extrabold text-slate-800 mb-3">Recibimos tu pago</h2>
        <p className="text-sm text-slate-500 max-w-sm mx-auto mb-8">
          El banco aprobó tu pago de {formatCLP(pago.monto)}. Postventa lo terminará de registrar en tu cuenta durante el día; no necesitas volver a pagar.
        </p>
        <Link href={volver} className="px-8 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2">
          {textoVolver} <ArrowRight className="w-4 h-4" />
        </Link>
      </Caja>
    );
  }

  if (pago.estado === "PENDIENTE" || pago.estado === "CREADA") {
    return (
      <Caja>
        <Clock className="w-12 h-12 text-amber-600 mx-auto mb-6" />
        {aviso}
        <h2 className="text-2xl font-extrabold text-slate-800 mb-3">Tu pago sigue en proceso</h2>
        <p className="text-sm text-slate-500 max-w-sm mx-auto mb-8">
          El banco todavía no confirma el resultado. Lo revisaremos automáticamente en los próximos minutos y verás el pago en tu cuenta apenas se apruebe. No vuelvas a pagar mientras tanto.
        </p>
        <Link href={volver} className="px-8 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2">
          {textoVolver} <ArrowRight className="w-4 h-4" />
        </Link>
      </Caja>
    );
  }

  // RECHAZADO (rechazo del banco, cancelado por el cliente o expirado)
  return (
    <Caja>
      <XCircle className="w-12 h-12 text-red-600 mx-auto mb-6" />
      {aviso}
      <h2 className="text-2xl font-extrabold text-slate-800 mb-3">El pago no se realizó</h2>
      <p className="text-sm text-slate-500 max-w-sm mx-auto mb-2">No se hizo ningún cargo a tu tarjeta.</p>
      {pago.motivo && <p className="text-xs text-slate-400 max-w-sm mx-auto mb-8">Motivo: {pago.motivo}</p>}
      <div className="flex flex-wrap justify-center gap-3">
        <Link href={reintentar} className="px-6 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2">
          <RotateCcw className="w-4 h-4" /> Intentar de nuevo
        </Link>
        <Link href={reintentar} className="px-6 py-3 bg-white border border-slate-200 hover:border-slate-300 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-2">
          Pagar por transferencia
        </Link>
      </div>
    </Caja>
  );
}
