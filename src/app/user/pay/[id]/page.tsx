"use client";
import { useEffect, useState, use } from "react";
import { getUserLots, uploadPaymentReceipt } from "@/actions/user";
import { iniciarPagoConTarjeta } from "@/actions/pagosTarjeta";
import { reglasDePago, totalParaItems } from "@/lib/planDePago";
import { formatCLP } from "@/lib/utils";
import { ArrowRight, CheckCircle } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { COMPROBANTE_FORMATO_INVALIDO, receiptEsImagenOPdf } from "@/lib/receiptDocs";
import { useRouter } from "next/navigation";
import PagoCliente from "@/components/cliente/PagoCliente";
import { Cargando, claseBoton, NoCargo, Tarjeta } from "@/components/cliente/ui";

export default function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { id } = use(params);
  const [lot, setLot] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [pagandoTarjeta, setPagandoTarjeta] = useState(false);
  const [success, setSuccess] = useState(false);
  const [fallo, setFallo] = useState(false);

  const [installmentsCount, setInstallmentsCount] = useState(1);
  const [receiptBase64, setReceiptBase64] = useState<string | null>(null);
  const [nombreArchivo, setNombreArchivo] = useState<string | null>(null);

  useEffect(() => {
    getUserLots()
      .then((result) => {
        const found = (result.lots || []).find((l: any) => l.reservationId === id);
        if (found) {
          setLot(found);
        }
      })
      .catch(() => setFallo(true))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    if (lot && lot.upcomingInstallments && lot.upcomingInstallments.length > 0) {
      const minCount = reglasDePago(lot.upcomingInstallments).minimoItems;
      if (installmentsCount < minCount) {
        setInstallmentsCount(minCount);
      }
    }
  }, [lot]);

  // "Subir comprobante" desde el inicio llega con #comprobante: la página se
  // arma después de cargar los datos, así que se baja a mano.
  useEffect(() => {
    if (lot && window.location.hash === "#comprobante") {
      requestAnimationFrame(() => document.getElementById("comprobante")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }, [lot]);

  const processFile = (file: File) => {
    // Un archivo de 0 bytes llega cuando el PDF sigue en la nube del celular
    // sin descargar: se subía igual y postventa no tenía nada que abrir.
    if (file.size === 0) {
      toast.error("El archivo está vacío. Descárgalo primero en tu teléfono y vuelve a adjuntarlo.");
      return;
    }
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
      setReceiptBase64(reader.result as string);
      setNombreArchivo(file.name);
    };
    reader.readAsDataURL(file);
  };

  const getAmount = () => {
    if (!lot) return 0;
    if (lot.upcomingInstallments && lot.upcomingInstallments.length > 0) {
      return lot.upcomingInstallments.slice(0, installmentsCount).reduce((acc: number, curr: any) => acc + curr.amount, 0);
    }
    return (lot.valor_cuota || 0) * installmentsCount;
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!receiptBase64) {
      toast.error("Por favor, sube una imagen o archivo del comprobante");
      return;
    }

    setUploading(true);
    const amount = getAmount();
    // La línea de "Mora Histórica" (number === 0 / isHistorical) NO es una cuota:
    // se cobra dentro del monto, pero jamás debe contarse como cuota pagada.
    // Solo las cuotas reales (number > 0) definen installments_count.
    const realCuotasCount = Math.max(
      1,
      (lot.upcomingInstallments?.slice(0, installmentsCount) || [])
        .filter((c: any) => c.number > 0).length
    );
    const result = await uploadPaymentReceipt({
      reservationId: id,
      amount,
      scope: "INSTALLMENT",
      receiptBase64,
      installmentsCount: realCuotasCount,
    });

    if (result.success) {
      setSuccess(true);
      toast.success("Comprobante enviado exitosamente");
      setTimeout(() => router.push("/user"), 3000);
    } else {
      toast.error(result.error || "Ocurrió un error al subir el comprobante");
    }
    setUploading(false);
  };

  // Pago con tarjeta (Banchile). El monto lo vuelve a calcular el servidor; si
  // no coincide con el de la pantalla, no se cobra y se pide recargar.
  const handlePagarConTarjeta = async () => {
    if (!lot) return;
    setPagandoTarjeta(true);
    const { totalAmount: montoEsperado } = totalParaItems(lot.upcomingInstallments, installmentsCount);
    const r = await iniciarPagoConTarjeta({ reservationId: id, items: installmentsCount, montoEsperado });
    if (r && "processUrl" in r && r.processUrl) {
      window.location.href = r.processUrl;
      return;
    }
    toast.error((r as any)?.error || "No pudimos iniciar el pago con tarjeta");
    setPagandoTarjeta(false);
  };

  if (loading) {
    return <Cargando texto="Preparando tu pago..." />;
  }
  if (fallo) {
    return <NoCargo />;
  }

  if (!lot) {
    return (
      <Tarjeta className="text-center py-24 px-6 max-w-md mx-auto">
        <p className="font-titulo text-base font-bold text-tinta">No encontramos este terreno</p>
        <Link href="/user" className="font-titulo text-sm font-bold text-brand-600 mt-4 inline-block hover:underline">
          Volver al inicio
        </Link>
      </Tarjeta>
    );
  }

  if (success) {
    return (
      <Tarjeta className="max-w-xl mx-auto py-16 sm:py-20 px-6 text-center shadow-tarjeta rounded-[28px] animate-fade-in">
        <div className="w-20 h-20 rounded-[26px] bg-hero text-white flex items-center justify-center mx-auto mb-7 shadow-boton">
          <CheckCircle className="w-10 h-10" />
        </div>
        <h2 className="font-titulo text-[26px] font-black text-tinta tracking-tight mb-3">Comprobante enviado</h2>
        <p className="text-sm text-tinta-2 max-w-sm mx-auto leading-relaxed mb-8">
          Tu comprobante por {formatCLP(getAmount())} ya está en revisión. Lo confirmamos en menos de 24 horas y te avisamos.
        </p>
        <Link href="/user" className={claseBoton("principal", "px-8")}>
          Volver al inicio <ArrowRight className="w-[18px] h-[18px]" />
        </Link>
      </Tarjeta>
    );
  }

  return (
    <PagoCliente
      lot={lot}
      installmentsCount={installmentsCount}
      onCambiarCantidad={setInstallmentsCount}
      volver="/user"
      tarjeta={{ onPagar: handlePagarConTarjeta, pagando: pagandoTarjeta }}
      comprobante={{
        cargado: !!receiptBase64,
        nombreArchivo,
        onArchivo: processFile,
        onEnviar: () => handleSubmit(),
        enviando: uploading,
      }}
    />
  );
}
