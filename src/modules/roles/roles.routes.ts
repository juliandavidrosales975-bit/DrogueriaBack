import { Router } from 'express';
import { RolesService } from './roles.service';
import { requireAuth } from '@shared/middlewares/auth.middleware';
import { requirePermission } from '@shared/middlewares/permission.middleware';

const rolesRouter: Router = Router();
const rolesService = new RolesService();

rolesRouter.use(requireAuth);

/** GET /api/roles/catalog — Catálogo completo de módulos y acciones */
rolesRouter.get('/catalog', (_req, res) => {
  res.json({ success: true, data: rolesService.getCatalog() });
});

/** GET /api/roles/my-permissions — Permisos efectivos del usuario autenticado */
rolesRouter.get('/my-permissions', async (req, res, next) => {
  try {
    const data = await rolesService.getMyPermissions(
      req.user!.id,
      req.user!.role,
      req.user!.storeId
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** GET /api/roles — Lista roles del sistema (filtrados por tipo de negocio) y personalizados */
rolesRouter.get('/', requirePermission('admin', 'roles'), async (req, res, next) => {
  try {
    const data = await rolesService.listRoles(req.user?.storeId, req.user?.storeType);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** POST /api/roles — Crea un rol personalizado con matriz de permisos */
rolesRouter.post('/', requirePermission('admin', 'roles'), async (req, res, next) => {
  try {
    const data = await rolesService.createRole({
      storeId: req.user?.storeId ?? null,
      name: req.body.name,
      description: req.body.description,
      permissions: req.body.permissions ?? {},
      reason: req.body.reason,
      actorUserId: req.user!.id,
      ipAddress: req.ip,
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** PUT /api/roles/:id — Actualiza rol y su matriz de permisos */
rolesRouter.put('/:id', requirePermission('admin', 'roles'), async (req, res, next) => {
  try {
    const data = await rolesService.updateRole(req.params.id as string, {
      storeId: req.user?.storeId ?? null,
      name: req.body.name,
      description: req.body.description,
      permissions: req.body.permissions,
      reason: req.body.reason,
      actorUserId: req.user!.id,
      ipAddress: req.ip,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** DELETE /api/roles/:id — Elimina un rol personalizado sin usuarios */
rolesRouter.delete('/:id', requirePermission('admin', 'roles'), async (req, res, next) => {
  try {
    const data = await rolesService.deleteRole(
      req.params.id as string,
      req.user?.storeId ?? null,
      req.user!.id,
      req.ip
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export { rolesRouter };
