import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AvailabilityDocument } from '../types/erp';
import {
  applyAvailabilityConversion,
  calculateAvailabilityTotals,
  computeNextAvailSequence,
  formatAvailNumber,
  getPendingSummary,
  getRemainingAvailabilityItems,
  isAvailabilityCcvEligible,
  validateConversionSelection,
} from './availabilityEngine';
import { buildCcvInvoicePool } from './ccvEngine';

function makeAvail(overrides: Partial<AvailabilityDocument> = {}): AvailabilityDocument {
  return {
    id: 'avail_1',
    orgId: 'atlas-hq',
    availNumber: 'AVAIL-1',
    year: 2026,
    sequence: 1,
    customerId: 'c1',
    partyCode: 'C001',
    customerName: 'Ali Pharmacy',
    salesmanName: 'Imran',
    status: 'pending',
    issueDate: '2026-12-25',
    subtotal: 2000,
    taxRate: 0,
    taxAmount: 0,
    discountTotal: 100,
    totalUnits: 20,
    totalBonus: 2,
    totalCartons: 0,
    totalAmount: 1900,
    convertedUnits: 0,
    convertedAmount: 0,
    convertedInvoiceIds: [],
    convertedInvoiceNumbers: [],
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        productName: 'Panadol 500mg',
        unitPrice: 100,
        quantity: 10,
        bonus: 1,
        cartons: 0,
        discountAmount: 100,
        convertedQty: 0,
        lineTotal: 900,
      },
      {
        productId: 'p2',
        sku: 'SKU-2',
        productName: 'Augmentin 625',
        unitPrice: 100,
        quantity: 10,
        bonus: 1,
        cartons: 0,
        discountAmount: 0,
        convertedQty: 0,
        lineTotal: 1000,
      },
    ],
    createdBy: 'u1',
    createdByName: 'Admin',
    ...overrides,
  };
}

describe('availabilityEngine', () => {
  it('formats sequential AVAIL numbers and computes next sequence', () => {
    assert.equal(formatAvailNumber(1), 'AVAIL-1');
    assert.equal(formatAvailNumber(12), 'AVAIL-12');
    assert.equal(
      computeNextAvailSequence([
        { sequence: 1, availNumber: 'AVAIL-1' },
        { sequence: 4, availNumber: 'AVAIL-4' },
        { sequence: 2, availNumber: 'AVAIL-9' },
      ]),
      10
    );
  });

  it('calculates totals accurately with discount and tax', () => {
    const totals = calculateAvailabilityTotals(
      [
        { quantity: 10, bonus: 2, cartons: 1, unitPrice: 100, discountAmount: 50 },
        { quantity: 5, bonus: 0, cartons: 0, unitPrice: 200, discountAmount: 0 },
      ],
      10
    );
    assert.equal(totals.subtotal, 1950);
    assert.equal(totals.discountTotal, 50);
    assert.equal(totals.taxAmount, 195);
    assert.equal(totals.totalAmount, 2145);
    assert.equal(totals.totalUnits, 15);
    assert.equal(totals.totalBonus, 2);
  });

  it('supports partial conversion keeping remaining qty pending, then full conversion', () => {
    const doc = makeAvail();
    assert.equal(isAvailabilityCcvEligible(doc), true);

    const bad = validateConversionSelection(doc, [{ lineIndex: 0, soldQty: 99 }]);
    assert.equal(bad.valid, false);

    const ok1 = validateConversionSelection(doc, [{ lineIndex: 0, soldQty: 4 }]);
    assert.equal(ok1.valid, true);

    const afterPartial = applyAvailabilityConversion(doc, [{ lineIndex: 0, soldQty: 4 }], 'inv_1', 'INV-2026-0001');
    assert.equal(afterPartial.status, 'partial');
    assert.equal(afterPartial.convertedUnits, 4);
    assert.deepEqual(afterPartial.convertedInvoiceNumbers, ['INV-2026-0001']);

    const mergedPartial: AvailabilityDocument = { ...doc, ...afterPartial };
    const rem = getRemainingAvailabilityItems(mergedPartial);
    assert.equal(rem[0].remainingQty, 6);
    assert.equal(rem[1].remainingQty, 10);
    assert.equal(isAvailabilityCcvEligible(mergedPartial), true);

    const afterFull = applyAvailabilityConversion(
      mergedPartial,
      [
        { lineIndex: 0, soldQty: 6 },
        { lineIndex: 1, soldQty: 10 },
      ],
      'inv_2',
      'INV-2026-0002'
    );
    assert.equal(afterFull.status, 'converted');
    assert.equal(afterFull.convertedUnits, 20);
    assert.deepEqual(afterFull.convertedInvoiceNumbers, ['INV-2026-0001', 'INV-2026-0002']);
    assert.equal(isAvailabilityCcvEligible({ status: afterFull.status }), false);
  });

  it('computes pending summary across pending, partial, and converted docs', () => {
    const docs = [
      makeAvail({ id: 'a1', status: 'pending' }),
      makeAvail({ id: 'a2', status: 'partial', items: [{ ...makeAvail().items[0], convertedQty: 6 }] }),
      makeAvail({ id: 'a3', status: 'converted' }),
    ];
    const summary = getPendingSummary(docs);
    assert.equal(summary.pendingCount, 1);
    assert.equal(summary.partialCount, 1);
    assert.equal(summary.convertedCount, 1);
    assert.equal(summary.pendingUnits, 24);
  });

  it('includes pending/partial availability documents inside CCV pool labeled Availability (Pending)', () => {
    const pool = buildCcvInvoicePool({
      distributionSales: [],
      invoices: [],
      availabilities: [
        makeAvail({ id: 'a_pending', availNumber: 'AVAIL-1', status: 'pending' }),
        makeAvail({ id: 'a_done', availNumber: 'AVAIL-2', status: 'converted' }),
      ],
    });
    assert.equal(pool.eligibleInvoices.length, 1);
    const ref = pool.eligibleInvoices[0];
    assert.equal(ref.source, 'availability');
    assert.equal(ref.docLabel, 'Availability');
    assert.equal(ref.isPending, true);
    assert.equal(ref.invoiceNo, 'AVAIL-1');
    assert.equal(ref.invoiceKey, 'avail:a_pending');
    assert.equal(ref.items.length, 2);
  });
});
