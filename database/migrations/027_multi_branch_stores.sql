-- =============================================
-- MIGRACIÓN 027: Soporte Multi-Sede (Sucursales por Establecimiento)
-- Ejecutar este script en el SQL Editor de Supabase
-- =============================================

-- 1. Agregar columnas parent_store_id y branch_name a stores
ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS parent_store_id TEXT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS branch_name VARCHAR(150) NULL;

COMMENT ON COLUMN stores.parent_store_id IS
  'ID del establecimiento principal (marca/matriz). NULL si es el establecimiento principal.';
COMMENT ON COLUMN stores.branch_name IS
  'Nombre corto de la sede/sucursal (ej. Tamasagra, San Ignacio, Las Cuadras).';

-- 2. Índice para listar rápidamente las sedes de un establecimiento principal
CREATE INDEX IF NOT EXISTS idx_stores_parent_store_id
  ON stores (parent_store_id);
