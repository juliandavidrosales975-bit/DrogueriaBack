import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_EXCLUDED_PERMISSIONS,
  CASHIER_DEFAULT_PERMISSIONS,
  PERMISSION_CATALOG,
  SELLER_DEFAULT_PERMISSIONS,
  getAllPermissionKeys,
  getDefaultPermissionsForRole,
} from '../../../shared/utils/permissions-catalog';

describe('Matriz de Permisos Granulares — Fase 1 (Restaurante/Bar)', () => {
  it('el catálogo maestro define todos los módulos clave con acciones válidas', () => {
    const keys = getAllPermissionKeys();
    assert.ok(PERMISSION_CATALOG.length >= 10, 'Debe contener al menos 10 módulos');
    assert.ok(keys.length >= 45, 'Debe contener al menos 45 permisos granulares');
    for (const key of keys) {
      assert.match(key, /^[a-z_]+\.[a-z_]+$/, `Formato inválido: ${key}`);
    }
  });

  it('Administrador tiene todos los permisos EXCEPTO los 4 restringidos por defecto', () => {
    const perms = getDefaultPermissionsForRole('Administrador de Restaurante');

    // Los 4 permisos excluidos según especificación
    assert.equal(perms['cash.reopen'], false);
    assert.equal(perms['invoices.force_send_fe'], false);
    assert.equal(perms['orders.split'], false);
    assert.equal(perms['orders.reprint_comanda'], false);

    // Todos los demás deben ser true
    for (const [key, allowed] of Object.entries(perms)) {
      if (ADMIN_EXCLUDED_PERMISSIONS.has(key)) {
        assert.equal(allowed, false, `${key} debe estar desactivado para Administrador`);
      } else {
        assert.equal(allowed, true, `${key} debe estar activado para Administrador`);
      }
    }
  });

  it('Caja cumple exactamente con los permisos y restricciones de especificación', () => {
    const perms = getDefaultPermissionsForRole('Caja');

    // Permitidos
    for (const allowedKey of [
      'customers.create_edit',
      'customers.credit_payment',
      'cash.list_all',
      'cash.open_close',
      'cash.view_inventory_summary',
      'expenses.view',
      'expenses.create_edit',
      'expenses.delete',
      'expenses.types_create_edit',
      'inventory.view',
      'inventory.create_edit',
      'inventory.purchase_in',
      'orders.create',
      'orders.cancel',
      'orders.view_all',
      'orders.move_table',
      'orders.courtesy_internal',
      'suppliers.create_edit',
    ]) {
      assert.equal(perms[allowedKey], true, `Caja debe tener ${allowedKey}`);
    }

    // Denegados explícitamente
    for (const deniedKey of [
      'customers.delete',
      'cash.view_paid_invoices',
      'cash.daily_voucher',
      'cash.arqueo',
      'cash.reopen',
      'cash.change_cashier_active',
      'inventory.delete',
      'inventory.outputs',
      'inventory.production',
      'inventory.transfers',
      'inventory.zero_reset',
      'orders.view_rt',
      'orders.view_summary',
      'orders.split',
      'orders.reprint_comanda',
      'orders.edit_qty',
    ]) {
      assert.equal(perms[deniedKey], false, `Caja NO debe tener ${deniedKey}`);
    }

    assert.equal(
      Object.values(perms).filter(Boolean).length,
      CASHIER_DEFAULT_PERMISSIONS.size
    );
  });

  it('Vendedor / Mesero solo puede crear pedidos por defecto', () => {
    for (const roleName of ['Vendedor', 'Mesero']) {
      const perms = getDefaultPermissionsForRole(roleName);
      assert.equal(perms['orders.create'], true);
      assert.equal(perms['orders.cancel'], false);
      assert.equal(perms['cash.open_close'], false);
      assert.equal(perms['invoices.void'], false);
      assert.equal(
        Object.values(perms).filter(Boolean).length,
        SELLER_DEFAULT_PERMISSIONS.size
      );
    }
  });

  it('Super Administrador tiene acceso total al 100% de la matriz', () => {
    const perms = getDefaultPermissionsForRole('Super Administrador');
    const allTrue = Object.values(perms).every(Boolean);
    assert.equal(allTrue, true);
  });
});
