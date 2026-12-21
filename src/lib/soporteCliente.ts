/**
 * WhatsApp de postventa que ve el cliente, por proyecto. Es el mismo reparto
 * que la app movil (alimin-app, src/lib/soporte.ts) y que los avisos
 * (src/lib/evolution.ts): Cindy atiende Lomas del Mar y Arena y Sol; Denisse,
 * Libertad y Alegria.
 */
const CINDY = { nombre: "Cindy", telefono: "56997129532", visible: "+56 9 9712 9532" };
const DENISSE = { nombre: "Denisse", telefono: "56923820537", visible: "+56 9 2382 0537" };

export function soporteDe(projectSlug?: string | null) {
  const persona = projectSlug === "libertad-y-alegria" ? DENISSE : CINDY;
  return {
    ...persona,
    link: (mensaje: string) => `https://wa.me/${persona.telefono}?text=${encodeURIComponent(mensaje)}`,
  };
}
