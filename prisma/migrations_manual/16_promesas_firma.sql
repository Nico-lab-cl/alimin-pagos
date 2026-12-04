-- =====================================================================
-- MANUAL MIGRATION: 16_promesas_firma.sql
-- =====================================================================
-- Promesas de compraventa enviadas a firma electronica con FirmaTuDocu
-- (firma de las partes + certificacion notarial), desde la ficha del cliente.
--
--  * promesa_firmas: cada envio. Guarda el id del documento en FirmaTuDocu,
--    su estado (EN_FIRMA -> EN_NOTARIA -> COMPLETADO, o CANCELADO) y, cuando
--    vuelve del notario, el id del PDF guardado en reservation_documents.
--    idempotency_key es la llave que se manda a la API: si un envio se corta
--    a medio camino, el reintento usa la misma y FirmaTuDocu no crea (ni
--    cobra) un segundo documento.
--  * firmatudocu_eventos: ids de los avisos (webhooks) ya procesados.
--    FirmaTuDocu puede mandar el mismo aviso mas de una vez.
--
-- Migracion puramente aditiva: crea dos tablas nuevas y no toca ninguna
-- existente. Sin ella, la ficha muestra que falta esta migracion y nada mas
-- se rompe, asi que el orden con el Redeploy da igual.
-- Idempotente: se puede correr dos veces.
-- =====================================================================

CREATE TABLE IF NOT EXISTS pagos.promesa_firmas (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id    UUID NOT NULL REFERENCES pagos.reservations(id) ON DELETE CASCADE,
  project_slug      VARCHAR(100) NOT NULL,
  -- "pruebas" (sandbox) o "produccion": un documento de pruebas no vale nada.
  entorno           VARCHAR(20) NOT NULL,
  idempotency_key   VARCHAR(200) NOT NULL UNIQUE,
  ftd_document_id   VARCHAR(100) UNIQUE,
  ftd_codigo        VARCHAR(50),
  titulo            VARCHAR(200) NOT NULL,
  -- PREPARANDO (creado aca, aun sin respuesta de la API) | EN_FIRMA |
  -- EN_NOTARIA | COMPLETADO | CANCELADO
  estado            VARCHAR(20) NOT NULL,
  -- Ultima foto de los firmantes que devolvio FirmaTuDocu (sin urlFirma).
  firmantes         JSONB,
  url_verificacion  VARCHAR(500),
  -- PDF notariado guardado en la ficha (pagos.reservation_documents).
  documento_id      UUID,
  error             TEXT,
  enviado_por       VARCHAR(255),
  enviado_en        TIMESTAMPTZ,
  firmado_en        TIMESTAMPTZ,
  notariado_en      TIMESTAMPTZ,
  cancelado_en      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ DEFAULT now(),
  updated_at        TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_promesa_firmas_reservation ON pagos.promesa_firmas (reservation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_promesa_firmas_estado ON pagos.promesa_firmas (estado);

-- Una sola promesa viva o firmada por ficha y ambiente: aunque se aprete
-- "Enviar" dos veces a la vez (doble clic, dos pestañas, dos personas), la
-- base rechaza la segunda. Solo se puede volver a enviar si la anterior se
-- cancelo o fallo. Una prueba (entorno 'pruebas') no bloquea la real.
CREATE UNIQUE INDEX IF NOT EXISTS uq_promesa_firmas_una_por_ficha
  ON pagos.promesa_firmas (reservation_id, entorno)
  WHERE estado IN ('PREPARANDO', 'EN_FIRMA', 'EN_NOTARIA', 'COMPLETADO');

CREATE TABLE IF NOT EXISTS pagos.firmatudocu_eventos (
  id               VARCHAR(100) PRIMARY KEY,
  tipo             VARCHAR(50) NOT NULL,
  ftd_document_id  VARCHAR(100),
  recibido_en      TIMESTAMPTZ DEFAULT now()
);
