import { Router } from 'express';
import { factusService } from './factus.service';
import { requireAuth, requireActiveSubscription } from '@shared/middlewares/auth.middleware';
import { requirePermission } from '@shared/middlewares/permission.middleware';
import { ApiError } from '@shared/errors/ApiError';

const factusRouter: Router = Router();

factusRouter.use(requireAuth);

/** GET /api/factus/numbering-ranges — Rangos de numeración configurados en Factus */
factusRouter.get('/numbering-ranges', async (_req, res, next) => {
  try {
    const data = await factusService.getNumberingRanges();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** POST /api/factus/sales/:saleId/emit — Emitir factura electrónica DIAN para una venta */
factusRouter.post(
  '/sales/:saleId/emit',
  requirePermission('invoices', 'create_pay'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const storeId = req.user?.storeId;
      if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
      const data = await factusService.emitInvoiceForSale({
        saleId: req.params.saleId as string,
        storeId,
        actorUserId: req.user!.id,
        sendEmail: Boolean(req.body?.sendEmail),
        operationType: req.body?.operationType === '12' ? '12' : '10',
        taxRate: req.body?.taxRate !== undefined ? Number(req.body.taxRate) : 0,
        ipAddress: req.ip,
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/factus/sales/:saleId/retry — Reintentar emisión (idempotente) */
factusRouter.post(
  '/sales/:saleId/retry',
  requirePermission('invoices', 'create_pay'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const storeId = req.user?.storeId;
      if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
      const data = await factusService.retryInvoiceForSale({
        saleId: req.params.saleId as string,
        storeId,
        actorUserId: req.user!.id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/factus/sales/:saleId/credit-note — Emitir Nota Crédito (anulación DIAN) */
factusRouter.post(
  '/sales/:saleId/credit-note',
  requirePermission('invoices', 'void'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const storeId = req.user?.storeId;
      if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
      const data = await factusService.emitCreditNoteForSale({
        saleId: req.params.saleId as string,
        storeId,
        reason: req.body?.reason,
        actorUserId: req.user!.id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

/** GET /api/factus/bills/:number/show — Consultar factura en Factus */
factusRouter.get('/bills/:number/show', async (req, res, next) => {
  try {
    const data = await factusService.showBill(req.params.number as string);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** GET /api/factus/bills/:number/pdf — Descargar PDF (base64 devuelto por Factus) */
factusRouter.get('/bills/:number/pdf', async (req, res, next) => {
  try {
    const data = await factusService.downloadBillPdf(req.params.number as string);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

/** GET /api/factus/bills/:number/xml — Descargar XML (base64 devuelto por Factus) */
factusRouter.get('/bills/:number/xml', async (req, res, next) => {
  try {
    const data = await factusService.downloadBillXml(req.params.number as string);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export { factusRouter };
