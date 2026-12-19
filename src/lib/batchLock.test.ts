import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPoBatchSummary,
  formatBatchExp,
  getAvailableProductBatches,
  normalizeBatchNo,
  normalizeExpiry,
  resolveLockedBatchForProduct,
} from './batchLock.ts';
import type { StockBatch } from '../types/erp.ts';

function makeBatch(overrides: Partial<StockBatch>): StockBatch {
  return {
    id: 'stk_1',
    orgId: 'atlas-hq',
    company: 'LISKO',
    prodCode: 'SKU-100',
    prodName: 'Panadol Extra',
    batchCode: 'DP5-002',
    batchPrice: 250,
    closingUnits: 50,
    closingBonus: 0,
    date: '2026-12-10',
    supplier: 'Lisko Pharma',
    createdBy: 'u1',
    ...overrides,
  };
}

test('normalizeBatchNo trims, collapses spaces, and uppercases', () => {
  assert.equal(normalizeBatchNo('  dp5-002  '), 'DP5-002');
  assert.equal(normalizeBatchNo('lot   12 a'), 'LOT 12 A');
  assert.equal(normalizeBatchNo(''), '');
  assert.equal(normalizeBatchNo(undefined), '');
});

test('normalizeExpiry converts ISO dates and full slash dates to MM/YY', () => {
  assert.equal(normalizeExpiry('2027-09-30'), '09/27');
  assert.equal(normalizeExpiry('2028-01'), '01/28');
  assert.equal(normalizeExpiry('9/2027'), '09/27');
  assert.equal(normalizeExpiry('9/27'), '09/27');
  assert.equal(normalizeExpiry('12/29'), '12/29');
  assert.equal(normalizeExpiry(''), '');
});

test('formatBatchExp joins normalized batch and expiry', () => {
  assert.equal(formatBatchExp('dp5-002', '2027-09-15'), 'DP5-002 09/27');
  assert.equal(formatBatchExp('dp5-002', ''), 'DP5-002');
  assert.equal(formatBatchExp('', '09/27'), 'EXP 09/27');
  assert.equal(formatBatchExp('', ''), '');
});

test('getAvailableProductBatches ignores DEFAULT and sorts stocked + newest batches first', () => {
  const batches: StockBatch[] = [
    makeBatch({ id: 'b1', batchCode: 'DEFAULT', closingUnits: 100 }),
    makeBatch({ id: 'b2', batchCode: 'OLD-01', closingUnits: 0, date: '2026-12-15', expiryDate: '06/27' }),
    makeBatch({ id: 'b3', batchCode: 'NEW-02', closingUnits: 40, date: '2026-12-18', expiryDate: '2028-11-30' }),
    makeBatch({ id: 'b4', batchCode: 'MID-01', closingUnits: 25, date: '2026-12-01', expiryDate: '03/28' }),
    makeBatch({ id: 'b5', prodCode: 'OTHER', prodName: 'Other Item', batchCode: 'OTH-99', closingUnits: 99 }),
  ];

  const options = getAvailableProductBatches(
    { sku: 'sku-100', name: 'Panadol Extra', category: 'LISKO', stockQty: 65 },
    batches
  );

  assert.deepEqual(
    options.map((o) => [o.batchNo, o.expiryDate, o.batchExp]),
    [
      ['NEW-02', '11/28', 'NEW-02 11/28'],
      ['MID-01', '03/28', 'MID-01 03/28'],
      ['OLD-01', '06/27', 'OLD-01 06/27'],
    ]
  );
});

test('resolveLockedBatchForProduct locks to purchased batch from stockBatches or product fallback', () => {
  const productOnly = {
    sku: 'SKU-200',
    name: 'Amoxil 500mg',
    category: 'STERIES',
    stockQty: 30,
    batchNo: 'amx-77',
    expiryDate: '2028-04',
  };
  const resolvedProduct = resolveLockedBatchForProduct(productOnly, []);
  assert.equal(resolvedProduct.isLocked, true);
  assert.equal(resolvedProduct.batchNo, 'AMX-77');
  assert.equal(resolvedProduct.expiryDate, '04/28');
  assert.equal(resolvedProduct.batchExp, 'AMX-77 04/28');

  const unbatched = resolveLockedBatchForProduct(
    { sku: 'SKU-999', name: 'Legacy Item', category: 'UNIHEB', stockQty: 10 },
    []
  );
  assert.equal(unbatched.isLocked, false);
  assert.equal(unbatched.batchExp, '');
  assert.equal(unbatched.options.length, 0);
});

test('resolveLockedBatchForProduct fills missing expiry in stockBatch from matching product record', () => {
  const batches: StockBatch[] = [
    makeBatch({ batchCode: 'DP5-002', expiryDate: undefined, closingUnits: 20 }),
  ];
  const resolved = resolveLockedBatchForProduct(
    {
      sku: 'SKU-100',
      name: 'Panadol Extra',
      category: 'LISKO',
      stockQty: 20,
      batchNo: 'DP5-002',
      expiryDate: '09/27',
    },
    batches
  );
  assert.equal(resolved.isLocked, true);
  assert.equal(resolved.batchNo, 'DP5-002');
  assert.equal(resolved.expiryDate, '09/27');
  assert.equal(resolved.batchExp, 'DP5-002 09/27');
  assert.equal(resolved.options.length, 1);
});

test('buildPoBatchSummary deduplicates and formats batch summary string', () => {
  const summary = buildPoBatchSummary([
    { batchNo: 'dp5-002', expiryDate: '2027-09' },
    { batchNo: 'DP5-002', expiryDate: '09/27' },
    { batchNo: 'st-09', expiryDate: '12/28' },
    { batchNo: '', expiryDate: '' },
  ]);
  assert.equal(summary, 'DP5-002 (09/27), ST-09 (12/28)');
});
