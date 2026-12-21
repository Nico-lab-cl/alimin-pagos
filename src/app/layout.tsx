import type { Metadata } from "next";
import { Inter, Montserrat, Outfit, Roboto } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";
import { AuthProvider } from "@/components/providers/AuthProvider";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
});

// Las de la app movil de clientes: el portal del cliente usa el mismo diseño.
const montserrat = Montserrat({
  subsets: ["latin"],
  variable: "--font-montserrat",
});

const roboto = Roboto({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-roboto",
});

export const metadata: Metadata = {
  title: "Portal de Pagos — Alimin SPA",
  description: "Portal de pagos para proyectos inmobiliarios Alimin SPA. Gestiona tus cuotas, comprobantes y documentos.",
  icons: {
    icon: "/favicon.png",
  },
};

import { MobileNav } from "@/components/MobileNav";
import { FCMInitializer } from "@/components/FCMInitializer";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className={`${inter.variable} ${outfit.variable} ${montserrat.variable} ${roboto.variable} font-outfit antialiased`}>
        <AuthProvider>
          <FCMInitializer />
          {children}
          <MobileNav />
        </AuthProvider>
        <Toaster
          position="top-right"
          richColors
          closeButton
          toastOptions={{
            style: {
              fontFamily: "var(--font-inter)",
            },
          }}
        />
      </body>
    </html>
  );
}
