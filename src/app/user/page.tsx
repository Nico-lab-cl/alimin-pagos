"use client";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { getUserLots, getUserNotifications, markNotificationAsRead } from "@/actions/user";
import { Home } from "lucide-react";
import NpsCard from "@/components/feedback/NpsCard";
import InicioCliente from "@/components/cliente/InicioCliente";
import { Cargando, NoCargo, Tarjeta } from "@/components/cliente/ui";

export default function UserDashboard() {
  const [data, setData] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [fallo, setFallo] = useState(false);
  const [activeLotIndex, setActiveLotIndex] = useState(0);
  const { data: session } = useSession();

  useEffect(() => {
    Promise.all([
      getUserLots(),
      getUserNotifications()
    ])
      .then(([lotsResult, notificationsResult]) => {
        setData(lotsResult);
        if (notificationsResult.success) {
          setNotifications(notificationsResult.notifications || []);
        }
      })
      .catch(() => setFallo(true))
      .finally(() => setLoading(false));
  }, []);

  const handleMarkAsRead = async (id: string) => {
    await markNotificationAsRead(id);
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };

  if (loading) {
    return <Cargando texto="Cargando tu portal..." />;
  }
  if (fallo) return <NoCargo />;

  if (data?.error || !data?.lots?.length) {
    return (
      <Tarjeta className="text-center py-20 px-6 max-w-2xl mx-auto">
        <Home className="w-12 h-12 mx-auto mb-5 text-suave" />
        <h2 className="font-titulo text-xl font-extrabold text-tinta mb-2">No encontramos terrenos en tu cuenta</h2>
        <p className="text-sm text-tinta-2 max-w-sm mx-auto leading-relaxed">
          Si crees que es un error, escríbele al equipo de postventa.
        </p>
      </Tarjeta>
    );
  }

  const lot = data.lots[activeLotIndex];

  return (
    <InicioCliente
      lot={lot}
      lots={data.lots}
      onCambiarLote={setActiveLotIndex}
      nombre={session?.user?.name}
      pagar={`/user/pay/${lot.reservationId}`}
      subirComprobante={`/user/pay/${lot.reservationId}#comprobante`}
      documentos="/user/documents"
      notificaciones={notifications}
      onLeerNotificacion={handleMarkAsRead}
      abajo={<NpsCard />}
    />
  );
}
