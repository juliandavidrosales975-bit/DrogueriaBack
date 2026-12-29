import { StoresRepository, CreateStoreInput, UpdateStoreInput, SubscriptionStatus } from './stores.repository';
import { ApiError } from '@shared/errors/ApiError';
import { getSupabaseClient } from '@core/database/connection';

export class StoresService {
  private storesRepo = new StoresRepository();

  async list() {
    return this.storesRepo.findAll();
  }

  async getById(id: string) {
    const store = await this.storesRepo.findById(id);
    if (!store) throw ApiError.notFound('Establecimiento no encontrado');
    return store;
  }

  async create(input: CreateStoreInput) {
    if (!input.name?.trim()) throw ApiError.badRequest('El nombre del establecimiento es obligatorio');

    let payload: CreateStoreInput = { ...input };

    // Si es una sede hija, heredar configuración base del establecimiento principal
    if (input.parentStoreId) {
      const parent = await this.storesRepo.findById(input.parentStoreId);
      if (!parent) throw ApiError.notFound('Establecimiento principal no encontrado');
      if (parent.parentStoreId) {
        throw ApiError.badRequest('No se puede crear una sede debajo de otra sede. Selecciona el establecimiento principal.');
      }

      payload = {
        ...payload,
        type: input.type ?? parent.type,
        nit: input.nit !== undefined ? input.nit : parent.nit,
        hasReservations: input.hasReservations !== undefined ? input.hasReservations : parent.hasReservations,
        subscriptionStatus: input.subscriptionStatus ?? parent.subscriptionStatus,
        trialDays: input.trialDays !== undefined ? input.trialDays : parent.trialDays,
        trialEndsAt: input.trialEndsAt !== undefined ? input.trialEndsAt : parent.trialEndsAt,
      };
    }

    const created = await this.storesRepo.create(payload);

    if (input.parentStoreId && input.cloneCatalog) {
      await this.storesRepo.cloneCatalogFromStore(input.parentStoreId, created.id, created.type);
    }

    return created;
  }

  /**
   * Lista las sedes a las que tiene acceso un administrador de establecimiento.
   * Si pertenece al establecimiento principal, ve la sede principal + todas sus sedes hijas.
   */
  async listAccessibleBranchesForUser(userId: string) {
    const client = getSupabaseClient() as any;
    const { data: userRow } = await client
      .from('users')
      .select('store_id')
      .eq('id', userId)
      .maybeSingle();

    const homeStoreId = userRow?.store_id as string | null;
    if (!homeStoreId) return [];

    const homeStore = await this.storesRepo.findById(homeStoreId);
    if (!homeStore) return [];

    if (!homeStore.parentStoreId) {
      return this.storesRepo.findChainByMainStoreId(homeStore.id);
    }

    return [homeStore];
  }

  async update(id: string, input: UpdateStoreInput) {
    await this.getById(id);
    return this.storesRepo.update(id, input);
  }

  async extendTrial(id: string, additionalDays: number) {
    if (!additionalDays || additionalDays <= 0) {
      throw ApiError.badRequest('La cantidad de días a extender debe ser mayor a 0');
    }
    const store = await this.getById(id);

    // Calcular nueva fecha de vencimiento: a partir de hoy o a partir de la fecha actual si aún no vence
    let baseDate = new Date();
    if (store.trialEndsAt && new Date(store.trialEndsAt) > baseDate) {
      baseDate = new Date(store.trialEndsAt);
    }
    baseDate.setDate(baseDate.getDate() + additionalDays);

    return this.storesRepo.update(id, {
      subscriptionStatus: 'TRIAL',
      trialEndsAt: baseDate.toISOString(),
    });
  }

  async updateSubscription(id: string, input: { subscriptionStatus?: SubscriptionStatus; trialDays?: number; trialEndsAt?: string | null }) {
    await this.getById(id);
    return this.storesRepo.update(id, input);
  }

  async delete(id: string) {
    await this.getById(id);
    try {
      await this.storesRepo.delete(id);
    } catch (err: any) {
      if (err?.code === '23503') {
        throw ApiError.badRequest('No se puede eliminar el establecimiento porque tiene usuarios o datos asociados. Desactívalo en su lugar.');
      }
      throw err;
    }
  }
}
