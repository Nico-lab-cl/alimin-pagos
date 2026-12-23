"use client";
import { useEffect, useRef, useState, use, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Check, Clock, FlaskConical, Loader2, RotateCcw, X } from "lucide-react";
import { confirmarPagoConTarjeta } from "@/actions/pagosTarjeta";
import { formatCLP, cn } from "@/lib/utils";
import { claseBoton, fechaHora } from "@/components/cliente/ui";

/**
 * A donde vuelve el cliente desde Banchile Pagos (returnUrl y cancelUrl).
 * No confia en nada de la URL: le pide al servidor que consulte la sesion en
 * el banco y, si se aprobo, que la aplique. Mientras el banco diga PENDING
 * reintenta unas veces; si sigue pendiente, la conciliacion del servidor lo
 * termina despues.
 */

type Pago = {
  referencia: string;
  fecha: string | null;
  estado: string;
  monto: number;
  cuotas: number;
  primeraCuota: number | null;
  motivo: string | null;
  autorizacion: string | null;
  mensajeBanco: string | null;
  ultimosDigitos: string | null;
  medioPago: string | null;
  ambiente: string;
};

const ESPERA_MS = 4000;
const INTENTOS = 15;

type Tono = "ok" | "espera" | "error" | "cargando";
const TONOS: Record<Tono, { banda: string; icono: string }> = {
  ok: { banda: "bg-hero", icono: "text-brand-600" },
  espera: { banda: "bg-gradient-to-br from-amber-400 via-amber-500 to-amber-600", icono: "text-amber-600" },
  error: { banda: "bg-gradient-to-br from-red-500 via-red-600 to-red-700", icono: "text-red-600" },
  cargando: { banda: "bg-hero", icono: "text-brand-600" },
};

/** Comprobante con el estilo de la app: banda de color, ícono, título y detalle. */
function Resultado({
  tono,
  icono,
  titulo,
  aviso,
  children,
  acciones,
}: {
  tono: Tono;
  icono: ReactNode;
  titulo: string;
  aviso?: ReactNode;
  children?: ReactNode;
  acciones?: ReactNode;
}) {
  const t = TONOS[tono];
  return (
    <div className="max-w-lg mx-auto animate-fade-in">
      <div className="bg-white rounded-[28px] border border-linea shadow-tarjeta overflow-hidden">
        <div className={cn("relative px-6 pt-10 pb-16 text-center text-white overflow-hidden", t.banda)}>
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 w-56 h-56 rounded-full bg-white/10" />
          <div className="relative w-[88px] h-[88px] mx-auto rounded-full bg-white flex items-center justify-center ring-[10px] ring-white/35">
            <span className={t.icono}>{icono}</span>
          </div>
          <h1 className="relative mt-5 font-titulo text-[24px] sm:text-[26px] font-black tracking-tight leading-tight">{titulo}</h1>
        </div>
        <div className="relative -mt-8 mx-4 sm:mx-6 mb-6 bg-white rounded-[22px] border border-linea-suave shadow-tarjeta">
          {aviso ? <div className="px-5 pt-4 flex justify-center">{aviso}</div> : null}
          {children}
        </div>
        {acciones ? <div className="px-4 sm:px-6 pb-6 grid gap-2.5">{acciones}</div> : null}
      </div>
    </div>
  );
}

function Detalle({ filas }: { filas: { etiqueta: string; valor: ReactNode }[] }) {
  return (
    <div className="px-5 py-4 space-y-2.5">
      {filas.map((f) => (
        <div key={f.etiqueta} className="flex justify-between gap-4 text-[13px]">
          <span className="text-suave">{f.etiqueta}</span>
          <span className="font-titulo font-bold text-tinta text-right">{f.valor}</span>
        </div>
      ))}
    </div>
  );
}

function Monto({ etiqueta, monto }: { etiqueta: string; monto: number }) {
  return (
    <div className="px-5 pt-5 pb-4 text-center border-b border-dashed border-linea">
      <p className="text-[12.5px] text-suave">{etiqueta}</p>
      <p className="font-titulo text-[30px] font-black text-tinta tabular-nums leading-tight">
        {formatCLP(monto)} <span className="text-[14px] font-bold text-suave">CLP</span>
      </p>
    </div>
  );
}

function Texto({ children }: { children: ReactNode }) {
  return <p className="px-5 py-4 text-sm text-tinta-2 leading-relaxed text-center">{children}</p>;
}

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
  const textoVolver = desdeAdmin ? "Volver a Clientes" : "Volver al inicio";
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

  const botonVolver = (
    <Link href={volver} className={claseBoton("principal", "w-full")}>
      {textoVolver} <ArrowRight className="w-[18px] h-[18px]" />
    </Link>
  );

  if (error) {
    return (
      <Resultado tono="error" icono={<X className="w-10 h-10" strokeWidth={3} />} titulo="No pudimos confirmar tu pago" acciones={botonVolver}>
        <Texto>{error}</Texto>
      </Resultado>
    );
  }

  if (!pago || ((pago.estado === "PENDIENTE" || pago.estado === "CREADA" || pago.estado === "APLICANDO") && !agotado)) {
    return (
      <Resultado tono="cargando" icono={<Loader2 className="w-10 h-10 animate-spin" strokeWidth={2.5} />} titulo="Confirmando tu pago con el banco">
        <Texto>No cierres esta página, toma solo unos segundos.</Texto>
      </Resultado>
    );
  }

  const aviso = pago.ambiente === "pruebas" ? (
    <p className="inline-flex items-center gap-1.5 font-titulo text-[11px] font-bold uppercase tracking-wider text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-3 py-1">
      <FlaskConical className="w-3.5 h-3.5" /> Ambiente de pruebas: no se hizo ningún cobro real
    </p>
  ) : null;

  const medio = `${pago.medioPago || "Tarjeta"}${pago.ultimosDigitos ? ` terminada en ${pago.ultimosDigitos}` : ""}`;

  // Resumen de la transaccion que pide Banchile en todos los resultados:
  // estado, referencia, fecha y hora y, si el banco lo dio, la autorizacion.
  const resumen = (estado: string) => [
    { etiqueta: "Estado", valor: estado },
    { etiqueta: "Referencia", valor: pago.referencia },
    { etiqueta: "Fecha y hora", valor: fechaHora(pago.fecha) },
    ...(pago.autorizacion ? [{ etiqueta: "Autorización", valor: pago.autorizacion }] : []),
  ];

  if (pago.estado === "APROBADO") {
    return (
      <Resultado tono="ok" icono={<Check className="w-11 h-11" strokeWidth={3} />} titulo="¡Pago confirmado!" aviso={aviso} acciones={botonVolver}>
        <Monto etiqueta="Pagaste" monto={pago.monto} />
        <Detalle
          filas={[
            { etiqueta: "Cubre", valor: queCubre(pago) },
            { etiqueta: "Medio de pago", valor: medio },
            ...resumen("Aprobado"),
            ...(pago.mensajeBanco ? [{ etiqueta: "Respuesta del banco", valor: pago.mensajeBanco }] : []),
          ]}
        />
        <p className="mx-5 mb-5 rounded-xl bg-brand-50 px-3 py-2.5 text-[12.5px] text-brand-700 font-medium text-center">
          Recibimos {formatCLP(pago.monto)} por {queCubre(pago)}. Tu recibo oficial ya está en Documentos.
        </p>
      </Resultado>
    );
  }

  if (pago.estado === "ERROR_APLICANDO" || pago.estado === "APLICANDO") {
    return (
      <Resultado tono="espera" icono={<Clock className="w-10 h-10" strokeWidth={2.6} />} titulo="Recibimos tu pago" aviso={aviso} acciones={botonVolver}>
        <Monto etiqueta="El banco aprobó" monto={pago.monto} />
        <Detalle filas={resumen("Aprobado, por registrar")} />
        <Texto>
          El banco aprobó tu pago de {formatCLP(pago.monto)}. Postventa lo terminará de registrar en tu cuenta durante el día; no
          necesitas volver a pagar.
        </Texto>
      </Resultado>
    );
  }

  if (pago.estado === "PENDIENTE" || pago.estado === "CREADA") {
    return (
      <Resultado tono="espera" icono={<Clock className="w-10 h-10" strokeWidth={2.6} />} titulo="Tu pago sigue en proceso" aviso={aviso} acciones={botonVolver}>
        <Monto etiqueta="Monto en proceso" monto={pago.monto} />
        <Detalle filas={resumen("Pendiente")} />
        <Texto>
          El banco todavía no confirma el resultado. Lo revisaremos automáticamente en los próximos minutos y verás el pago en tu cuenta
          apenas se apruebe. No vuelvas a pagar mientras tanto.
        </Texto>
      </Resultado>
    );
  }

  // RECHAZADO (rechazo del banco, cancelado por el cliente o expirado)
  return (
    <Resultado
      tono="error"
      icono={<X className="w-10 h-10" strokeWidth={3} />}
      titulo="El pago no se realizó"
      aviso={aviso}
      acciones={
        <>
          <Link href={reintentar} className={claseBoton("principal", "w-full")}>
            <RotateCcw className="w-[18px] h-[18px]" /> Intentar de nuevo
          </Link>
          <Link href={reintentar} className={claseBoton("secundario", "w-full")}>
            Pagar por transferencia
          </Link>
        </>
      }
    >
      <Monto etiqueta="Monto que no se cobró" monto={pago.monto} />
      <Detalle filas={[...resumen("Rechazado"), ...(pago.motivo ? [{ etiqueta: "Motivo", valor: pago.motivo }] : [])]} />
      <Texto>No se hizo ningún cargo a tu tarjeta.</Texto>
    </Resultado>
  );
}
