/**
 * Conciliacion de pagos con tarjeta: cada 5 minutos el propio servidor
 * pregunta a Banchile por los intentos que siguen abiertos (ver
 * conciliarPagosPendientes). Hace falta porque el aviso del banco llega una
 * sola vez, sin reintentos, y en el ambiente de pruebas no llega nunca.
 *
 * Solo en produccion. Se apaga con BANCHILE_CONCILIACION_AUTO=false.
 * Si la tabla pagos_pasarela aun no existe (migracion 20 sin correr), no hace
 * nada y no llena el log.
 */
import { conciliarPagosPendientes } from "@/lib/pasarela/pagosTarjeta";

const CADA_MS = 5 * 60 * 1000;

const g = globalThis as unknown as { __programadorPasarela?: NodeJS.Timeout; __pasarelaEnCurso?: boolean };

async function revisar() {
  if (g.__pasarelaEnCurso) return;
  g.__pasarelaEnCurso = true;
  try {
    const r = await conciliarPagosPendientes();
    if (r.revisados || r.trabados) console.log(`[pasarela] conciliacion: ${r.revisados} revisados, ${r.trabados} trabados`);
  } catch (e: any) {
    if (e?.code !== "P2021") console.error("[pasarela] conciliacion fallo:", e?.message);
  } finally {
    g.__pasarelaEnCurso = false;
  }
}

export function iniciarProgramadorPasarela() {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.BANCHILE_CONCILIACION_AUTO === "false") return;
  if (g.__programadorPasarela) return;
  g.__programadorPasarela = setInterval(revisar, CADA_MS);
}
