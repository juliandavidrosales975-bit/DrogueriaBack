-- =============================================
-- MIGRACIÓN 026: Tipo de Establecimiento Restaurante, Roles y Mapa de Mesas/Pedidos
-- Ejecutar este script en el SQL Editor de Supabase
-- =============================================

-- =============================================
-- 1. Ampliar constraint de `stores.type` para incluir 'RESTAURANT'
-- =============================================
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  SELECT conname INTO v_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'stores'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%PHARMACY%';

  IF v_constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE stores DROP CONSTRAINT %I', v_constraint_name);
  END IF;
END $$;

ALTER TABLE stores
  ADD CONSTRAINT stores_type_check
  CHECK (type IN ('PHARMACY', 'STORE', 'RESTAURANT'));

COMMENT ON COLUMN stores.type IS
  'Tipo de establecimiento: PHARMACY = Droguería/Farmacia, STORE = Tienda General, RESTAURANT = Restaurante/Bar';

-- =============================================
-- 2. Insertar roles para Restaurantes (si no existen)
-- =============================================
INSERT INTO roles (id, name)
SELECT 'role-restaurant-admin', 'Administrador de Restaurante'
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Administrador de Restaurante');

INSERT INTO roles (id, name)
SELECT 'role-waiter', 'Mesero'
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Mesero');

-- =============================================
-- 3. Crear tabla `restaurant_tables` (Mesas, Barra, Domicilios y Canales)
-- =============================================
CREATE TABLE IF NOT EXISTS restaurant_tables (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  zone VARCHAR(100) NOT NULL DEFAULT 'Salón Principal',
  capacity INT NOT NULL DEFAULT 4,
  sort_order INT NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'AVAILABLE'
    CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'BILL_REQUESTED')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restaurant_tables_store_order
  ON restaurant_tables (store_id, sort_order, name);

-- =============================================
-- 4. Crear tabla `restaurant_orders` (Cuentas abiertas y comandas por mesa)
-- =============================================
CREATE TABLE IF NOT EXISTS restaurant_orders (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  waiter_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  waiter_name VARCHAR(255) NULL,
  customer_id TEXT NULL REFERENCES customers(id) ON DELETE SET NULL,
  customer_name VARCHAR(255) NULL,
  notes TEXT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'BILL_REQUESTED', 'PAID', 'CANCELLED')),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  sale_id TEXT NULL REFERENCES sales(id) ON DELETE SET NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restaurant_orders_store_status
  ON restaurant_orders (store_id, status, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_restaurant_orders_table_status
  ON restaurant_orders (table_id, status);
