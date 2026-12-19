-- =====================================================================
-- MANUAL MIGRATION: 20_pagos_pasarela.sql
-- =====================================================================
-- Pago con tarjeta (credito o debito) por la pasarela de Banchile Pagos
-- (Web Checkout). Cada fila es un intento de pago: se crea cuando el
-- cliente aprieta "Pagar con tarjeta" y se cierra cuando el banco dice
-- APPROVED o REJECTED.
--
-- Por que tabla propia y no columnas en payment_receipts:
--  - Un intento rechazado o abandonado no es un comprobante: no debe
--    aparecer en la bandeja ni en los documentos del cliente.
--  - Si esta tabla no existe todavia, el resto del portal sigue igual:
--    Prisma solo la toca en el flujo de tarjeta.
--
-- Cuando el pago se aprueba se crea el comprobante (receipt_id) y se
-- aplica con la misma logica de la bandeja (cuota primero, despues mora).
--
-- El monto lo calcula el SERVIDOR con las mismas reglas que la pantalla
-- de pago; el navegador solo elige cuantas cuotas.
--
-- Va ANTES del Redeploy. Idempotente: se puede correr dos veces.
-- =====================================================================

CREATE TABLE IF NOT EXISTS pagos.pagos_pasarela (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proveedor          VARCHAR(20)  NOT NULL DEFAULT 'BANCHILE',
  -- "pruebas" o "produccion": sale de las credenciales con que se creo.
  ambiente           VARCHAR(20)  NOT NULL,
  reservation_id     UUID         NOT NULL,
  user_id            UUID,
  -- Lo que viaja a Banchile como payment.reference (maximo 32 caracteres).
  referencia         VARCHAR(32)  NOT NULL UNIQUE,
  request_id         INTEGER,
  process_url        TEXT,
  monto_clp          INTEGER      NOT NULL,
  -- Cuotas reales que cubre (sin contar la fila de mora historica).
  cuotas             INTEGER      NOT NULL,
  -- Primera cuota que cubre, para el texto del pago y para detectar que
  -- el cliente ya pago esa cuota por otro lado antes de volver.
  primera_cuota      INTEGER,
  -- CREADA -> PENDIENTE -> APLICANDO -> APROBADO
  --                     -> RECHAZADO
  -- APLICANDO -> ERROR_APLICANDO si el banco aprobo pero el portal no
  -- pudo aplicarlo: el comprobante queda PENDIENTE en la bandeja.
  estado             VARCHAR(20)  NOT NULL,
  estado_banco       VARCHAR(30),
  motivo             TEXT,
  internal_reference BIGINT,
  autorizacion       VARCHAR(30),
  medio_pago         VARCHAR(60),
  ultimos_digitos    VARCHAR(4),
  pagado_en          TIMESTAMPTZ,
  receipt_id         UUID UNIQUE,
  -- Ultima respuesta del banco (consulta de sesion o aviso), tal cual.
  respuesta          JSONB,
  ultima_consulta_en TIMESTAMPTZ,
  expira_en          TIMESTAMPTZ,
  created_at         TIMESTAMPTZ  DEFAULT NOW(),
  updated_at         TIMESTAMPTZ  DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pagos_pasarela_request
  ON pagos.pagos_pasarela (ambiente, request_id);
CREATE INDEX IF NOT EXISTS idx_pagos_pasarela_reserva
  ON pagos.pagos_pasarela (reservation_id);
CREATE INDEX IF NOT EXISTS idx_pagos_pasarela_estado
  ON pagos.pagos_pasarela (estado);
