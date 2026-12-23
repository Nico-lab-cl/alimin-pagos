/**
 * Lo que hace el notario con el documento ya firmado. FirmaTuDocu lo habilito
 * en la API el 23-12-2026, igual en pruebas y en produccion; si no se manda
 * nada usa COPIA_AUTORIZADA. Se fija al crear el documento: despues no cambia.
 *
 * Sin dependencias del servidor: lo usan tambien las pantallas.
 */
export type TramiteNotarial = "COPIA_AUTORIZADA" | "AUTORIZACION_FIRMA" | "PROTOCOLIZACION";

/** El que viene marcado, y el de los envios que salen solos (reserva web y promesa). */
export const TRAMITE_POR_DEFECTO: TramiteNotarial = "AUTORIZACION_FIRMA";

/** Los que se pueden elegir en el portal, con el precio publicado por FirmaTuDocu. */
export const TRAMITES: { valor: TramiteNotarial; nombre: string; descripcion: string; precio: string }[] = [
  {
    valor: "AUTORIZACION_FIRMA",
    nombre: "Autorización de firma",
    descripcion: "El notario autoriza las firmas del documento.",
    precio: "$32.990",
  },
  {
    valor: "COPIA_AUTORIZADA",
    nombre: "Copia autorizada",
    descripcion: "El notario certifica que la copia es fiel al documento firmado.",
    precio: "$26.990",
  },
];

/** Un tramite de los que ofrece el portal, o null si llego otra cosa. */
export function tramiteValido(v: unknown): TramiteNotarial | null {
  return TRAMITES.find((t) => t.valor === v)?.valor ?? null;
}

export function nombreTramite(v: string | null | undefined): string {
  if (v === "PROTOCOLIZACION") return "Protocolización";
  return TRAMITES.find((t) => t.valor === v)?.nombre ?? "Copia autorizada";
}

export function precioTramite(v: TramiteNotarial): string {
  return TRAMITES.find((t) => t.valor === v)?.precio ?? "";
}
