import React from "react";
import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import type { Bloque } from "@/lib/promesas/plantillas";

/**
 * PDF de la promesa de compraventa que se envia a FirmaTuDocu. Solo texto:
 * las firmas no van aca, FirmaTuDocu agrega al final una hoja con las firmas
 * electronicas y el QR, y el notario su certificacion al inicio.
 */

const styles = StyleSheet.create({
  page: {
    paddingTop: 64,
    paddingBottom: 64,
    paddingHorizontal: 72,
    fontFamily: "Times-Roman",
    fontSize: 11.5,
    lineHeight: 1.35,
    color: "#111111",
  },
  aviso: {
    position: "absolute",
    top: 24,
    left: 72,
    right: 72,
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    color: "#b45309",
    textAlign: "center",
  },
  titulo: {
    fontFamily: "Times-Bold",
    textAlign: "center",
    marginBottom: 14,
  },
  parrafo: {
    textAlign: "justify",
    marginBottom: 9,
  },
  bold: { fontFamily: "Times-Bold" },
  firmas: { marginTop: 28 },
  firma: { marginBottom: 22 },
  firmaNombre: { fontFamily: "Times-Bold" },
});

export function PromesaPDF({ bloques, aviso }: { bloques: Bloque[]; aviso?: string | null }) {
  return (
    <Document title="Promesa de compraventa" author="Alimin" language="es">
      <Page size="LETTER" style={styles.page}>
        {aviso ? (
          <Text style={styles.aviso} fixed>
            {aviso}
          </Text>
        ) : null}
        {bloques.map((bl, i) => {
          if (bl.tipo === "titulo") {
            return (
              <Text key={i} style={styles.titulo}>
                {bl.texto}
              </Text>
            );
          }
          if (bl.tipo === "parrafo") {
            return (
              <Text key={i} style={styles.parrafo}>
                {bl.tramos.map((t, j) => (
                  <Text
                    key={j}
                    style={[t.b ? styles.bold : {}, t.u ? { textDecoration: "underline" } : {}]}
                  >
                    {t.t}
                  </Text>
                ))}
              </Text>
            );
          }
          return (
            <View key={i} style={styles.firmas} wrap={false}>
              {bl.firmas.map((f, j) => (
                <View key={j} style={styles.firma}>
                  <Text style={styles.firmaNombre}>{f.nombre}</Text>
                  <Text style={styles.firmaNombre}>C.I N° {f.rut}</Text>
                  <Text>{f.rol}</Text>
                </View>
              ))}
            </View>
          );
        })}
      </Page>
    </Document>
  );
}
