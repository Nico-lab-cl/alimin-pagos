-- =====================================================================
-- MANUAL MIGRATION: 15_correo_respuestas.sql
-- =====================================================================
-- Respuestas de los clientes al correo masivo, vistas y contestadas desde el
-- portal (/admin/email, pestaña "Respuestas").
--
--  * email_gmail_refs: la referencia de Gmail (id del mensaje e id del hilo)
--    de cada correo que salio del portal. n8n la devuelve al enviar. Con eso
--    una respuesta del cliente se amarra a su envio exacto.
--  * email_replies: cada mensaje del hilo que no es el envio original:
--    lo que escribe el cliente (IN) y lo que postventa le contesta desde el
--    portal (OUT).
--
-- Migracion puramente aditiva: crea dos tablas nuevas y no toca
-- email_messages ni ninguna otra. El codigo tolera que las tablas todavia no
-- existan (el envio masivo sigue funcionando igual y la pestaña avisa que
-- falta esta migracion), asi que el orden con el Redeploy no rompe nada.
-- Idempotente: se puede correr dos veces.
-- =====================================================================

CREATE TABLE IF NOT EXISTS pagos.email_gmail_refs (
  email_message_id  UUID PRIMARY KEY REFERENCES pagos.email_messages(id) ON DELETE CASCADE,
  gmail_message_id  VARCHAR(100) NOT NULL,
  gmail_thread_id   VARCHAR(100) NOT NULL,
  created_at        TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_gmail_refs_thread ON pagos.email_gmail_refs (gmail_thread_id);

CREATE TABLE IF NOT EXISTS pagos.email_replies (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- IN = lo escribio el cliente; OUT = postventa le contesto desde el portal.
  direction         VARCHAR(3) NOT NULL,
  project_slug      VARCHAR(100) NOT NULL,
  buzon             VARCHAR(20) NOT NULL,
  reservation_id    UUID REFERENCES pagos.reservations(id) ON DELETE SET NULL,
  -- El envio del portal al que responde (si se pudo amarrar).
  email_message_id  UUID REFERENCES pagos.email_messages(id) ON DELETE SET NULL,
  -- THREAD = por el hilo de Gmail (exacto); EMAIL = por la direccion del cliente.
  match_method      VARCHAR(10),
  gmail_message_id  VARCHAR(100),
  gmail_thread_id   VARCHAR(100),
  client_name       VARCHAR(255),
  from_email        VARCHAR(255) NOT NULL,
  to_email          VARCHAR(500),
  subject           VARCHAR(500),
  body_text         TEXT,
  body_html         TEXT,
  has_attachments   BOOLEAN NOT NULL DEFAULT false,
  -- RECEIVED (IN) | SENT | FAILED (OUT)
  status            VARCHAR(20) NOT NULL,
  error             TEXT,
  sent_by           VARCHAR(255),
  read_at           TIMESTAMPTZ,
  read_by           VARCHAR(255),
  message_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT chk_email_replies_direction CHECK (direction IN ('IN', 'OUT'))
);

-- Una misma respuesta de Gmail no se guarda dos veces (n8n puede reintentar).
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_replies_gmail_message ON pagos.email_replies (gmail_message_id);
CREATE INDEX IF NOT EXISTS idx_email_replies_thread ON pagos.email_replies (gmail_thread_id);
CREATE INDEX IF NOT EXISTS idx_email_replies_project_at ON pagos.email_replies (project_slug, message_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_replies_unread ON pagos.email_replies (direction, read_at);
CREATE INDEX IF NOT EXISTS idx_email_replies_reservation ON pagos.email_replies (reservation_id);
