-- =====================================================================
-- MANUAL MIGRATION: 18_anexos_firma.sql
-- =====================================================================
-- Modulo "Firma de anexos" (/admin/anexos): anexos de contrato que llegan
-- ya redactados del abogado y se mandan a firmar por FirmaTuDocu, con la
-- cuenta de PRODUCCION (firma real, $26.990 por documento).
--
-- No cuelgan de ninguna ficha: el anexo trae sus propios datos y lo unico
-- que pone el portal son los firmantes (nombre, RUT, correo y celular).
-- Por eso tabla propia y no pagos.promesa_firmas, que exige reservation_id.
--
-- Guarda el PDF que se envio (original) y el que vuelve del notario
-- (notariado), para que el historial del modulo se baste solo.
--
-- Va ANTES del Redeploy. Idempotente: se puede correr dos veces.
-- =====================================================================

CREATE TABLE IF NOT EXISTS pagos.anexo_firmas (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo           VARCHAR(200) NOT NULL,
  -- "pruebas" o "produccion": sale de la clave con la que se envio.
  entorno          VARCHAR(20) NOT NULL,
  idempotency_key  VARCHAR(200) NOT NULL UNIQUE,
  ftd_document_id  VARCHAR(100) UNIQUE,
  ftd_codigo       VARCHAR(50),
  estado           VARCHAR(20) NOT NULL,
  firmantes        JSONB,
  url_verificacion VARCHAR(500),
  -- El PDF tal como se subio, con su huella, para poder comparar despues.
  archivo_nombre   VARCHAR(255) NOT NULL,
  archivo_bytes    INTEGER NOT NULL,
  archivo_sha256   VARCHAR(64) NOT NULL,
  original         BYTEA,
  notariado        BYTEA,
  nota             TEXT,
  error            TEXT,
  enviado_por      VARCHAR(255),
  enviado_en       TIMESTAMPTZ,
  firmado_en       TIMESTAMPTZ,
  notariado_en     TIMESTAMPTZ,
  cancelado_en     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  updated_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_anexo_firmas_created ON pagos.anexo_firmas (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_anexo_firmas_estado ON pagos.anexo_firmas (estado);

-- El mismo PDF no se manda dos veces mientras el envio siga vivo o ya este
-- firmado. Reenviarlo cuesta otros $26.990, asi que el candado lo pone la base.
CREATE UNIQUE INDEX IF NOT EXISTS uq_anexo_firmas_archivo_vivo
  ON pagos.anexo_firmas (archivo_sha256, entorno)
  WHERE estado IN ('PREPARANDO', 'EN_FIRMA', 'EN_NOTARIA', 'COMPLETADO');
