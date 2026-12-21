"use client";
import { useCallback, useEffect, useState } from "react";
import { getClientPOV, adjuntarComprobanteACuotaPagada } from "@/actions/postventa";
import { uploadPaymentReceipt } from "@/actions/user";
import { iniciarPagoConTarjeta } from "@/actions/pagosTarjeta";
import { reglasDePago, totalParaItems } from "@/lib/planDePago";
import DocumentosCliente from "@/components/shared/DocumentosCliente";
import LogoAlimin from "@/components/shared/LogoAlimin";
import InicioCliente from "@/components/cliente/InicioCliente";
import PagoCliente from "@/components/cliente/PagoCliente";
import { toast } from "sonner";
import { COMPROBANTE_FORMATO_INVALIDO, receiptEsImagenOPdf } from "@/lib/receiptDocs";
import {
  X,
  Loader2,
  AlertTriangle,
  CheckCircle,
  Eye,
  Monitor,
  Upload,
} from "lucide-react";

interface ClientPOVModalProps {
  reservationId: string;
  clientName: string;
  onClose: () => void;
}

type TabType = "dashboard" | "payment" | "documents";

export default function ClientPOVModal({ reservationId, clientName, onClose }: ClientPOVModalProps) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<TabType>("dashboard");

  // Se deja como función aparte para poder volver a leer la ficha después de
  // adjuntarle un comprobante a una cuota, sin cerrar y reabrir la vista.
  const cargarDatos = useCallback(() => {
    setLoading(true);
    setError("");
    return getClientPOV(reservationId)
      .then((result) => {
        if (result.error) {
          setError(result.error);
        } else {
          setData(result.data);
        }
      })
      .catch(() => setError("Error de conexión"))
      .finally(() => setLoading(false));
  }, [reservationId]);

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-7xl h-[95vh] max-h-[95vh] overflow-hidden rounded-[2.5rem] border border-linea bg-fondo shadow-2xl animate-slide-up flex flex-col font-texto text-tinta"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Simulated Client Top Bar */}
        <div className="sticky top-0 z-20 bg-white border-b border-linea shrink-0">
          {/* POV Warning Banner */}
          <div className="bg-gradient-to-r from-brand-500/10 via-indigo-500/5 to-brand-500/10 border-b border-brand-500/15 px-6 py-2 flex items-center justify-center gap-3">
            <Eye className="w-3.5 h-3.5 text-brand-600 animate-pulse" />
            <p className="text-[9px] font-black uppercase tracking-[0.3em] text-brand-800">
              Vista Previa — Simulación del Portal del Cliente
            </p>
            <Monitor className="w-3.5 h-3.5 text-brand-600" />
          </div>

          {/* Simulated Navbar */}
          <div className="px-6 md:px-8 py-3.5 flex items-center justify-between gap-4">
            <LogoAlimin
              className="h-9 w-auto object-contain"
              textClassName="font-titulo text-base font-extrabold tracking-tight text-tinta leading-none"
              markClassName="w-8 h-8 object-contain"
            />

            <div className="flex items-center gap-4">
              {/* Tabs */}
              <div className="flex items-center gap-1 bg-fondo rounded-2xl p-1 border border-linea">
                {(["dashboard", "payment", "documents"] as TabType[]).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`px-4 py-2 rounded-xl font-titulo text-xs font-bold transition-all cursor-pointer ${
                      activeTab === tab
                        ? "bg-boton text-white shadow-boton"
                        : "text-tinta-2 hover:text-tinta hover:bg-white"
                    }`}
                  >
                    {tab === "dashboard" ? "Inicio" : tab === "payment" ? "Pagar" : "Documentos"}
                  </button>
                ))}
              </div>

              <div className="hidden sm:flex items-center gap-2 border-l border-slate-200 pl-4">
                <span className="text-[10px] text-slate-500">
                  ¡Hola, <span className="font-semibold text-slate-800">{clientName}</span>!
                </span>
              </div>

              <button
                onClick={onClose}
                className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center hover:bg-red-50 hover:text-red-600 hover:border-red-200 transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-5 md:p-8 bg-fondo">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-40 gap-4">
              <Loader2 className="w-10 h-10 animate-spin text-brand-600" />
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-slate-400">Cargando Vista...</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-40 gap-4">
              <AlertTriangle className="w-10 h-10 text-red-500 opacity-40" />
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-red-500">{error}</p>
            </div>
          ) : data ? (
            <>
              {activeTab === "dashboard" && <DashboardView data={data} nombre={clientName} onTabChange={setActiveTab} onRefresh={cargarDatos} />}
              {activeTab === "payment" && <PaymentView data={data} reservationId={reservationId} />}
              {activeTab === "documents" && <DocumentsView data={data} />}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ──────────────────── DASHBOARD VIEW ──────────────────── */
function DashboardView({
  data,
  nombre,
  onTabChange,
  onRefresh,
}: {
  data: any;
  nombre?: string;
  onTabChange: (tab: TabType) => void;
  onRefresh?: () => void;
}) {
  // Adjuntar el respaldo bancario de una cuota que YA figura pagada pero quedó
  // sin comprobante detrás. El cliente la ve con "—" en Fecha de Pago y sin nada
  // que descargar, y lo lee como "mi pago no está en el sistema". No es un pago
  // nuevo: no suma cuotas, no mueve caja ni mora (ver adjuntarComprobanteACuotaPagada).
  const [cuotaAAdjuntar, setCuotaAAdjuntar] = useState<any>(null);
  const [archivoAdjunto, setArchivoAdjunto] = useState<File | null>(null);
  const [montoAdjunto, setMontoAdjunto] = useState(0);
  const [fechaAdjunto, setFechaAdjunto] = useState("");
  const [adjuntando, setAdjuntando] = useState(false);

  const abrirAdjuntar = (item: any) => {
    setArchivoAdjunto(null);
    setMontoAdjunto(data.paidInstallmentAmounts?.[item.numero] || data.valor_cuota || 0);
    // Se propone el vencimiento pactado de esa cuota; postventa lo corrige con
    // la fecha real que diga la transferencia, que es la que verá el cliente.
    setFechaAdjunto(
      data.paidInstallmentDueDates?.[item.numero]
        ? new Date(data.paidInstallmentDueDates[item.numero]).toISOString().split("T")[0]
        : new Date().toISOString().split("T")[0]
    );
    setCuotaAAdjuntar(item);
  };

  const guardarAdjunto = async () => {
    if (!cuotaAAdjuntar) return;
    if (!archivoAdjunto) {
      toast.error("Selecciona el comprobante del cliente");
      return;
    }
    setAdjuntando(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Error al leer archivo"));
        reader.readAsDataURL(archivoAdjunto);
      });

      const res = await adjuntarComprobanteACuotaPagada(
        data.reservationId,
        cuotaAAdjuntar.numero,
        { receiptBase64: base64, amount: montoAdjunto, paidAt: fechaAdjunto }
      );

      if (res.error) {
        toast.error(res.error);
        return;
      }

      toast.success(`Comprobante adjuntado a la cuota ${cuotaAAdjuntar.numero}`, {
        description:
          "El cliente ya lo ve en su portal, con su fecha de pago. No se sumaron cuotas ni se movió caja.",
        duration: 8000,
      });
      setCuotaAAdjuntar(null);
      onRefresh?.();
    } catch {
      toast.error("No se pudo adjuntar el comprobante");
    } finally {
      setAdjuntando(false);
    }
  };

  // El inicio es el mismo componente que ve el cliente (InicioCliente). Lo
  // único de postventa es el botón para adjuntar la transferencia a una cuota
  // pagada que quedó sin respaldo: el cliente no lo tiene.
  return (
    <div className="space-y-6">
      <InicioCliente
        lot={data}
        nombre={nombre}
        pagar={() => onTabChange("payment")}
        subirComprobante={() => onTabChange("payment")}
        documentos={() => onTabChange("documents")}
        accionHistorial={(item) =>
          !item.comprobanteCliente ? (
            <button
              onClick={() => abrirAdjuntar(item)}
              className="w-9 h-9 rounded-xl border border-amber-200 bg-amber-50/70 text-amber-700 hover:bg-amber-100 flex items-center justify-center cursor-pointer"
              title="Esta cuota no tiene la transferencia del cliente: adjuntarla"
            >
              <Upload className="w-4 h-4" />
            </button>
          ) : null
        }
      />

      {/* Adjuntar comprobante a una cuota ya pagada. Es una acción de postventa
          sobre la vista del cliente, no algo que el cliente pueda hacer. */}
      {cuotaAAdjuntar && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={() => !adjuntando && setCuotaAAdjuntar(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-2xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-2">
              <h3 className="text-base font-bold text-slate-800">
                Adjuntar comprobante — {cuotaAAdjuntar.cuota}
              </h3>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Esta cuota ya figura pagada, pero se registró sin la transferencia: por eso el
                cliente la ve sin fecha de pago y cree que su pago no está en el sistema.
                Adjuntar el archivo <span className="font-bold text-slate-700">no suma cuotas,
                no mueve caja ni mora</span> — solo le devuelve el respaldo.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Monto de la transferencia
              </label>
              <input
                type="number"
                min={1}
                value={montoAdjunto}
                onChange={(e) => setMontoAdjunto(Number(e.target.value))}
                className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-700 focus:border-brand-500 outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Fecha del pago (la que dice el comprobante)
              </label>
              <input
                type="date"
                value={fechaAdjunto}
                onChange={(e) => setFechaAdjunto(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-700 focus:border-brand-500 outline-none"
              />
              <p className="text-[10px] text-slate-400 font-medium">
                Es la fecha que va a ver el cliente en la columna Fecha de Pago.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Comprobante del cliente (imagen o PDF)
              </label>
              <input
                type="file"
                accept="image/*,application/pdf"
                onChange={(e) => setArchivoAdjunto(e.target.files?.[0] || null)}
                className="w-full border border-slate-200 bg-slate-50/50 rounded-xl px-3 py-2 text-xs font-medium text-slate-600 cursor-pointer focus:border-brand-500 outline-none file:mr-4 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[10px] file:font-bold file:bg-brand-50 file:text-brand-700 hover:file:bg-brand-100"
              />
            </div>

            <div className="flex gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                disabled={adjuntando}
                onClick={() => setCuotaAAdjuntar(null)}
                className="flex-1 py-3 bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 rounded-xl font-bold text-xs transition-all cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={adjuntando}
                onClick={guardarAdjunto}
                className="flex-1 py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
              >
                {adjuntando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                Adjuntar comprobante
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

/* ──────────────────── PAYMENT VIEW ──────────────────── */
function PaymentView({ data, reservationId }: { data: any; reservationId: string }) {
  const [installmentsCount, setInstallmentsCount] = useState(1);
  const [simulatedFile, setSimulatedFile] = useState<string | null>(null);
  const [receiptBase64, setReceiptBase64] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [success, setSuccess] = useState(false);


  // Misma regla que el portal del cliente y la app (src/lib/planDePago.ts): mora
  // historica (si hay) + todas las cuotas vencidas, esten o no en gracia.
  const reglas = reglasDePago(data.upcomingInstallments);
  const mandatoryCount = reglas.minimoItems;

  useEffect(() => {
    if (data.upcomingInstallments && data.upcomingInstallments.length > 0) {
      if (installmentsCount < mandatoryCount) {
        setInstallmentsCount(mandatoryCount);
      }
    }
  }, [data.upcomingInstallments, mandatoryCount]);


  const selectedInstallments = data.upcomingInstallments?.slice(0, installmentsCount) || [];
  const realCuotasForCards = selectedInstallments.filter((c: any) => c.number > 0);
  const historicalMoraItem = selectedInstallments.find((c: any) => c.number === 0 || c.isHistorical);
  const moraHistorica = historicalMoraItem ? (historicalMoraItem.penaltyAmount || historicalMoraItem.amount || 0) : 0;

  const baseAmount = selectedInstallments.filter((c: any) => !c.isHistorical).reduce((acc: number, c: any) => acc + (c.baseAmount || c.amount), 0);
  const penaltyAmount = realCuotasForCards.reduce((acc: number, c: any) => acc + (c.penaltyAmount || 0), 0);
  const totalAmount = baseAmount + penaltyAmount + moraHistorica;


  // Pago con tarjeta, igual que el cliente. Desde acá el servidor lo deja solo
  // en fichas de prueba y lo registra a nombre del cliente de la ficha.
  const [pagandoTarjeta, setPagandoTarjeta] = useState(false);
  const handlePagarConTarjeta = async () => {
    setPagandoTarjeta(true);
    const { totalAmount: montoEsperado } = totalParaItems(data.upcomingInstallments, installmentsCount);
    const r = await iniciarPagoConTarjeta({ reservationId, items: installmentsCount, montoEsperado });
    if (r && "processUrl" in r && r.processUrl) {
      window.location.href = r.processUrl;
      return;
    }
    toast.error((r as any)?.error || "No pudimos iniciar el pago con tarjeta");
    setPagandoTarjeta(false);
  };

  const handleSubmit = async () => {
    if (!receiptBase64) {
      toast.error("Por favor, sube un comprobante");
      return;
    }

    setUploading(true);
    // La línea de "Mora Histórica" NO es una cuota: se cobra dentro del monto,
    // pero solo las cuotas reales (number > 0) definen installments_count.
    const realCuotasCount = Math.max(1, realCuotasForCards.length);
    const result = await uploadPaymentReceipt({
      reservationId,
      amount: totalAmount,
      scope: "INSTALLMENT",
      receiptBase64,
      installmentsCount: realCuotasCount,
    });

    if (result.success) {
      setSuccess(true);
      toast.success("Comprobante enviado exitosamente");
    } else {
      toast.error(result.error || "Error al subir comprobante");
    }
    setUploading(false);
  };


  if (success) {
    return (
      <div className="py-16 text-center animate-fade-in bg-white border border-linea rounded-[28px] p-6 max-w-md mx-auto shadow-tarjeta">
        <div className="w-20 h-20 rounded-[26px] bg-hero text-white flex items-center justify-center mx-auto mb-6 shadow-boton">
          <CheckCircle className="w-10 h-10" />
        </div>
        <h3 className="font-titulo text-[22px] font-black text-tinta mb-2">Comprobante enviado</h3>
        <p className="text-sm text-tinta-2 max-w-xs mx-auto leading-relaxed">
          El comprobante ha sido ingresado al sistema para su revisión en las próximas 24 horas.
        </p>
      </div>
    );
  }

  // La pantalla es el mismo componente que ve el cliente (PagoCliente); acá
  // solo cambia el envío, que va a nombre del cliente de la ficha.
  return (
    <PagoCliente
      lot={data}
      installmentsCount={installmentsCount}
      onCambiarCantidad={setInstallmentsCount}
      tarjeta={{
        onPagar: handlePagarConTarjeta,
        pagando: pagandoTarjeta,
      }}
      comprobante={{
        cargado: !!receiptBase64,
        nombreArchivo: simulatedFile,
        idInput: "sim-receipt",
        enviando: uploading,
        onEnviar: handleSubmit,
        onArchivo: (file) => {
          if (file.size > 10 * 1024 * 1024) {
            toast.error("El archivo es demasiado grande (máximo 10MB)");
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            if (!receiptEsImagenOPdf(reader.result as string)) {
              toast.error(COMPROBANTE_FORMATO_INVALIDO);
              return;
            }
            setSimulatedFile(file.name);
            setReceiptBase64(reader.result as string);
          };
          reader.readAsDataURL(file);
        },
      }}
    />
  );
}

/* ──────────────────── DOCUMENTS VIEW ──────────────────── */
/**
 * Es exactamente el mismo componente que ve el cliente en su portal.
 * Antes esta vista tenia su propia copia del diseno y se desincronizo: quedo
 * mostrando las tarjetas viejas con los datos nuevos. Si hay que cambiar algo,
 * se cambia en DocumentosCliente y las dos pantallas se mueven juntas.
 */
function DocumentsView({ data }: { data: any }) {
  return <DocumentosCliente documentos={data.documentos} />;
}