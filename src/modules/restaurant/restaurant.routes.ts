import { Router } from 'express';
import { RestaurantService } from './restaurant.service';
import { requireAuth, authorize, requireActiveSubscription } from '@shared/middlewares/auth.middleware';
import { ALL_ADMINS, ALL_BUSINESS_ROLES } from '@shared/utils/roles';
import { ApiError } from '@shared/errors/ApiError';

const restaurantRouter: Router = Router();
const restaurantService = new RestaurantService();

restaurantRouter.use(requireAuth, authorize(...ALL_BUSINESS_ROLES, 'Administrador'));

/**
 * GET /api/restaurant/tables
 * Lista todas las mesas del establecimiento con su pedido abierto actual.
 */
restaurantRouter.get('/tables', async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('No tienes un establecimiento asignado');
    const data = await restaurantService.listTables(storeId);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/restaurant/tables
 * Crea una nueva mesa o canal (solo administradores).
 */
restaurantRouter.post(
  '/tables',
  authorize(...ALL_ADMINS, 'Administrador'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const storeId = req.user?.storeId;
      if (!storeId) throw ApiError.forbidden('No tienes un establecimiento asignado');
      const data = await restaurantService.createTable({
        storeId,
        name: req.body.name,
        zone: req.body.zone,
        capacity: req.body.capacity,
        sortOrder: req.body.sortOrder,
        actorUserId: req.user?.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/restaurant/tables/:id
 * Edita nombre, zona o capacidad de una mesa (solo administradores).
 */
restaurantRouter.put(
  '/tables/:id',
  authorize(...ALL_ADMINS, 'Administrador'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const storeId = req.user?.storeId;
      if (!storeId) throw ApiError.forbidden('No tienes un establecimiento asignado');
      const data = await restaurantService.updateTable(req.params.id as string, {
        storeId,
        name: req.body.name,
        zone: req.body.zone,
        capacity: req.body.capacity,
        sortOrder: req.body.sortOrder,
        actorUserId: req.user?.id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /api/restaurant/tables/:id
 * Desactiva/elimina una mesa disponible (solo administradores).
 */
restaurantRouter.delete(
  '/tables/:id',
  authorize(...ALL_ADMINS, 'Administrador'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const storeId = req.user?.storeId;
      if (!storeId) throw ApiError.forbidden('No tienes un establecimiento asignado');
      const data = await restaurantService.deleteTable(
        req.params.id as string,
        storeId,
        req.user?.id,
        req.ip
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PUT /api/restaurant/tables/:id/order
 * Crea o actualiza el pedido abierto de una mesa (agregar/quitar platos, pedir cuenta).
 */
restaurantRouter.put('/tables/:id/order', requireActiveSubscription, async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('No tienes un establecimiento asignado');
    const data = await restaurantService.upsertTableOrder(req.params.id as string, {
      storeId,
      items: req.body.items ?? [],
      customerId: req.body.customerId,
      customerName: req.body.customerName,
      notes: req.body.notes,
      status: req.body.status,
      actorUserId: req.user!.id,
      ipAddress: req.ip,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/restaurant/tables/:id/close
 * Cierra el pedido de una mesa al cobrar o cancelar y la libera.
 */
restaurantRouter.post('/tables/:id/close', requireActiveSubscription, async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('No tienes un establecimiento asignado');
    const data = await restaurantService.closeTableOrder(req.params.id as string, {
      storeId,
      saleId: req.body.saleId,
      cancel: Boolean(req.body.cancel),
      actorUserId: req.user!.id,
      ipAddress: req.ip,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export { restaurantRouter };
