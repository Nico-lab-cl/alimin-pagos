import { Lock } from "lucide-react";

/**
 * Marcas de tarjeta que acepta la pasarela (Banchile Pagos: Visa y
 * Mastercard, de crédito, débito y prepago), para que el cliente reconozca
 * dónde va a pagar. No se muestra Transbank: el pago no pasa por Transbank.
 */

function Visa() {
  return (
    <svg viewBox="0 0 48 30" className="h-7 w-auto" role="img" aria-label="Visa">
      <rect x="0.5" y="0.5" width="47" height="29" rx="4.5" fill="#fff" stroke="#E2E8F0" />
      <text
        x="24"
        y="20.5"
        textAnchor="middle"
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize="13"
        fontWeight="900"
        fontStyle="italic"
        fill="#1A1F71"
        letterSpacing="0.5"
      >
        VISA
      </text>
    </svg>
  );
}

function Mastercard() {
  return (
    <svg viewBox="0 0 48 30" className="h-7 w-auto" role="img" aria-label="Mastercard">
      <rect x="0.5" y="0.5" width="47" height="29" rx="4.5" fill="#fff" stroke="#E2E8F0" />
      <circle cx="19.5" cy="15" r="8" fill="#EB001B" />
      <circle cx="28.5" cy="15" r="8" fill="#F79E1B" />
      <path d="M24 8.4a8 8 0 0 1 0 13.2a8 8 0 0 1 0-13.2z" fill="#FF5F00" />
    </svg>
  );
}

export function MarcasTarjeta() {
  return (
    <div className="rounded-2xl bg-white border border-linea-suave px-3.5 py-3 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Visa />
        <Mastercard />
        <span className="text-[11.5px] font-semibold text-tinta-2">Crédito · Débito · Prepago</span>
      </div>
      <p className="flex items-center gap-1.5 text-[11.5px] text-suave">
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span>
          Procesado por <span className="font-bold text-[#002464]">Banchile Pagos</span>{", del Banco de Chile"}
        </span>
      </p>
    </div>
  );
}
