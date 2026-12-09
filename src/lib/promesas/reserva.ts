import { DatosPromesa, ParteCompradora, fechaLarga, pesos, rutConPuntos } from "./datos";
import { Bloque, SIN_DATO, b, p, tablaCuotasBloque, v } from "./plantillas";

/**
 * Contrato de reserva: lo primero que firma el cliente despues de pagar la
 * reserva. Recien firmado por todos sale la promesa de compraventa.
 *
 * Texto tomado de los contratos que mando el equipo el 09-12-2026:
 *   "Contrato Reserva Lomas del Mar 200m2.docx"
 *   "Contrato Reserva Lomas del Mar 390m2.docx"
 *   "Contrato Reserva Lomas del Mar 200m2 Minipie.docx" (promocion desde el 10-12-2026)
 *   "Contrato Reserva Arena y Sol 200m2.docx"
 * Los cuatro son el mismo texto; cambian la sociedad, la ubicacion, la
 * superficie y el plan de pago. Los montos del contrato salen de la ficha
 * (la misma fuente que la promesa); los planes de abajo sirven para crear la
 * ficha de una reserva web y para reconocer de que plan es una ficha.
 */

// ------------------------------------------------------------------ planes

export interface TramoPlan {
  from: number;
  to: number;
  amount: number;
}

export interface PlanReserva {
  id: string;
  projectSlug: string;
  /** Como lo dice el contrato: "Lomas del Mar · Promoción Minipie". */
  nombre: string;
  superficieM2: number;
  precioTotal: number;
  /** Pie bruto: la reserva es parte de el. */
  pie: number;
  cuotas: number;
  /** Tramos anuales de todas las cuotas menos la ultima (formato installment_ranges). */
  tramos: TramoPlan[];
  ultimaCuota: number;
  /** Solo se ofrece si lo piden (promocion); si no, el plan normal de su superficie. */
  promocion?: string;
}

const tramosAnuales = (montos: number[], cuotasSinUltima: number): TramoPlan[] =>
  montos
    .map((amount, i) => ({ from: i * 12 + 1, to: Math.min((i + 1) * 12, cuotasSinUltima), amount }))
    .filter((t) => t.from <= cuotasSinUltima);

export const PLANES_RESERVA: PlanReserva[] = [
  {
    id: "lomas-200",
    projectSlug: "lomas-del-mar",
    nombre: "Lomas del Mar",
    superficieM2: 200,
    precioTotal: 38_890_000,
    pie: 5_500_000,
    cuotas: 56,
    tramos: tramosAnuales([550_000, 575_000, 601_000, 628_000, 656_000], 55),
    ultimaCuota: 550_000,
  },
  {
    id: "lomas-390",
    projectSlug: "lomas-del-mar",
    nombre: "Lomas del Mar",
    superficieM2: 390,
    precioTotal: 48_890_000,
    pie: 7_500_000,
    cuotas: 68,
    tramos: tramosAnuales([550_000, 575_000, 601_000, 628_000, 656_000, 685_000], 67),
    ultimaCuota: 475_000,
  },
  {
    id: "lomas-200-minipie",
    projectSlug: "lomas-del-mar",
    nombre: "Lomas del Mar · Promoción Minipie",
    superficieM2: 200,
    precioTotal: 45_890_000,
    pie: 1_500_000,
    cuotas: 71,
    tramos: tramosAnuales([550_000, 578_000, 606_000, 637_000, 669_000, 702_000], 70),
    ultimaCuota: 890_000,
    promocion: "minipie",
  },
  {
    id: "arena-200",
    projectSlug: "arena-y-sol",
    nombre: "Arena y Sol",
    superficieM2: 200,
    precioTotal: 47_890_000,
    pie: 18_000_000,
    cuotas: 55,
    tramos: tramosAnuales([500_000, 523_000, 546_000, 571_000, 596_000], 54),
    ultimaCuota: 634_000,
  },
];

/** Suma pie + cuotas del plan: tiene que dar el precio total al peso. */
export function totalDelPlan(plan: PlanReserva): number {
  let saldo = plan.ultimaCuota;
  for (const t of plan.tramos) saldo += (t.to - t.from + 1) * t.amount;
  return plan.pie + saldo;
}

/**
 * Plan para una reserva nueva: el de la promocion si la piden; si no, el
 * normal del proyecto cuya superficie este mas cerca de la del lote.
 */
export function planParaReserva(
  projectSlug: string,
  areaM2: number | null,
  promocion?: string | null,
): PlanReserva | null {
  const delProyecto = PLANES_RESERVA.filter((pl) => pl.projectSlug === projectSlug);
  if (promocion) return delProyecto.find((pl) => pl.promocion === promocion) ?? null;
  const normales = delProyecto.filter((pl) => !pl.promocion);
  if (!normales.length) return null;
  if (!areaM2) return normales.length === 1 ? normales[0] : null;
  return [...normales].sort((a, c) => Math.abs(a.superficieM2 - areaM2) - Math.abs(c.superficieM2 - areaM2))[0];
}

/** El plan con que calza la ficha (precio total y numero de cuotas), o null. */
export function planDeLaFicha(d: DatosPromesa): PlanReserva | null {
  return (
    PLANES_RESERVA.find(
      (pl) => pl.projectSlug === d.projectSlug && pl.precioTotal === d.precioTotal && pl.cuotas === d.cuotas,
    ) ?? null
  );
}

// -------------------------------------------------------------- vendedoras

export interface VendedoraReserva {
  sociedad: string;
  rut: string;
  ubicacion: string;
  /** Quien firma en FirmaTuDocu por la inmobiliaria (decidido 09-12-2026: solo Marcela López). */
  firmante: { nombre: string; rut: string; email: string };
}

const MARCELA = {
  nombre: "MARCELA ALEJANDRA LÓPEZ AGUIRRE",
  rut: "17.103.628-3",
  email: "inmobiliaria@aliminspa.cl",
};

export const VENDEDORAS_RESERVA: Record<string, VendedoraReserva> = {
  "lomas-del-mar": {
    sociedad: "Alimin Lomas del Mar SpA",
    rut: "78.174.613-4",
    ubicacion: "Las Cruces, comuna de El Tabo",
    firmante: MARCELA,
  },
  "arena-y-sol": {
    sociedad: "Alimin Arena y Sol SpA",
    rut: "78.007.159-1",
    ubicacion: "El Membrillo, Hijuela 3, camino antiguo Algarrobo, comuna de El Tabo",
    firmante: MARCELA,
  },
};

/** Dias corridos para firmar la promesa desde el contrato de reserva (clausula 5). */
export const DIAS_PARA_PROMESA = 10;

// ---------------------------------------------------------------- plantilla

function comparecencia(c: ParteCompradora): string {
  const rut = c.rut ? rutConPuntos(c.rut) || c.rut : SIN_DATO;
  return (
    `${c.nombre.toUpperCase()}, ${v(c.estadoCivil)}, ${v(c.profesion)}, cédula nacional de identidad número ` +
    `${rut}, domiciliado(a) en ${v(c.domicilio)}`
  );
}

export function armarContratoReserva(d: DatosPromesa, ven: VendedoraReserva, plan: PlanReserva | null): Bloque[] {
  const limite = new Date(d.fecha.getTime() + DIAS_PARA_PROMESA * 86_400_000);
  const superficie = plan?.superficieM2 ?? d.superficieM2;
  const terreno = d.etapa ? `${d.lote}, etapa ${d.etapa}` : d.lote;
  const nombreProyecto = plan?.nombre ?? d.projectName;

  const bloques: Bloque[] = [
    { tipo: "titulo", texto: "CONTRATO RESERVA DE TERRENO" },
    p(
      `Con fecha ${fechaLarga(d.fecha)}, comparecen: por una parte, ` +
        d.compradores.map(comparecencia).join("; y ") +
        `, en adelante "la parte reservante"; y por la otra, en representación de ${ven.sociedad}, Rol Único ` +
        `Tributario número ${ven.rut}, domiciliada para estos efectos en Hijuela 3, camino antiguo Algarrobo, ` +
        "comuna de El Tabo, don Patricio Andrés Escobar Díaz, chileno, soltero, cédula de identidad número " +
        "18.147.698-2, y doña Marcela Alejandra López Aguirre, chilena, divorciada, cédula de identidad número " +
        '17.103.628-3, en adelante "Alimin" o "la parte vendedora"; quienes exponen que han convenido lo siguiente:',
    ),
    p(
      b("1.- "),
      `La parte reservante hace entrega en este acto de la cantidad de `,
      b(pesos(d.reserva)),
      " pesos chilenos, mediante transferencia electrónica o depósito a la cuenta que Alimin indique, quedando " +
        "con ello en calidad de reserva por el terreno N° ",
      b(terreno),
      `, de una superficie aproximada de ${superficie ? `${superficie.toLocaleString("es-CL")} m²` : SIN_DATO}, ` +
        `correspondiente al proyecto ${nombreProyecto}, ubicado en ${ven.ubicacion}. El monto antes señalado será ` +
        "descontado del valor del pie del terreno al momento de suscribirse la promesa de compraventa.",
    ),
    p(
      b("2.- "),
      "El precio total del terreno, bajo la modalidad de crédito directo con Alimin, tiene un valor de ",
      b(pesos(d.precioTotal)),
      ", pagadero de la siguiente forma: un pie de ",
      b(pesos(d.pieBruto)),
      ", pagado al momento de la firma de la promesa de compraventa (del cual se descuenta la reserva señalada " +
        "en el número anterior), y el saldo de ",
      b(pesos(d.saldoEnCuotas)),
      ` mediante ${d.cuotas} cuotas mensuales y sucesivas, en pesos chilenos, sin reajuste según la Unidad de ` +
        "Fomento ni otro índice. " +
        (d.hayTramos
          ? "El monto de la cuota se reajusta una sola vez al año, conforme a la siguiente tabla, la que forma " +
            "parte integrante de este contrato y de la promesa de compraventa que en definitiva se suscriba:"
          : "El monto de cada cuota se indica en la siguiente tabla, la que forma parte integrante de este " +
            "contrato y de la promesa de compraventa que en definitiva se suscriba:"),
    ),
    tablaCuotasBloque(d),
    p(
      "Las partes dejan constancia de que, sumados el pie y el total de las cuotas antes señaladas, el valor total " +
        `a crédito asciende a ${pesos(d.pieBruto + d.saldoEnCuotas)}, y de que el monto de cada cuota, para todos ` +
        "los años del plazo, queda determinado desde esta misma fecha" +
        (d.hayTramos ? ", sin perjuicio del reajuste anual pactado precedentemente." : "."),
    ),
    p(
      b("3.- "),
      "El terreno incluye arranque de agua certificado por la SEREMI de Salud, medidor de luz y Rol individual, " +
        "en condominio cerrado. Los propietarios deberán solventar los costos de mantención de la sala de máquinas " +
        "y de la energía eléctrica de uso común, los que se dividirán entre todos los propietarios.",
    ),
    p(
      b("4.- "),
      "La venta del terreno reservado se realiza en verde, de lo cual la parte reservante declara encontrarse en " +
        "conocimiento. La entrega del bien raíz para obras preliminares se realizará en la fecha que las partes " +
        "acuerden en la promesa de compraventa.",
    ),
    p(b("5.- "), "La promesa de compraventa deberá suscribirse a más tardar el día ", b(fechaLarga(limite)), "."),
    p(
      b("6.- "),
      "En caso de que la parte reservante desista de la compra, el monto de la reserva quedará en poder de Alimin " +
        "a título de indemnización, sin restitución alguna.",
    ),
    p(
      b("7.- "),
      "Los gastos operacionales derivados de la promesa de compraventa, equivalentes a $350.000, serán de cargo " +
        "de la parte reservante.",
    ),
    p(
      b("8.- "),
      "Las partes dejan constancia de que renuncian a cualquier acción judicial que pudiera emanar de este contrato.",
    ),
    p("En comprobante, firman electrónicamente conforme a la Ley N° 19.799:"),
    {
      tipo: "firmas",
      firmas: [
        ...d.compradores.map((c) => ({
          nombre: c.nombre.toUpperCase(),
          rut: c.rut ? rutConPuntos(c.rut) || c.rut : SIN_DATO,
          rol: "Parte reservante",
        })),
        { nombre: ven.firmante.nombre, rut: ven.firmante.rut, rol: `p.p. ${ven.sociedad}` },
      ],
    },
  ];
  return bloques;
}

/**
 * Lo que impide armar o enviar el contrato de reserva, ademas de lo que ya
 * pide la ficha (nombre, RUT, correo).
 */
export function faltantesReserva(d: DatosPromesa): string[] {
  const f: string[] = [];
  if (!VENDEDORAS_RESERVA[d.projectSlug]) f.push(`El proyecto ${d.projectName} no tiene contrato de reserva`);
  if (!d.reserva) f.push("Monto de la reserva");
  if (d.cuotas <= 0) f.push("Cuotas: el contrato de reserva es para crédito directo y la ficha no tiene cuotas");
  return f;
}

/** Avisos que no bloquean: la ficha no calza con ningun plan vigente. */
export function avisosReserva(d: DatosPromesa, plan: PlanReserva | null): string[] {
  if (plan) return [];
  return [
    `La ficha (${pesos(d.precioTotal)} en ${d.cuotas} cuotas) no calza con ningún plan vigente de ` +
      `${d.projectName}: el contrato usa los montos de la ficha.`,
  ];
}
