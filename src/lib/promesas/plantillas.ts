import { DatosPromesa, ParteCompradora, fechaLarga, pesos, rutConPuntos } from "./datos";

/**
 * Plantillas de promesa de compraventa, como texto con los datos de la ficha
 * ya puestos. El PDF lo dibuja components/pdf/PromesaPDF.tsx.
 *
 * Por ahora hay UNA plantilla: la de Arena y Sol que mandó el equipo el
 * 04-12-2026 ("PROMESA PROYECTO ARENA Y SOL SPA.docx"), adaptada para probar:
 *  - montos en pesos (la original estaba en UF; el portal trabaja en pesos),
 *  - los datos que habian quedado pegados de otros clientes (sitio L23, lote
 *    L13, 216 m2, rol 00830-00044, firmas de otros compradores) salen ahora
 *    de la ficha,
 *  - los espacios en blanco [•] llenos con valores de prueba (plazos, DOM,
 *    ejemplares) y la cuenta de pago tomada del proyecto,
 *  - el cierre dice que firman electronicamente: las firmas las pone
 *    FirmaTuDocu en una hoja al final del PDF.
 * La numeracion de clausulas se dejo como venia. Cuando lleguen las versiones
 * definitivas de cada proyecto se reemplaza el texto aqui.
 */

export interface Tramo {
  t: string;
  b?: boolean;
  u?: boolean;
}
export type Bloque =
  | { tipo: "titulo"; texto: string }
  | { tipo: "parrafo"; tramos: Tramo[] }
  | { tipo: "firmas"; firmas: { nombre: string; rut: string; rol: string }[] }
  /** Tabla simple: la primera fila es el encabezado. */
  | { tipo: "tabla"; filas: string[][]; anchos?: number[] };

export interface Vendedora {
  /** Razon social como aparece en la promesa. */
  sociedad: string;
  sociedadRutEnPalabras: string;
  domicilioSociedad: string;
  representante: {
    nombre: string;
    rut: string;
    nacionalidad: string;
    estadoCivil: string;
    profesion: string;
    domicilio: string;
    fechaMandato: string;
    /** Correo con que firma en FirmaTuDocu. */
    email: string;
  };
}

export interface Plantilla {
  id: string;
  nombre: string;
  vendedora: Vendedora;
  armar: (d: DatosPromesa, v: Vendedora) => Bloque[];
}

export const SIN_DATO = "[sin dato]";

export function v(x: string | null | undefined): string {
  return x && x.trim() ? x.trim() : SIN_DATO;
}

function comparecenciaComprador(c: ParteCompradora): string {
  const rut = c.rut ? rutConPuntos(c.rut) || c.rut : SIN_DATO;
  return (
    `${c.nombre.toUpperCase()}, nacionalidad ${v(c.nacionalidad)}, estado civil ${v(c.estadoCivil)}, ` +
    `profesión u oficio ${v(c.profesion)}, cédula de identidad y rol único tributario número ${rut}, ` +
    `domiciliado(a) en ${v(c.domicilio)}`
  );
}

function listaNombres(cs: ParteCompradora[]): string {
  const n = cs.map((c) => c.nombre.toUpperCase());
  return n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} y ${n[n.length - 1]}`;
}

export const p = (...tramos: (Tramo | string)[]): Bloque => ({
  tipo: "parrafo",
  tramos: tramos.map((t) => (typeof t === "string" ? { t } : t)),
});
export const b = (t: string): Tramo => ({ t, b: true });
const bu = (t: string): Tramo => ({ t, b: true, u: true });

/** La tabla de cuotas de la ficha, como en los contratos (Año / Cuotas N° / Monto). */
export function tablaCuotasBloque(d: DatosPromesa): Bloque {
  return {
    tipo: "tabla",
    anchos: [1, 2, 3],
    filas: [
      ["Año", "Cuotas N°", "Monto de cada cuota"],
      ...d.tablaCuotas.map((f) => [
        String(f.anio),
        f.esUltima ? `${f.desde} (última)` : f.desde === f.hasta ? String(f.desde) : `${f.desde} a ${f.hasta}`,
        f.esUltima ? `${pesos(f.monto)} (última cuota, cierra el saldo)` : pesos(f.monto),
      ]),
    ],
  };
}

// ------------------------------------------------------------ Arena y Sol

const VENDEDORA_ARENA_Y_SOL: Vendedora = {
  sociedad: "Alimin Arena y Sol SpA",
  sociedadRutEnPalabras: "setenta y ocho millones siete mil ciento cincuenta y nueve",
  domicilioSociedad: "Camino Antiguo Algarrobo Hijuela 3, comuna El Tabo, Región de Valparaíso",
  // Prueba: la plantilla del equipo trae a Cindy Gutiérrez. En las
  // definitivas firma Marcela Escobar por todos los proyectos.
  representante: {
    nombre: "CINDY VALERIA GUTIERREZ GUTIERREZ",
    rut: "26.727.267-0",
    nacionalidad: "chilena",
    estadoCivil: "soltera",
    profesion: "arquitecto",
    domicilio: "calle Moneda 1137 oficina 56, Santiago, Región Metropolitana",
    fechaMandato: "veintiocho de abril del año dos mil veintiséis",
    email: "inmobiliaria@aliminspa.cl",
  },
};

function armarArenaYSol(d: DatosPromesa, ven: Vendedora): Bloque[] {
  const rep = ven.representante;
  const compradores = d.compradores;
  const plural = compradores.length > 1;
  const sitio = d.lote;
  const superficie = d.superficieM2 ? `${d.superficieM2.toLocaleString("es-CL")}` : SIN_DATO;
  const hayCuotas = d.cuotas > 0;

  const cuentaPago =
    `la cuenta ${v(d.banco.tipo).toLowerCase()} N° ${v(d.banco.cuenta)} del Banco ${v(d.banco.nombre)}, ` +
    `a nombre de ${v(d.banco.titular)}, RUT N° ${v(d.banco.rut)}`;

  const cuotasTexto = !hayCuotas
    ? null
    : d.hayTramos
      ? `en ${d.cuotas} cuotas mensuales y sucesivas, cuyos montos se indican en la tabla siguiente`
    : d.cuotas === 1
      ? `en una cuota de ${pesos(d.ultimaCuota)}`
      : d.ultimaCuota === d.valorCuota
        ? `en ${d.cuotas} cuotas mensuales, iguales y sucesivas, de ${pesos(d.valorCuota)} cada una`
        : `en ${d.cuotas} cuotas mensuales y sucesivas, las primeras ${d.cuotas - 1} de ${pesos(d.valorCuota)} cada una ` +
          `y la última de ${pesos(d.ultimaCuota)}`;

  const bloques: Bloque[] = [
    { tipo: "titulo", texto: "PROMESA DE COMPRAVENTA" },
    { tipo: "titulo", texto: ven.sociedad.toUpperCase() + "." },
    { tipo: "titulo", texto: "Y" },
    { tipo: "titulo", texto: listaNombres(compradores) },
    { tipo: "titulo", texto: `CONDOMINIO ARENA Y SOL - SITIO ${sitio}` },

    p(
      `En Santiago, Región Metropolitana, ${fechaLarga(d.fecha)}, comparecen: Por una parte doña ${rep.nombre}, ` +
        `${rep.nacionalidad}, ${rep.estadoCivil}, ${rep.profesion}, cédula nacional de identidad número ${rep.rut}, ` +
        `domiciliada en ${rep.domicilio}, con mandato especial con fecha ${rep.fechaMandato} en representación de ` +
        `${ven.sociedad}, del giro de su denominación, Rut número ${ven.sociedadRutEnPalabras}, todos domiciliados ` +
        `para estos efectos en ${ven.domicilioSociedad}, cuya personería se acreditará más adelante, en adelante ` +
        `también indistintamente denominada como la "Promitente Vendedora", y por la parte compradora ` +
        compradores.map(comparecenciaComprador).join("; y ") +
        `, en adelante también indistintamente denominado${plural ? "s" : ""} como ${plural ? "los" : "el"} ` +
        `"Promitente${plural ? "s" : ""} Comprador${plural ? "es" : ""}", y todos conjuntamente denominados ` +
        `indistintamente como "Las Partes", todos mayores de edad, y libres disponedores de sus bienes, quienes ` +
        `acreditan sus identidades con las cédulas antes mencionadas y exponen que han convenido en la siguiente ` +
        `promesa de compraventa:`,
    ),

    p(
      bu("PRIMERO"),
      b(": 1. "),
      "Antecedentes. El Inmueble: Alimin Arena y Sol, es dueña del siguiente inmueble, El Membrillo, Hijuela N° 3, " +
        "Comuna de El Tabo, Provincia de San Antonio, Quinta Región, individualizado en el plano catastral N° " +
        "V-7-2651 S.R. y tiene una superficie aproximada de 4,04 Hectáreas y deslinda: NORESTE: Parte de la Hijuela " +
        "N° 1 de Horacio García Barra y otros, separado por cerco; SURESTE: Camino de Acceso que lo separa de la " +
        "propiedad de Rene Catalán Álvarez; SUROESTE: Antiguo Camino Público de Cartagena a Algarrobo que lo separa " +
        "de parte de propiedad de Sucesión Aguilera Cerda; NOROESTE: Lote 2 a. de Juan Catalán Álvarez, separado " +
        "por cerco. Inscrito a fojas 4641 número 5426 correspondiente al registro de propiedades año 2024. Rol de " +
        "avalúo ochocientos treinta, guion cero treinta y uno, Comuna de El Tabo.",
    ),
    p(
      b("2. Proyecto de condominio.- "),
      "Sobre el inmueble individualizado en el número anterior, la parte promitente vendedora se encuentra " +
        'desarrollando el proyecto denominado "CONDOMINIO ARENA Y SOL", que se encuentra acogido al régimen de ' +
        "Copropiedad Inmobiliaria de la Ley N° 21.442, en su modalidad de Sitios Urbanizados, conforme al cual " +
        "existirán, dentro de sus deslindes generales, sitios de dominio exclusivo de cada copropietario y bienes de " +
        "dominio común —tales como calles interiores, áreas verdes y arranques de servicios.",
    ),

    p(
      bu("SEGUNDO:"),
      " Por el presente instrumento, la promitente vendedora debidamente representada promete vender, ceder y " +
        "transferir a ",
      b(listaNombres(compradores)),
      `, quien${plural ? "es" : ""} promete${plural ? "n" : ""} comprar, aceptar y adquirir para sí, el inmueble ` +
        "correspondiente al sitio referencial número ",
      b(sitio),
      ", de una superficie aproximada de ",
      b(superficie),
      " metros cuadrados, sobre la parcela Hijuela 3, individualizada en la cláusula primera precedente. El bien " +
        "objeto del presente contrato se vende en verde y se hará entrega del sitio una vez que se encuentre el " +
        "cincuenta por ciento cancelado.",
    ),

    p(
      bu("TERCERO:"),
      " a) ",
      b("1. Precio.- "),
      "El precio de la compraventa prometida será la suma total de ",
      b(pesos(d.precioTotal)),
      ".- El precio referido se declarará pagado al suscribirse la escritura pública de compraventa, ocasión en la " +
        "que las partes renunciarán a las acciones resolutorias que de tal contrato pudieren emanar.",
    ),
    p(
      b("2. Forma de pago"),
      ".- La parte promitente compradora ha pagado, paga y se obliga a pagar el precio de la compraventa prometida " +
        "de la siguiente forma:",
    ),
    p(
      b("a) "),
      "Con ",
      b(pesos(d.reserva)),
      ', que la parte promitente compradora pagó con anterioridad por concepto de "reserva", que forma parte ' +
        "íntegra del pie, y que la parte promitente vendedora declara haber recibido a su entera conformidad;",
    ),
    p(
      b("b) "),
      "Con ",
      b(pesos(Math.max(0, d.pieNeto))),
      ', que la parte promitente compradora paga en este acto, o pagó con anterioridad, por concepto de "pie", ' +
        "suma que la parte promitente vendedora declara recibir a su entera conformidad" +
        (hayCuotas ? ";" : "."),
    ),
  ];

  if (hayCuotas) {
    bloques.push(
      p(
        b("c) "),
        "Con ",
        b(pesos(d.saldoEnCuotas)),
        ", que la parte promitente compradora pagará ",
        b(cuotasTexto || ""),
        ", con vencimiento el día ",
        b(String(d.diaVencimiento)),
        " de cada mes, comenzando a pagarse la primera de ellas el día ",
        b(d.primeraCuota ? fechaLarga(d.primeraCuota) : SIN_DATO),
        ", todas con anterioridad a la firma del contrato de compraventa.",
      ),
      ...(d.hayTramos ? [tablaCuotasBloque(d)] : []),
      p(
        b("3. Anticipo de pagos"),
        ".- La parte promitente compradora podrá anticipar pagos, en cualquier tiempo, a cuenta del saldo de precio " +
          "del literal c) anterior, imputándose dicho anticipo a la o las últimas cuotas pendientes de pago, en orden " +
          "inverso a sus vencimientos, sin alterar el monto ni la fecha de vencimiento de las cuotas siguientes más " +
          "próximas a vencer.-",
      ),
    );
  }

  bloques.push(
    p(
      b("4. Mora"),
      ". En caso de simple retardo o mora en el pago de una o más de las cuotas pactadas en la letra c) del numeral " +
        "2 anterior, en todo o en parte, se devengará, por todo el tiempo que dure el simple retardo o la mora, un " +
        "interés penal o moratorio equivalente al máximo que la ley permita estipular para operaciones de crédito de " +
        "dinero no reajustables en moneda nacional, según el plazo y monto que corresponda, vigente al momento del " +
        "incumplimiento, salvo que el interés máximo convencional vigente a la fecha del presente instrumento fuere " +
        "superior, caso en el cual se aplicará este último. Asimismo, la parte promitente vendedora estará facultada " +
        "para hacer exigible de inmediato el pago total del saldo de precio pactado en la letra c) del número 2 " +
        "precedente, incluyendo las cuotas no vencidas, intereses moratorios y costas, como si el plazo estuviere " +
        "vencido, en caso de no pago de tres cuotas consecutivas de dicho saldo, en todo o en parte. -",
    ),
    p(
      "El retardo en el cumplimiento de la obligación por no pago de una o más cuotas por parte Compradora facultará " +
        `a ${ven.sociedad} para ejercer conjuntamente los siguientes derechos: a) Dar por terminado ipso- facto el ` +
        "contrato, sin necesidad de trámite ni declaración judicial alguna y, por lo tanto, a exigir la inmediata " +
        "devolución del bien sin derecho alguno de restitución o devolución de lo pagado y construido, renunciando " +
        "desde ya el promitente comprador a oponerse a ello de cualquier forma, quedando el bien disponible para la " +
        "venta en el acto de cumplirse una o más cuotas vencidas. b) Dará derecho a que el promitente vendedor, en " +
        "caso de que no se pague el saldo de precio por parte del promitente comprador, de dejar para su propiedad " +
        "lo edificado o construido en la propiedad.-",
    ),
    p(
      b("5. Cuenta de pago e imputación.- "),
      "Los pagos que deba efectuar la parte promitente compradora en virtud de la presente promesa se realizarán " +
        `mediante depósito o transferencia electrónica a ${cuentaPago}, correo electrónico `,
      b(d.banco.email || "inmobiliaria@aliminspa.cl"),
      ", con indicación en el asunto o glosa del número de lote o sitio y del nombre del proyecto, sirviendo el " +
        "respectivo comprobante de suficiente recibo de pago.- Todo pago que se efectúe se imputará, en primer " +
        "lugar, a los intereses moratorios que se hubieren devengado y el saldo, si lo hubiere, se imputará a la " +
        "cuota o cuotas correspondientes.-",
    ),
    p(
      b("6. Impuestos.- "),
      "Las partes declaran entender y aceptar que el precio pactado es único, total y definitivo, por lo que " +
        "comprende el impuesto al valor agregado que actualmente o en el futuro pueda gravar el contrato prometido. " +
        "En consecuencia, ni la parte promitente vendedora podrá exigir un aumento de precio por estar gravado el " +
        "contrato prometido con impuesto al valor agregado, ni la parte promitente compradora una rebaja del mismo " +
        "por haber quedado exento del mismo tributo.-",
    ),

    p(
      bu("CUARTO:"),
      b(" Desistimiento voluntario y restitución"),
      ". El Promitente Comprador declara conocer y aceptar expresamente que este contrato no contempla el " +
        "desistimiento unilateral como causal de restitución de las sumas pagadas. Si el Promitente Comprador " +
        "manifestare por cualquier medio su intención de no continuar con el contrato, se producirán los siguientes " +
        "efectos de pleno derecho: a) El desistimiento no tendrá efecto jurídico alguno sobre la vigencia del " +
        `contrato, el que continuará plenamente obligatorio para ambas partes. b) ${ven.sociedad} restituirá al ` +
        "Promitente Comprador el diez por ciento (10%) de las sumas efectivamente pagadas a la fecha del " +
        "desistimiento, incluyendo reserva, pie y cuotas, reteniendo el noventa por ciento (90%) restante a título " +
        "de indemnización de perjuicios, sin necesidad de declaración judicial. c) El Promitente Comprador renuncia " +
        "expresamente desde ya a invocar cualquier acción o fundamento jurídico tendiente a obtener la restitución " +
        "de las sumas pagadas en virtud del presente contrato. El Promitente Comprador declara haber leído y " +
        "aceptado libremente la presente cláusula con pleno conocimiento de sus efectos legales y económicos.",
    ),

    p(
      bu("QUINTO:"),
      b(" 1. Condiciones. "),
      "Las partes acuerdan que la escritura de compraventa definitiva deberá celebrarse una vez el terreno esté " +
        "completamente cancelado y al cumplimiento copulativo de las siguientes condiciones:",
    ),
    p(
      b("a) "),
      "Que el plano de copropiedad del CONDOMINIO ARENA Y SOL y el certificado que lo acoge al régimen de " +
        "Copropiedad Inmobiliaria de la Ley N° 21.442, individualizados en la cláusula Octava, sean archivados en el " +
        "Conservador de Bienes Raíces de San Antonio; y",
    ),
    p(b("b) "), "Que los títulos del lote o sitio prometido vender se encuentren ajustados a Derecho."),
    p(
      b("2. Plazo.- "),
      "La compraventa se celebrará dentro de ",
      b("30 días hábiles"),
      ", contados desde el cumplimiento de la condición señalada en la letra a) del número 1 precedente. Para " +
        "efectos del presente instrumento, se entenderá por días hábiles todos los días, excepto los sábados, " +
        "domingos y festivos legales.",
    ),
    p(
      "La parte promitente vendedora informará por escrito, al correo electrónico de la parte promitente " +
        "compradora, cualquier hecho no imputable o ajeno a su voluntad —caso fortuito, fuerza mayor o acto de " +
        "autoridad administrativa— que pudiere retrasar, dentro del plazo máximo señalado en el párrafo anterior, el " +
        "cumplimiento de la condición pactada en letra a) del numeral 1 precedente. Transcurrido dicho plazo máximo " +
        "sin que la condición se hubiere cumplido, la parte promitente compradora podrá desistirse de la celebración " +
        "del contrato prometido, quedando ambas partes liberadas del cumplimiento de sus obligaciones, sin " +
        "responsabilidad alguna. En tal evento, la parte promitente vendedora restituirá a la parte promitente " +
        "compradora todos los dineros que ésta hubiere anticipado a título de precio, dentro de treinta (30) días " +
        "hábiles contados desde el vencimiento del plazo.",
    ),
    p(
      "Si transcurridos diez (10) días hábiles contados desde la recepción del correo electrónico referido, la " +
        "parte promitente compradora no expresare por escrito su deseo de poner término al contrato, se entenderá " +
        "que consiente en prorrogar el plazo para celebrar la compraventa prometida, por noventa (90) días hábiles " +
        "adicionales.",
    ),
    p(
      b("3. Obligación de comparecencia.- "),
      "Cada parte se obliga a hacer comparecer a los terceros que, conforme a la ley, deban consentir en la " +
        "transferencia del inmueble para que ésta sea válida, eficaz y/o libre de cualquier limitación al dominio o " +
        "derecho preferente de terceros.",
    ),

    p(
      bu("SEXTA:"),
      b(" Entrega material"),
      ". La entrega material se realizará una vez obtenido el permiso de edificación por parte de la Ilustre " +
        "Municipalidad de El Tabo. La parte promitente compradora extenderá acta de recepción del lote o sitio, en " +
        "documento privado, sin que sea necesario requerir la intervención de Notario.",
    ),
    p(
      "Una vez realizada la entrega material se deja constancia que cualquier siniestro ya sea incendios, " +
        "terremoto, tsunami, erupción volcánica, etc, la inmobiliaria no se hace responsable de daños posterior a la " +
        "entrega está será exclusiva responsabilidad del cliente, de acuerdo con lo dispuesto por el Reglamento de " +
        "copropiedad que se describe más adelante.",
    ),

    p(
      bu("SÉPTIMA"),
      `: ${ven.sociedad} garantiza que el inmueble permanecerá libre de ocupaciones y usurpaciones, hasta su ` +
        "entrega, asumiendo hasta esa condición, su resguardo y recuperación frente a terceros.",
    ),

    p(
      bu("OCTAVA"),
      ": ",
      b("Penalidad: "),
      "a) ",
      b("Resolución por incumplimiento imputable a la parte promitente vendedora.- "),
      "En caso de incumplimiento imputable a la parte promitente vendedora, que no sea consecuencia de caso fortuito " +
        "o fuerza mayor, la parte promitente compradora podrá ejercer la resolución de la presente promesa, en cuyo " +
        "caso la parte promitente vendedora deberá restituir a la parte promitente compradora toda suma recibida a " +
        "cuenta del precio en un plazo máximo de 360 días corridos.",
    ),
    p(
      b("b) Resolución por incumplimiento imputable a la parte promitente compradora.- "),
      "En caso de incumplimiento imputable a la parte promitente compradora, la parte promitente vendedora podrá " +
        "ejercer la resolución de la presente promesa, quedando desde luego autorizada para retener toda suma que " +
        "hubiere percibido a cualquier título de la parte promitente compradora, incluida la reserva, pie y cuotas " +
        "canceladas quedando el sitio disponible de manera inmediata para la venta.",
    ),

    p(
      bu("OCTAVO"),
      b(": Declaraciones.- 1. "),
      "La parte promitente compradora declara conocer y aceptar los planos, especificaciones, tablas de superficies " +
        "y prorrateo, minutas de deslindes y demás antecedentes constitutivos del proyecto de condominio " +
        "individualizado en la cláusula Primera, todos los que se consideran formar parte integrante e indisoluble " +
        "de la presente promesa de compraventa para todo efecto legal. No obstante lo anterior, la parte promitente " +
        "vendedora queda facultada desde ya para efectuar cambios en dichos planos, especificaciones, tablas y " +
        "minutas, así como para constituir los gravámenes necesarios para el proyecto de condominio, tales como el " +
        "Reglamento de Copropiedad y las servidumbres que correspondan, y para efectuar modificaciones menores al " +
        "proyecto, todo ello durante su tramitación y hasta antes del archivo del plano de copropiedad en el " +
        "Conservador de Bienes Raíces, siempre que dichos cambios, gravámenes o modificaciones no alteren la " +
        "ubicación general, la superficie aproximada ni los deslindes especiales del sitio individualizado en la " +
        "cláusula Segunda de este instrumento, ni afecten su valor. De la misma forma, la parte promitente vendedora " +
        "queda facultada para que, sin alterar dichas condiciones, solicite y obtenga de la Dirección de Obras " +
        "Municipales de El Tabo las modificaciones al proyecto y a la tramitación de la copropiedad que estime " +
        "pertinentes. Los cambios, gravámenes o modificaciones referidos serán informados a través de correo " +
        "electrónico o carta certificada. Asimismo, la parte promitente vendedora queda facultada para modificar el " +
        "Reglamento de Copropiedad referido en el número 2 siguiente, hasta la total enajenación de los sitios del " +
        "condominio.",
    ),

    p(
      bu("NOVENA"),
      ": FORMA DE VENTA. El inmueble singularizado en la cláusula primera de este instrumento se promete vender y " +
        "comprar como especie o cuerpo cierto, en el estado material y jurídico en que actualmente se encuentra. La " +
        "propiedad es conocida y aceptada por el promitente comprador, con todos sus usos, deslindes actuales, " +
        "derechos, costumbres y servidumbres activas y pasivas, libre de prohibiciones, embargos, medidas " +
        "precautorias, litigios y deudas; con sus títulos y autorizaciones municipales ajustados a derecho, " +
        "obligándose el promitente vendedor al saneamiento en conformidad a la ley. La parte promitente vendedora a " +
        "través de sus representantes, ",
      bu("CONSTITUYEN PROHIBICIÓN"),
      `, de celebrar actos y contratos sobre el inmueble denominado sitio ${sitio}, materia de la presente ` +
        "convención, singularizado en la cláusula segunda, que no sea el contrato prometido durante la vigencia " +
        "de éste.",
    ),

    p(
      bu("DÉCIMA:"),
      b(" GASTOS OPERACIONALES. "),
      "Los gastos que se deriven directamente del otorgamiento del presente contrato de promesa de compraventa y de " +
        "la escritura de compraventa definitiva, el impuesto de timbre y estampillas y los gastos de inscripción en " +
        "el Conservador de Bienes Raíces respectivo serán pagados por la parte compradora.",
    ),

    p(
      bu("DUÓDECIMO:"),
      ` El Lote ${sitio} forma parte del condominio "Arena y Sol" que incluye: empalme eléctrico; arranque de agua, ` +
        "agua de pozo certificada por la SEREMI de salud de la región de Valparaíso, la cual no tiene costo mensual. " +
        "La inmobiliaria no cobra gastos comunes, por ende, el costo de mantención de sala de máquinas, ejecución de " +
        "nuevo pozo en caso que se requiriese y mantención de áreas comunes del condominio, corresponde a los " +
        "promitentes propietarios comunidad de Arena y Sol. Sin perjuicio de lo anterior, una vez que el condominio " +
        `sea entregado a la comunidad, esto es una vez que ${ven.sociedad} ejecute las obras de urbanización y ` +
        "entregue el sitio para su uso, ésta, será responsable del mantenimiento de la infraestructura y " +
        "equipamiento, para lo cual se deberá conformar un comité que deberá velar por el cumplimiento de la " +
        "mantención del condominio. El cierre del terreno es responsabilidad del cliente. Las partes declaran " +
        "conocer y aceptar que la parte promitente vendedora no tendrá obligación de ejecutar obras distintas ni " +
        "adicionales a aquellas que emanen de la urbanización ejecutada o garantizada conforme al número 10 " +
        "precedente, no siendo responsable de la ejecución de ninguna otra obra, mejora o instalación sobre el " +
        `condominio o sobre el sitio objeto de esta promesa. El terreno tiene una superficie aproximada de ${superficie} ` +
        "metros cuadrados" +
        (d.rolAvaluo ? `, con rol propio N° ${d.rolAvaluo}.` : "."),
    ),

    p(
      bu("DÉCIMO PRIMERO:"),
      b(" Protección de datos personales.- "),
      "Conforme al artículo 4° de la Ley N° 19.628, sobre Protección de la Vida Privada y, a contar de su entrada en " +
        "vigencia, a la Ley N° 21.719, que regula la protección y el tratamiento de los datos personales, la parte " +
        "promitente compradora faculta expresa e irrevocablemente a la parte promitente vendedora para tratar sus " +
        "datos personales para los fines estrictamente necesarios para el cumplimiento de las obligaciones " +
        "establecidas en este instrumento y, en especial, para comunicar a terceros dichos datos y la información " +
        "relativa al simple retardo o mora en el pago de cualquiera de las obligaciones dinerarias que de él emanen, " +
        "por intermedio del Boletín Comercial de la Cámara de Comercio, el Boletín Electrónico Dicom, Datarenta u " +
        "otros similares. Sin perjuicio de lo anterior, la parte promitente compradora dispondrá en todo momento de " +
        "los derechos que la normativa vigente le confiera respecto de sus datos personales.",
    ),

    p(
      bu("DÉCIMO:"),
      b(" Comunicaciones.- "),
      "Toda comunicación que, en virtud del presente instrumento, deba efectuar una parte a la otra, se practicará, " +
        "a elección de quien la efectúe:",
    ),
    p(
      b("a) "),
      "A través de atención postventas por los distintos canales o por correo electrónico dirigido a la dirección " +
        "señalada por la contraparte en la comparecencia de este instrumento, entendiéndose practicada de forma " +
        "inmediata, desde su envío; o",
    ),
    p(
      b("b) "),
      "por carta certificada dirigida al domicilio señalado por la contraparte en la comparecencia de este " +
        "instrumento, entendiéndose practicada al tercer día hábil contado desde su envío. Cualquier cambio de " +
        "domicilio o de correo electrónico deberá ser comunicado por escrito a la contraparte, no siendo oponible " +
        "mientras no se cumpla con dicha comunicación.",
    ),

    p(
      bu("DÉCIMO SEGUNDO"),
      b(": Arbitraje.- "),
      "Cualquier dificultad o controversia que se produzca entre las partes respecto de la aplicación, " +
        "interpretación, duración, validez o ejecución de este contrato o cualquier otro motivo será sometida a " +
        "arbitraje, conforme al Reglamento Procesal de Arbitraje del Centro de Arbitraje y Mediación de Santiago, " +
        "vigente al momento de solicitarlo.-",
    ),
    p(
      "Las partes confieren poder especial irrevocable a la Cámara de Comercio de Santiago A.G., para que, a " +
        "petición escrita de cualquiera de ellas, designe a un árbitro de Derecho de entre los integrantes del " +
        "cuerpo arbitral del Centro de Arbitraje y Mediación de Santiago.",
    ),
    p(
      "En contra de las resoluciones del árbitro no procederá recurso alguno. El árbitro queda especialmente " +
        "facultado para resolver todo asunto relacionado con su competencia y/o jurisdicción.",
    ),
    p(
      "En comprobante y previa lectura, los comparecientes ratifican y firman electrónicamente el presente " +
        "instrumento conforme a la Ley N° 19.799, recibiendo cada parte un ejemplar de idéntico tenor y fecha.",
    ),
    {
      tipo: "firmas",
      firmas: [
        { nombre: rep.nombre, rut: rep.rut, rol: `Promitente vendedor, p.p. ${ven.sociedad}` },
        ...compradores.map((c) => ({
          nombre: c.nombre.toUpperCase(),
          rut: c.rut ? rutConPuntos(c.rut) || c.rut : SIN_DATO,
          rol: "Promitente comprador",
        })),
      ],
    },
  );

  return bloques;
}

const PLANTILLA_ARENA_Y_SOL: Plantilla = {
  id: "arena-y-sol-v1-prueba",
  nombre: "Promesa Arena y Sol (versión de prueba)",
  vendedora: VENDEDORA_ARENA_Y_SOL,
  armar: armarArenaYSol,
};

/** Plantilla propia de cada proyecto. Lomas del Mar y Libertad y Alegría: pendientes. */
const POR_PROYECTO: Record<string, Plantilla> = {
  "arena-y-sol": PLANTILLA_ARENA_Y_SOL,
};

/**
 * Plantilla para el proyecto. En el ambiente de pruebas, los proyectos sin
 * plantilla propia usan la de Arena y Sol para poder probar el flujo entero
 * (el PDF dice "versión de prueba"); en produccion no hay respaldo.
 */
export function plantillaDelProyecto(
  projectSlug: string,
  enPruebas: boolean,
): { plantilla: Plantilla; esPrestada: boolean } | null {
  const propia = POR_PROYECTO[projectSlug];
  if (propia) return { plantilla: propia, esPrestada: false };
  if (enPruebas) return { plantilla: PLANTILLA_ARENA_Y_SOL, esPrestada: true };
  return null;
}
