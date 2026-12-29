import { Router } from 'express';
import { StoresService } from './stores.service';
import { requireAuth, authorize } from '@shared/middlewares/auth.middleware';
import { ALL_ADMINS, SUPER_ADMIN } from '@shared/utils/roles';

const storesRouter: Router = Router();
const storesService = new StoresService();

// GET /api/stores/my-branches — Sedes accesibles para el administrador del establecimiento
storesRouter.get(
  '/my-branches',
  requireAuth,
  authorize(...ALL_ADMINS, 'Administrador'),
  async (req, res, next) => {
    try {
      const data = await storesService.listAccessibleBranchesForUser(req.user!.id);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

storesRouter.use(requireAuth, authorize(SUPER_ADMIN));

// GET /api/stores — Listar todas las droguerías
storesRouter.get('/', async (_req, res, next) => {
  try {
    const data = await storesService.list();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// GET /api/stores/:id — Obtener droguería por ID
storesRouter.get('/:id', async (req, res, next) => {
  try {
    const data = await storesService.getById(req.params.id as string);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// POST /api/stores — Crear droguería
storesRouter.post('/', async (req, res, next) => {
  try {
    const data = await storesService.create(req.body);
    res.status(201).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// PUT /api/stores/:id — Actualizar droguería
storesRouter.put('/:id', async (req, res, next) => {
  try {
    const data = await storesService.update(req.params.id as string, req.body);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// POST /api/stores/:id/extend-trial — Extender días de prueba
storesRouter.post('/:id/extend-trial', async (req, res, next) => {
  try {
    const days = req.body?.days ? Number(req.body.days) : 15;
    const data = await storesService.extendTrial(req.params.id as string, days);
    res.json({ success: true, message: `Prueba extendida por ${days} días`, data });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/stores/:id/subscription — Cambiar estado de suscripción o vigencia
storesRouter.patch('/:id/subscription', async (req, res, next) => {
  try {
    const data = await storesService.updateSubscription(req.params.id as string, req.body);
    res.json({ success: true, message: 'Suscripción actualizada', data });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/stores/:id — Eliminar droguería
storesRouter.delete('/:id', async (req, res, next) => {
  try {
    await storesService.delete(req.params.id as string);
    res.json({ success: true, message: 'Droguería eliminada correctamente' });
  } catch (error) {
    next(error);
  }
});

export { storesRouter };
