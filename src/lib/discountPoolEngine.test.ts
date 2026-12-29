import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscountPoolEntry,
  computeAdjustedProfitWithDiscounts,
  flattenDiscountReportRows,
  mergeDiscountPoolEntries,
  summarizeDiscountClaims,
} from './discountPoolEngine';
import { calcDualLineDiscount } from './opsEnhancementsEngine';

test('buildDiscountPoolEntry pools negative normal discount and tracks bonus + special', () => {
  const dual = calcDualLineDiscount({
    grossAmount: 1000,
    normalDiscountPct: -5,
    specialDiscountPct: 20,
  });
  const entry = buildDiscountPoolEntry({
    invoiceId: 'inv-1',
    invoiceNumber: 'INV-101',
    issueDate: '2026-12-29',
    customerName: 'Al-Shifa Pharmacy',
    salesmanName: 'Yasir',
    lines: [
      {
        productId: 'p1',
        productName: 'Tab X',
        company: 'LISKO',
        qty: 10,
        bonus: 2,
        tp: 100,
        grossAmount: 1000,
        normalDiscountPct: dual.normalDiscountPct,
        normalDiscountAmount: dual.normalDiscountAmount,
        specialDiscountPct: dual.specialDiscountPct,
        specialDiscountAmount: dual.specialDiscountAmount,
        totalDiscountPct: dual.totalDiscountPct,
        totalDiscountAmount: dual.totalDiscountAmount,
      },
    ],
  });

  assert.equal(entry.totalNormalDiscountAmount, -50);
  assert.equal(entry.totalNegativeNormalPoolAmount, 50);
  assert.equal(entry.totalPositiveNormalDiscountAmount, 0);
  assert.equal(entry.totalSpecialDiscountAmount, 200);
  assert.equal(entry.totalPositiveDiscountAmount, 200);
  assert.equal(entry.totalCombinedDiscountAmount, 150);
  assert.equal(entry.totalBonusQty, 2);
});

test('flattenDiscountReportRows filters void, date range, company, and search', () => {
  const active = buildDiscountPoolEntry({
    invoiceId: 'inv-a',
    invoiceNumber: 'INV-201',
    issueDate: '2026-12-20',
    customerName: 'City Care',
    lines: [
      {
        productId: 'p1',
        productName: 'Amoxil',
        company: 'LISKO',
        qty: 10,
        bonus: 1,
        tp: 100,
        grossAmount: 1000,
        normalDiscountPct: -5,
        normalDiscountAmount: -50,
        specialDiscountPct: 20,
        specialDiscountAmount: 200,
        totalDiscountPct: 15,
        totalDiscountAmount: 150,
      },
      {
        productId: 'p2',
        productName: 'Panadol',
        company: 'GSK',
        qty: 5,
        bonus: 0,
        tp: 200,
        grossAmount: 1000,
        normalDiscountPct: 3,
        normalDiscountAmount: 30,
        specialDiscountPct: 7,
        specialDiscountAmount: 70,
        totalDiscountPct: 10,
        totalDiscountAmount: 100,
      },
    ],
  });
  const voided = {
    ...buildDiscountPoolEntry({
      invoiceId: 'inv-v',
      invoiceNumber: 'INV-202',
      issueDate: '2026-12-21',
      customerName: 'Void Party',
      lines: [
        {
          productId: 'p3',
          productName: 'Void Item',
          company: 'LISKO',
          qty: 1,
          bonus: 0,
          tp: 500,
          grossAmount: 500,
          normalDiscountPct: -5,
          normalDiscountAmount: -25,
          specialDiscountPct: 0,
          specialDiscountAmount: 0,
          totalDiscountPct: 0,
          totalDiscountAmount: 0,
        },
      ],
    }),
    status: 'void' as const,
  };

  const allActive = flattenDiscountReportRows([active, voided]);
  assert.equal(allActive.length, 2);

  const liskoOnly = flattenDiscountReportRows([active, voided], { company: 'LISKO' });
  assert.equal(liskoOnly.length, 1);
  assert.equal(liskoOnly[0].negativeNormalPoolAmount, 50);
  assert.equal(liskoOnly[0].profitEffect, -150);

  const searched = flattenDiscountReportRows([active, voided], { search: 'panadol' });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].company, 'GSK');
  assert.equal(searched[0].profitEffect, -100);

  const outOfRange = flattenDiscountReportRows([active], { fromDate: '2026-12-25' });
  assert.equal(outOfRange.length, 0);
});

test('summarizeDiscountClaims and computeAdjustedProfitWithDiscounts match profit rules', () => {
  const entry = buildDiscountPoolEntry({
    invoiceId: 'inv-p',
    invoiceNumber: 'INV-301',
    issueDate: '2026-12-29',
    customerName: 'Medical Hall',
    lines: [
      {
        productId: 'p1',
        productName: 'Item 1',
        company: 'LISKO',
        qty: 10,
        bonus: 2,
        tp: 100,
        grossAmount: 1000,
        normalDiscountPct: -5,
        normalDiscountAmount: -50,
        specialDiscountPct: 20,
        specialDiscountAmount: 200,
        totalDiscountPct: 15,
        totalDiscountAmount: 150,
      },
      {
        productId: 'p2',
        productName: 'Item 2',
        company: 'LISKO',
        qty: 10,
        bonus: 1,
        tp: 100,
        grossAmount: 1000,
        normalDiscountPct: 3,
        normalDiscountAmount: 30,
        specialDiscountPct: 7,
        specialDiscountAmount: 70,
        totalDiscountPct: 10,
        totalDiscountAmount: 100,
      },
    ],
  });

  const rows = flattenDiscountReportRows([entry]);
  const summary = summarizeDiscountClaims(rows);
  assert.equal(summary.invoiceCount, 1);
  assert.equal(summary.totalNegativeNormalPool, 50);
  assert.equal(summary.totalPositiveNormal, 30);
  assert.equal(summary.totalSpecial, 270);
  assert.equal(summary.totalPositiveAll, 300);
  assert.equal(summary.totalCombinedPrinted, 250);
  assert.equal(summary.netProfitDiscountEffect, -250);
  assert.equal(summary.totalBonusQty, 3);

  const adj = computeAdjustedProfitWithDiscounts(1000, summary);
  assert.equal(adj.negativeNormalPoolAdd, 50);
  assert.equal(adj.positiveDiscountLess, 300);
  assert.equal(adj.netDiscountAdjustment, -250);
  assert.equal(adj.adjustedNetProfit, 750);
});

test('mergeDiscountPoolEntries prefers server entry on same invoiceId', () => {
  const local = buildDiscountPoolEntry({
    invoiceId: 'inv-1',
    invoiceNumber: 'INV-1',
    issueDate: '2026-12-28',
    customerName: 'Local Copy',
    lines: [],
  });
  const server = buildDiscountPoolEntry({
    invoiceId: 'inv-1',
    invoiceNumber: 'INV-1',
    issueDate: '2026-12-28',
    customerName: 'Server Authority',
    lines: [],
  });
  const merged = mergeDiscountPoolEntries([server], [local]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].customerName, 'Server Authority');
});
