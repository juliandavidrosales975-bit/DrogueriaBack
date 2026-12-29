import { getSupabaseClient, throwIfError } from '@core/database/connection';
import { ApiError } from '@shared/errors/ApiError';
import { createAuditLog } from '@shared/utils/audit';
import { generateId } from '@shared/utils/cuid';

const DEFAULT_EXPENSE_TYPES = ['Administrativos', 'Nómina', 'Otros'];
const DEFAULT_TAXES = [
  { name: 'IVA', rate: 19 },
  { name: 'INC', rate: 8 },
];

export class AccountingService {
  private get client() {
    return getSupabaseClient() as any;
  }

  // =============================================
  // 1. TIPOS DE GASTO
  // =============================================
  async listExpenseTypes(storeId: string) {
    let { data, error } = await this.client
      .from('expense_types')
      .select('*')
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .order('name', { ascending: true });
    throwIfError(error);

    if (!data || data.length === 0) {
      const seed = DEFAULT_EXPENSE_TYPES.map((name) => ({
        id: generateId(),
        store_id: storeId,
        name,
        is_default: true,
        is_active: true,
      }));
      const { data: inserted, error: seedErr } = await this.client
        .from('expense_types')
        .insert(seed)
        .select('*');
      throwIfError(seedErr);
      data = inserted ?? [];
    }

    return data.map((r: any) => ({
      id: r.id,
      name: r.name,
      isDefault: Boolean(r.is_default),
      createdAt: r.created_at,
    }));
  }

  async createExpenseType(storeId: string, name: string, actorUserId?: string, ipAddress?: string) {
    if (!name?.trim()) throw ApiError.badRequest('El nombre del tipo de gasto es obligatorio');
    const id = generateId();
    const { data, error } = await this.client
      .from('expense_types')
      .insert({
        id,
        store_id: storeId,
        name: name.trim(),
        is_default: false,
        is_active: true,
      })
      .select('*')
      .single();
    throwIfError(error);

    await createAuditLog({
      entityType: 'expense_type',
      entityId: id,
      action: 'expense_type.created',
      description: `Tipo de gasto creado: ${name.trim()}`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });

    return { id: data.id, name: data.name, isDefault: Boolean(data.is_default), createdAt: data.created_at };
  }

  async updateExpenseType(id: string, storeId: string, name: string, actorUserId?: string, ipAddress?: string) {
    if (!name?.trim()) throw ApiError.badRequest('El nombre es obligatorio');
    const { data, error } = await this.client
      .from('expense_types')
      .update({ name: name.trim(), updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('store_id', storeId)
      .select('*')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Tipo de gasto no encontrado');

    await createAuditLog({
      entityType: 'expense_type',
      entityId: id,
      action: 'expense_type.updated',
      description: `Tipo de gasto actualizado: ${name.trim()}`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });

    return { id: data.id, name: data.name, isDefault: Boolean(data.is_default), createdAt: data.created_at };
  }

  async deleteExpenseType(id: string, storeId: string, actorUserId?: string, ipAddress?: string) {
    const { data, error } = await this.client
      .from('expense_types')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('store_id', storeId)
      .select('name')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Tipo de gasto no encontrado');

    await createAuditLog({
      entityType: 'expense_type',
      entityId: id,
      action: 'expense_type.deleted',
      description: `Tipo de gasto eliminado: ${data.name}`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });
    return { deleted: true };
  }

  // =============================================
  // 2. GASTOS
  // =============================================
  async listExpenses(
    storeId: string,
    filters?: {
      from?: string;
      to?: string;
      expenseTypeId?: string;
      supplierId?: string;
      cashRegisterId?: string;
    }
  ) {
    let query = this.client
      .from('expenses')
      .select('*, expense_types(name), suppliers(business_name, tax_id, phone), users(full_name), cash_registers(id, status, opened_at)')
      .eq('store_id', storeId)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (filters?.from) query = query.gte('expense_date', filters.from);
    if (filters?.to) query = query.lte('expense_date', filters.to);
    if (filters?.expenseTypeId) query = query.eq('expense_type_id', filters.expenseTypeId);
    if (filters?.supplierId) query = query.eq('supplier_id', filters.supplierId);
    if (filters?.cashRegisterId) query = query.eq('cash_register_id', filters.cashRegisterId);

    const { data, error } = await query;
    throwIfError(error);

    return (data ?? []).map((r: any) => ({
      id: r.id,
      expenseDate: r.expense_date,
      createdAt: r.created_at,
      receiptNumber: r.receipt_number,
      expenseTypeId: r.expense_type_id,
      expenseTypeName: r.expense_types?.name ?? 'Sin tipo',
      supplierId: r.supplier_id,
      supplierName: r.suppliers?.business_name ?? 'Sin proveedor',
      supplierNit: r.suppliers?.tax_id ?? null,
      invoiceNumber: r.invoice_number ?? '',
      paymentMethod: r.payment_method,
      concept: r.concept,
      subtotal: Number(r.subtotal || 0),
      taxAmount: Number(r.tax_amount || 0),
      total: Number(r.total || 0),
      responsibleUserId: r.responsible_user_id,
      responsibleName: r.users?.full_name ?? 'Usuario',
      deductFromCashRegister: Boolean(r.deduct_from_cash_register),
      cashRegisterId: r.cash_register_id,
      cashRegisterLabel: r.cash_registers
        ? `Caja ${String(r.cash_registers.id).substring(0, 6).toUpperCase()} (${r.cash_registers.status === 'OPEN' ? 'Abierta' : 'Cerrada'})`
        : '—',
      notes: r.notes ?? '',
    }));
  }

  async createExpense(input: {
    storeId: string;
    expenseDate?: string;
    receiptNumber?: string;
    expenseTypeId?: string | null;
    supplierId?: string | null;
    invoiceNumber?: string | null;
    paymentMethod?: string;
    concept: string;
    subtotal: number;
    taxAmount?: number;
    total?: number;
    deductFromCashRegister?: boolean;
    cashRegisterId?: string | null;
    notes?: string | null;
    actorUserId: string;
    ipAddress?: string;
  }) {
    if (!input.concept?.trim()) throw ApiError.badRequest('El concepto del gasto es obligatorio');

    const { count } = await this.client
      .from('expenses')
      .select('id', { count: 'exact', head: true })
      .eq('store_id', input.storeId);

    const receiptNumber =
      input.receiptNumber?.trim() || `EG-${String((count ?? 0) + 1).padStart(4, '0')}`;

    const subtotal = Math.max(0, Number(input.subtotal || 0));
    const taxAmount = Math.max(0, Number(input.taxAmount || 0));
    const total = input.total !== undefined ? Math.max(0, Number(input.total)) : subtotal + taxAmount;

    let cashRegisterId = input.cashRegisterId || null;
    if (input.deductFromCashRegister && !cashRegisterId) {
      const { data: openReg } = await this.client
        .from('cash_registers')
        .select('id')
        .eq('store_id', input.storeId)
        .eq('status', 'OPEN')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      cashRegisterId = openReg?.id ?? null;
    }

    const id = generateId();
    const { data, error } = await this.client
      .from('expenses')
      .insert({
        id,
        store_id: input.storeId,
        expense_date: input.expenseDate || new Date().toISOString().slice(0, 10),
        receipt_number: receiptNumber,
        expense_type_id: input.expenseTypeId || null,
        supplier_id: input.supplierId || null,
        invoice_number: input.invoiceNumber?.trim() || null,
        payment_method: input.paymentMethod || 'CASH',
        concept: input.concept.trim(),
        subtotal,
        tax_amount: taxAmount,
        total,
        responsible_user_id: input.actorUserId,
        deduct_from_cash_register: Boolean(input.deductFromCashRegister),
        cash_register_id: input.deductFromCashRegister ? cashRegisterId : null,
        notes: input.notes?.trim() || null,
      })
      .select('*')
      .single();
    throwIfError(error);

    await createAuditLog({
      entityType: 'expense',
      entityId: id,
      action: 'expense.created',
      description: `Gasto ${receiptNumber}: ${input.concept.trim()} ($${Math.round(total).toLocaleString('es-CO')})`,
      userId: input.actorUserId,
      storeId: input.storeId,
      ipAddress: input.ipAddress,
      metadata: { total, deductFromCashRegister: Boolean(input.deductFromCashRegister), cashRegisterId },
    });

    return data;
  }

  async updateExpense(
    id: string,
    storeId: string,
    input: Record<string, any>,
    actorUserId: string,
    ipAddress?: string
  ) {
    const subtotal = input.subtotal !== undefined ? Math.max(0, Number(input.subtotal)) : undefined;
    const taxAmount = input.taxAmount !== undefined ? Math.max(0, Number(input.taxAmount)) : undefined;
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.expenseDate !== undefined) payload.expense_date = input.expenseDate;
    if (input.receiptNumber !== undefined) payload.receipt_number = input.receiptNumber;
    if (input.expenseTypeId !== undefined) payload.expense_type_id = input.expenseTypeId || null;
    if (input.supplierId !== undefined) payload.supplier_id = input.supplierId || null;
    if (input.invoiceNumber !== undefined) payload.invoice_number = input.invoiceNumber || null;
    if (input.paymentMethod !== undefined) payload.payment_method = input.paymentMethod;
    if (input.concept !== undefined) payload.concept = input.concept.trim();
    if (subtotal !== undefined) payload.subtotal = subtotal;
    if (taxAmount !== undefined) payload.tax_amount = taxAmount;
    if (input.total !== undefined) {
      payload.total = Math.max(0, Number(input.total));
    } else if (subtotal !== undefined || taxAmount !== undefined) {
      payload.total = (subtotal ?? 0) + (taxAmount ?? 0);
    }
    if (input.deductFromCashRegister !== undefined) {
      payload.deduct_from_cash_register = Boolean(input.deductFromCashRegister);
    }
    if (input.cashRegisterId !== undefined) payload.cash_register_id = input.cashRegisterId || null;
    if (input.notes !== undefined) payload.notes = input.notes || null;

    const { data, error } = await this.client
      .from('expenses')
      .update(payload)
      .eq('id', id)
      .eq('store_id', storeId)
      .select('*')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Gasto no encontrado');

    await createAuditLog({
      entityType: 'expense',
      entityId: id,
      action: 'expense.updated',
      description: `Gasto actualizado: ${data.receipt_number} (${data.concept})`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });
    return data;
  }

  async deleteExpense(id: string, storeId: string, actorUserId: string, ipAddress?: string) {
    const { data, error } = await this.client
      .from('expenses')
      .delete()
      .eq('id', id)
      .eq('store_id', storeId)
      .select('receipt_number, concept')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Gasto no encontrado');

    await createAuditLog({
      entityType: 'expense',
      entityId: id,
      action: 'expense.deleted',
      description: `Gasto eliminado: ${data.receipt_number} (${data.concept})`,
      userId: actorUserId,
      storeId,
      severity: 'critical',
      ipAddress,
    });
    return { deleted: true };
  }

  // =============================================
  // 3. IMPUESTOS
  // =============================================
  async listTaxes(storeId: string) {
    let { data, error } = await this.client
      .from('taxes')
      .select('*')
      .eq('store_id', storeId)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .order('name', { ascending: true });
    throwIfError(error);

    if (!data || data.length === 0) {
      const seed = DEFAULT_TAXES.map((t) => ({
        id: generateId(),
        store_id: storeId,
        tax_type: 'PERCENTAGE',
        name: t.name,
        rate: t.rate,
        is_default: true,
        is_active: true,
      }));
      const { data: inserted, error: seedErr } = await this.client
        .from('taxes')
        .insert(seed)
        .select('*');
      throwIfError(seedErr);
      data = inserted ?? [];
    }

    return data.map((r: any) => ({
      id: r.id,
      taxType: r.tax_type || 'PERCENTAGE',
      name: r.name,
      rate: Number(r.rate || 0),
      isDefault: Boolean(r.is_default),
      createdAt: r.created_at,
    }));
  }

  async createTax(storeId: string, name: string, rate: number, actorUserId?: string, ipAddress?: string) {
    if (!name?.trim()) throw ApiError.badRequest('El nombre del impuesto es obligatorio');
    if (Number.isNaN(Number(rate)) || Number(rate) < 0 || Number(rate) > 100) {
      throw ApiError.badRequest('El porcentaje debe estar entre 0 y 100');
    }
    const id = generateId();
    const { data, error } = await this.client
      .from('taxes')
      .insert({
        id,
        store_id: storeId,
        tax_type: 'PERCENTAGE',
        name: name.trim(),
        rate: Number(rate),
        is_default: false,
        is_active: true,
      })
      .select('*')
      .single();
    throwIfError(error);

    await createAuditLog({
      entityType: 'tax',
      entityId: id,
      action: 'tax.created',
      description: `Impuesto creado: ${name.trim()} (${rate}%)`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });

    return {
      id: data.id,
      taxType: data.tax_type,
      name: data.name,
      rate: Number(data.rate),
      isDefault: false,
      createdAt: data.created_at,
    };
  }

  async deleteTax(id: string, storeId: string, actorUserId?: string, ipAddress?: string) {
    const { data, error } = await this.client
      .from('taxes')
      .update({ is_active: false })
      .eq('id', id)
      .eq('store_id', storeId)
      .select('name')
      .maybeSingle();
    throwIfError(error);
    if (!data) throw ApiError.notFound('Impuesto no encontrado');

    await createAuditLog({
      entityType: 'tax',
      entityId: id,
      action: 'tax.deleted',
      description: `Impuesto eliminado: ${data.name}`,
      userId: actorUserId,
      storeId,
      ipAddress,
    });
    return { deleted: true };
  }

  // =============================================
  // 4. CRÉDITOS A CLIENTES Y ABONOS
  // =============================================
  async listCustomerCredits(storeId: string, includePaid = false) {
    let query = this.client
      .from('customer_credits')
      .select('*, customer_credit_payments(id, amount, payment_method, note, created_at)')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false });

    if (!includePaid) {
      query = query.neq('status', 'PAID');
    }

    const { data: creditRows, error } = await query;
    throwIfError(error);

    // También incluir ventas marcadas como PENDING (Fiado) que aún no tengan registro en customer_credits
    const linkedSaleIds = new Set((creditRows ?? []).map((c: any) => c.sale_id).filter(Boolean));
    const { data: pendingSales } = await this.client
      .from('sales')
      .select('id, created_at, total, notes, customer_id, customers(full_name, document)')
      .eq('store_id', storeId)
      .eq('payment_method', 'PENDING')
      .order('created_at', { ascending: false });

    const credits = (creditRows ?? []).map((r: any) => {
      const total = Number(r.total_amount || 0);
      const paid = Number(r.paid_amount || 0);
      const debt = Math.max(0, total - paid);
      return {
        id: r.id,
        source: 'CREDIT' as const,
        saleId: r.sale_id,
        date: r.created_at,
        documentNumber: r.document_number,
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerDocument: r.customer_document ?? '',
        status: r.status,
        dueDate: r.due_date,
        installments: Number(r.installments || 1),
        paidAmount: paid,
        totalAmount: total,
        debtAmount: debt,
        payments: r.customer_credit_payments ?? [],
      };
    });

    for (const s of pendingSales ?? []) {
      if (linkedSaleIds.has(s.id)) continue;
      const total = Number(s.total || 0);
      credits.push({
        id: `sale-${s.id}`,
        source: 'SALE_PENDING' as const,
        saleId: s.id,
        date: s.created_at,
        documentNumber: `#${String(s.id).substring(0, 8).toUpperCase()}`,
        customerId: s.customer_id,
        customerName: s.customers?.full_name || s.notes?.replace('Cliente: ', '') || 'Cliente mostrador',
        customerDocument: s.customers?.document ?? '',
        status: 'PENDING',
        dueDate: null,
        installments: 1,
        paidAmount: 0,
        totalAmount: total,
        debtAmount: total,
        payments: [],
      });
    }

    return credits;
  }

  async registerCreditPayment(input: {
    creditId: string;
    storeId: string;
    amount: number;
    paymentMethod: string;
    note?: string;
    actorUserId: string;
    ipAddress?: string;
  }) {
    const amount = Number(input.amount || 0);
    if (amount <= 0) throw ApiError.badRequest('El monto del abono debe ser mayor a 0');

    let realCreditId = input.creditId;

    // Si proviene de una venta PENDING sin fila en customer_credits, materializarla primero
    if (input.creditId.startsWith('sale-')) {
      const saleId = input.creditId.replace('sale-', '');
      const { data: sale } = await this.client
        .from('sales')
        .select('id, total, notes, customer_id, customers(full_name, document)')
        .eq('id', saleId)
        .eq('store_id', input.storeId)
        .maybeSingle();
      if (!sale) throw ApiError.notFound('Factura pendiente no encontrada');

      realCreditId = generateId();
      const { error: createErr } = await this.client.from('customer_credits').insert({
        id: realCreditId,
        store_id: input.storeId,
        sale_id: sale.id,
        document_number: `#${String(sale.id).substring(0, 8).toUpperCase()}`,
        customer_id: sale.customer_id,
        customer_name: sale.customers?.full_name || sale.notes?.replace('Cliente: ', '') || 'Cliente',
        customer_document: sale.customers?.document ?? null,
        status: 'PENDING',
        installments: 1,
        paid_amount: 0,
        total_amount: Number(sale.total || 0),
      });
      throwIfError(createErr);
    }

    const { data: credit, error: findErr } = await this.client
      .from('customer_credits')
      .select('*')
      .eq('id', realCreditId)
      .eq('store_id', input.storeId)
      .maybeSingle();
    throwIfError(findErr);
    if (!credit) throw ApiError.notFound('Crédito no encontrado');

    const totalAmount = Number(credit.total_amount || 0);
    const prevPaid = Number(credit.paid_amount || 0);
    const remaining = Math.max(0, totalAmount - prevPaid);
    if (amount > remaining + 0.01) {
      throw ApiError.badRequest(`El abono no puede superar la deuda pendiente ($${Math.round(remaining).toLocaleString('es-CO')})`);
    }

    const newPaid = Math.min(totalAmount, prevPaid + amount);
    const newStatus = newPaid >= totalAmount - 0.01 ? 'PAID' : 'PARTIAL';

    const paymentId = generateId();
    const { error: payErr } = await this.client.from('customer_credit_payments').insert({
      id: paymentId,
      credit_id: realCreditId,
      store_id: input.storeId,
      amount,
      payment_method: input.paymentMethod || 'CASH',
      note: input.note?.trim() || null,
      user_id: input.actorUserId,
    });
    throwIfError(payErr);

    const { error: updErr } = await this.client
      .from('customer_credits')
      .update({
        paid_amount: newPaid,
        status: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', realCreditId);
    throwIfError(updErr);

    // Si el crédito quedó 100% pagado y tiene sale_id en PENDING, marcar la venta como pagada
    if (newStatus === 'PAID' && credit.sale_id) {
      await this.client
        .from('sales')
        .update({ payment_method: input.paymentMethod || 'CASH', updated_at: new Date().toISOString() })
        .eq('id', credit.sale_id)
        .eq('payment_method', 'PENDING');
    }

    await createAuditLog({
      entityType: 'customer_credit',
      entityId: realCreditId,
      action: 'customer_credit.payment_registered',
      description: `Abono de $${Math.round(amount).toLocaleString('es-CO')} a crédito ${credit.document_number} (${credit.customer_name})`,
      userId: input.actorUserId,
      storeId: input.storeId,
      ipAddress: input.ipAddress,
      metadata: { amount, newPaid, totalAmount, newStatus },
    });

    return { creditId: realCreditId, paidAmount: newPaid, status: newStatus };
  }

  // =============================================
  // 5. INFORMES DE CONTABILIDAD (9 INFORMES)
  // =============================================
  async getReport(storeId: string, reportType: string, from?: string, to?: string) {
    const fromIso = from ? `${from}T00:00:00.000Z` : undefined;
    const toIso = to ? `${to}T23:59:59.999Z` : undefined;

    switch (reportType) {
      case 'sales-by-document': {
        let q = this.client
          .from('sales')
          .select('*, customers(full_name), users(full_name)')
          .eq('store_id', storeId)
          .order('created_at', { ascending: false });
        if (fromIso) q = q.gte('created_at', fromIso);
        if (toIso) q = q.lte('created_at', toIso);
        const { data, error } = await q;
        throwIfError(error);
        return (data ?? []).map((s: any) => ({
          documentNumber: `#${String(s.id).substring(0, 8).toUpperCase()}`,
          date: s.created_at,
          tableName: s.table_name || 'Mostrador',
          guestsCount: Number(s.guests_count || 1),
          biller: s.users?.full_name || 'Sistema',
          seller: s.users?.full_name || 'Sistema',
          customer: s.customers?.full_name || s.notes?.replace('Cliente: ', '') || 'Mostrador',
          paymentMethod: s.payment_method_2 ? `${s.payment_method} + ${s.payment_method_2}` : s.payment_method,
          grossValue: Number(s.subtotal || 0),
          discount: Number(s.discount || 0),
          base: Math.max(0, Number(s.subtotal || 0) - Number(s.discount || 0)),
          tax: Number(s.tax || 0),
          total: Number(s.total || 0),
          tip: Number(s.tip_amount || 0),
        }));
      }

      case 'sales-by-category': {
        let q = this.client
          .from('sales')
          .select('id, discount, tax, sale_items(quantity, unit_quantity, line_total, products(product_categories(name)))')
          .eq('store_id', storeId);
        if (fromIso) q = q.gte('created_at', fromIso);
        if (toIso) q = q.lte('created_at', toIso);
        const { data, error } = await q;
        throwIfError(error);
        const map = new Map<string, { category: string; gross: number; discount: number; net: number; base: number; tax: number; total: number }>();
        for (const s of data ?? []) {
          for (const it of s.sale_items ?? []) {
            const cat = it.products?.product_categories?.name || 'Sin categoría';
            const line = Number(it.line_total || 0);
            const row = map.get(cat) ?? { category: cat, gross: 0, discount: 0, net: 0, base: 0, tax: 0, total: 0 };
            row.gross += line;
            row.net += line;
            row.base += line;
            row.total += line;
            map.set(cat, row);
          }
        }
        return Array.from(map.values()).sort((a, b) => b.total - a.total);
      }

      case 'sales-by-product': {
        let q = this.client
          .from('sales')
          .select('id, created_at, sale_items(unit_quantity, unit_price, line_total, custom_name, products(sku, name, product_categories(name)))')
          .eq('store_id', storeId)
          .order('created_at', { ascending: false });
        if (fromIso) q = q.gte('created_at', fromIso);
        if (toIso) q = q.lte('created_at', toIso);
        const { data, error } = await q;
        throwIfError(error);
        const lines: any[] = [];
        for (const s of data ?? []) {
          for (const it of s.sale_items ?? []) {
            lines.push({
              date: s.created_at,
              category: it.products?.product_categories?.name || 'Sin categoría',
              code: it.products?.sku || '—',
              product: it.custom_name || it.products?.name || 'Producto',
              quantity: Number(it.unit_quantity || 0),
              price: Number(it.unit_price || 0),
              promotion: '—',
              discount: 0,
              tax: 0,
              total: Number(it.line_total || 0),
            });
          }
        }
        return lines;
      }

      case 'inventory-purchases': {
        let q = this.client
          .from('purchases')
          .select('id, created_at, invoice_number, amount_paid, total, suppliers(business_name), purchase_items(unit_quantity, unit_cost, line_total, custom_name, products(name))')
          .eq('store_id', storeId)
          .order('created_at', { ascending: false });
        if (fromIso) q = q.gte('created_at', fromIso);
        if (toIso) q = q.lte('created_at', toIso);
        const { data, error } = await q;
        throwIfError(error);
        const rows: any[] = [];
        for (const p of data ?? []) {
          for (const it of p.purchase_items ?? []) {
            rows.push({
              date: p.created_at,
              supplier: p.suppliers?.business_name || 'Compra directa',
              document: p.invoice_number || `#${String(p.id).substring(0, 8).toUpperCase()}`,
              item: it.custom_name || it.products?.name || 'Insumo',
              price: Number(it.unit_cost || 0),
              quantity: Number(it.unit_quantity || 0),
              total: Number(it.line_total || 0),
              paid: Number(p.amount_paid || p.total || 0),
            });
          }
        }
        return rows;
      }

      case 'productions':
      case 'transfers':
      case 'wastes': {
        const typeFilter =
          reportType === 'productions'
            ? ['PRODUCTION']
            : reportType === 'transfers'
            ? ['TRANSFER_OUT', 'TRANSFER_IN']
            : ['WASTE_MERMA', 'ADJUSTMENT_OUT'];
        let q = this.client
          .from('stock_movements')
          .select('*, products(name, cost), users(full_name)')
          .eq('store_id', storeId)
          .in('type', typeFilter)
          .order('created_at', { ascending: false });
        if (fromIso) q = q.gte('created_at', fromIso);
        if (toIso) q = q.lte('created_at', toIso);
        const { data } = await q;
        return (data ?? []).map((m: any) => {
          const qty = Math.abs(Number(m.quantity || 0));
          const price = Number(m.products?.cost || 0);
          return {
            date: m.created_at,
            responsible: m.users?.full_name || 'Sistema',
            sourceStore: 'Sede actual',
            targetStore: '—',
            item: m.products?.name || 'Insumo/Producto',
            quantity: qty,
            price,
            total: qty * price,
            note: m.reason || m.notes || '—',
          };
        });
      }

      case 'expenses': {
        return this.listExpenses(storeId, { from, to });
      }

      case 'product-profitability': {
        let salesQ = this.client
          .from('sales')
          .select('id, sale_items(product_id, unit_quantity, unit_price, line_total, products(name, cost))')
          .eq('store_id', storeId);
        if (fromIso) salesQ = salesQ.gte('created_at', fromIso);
        if (toIso) salesQ = salesQ.lte('created_at', toIso);

        const [{ data: salesRows }, expensesRows] = await Promise.all([
          salesQ,
          this.listExpenses(storeId, { from, to }),
        ]);

        const totalGeneralExpenses = expensesRows.reduce((s: number, e: any) => s + Number(e.total || 0), 0);
        const map = new Map<string, { product: string; qty: number; revenue: number; costTotal: number; price: number; avgCost: number }>();

        for (const s of salesRows ?? []) {
          for (const it of s.sale_items ?? []) {
            const key = it.product_id || it.products?.name || 'unknown';
            const name = it.products?.name || 'Producto';
            const qty = Number(it.unit_quantity || 0);
            const rev = Number(it.line_total || 0);
            const unitCost = Number(it.products?.cost || 0);
            const entry = map.get(key) ?? { product: name, qty: 0, revenue: 0, costTotal: 0, price: Number(it.unit_price || 0), avgCost: unitCost };
            entry.qty += qty;
            entry.revenue += rev;
            entry.costTotal += qty * unitCost;
            map.set(key, entry);
          }
        }

        const totalRevenueAll = Array.from(map.values()).reduce((s, r) => s + r.revenue, 0);

        return Array.from(map.values())
          .map((r) => {
            const marginAmount = r.revenue - r.costTotal;
            const marginPercent = r.revenue > 0 ? (marginAmount / r.revenue) * 100 : 0;
            const allocatedExpense = totalRevenueAll > 0 ? (r.revenue / totalRevenueAll) * totalGeneralExpenses : 0;
            const deliveryCommission = 0;
            const netProfit = marginAmount - allocatedExpense - deliveryCommission;
            const netProfitPercent = r.revenue > 0 ? (netProfit / r.revenue) * 100 : 0;
            return {
              product: r.product,
              quantity: r.qty,
              price: r.qty > 0 ? Math.round(r.revenue / r.qty) : r.price,
              avgCost: Math.round(r.avgCost),
              marginAmount: Math.round(marginAmount),
              marginPercent: Number(marginPercent.toFixed(1)),
              generalExpenses: Math.round(allocatedExpense),
              deliveryCommission,
              netProfit: Math.round(netProfit),
              netProfitPercent: Number(netProfitPercent.toFixed(1)),
            };
          })
          .sort((a, b) => b.netProfit - a.netProfit);
      }

      default:
        throw ApiError.badRequest(`Tipo de informe no soportado: ${reportType}`);
    }
  }
}
