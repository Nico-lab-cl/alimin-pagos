/**
 * Programador interno de la firma de anexos: el servidor revisa cada 20
 * segundos si hay envios programados cuya hora (de Chile) ya llego y los manda
 * a FirmaTuDocu, aunque nadie tenga la pantalla abierta. Mismo esquema que
 * programadorCorreos.ts.
 *
 * - Lo arranca src/instrumentation.ts al iniciar el servidor.
 * - Solo corre en produccion: un `npm run dev` local nunca manda nada.
 * - Cada envio se toma de forma atomica y usa su llave de idempotencia, asi
 *   que un reinicio a medio camino no lo cobra dos veces.
 * - Si el servidor estuvo caido y la hora se paso por mas de 6 horas, queda
 *   con error en vez de llegarle al cliente a destiempo.
 * - Se apaga con la variable ANEXOS_PROGRAMADOS_AUTO=false.
 */

import { revisarAnexosProgramados } from "@/lib/anexos/servicio";

const CADA_MS = 20 * 1000;

const g = globalThis as unknown as { __programadorAnexos?: NodeJS.Timeout; __anexosEnCurso?: boolean };

async function vuelta() {
  if (g.__anexosEnCurso) return;
  g.__anexosEnCurso = true;
  try {
    await revisarAnexosProgramados();
  } catch (e: any) {
    // Sin la migracion 18 o la 22 no hay nada programado.
    if (e?.code !== "P2021" && e?.code !== "P2022") console.error("[anexos-programados] fallo:", e);
  } finally {
    g.__anexosEnCurso = false;
  }
}

export function iniciarProgramadorAnexos() {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.ANEXOS_PROGRAMADOS_AUTO === "false") return;
  if (g.__programadorAnexos) return;
  g.__programadorAnexos = setInterval(vuelta, CADA_MS);
  setTimeout(vuelta, 10 * 1000);
  console.log("[anexos-programados] programador activo: revisa cada 20 segundos (hora de Chile).");
}
