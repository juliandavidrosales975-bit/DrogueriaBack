/**
 * Constructor puro de payloads para la API de Factus (DIAN Colombia).
 * No depende de red, base de datos ni variables globales mutables.
 */

export type SystemDocumentType = 'CC' | 'NIT' | 'CE' | 'TI' | 'PP' | 'RC' | 'PEP' | string;
export type SystemPaymentMethod = 'CASH' | 'TRANSFER' | 'CARD' | 'DEBIT_CARD' | 'PENDING' | 'OTHER' | string;

export interface FactusSaleCustomerInput {
  documentType?: SystemDocumentType | null;
  identification?: string | null;
  dv?: string | null;
  names?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  isJuridical?: boolean;
  tributeCode?: '01' | 'ZZ';
  municipalityCode?: string | null;
}

export interface FactusSaleItemInput {
  codeReference: string;
  name: string;
  quantity: number;
  price: number;
  discountRate?: number;
  /** Tasa de IVA (ej. 19 o 5). Si es 0 o null y isExcluded !== false, se envía como excluido. */
  taxRate?: number | null;
  isExcluded?: boolean;
  unitMeasureCode?: string;
  standardCode?: string;
}

export interface BuildFactusPayloadInput {
  saleId: string;
  numberingRangeId: number;
  referenceCode?: string;
  timestamp?: number;
  operationType?: '10' | '12';
  sendEmail?: boolean;
  observation?: string;
  paymentMethod?: SystemPaymentMethod;
  isCredit?: boolean;
  dueDate?: string; // YYYY-MM-DD
  totalAmount?: number;
  customer?: FactusSaleCustomerInput | null;
  items: FactusSaleItemInput[];
}

export interface FactusBillPayload {
  reference_code: string;
  document: '01';
  numbering_range_id: number;
  operation_type: '10' | '12';
  send_email: boolean;
  observation?: string;
  payment_details: Array<{
    payment_form: 1 | 2;
    payment_method_code: '10' | '47' | '48' | '49';
    reference_code: string;
    amount: string;
    due_date?: string;
  }>;
  customer: {
    identification_document_code: string;
    identification: string;
    dv?: string;
    names: string;
    address: string;
    email: string;
    phone: string;
    legal_organization_code: '1' | '2';
    tribute_code: '01' | 'ZZ';
    municipality_code: string;
  };
  items: Array<{
    scheme_id: '0';
    code_reference: string;
    name: string;
    quantity: string;
    discount_rate: number;
    price: string;
    unit_measure_code: string;
    standard_code: string;
    taxes: Array<{ code: '01'; rate: string } | { is_excluded: true }>;
  }>;
}

export const DOCUMENT_TYPE_TO_FACTUS: Record<string, string> = {
  RC: '11',
  TI: '12',
  CC: '13',
  CE: '22',
  NIT: '31',
  PP: '41',
  PEP: '47',
};

export function mapDocumentTypeToFactus(docType?: string | null): string {
  if (!docType) return '13';
  const normalized = docType.trim().toUpperCase();
  return DOCUMENT_TYPE_TO_FACTUS[normalized] ?? '13';
}

export function mapPaymentMethodToFactus(method?: string | null): '10' | '47' | '48' | '49' {
  switch ((method || 'CASH').toUpperCase()) {
    case 'CASH':
      return '10'; // Efectivo
    case 'TRANSFER':
      return '47'; // Transferencia
    case 'CARD':
      return '48'; // Tarjeta crédito
    case 'DEBIT_CARD':
      return '49'; // Tarjeta débito
    default:
      return '10';
  }
}

/**
 * Calcula el dígito de verificación (DV) de un NIT colombiano (algoritmo DIAN módulo 11).
 */
export function calculateNitDv(nitRaw: string): string {
  const digits = nitRaw.replace(/\D/g, '');
  if (!digits) return '0';
  const weights = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  let sum = 0;
  for (let i = 0; i < digits.length && i < weights.length; i++) {
    const digit = parseInt(digits[digits.length - 1 - i], 10);
    sum += digit * weights[i];
  }
  const mod = sum % 11;
  return mod > 1 ? String(11 - mod) : String(mod);
}

/**
 * Transforma una venta del sistema al JSON exacto esperado por `POST /v2/bills/validate` de Factus.
 */
export function buildFactusPayload(input: BuildFactusPayloadInput): FactusBillPayload {
  const ts = input.timestamp ?? Date.now();
  const referenceCode = input.referenceCode?.trim() || `FAC-${input.saleId}-${ts}`;

  const rawIdent = (input.customer?.identification || '').replace(/[^0-9A-Za-z]/g, '').trim();
  const isFinalConsumer = !rawIdent || rawIdent === '222222222222';

  const docCode = isFinalConsumer
    ? '13'
    : mapDocumentTypeToFactus(input.customer?.documentType);
  const isNit = docCode === '31';

  const identification = isFinalConsumer ? '222222222222' : rawIdent;
  const dv = isNit
    ? (input.customer?.dv?.trim() || calculateNitDv(identification))
    : undefined;

  const legalOrgCode: '1' | '2' =
    input.customer?.isJuridical || isNit ? '1' : '2';

  const tributeCode: '01' | 'ZZ' =
    input.customer?.tributeCode ?? (isNit ? '01' : 'ZZ');

  const items = input.items.map((item) => {
    const qty = Math.max(0.01, Number(item.quantity || 1));
    const price = Math.max(0, Number(item.price || 0));
    const taxRate = Number(item.taxRate ?? 0);
    const isExcluded = item.isExcluded === true || taxRate <= 0;

    return {
      scheme_id: '0' as const,
      code_reference: item.codeReference || 'ITEM',
      name: item.name,
      quantity: qty.toFixed(2),
      discount_rate: Number(item.discountRate ?? 0),
      price: price.toFixed(2),
      unit_measure_code: item.unitMeasureCode || '94',
      standard_code: item.standardCode || '999',
      taxes: isExcluded
        ? [{ is_excluded: true as const }]
        : [{ code: '01' as const, rate: taxRate.toFixed(2) }],
    };
  });

  const computedTotal =
    input.totalAmount !== undefined
      ? Number(input.totalAmount)
      : input.items.reduce((sum, it) => {
          const base = Number(it.quantity || 1) * Number(it.price || 0);
          const discount = base * (Number(it.discountRate || 0) / 100);
          const net = base - discount;
          const tax = it.isExcluded ? 0 : net * (Number(it.taxRate || 0) / 100);
          return sum + net + tax;
        }, 0);

  const isCredit = Boolean(input.isCredit || input.paymentMethod === 'PENDING');
  const paymentForm: 1 | 2 = isCredit ? 2 : 1;
  const paymentMethodCode = mapPaymentMethodToFactus(input.paymentMethod);

  const paymentDetail: FactusBillPayload['payment_details'][number] = {
    payment_form: paymentForm,
    payment_method_code: paymentMethodCode,
    reference_code: referenceCode,
    amount: Math.max(0, computedTotal).toFixed(2),
    ...(isCredit && input.dueDate ? { due_date: input.dueDate } : {}),
  };

  return {
    reference_code: referenceCode,
    document: '01',
    numbering_range_id: Number(input.numberingRangeId),
    operation_type: input.operationType ?? '10',
    send_email: Boolean(input.sendEmail),
    ...(input.observation ? { observation: input.observation } : {}),
    payment_details: [paymentDetail],
    customer: {
      identification_document_code: docCode,
      identification,
      ...(dv ? { dv } : {}),
      names: isFinalConsumer
        ? (input.customer?.names?.trim() || 'Consumidor Final')
        : (input.customer?.names?.trim() || 'Cliente'),
      address: input.customer?.address?.trim() || 'Sin dirección',
      email: input.customer?.email?.trim() || 'consumidorfinal@example.com',
      phone: input.customer?.phone?.trim() || '3000000000',
      legal_organization_code: legalOrgCode,
      tribute_code: tributeCode,
      municipality_code: input.customer?.municipalityCode?.trim() || '52001',
    },
    items,
  };
}

export interface BuildFactusCreditNoteInput {
  saleId: string;
  numberingRangeId: number;
  billIdOrNumber: string | number;
  correctionConceptCode?: 1 | 2 | 3 | 4 | 5; // 2 = Anulación de factura electrónica
  reason: string;
  referenceCode?: string;
  timestamp?: number;
  paymentMethod?: SystemPaymentMethod;
  customer?: FactusSaleCustomerInput | null;
  items: FactusSaleItemInput[];
}

export function buildFactusCreditNotePayload(input: BuildFactusCreditNoteInput) {
  const ts = input.timestamp ?? Date.now();
  const referenceCode = input.referenceCode?.trim() || `NC-${input.saleId}-${ts}`;
  const basePayload = buildFactusPayload({
    saleId: input.saleId,
    numberingRangeId: input.numberingRangeId,
    referenceCode,
    timestamp: ts,
    paymentMethod: input.paymentMethod,
    customer: input.customer,
    items: input.items,
    observation: input.reason,
  });

  return {
    numbering_range_id: Number(input.numberingRangeId),
    correction_concept_code: input.correctionConceptCode ?? 2,
    customization_id: 20, // Nota crédito que referencia una factura electrónica
    bill_id: input.billIdOrNumber,
    reference_code: referenceCode,
    observation: input.reason,
    payment_method_code: mapPaymentMethodToFactus(input.paymentMethod),
    customer: basePayload.customer,
    items: basePayload.items,
  };
}
