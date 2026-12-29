-- =============================================
-- MIGRACIÓN 029: Módulo de Contabilidad Completo
-- (Gastos, Tipos de Gasto, Impuestos, Clientes Extendidos, Créditos y Abonos)
-- Ejecutar este script en el SQL Editor de Supabase
-- =============================================

-- =============================================
-- 1. Tipos de Gasto
-- =============================================
CREATE TABLE IF NOT EXISTS expense_types (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, name)
);

CREATE INDEX IF NOT EXISTS idx_expense_types_store ON expense_types (store_id);

-- =============================================
-- 2. Gastos
-- =============================================
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  receipt_number VARCHAR(40) NOT NULL,
  expense_type_id TEXT NULL REFERENCES expense_types(id) ON DELETE SET NULL,
  supplier_id TEXT NULL REFERENCES suppliers(id) ON DELETE SET NULL,
  invoice_number VARCHAR(80) NULL,
  payment_method VARCHAR(40) NOT NULL DEFAULT 'CASH',
  concept TEXT NOT NULL,
  subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  responsible_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  deduct_from_cash_register BOOLEAN NOT NULL DEFAULT FALSE,
  cash_register_id TEXT NULL REFERENCES cash_registers(id) ON DELETE SET NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_store_date ON expenses (store_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_type ON expenses (expense_type_id);
CREATE INDEX IF NOT EXISTS idx_expenses_cash_register ON expenses (cash_register_id);

-- =============================================
-- 3. Impuestos
-- =============================================
CREATE TABLE IF NOT EXISTS taxes (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  tax_type VARCHAR(30) NOT NULL DEFAULT 'PERCENTAGE',
  name VARCHAR(100) NOT NULL,
  rate NUMERIC(6, 2) NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, name)
);

CREATE INDEX IF NOT EXISTS idx_taxes_store ON taxes (store_id);

-- =============================================
-- 4. Ampliar `customers` con campos fiscales, ciudad, puntos y cupo de crédito
-- =============================================
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS fiscal_responsibility VARCHAR(120) NULL DEFAULT 'No responsable de IVA',
  ADD COLUMN IF NOT EXISTS document_type VARCHAR(20) NULL DEFAULT 'CC',
  ADD COLUMN IF NOT EXISTS city VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS loyalty_points INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(14, 2) NOT NULL DEFAULT 0;

-- =============================================
-- 5. Créditos a Clientes y Abonos
-- =============================================
CREATE TABLE IF NOT EXISTS customer_credits (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  sale_id TEXT NULL REFERENCES sales(id) ON DELETE SET NULL,
  document_number VARCHAR(50) NOT NULL,
  customer_id TEXT NULL REFERENCES customers(id) ON DELETE SET NULL,
  customer_name VARCHAR(200) NOT NULL,
  customer_document VARCHAR(60) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'PARTIAL', 'PAID', 'OVERDUE')),
  due_date DATE NULL,
  installments INT NOT NULL DEFAULT 1,
  paid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_credits_store ON customer_credits (store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_credits_customer ON customer_credits (customer_id);

CREATE TABLE IF NOT EXISTS customer_credit_payments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  credit_id TEXT NOT NULL REFERENCES customer_credits(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  amount NUMERIC(14, 2) NOT NULL,
  payment_method VARCHAR(40) NOT NULL DEFAULT 'CASH',
  note TEXT NULL,
  user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_credit_payments_credit ON customer_credit_payments (credit_id);
