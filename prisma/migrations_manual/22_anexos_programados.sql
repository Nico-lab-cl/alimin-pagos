-- =====================================================================
-- MANUAL MIGRATION: 22_anexos_programados.sql
-- =====================================================================
-- Envio programado en "Firma de anexos": la fila se guarda con estado
-- PROGRAMADO y su hora, y a esa hora la manda el propio servidor
-- (src/lib/programadorAnexos.ts).
--
-- El candado de "el mismo PDF no se manda dos veces" pasa a contar tambien
-- los programados. Es un indice nuevo; el de la migracion 18 queda igual.
--
-- Va ANTES del Redeploy. Solo agrega; idempotente: se puede correr dos veces.
-- =====================================================================

ALTER TABLE pagos.anexo_firmas
  ADD COLUMN IF NOT EXISTS programado_para TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_anexo_firmas_archivo_vivo_prog
  ON pagos.anexo_firmas (archivo_sha256, entorno)
  WHERE estado IN ('PROGRAMADO', 'PREPARANDO', 'EN_FIRMA', 'EN_NOTARIA', 'COMPLETADO');
