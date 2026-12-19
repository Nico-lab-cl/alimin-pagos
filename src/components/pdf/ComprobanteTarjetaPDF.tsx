import React from "react";
import { Document, Page, Text, View, StyleSheet, Image } from "@react-pdf/renderer";

/**
 * Comprobante de un pago con tarjeta por Banchile Pagos. Es el "comprobante
 * del cliente" de ese pago: lo que en una transferencia sería la captura que
 * sube el cliente. Se arma con los datos que devuelve el banco al consultar la
 * sesión (autorización, recibo, tarjeta, fecha), los mismos que muestra la
 * pantalla final del checkout.
 */
export type DatosComprobanteTarjeta = {
  empresa: { nombre: string; rut: string; direccion: string; correo: string; color: string; logo?: string };
  cliente: { nombre: string; rut: string | null; proyecto: string; lote: string };
  concepto: string;
  montoClp: number;
  fechaTransaccion: string;
  medioPago: string;
  ultimosDigitos: string | null;
  tipoTarjeta: string | null;
  cuotasBanco: number | null;
  autorizacion: string | null;
  recibo: string | null;
  referencia: string;
  sesion: number | null;
  referenciaInterna: string | null;
  codigoRespuesta: string | null;
  pruebas: boolean;
};

const pesos = (n: number) => "$" + n.toLocaleString("es-CL");

export function ComprobanteTarjetaPDF({ d }: { d: DatosComprobanteTarjeta }) {
  const color = d.empresa.color;
  const s = StyleSheet.create({
    page: { padding: 40, fontFamily: "Helvetica", fontSize: 10, color: "#1e293b" },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      borderBottomWidth: 2,
      borderBottomColor: color,
      paddingBottom: 16,
      marginBottom: 20,
    },
    logo: { width: 80 },
    empresa: { textAlign: "right", fontSize: 9, color: "#64748b" },
    empresaNombre: { fontSize: 11, fontFamily: "Helvetica-Bold", color: "#1e293b" },
    titulo: { fontSize: 20, fontFamily: "Helvetica-Bold", color },
    subtitulo: { fontSize: 10, color: "#64748b", marginTop: 4, marginBottom: 16 },
    pruebas: {
      backgroundColor: "#fef3c7",
      borderWidth: 1,
      borderColor: "#f59e0b",
      color: "#92400e",
      fontFamily: "Helvetica-Bold",
      fontSize: 10,
      padding: 8,
      textAlign: "center",
      marginBottom: 16,
    },
    estado: {
      backgroundColor: "#ecfdf5",
      borderWidth: 1,
      borderColor: "#10b981",
      padding: 14,
      marginBottom: 18,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    estadoTexto: { fontSize: 13, fontFamily: "Helvetica-Bold", color: "#047857" },
    monto: { fontSize: 20, fontFamily: "Helvetica-Bold", color: "#047857" },
    seccion: { marginBottom: 14 },
    seccionTitulo: {
      fontSize: 11,
      fontFamily: "Helvetica-Bold",
      color,
      backgroundColor: "#f1f5f9",
      padding: 6,
      marginBottom: 8,
    },
    fila: { flexDirection: "row", marginBottom: 5 },
    etiqueta: { width: "38%", color: "#64748b" },
    valor: { width: "62%", fontFamily: "Helvetica-Bold" },
    pie: { marginTop: 18, fontSize: 8, color: "#94a3b8", textAlign: "center" },
  });

  const Fila = ({ e, v }: { e: string; v: string | number | null | undefined }) =>
    v === null || v === undefined || v === "" ? null : (
      <View style={s.fila}>
        <Text style={s.etiqueta}>{e}</Text>
        <Text style={s.valor}>{String(v)}</Text>
      </View>
    );

  const tarjeta = `${d.medioPago}${d.ultimosDigitos ? ` terminada en ${d.ultimosDigitos}` : ""}`;

  return (
    <Document title={`Comprobante pago con tarjeta ${d.referencia}`} author={d.empresa.nombre}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          {d.empresa.logo ? <Image src={d.empresa.logo} style={s.logo} /> : <Text style={s.empresaNombre}>{d.empresa.nombre}</Text>}
          <View style={s.empresa}>
            <Text style={s.empresaNombre}>{d.empresa.nombre}</Text>
            <Text>RUT {d.empresa.rut}</Text>
            <Text>{d.empresa.direccion}</Text>
            <Text>{d.empresa.correo}</Text>
          </View>
        </View>

        <Text style={s.titulo}>Comprobante de pago con tarjeta</Text>
        <Text style={s.subtitulo}>Transacción procesada por Banchile Pagos (Web Checkout)</Text>

        {d.pruebas && <Text style={s.pruebas}>AMBIENTE DE PRUEBAS DEL BANCO: NO SE HIZO NINGÚN COBRO REAL</Text>}

        <View style={s.estado}>
          <Text style={s.estadoTexto}>Transacción aprobada</Text>
          <Text style={s.monto}>{pesos(d.montoClp)}</Text>
        </View>

        <View style={s.seccion}>
          <Text style={s.seccionTitulo}>Pago</Text>
          <Fila e="Concepto" v={d.concepto} />
          <Fila e="Total pagado" v={`${pesos(d.montoClp)} CLP`} />
          <Fila e="Fecha de transacción" v={d.fechaTransaccion} />
        </View>

        <View style={s.seccion}>
          <Text style={s.seccionTitulo}>Medio de pago</Text>
          <Fila e="Tarjeta" v={tarjeta} />
          <Fila e="Tipo" v={d.tipoTarjeta} />
          <Fila e="Cuotas con el banco" v={d.cuotasBanco && d.cuotasBanco > 1 ? d.cuotasBanco : null} />
        </View>

        <View style={s.seccion}>
          <Text style={s.seccionTitulo}>Datos de la transacción</Text>
          <Fila e="Autorización" v={d.autorizacion} />
          <Fila e="N° de recibo" v={d.recibo} />
          <Fila e="Referencia" v={d.referencia} />
          <Fila e="N° de sesión" v={d.sesion} />
          <Fila e="Referencia interna" v={d.referenciaInterna} />
          <Fila e="Código de respuesta" v={d.codigoRespuesta} />
        </View>

        <View style={s.seccion}>
          <Text style={s.seccionTitulo}>Cliente</Text>
          <Fila e="Nombre" v={d.cliente.nombre} />
          <Fila e="RUT" v={d.cliente.rut} />
          <Fila e="Proyecto" v={d.cliente.proyecto} />
          <Fila e="Lote" v={d.cliente.lote} />
        </View>

        <Text style={s.pie}>
          Documento generado por el portal de pagos de {d.empresa.nombre} con los datos que informa Banchile Pagos para esta transacción.
        </Text>
      </Page>
    </Document>
  );
}
