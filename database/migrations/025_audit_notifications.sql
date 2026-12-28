-- =============================================
-- MIGRACIÓN 025: Módulo de Auditoría Multi-Tenant y Notificaciones en Tiempo Real
-- Ejecutar este script en el SQL Editor de Supabase
-- =============================================
--
-- Objetivo:
-- 1. Enriquecer `audit_logs` con `store_id`, `severity` y `actor_role` para
--    aislamiento multi-tenant y clasificación por nivel de prioridad.
-- 2. Backfill de `store_id` y `actor_role` en registros históricos existentes.
-- 3. Crear la tabla `audit_notifications` para notificar a los administradores
--    de cada droguería/tienda sobre las acciones de sus cajeros/vendedores.

-- =============================================
-- 1. Ampliar tabla `audit_logs`
-- =============================================
ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS store_id TEXT NULL REFERENCES stores(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS severity VARCHAR(20) NOT NULL DEFAULT 'info',
  ADD COLUMN IF NOT EXISTS actor_role VARCHAR(100) NULL;

-- Backfill de registros históricos usando la relación users -> roles
UPDATE audit_logs al
SET
  store_id = u.store_id,
  actor_role = r.name
FROM users u
LEFT JOIN roles r ON r.id = u.role_id
WHERE al.user_id = u.id
  AND (al.store_id IS NULL OR al.actor_role IS NULL);

-- Índices para consultas rápidas por establecimiento, severidad y fecha
CREATE INDEX IF NOT EXISTS idx_audit_logs_store_created
  ON audit_logs (store_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_store_severity_created
  ON audit_logs (store_id, severity, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_store_actor_role
  ON audit_logs (store_id, actor_role, created_at DESC);

-- =============================================
-- 2. Crear tabla `audit_notifications`
-- =============================================
CREATE TABLE IF NOT EXISTS audit_notifications (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  audit_log_id TEXT NOT NULL REFERENCES audit_logs(id) ON DELETE CASCADE,
  actor_user_id TEXT NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_name VARCHAR(255) NOT NULL,
  actor_role VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100) NOT NULL,
  entity_id TEXT NOT NULL,
  action VARCHAR(100) NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'info',
  metadata JSONB NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices optimizados para la campana de notificaciones y conteo de no leídas
CREATE INDEX IF NOT EXISTS idx_audit_notifications_recipient_unread
  ON audit_notifications (recipient_user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_notifications_store_created
  ON audit_notifications (store_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_notifications_audit_log
  ON audit_notifications (audit_log_id);
