/**
 * Catálogo maestro de módulos y permisos granulares (formato `modulo.accion`)
 * para el sistema POS y Administrativo de Restaurantes/Bares.
 */

export interface PermissionActionDef {
  action: string;
  label: string;
  sensitive?: boolean;
}

export interface PermissionModuleDef {
  module: string;
  label: string;
  description: string;
  actions: PermissionActionDef[];
}

export const PERMISSION_CATALOG: PermissionModuleDef[] = [
  {
    module: 'orders',
    label: 'Pedidos y Mesas',
    description: 'Toma de pedidos, manejo de mesas, comandas y cuentas.',
    actions: [
      { action: 'view_all', label: 'Ver todos los pedidos y mesas' },
      { action: 'create', label: 'Crear pedidos' },
      { action: 'edit_qty', label: 'Editar cantidad después de enviar', sensitive: true },
      { action: 'cancel', label: 'Cancelar pedidos o ítems', sensitive: true },
      { action: 'move_table', label: 'Mover pedido entre mesas' },
      { action: 'courtesy_internal', label: 'Crear cortesías / consumo interno', sensitive: true },
      { action: 'split', label: 'Dividir pedidos / cuentas', sensitive: true },
      { action: 'reprint_comanda', label: 'Reimprimir comandas', sensitive: true },
      { action: 'view_rt', label: 'Ver Pedidos RT (tiempo real cocina)' },
      { action: 'view_summary', label: 'Ver resumen de consumo' },
      { action: 'manage_tables', label: 'Crear, editar, mover y eliminar mesas' },
    ],
  },
  {
    module: 'cash',
    label: 'Cuadres de Caja',
    description: 'Apertura, cierre, arqueos, comprobantes y reapertura de caja.',
    actions: [
      { action: 'list_all', label: 'Listar todos los cuadres' },
      { action: 'open_close', label: 'Abrir y cerrar caja' },
      { action: 'view_inventory_summary', label: 'Ver resumen de inventario en cuadre' },
      { action: 'view_paid_invoices', label: 'Ver facturas pagadas del cuadre' },
      { action: 'daily_voucher', label: 'Ver/imprimir comprobante diario' },
      { action: 'arqueo', label: 'Realizar arqueo de caja' },
      { action: 'reopen', label: 'Reabrir caja cerrada', sensitive: true },
      { action: 'change_cashier_active', label: 'Cambiar cajero con cuadre activo', sensitive: true },
    ],
  },
  {
    module: 'invoices',
    label: 'Facturación y Documentos',
    description: 'Documentos POS, cobros, facturación electrónica y anulaciones.',
    actions: [
      { action: 'view', label: 'Ver documentos y facturas' },
      { action: 'create_pay', label: 'Facturar y cobrar' },
      { action: 'void', label: 'Anular documento o factura pagada', sensitive: true },
      { action: 'force_send_fe', label: 'Forzar envío de factura electrónica', sensitive: true },
      { action: 'export', label: 'Exportar documentos a Excel' },
    ],
  },
  {
    module: 'customers',
    label: 'Clientes y Créditos',
    description: 'Gestión de clientes, cupos y registro de abonos.',
    actions: [
      { action: 'view', label: 'Ver clientes' },
      { action: 'create_edit', label: 'Crear y editar clientes' },
      { action: 'credit_payment', label: 'Registrar abonos de crédito' },
      { action: 'delete', label: 'Eliminar clientes', sensitive: true },
    ],
  },
  {
    module: 'expenses',
    label: 'Gastos y Tipos de Gasto',
    description: 'Registro de egresos, gastos de caja y categorías de gasto.',
    actions: [
      { action: 'view', label: 'Ver gastos' },
      { action: 'create_edit', label: 'Crear y editar gastos' },
      { action: 'delete', label: 'Eliminar gastos', sensitive: true },
      { action: 'types_create_edit', label: 'Crear y editar tipos de gasto' },
    ],
  },
  {
    module: 'suppliers',
    label: 'Proveedores',
    description: 'Gestión de proveedores de insumos y bebidas.',
    actions: [
      { action: 'view', label: 'Ver proveedores' },
      { action: 'create_edit', label: 'Crear y editar proveedores' },
      { action: 'delete', label: 'Eliminar proveedores', sensitive: true },
    ],
  },
  {
    module: 'inventory',
    label: 'Inventario, Compras y Traslados',
    description: 'Control de existencias, compras, mermas, producción y traslados.',
    actions: [
      { action: 'view', label: 'Ver inventario e historial' },
      { action: 'create_edit', label: 'Crear y editar ítems de inventario' },
      { action: 'purchase_in', label: 'Registrar compras y entradas con costo' },
      { action: 'outputs', label: 'Registrar salidas y mermas', sensitive: true },
      { action: 'production', label: 'Registrar producción / recetas' },
      { action: 'transfers', label: 'Realizar traslados entre negocios', sensitive: true },
      { action: 'zero_reset', label: 'Inventario a cero', sensitive: true },
      { action: 'delete', label: 'Eliminar registros de inventario', sensitive: true },
    ],
  },
  {
    module: 'catalog',
    label: 'Productos, Categorías y Promociones',
    description: 'Carta, combos, ingredientes, impuestos y unidades de medida.',
    actions: [
      { action: 'categories', label: 'Gestionar categorías' },
      { action: 'products', label: 'Gestionar productos y combos' },
      { action: 'promotions', label: 'Gestionar promociones' },
      { action: 'ingredients', label: 'Gestionar ingredientes y recetas' },
      { action: 'taxes', label: 'Gestionar impuestos (IVA, INC)' },
      { action: 'units', label: 'Gestionar unidades de medida' },
      { action: 'assign_tables', label: 'Asignar productos a mesas' },
    ],
  },
  {
    module: 'deliveries',
    label: 'Domicilios y Reservas',
    description: 'Proveedores de domicilio, entregas, menú digital y reservas.',
    actions: [
      { action: 'view', label: 'Ver domicilios y entregas' },
      { action: 'manage', label: 'Gestionar proveedores y aceptar pedidos' },
      { action: 'reservations', label: 'Gestionar reservas de mesas' },
    ],
  },
  {
    module: 'reports',
    label: 'Estadísticas e Informes',
    description: 'Dashboard, métricas operativas e informes exportables.',
    actions: [
      { action: 'dashboard', label: 'Ver Dashboard principal' },
      { action: 'sales_stats', label: 'Ver estadísticas de ventas y métodos' },
      { action: 'orders_guests', label: 'Ver pedidos por hora/día y comensales' },
      { action: 'export_reports', label: 'Generar y exportar informes a Excel' },
    ],
  },
  {
    module: 'admin',
    label: 'Roles, Usuarios y Configuración',
    description: 'Administración de roles, usuarios, impresoras, integraciones y auditoría.',
    actions: [
      { action: 'roles', label: 'Gestionar roles y permisos', sensitive: true },
      { action: 'users', label: 'Gestionar usuarios' },
      { action: 'assign_tables', label: 'Asignar mesas a usuarios' },
      { action: 'kitchen_zones', label: 'Configurar zonas de comanda / impresoras' },
      { action: 'business_info', label: 'Editar información del negocio y suscripción' },
      { action: 'fe_config', label: 'Configurar facturación electrónica' },
      { action: 'integrations', label: 'Configurar integraciones (Siigo, Bold, Rappi, Loggro)' },
      { action: 'events_inheritance', label: 'Eventos y herencia entre negocios' },
      { action: 'audit', label: 'Ver módulo de auditoría y alertas' },
    ],
  },
];

export type PermissionKey = string; // `${module}.${action}`

export function getAllPermissionKeys(): PermissionKey[] {
  const keys: string[] = [];
  for (const mod of PERMISSION_CATALOG) {
    for (const act of mod.actions) {
      keys.push(`${mod.module}.${act.action}`);
    }
  }
  return keys;
}

/** Permisos excluidos por defecto para el rol Administrador según especificación */
export const ADMIN_EXCLUDED_PERMISSIONS = new Set<PermissionKey>([
  'cash.reopen',
  'invoices.force_send_fe',
  'orders.split',
  'orders.reprint_comanda',
]);

/** Permisos exactos por defecto para el rol Caja */
export const CASHIER_DEFAULT_PERMISSIONS = new Set<PermissionKey>([
  // Clientes
  'customers.view',
  'customers.create_edit',
  'customers.credit_payment',
  // Cuadres de caja
  'cash.list_all',
  'cash.open_close',
  'cash.view_inventory_summary',
  // Gastos
  'expenses.view',
  'expenses.create_edit',
  'expenses.delete',
  'expenses.types_create_edit',
  // Inventario
  'inventory.view',
  'inventory.create_edit',
  'inventory.purchase_in',
  // Pedidos
  'orders.create',
  'orders.cancel',
  'orders.view_all',
  'orders.move_table',
  'orders.courtesy_internal',
  // Facturación básica
  'invoices.view',
  'invoices.create_pay',
  // Proveedores
  'suppliers.view',
  'suppliers.create_edit',
  // Domicilios (ver)
  'deliveries.view',
]);

/** Permisos exactos por defecto para el rol Vendedor / Mesero */
export const SELLER_DEFAULT_PERMISSIONS = new Set<PermissionKey>([
  'orders.create',
]);

/**
 * Devuelve el mapa de permisos predeterminados (`module.action -> boolean`)
 * según el nombre del rol.
 */
export function getDefaultPermissionsForRole(roleName: string): Record<PermissionKey, boolean> {
  const allKeys = getAllPermissionKeys();
  const normalized = roleName.trim().toLowerCase();
  const result: Record<string, boolean> = {};

  if (normalized === 'super administrador') {
    for (const k of allKeys) result[k] = true;
    return result;
  }

  if (
    normalized.includes('administrador') ||
    normalized === 'admin'
  ) {
    for (const k of allKeys) {
      result[k] = !ADMIN_EXCLUDED_PERMISSIONS.has(k);
    }
    return result;
  }

  if (normalized === 'caja' || normalized === 'cajero') {
    for (const k of allKeys) {
      result[k] = CASHIER_DEFAULT_PERMISSIONS.has(k);
    }
    return result;
  }

  // Vendedor / Mesero / otros roles operativos por defecto
  for (const k of allKeys) {
    result[k] = SELLER_DEFAULT_PERMISSIONS.has(k);
  }
  return result;
}
