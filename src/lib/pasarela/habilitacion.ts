import { esClienteDePrueba } from "@/lib/clientesPrueba";

/**
 * A quien se le ofrece pagar con tarjeta. BANCHILE_PAGOS:
 *  - "pruebas" (por defecto): solo fichas de prueba (esClienteDePrueba:
 *    "Prueba" en el nombre o un lote que empieza con PRUEBA),
 *  - "todos": cualquier cliente,
 *  - "no": nadie.
 * Con credenciales de pruebas el cobro nunca es real, pero igual mueve la
 * ficha: por eso, mientras se prueba, solo a fichas de prueba.
 *
 * Archivo aparte para que terrenosCliente.ts lo use sin importar todo el
 * flujo de pago (que a su vez importa terrenosCliente).
 */
export function tarjetaHabilitadaPara(nombreCliente?: string | null, lote?: string | number | null): boolean {
  const modo = (process.env.BANCHILE_PAGOS || "pruebas").toLowerCase();
  if (modo === "no") return false;
  if (modo === "todos") return true;
  return esClienteDePrueba(nombreCliente, lote);
}

/**
 * Monto máximo de un pago con tarjeta (BANCHILE_MONTO_MAXIMO, en pesos).
 * Sin la variable no hay tope. Con tope, el selector de cuotas no ofrece
 * montos mayores cuando el cliente puede pagar con tarjeta, y el servidor
 * rechaza crear una sesión por más que eso.
 */
export function montoMaximoTarjeta(): number | null {
  const n = Number(String(process.env.BANCHILE_MONTO_MAXIMO || "").replace(/[.\s$]/g, ""));
  return Number.isInteger(n) && n > 0 ? n : null;
}
