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

Cada documento cuesta **$26.990** (Alimin se lo cobra al comprador y le deposita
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

Todo lo que pasa por la API de FirmaTuDocu va al notario (`COPIA_AUTORIZADA`):
no hay firma sin notaría, tampoco para los anexos, aunque sean documentos
privados y no escritura pública. De ahí sale el costo.

## Migración

`prisma/migrations_manual/18_anexos_firma.sql`, **antes** del Redeploy. Es
puramente aditiva: crea `pagos.anexo_firmas` y sus índices, no toca ninguna
tabla existente.
