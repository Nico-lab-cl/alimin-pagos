// Corre una vez al arrancar el servidor (convencion de Next.js).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { iniciarProgramadorResumen } = await import("./lib/programadorResumen");
    iniciarProgramadorResumen();
    const { iniciarProgramadorCorreos } = await import("./lib/programadorCorreos");
    iniciarProgramadorCorreos();
    const { iniciarProgramadorAvisosCuota } = await import("./lib/programadorAvisosCuota");
    iniciarProgramadorAvisosCuota();
    const { iniciarProgramadorPasarela } = await import("./lib/programadorPasarela");
    iniciarProgramadorPasarela();
    const { iniciarProgramadorAnexos } = await import("./lib/programadorAnexos");
    iniciarProgramadorAnexos();
  }
}
