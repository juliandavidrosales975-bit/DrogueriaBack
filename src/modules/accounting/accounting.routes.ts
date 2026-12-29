import { Router } from 'express';
import { AccountingService } from './accounting.service';
import { requireAuth, requireActiveSubscription } from '@shared/middlewares/auth.middleware';
import { requirePermission } from '@shared/middlewares/permission.middleware';
import { ApiError } from '@shared/errors/ApiError';

const accountingRouter: Router = Router();
const accountingService = new AccountingService();

accountingRouter.use(requireAuth);

// --- Tipos de gasto ---
accountingRouter.get('/expense-types', requirePermission('expenses', 'view'), async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
    const data = await accountingService.listExpenseTypes(storeId);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

accountingRouter.post(
  '/expense-types',
  requirePermission('expenses', 'types_create_edit'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.createExpenseType(
        req.user!.storeId!,
        req.body.name,
        req.user!.id,
        req.ip
      );
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

accountingRouter.put(
  '/expense-types/:id',
  requirePermission('expenses', 'types_create_edit'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.updateExpenseType(
        req.params.id as string,
        req.user!.storeId!,
        req.body.name,
        req.user!.id,
        req.ip
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

accountingRouter.delete(
  '/expense-types/:id',
  requirePermission('expenses', 'types_create_edit'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.deleteExpenseType(
        req.params.id as string,
        req.user!.storeId!,
        req.user!.id,
        req.ip
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

// --- Gastos ---
accountingRouter.get('/expenses', requirePermission('expenses', 'view'), async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
    const data = await accountingService.listExpenses(storeId, {
      from: (req.query.from as string) || undefined,
      to: (req.query.to as string) || undefined,
      expenseTypeId: (req.query.expenseTypeId as string) || undefined,
      supplierId: (req.query.supplierId as string) || undefined,
      cashRegisterId: (req.query.cashRegisterId as string) || undefined,
    });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

accountingRouter.post(
  '/expenses',
  requirePermission('expenses', 'create_edit'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.createExpense({
        ...req.body,
        storeId: req.user!.storeId!,
        actorUserId: req.user!.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

accountingRouter.put(
  '/expenses/:id',
  requirePermission('expenses', 'create_edit'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.updateExpense(
        req.params.id as string,
        req.user!.storeId!,
        req.body,
        req.user!.id,
        req.ip
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

accountingRouter.delete(
  '/expenses/:id',
  requirePermission('expenses', 'delete'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.deleteExpense(
        req.params.id as string,
        req.user!.storeId!,
        req.user!.id,
        req.ip
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

// --- Impuestos ---
accountingRouter.get('/taxes', async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
    const data = await accountingService.listTaxes(storeId);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

accountingRouter.post(
  '/taxes',
  requirePermission('catalog', 'taxes'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.createTax(
        req.user!.storeId!,
        req.body.name,
        Number(req.body.rate),
        req.user!.id,
        req.ip
      );
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

accountingRouter.delete(
  '/taxes/:id',
  requirePermission('catalog', 'taxes'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.deleteTax(
        req.params.id as string,
        req.user!.storeId!,
        req.user!.id,
        req.ip
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

// --- Créditos a clientes ---
accountingRouter.get('/credits', requirePermission('customers', 'view'), async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
    const includePaid = req.query.includePaid === 'true';
    const data = await accountingService.listCustomerCredits(storeId, includePaid);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

accountingRouter.post(
  '/credits/:id/payments',
  requirePermission('customers', 'credit_payment'),
  requireActiveSubscription,
  async (req, res, next) => {
    try {
      const data = await accountingService.registerCreditPayment({
        creditId: req.params.id as string,
        storeId: req.user!.storeId!,
        amount: Number(req.body.amount),
        paymentMethod: req.body.paymentMethod || 'CASH',
        note: req.body.note,
        actorUserId: req.user!.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

// --- Informes de Contabilidad (solo lectura) ---
accountingRouter.get('/reports/:type', requirePermission('reports', 'export_reports'), async (req, res, next) => {
  try {
    const storeId = req.user?.storeId;
    if (!storeId) throw ApiError.forbidden('Sin establecimiento asignado');
    const data = await accountingService.getReport(
      storeId,
      req.params.type as string,
      (req.query.from as string) || undefined,
      (req.query.to as string) || undefined
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

export { accountingRouter };
