-- =============================================
-- MIGRACIÓN 028 (FASE 1): Núcleo Restaurante/Bar — Multi-Negocio, Roles,
-- Matriz de Permisos Granulares, Zonas, Asignaciones y Pedidos Normalizados
-- Ejecutar este script en el SQL Editor de Supabase
-- =============================================

-- =============================================
-- 1. Ampliar `stores` con metadatos de plan, moneda y objetivos
-- =============================================
ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS country VARCHAR(60) NOT NULL DEFAULT 'Colombia',
  ADD COLUMN IF NOT EXISTS currency VARCHAR(10) NOT NULL DEFAULT 'COP',
  ADD COLUMN IF NOT EXISTS plan_code VARCHAR(50) NOT NULL DEFAULT 'PRO',
  ADD COLUMN IF NOT EXISTS max_stores INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS enabled_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS daily_sales_goal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS monthly_sales_goal NUMERIC(14, 2) NOT NULL DEFAULT 0;

-- =============================================
-- 2. Ampliar `roles` para soportar roles personalizados por negocio
-- =============================================
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS store_id TEXT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS code VARCHAR(60) NULL,
  ADD COLUMN IF NOT EXISTS description TEXT NULL,
  ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE;

-- Insertar roles predeterminados de Restaurante/Bar (si no existen)
INSERT INTO roles (id, name, code, description, is_system)
SELECT 'role-restaurant-admin', 'Administrador de Restaurante', 'RESTAURANT_ADMIN', 'Administrador general del restaurante/bar', TRUE
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Administrador de Restaurante');

INSERT INTO roles (id, name, code, description, is_system)
SELECT 'role-restaurant-cashier', 'Caja', 'RESTAURANT_CASHIER', 'Operación de caja, cobros, gastos y pedidos básicos', TRUE
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Caja');

INSERT INTO roles (id, name, code, description, is_system)
SELECT 'role-waiter', 'Mesero', 'RESTAURANT_WAITER', 'Toma de pedidos en mesas asignadas', TRUE
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Mesero');

UPDATE roles SET is_system = TRUE WHERE store_id IS NULL;

-- =============================================
-- 3. Matriz granular `role_permissions`
-- =============================================
CREATE TABLE IF NOT EXISTS role_permissions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  module VARCHAR(60) NOT NULL,
  action VARCHAR(80) NOT NULL,
  allowed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (role_id, module, action)
);

CREATE INDEX IF NOT EXISTS idx_role_permissions_role
  ON role_permissions (role_id);

-- =============================================
-- 4. Relación multi-negocio `user_stores`
-- =============================================
CREATE TABLE IF NOT EXISTS user_stores (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_user_stores_user ON user_stores (user_id);
CREATE INDEX IF NOT EXISTS idx_user_stores_store ON user_stores (store_id);

-- Backfill automático desde `users` existentes
INSERT INTO user_stores (user_id, store_id, role_id, is_default, is_active)
SELECT u.id, u.store_id, u.role_id, TRUE, (u.status = 'ACTIVE')
FROM users u
WHERE u.store_id IS NOT NULL
  AND u.role_id IS NOT NULL
ON CONFLICT (user_id, store_id) DO NOTHING;

-- =============================================
-- 5. Zonas de Salón, Mesas (con RESERVED y coordenadas) y Asignaciones
-- =============================================
CREATE TABLE IF NOT EXISTS restaurant_zones (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, name)
);

-- Ampliar constraint de status en restaurant_tables para incluir 'RESERVED'
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'restaurant_tables'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%OCCUPIED%';
  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE restaurant_tables DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE restaurant_tables
  ADD COLUMN IF NOT EXISTS zone_id TEXT NULL REFERENCES restaurant_zones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pos_x INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pos_y INT NOT NULL DEFAULT 0,
  ADD CONSTRAINT restaurant_tables_status_check
    CHECK (status IN ('AVAILABLE', 'OCCUPIED', 'RESERVED', 'BILL_REQUESTED'));

-- Acceso restringido de mesas a usuarios
CREATE TABLE IF NOT EXISTS table_user_assignments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, user_id, table_id)
);

-- Acceso restringido de productos a mesas
CREATE TABLE IF NOT EXISTS table_product_assignments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES restaurant_tables(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, product_id, table_id)
);

-- =============================================
-- 6. Zonas de Impresión de Comanda (Cocina / Barra / Parrilla)
-- =============================================
CREATE TABLE IF NOT EXISTS kitchen_zones (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  printer_type VARCHAR(30) NOT NULL DEFAULT 'BROWSER'
    CHECK (printer_type IN ('NETWORK_IP', 'APP_TOKEN', 'BROWSER')),
  printer_ip VARCHAR(64) NULL,
  printer_port INT NULL DEFAULT 9100,
  app_token TEXT NULL,
  auto_print BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================
-- 7. Ampliar `restaurant_orders` + tabla normalizada `restaurant_order_items`
-- =============================================
DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'restaurant_orders'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%BILL_REQUESTED%';
  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE restaurant_orders DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE restaurant_orders
  ADD COLUMN IF NOT EXISTS order_number INT NULL,
  ADD COLUMN IF NOT EXISTS guests_count INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS order_type VARCHAR(20) NOT NULL DEFAULT 'DINE_IN'
    CHECK (order_type IN ('DINE_IN', 'TAKEAWAY', 'DELIVERY')),
  ADD COLUMN IF NOT EXISTS discount_type VARCHAR(15) NOT NULL DEFAULT 'AMOUNT'
    CHECK (discount_type IN ('PERCENT', 'AMOUNT')),
  ADD COLUMN IF NOT EXISTS discount_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tip_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS client_uuid TEXT NULL,
  ADD CONSTRAINT restaurant_orders_status_check
    CHECK (status IN ('OPEN', 'IN_PROGRESS', 'BILL_REQUESTED', 'INVOICED', 'PAID', 'CANCELLED', 'COURTESY', 'INTERNAL'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_restaurant_orders_client_uuid
  ON restaurant_orders (store_id, client_uuid)
  WHERE client_uuid IS NOT NULL;

CREATE TABLE IF NOT EXISTS restaurant_order_items (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  order_id TEXT NOT NULL REFERENCES restaurant_orders(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_unit_id TEXT NULL,
  name VARCHAR(255) NOT NULL,
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1,
  unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
  line_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  note TEXT NULL,
  skip_kitchen_print BOOLEAN NOT NULL DEFAULT FALSE,
  kitchen_zone_id TEXT NULL REFERENCES kitchen_zones(id) ON DELETE SET NULL,
  kitchen_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (kitchen_status IN ('PENDING', 'SENT', 'PREPARING', 'READY', 'SERVED', 'CANCELLED')),
  sent_at TIMESTAMPTZ NULL,
  cancelled_by TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  cancel_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restaurant_order_items_order
  ON restaurant_order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_restaurant_order_items_rt
  ON restaurant_order_items (store_id, kitchen_zone_id, kitchen_status, sent_at);

-- =============================================
-- 8. Resoluciones DIAN, Pagos Mixtos y Movimientos de Caja
-- =============================================
CREATE TABLE IF NOT EXISTS dian_resolutions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  document_type VARCHAR(30) NOT NULL DEFAULT 'POS'
    CHECK (document_type IN ('POS', 'ELECTRONIC_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE')),
  prefix VARCHAR(15) NOT NULL DEFAULT 'POS',
  resolution_number VARCHAR(60) NULL,
  from_number BIGINT NOT NULL DEFAULT 1,
  to_number BIGINT NOT NULL DEFAULT 999999,
  current_number BIGINT NOT NULL DEFAULT 0,
  valid_from DATE NULL,
  valid_to DATE NULL,
  technical_key TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sale_payments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  payment_method VARCHAR(40) NOT NULL,
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  received_amount NUMERIC(14, 2) NULL,
  change_amount NUMERIC(14, 2) NULL DEFAULT 0,
  reference VARCHAR(120) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments (sale_id);

CREATE TABLE IF NOT EXISTS cash_register_movements (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  cash_register_id TEXT NOT NULL REFERENCES cash_registers(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  type VARCHAR(20) NOT NULL CHECK (type IN ('INCOME', 'EXPENSE', 'ARQUEO')),
  amount NUMERIC(14, 2) NOT NULL,
  concept TEXT NOT NULL,
  user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Motivo en auditoría para acciones sensibles
ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS reason TEXT NULL;
