"use client";
import { useEffect, useMemo, useState } from "react";
import { getUserLots } from "@/actions/user";
import { MessageCircle, ShieldCheck } from "lucide-react";
import DocumentosCliente from "@/components/shared/DocumentosCliente";
import { Cargando, CuadroIcono, Encabezado, Tarjeta } from "@/components/cliente/ui";
import { soporteDe } from "@/lib/soporteCliente";
import { downloadDocument } from "@/lib/utils";

export default function UserDocuments() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getUserLots().then((result) => {
      setData(result);
      setLoading(false);
    });
  }, []);

  // Un cliente puede tener varios lotes, y cada lote trae su propio armado.
  // Se juntan en una sola tabla y cada fila queda marcada con su lote: separar
  // por lote obligaría a elegir primero cuál mirar, y lo que el cliente quiere
  // es ver todo su historial de una.
  const documentos = useMemo(() => {
    const lots = data?.lots || [];
    const marcar = (filas: any[], lote: string) =>
      filas.map((f: any) => ({ ...f, lote }));

    const unido = {
      cuotas: [] as any[],
      documentos: [] as any[],
    };

    for (const lot of lots) {
      const d = lot.documentos;
      if (!d) continue;
      // La etiqueta solo se muestra cuando hay más de un lote: con uno solo es
      // ruido repetido en cada fila.
      const etiqueta = lots.length > 1 ? `Lote ${lot.lotNumber}` : "";
      unido.cuotas.push(...marcar(d.cuotas || [], etiqueta));
      unido.documentos.push(...marcar(d.documentos || [], etiqueta));
    }

    // Con varios lotes hay que reordenar: cada lote venía ordenado por dentro,
    // pero concatenarlos deja la cuota 1 del primero antes que la 20 del
    // segundo.
    if (lots.length > 1) {
      const masReciente = (a: any, b: any) =>
        new Date(b.fechaPago || b.fecha || 0).getTime() -
        new Date(a.fechaPago || a.fecha || 0).getTime();
      unido.cuotas.sort(masReciente);
      // Mismo criterio que arma el servidor: primero los pagos, después los
      // archivos de la propiedad, y dentro de cada grupo lo más reciente arriba.
      unido.documentos.sort((a, b) => (a.orden || 0) - (b.orden || 0) || masReciente(a, b));
    }

    return unido;
  }, [data]);

  if (loading) {
    return <Cargando texto="Sincronizando tus documentos..." />;
  }

  const lots = data?.lots || [];
  const lot = lots[0];
  const soporte = soporteDe(lot?.projectSlug);
  // Certificado de cuotas al día: arriba, como en la app, cuando el cliente
  // está al día (es lo que más piden para trámites y bancos).
  const certificado = lot?.documents?.find(
    (d: any) => d.name?.toLowerCase().includes("certificado") || d.category?.toLowerCase().includes("certificado")
  );
  const pedirCertificado = soporte.link(
    `Hola ${soporte.nombre}, necesito mi certificado de cuotas al día${lot ? ` del Lote ${lot.lotNumber} de ${lot.projectName}` : ""}`
  );
  const linkSoporte = soporte.link(
    `Hola ${soporte.nombre}, necesito un documento${lot ? ` de mi Lote ${lot.lotNumber} de ${lot.projectName}` : ""}`
  );

  return (
    <div className="space-y-6 max-w-[1180px] mx-auto">
      <Encabezado
        titulo="Documentos"
        subtitulo={lots.length === 1 ? `${lot.projectName} · Lote ${lot.lotNumber}` : "Todos tus documentos en un solo lugar"}
      />

      {lots.length === 1 && lot.isUpToDate ? (
        <section className="relative overflow-hidden rounded-[26px] bg-hero text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4">
          <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 w-56 h-56 rounded-full bg-white/10" />
          <span className="relative w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </span>
          <div className="relative flex-1">
            <p className="font-titulo text-lg font-extrabold">Certificado de cuotas al día</p>
            <p className="text-[13px] text-white/90">
              {certificado ? "Sirve para trámites y bancos." : "Pídelo a postventa cuando lo necesites para un trámite o un banco."}
            </p>
          </div>
          {certificado ? (
            <button
              onClick={() => downloadDocument(certificado.url, certificado.name, certificado.fileType)}
              className="relative min-h-[46px] px-5 rounded-2xl bg-white text-brand-700 font-titulo text-[13.5px] font-extrabold cursor-pointer hover:bg-white/95"
            >
              Descargar PDF
            </button>
          ) : (
            <a
              href={pedirCertificado}
              target="_blank"
              rel="noopener noreferrer"
              className="relative min-h-[46px] px-5 rounded-2xl bg-white text-brand-700 font-titulo text-[13.5px] font-extrabold inline-flex items-center justify-center hover:bg-white/95"
            >
              Pedir certificado
            </a>
          )}
        </section>
      ) : null}

      <DocumentosCliente documentos={documentos} />

      <Tarjeta className="p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        <CuadroIcono icono={MessageCircle} className="bg-emerald-50 text-whatsapp" tamano="w-11 h-11" />
        <p className="flex-1 text-[13px] text-tinta-2">
          Todos tus documentos están disponibles 24/7. Si necesitas algún documento adicional, escríbele a{" "}
          <b className="font-titulo text-tinta">{soporte.nombre}</b> de postventa.
        </p>
        <a
          href={linkSoporte}
          target="_blank"
          rel="noopener noreferrer"
          className="px-4 py-2.5 rounded-xl bg-whatsapp text-white font-titulo text-xs font-bold hover:brightness-95 text-center"
        >
          Escribir por WhatsApp
        </a>
      </Tarjeta>
    </div>
  );
}
