-- =====================================================================
-- MANUAL MIGRATION: 21_cuotas_en_uf.sql
-- =====================================================================
-- Cuotas con una parte en UF (anexo de repactacion). Ver src/lib/cuotasUF.ts.
--
-- 1) Tabla pagos.valores_uf: el valor de la UF de cada dia que el portal usa
--    para pasar a pesos las cuotas en UF. Es el registro de que valor se uso.
--    Si la tabla no existe, el portal igual convierte (pide la UF a findic.cl
--    o mindicador.cl) pero no deja registro.
--
-- 2) Ficha de Paola Riquelme Marconi (Lomas del Mar, L-6): sus tramos pasan
--    de llevar la UF en pesos fijos ($500.000 = 400.000 + UF a $41.316) a
--    llevar la UF de verdad, y el Valor total del lote queda solo con la parte
--    en pesos (la parte en UF se suma aparte, con la UF del dia 5 de cada mes).
--
--      antes: 8-33 $500.000 | 34 $430.000 | 40 $300.000 | 48 $200.000
--      ahora: 8-33 $400.000 + 2,4204 UF | 34 $400.000 + 0,7252 UF
--             | 40 $300.000 | 48 $200.000
--      Valor total del lote: menos $2.630.000 (26 x 100.000 + 30.000),
--      que es justo lo que los tramos dejan de llevar en pesos.
--
--    Va DESPUES del Redeploy (con el codigo viejo, la ficha quedaria cobrando
--    $400.000 sin la UF). Solo toca la ficha si sus tramos son todavia los de
--    "antes": correrlo dos veces no hace nada la segunda.
--
-- Primero correr el SELECT de control y revisar que salga UNA sola fila.
-- =====================================================================

CREATE TABLE IF NOT EXISTS pagos.valores_uf (
  fecha      DATE           PRIMARY KEY,
  valor      NUMERIC(12, 2) NOT NULL,
  fuente     VARCHAR(30)    NOT NULL,
  created_at TIMESTAMPTZ    DEFAULT now()
);

-- UF del 5-12-2026 (findic.cl, consultada el 21-12-2026): la de la cuota 8.
INSERT INTO pagos.valores_uf (fecha, valor, fuente)
VALUES ('2026-12-05', 41474.35, 'findic.cl')
ON CONFLICT (fecha) DO NOTHING;

-- ---------------------------------------------------------------------
-- Control (solo lectura): la ficha que se va a tocar.
-- ---------------------------------------------------------------------
SELECT r.id, r.name, r.last_name, l.number AS lote, l.id AS lot_id,
       l.price_total_clp, r.installments_paid, r.installment_ranges
FROM pagos.reservations r
JOIN pagos.lots l ON l.id = r.lot_id
JOIN pagos.projects p ON p.id = r.project_id
WHERE p.slug = 'lomas-del-mar'
  AND r.status = 'active'
  AND r.name ILIKE '%paola%'
  AND (r.last_name ILIKE '%riquelme%' OR r.name ILIKE '%riquelme%');

-- ---------------------------------------------------------------------
-- Cambio (en una transaccion). Si la condicion de tramos no calza, 0 filas.
-- ---------------------------------------------------------------------
BEGIN;
SET LOCAL app.postventa_authorized = 'true';

WITH ficha AS (
  SELECT r.id, r.lot_id
  FROM pagos.reservations r
  JOIN pagos.projects p ON p.id = r.project_id
  WHERE p.slug = 'lomas-del-mar'
    AND r.status = 'active'
    AND r.name ILIKE '%paola%'
    AND (r.last_name ILIKE '%riquelme%' OR r.name ILIKE '%riquelme%')
    AND r.installment_ranges::jsonb @> '[{"from":8,"to":33,"amount":500000}]'::jsonb
    AND r.installment_ranges::jsonb @> '[{"from":34,"to":34,"amount":430000}]'::jsonb
    AND jsonb_array_length(r.installment_ranges::jsonb) = 4
), lote AS (
  UPDATE pagos.lots l
  SET price_total_clp = l.price_total_clp - 2630000
  FROM ficha
  WHERE l.id = ficha.lot_id
  RETURNING l.id, l.price_total_clp
)
UPDATE pagos.reservations r
SET installment_ranges = '[
  {"from":8,"to":33,"amount":400000,"uf":2.4204},
  {"from":34,"to":34,"amount":400000,"uf":0.7252},
  {"from":40,"to":40,"amount":300000},
  {"from":48,"to":48,"amount":200000}
]'::jsonb
FROM ficha
WHERE r.id = ficha.id
RETURNING r.id, r.installment_ranges, (SELECT price_total_clp FROM lote) AS nuevo_total;

-- Si devolvio 1 fila con el nuevo total: COMMIT. Si no: ROLLBACK.
COMMIT;
