-- =====================================================================
-- MANUAL MIGRATION: 23_tramite_notarial.sql
-- =====================================================================
-- Cada envio a firma guarda su tramite notarial: AUTORIZACION_FIRMA o
-- COPIA_AUTORIZADA (se elige en el portal). Todo lo enviado o programado
-- hasta ahora era copia autorizada, asi que ese es el valor de las filas que
-- ya existen y de las que cree el codigo viejo mientras no se despliegue.
--
-- Va ANTES del Redeploy: el codigo nuevo lee la columna. Solo agrega;
-- idempotente: se puede correr dos veces.
-- =====================================================================

ALTER TABLE pagos.anexo_firmas
  ADD COLUMN IF NOT EXISTS tramite_notarial VARCHAR(30) NOT NULL DEFAULT 'COPIA_AUTORIZADA';

ALTER TABLE pagos.promesa_firmas
  ADD COLUMN IF NOT EXISTS tramite_notarial VARCHAR(30) NOT NULL DEFAULT 'COPIA_AUTORIZADA';
