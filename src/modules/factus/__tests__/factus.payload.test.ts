import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFactusCreditNotePayload,
  buildFactusPayload,
  calculateNitDv,
} from '../factus.payload';

describe('buildFactusPayload — Facturación Electrónica Factus (DIAN)', () => {
  it('construye payload de contado para Consumidor Final (222222222222)', () => {
    const payload = buildFactusPayload({
      saleId: 'sale-001',
      numberingRangeId: 389,
      timestamp: 1700000000000,
      paymentMethod: 'CASH',
      sendEmail: false,
      items: [
        {
          codeReference: 'HBG-001',
          name: 'Burger Parrillera Sencilla',
          quantity: 2,
          price: 17000,
          isExcluded: true,
        },
      ],
    });

    assert.equal(payload.reference_code, 'FAC-sale-001-1700000000000');
    assert.equal(payload.document, '01');
    assert.equal(payload.numbering_range_id, 389);
    assert.equal(payload.operation_type, '10');
    assert.equal(payload.send_email, false);
    assert.equal(payload.customer.identification_document_code, '13');
    assert.equal(payload.customer.identification, '222222222222');
    assert.equal(payload.customer.dv, undefined);
    assert.equal(payload.customer.legal_organization_code, '2');
    assert.equal(payload.customer.tribute_code, 'ZZ');
    assert.equal(payload.payment_details[0].payment_form, 1);
    assert.equal(payload.payment_details[0].payment_method_code, '10');
    assert.equal(payload.payment_details[0].amount, '34000.00');
    assert.deepEqual(payload.items[0].taxes, [{ is_excluded: true }]);
    assert.equal(payload.items[0].quantity, '2.00');
    assert.equal(payload.items[0].price, '17000.00');
  });

  it('construye payload para cliente con NIT jurídico e IVA 19%', () => {
    const payload = buildFactusPayload({
      saleId: 'sale-002',
      numberingRangeId: 389,
      timestamp: 1700000001000,
      paymentMethod: 'TRANSFER',
      sendEmail: true,
      customer: {
        documentType: 'NIT',
        identification: '900123456',
        names: 'Parrilleros SAS',
        address: 'Cr 32 # 14-84',
        email: 'facturacion@parrilleros.co',
        phone: '3105551234',
        municipalityCode: '52001',
      },
      items: [
        {
          codeReference: 'BEB-001',
          name: 'Cerveza Nacional',
          quantity: 3,
          price: 10000,
          taxRate: 19,
          isExcluded: false,
        },
      ],
    });

    assert.equal(payload.customer.identification_document_code, '31');
    assert.equal(payload.customer.identification, '900123456');
    assert.equal(payload.customer.dv, calculateNitDv('900123456'));
    assert.equal(payload.customer.legal_organization_code, '1');
    assert.equal(payload.customer.tribute_code, '01');
    assert.equal(payload.customer.municipality_code, '52001');
    assert.equal(payload.payment_details[0].payment_method_code, '47');
    assert.equal(payload.payment_details[0].amount, '35700.00');
    assert.deepEqual(payload.items[0].taxes, [{ code: '01', rate: '19.00' }]);
  });

  it('construye payload mixto con ítem excluido y venta a crédito con due_date', () => {
    const payload = buildFactusPayload({
      saleId: 'sale-003',
      numberingRangeId: 389,
      timestamp: 1700000002000,
      paymentMethod: 'CARD',
      isCredit: true,
      dueDate: '2027-01-30',
      customer: {
        documentType: 'CE',
        identification: '1085123456',
        names: 'Ana Gómez',
      },
      items: [
        {
          codeReference: 'MED-01',
          name: 'Acetaminofén 500mg',
          quantity: 1,
          price: 8500,
          taxRate: 0,
        },
      ],
    });

    assert.equal(payload.customer.identification_document_code, '22');
    assert.equal(payload.payment_details[0].payment_form, 2);
    assert.equal(payload.payment_details[0].payment_method_code, '48');
    assert.equal(payload.payment_details[0].due_date, '2027-01-30');
    assert.deepEqual(payload.items[0].taxes, [{ is_excluded: true }]);
  });

  it('construye payload de Nota Crédito para anulación', () => {
    const nc = buildFactusCreditNotePayload({
      saleId: 'sale-002',
      numberingRangeId: 390,
      billIdOrNumber: 'SETP990000001',
      reason: 'Anulación solicitada por el cliente',
      timestamp: 1700000003000,
      paymentMethod: 'CASH',
      items: [
        { codeReference: 'HBG-001', name: 'Burger', quantity: 1, price: 20000, isExcluded: true },
      ],
    });

    assert.equal(nc.numbering_range_id, 390);
    assert.equal(nc.correction_concept_code, 2);
    assert.equal(nc.bill_id, 'SETP990000001');
    assert.equal(nc.reference_code, 'NC-sale-002-1700000003000');
  });
});
