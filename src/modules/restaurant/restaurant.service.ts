import { getSupabaseClient, throwIfError } from '@core/database/connection';
import { ApiError } from '@shared/errors/ApiError';
import { createAuditLog } from '@shared/utils/audit';
import { generateId } from '@shared/utils/cuid';

export type TableStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'BILL_REQUESTED';

export interface RestaurantOrderItem {
  productId: string;
  sku: string;
  name: string;
  price: number;
  originalPrice?: number;
  quantity: number;
  stock: number;
  unitFactor: number;
  unitLabel: string;
  productUnitId: string | null;
  note?: string;
  skipKitchenPrint?: boolean;
}

export interface RestaurantOrderRecord {
  id: string;
  storeId: string;
  tableId: string;
  waiterUserId: string | null;
  waiterName: string | null;
  customerId: string | null;
  customerName: string | null;
  notes: string | null;
  guestsCount: number;
  discountType: 'PERCENT' | 'AMOUNT';
  discountValue: number;
  tipAmount: number;
  status: 'OPEN' | 'IN_PROGRESS' | 'BILL_REQUESTED' | 'INVOICED' | 'PAID' | 'CANCELLED' | 'COURTESY' | 'INTERNAL';
  items: RestaurantOrderItem[];
  subtotal: number;
  saleId: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface RestaurantTableRecord {
  id: string;
  storeId: string;
  name: string;
  zone: string;
  capacity: number;
  sortOrder: number;
  status: TableStatus;
  isActive: boolean;
  activeOrder: RestaurantOrderRecord | null;
}

const DEFAULT_TABLES: Array<{ name: string; zone: string; capacity: number; sortOrder: number }> = [
  { name: 'Mesa 1', zone: 'Salón Principal', capacity: 4, sortOrder: 1 },
  { name: 'Mesa 2', zone: 'Salón Principal', capacity: 4, sortOrder: 2 },
  { name: 'Mesa 3', zone: 'Salón Principal', capacity: 4, sortOrder: 3 },
  { name: 'Mesa 4', zone: 'Salón Principal', capacity: 4, sortOrder: 4 },
  { name: 'Mesa 5', zone: 'Salón Principal', capacity: 4, sortOrder: 5 },
  { name: 'Mesa 6', zone: 'Salón Principal', capacity: 4, sortOrder: 6 },
  { name: 'Mesa 7', zone: 'Salón Principal', capacity: 6, sortOrder: 7 },
  { name: 'Barra 1', zone: 'Barra', capacity: 2, sortOrder: 10 },
  { name: 'Barra 2', zone: 'Barra', capacity: 2, sortOrder: 11 },
  { name: 'Barra 3', zone: 'Barra', capacity: 2, sortOrder: 12 },
  { name: 'Domicilio', zone: 'Domicilios y Canales', capacity: 2, sortOrder: 20 },
  { name: 'Caja', zone: 'Domicilios y Canales', capacity: 2, sortOrder: 21 },
  { name: 'Rappi', zone: 'Domicilios y Canales', capacity: 2, sortOrder: 22 },
];

function mapOrder(row: any): RestaurantOrderRecord {
  return {
    id: row.id,
    storeId: row.store_id,
    tableId: row.table_id,
    waiterUserId: row.waiter_user_id ?? null,
    waiterName: row.waiter_name ?? null,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name ?? null,
    notes: row.notes ?? null,
    guestsCount: Number(row.guests_count || 1),
    discountType: (row.discount_type as 'PERCENT' | 'AMOUNT') ?? 'AMOUNT',
    discountValue: Number(row.discount_value || 0),
    tipAmount: Number(row.tip_amount || 0),
    status: row.status,
    items: Array.isArray(row.items) ? row.items : [],
    subtotal: Number(row.subtotal || 0),
    saleId: row.sale_id ?? null,
    openedAt: row.opened_at,
    closedAt: row.closed_at ?? null,
  };
}

export class RestaurantService {
  private get client() {
    return getSupabaseClient() as any;
  }

  /**
   * Lista todas las mesas activas de un restaurante junto con su pedido abierto actual.
   * Si el usuario tiene mesas asignadas específicamente y no tiene `orders.view_all`,
   * solo retorna las mesas asignadas.
   */
  async listTables(
    storeId: string,
    options?: { actorUserId?: string; canViewAll?: boolean }
  ): Promise<RestaurantTableRecord[]> {
    let { data: tables, error } = await this.client
      .from('restaurant_tables')
      .select('*')
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });
    throwIfError(error);

    if (!tables || tables.length === 0) {
      const seedRows = DEFAULT_TABLES.map((t) => ({
        id: generateId(),
        store_id: storeId,
        name: t.name,
        zone: t.zone,
        capacity: t.capacity,
        sort_order: t.sortOrder,
        status: 'AVAILABLE',
        is_active: true,
      }));
      const { data: inserted, error: seedError } = await this.client
        .from('restaurant_tables')
        .insert(seedRows)
        .select('*');
      throwIfError(seedError);
      tables = inserted ?? [];
    }

    // Restricción de mesas asignadas a un usuario (si existe al menos 1 asignación)
    if (options?.actorUserId && !options?.canViewAll) {
      const { data: assigned } = await this.client
        .from('table_user_assignments')
        .select('table_id')
        .eq('store_id', storeId)
        .eq('user_id', options.actorUserId);

      if (assigned && assigned.length > 0) {
        const allowedSet = new Set(assigned.map((a: any) => a.table_id));
        tables = (tables as any[]).filter((t) => allowedSet.has(t.id));
      }
    }

    const { data: openOrders, error: ordersError } = await this.client
      .from('restaurant_orders')
      .select('*')
      .eq('store_id', storeId)
      .in('status', ['OPEN', 'BILL_REQUESTED'])
      .order('opened_at', { ascending: false });
    throwIfError(ordersError);

    const orderByTableId = new Map<string, RestaurantOrderRecord>();
    for (const row of openOrders ?? []) {
      if (!orderByTableId.has(row.table_id)) {
        orderByTableId.set(row.table_id, mapOrder(row));
      }
    }

    return (tables as any[]).map((row) => {
      const activeOrder = orderByTableId.get(row.id) ?? null;
      const derivedStatus: TableStatus = activeOrder
        ? activeOrder.status === 'BILL_REQUESTED'
          ? 'BILL_REQUESTED'
          : 'OCCUPIED'
        : 'AVAILABLE';

      return {
        id: row.id,
        storeId: row.store_id,
        name: row.name,
        zone: row.zone,
        capacity: Number(row.capacity || 4),
        sortOrder: Number(row.sort_order || 0),
        status: derivedStatus,
        isActive: row.is_active !== false,
        activeOrder,
      };
    });
  }

  async createTable(input: {
    storeId: string;
    name: string;
    zone: string;
    capacity?: number;
    sortOrder?: number;
    actorUserId?: string;
    ipAddress?: string;
  }) {
    if (!input.name?.trim()) {
      throw ApiError.badRequest('El nombre de la mesa es obligatorio');
    }

    const id = generateId();
    const { data, error } = await this.client
      .from('restaurant_tables')
      .insert({
        id,
        store_id: input.storeId,
        name: input.name.trim(),
        zone: input.zone?.trim() || 'Salón Principal',
        capacity: Math.max(1, Number(input.capacity || 4)),
        sort_order: Number(input.sortOrder ?? 50),
        status: 'AVAILABLE',
        is_active: true,
      })
      .select('*')
      .single();
    throwIfError(error);

    await createAuditLog({
      entityType: 'restaurant_table',
      entityId: id,
      action: 'restaurant_table.created',
      description: `Mesa creada: ${input.name.trim()} (${input.zone?.trim() || 'Salón Principal'})`,
      userId: input.actorUserId,
      storeId: input.storeId,
      ipAddress: input.ipAddress,
    });

    return {
      id: data.id,
      storeId: data.store_id,
      name: data.name,
      zone: data.zone,
      capacity: Number(data.capacity || 4),
      sortOrder: Number(data.sort_order || 0),
      status: data.status as TableStatus,
      isActive: true,
      activeOrder: null,
    };
  }

  async updateTable(
    tableId: string,
    input: {
      storeId: string;
      name?: string;
      zone?: string;
      capacity?: number;
      sortOrder?: number;
      actorUserId?: string;
      ipAddress?: string;
    }
  ) {
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.name !== undefined) payload.name = input.name.trim();
    if (input.zone !== undefined) payload.zone = input.zone.trim() || 'Salón Principal';
    if (input.capacity !== undefined) payload.capacity = Math.max(1, Number(input.capacity));
    if (input.sortOrder !== undefined) payload.sort_order = Number(input.sortOrder);

    const { data, error } = await this.client
      .from('restaurant_tables')
      .update(payload)
      .eq('id', tableId)
      .eq('store_id', input.storeId)
      .select('*')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Mesa no encontrada');

    await createAuditLog({
      entityType: 'restaurant_table',
      entityId: tableId,
      action: 'restaurant_table.updated',
      description: `Mesa actualizada: ${data.name} (${data.zone})`,
      userId: input.actorUserId,
      storeId: input.storeId,
      ipAddress: input.ipAddress,
    });

    return data;
  }

  async deleteTable(tableId: string, storeId: string, actorUserId?: string, ipAddress?: string) {
    const { data: openOrder } = await this.client
      .from('restaurant_orders')
      .select('id')
      .eq('table_id', tableId)
      .eq('store_id', storeId)
      .in('status', ['OPEN', 'BILL_REQUESTED'])
      .maybeSingle();

    if (openOrder) {
      throw ApiError.badRequest('No puedes eliminar una mesa que tiene un pedido abierto');
    }

    const { data, error } = await this.client
      .from('restaurant_tables')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', tableId)
      .eq('store_id', storeId)
      .select('name')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Mesa no encontrada');

    await createAuditLog({
      entityType: 'restaurant_table',
      entityId: tableId,
      action: 'restaurant_table.deleted',
      description: `Mesa eliminada: ${data.name}`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });

    return { deleted: true };
  }

  /**
   * Guarda o actualiza la cuenta abierta de una mesa.
   * Si el listado de ítems queda vacío, libera la mesa automáticamente.
   */
  async upsertTableOrder(
    tableId: string,
    input: {
      storeId: string;
      items: RestaurantOrderItem[];
      customerId?: string | null;
      customerName?: string | null;
      notes?: string | null;
      status?: 'OPEN' | 'BILL_REQUESTED';
      actorUserId: string;
      actorName?: string;
      ipAddress?: string;
    }
  ) {
    const { data: table, error: tableErr } = await this.client
      .from('restaurant_tables')
      .select('*')
      .eq('id', tableId)
      .eq('store_id', input.storeId)
      .eq('is_active', true)
      .maybeSingle();
    throwIfError(tableErr);
    if (!table) throw ApiError.notFound('Mesa no encontrada');

    const { data: existingOrder } = await this.client
      .from('restaurant_orders')
      .select('*')
      .eq('table_id', tableId)
      .eq('store_id', input.storeId)
      .in('status', ['OPEN', 'BILL_REQUESTED'])
      .maybeSingle();

    const items = Array.isArray(input.items) ? input.items : [];
    const nowIso = new Date().toISOString();

    // Si no quedan ítems, cancelar orden abierta y liberar mesa
    if (items.length === 0) {
      if (existingOrder) {
        await this.client
          .from('restaurant_orders')
          .update({
            status: 'CANCELLED',
            items: [],
            subtotal: 0,
            closed_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', existingOrder.id);
      }

      await this.client
        .from('restaurant_tables')
        .update({ status: 'AVAILABLE', updated_at: nowIso })
        .eq('id', tableId);

      return { tableId, status: 'AVAILABLE', order: null };
    }

    const subtotal = items.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 0), 0);
    const nextOrderStatus = input.status ?? (existingOrder?.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'OPEN');
    const nextTableStatus: TableStatus = nextOrderStatus === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'OCCUPIED';

    let waiterName = input.actorName || existingOrder?.waiter_name || null;
    if (!waiterName && input.actorUserId) {
      const { data: actor } = await this.client
        .from('users')
        .select('full_name')
        .eq('id', input.actorUserId)
        .maybeSingle();
      waiterName = actor?.full_name || 'Personal';
    }

    let savedOrder: any;
    if (existingOrder) {
      const { data, error } = await this.client
        .from('restaurant_orders')
        .update({
          items,
          subtotal,
          customer_id: input.customerId ?? existingOrder.customer_id ?? null,
          customer_name: input.customerName !== undefined ? input.customerName : existingOrder.customer_name,
          notes: input.notes !== undefined ? input.notes : existingOrder.notes,
          status: nextOrderStatus,
          updated_at: nowIso,
        })
        .eq('id', existingOrder.id)
        .select('*')
        .single();
      throwIfError(error);
      savedOrder = data;
    } else {
      const orderId = generateId();
      const { data, error } = await this.client
        .from('restaurant_orders')
        .insert({
          id: orderId,
          store_id: input.storeId,
          table_id: tableId,
          waiter_user_id: input.actorUserId,
          waiter_name: waiterName,
          customer_id: input.customerId ?? null,
          customer_name: input.customerName ?? null,
          notes: input.notes ?? null,
          status: nextOrderStatus,
          items,
          subtotal,
          opened_at: nowIso,
          updated_at: nowIso,
        })
        .select('*')
        .single();
      throwIfError(error);
      savedOrder = data;
    }

    await this.client
      .from('restaurant_tables')
      .update({ status: nextTableStatus, updated_at: nowIso })
      .eq('id', tableId);

    await createAuditLog({
      entityType: 'restaurant_order',
      entityId: savedOrder.id,
      action: existingOrder ? 'restaurant_order.updated' : 'restaurant_order.opened',
      description: `${table.name}: pedido ${existingOrder ? 'actualizado' : 'abierto'} (${items.length} ítems · $${Math.round(subtotal).toLocaleString('es-CO')})`,
      userId: input.actorUserId,
      storeId: input.storeId,
      ipAddress: input.ipAddress,
      metadata: { tableId, tableName: table.name, itemsCount: items.length, subtotal, status: nextOrderStatus },
    });

    return { tableId, status: nextTableStatus, order: mapOrder(savedOrder) };
  }

  /**
   * Cierra la cuenta abierta de una mesa (por pago completado o cancelación) y la libera.
   */
  async closeTableOrder(
    tableId: string,
    input: {
      storeId: string;
      saleId?: string | null;
      cancel?: boolean;
      actorUserId: string;
      ipAddress?: string;
    }
  ) {
    const { data: table } = await this.client
      .from('restaurant_tables')
      .select('name')
      .eq('id', tableId)
      .eq('store_id', input.storeId)
      .maybeSingle();

    const { data: existingOrder } = await this.client
      .from('restaurant_orders')
      .select('*')
      .eq('table_id', tableId)
      .eq('store_id', input.storeId)
      .in('status', ['OPEN', 'BILL_REQUESTED'])
      .maybeSingle();

    const nowIso = new Date().toISOString();

    if (existingOrder) {
      await this.client
        .from('restaurant_orders')
        .update({
          status: input.cancel ? 'CANCELLED' : 'PAID',
          sale_id: input.saleId ?? null,
          closed_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', existingOrder.id);

      if (input.cancel) {
        await createAuditLog({
          entityType: 'restaurant_order',
          entityId: existingOrder.id,
          action: 'restaurant_order.cancelled',
          description: `${table?.name || 'Mesa'}: pedido cancelado y mesa liberada`,
          userId: input.actorUserId,
          storeId: input.storeId,
          severity: 'critical',
          ipAddress: input.ipAddress,
          metadata: { tableId, subtotal: existingOrder.subtotal },
        });
      }
    }

    await this.client
      .from('restaurant_tables')
      .update({ status: 'AVAILABLE', updated_at: nowIso })
      .eq('id', tableId)
      .eq('store_id', input.storeId);

    return { closed: true, tableId };
  }

  /**
   * Mueve un pedido abierto de una mesa origen a una mesa destino disponible.
   */
  async moveOrderToTable(
    sourceTableId: string,
    targetTableId: string,
    input: { storeId: string; actorUserId: string; ipAddress?: string }
  ) {
    if (sourceTableId === targetTableId) {
      throw ApiError.badRequest('La mesa destino debe ser diferente a la mesa actual');
    }

    const { data: sourceOrder } = await this.client
      .from('restaurant_orders')
      .select('*')
      .eq('table_id', sourceTableId)
      .eq('store_id', input.storeId)
      .in('status', ['OPEN', 'BILL_REQUESTED'])
      .maybeSingle();

    if (!sourceOrder) {
      throw ApiError.notFound('No hay pedido abierto en la mesa origen');
    }

    const { data: targetOccupied } = await this.client
      .from('restaurant_orders')
      .select('id')
      .eq('table_id', targetTableId)
      .eq('store_id', input.storeId)
      .in('status', ['OPEN', 'BILL_REQUESTED'])
      .maybeSingle();

    if (targetOccupied) {
      throw ApiError.badRequest('La mesa destino ya tiene un pedido activo');
    }

    const nowIso = new Date().toISOString();
    const targetStatus: TableStatus =
      sourceOrder.status === 'BILL_REQUESTED' ? 'BILL_REQUESTED' : 'OCCUPIED';

    await this.client
      .from('restaurant_orders')
      .update({ table_id: targetTableId, updated_at: nowIso })
      .eq('id', sourceOrder.id);

    await this.client
      .from('restaurant_tables')
      .update({ status: 'AVAILABLE', updated_at: nowIso })
      .eq('id', sourceTableId);

    await this.client
      .from('restaurant_tables')
      .update({ status: targetStatus, updated_at: nowIso })
      .eq('id', targetTableId);

    await createAuditLog({
      entityType: 'restaurant_order',
      entityId: sourceOrder.id,
      action: 'restaurant_order.moved',
      description: `Pedido movido de mesa ${sourceTableId} a mesa ${targetTableId}`,
      userId: input.actorUserId,
      storeId: input.storeId,
      severity: 'warning',
      ipAddress: input.ipAddress,
      metadata: { sourceTableId, targetTableId, subtotal: sourceOrder.subtotal },
    });

    return { moved: true, orderId: sourceOrder.id, sourceTableId, targetTableId };
  }

  /** Obtiene los usuarios y productos asignados a una mesa. */
  async getTableAssignments(tableId: string, storeId: string) {
    const [{ data: users }, { data: products }] = await Promise.all([
      this.client
        .from('table_user_assignments')
        .select('user_id')
        .eq('store_id', storeId)
        .eq('table_id', tableId),
      this.client
        .from('table_product_assignments')
        .select('product_id')
        .eq('store_id', storeId)
        .eq('table_id', tableId),
    ]);

    return {
      tableId,
      userIds: (users ?? []).map((u: any) => u.user_id as string),
      productIds: (products ?? []).map((p: any) => p.product_id as string),
    };
  }

  /** Actualiza las asignaciones de usuarios y/o productos para una mesa (con auditoría). */
  async setTableAssignments(
    tableId: string,
    input: {
      storeId: string;
      userIds?: string[];
      productIds?: string[];
      actorUserId: string;
      ipAddress?: string;
    }
  ) {
    if (input.userIds !== undefined) {
      await this.client
        .from('table_user_assignments')
        .delete()
        .eq('store_id', input.storeId)
        .eq('table_id', tableId);

      if (input.userIds.length > 0) {
        await this.client.from('table_user_assignments').insert(
          input.userIds.map((userId) => ({
            id: generateId(),
            store_id: input.storeId,
            user_id: userId,
            table_id: tableId,
          }))
        );
      }
    }

    if (input.productIds !== undefined) {
      await this.client
        .from('table_product_assignments')
        .delete()
        .eq('store_id', input.storeId)
        .eq('table_id', tableId);

      if (input.productIds.length > 0) {
        await this.client.from('table_product_assignments').insert(
          input.productIds.map((productId) => ({
            id: generateId(),
            store_id: input.storeId,
            product_id: productId,
            table_id: tableId,
          }))
        );
      }
    }

    await createAuditLog({
      entityType: 'restaurant_table',
      entityId: tableId,
      action: 'restaurant_table.assignments_updated',
      description: `Asignaciones de mesa actualizadas (${input.userIds?.length ?? 0} usuarios, ${input.productIds?.length ?? 0} productos)`,
      userId: input.actorUserId,
      storeId: input.storeId,
      severity: 'info',
      ipAddress: input.ipAddress,
    });

    return this.getTableAssignments(tableId, input.storeId);
  }
}
