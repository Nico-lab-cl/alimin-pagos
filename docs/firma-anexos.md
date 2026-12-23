# Firma de anexos (FirmaTuDocu, ambiente de producción)

Módulo `/admin/anexos`: anexos de contrato que llegan **ya redactados del
abogado** y se mandan a firmar por FirmaTuDocu. El portal no los arma ni los
rellena; solo sube el PDF, le pone los firmantes y los manda.

No cuelgan de ninguna ficha: el anexo trae sus propios datos y el cliente puede
no existir en el portal. Por eso viven en su propia tabla, `pagos.anexo_firmas`.

## Los dos ambientes a la vez

FirmaTuDocu habilitó producción el 10-12-2026 y dejó usar los dos ambientes en
paralelo. El portal guarda **dos juegos de credenciales** y cada envío dice con
cuál salió:

| Juego | Variables | Lo usa |
|---|---|---|
| `principal` | `FTD_API_URL`, `FTD_API_KEY` | Contrato de reserva y promesa (hoy, sandbox) |
| `produccion` | `FTD_API_URL_PROD`, `FTD_API_KEY_PROD` | Firma de anexos (firma real) |

El ambiente (`pruebas` o `produccion`) **no se elige**: se deduce de la clave
(`ftd_test_…` o URL con `sandbox.`), así que no hay forma de guardar un envío
con el ambiente equivocado.

## Variables de entorno (EasyPanel, servicio del portal)

```
# Producción de FirmaTuDocu: solo para los anexos.
FTD_API_URL_PROD=https://firmatudocu.cl/api/v1
FTD_API_KEY_PROD=ftd_live_...            <- la crea el usuario en el portal
FTD_WEBHOOK_SECRET_PROD=whsec_...        <- lo entrega FirmaTuDocu al crear el webhook

# Clave del módulo /admin/anexos (aparte de la sesión de ADMIN).
FIRMA_ANEXOS_PASSWORD=...
```

Las de pruebas (`FTD_API_URL`, `FTD_API_KEY`, `FTD_WEBHOOK_SECRET`) quedan como
están: el contrato de reserva y la promesa siguen en sandbox hasta que llegue la
pasarela del Banco de Chile.

## Webhooks: uno por ambiente

Cada ambiente firma sus avisos con un secreto distinto, así que cada uno tiene
su propia dirección:

| Ambiente | Dirección | Secreto |
|---|---|---|
| Pruebas | `https://pagos.aliminspa.cl/api/webhooks/firmatudocu` | `FTD_WEBHOOK_SECRET` |
| Producción | `https://pagos.aliminspa.cl/api/webhooks/firmatudocu/produccion` | `FTD_WEBHOOK_SECRET_PROD` |

Los dos entran por `src/lib/webhookFirmas.ts`, que busca el documento tanto en
`pagos.promesa_firmas` como en `pagos.anexo_firmas`.

## Resguardos

Cada documento cuesta **$32.990 o $26.990**, según el trámite notarial (Alimin se lo cobra al comprador y le deposita
a FirmaTuDocu a fin de mes), así que:

- **Clave propia del módulo**, además de ser ADMIN. Dura 8 horas y es por
  correo: la galleta no sirve en otra sesión.
- **El mismo PDF no se manda dos veces** mientras el envío anterior siga vivo o
  ya esté firmado. El candado lo pone un índice único por huella `sha256` y
  ambiente, no el navegador.
- **Llave de idempotencia** por envío: un reintento retoma el mismo documento en
  vez de crear (y cobrar) otro.
- **Confirmación obligatoria** con el título, los firmantes y el costo a la
  vista antes de enviar.
- **RUT, correo y teléfono se revisan antes** de gastar el envío; un teléfono
  ambiguo se rechaza en vez de adivinarse.
- **Auditoría completa** en `/admin/audit`, grupo "Firma de anexos": quién entró
  al módulo (y quién falló la clave), quién envió qué archivo con qué huella,
  cada firma, la vuelta del notario, las descargas y las cancelaciones.

## Notaría

Todo lo que pasa por la API de FirmaTuDocu va al notario: no hay firma sin
notaría, tampoco para los anexos, aunque sean documentos privados y no escritura
pública. De ahí sale el costo.

Desde el 23-12-2026 se elige el trámite en cada envío: anexos (firma real,
ensayo y "Mandar a producción") y las tarjetas de reserva y promesa de la ficha.
Viene marcada la autorización de firma, y es la que usan los envíos que salen
solos (`TRAMITE_POR_DEFECTO` en `src/lib/tramiteNotarial.ts`). La API de
FirmaTuDocu acepta los mismos valores en pruebas y en producción. Precios
publicados en su sitio (cada uno reemplaza al otro, no se suman):

| `tramiteNotarial` | Trámite | Precio |
|---|---|---|
| `COPIA_AUTORIZADA` | Copia autorizada (lo que usan si no se manda nada) | $26.990 |
| `AUTORIZACION_FIRMA` | Autorización de firma (**marcada por defecto en el portal**) | $32.990 |
| `PROTOCOLIZACION` | Protocolización (no se ofrece en el portal) | $35.990 |

El trámite se fija al crear el documento y queda en la columna
`tramite_notarial` (migración 23, **antes** del Redeploy). Lo enviado o
programado antes de ese cambio va con copia autorizada.

## Migración

`prisma/migrations_manual/18_anexos_firma.sql`, **antes** del Redeploy. Es
puramente aditiva: crea `pagos.anexo_firmas` y sus índices, no toca ninguna
tabla existente.

## Modo de ensayo (10-12-2026)

La pantalla tiene un interruptor **Firma real / Ensayo**, y arranca siempre en
firma real.

**Ensayo** usa la cuenta sandbox (`FTD_API_URL` / `FTD_API_KEY`, la misma del
contrato de reserva y la promesa): no se firma nada de verdad, no pasa por
notario y no se cobra.

Lo que hay que saber:

- **Los correos salen igual.** El sandbox los manda de verdad, asi que no pueden
  ir a los clientes: el modulo los reemplaza por el de quien ensaya (por defecto
  el suyo, editable en la misma pantalla). Del segundo firmante en adelante usa
  el truco del `+` (`juan+anexo2@gmail.com`) para que FirmaTuDocu los acepte
  como distintos y todos lleguen a la misma bandeja.
- **Se puede avanzar a mano.** En el historial, un ensayo muestra "Simular
  firma" y "Simular notaria" para ver el flujo completo sin esperar a nadie.
- **"Mandar a produccion"** repite ese mismo ensayo de verdad: el mismo PDF
  guardado y los firmantes **tal como se escribieron**, con sus correos reales.
  Por eso existe la columna `firmantes_pedidos` (migracion 19): `firmantes`
  guarda lo que respondio FirmaTuDocu, con los correos ya cambiados.
- **El ambiente que pide la pantalla se verifica contra la clave cargada.** Si
  no calzan (una clave live donde iba la de pruebas, o al reves), el envio se
  corta antes de salir. Es la diferencia entre un ensayo y un documento cobrado.
- El candado de PDF repetido es por ambiente, asi que ensayar no bloquea el
  envio real del mismo documento.

## Envio programado (23-12-2026)

Un anexo, real o de ensayo, puede quedar programado para una fecha y hora de
Chile. La fila se guarda con estado `PROGRAMADO` y `programado_para` (migracion
22) y la manda el propio servidor (`src/lib/programadorAnexos.ts`), que revisa
cada 20 segundos. No hace falta tener el portal abierto.

- **"Programar produccion"**, en el historial, programa un ensayo ya hecho: mismo
  PDF y los correos reales.
- **Se puede cancelar** antes de que salga; no llega a FirmaTuDocu ni se cobra.
- **El mismo PDF no se programa dos veces**: el indice
  `uq_anexo_firmas_archivo_vivo_prog` cuenta tambien los programados.
- **Si la conexion se corta justo al enviar**, a los 5 minutos se pregunta a
  FirmaTuDocu si el documento existe; si no, se reintenta con la misma llave de
  idempotencia. No se cobra dos veces.
- **Si el servidor estuvo caido mas de 6 horas** despues de la hora, el envio
  queda con error y no sale a destiempo.
- Se apaga con `ANEXOS_PROGRAMADOS_AUTO=false`.
