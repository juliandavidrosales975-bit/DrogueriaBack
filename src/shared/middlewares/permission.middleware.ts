import type { Request, Response, NextFunction } from 'express';
import { getSupabaseClient } from '@core/database/connection';
import { ApiError } from '@shared/errors/ApiError';
import { SUPER_ADMIN } from '@shared/utils/roles';
import {
  getDefaultPermissionsForRole,
  type PermissionKey,
} from '@shared/utils/permissions-catalog';

/**
 * Resuelve la matriz efectiva de permisos de un usuario desde `role_permissions`.
 * Si el rol aún no tiene filas personalizadas en BD, usa la matriz predeterminada del catálogo.
 */
export async function resolvePermissionsForUser(
  userId: string,
  roleName: string,
  storeId?: string | null
): Promise<Record<PermissionKey, boolean>> {
  if (roleName === SUPER_ADMIN) {
    return getDefaultPermissionsForRole(SUPER_ADMIN);
  }

  const defaults = getDefaultPermissionsForRole(roleName);

  try {
    const client = getSupabaseClient() as any;

    // 1. Resolver role_id efectivo (priorizando user_stores si existe para la sede activa)
    let roleId: string | null = null;
    if (storeId) {
      const { data: membership } = await client
        .from('user_stores')
        .select('role_id')
        .eq('user_id', userId)
        .eq('store_id', storeId)
        .eq('is_active', true)
        .maybeSingle();
      roleId = membership?.role_id ?? null;
    }

    if (!roleId) {
      const { data: userRow } = await client
        .from('users')
        .select('role_id')
        .eq('id', userId)
        .maybeSingle();
      roleId = userRow?.role_id ?? null;
    }

    if (!roleId) return defaults;

    // 2. Consultar permisos explícitos guardados en `role_permissions`
    const { data: rows, error } = await client
      .from('role_permissions')
      .select('module, action, allowed')
      .eq('role_id', roleId);

    if (error || !rows || rows.length === 0) {
      return defaults;
    }

    const merged: Record<string, boolean> = { ...defaults };
    for (const r of rows as Array<{ module: string; action: string; allowed: boolean }>) {
      merged[`${r.module}.${r.action}`] = Boolean(r.allowed);
    }
    return merged;
  } catch {
    return defaults;
  }
}

/**
 * Middleware Express que valida en backend si el usuario autenticado tiene
 * el permiso granular `module.action` habilitado.
 */
export function requirePermission(module: string, action: string) {
  const key = `${module}.${action}`;
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return next(ApiError.unauthorized('Debes iniciar sesión'));
      }
      if (req.user.role === SUPER_ADMIN) {
        return next();
      }

      const perms = await resolvePermissionsForUser(
        req.user.id,
        req.user.role,
        req.user.storeId
      );

      if (!perms[key]) {
        return next(
          ApiError.forbidden(`No tienes permiso para realizar esta acción (${key})`)
        );
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
