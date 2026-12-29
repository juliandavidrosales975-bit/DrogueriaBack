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
        const rawErrors = data?.data?.errors ?? data?.errors;
        let errorDetails = '';
        if (rawErrors && typeof rawErrors === 'object') {
          const entries = Object.values(rawErrors)
            .flat()
            .map((v) => String(v))
            .filter(Boolean);
          if (entries.length > 0) {
            errorDetails = entries.slice(0, 3).join(' | ');
          }
        }
        const baseMsg = data?.message || `Error Factus HTTP ${res.status}`;
        const detail = errorDetails ? `${baseMsg}: ${errorDetails}` : baseMsg;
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
    try {
      return await this.request('/v2/numbering-ranges');
    } catch (err: any) {
      if (err instanceof FactusHttpError && (err.status === 403 || err.status === 404)) {
        return this.request('/v1/numbering-ranges');
      }
      throw err;
    }
  }

  async validateBill(payload: FactusBillPayload) {
    return this.request('/v2/bills/validate', {
      method: 'POST',
      body: payload,
      timeoutMs: 60_000,
    });
  }

  /** Elimina una factura NO validada en Factus por su reference_code (destraba error 409) */
  async destroyBillByReference(referenceCode: string): Promise<boolean> {
    if (!referenceCode) return false;
    try {
      await this.request(`/v2/bills/destroy/reference/${encodeURIComponent(referenceCode)}`, {
        method: 'DELETE',
      });
      logger.info(`Factura pendiente eliminada en Factus: ${referenceCode}`);
      return true;
    } catch (err: any) {
      // 404 = ya no existe; no bloquear
      logger.warn(`No se pudo eliminar referencia pendiente ${referenceCode} en Factus: ${err?.message}`);
      return false;
    }
  }

  /**
   * Busca facturas no validadas (`is_validated === false`) que estén bloqueando la cola
   * en Factus (HTTP 409) y las elimina por reference_code. Factus nunca permite borrar
   * facturas ya validadas por la DIAN, por lo que esta operación es segura.
   */
  async clearPendingUnvalidatedBills(): Promise<number> {
    try {
      const list = await this.request('/v2/bills?page=1&per_page=10');
      const rows: any[] = list?.data?.data ?? [];
      const pending = rows.filter((b) => b && b.is_validated === false && b.reference_code);
      let cleared = 0;
      for (const b of pending) {
        const ok = await this.destroyBillByReference(String(b.reference_code));
        if (ok) cleared++;
      }
      return cleared;
    } catch (err: any) {
      logger.warn(`No se pudieron listar facturas pendientes en Factus: ${err?.message}`);
      return 0;
    }
  }

  async showBill(number: string) {
    try {
      return await this.request(`/v2/bills/${encodeURIComponent(number)}`);
    } catch (err: any) {
      if (err instanceof FactusHttpError && (err.status === 403 || err.status === 404)) {
        return this.request(`/v1/bills/show/${encodeURIComponent(number)}`);
      }
      throw err;
    }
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

    let activeRef = referenceCode;

    try {
      let response: any;
      try {
        response = await this.validateBill(payload);
      } catch (firstErr: any) {
        // Si Factus responde 409 (factura pendiente por enviar a la DIAN):
        // 1) Eliminamos nuestra referencia previa (si existía) y cualquier factura no validada
        //    que esté trabando la cola en Factus (frecuente en el Sandbox compartido)
        // 2) Reintentamos 1 vez con una nueva referencia limpia
        if (firstErr instanceof FactusHttpError && firstErr.status === 409) {
          logger.warn(`Factus 409 con ref ${activeRef}; limpiando facturas no validadas en cola y reintentando…`);
          await this.destroyBillByReference(activeRef);
          await this.clearPendingUnvalidatedBills();
          await new Promise((r) => setTimeout(r, 1000));
          activeRef = `FAC-${sale.id.substring(0, 8).toUpperCase()}-${Date.now()}`;
          response = await this.validateBill({ ...payload, reference_code: activeRef });
        } else {
          throw firstErr;
        }
      }

      const bill = response?.data?.bill ?? response?.data ?? response?.bill ?? {};

      // REGLA DIAN: nunca fabricar un CUFE falso — solo guardar el CUFE real devuelto por Factus
      const realCufe: string | null = bill.cufe || null;
      const numeroFactura: string | null = bill.number || null;
      const urlQr: string | null = bill.qr || bill.qr_image || bill.links?.qr || null;
      const urlPdf: string | null = bill.public_url || bill.links?.public_url || null;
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
          factus_reference_code: activeRef,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sale.id);

      await createAuditLog({
        entityType: 'electronic_invoice',
        entityId: sale.id,
        action: 'factus.invoice_emitted',
        description: `Factura electrónica ${numeroFactura || activeRef} (${estado})`,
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
      const rawMsg = err?.message || 'Error al emitir factura electrónica en Factus';

      // Si DIAN rechazó con 422, limpiamos la factura no validada en Factus para que no deje
      // bloqueada la cola (error 409) para las siguientes ventas.
      if (status === 422) {
        await this.destroyBillByReference(activeRef);
      }

      const errorMsg =
        status === 409
          ? 'Factus tiene una factura pendiente por enviar a la DIAN (común en el Sandbox compartido). Espera unos segundos y presiona Reintentar en Facturas.'
          : rawMsg;
      // 409 = pendiente de envío a DIAN; 422 / 408 / otros = ERROR (sin bloquear ni perder la venta)
      const nextEstado: 'PENDIENTE' | 'ERROR' = status === 409 ? 'PENDIENTE' : 'ERROR';

      await this.client
        .from('sales')
        .update({
          estado_factura: nextEstado,
          error_factura: errorMsg,
          factus_reference_code: status === 422 ? null : activeRef,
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
    const sale = await this.loadSaleForFactus(params.saleId, params.storeId);
    // Si había una referencia previa pendiente o con error, intentamos eliminarla en Factus
    // (DELETE /v2/bills/destroy/reference/:ref) y limpiamos factus_reference_code para un intento limpio
    if (sale.estado_factura !== 'APROBADA' && sale.factus_reference_code) {
      await this.destroyBillByReference(sale.factus_reference_code);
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
