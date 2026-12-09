-- =====================================================================
-- MANUAL MIGRATION: 17_contrato_reserva_firma.sql
-- =====================================================================
-- El contrato de reserva tambien se firma con FirmaTuDocu, en la misma
-- tabla de envios que la promesa (pagos.promesa_firmas):
--
--  * tipo: 'reserva' o 'promesa'. Las filas que ya existen son promesas.
--  * El candado "un envio vivo o firmado por ficha y ambiente" pasa a ser
--    por tipo: la ficha puede tener su reserva firmada y su promesa en curso.
--
-- Va ANTES del Redeploy: el codigo nuevo lee la columna tipo. El codigo
-- viejo no la usa y sus inserciones toman el valor por defecto, asi que
-- correrla antes no rompe nada.
-- Idempotente: se puede correr dos veces.
-- =====================================================================

ALTER TABLE pagos.promesa_firmas
  ADD COLUMN IF NOT EXISTS tipo VARCHAR(20) NOT NULL DEFAULT 'promesa';

DROP INDEX IF EXISTS pagos.uq_promesa_firmas_una_por_ficha;

CREATE UNIQUE INDEX IF NOT EXISTS uq_firmas_una_por_ficha_y_tipo
  ON pagos.promesa_firmas (reservation_id, entorno, tipo)
  WHERE estado IN ('PREPARANDO', 'EN_FIRMA', 'EN_NOTARIA', 'COMPLETADO');
