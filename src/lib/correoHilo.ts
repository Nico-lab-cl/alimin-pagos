/**
 * Utilidades puras de los hilos de respuesta del correo (sin base de datos),
 * para que las use tanto el servidor como la pantalla.
 */

/** Tope del cuerpo de una respuesta escrita desde el portal. */
export const EMAIL_REPLY_MAX = 4000;

/**
 * Corta la parte citada de una respuesta ("El lun, 1 dic ... escribió:" y lo
 * que viene abajo), para mostrar solo lo que escribió el cliente. Si el corte
 * dejaría el mensaje vacío, devuelve el texto completo.
 */
export function stripQuotedReply(text: string | null | undefined): string {
  const raw = String(text || "").replace(/\r\n/g, "\n");
  const lines = raw.split("\n");
  const cutPatterns = [
    /^\s*El .{3,200}escribi[oó]:\s*$/i,
    /^\s*On .{3,200}wrote:\s*$/i,
    /^\s*-{2,}\s*(Mensaje original|Original Message|Forwarded message|Mensaje reenviado)/i,
    /^\s*(De|From):\s.+$/i,
    /^\s*_{10,}\s*$/,
  ];
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Gmail a veces parte "El ... escribió:" en dos lineas.
    const joined = i + 1 < lines.length ? `${line} ${lines[i + 1]}` : line;
    if (cutPatterns.some((re) => re.test(line)) || /^\s*El .{3,200}escribi[oó]:\s*$/i.test(joined)) {
      cut = i;
      break;
    }
    if (/^\s*>/.test(line)) {
      cut = i;
      break;
    }
  }
  const visible = lines.slice(0, cut).join("\n").trim();
  return visible || raw.trim();
}

/** Texto plano escrito en el portal → HTML simple para Gmail. */
export function replyTextToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r?\n/g, "<br>");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1e293b">${escaped}</div>`;
}

/** Extrae la dirección de un "Nombre <correo@x.cl>" o la deja tal cual. */
export function bareEmail(value: string | null | undefined): string {
  const s = String(value || "").trim();
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim().toLowerCase();
}
