"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CreditCard, FileText, Home, LogOut, MessageSquarePlus, Upload, type LucideIcon } from "lucide-react";
import { getUserLots } from "@/actions/user";
import { signOut, useSession } from "next-auth/react";
import { cn } from "@/lib/utils";
import { FeedbackModal } from "@/components/feedback/FeedbackWidget";
import LogoAlimin from "@/components/shared/LogoAlimin";
import { iniciales, nombreVisible } from "@/components/cliente/ui";

/**
 * Marco del portal del cliente con el diseño de la app movil de clientes:
 * fondo verde muy claro, tarjetas blancas y el boton "Pagar" destacado.
 * En el computador la navegacion va en una barra lateral; en el celular, en
 * la barra flotante de abajo, igual que en la app.
 */

// "Pagar" solo a quien se le ofrece la tarjeta (tarjetaHabilitadaPara: mientras
// Banchile esta en pruebas, solo fichas de prueba). Al resto el boton dice
// "Comprobante": la misma pantalla, con los datos de transferencia y la subida
// del comprobante, sin dar a entender que se paga dentro del portal.
function armarMenu(conTarjeta: boolean): { href: string; label: string; icon: LucideIcon }[] {
  return [
    { href: "/user", label: "Inicio", icon: Home },
    conTarjeta
      ? { href: "/user/pay", label: "Pagar", icon: CreditCard }
      : { href: "/user/pay", label: "Comprobante", icon: Upload },
    { href: "/user/documents", label: "Documentos", icon: FileText },
  ];
}

function activo(pathname: string, href: string) {
  return href === "/user" ? pathname === "/user" : pathname.startsWith(href);
}

export default function UserLayout({ children }: { children: React.ReactNode }) {
  // El formulario de sugerencias se abre desde la barra lateral, el menú de la
  // cuenta (celular) y el pie, así que el estado vive acá, en el layout.
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [menuCuenta, setMenuCuenta] = useState(false);
  const refMenu = useRef<HTMLDivElement>(null);
  const { data: session } = useSession();
  const pathname = usePathname();
  const [conTarjeta, setConTarjeta] = useState(false);
  useEffect(() => {
    getUserLots()
      .then((r) => setConTarjeta((r.lots || []).some((l: any) => l.pagoConTarjeta)))
      .catch(() => setConTarjeta(false));
  }, []);
  const menu = armarMenu(conTarjeta);

  useEffect(() => {
    if (!menuCuenta) return;
    const cerrar = (e: MouseEvent) => {
      if (refMenu.current && !refMenu.current.contains(e.target as Node)) setMenuCuenta(false);
    };
    document.addEventListener("mousedown", cerrar);
    return () => document.removeEventListener("mousedown", cerrar);
  }, [menuCuenta]);

  const handleSignOut = () => signOut({ callbackUrl: "/login" });
  const userName = nombreVisible(session?.user?.name);
  const initials = iniciales(session?.user?.name);

  return (
    <div className="min-h-screen bg-fondo text-tinta font-texto">
      {/* Barra lateral (computador) */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-40 w-[264px] flex-col bg-white border-r border-linea px-5 py-7">
        <Link href="/user" className="px-2 mb-9 active:scale-95 transition-transform w-fit">
          <LogoAlimin
            className="h-10 w-auto object-contain"
            textClassName="font-titulo text-lg font-extrabold tracking-tight text-tinta leading-none"
            markClassName="w-9 h-9 object-contain"
          />
        </Link>

        <nav className="flex flex-col gap-1.5" aria-label="Portal del cliente">
          {menu.map((item) => {
            const esActivo = activo(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={esActivo ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-2xl font-titulo text-sm transition-all",
                  esActivo ? "bg-brand-50 text-brand-700 font-extrabold" : "text-tinta-2 font-semibold hover:bg-fondo hover:text-tinta"
                )}
              >
                <span
                  className={cn(
                    "w-9 h-9 rounded-xl flex items-center justify-center",
                    esActivo ? (item.href === "/user/pay" ? "bg-boton text-white shadow-boton" : "bg-white text-brand-600 shadow-sm") : "text-suave"
                  )}
                >
                  <item.icon className="w-[18px] h-[18px]" strokeWidth={esActivo ? 2.4 : 2} />
                </span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3">
          <button
            onClick={() => setFeedbackOpen(true)}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl font-titulo text-sm font-semibold text-tinta-2 hover:bg-fondo hover:text-tinta transition-all cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl flex items-center justify-center text-suave">
              <MessageSquarePlus className="w-[18px] h-[18px]" />
            </span>
            Sugerencias
          </button>
          <div className="rounded-[20px] bg-fondo border border-linea-suave p-3 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-hero text-white flex items-center justify-center font-titulo text-[13px] font-bold shrink-0 select-none">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-titulo text-[13px] font-bold text-tinta truncate">{userName}</p>
              <p className="text-[11.5px] text-suave">Propietario</p>
            </div>
            <button
              onClick={handleSignOut}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="w-9 h-9 rounded-xl text-suave hover:text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
            >
              <LogOut className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      </aside>

      {/* Barra de arriba (celular y tablet) */}
      <header className="lg:hidden sticky top-0 z-40 bg-fondo/90 backdrop-blur-md border-b border-linea/60">
        <div className="px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link href="/user" className="active:scale-95 transition-transform">
            <LogoAlimin
              className="h-9 w-auto object-contain"
              textClassName="font-titulo text-base font-extrabold tracking-tight text-tinta leading-none"
              markClassName="w-8 h-8 object-contain"
            />
          </Link>
          <div className="relative" ref={refMenu}>
            <button
              onClick={() => setMenuCuenta((v) => !v)}
              aria-expanded={menuCuenta}
              aria-label="Mi cuenta"
              className="w-10 h-10 rounded-full bg-hero text-white flex items-center justify-center font-titulo text-[13px] font-bold active:scale-95 transition-transform cursor-pointer"
            >
              {initials}
            </button>
            {menuCuenta ? (
              <div className="absolute right-0 mt-2 w-64 bg-white rounded-2xl shadow-flotante border border-linea overflow-hidden animate-fade-in">
                <div className="px-4 py-3 border-b border-linea-suave">
                  <p className="text-[11px] text-suave">Hola,</p>
                  <p className="font-titulo text-sm font-bold text-tinta truncate">{userName}</p>
                </div>
                <button
                  onClick={() => {
                    setMenuCuenta(false);
                    setFeedbackOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 font-titulo text-sm font-semibold text-tinta hover:bg-fondo cursor-pointer"
                >
                  <MessageSquarePlus className="w-[18px] h-[18px] text-brand-600" /> Sugerencias
                </button>
                <button
                  onClick={handleSignOut}
                  className="w-full flex items-center gap-3 px-4 py-3 font-titulo text-sm font-semibold text-red-700 hover:bg-red-50 border-t border-linea-suave cursor-pointer"
                >
                  <LogOut className="w-[18px] h-[18px]" /> Cerrar sesión
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="lg:pl-[264px] flex flex-col min-h-screen">
        <main className="flex-1 w-full max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-10 pt-4 sm:pt-6 lg:pt-10 pb-6 lg:pb-12">
          {children}
        </main>

        <footer className="hidden lg:block border-t border-linea">
          <div className="max-w-[1180px] mx-auto px-10 py-6 flex items-center justify-between gap-4 text-xs text-suave">
            <div className="flex flex-wrap gap-5">
              <button onClick={() => setFeedbackOpen(true)} className="hover:text-brand-600 cursor-pointer">Sugerencias</button>
              <Link href="/legal?type=terms" className="hover:text-brand-600">Términos y Condiciones</Link>
              <Link href="/legal?type=privacy" className="hover:text-brand-600">Privacidad</Link>
              <Link href="/legal?type=support" className="hover:text-brand-600">Soporte</Link>
            </div>
            <p>Alimin Cobranzas v2.1.0 • © 2024 Todos los derechos reservados</p>
          </div>
        </footer>
        <div className="lg:hidden pb-28 text-center text-[11px] text-suave space-x-3">
          <Link href="/legal?type=terms" className="hover:text-brand-600">Términos</Link>
          <Link href="/legal?type=privacy" className="hover:text-brand-600">Privacidad</Link>
          <Link href="/legal?type=support" className="hover:text-brand-600">Soporte</Link>
        </div>
      </div>

      {/* Barra flotante de abajo (celular y tablet), como la de la app */}
      <nav
        aria-label="Portal del cliente"
        className="lg:hidden fixed left-4 right-4 sm:left-1/2 sm:right-auto sm:w-[420px] sm:-translate-x-1/2 bottom-[max(12px,env(safe-area-inset-bottom))] z-50 h-[68px] rounded-3xl bg-white border border-linea shadow-flotante flex items-center px-1.5"
      >
        {menu.map((item) => {
          const esActivo = activo(pathname, item.href);
          if (item.href === "/user/pay") {
            return (
              <div key={item.href} className="flex-1 flex justify-center">
                <Link
                  href={item.href}
                  aria-current={esActivo ? "page" : undefined}
                  className="-mt-9 w-[62px] h-[62px] rounded-[22px] bg-boton text-white border-[5px] border-white shadow-boton flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform"
                >
                  <item.icon className="w-6 h-6" strokeWidth={2.3} />
                  <span className="font-titulo text-[10px] font-bold">{item.label}</span>
                </Link>
              </div>
            );
          }
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={esActivo ? "page" : undefined}
              className={cn(
                "flex-1 min-h-[56px] flex flex-col items-center justify-center gap-[3px] font-titulo text-[10.5px]",
                esActivo ? "text-brand-600 font-extrabold" : "text-suave font-semibold"
              )}
            >
              <item.icon className="w-[22px] h-[22px]" strokeWidth={esActivo ? 2.4 : 2} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </div>
  );
}
