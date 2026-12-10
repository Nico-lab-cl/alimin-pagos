-- =====================================================================
-- MANUAL MIGRATION: 19_anexos_ensayo.sql
-- =====================================================================
-- El modulo de anexos pasa a tener modo de ensayo: el mismo anexo se
-- manda primero por la cuenta de pruebas (no se firma ni se cobra) y
-- despues, con un boton, por la de produccion.
--
-- Para eso hay que guardar los firmantes TAL COMO los escribio la
-- persona, porque en el ensayo los correos se reemplazan por el de quien
-- envia: `firmantes` guarda lo que respondio FirmaTuDocu (con los correos
-- ya cambiados) y `firmantes_pedidos` lo que se pidio de verdad. Al
-- repetir en produccion se usa esta ultima, asi nadie retipea correos.
--
-- Tambien sirve de auditoria: queda a quien se quiso mandar, aunque el
-- envio no haya llegado a crearse.
--
-- Va ANTES del Redeploy. Idempotente: se puede correr dos veces.
-- =====================================================================

ALTER TABLE pagos.anexo_firmas
  ADD COLUMN IF NOT EXISTS firmantes_pedidos JSONB;
