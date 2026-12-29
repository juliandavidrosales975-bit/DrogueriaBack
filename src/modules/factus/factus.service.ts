import { env } from '@config/env';
import { getSupabaseClient, throwIfError } from '@core/database/connection';
import { ApiError } from '@shared/errors/ApiError';
import { createAuditLog } from '@shared/utils/audit';
import { logger } from '@shared/utils/logger';
import {
  buildFactusCreditNotePayload,
  buildFactusPayload,
  type FactusBillPayload,
} from './factus.payload';

interface TokenCache {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

class FactusHttpError extends Error {
  status: number;
  body: any;
  constructor(status: number, message: string, body?: any) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export class FactusService {
  private tokenCache: TokenCache | null = null;
  private tokenPromise: Promise<string> | null = null;

  private get client() {
    return getSupabaseClient() as any;
  }

  private assertConfigured() {
    if (!env.factus.url || !env.factus.clientId || !env.factus.clientSecret) {
      throw ApiError.badRequest(
        'Factus no está configurado en las variables de entorno (FACTUS_URL, FACTUS_CLIENT_ID, FACTUS_CLIENT_SECRET).'
      );
    }
  }

  // =============================================
  // 1. AUTENTICACIÓN OAUTH2 CON CACHÉ Y REFRESH AUTOMÁTICO
  // =============================================
  private async requestInitialToken(): Promise<TokenCache> {
    this.assertConfigured();
    const body = new URLSearchParams({
      grant_type: 'password',
      client_id: env.factus.clientId,
      client_secret: env.factus.clientSecret,
      username: env.factus.username,
      password: env.factus.password,
    });

    const res = await fetch(`${env.factus.url}/oauth/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.access_token) {
      throw new FactusHttpError(
        res.status,
        data?.message || data?.error_description || 'No se pudo autenticar con Factus OAuth2',
        data
      );
    }

    const expiresIn = Number(data.expires_in || 3600);
    this.tokenCache = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      expiresAt: Date.now() + Math.max(30, expiresIn - 60) * 1000,
    };
    return this.tokenCache;
  }

  private async refreshAccessToken(): Promise<TokenCache> {
    if (!this.tokenCache?.refreshToken) {
      return this.requestInitialToken();
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.factus.clientId,
      client_secret: env.factus.clientSecret,
      refresh_token: this.tokenCache.refreshToken,
    });

    try {
      const res = await fetch(`${env.factus.url}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
      });

      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || !data?.access_token) {
        logger.warn('Refresh token de Factus falló; solicitando token inicial');
        return this.requestInitialToken();
      }

      const expiresIn = Number(data.expires_in || 3600);
      this.tokenCache = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || this.tokenCache.refreshToken,
        expiresAt: Date.now() + Math.max(30, expiresIn - 60) * 1000,
      };
      return this.tokenCache;
    } catch {
      return this.requestInitialToken();
    }
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.tokenCache && Date.now() < this.tokenCache.expiresAt) {
      return this.tokenCache.accessToken;
    }
    if (!this.tokenPromise) {
      const op = forceRefresh || this.tokenCache ? this.refreshAccessToken() : this.requestInitialToken();
      this.tokenPromise = op
        .then((c) => c.accessToken)
        .finally(() => {
          this.tokenPromise = null;
        });
    }
    return this.tokenPromise;
  }

  private async request<T = any>(
    path: string,
    options: { method?: string; body?: unknown; timeoutMs?: number } = {},
    retried401 = false
  ): Promise<T> {
    this.assertConfigured();
    const token = await this.getAccessToken(false);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000);

    try {
      const res = await fetch(`${env.factus.url}${path}`, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      if (res.status === 401 && !retried401) {
        await this.getAccessToken(true);
        return this.request<T>(path, options, true);
      }

      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail =
          data?.message ||
          (data?.data?.errors ? JSON.stringify(data.data.errors) : null) ||
          (data?.errors ? JSON.stringify(data.errors) : null) ||
          `Error Factus HTTP ${res.status}`;
        throw new FactusHttpError(res.status, detail, data);
      }
      return data as T;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new FactusHttpError(408, 'Tiempo de espera agotado (60s) al comunicarse con Factus/DIAN');
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  // =============================================
  // 2. ENDPOINTS DIRECTOS DE FACTUS
  // =============================================
  async getNumberingRanges() {
    return this.request('/v1/numbering-ranges');
  }

  async validateBill(payload: FactusBillPayload) {
    return this.request('/v2/bills/validate', {
      method: 'POST',
      body: payload,
      timeoutMs: 60_000,
    });
  }

  async showBill(number: string) {
    return this.request(`/v1/bills/show/${encodeURIComponent(number)}`);
  }

  async downloadBillPdf(number: string) {
    return this.request(`/v1/bills/download-pdf/${encodeURIComponent(number)}`);
  }

  async downloadBillXml(number: string) {
    return this.request(`/v1/bills/download-xml/${encodeURIComponent(number)}`);
  }

  async validateCreditNote(payload: Record<string, unknown>) {
    return this.request('/v1/credit-notes/validate', {
      method: 'POST',
      body: payload,
      timeoutMs: 60_000,
    });
  }

  // =============================================
  // 3. INTEGRACIÓN CON VENTAS DEL SISTEMA (IDEMPOTENTE Y SIN BLOQUEAR)
  // =============================================
  private async loadSaleForFactus(saleId: string, storeId: string) {
    const { data: sale, error } = await this.client
      .from('sales')
      .select(
        `*, customers(*),
         sale_items(id, product_id, quantity, unit_quantity, unit_price, line_total, custom_name, products(sku, name))`
      )
      .eq('id', saleId)
      .eq('store_id', storeId)
      .maybeSingle();
    throwIfError(error);
    if (!sale) throw ApiError.notFound('Venta no encontrada');
    return sale;
  }

  async emitInvoiceForSale(params: {
    saleId: string;
    storeId: string;
    actorUserId: string;
    sendEmail?: boolean;
    operationType?: '10' | '12';
    taxRate?: number;
    ipAddress?: string;
  }) {
    const sale = await this.loadSaleForFactus(params.saleId, params.storeId);

    if (sale.estado_factura === 'APROBADA' && sale.cufe) {
      return {
        alreadyApproved: true,
        numero_factura: sale.numero_factura,
        cufe: sale.cufe,
        estado_factura: sale.estado_factura,
        url_pdf: sale.url_pdf,
        url_qr: sale.url_qr,
      };
    }

    const referenceCode =
      sale.factus_reference_code || `FAC-${sale.id.substring(0, 8).toUpperCase()}-${Date.now()}`;

    const customer = sale.customers;
    const taxRate = Number(params.taxRate ?? 0);

    const payload = buildFactusPayload({
      saleId: sale.id,
      numberingRangeId: env.factus.rangoFactura,
      referenceCode,
      operationType: params.operationType ?? '10',
      sendEmail: params.sendEmail ?? false,
      paymentMethod: sale.payment_method,
      isCredit: sale.payment_method === 'PENDING',
      totalAmount: Number(sale.total || 0),
      customer: customer
        ? {
            documentType: customer.document_type || 'CC',
            identification: customer.document,
            names: customer.full_name,
            address: customer.address,
            email: customer.email,
            phone: customer.phone,
          }
        : null,
      items: (sale.sale_items ?? []).map((it: any) => ({
        codeReference: it.products?.sku || it.product_id || 'ITEM',
        name: it.custom_name || it.products?.name || 'Producto',
        quantity: Number(it.unit_quantity || it.quantity || 1),
        price: Number(it.unit_price || 0),
        taxRate,
        isExcluded: taxRate <= 0,
      })),
    });

    try {
      const response = await this.validateBill(payload);
      const bill = response?.data?.bill ?? response?.bill ?? {};

      // REGLA DIAN: nunca fabricar un CUFE falso — solo guardar el CUFE real devuelto por Factus
      const realCufe: string | null = bill.cufe || null;
      const numeroFactura: string | null = bill.number || null;
      const urlQr: string | null = bill.qr || bill.qr_image || null;
      const urlPdf: string | null = bill.public_url || null;
      const estado: 'APROBADA' | 'PENDIENTE' = realCufe ? 'APROBADA' : 'PENDIENTE';

      await this.client
        .from('sales')
        .update({
          numero_factura: numeroFactura,
          cufe: realCufe,
          estado_factura: estado,
          url_pdf: urlPdf,
          url_qr: urlQr,
          fecha_factura: new Date().toISOString(),
          error_factura: null,
          factus_reference_code: referenceCode,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sale.id);

      await createAuditLog({
        entityType: 'electronic_invoice',
        entityId: sale.id,
        action: 'factus.invoice_emitted',
        description: `Factura electrónica ${numeroFactura || referenceCode} (${estado})`,
        userId: params.actorUserId,
        storeId: params.storeId,
        ipAddress: params.ipAddress,
        metadata: { numeroFactura, cufe: realCufe, estado },
      });

      return {
        numero_factura: numeroFactura,
        cufe: realCufe,
        estado_factura: estado,
        url_pdf: urlPdf,
        url_qr: urlQr,
        error_factura: null,
      };
    } catch (err: any) {
      const status = err instanceof FactusHttpError ? err.status : 500;
      const errorMsg = err?.message || 'Error al emitir factura electrónica en Factus';
      // 409 = pendiente de envío a DIAN; 422 / 408 / otros = ERROR (sin bloquear ni perder la venta)
      const nextEstado: 'PENDIENTE' | 'ERROR' = status === 409 ? 'PENDIENTE' : 'ERROR';

      await this.client
        .from('sales')
        .update({
          estado_factura: nextEstado,
          error_factura: errorMsg,
          factus_reference_code: referenceCode,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sale.id);

      await createAuditLog({
        entityType: 'electronic_invoice',
        entityId: sale.id,
        action: 'factus.invoice_error',
        description: `Error DIAN (${status}) en venta ${sale.id.substring(0, 8)}: ${errorMsg}`,
        userId: params.actorUserId,
        storeId: params.storeId,
        severity: 'warning',
        ipAddress: params.ipAddress,
        metadata: { status, errorMsg, referenceCode },
      });

      return {
        numero_factura: sale.numero_factura ?? null,
        cufe: null,
        estado_factura: nextEstado,
        url_pdf: null,
        url_qr: null,
        error_factura: errorMsg,
      };
    }
  }

  async retryInvoiceForSale(params: {
    saleId: string;
    storeId: string;
    actorUserId: string;
    ipAddress?: string;
  }) {
    // Limpiar reference_code previo solo si hubo error 422 para generar un intento limpio
    const sale = await this.loadSaleForFactus(params.saleId, params.storeId);
    if (sale.estado_factura === 'ERROR') {
      await this.client
        .from('sales')
        .update({ factus_reference_code: null })
        .eq('id', sale.id);
    }
    return this.emitInvoiceForSale(params);
  }

  async emitCreditNoteForSale(params: {
    saleId: string;
    storeId: string;
    reason: string;
    actorUserId: string;
    ipAddress?: string;
  }) {
    if (!params.reason?.trim()) {
      throw ApiError.badRequest('El motivo de anulación (Nota Crédito) es obligatorio');
    }

    const sale = await this.loadSaleForFactus(params.saleId, params.storeId);
    if (!sale.numero_factura || sale.estado_factura !== 'APROBADA') {
      throw ApiError.badRequest('Solo se puede emitir Nota Crédito a facturas electrónicas aprobadas');
    }

    const billInfo = await this.showBill(sale.numero_factura);
    const billId = billInfo?.data?.bill?.id ?? sale.numero_factura;
    const customer = sale.customers;

    const payload = buildFactusCreditNotePayload({
      saleId: sale.id,
      numberingRangeId: env.factus.rangoNotaCredito,
      billIdOrNumber: billId,
      reason: params.reason.trim(),
      paymentMethod: sale.payment_method,
      customer: customer
        ? {
            documentType: customer.document_type || 'CC',
            identification: customer.document,
            names: customer.full_name,
            address: customer.address,
            email: customer.email,
            phone: customer.phone,
          }
        : null,
      items: (sale.sale_items ?? []).map((it: any) => ({
        codeReference: it.products?.sku || it.product_id || 'ITEM',
        name: it.custom_name || it.products?.name || 'Producto',
        quantity: Number(it.unit_quantity || it.quantity || 1),
        price: Number(it.unit_price || 0),
        isExcluded: true,
      })),
    });

    const response = await this.validateCreditNote(payload);
    const nc = response?.data?.credit_note ?? response?.credit_note ?? {};

    await this.client
      .from('sales')
      .update({
        estado_factura: 'ANULADA',
        nota_credito_numero: nc.number || null,
        nota_credito_cufe: nc.cufe || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sale.id);

    await createAuditLog({
      entityType: 'electronic_invoice',
      entityId: sale.id,
      action: 'factus.credit_note_emitted',
      description: `Nota Crédito ${nc.number || ''} emitida para factura ${sale.numero_factura} — Motivo: ${params.reason.trim()}`,
      userId: params.actorUserId,
      storeId: params.storeId,
      severity: 'critical',
      ipAddress: params.ipAddress,
      metadata: { creditNoteNumber: nc.number, creditNoteCufe: nc.cufe, reason: params.reason.trim() },
    });

    return {
      estado_factura: 'ANULADA',
      nota_credito_numero: nc.number || null,
      nota_credito_cufe: nc.cufe || null,
    };
  }
}

export const factusService = new FactusService();
