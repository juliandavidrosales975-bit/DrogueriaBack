import { getSupabaseClient, throwIfError } from '@core/database/connection';
import {
  emitAuditNotification,
  type AuditNotificationEvent,
  type AuditSeverity,
} from '@core/realtime/socket';
import { ALL_ADMINS, ALL_OPERATORS } from '@shared/utils/roles';
import { logger } from '@shared/utils/logger';
import { generateId } from './cuid';

export type AuditInput = {
  entityType: string;
  entityId: string;
  action: string;
  description?: string;
  metadata?: unknown;
  userId?: string;
  storeId?: string;
  severity?: AuditSeverity;
  ipAddress?: string;
};

const OPERATOR_ROLE_SET = new Set<string>([...ALL_OPERATORS]);
const ADMIN_ROLE_LIST = [...ALL_ADMINS, 'Administrador'];

/**
 * Determina el nivel de prioridad (info, warning, critical) según la acción y metadata.
 */
export function inferAuditSeverity(
  action: string,
  entityType: string,
  metadata?: unknown
): AuditSeverity {
  const meta = (metadata && typeof metadata === 'object' ? metadata : {}) as Record<string, unknown>;
  const normalizedAction = action.toLowerCase();

  // Eventos críticos
  if (
    normalizedAction === 'inventory.wiped' ||
    normalizedAction === 'product.deleted' ||
    normalizedAction === 'user.deleted' ||
    normalizedAction === 'sale_return.created' ||
    normalizedAction === 'cancel' ||
    normalizedAction === 'delete' ||
    normalizedAction.includes('.deleted') ||
    normalizedAction.includes('.cancelled') ||
    normalizedAction.includes('.voided')
  ) {
    return 'critical';
  }

  // Cierre de caja con descuadre (diferencia != 0) es crítico; cierre cuadrado es alerta
  if (normalizedAction === 'cash_register.closed') {
    const diff = Number(meta.difference ?? 0);
    if (!Number.isNaN(diff) && Math.abs(diff) > 0.01) {
      return 'critical';
    }
    return 'warning';
  }

  // Eventos de alerta / advertencia
  if (
    normalizedAction === 'product.stock_adjusted' ||
    normalizedAction === 'product.updated' ||
    normalizedAction === 'purchase.updated' ||
    normalizedAction === 'user.updated' ||
    normalizedAction === 'update' ||
    (normalizedAction === 'sale.created' && Boolean(meta.isPending))
  ) {
    return 'warning';
  }

  // Por defecto, informativo
  void entityType;
  return 'info';
}

/**
 * Genera un título legible en español para la notificación de auditoría.
 */
export function buildAuditTitle(
  action: string,
  entityType: string,
  metadata?: unknown
): string {
  const meta = (metadata && typeof metadata === 'object' ? metadata : {}) as Record<string, unknown>;

  switch (action) {
    case 'sale.created':
      return meta.isPending ? 'Venta a crédito (fiado) registrada' : 'Nueva venta registrada';
    case 'sale.paid':
      return 'Pago de venta pendiente registrado';
    case 'sale_return.created':
      return 'Devolución de venta registrada';
    case 'cash_register.opened':
      return 'Apertura de caja';
    case 'cash_register.closed': {
      const diff = Number(meta.difference ?? 0);
      if (!Number.isNaN(diff) && Math.abs(diff) > 0.01) {
        return diff < 0 ? 'Cierre de caja con faltante' : 'Cierre de caja con sobrante';
      }
      return 'Cierre de caja';
    }
    case 'product.created':
      return 'Producto creado';
    case 'product.updated':
      return 'Producto modificado';
    case 'product.stock_adjusted':
      return 'Ajuste manual de stock';
    case 'product.deleted':
      return 'Producto eliminado';
    case 'inventory.wiped':
      return 'Inventario reiniciado';
    case 'purchase.created':
      return 'Compra registrada';
    case 'purchase.updated':
      return 'Compra modificada';
    case 'purchase.payment_registered':
      return 'Pago a proveedor registrado';
    case 'customer.created':
      return 'Cliente creado';
    case 'customer.updated':
      return 'Cliente actualizado';
    case 'supplier.created':
      return 'Proveedor creado';
    case 'supplier.updated':
      return 'Proveedor actualizado';
    case 'user.created':
      return 'Usuario creado';
    case 'user.updated':
      return 'Usuario modificado';
    case 'user.deleted':
      return 'Usuario eliminado';
    case 'CREATE':
      return entityType === 'reservation_advance' ? 'Abono de reserva registrado' : 'Reserva creada';
    case 'UPDATE':
      return 'Reserva modificada';
    case 'CANCEL':
      return 'Reserva cancelada';
    case 'DELETE':
      return 'Reserva eliminada';
    default:
      return `Acción registrada (${action})`;
  }
}

/**
 * Registra un evento en `audit_logs` y, si fue realizado por un operador
 * (Cajero/Vendedor), crea notificaciones para los administradores del establecimiento
 * y las emite en tiempo real vía Socket.IO.
 */
export async function createAuditLog(input: AuditInput): Promise<void> {
  const client = getSupabaseClient() as any;

  let resolvedStoreId: string | null = input.storeId ?? null;
  let actorName = 'Usuario';
  let actorRole: string | null = null;

  // Resolver datos del actor (store_id, nombre y rol)
  if (input.userId) {
    try {
      const { data: actor } = await client
        .from('users')
        .select('id, full_name, store_id, roles(name)')
        .eq('id', input.userId)
        .maybeSingle();

      if (actor) {
        actorName = actor.full_name || 'Usuario';
        if (!resolvedStoreId && actor.store_id) {
          resolvedStoreId = actor.store_id;
        }
        const roleData = Array.isArray(actor.roles) ? actor.roles[0] : actor.roles;
        actorRole = roleData?.name ?? null;
      }
    } catch (err) {
      logger.warn('No se pudo resolver información del actor para auditoría:', err);
    }
  }

  const severity: AuditSeverity =
    input.severity ?? inferAuditSeverity(input.action, input.entityType, input.metadata);

  const auditId = generateId();
  const metadataObj = input.metadata ? (input.metadata as Record<string, unknown>) : null;

  const { error } = await client.from('audit_logs').insert({
    id: auditId,
    store_id: resolvedStoreId,
    entity_type: input.entityType,
    entity_id: input.entityId,
    action: input.action,
    description: input.description || null,
    metadata: metadataObj,
    user_id: input.userId || null,
    actor_role: actorRole,
    severity,
    ip_address: input.ipAddress || null,
  });
  throwIfError(error);

  // Generar notificaciones en tiempo real SOLO cuando la acción proviene de un cajero/vendedor
  if (resolvedStoreId && actorRole && OPERATOR_ROLE_SET.has(actorRole)) {
    try {
      await dispatchAdminNotifications({
        storeId: resolvedStoreId,
        auditLogId: auditId,
        actorUserId: input.userId ?? null,
        actorName,
        actorRole,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        title: buildAuditTitle(input.action, input.entityType, input.metadata),
        message: input.description || buildAuditTitle(input.action, input.entityType, input.metadata),
        severity,
        metadata: metadataObj,
      });
    } catch (notifyErr) {
      // Nunca fallar la operación principal (venta, cierre de caja, etc.) por un error en notificaciones
      logger.error('Error al despachar notificaciones de auditoría:', notifyErr);
    }
  }
}

async function dispatchAdminNotifications(params: {
  storeId: string;
  auditLogId: string;
  actorUserId: string | null;
  actorName: string;
  actorRole: string;
  entityType: string;
  entityId: string;
  action: string;
  title: string;
  message: string;
  severity: AuditSeverity;
  metadata: Record<string, unknown> | null;
}): Promise<void> {
  const client = getSupabaseClient() as any;

  // Buscar administradores activos del mismo establecimiento
  const { data: storeUsers, error: usersErr } = await client
    .from('users')
    .select('id, is_active, roles!inner(name)')
    .eq('store_id', params.storeId)
    .eq('is_active', true);

  if (usersErr || !storeUsers?.length) {
    return;
  }

  const adminUsers = (storeUsers as Array<{ id: string; roles: { name: string } | { name: string }[] }>).filter(
    (u) => {
      if (u.id === params.actorUserId) return false;
      const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
      return roleObj?.name && ADMIN_ROLE_LIST.includes(roleObj.name);
    }
  );

  if (!adminUsers.length) return;

  const nowIso = new Date().toISOString();
  const rows: AuditNotificationEvent[] = adminUsers.map((admin) => ({
    id: generateId(),
    store_id: params.storeId,
    recipient_user_id: admin.id,
    audit_log_id: params.auditLogId,
    actor_user_id: params.actorUserId,
    actor_name: params.actorName,
    actor_role: params.actorRole,
    entity_type: params.entityType,
    entity_id: params.entityId,
    action: params.action,
    title: params.title,
    message: params.message,
    severity: params.severity,
    metadata: params.metadata,
    is_read: false,
    read_at: null,
    created_at: nowIso,
  }));

  const { error: insertErr } = await client.from('audit_notifications').insert(rows);
  if (insertErr) {
    logger.error('Error insertando audit_notifications:', insertErr);
    return;
  }

  // Emitir notificación en tiempo real a cada administrador conectado
  for (const notification of rows) {
    emitAuditNotification(notification.recipient_user_id, notification);
  }
}
