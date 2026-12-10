import crypto from "crypto";
import { cookies } from "next/headers";

/**
 * Candado propio del modulo de firma de anexos: ademas de la sesion de ADMIN,
 * hay que escribir la clave del modulo. Cada envio cuesta plata de verdad
 * ($26.990) y lo firma gente que no esta en el portal, asi que no basta con
 * estar dentro del panel.
 *
 * La clave vive en FIRMA_ANEXOS_PASSWORD (EasyPanel), nunca en el repositorio.
 * Al acertarla se guarda una galleta firmada con AUTH_SECRET que vale 8 horas
 * y solo sirve para el correo que la abrio: copiarla a otro navegador no da
 * acceso si ahi hay otra sesion.
 */

const GALLETA = "anexos_acceso";
const DURACION_MS = 8 * 60 * 60 * 1000;

function secreto(): string {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "";
}

export function claveConfigurada(): boolean {
  return Boolean(process.env.FIRMA_ANEXOS_PASSWORD && secreto());
}

function firmar(email: string, vence: number): string {
  return crypto.createHmac("sha256", secreto()).update(`${email}|${vence}`).digest("hex");
}

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** true si la clave escrita es la del modulo (comparacion de tiempo constante). */
export function claveCorrecta(escrita: string): boolean {
  const esperada = process.env.FIRMA_ANEXOS_PASSWORD || "";
  if (!esperada || !escrita) return false;
  // Se compara el resumen y no el texto: asi dos claves de largo distinto
  // tampoco se delatan por el largo.
  const h = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
  return iguales(h(escrita), h(esperada));
}

export async function abrirAcceso(email: string): Promise<void> {
  const vence = Date.now() + DURACION_MS;
  const galletas = await cookies();
  galletas.set(GALLETA, `${vence}.${firmar(email, vence)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(DURACION_MS / 1000),
  });
}

export async function cerrarAcceso(): Promise<void> {
  const galletas = await cookies();
  galletas.delete(GALLETA);
}

/** true si este correo tiene el modulo abierto y la galleta no vencio. */
export async function tieneAcceso(email: string): Promise<boolean> {
  if (!secreto()) return false;
  const valor = (await cookies()).get(GALLETA)?.value || "";
  const punto = valor.indexOf(".");
  if (punto <= 0) return false;
  const vence = Number(valor.slice(0, punto));
  const firma = valor.slice(punto + 1);
  if (!Number.isFinite(vence) || vence < Date.now()) return false;
  return iguales(firma, firmar(email, vence));
}
