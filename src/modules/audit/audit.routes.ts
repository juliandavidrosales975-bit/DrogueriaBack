import { Router } from 'express';
import { AuditService } from './audit.service';
import { requireAuth, authorize } from '@shared/middlewares/auth.middleware';
import { SYSTEM_ADMINS, SUPER_ADMIN } from '@shared/utils/roles';
import type { AuditSeverity } from '@core/realtime/socket';

const auditRouter: Router = Router();
const auditService = new AuditService();

// Solo administradores (Super Admin, Admin de Droguería, Admin de Tienda y legacy Administrador)
auditRouter.use(requireAuth, authorize(...SYSTEM_ADMINS, 'Administrador'));

/**
 * GET /api/audit
 * Lista registros de auditoría filtrados y paginados (aislados por store_id).
 */
auditRouter.get('/', async (req, res, next) => {
  try {
    const isSuperAdmin = req.user?.role === SUPER_ADMIN;
    const storeId = isSuperAdmin
      ? ((req.query.storeId as string | undefined) || null)
      : req.user?.storeId;

    const severityParam = req.query.severity as string | undefined;
    const severity: AuditSeverity | undefined =
      severityParam === 'info' || severityParam === 'warning' || severityParam === 'critical'
        ? severityParam
        : undefined;

    const data = await auditService.list({
      storeId,
      entityType: (req.query.entityType as string) || undefined,
      entityId: (req.query.entityId as string) || undefined,
      action: (req.query.action as string) || undefined,
      userId: (req.query.userId as string) || undefined,
      severity,
      onlyOperators: req.query.onlyOperators === 'true',
      search: (req.query.search as string) || undefined,
      from: (req.query.from as string) || undefined,
      to: (req.query.to as string) || undefined,
      page: req.query.page ? parseInt(req.query.page as string, 10) : 1,
      limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 50,
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/audit/users
 * Lista los usuarios del establecimiento para poblar el filtro de auditoría.
 */
auditRouter.get('/users', async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) {
      res.json({ success: true, data: [] });
      return;
    }
    const data = await auditService.listStoreUsers(storeId);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/audit/notifications
 * Lista las notificaciones de auditoría del administrador autenticado.
 */
auditRouter.get('/notifications', async (req, res, next) => {
  try {
    const severityParam = req.query.severity as string | undefined;
    const severity: AuditSeverity | undefined =
      severityParam === 'info' || severityParam === 'warning' || severityParam === 'critical'
        ? severityParam
        : undefined;

    const data = await auditService.listNotifications({
      recipientUserId: req.user!.id,
      unreadOnly: req.query.unreadOnly === 'true',
      severity,
      limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 30,
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/audit/notifications/unread-count
 * Retorna el conteo rápido de notificaciones no leídas.
 */
auditRouter.get('/notifications/unread-count', async (req, res, next) => {
  try {
    const unreadCount = await auditService.getUnreadCount(req.user!.id);
    res.json({ success: true, data: { unreadCount } });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/audit/notifications/read-all
 * Marca todas las notificaciones del administrador como leídas.
 */
auditRouter.patch('/notifications/read-all', async (req, res, next) => {
  try {
    const data = await auditService.markAllAsRead(req.user!.id);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/audit/notifications/:id/read
 * Marca una notificación específica como leída.
 */
auditRouter.patch('/notifications/:id/read', async (req, res, next) => {
  try {
    const data = await auditService.markAsRead(req.params.id as string, req.user!.id);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/audit/:entityType/:entityId
 * Historial de auditoría de una entidad específica (aislado por tienda).
 */
auditRouter.get('/:entityType/:entityId', async (req, res, next) => {
  try {
    const isSuperAdmin = req.user?.role === SUPER_ADMIN;
    const data = await auditService.getByEntity(
      req.params.entityType as string,
      req.params.entityId as string,
      isSuperAdmin ? null : req.user?.storeId
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export { auditRouter };
