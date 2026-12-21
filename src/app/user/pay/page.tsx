"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Home } from "lucide-react";
import { getUserLots } from "@/actions/user";
import { formatCLP } from "@/lib/utils";
import { Cargando, Encabezado, Fila, NoCargo, Tarjeta } from "@/components/cliente/ui";

/**
 * "Pagar" de la barra de navegación. Con un solo terreno lleva directo a su
 * pantalla de pago; con varios, pide elegir cuál (como "Elegir lote" en la app).
 */
export default function ElegirTerrenoParaPagar() {
  const router = useRouter();
  const [lots, setLots] = useState<any[] | null>(null);
  const [fallo, setFallo] = useState(false);

  useEffect(() => {
    // Si la carga falla (p. ej. la pagina quedo abierta de antes de un deploy y
    // el servidor ya no reconoce la accion), avisar en vez de girar para siempre.
    getUserLots()
      .then((r) => {
        const lista = r.lots || [];
        if (lista.length === 1) router.replace(`/user/pay/${lista[0].reservationId}`);
        else setLots(lista);
      })
      .catch(() => setFallo(true));
  }, [router]);

  if (fallo) return <NoCargo />;
  if (!lots) return <Cargando texto="Cargando tus terrenos..." />;

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <Encabezado titulo="Pagar" subtitulo="Elige el terreno que quieres pagar" volver="/user" />
      {lots.length === 0 ? (
        <Tarjeta className="p-8 text-center text-sm text-tinta-2">No encontramos terrenos en tu cuenta.</Tarjeta>
      ) : (
        <Tarjeta className="overflow-hidden">
          {lots.map((l, i) => (
            <Fila
              key={l.reservationId}
              icono={Home}
              titulo={`${l.projectName} · Lote ${l.lotNumber}`}
              detalle={l.paidCuotas >= l.totalCuotas ? "Plan completado" : `${l.paidCuotas} de ${l.totalCuotas} cuotas · saldo ${formatCLP(l.pendingBalance)}`}
              derecha={<ChevronRight className="w-5 h-5 text-suave" />}
              href={`/user/pay/${l.reservationId}`}
              ultima={i === lots.length - 1}
            />
          ))}
        </Tarjeta>
      )}
    </div>
  );
}
