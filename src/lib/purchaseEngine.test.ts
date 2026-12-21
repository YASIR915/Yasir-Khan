import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePurchaseLine,
  computePurchaseTotals,
  discountAmountToPct,
  discountPctToAmount,
  findDuplicateCompanyInvoice,
  formatAnnualGrnNumber,
  getGrnCounterDocId,
  previewNextGrnNumber,
  summarizePurchaseTax,
} from './purchaseEngine.ts';

test('annual GRN numbering resets to 0001 each calendar year (e.g. 2027)', () => {
  const existing = [
    { grnNumber: 'GRN-2026-0001', grnYear: 2026, grnSequence: 1, orderDate: '2026-06-12' },
    { grnNumber: 'GRN-2026-0014', grnYear: 2026, grnSequence: 14, orderDate: '2026-12-20' },
  ];

  const next2026 = previewNextGrnNumber(existing, '2026-12-21');
  assert.equal(next2026.grnNumber, 'GRN-2026-0015');
  assert.equal(next2026.counterId, 'grn_2026');

  const next2027 = previewNextGrnNumber(existing, '2027-01-01');
  assert.equal(next2027.year, 2027);
  assert.equal(next2027.sequence, 1);
  assert.equal(next2027.grnNumber, 'GRN-2027-0001');
  assert.equal(next2027.counterId, 'grn_2027');

  assert.equal(formatAnnualGrnNumber(2027, 7), 'GRN-2027-0007');
  assert.equal(getGrnCounterDocId(2027), 'grn_2027');
});

test('carton adjustment computes effective quantity, bonus, discount, and line total', () => {
  const shortLine = computePurchaseLine({
    unitsPerCarton: 12,
    cartons: 10,
    looseUnits: 4,
    cartonAdjustment: -2,
    bonusQty: 5,
    unitCost: 100,
    discountAmount: 200,
  });

  assert.equal(shortLine.baseUnits, 124);
  assert.equal(shortLine.adjustedUnits, -24);
  assert.equal(shortLine.effectiveQty, 100);
  assert.equal(shortLine.bonusQty, 5);
  assert.equal(shortLine.grossAmount, 10000);
  assert.equal(shortLine.discountAmount, 200);
  assert.equal(shortLine.lineTotal, 9800);

  const excessLine = computePurchaseLine({
    unitsPerCarton: 10,
    cartons: 5,
    looseUnits: 0,
    cartonAdjustment: 1,
    unitCost: 50,
  });
  assert.equal(excessLine.effectiveQty, 60);
  assert.equal(excessLine.lineTotal, 3000);
});

test('sales tax and WHT u/s 236G calculate accurately on subtotal + sales tax basis', () => {
  const line = computePurchaseLine({
    unitsPerCarton: 1,
    cartons: 0,
    looseUnits: 100,
    unitCost: 100,
  });
  const totals = computePurchaseTotals([line], {
    salesTaxRate: 18,
    wht236gRate: 0.1,
  });

  assert.equal(totals.subtotal, 10000);
  assert.equal(totals.salesTaxAmount, 1800);
  // WHT 236G = (10000 + 1800) * 0.1% = 11.80
  assert.equal(totals.wht236gAmount, 11.8);
  assert.equal(totals.grandTotal, 11811.8);
});

test('duplicate company invoice detection is vendor-scoped, case-insensitive, and ignores cancelled POs', () => {
  const orders = [
    { id: 'po_1', vendorId: 'v1', companyInvoiceNo: 'LKO-INV-8841', status: 'received' },
    { id: 'po_2', vendorId: 'v1', companyInvoiceNo: 'LKO-OLD-11', status: 'cancelled' },
  ];

  assert.equal(findDuplicateCompanyInvoice(orders, 'v1', '  lko-inv-8841 ')?.id, 'po_1');
  assert.equal(findDuplicateCompanyInvoice(orders, 'v1', 'LKO-INV-8841', 'po_1'), null);
  assert.equal(findDuplicateCompanyInvoice(orders, 'v2', 'LKO-INV-8841'), null);
  assert.equal(findDuplicateCompanyInvoice(orders, 'v1', 'LKO-OLD-11'), null);
});

test('summarizePurchaseTax aggregates active orders and excludes cancelled records', () => {
  const summary = summarizePurchaseTax([
    {
      vendorId: 'v1',
      vendorName: 'Lisko Pharma',
      status: 'received',
      subtotal: 10000,
      salesTaxAmount: 1800,
      wht236gAmount: 11.8,
      totalAmount: 11811.8,
      totalCartons: 10,
      cartonAdjustmentTotal: -1,
      companyInvoiceNo: 'INV-A1',
    },
    {
      vendorId: 'v2',
      vendorName: 'MedCorp',
      status: 'cancelled',
      subtotal: 5000,
      salesTaxAmount: 900,
      wht236gAmount: 5.9,
      totalAmount: 5905.9,
      totalCartons: 5,
      cartonAdjustmentTotal: 0,
      companyInvoiceNo: 'INV-C1',
    },
  ]);

  assert.equal(summary.count, 1);
  assert.equal(summary.withCompanyInvCount, 1);
  assert.equal(summary.totalSubtotal, 10000);
  assert.equal(summary.totalSalesTax, 1800);
  assert.equal(summary.totalWht236g, 11.8);
  assert.equal(summary.totalGrand, 11811.8);
  assert.equal(summary.totalCartons, 10);
  assert.equal(summary.totalCartonAdj, -1);
  assert.equal(summary.byVendor.length, 1);
  assert.equal(summary.byVendor[0].vendorName, 'Lisko Pharma');
});

test('purchase discountPct auto-calculates discountAmount and clamps 0-100', () => {
  const line = computePurchaseLine({
    unitsPerCarton: 12,
    cartons: 10,
    looseUnits: 0,
    unitCost: 100,
    discountPct: 12.5,
  });

  assert.equal(line.effectiveQty, 120);
  assert.equal(line.grossAmount, 12000);
  assert.equal(line.discountPct, 12.5);
  assert.equal(line.discountAmount, 1500);
  assert.equal(line.lineTotal, 10500);

  // Changing carton adjustment recalculates percentage discount automatically
  const adjusted = computePurchaseLine({
    unitsPerCarton: 12,
    cartons: 10,
    cartonAdjustment: -2,
    unitCost: 100,
    discountPct: 12.5,
  });
  assert.equal(adjusted.grossAmount, 9600);
  assert.equal(adjusted.discountAmount, 1200);
  assert.equal(adjusted.lineTotal, 8400);

  // Clamp over 100%
  const over = computePurchaseLine({
    unitsPerCarton: 1,
    looseUnits: 10,
    unitCost: 50,
    discountPct: 150,
  });
  assert.equal(over.discountPct, 100);
  assert.equal(over.discountAmount, 500);
  assert.equal(over.lineTotal, 0);

  // Helpers round-trip safely
  assert.equal(discountPctToAmount(2000, 7.5), 150);
  assert.equal(discountAmountToPct(2000, 150), 7.5);
  assert.equal(discountAmountToPct(0, 150), 0);
});
