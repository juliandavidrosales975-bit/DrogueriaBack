import { getSupabaseClient, throwIfError } from '@core/database/connection';
import { generateId } from '@shared/utils/cuid';

export type StoreType = 'PHARMACY' | 'STORE' | 'RESTAURANT';
export type SubscriptionStatus = 'TRIAL' | 'ACTIVE' | 'EXPIRED' | 'SUSPENDED';

export type Store = {
  id: string;
  name: string;
  nit: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  type: StoreType;
  parentStoreId: string | null;
  branchName: string | null;
  isActive: boolean;
  hasReservations: boolean;
  subscriptionStatus: SubscriptionStatus;
  trialDays: number;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  daysRemaining: number | null;
  isTrialExpired: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CreateStoreInput = {
  name: string;
  nit?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  type?: StoreType;
  parentStoreId?: string | null;
  branchName?: string | null;
  cloneCatalog?: boolean;
  hasReservations?: boolean;
  subscriptionStatus?: SubscriptionStatus;
  trialDays?: number;
  trialEndsAt?: string | null;
};

export type UpdateStoreInput = Partial<CreateStoreInput> & { isActive?: boolean };

const computeTrialInfo = (status: SubscriptionStatus, trialEndsAt: string | null) => {
  if (status === 'ACTIVE') {
    return { isTrialExpired: false, daysRemaining: null };
  }
  if (status === 'EXPIRED' || status === 'SUSPENDED') {
    return { isTrialExpired: true, daysRemaining: 0 };
  }
  // status === 'TRIAL'
  if (!trialEndsAt) {
    return { isTrialExpired: false, daysRemaining: null };
  }
  const diffMs = new Date(trialEndsAt).getTime() - Date.now();
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const isTrialExpired = diffMs <= 0;
  return { isTrialExpired, daysRemaining };
};

const mapStore = (row: any): Store => {
  const status: SubscriptionStatus = row.subscription_status ?? 'TRIAL';
  const trialEndsAt = row.trial_ends_at ?? null;
  const { isTrialExpired, daysRemaining } = computeTrialInfo(status, trialEndsAt);

  return {
    id: row.id,
    name: row.name,
    nit: row.nit,
    address: row.address,
    phone: row.phone,
    email: row.email,
    type: (row.type as StoreType) ?? 'PHARMACY',
    parentStoreId: row.parent_store_id ?? null,
    branchName: row.branch_name ?? null,
    isActive: row.is_active,
    hasReservations: Boolean(row.has_reservations),
    subscriptionStatus: status,
    trialDays: row.trial_days ?? 15,
    trialStartedAt: row.trial_started_at ?? null,
    trialEndsAt,
    daysRemaining,
    isTrialExpired,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export class StoresRepository {
  private get client(): any {
    return getSupabaseClient();
  }

  async findAll(): Promise<Store[]> {
    const { data, error } = await this.client
      .from('stores')
      .select('*')
      .order('name', { ascending: true });
    throwIfError(error);
    return (data ?? []).map(mapStore);
  }

  async findById(id: string): Promise<Store | null> {
    const { data, error } = await this.client
      .from('stores')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    throwIfError(error);
    return data ? mapStore(data) : null;
  }

  async create(input: CreateStoreInput): Promise<Store> {
    const id = generateId();
    const trialDays = input.trialDays !== undefined ? Number(input.trialDays) : 15;
    const subscriptionStatus = input.subscriptionStatus ?? 'TRIAL';
    
    let trialEndsAt: string | null = null;
    if (subscriptionStatus === 'TRIAL') {
      if (input.trialEndsAt) {
        trialEndsAt = new Date(input.trialEndsAt).toISOString();
      } else {
        const d = new Date();
        d.setDate(d.getDate() + trialDays);
        trialEndsAt = d.toISOString();
      }
    }

    const { data, error } = await this.client
      .from('stores')
      .insert({
        id,
        name: input.name,
        nit: input.nit ?? null,
        address: input.address ?? null,
        phone: input.phone ?? null,
        email: input.email ?? null,
        type: input.type ?? 'PHARMACY',
        parent_store_id: input.parentStoreId ?? null,
        branch_name: input.branchName ?? null,
        has_reservations: input.hasReservations ?? false,
        is_active: true,
        subscription_status: subscriptionStatus,
        trial_days: trialDays,
        trial_started_at: new Date().toISOString(),
        trial_ends_at: trialEndsAt,
      })
      .select('*')
      .single();
    throwIfError(error);
    return mapStore(data);
  }

  async update(id: string, input: UpdateStoreInput): Promise<Store> {
    const payload: any = { updated_at: new Date().toISOString() };
    if (input.name !== undefined) payload.name = input.name;
    if (input.nit !== undefined) payload.nit = input.nit;
    if (input.address !== undefined) payload.address = input.address;
    if (input.phone !== undefined) payload.phone = input.phone;
    if (input.email !== undefined) payload.email = input.email;
    if (input.type !== undefined) payload.type = input.type;
    if (input.parentStoreId !== undefined) payload.parent_store_id = input.parentStoreId;
    if (input.branchName !== undefined) payload.branch_name = input.branchName;
    if (input.isActive !== undefined) payload.is_active = input.isActive;
    if (input.hasReservations !== undefined) payload.has_reservations = input.hasReservations;

    if (input.subscriptionStatus !== undefined) {
      payload.subscription_status = input.subscriptionStatus;
      if (input.subscriptionStatus === 'ACTIVE') {
        payload.trial_ends_at = null;
      }
    }

    if (input.trialDays !== undefined) {
      const days = Number(input.trialDays);
      payload.trial_days = days;
      // Si se asignan días y no es ACTIVE, recalcular fecha de vencimiento a partir de hoy
      if (input.subscriptionStatus !== 'ACTIVE' && input.trialEndsAt === undefined) {
        const d = new Date();
        d.setDate(d.getDate() + days);
        payload.trial_ends_at = d.toISOString();
      }
    }

    if (input.trialEndsAt !== undefined) {
      payload.trial_ends_at = input.trialEndsAt ? new Date(input.trialEndsAt).toISOString() : null;
    }

    const { data, error } = await this.client
      .from('stores')
      .update(payload)
      .eq('id', id)
      .select('*')
      .single();
    throwIfError(error);
    return mapStore(data);
  }

  async delete(id: string): Promise<void> {
    const { error } = await this.client.from('stores').delete().eq('id', id);
    throwIfError(error);
  }

  /**
   * Retorna el establecimiento principal y todas sus sedes hijas activas.
   */
  async findChainByMainStoreId(mainStoreId: string): Promise<Store[]> {
    const { data, error } = await this.client
      .from('stores')
      .select('*')
      .or(`id.eq.${mainStoreId},parent_store_id.eq.${mainStoreId}`)
      .eq('is_active', true)
      .order('parent_store_id', { ascending: true, nullsFirst: true })
      .order('name', { ascending: true });
    throwIfError(error);
    return (data ?? []).map(mapStore);
  }

  /**
   * Clona categorías, productos y presentaciones desde la sede principal hacia una nueva sede.
   */
  async cloneCatalogFromStore(
    sourceStoreId: string,
    targetStoreId: string,
    targetStoreType: StoreType
  ): Promise<{ categoriesCloned: number; productsCloned: number }> {
    // 1. Clonar categorías
    const { data: sourceCategories, error: catErr } = await this.client
      .from('categories')
      .select('*')
      .eq('store_id', sourceStoreId);
    throwIfError(catErr);

    const categoryIdMap = new Map<string, string>();
    const newCategories = (sourceCategories ?? []).map((c: any) => {
      const newId = generateId();
      categoryIdMap.set(c.id, newId);
      return {
        id: newId,
        store_id: targetStoreId,
        name: c.name,
        description: c.description ?? null,
      };
    });

    if (newCategories.length > 0) {
      const { error: insertCatErr } = await this.client.from('categories').insert(newCategories);
      throwIfError(insertCatErr);
    }

    // 2. Clonar productos
    const { data: sourceProducts, error: prodErr } = await this.client
      .from('products')
      .select('*')
      .eq('store_id', sourceStoreId)
      .eq('is_active', true);
    throwIfError(prodErr);

    const productIdMap = new Map<string, string>();
    const defaultStock = targetStoreType === 'RESTAURANT' ? 999 : 0;

    const newProducts = (sourceProducts ?? []).map((p: any) => {
      const newId = generateId();
      productIdMap.set(p.id, newId);
      return {
        id: newId,
        store_id: targetStoreId,
        sku: p.sku,
        barcode: p.barcode ?? null,
        name: p.name,
        description: p.description ?? null,
        category_id: p.category_id ? (categoryIdMap.get(p.category_id) ?? null) : null,
        cost: p.cost ?? 0,
        price: p.price ?? 0,
        stock: defaultStock,
        min_stock: p.min_stock ?? 0,
        is_active: true,
      };
    });

    if (newProducts.length > 0) {
      const { error: insertProdErr } = await this.client.from('products').insert(newProducts);
      throwIfError(insertProdErr);
    }

    // 3. Clonar presentaciones (product_units)
    const { data: sourceUnits, error: unitsErr } = await this.client
      .from('product_units')
      .select('*')
      .eq('store_id', sourceStoreId);
    throwIfError(unitsErr);

    const newUnits = (sourceUnits ?? [])
      .filter((u: any) => productIdMap.has(u.product_id))
      .map((u: any) => ({
        id: generateId(),
        store_id: targetStoreId,
        product_id: productIdMap.get(u.product_id)!,
        name: u.name,
        factor: u.factor,
        cost: u.cost ?? 0,
        price: u.price ?? 0,
        barcode: u.barcode ?? null,
      }));

    if (newUnits.length > 0) {
      const { error: insertUnitsErr } = await this.client.from('product_units').insert(newUnits);
      throwIfError(insertUnitsErr);
    }

    return {
      categoriesCloned: newCategories.length,
      productsCloned: newProducts.length,
    };
  }
}
