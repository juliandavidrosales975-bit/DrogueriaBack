-- =============================================
-- MIGRACIÓN 030: Facturación Electrónica DIAN con Factus
-- Script idempotente para ejecutar en el SQL Editor de Supabase
-- =============================================

ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS numero_factura VARCHAR(60) NULL,
  ADD COLUMN IF NOT EXISTS cufe VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS estado_factura VARCHAR(20) NULL
    CHECK (estado_factura IS NULL OR estado_factura IN ('PENDIENTE', 'APROBADA', 'ERROR', 'ANULADA')),
  ADD COLUMN IF NOT EXISTS url_pdf TEXT NULL,
  ADD COLUMN IF NOT EXISTS url_qr TEXT NULL,
  ADD COLUMN IF NOT EXISTS fecha_factura TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS error_factura TEXT NULL,
  ADD COLUMN IF NOT EXISTS factus_reference_code VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS nota_credito_numero VARCHAR(60) NULL,
  ADD COLUMN IF NOT EXISTS nota_credito_cufe VARCHAR(255) NULL;

COMMENT ON COLUMN sales.numero_factura IS 'Número consecutivo asignado por Factus/DIAN (ej. SETP990000001)';
COMMENT ON COLUMN sales.cufe IS 'Código Único de Factura Electrónica real devuelto por Factus/DIAN';
COMMENT ON COLUMN sales.estado_factura IS 'Estado DIAN: PENDIENTE | APROBADA | ERROR | ANULADA';

CREATE INDEX IF NOT EXISTS idx_sales_store_estado_factura
  ON sales (store_id, estado_factura, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_numero_factura
  ON sales (numero_factura)
  WHERE numero_factura IS NOT NULL;
