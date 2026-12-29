import { getSupabaseClient, throwIfError } from '@core/database/connection';
import { ApiError } from '@shared/errors/ApiError';
import { createAuditLog } from '@shared/utils/audit';
import { generateId } from '@shared/utils/cuid';
import {
  PERMISSION_CATALOG,
  getDefaultPermissionsForRole,
  type PermissionKey,
} from '@shared/utils/permissions-catalog';
import { resolvePermissionsForUser } from '@shared/middlewares/permission.middleware';

import {
  PHARMACY_ADMIN,
  PHARMACY_CASHIER,
  RESTAURANT_ADMIN,
  RESTAURANT_CASHIER,
  RESTAURANT_WAITER,
  STORE_ADMIN,
  STORE_SELLER,
} from '@shared/utils/roles';
import type { StoreType } from '@shared/middlewares/auth.middleware';

const SYSTEM_ROLES_BY_STORE_TYPE: Record<StoreType, Set<string>> = {
  PHARMACY: new Set([PHARMACY_ADMIN, PHARMACY_CASHIER]),
  STORE: new Set([STORE_ADMIN, STORE_SELLER]),
  RESTAURANT: new Set([RESTAURANT_ADMIN, RESTAURANT_CASHIER, RESTAURANT_WAITER]),
};

export interface RoleWithPermissions {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  storeId: string | null;
  isSystem: boolean;
  permissions: Record<PermissionKey, boolean>;
}

export class RolesService {
  private get client() {
    return getSupabaseClient() as any;
  }

  getCatalog() {
    return PERMISSION_CATALOG;
  }

  async getMyPermissions(userId: string, roleName: string, storeId?: string | null) {
    return resolvePermissionsForUser(userId, roleName, storeId);
  }

  async listRoles(
    storeId?: string | null,
    storeType?: StoreType | null
  ): Promise<RoleWithPermissions[]> {
    let query = this.client
      .from('roles')
      .select('*')
      .order('is_system', { ascending: false })
      .order('name', { ascending: true });

    if (storeId) {
      query = query.or(`store_id.is.null,store_id.eq.${storeId}`);
    }

    const { data: roles, error } = await query;
    throwIfError(error);

    const allowedSystemNames = storeType ? SYSTEM_ROLES_BY_STORE_TYPE[storeType] : null;
    const filteredRoles = (roles ?? []).filter((r: any) => {
      if (r.name === 'Super Administrador') return false;
      // Roles personalizados del propio establecimiento siempre se muestran
      if (r.store_id) return true;
      // Roles predeterminados del sistema: filtrar por tipo de establecimiento
      if (allowedSystemNames) {
        return allowedSystemNames.has(r.name);
      }
      return true;
    });

    const roleIds = filteredRoles.map((r: any) => r.id);
    const permsByRole = new Map<string, Array<{ module: string; action: string; allowed: boolean }>>();

    if (roleIds.length > 0) {
      const { data: permRows } = await this.client
        .from('role_permissions')
        .select('role_id, module, action, allowed')
        .in('role_id', roleIds);

      for (const row of permRows ?? []) {
        const list = permsByRole.get(row.role_id) ?? [];
        list.push(row);
        permsByRole.set(row.role_id, list);
      }
    }

    return filteredRoles.map((r: any) => {
        const defaults = getDefaultPermissionsForRole(r.name);
        const overrides = permsByRole.get(r.id) ?? [];
        const permissions: Record<string, boolean> = { ...defaults };
        for (const ov of overrides) {
          permissions[`${ov.module}.${ov.action}`] = Boolean(ov.allowed);
        }
        return {
          id: r.id,
          name: r.name,
          code: r.code ?? null,
          description: r.description ?? null,
          storeId: r.store_id ?? null,
          isSystem: Boolean(r.is_system),
          permissions,
        };
      });
  }

  async createRole(input: {
    storeId: string | null;
    name: string;
    description?: string;
    permissions: Record<string, boolean>;
    reason?: string;
    actorUserId: string;
    ipAddress?: string;
  }) {
    if (!input.name?.trim()) {
      throw ApiError.badRequest('El nombre del rol es obligatorio');
    }

    const id = generateId();
    const { data: role, error } = await this.client
      .from('roles')
      .insert({
        id,
        store_id: input.storeId,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        is_system: false,
      })
      .select('*')
      .single();
    throwIfError(error);

    await this.upsertRolePermissions(id, input.permissions ?? {});

    await createAuditLog({
      entityType: 'role',
      entityId: id,
      action: 'role.created',
      description: `Rol creado: ${role.name}${input.reason ? ` — Motivo: ${input.reason}` : ''}`,
      userId: input.actorUserId,
      storeId: input.storeId ?? undefined,
      severity: 'warning',
      ipAddress: input.ipAddress,
      metadata: { reason: input.reason ?? null, permissionsCount: Object.values(input.permissions ?? {}).filter(Boolean).length },
    });

    return {
      id: role.id,
      name: role.name,
      code: role.code ?? null,
      description: role.description ?? null,
      storeId: role.store_id ?? null,
      isSystem: false,
      permissions: input.permissions ?? {},
    };
  }

  async updateRole(
    roleId: string,
    input: {
      storeId?: string | null;
      name?: string;
      description?: string;
      permissions?: Record<string, boolean>;
      reason?: string;
      actorUserId: string;
      ipAddress?: string;
    }
  ) {
    const { data: existing, error: findErr } = await this.client
      .from('roles')
      .select('*')
      .eq('id', roleId)
      .maybeSingle();
    throwIfError(findErr);
    if (!existing) throw ApiError.notFound('Rol no encontrado');

    if (existing.store_id && input.storeId && existing.store_id !== input.storeId) {
      throw ApiError.forbidden('No tienes permiso para editar este rol');
    }

    const updatePayload: Record<string, unknown> = {};
    if (input.name !== undefined && !existing.is_system) {
      updatePayload.name = input.name.trim();
    }
    if (input.description !== undefined) {
      updatePayload.description = input.description.trim() || null;
    }

    if (Object.keys(updatePayload).length > 0) {
      const { error: updErr } = await this.client
        .from('roles')
        .update(updatePayload)
        .eq('id', roleId);
      throwIfError(updErr);
    }

    if (input.permissions) {
      await this.upsertRolePermissions(roleId, input.permissions);
    }

    await createAuditLog({
      entityType: 'role',
      entityId: roleId,
      action: 'role.permissions_updated',
      description: `Permisos del rol "${existing.name}" actualizados${input.reason ? ` — Motivo: ${input.reason}` : ''}`,
      userId: input.actorUserId,
      storeId: input.storeId ?? existing.store_id ?? undefined,
      severity: 'warning',
      ipAddress: input.ipAddress,
      metadata: { reason: input.reason ?? null },
    });

    return { updated: true, id: roleId };
  }

  async deleteRole(roleId: string, storeId: string | null, actorUserId: string, ipAddress?: string) {
    const { data: existing } = await this.client
      .from('roles')
      .select('*')
      .eq('id', roleId)
      .maybeSingle();
    if (!existing) throw ApiError.notFound('Rol no encontrado');
    if (existing.is_system) {
      throw ApiError.badRequest('No se pueden eliminar los roles predeterminados del sistema');
    }
    if (existing.store_id && storeId && existing.store_id !== storeId) {
      throw ApiError.forbidden('No tienes permiso para eliminar este rol');
    }

    const { count } = await this.client
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role_id', roleId);
    if ((count ?? 0) > 0) {
      throw ApiError.badRequest('No se puede eliminar un rol asignado a usuarios activos');
    }

    const { error } = await this.client.from('roles').delete().eq('id', roleId);
    throwIfError(error);

    await createAuditLog({
      entityType: 'role',
      entityId: roleId,
      action: 'role.deleted',
      description: `Rol personalizado eliminado: ${existing.name}`,
      userId: actorUserId,
      storeId: storeId ?? undefined,
      severity: 'critical',
      ipAddress,
    });

    return { deleted: true };
  }

  private async upsertRolePermissions(roleId: string, permissions: Record<string, boolean>) {
    const rows = Object.entries(permissions)
      .filter(([key]) => key.includes('.'))
      .map(([key, allowed]) => {
        const [module, action] = key.split('.');
        return {
          role_id: roleId,
          module,
          action,
          allowed: Boolean(allowed),
          updated_at: new Date().toISOString(),
        };
      });

    if (rows.length === 0) return;

    const { error } = await this.client
      .from('role_permissions')
      .upsert(rows, { onConflict: 'role_id,module,action' });
    throwIfError(error);
  }
}
