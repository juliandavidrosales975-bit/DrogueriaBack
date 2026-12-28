import { getSupabaseClient, throwIfError } from '@core/database/connection';
import { ALL_OPERATORS } from '@shared/utils/roles';
import type { AuditSeverity } from '@core/realtime/socket';

export type AuditFilters = {
  storeId?: string | null;
  entityType?: string;
  entityId?: string;
  action?: string;
  userId?: string;
  severity?: AuditSeverity;
  onlyOperators?: boolean;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
};

export type NotificationFilters = {
  recipientUserId: string;
  unreadOnly?: boolean;
  severity?: AuditSeverity;
  limit?: number;
};

const OPERATOR_ROLES_LIST = [...ALL_OPERATORS];

export class AuditService {
  private get client() {
    return getSupabaseClient() as any;
  }

  async list(filters?: AuditFilters) {
    const page = Math.max(1, filters?.page || 1);
    const limit = Math.min(200, Math.max(1, filters?.limit || 50));
    const offset = (page - 1) * limit;

    let query = this.client
      .from('audit_logs')
      .select('*, users(id, full_name, username, roles(name))', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (filters?.storeId) {
      query = query.eq('store_id', filters.storeId);
    }
    if (filters?.entityType) {
      query = query.eq('entity_type', filters.entityType);
    }
    if (filters?.entityId) {
      query = query.eq('entity_id', filters.entityId);
    }
    if (filters?.action) {
      query = query.eq('action', filters.action);
    }
    if (filters?.userId) {
      query = query.eq('user_id', filters.userId);
    }
    if (filters?.severity) {
      query = query.eq('severity', filters.severity);
    }
    if (filters?.onlyOperators) {
      query = query.in('actor_role', OPERATOR_ROLES_LIST);
    }
    if (filters?.from) {
      query = query.gte('created_at', filters.from);
    }
    if (filters?.to) {
      query = query.lte('created_at', filters.to);
    }
    if (filters?.search && filters.search.trim()) {
      const term = filters.search.trim().replace(/,/g, ' ');
      query = query.or(
        `description.ilike.%${term}%,action.ilike.%${term}%,entity_type.ilike.%${term}%`
      );
    }

    const { data, count, error } = await query.range(offset, offset + limit - 1);
    throwIfError(error);

    // Estadísticas rápidas del establecimiento (hoy)
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayIso = todayStart.toISOString();

    let statsQuery = this.client
      .from('audit_logs')
      .select('severity, actor_role')
      .gte('created_at', todayIso);

    if (filters?.storeId) {
      statsQuery = statsQuery.eq('store_id', filters.storeId);
    }

    const { data: todayRows } = await statsQuery;
    const rows = (todayRows ?? []) as Array<{ severity?: string; actor_role?: string }>;

    const summary = {
      todayTotal: rows.length,
      todayOperators: rows.filter((r) => r.actor_role && OPERATOR_ROLES_LIST.includes(r.actor_role as any)).length,
      todayCritical: rows.filter((r) => r.severity === 'critical').length,
      todayWarning: rows.filter((r) => r.severity === 'warning').length,
    };

    return {
      items: data ?? [],
      total: count ?? 0,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / limit)),
      summary,
    };
  }

  async getByEntity(entityType: string, entityId: string, storeId?: string | null) {
    let query = this.client
      .from('audit_logs')
      .select('*, users(id, full_name, username, roles(name))')
      .eq('entity_type', entityType)
      .eq('entity_id', entityId)
      .order('created_at', { ascending: false });

    if (storeId) {
      query = query.eq('store_id', storeId);
    }

    const { data, error } = await query;
    throwIfError(error);
    return data ?? [];
  }

  /**
   * Lista los usuarios del establecimiento para el filtro del módulo de auditoría.
   */
  async listStoreUsers(storeId: string) {
    const { data, error } = await this.client
      .from('users')
      .select('id, full_name, username, is_active, roles(name)')
      .eq('store_id', storeId)
      .order('full_name', { ascending: true });

    throwIfError(error);
    return (data ?? []).map((u: any) => {
      const roleObj = Array.isArray(u.roles) ? u.roles[0] : u.roles;
      return {
        id: u.id,
        fullName: u.full_name,
        username: u.username,
        isActive: u.is_active,
        role: roleObj?.name ?? 'Usuario',
        isOperator: Boolean(roleObj?.name && OPERATOR_ROLES_LIST.includes(roleObj.name)),
      };
    });
  }

  // =============================================
  // NOTIFICACIONES DE AUDITORÍA PARA ADMINISTRADORES
  // =============================================

  async listNotifications(filters: NotificationFilters) {
    const limit = Math.min(100, Math.max(1, filters.limit || 30));

    let query = this.client
      .from('audit_notifications')
      .select('*')
      .eq('recipient_user_id', filters.recipientUserId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (filters.unreadOnly) {
      query = query.eq('is_read', false);
    }
    if (filters.severity) {
      query = query.eq('severity', filters.severity);
    }

    const { data, error } = await query;
    throwIfError(error);

    const unreadCount = await this.getUnreadCount(filters.recipientUserId);

    return {
      items: data ?? [],
      unreadCount,
    };
  }

  async getUnreadCount(recipientUserId: string): Promise<number> {
    const { count, error } = await this.client
      .from('audit_notifications')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_user_id', recipientUserId)
      .eq('is_read', false);

    throwIfError(error);
    return count ?? 0;
  }

  async markAsRead(notificationId: string, recipientUserId: string) {
    const { data, error } = await this.client
      .from('audit_notifications')
      .update({
        is_read: true,
        read_at: new Date().toISOString(),
      })
      .eq('id', notificationId)
      .eq('recipient_user_id', recipientUserId)
      .select()
      .maybeSingle();

    throwIfError(error);
    return data;
  }

  async markAllAsRead(recipientUserId: string) {
    const { error } = await this.client
      .from('audit_notifications')
      .update({
        is_read: true,
        read_at: new Date().toISOString(),
      })
      .eq('recipient_user_id', recipientUserId)
      .eq('is_read', false);

    throwIfError(error);
    return { updated: true };
  }
}
