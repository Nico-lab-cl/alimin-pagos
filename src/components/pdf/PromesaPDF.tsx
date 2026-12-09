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
  tabla: { marginBottom: 10, borderTopWidth: 0.75, borderLeftWidth: 0.75, borderColor: "#444444" },
  tablaFila: { flexDirection: "row" },
  tablaCelda: {
    borderRightWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: "#444444",
    paddingVertical: 3,
    paddingHorizontal: 5,
    fontSize: 10.5,
  },
});

export function PromesaPDF({
  bloques,
  aviso,
  titulo = "Promesa de compraventa",
}: {
  bloques: Bloque[];
  aviso?: string | null;
  titulo?: string;
}) {
  return (
    <Document title={titulo} author="Alimin" language="es">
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
          if (bl.tipo === "tabla") {
            const anchos = bl.anchos ?? bl.filas[0].map(() => 1);
            return (
              <View key={i} style={styles.tabla} wrap={false}>
                {bl.filas.map((fila, j) => (
                  <View key={j} style={styles.tablaFila}>
                    {fila.map((celda, k) => (
                      <Text key={k} style={[styles.tablaCelda, { flex: anchos[k] ?? 1 }, j === 0 ? styles.bold : {}]}>
                        {celda}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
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
