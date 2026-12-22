import assert from 'node:assert/strict';
import test from 'node:test';
import type { StockBatch } from '../types/erp.ts';
import {
  classifyExpiryDays,
  evaluateStockExpiryAlerts,
  formatDaysLeftLabel,
  resolveExpiryIsoDate,
} from './expiryAlerts.ts';

function makeBatch(overrides: Partial<StockBatch>): StockBatch {
  return {
    id: overrides.id || 'b1',
    orgId: 'atlas-hq',
    company: overrides.company || 'STERIES',
    prodCode: overrides.prodCode || 'P001',
    prodName: overrides.prodName || 'Sample Tab 500mg',
    batchCode: overrides.batchCode || 'B-01',
    expiryDate: overrides.expiryDate,
    batchPrice: overrides.batchPrice ?? 100,
    closingUnits: overrides.closingUnits ?? 10,
    closingBonus: overrides.closingBonus ?? 0,
    date: overrides.date || '2026-12-01',
    createdBy: 'u1',
  };
}

test('resolveExpiryIsoDate preserves exact dates and maps MM-YYYY to month-end', () => {
  assert.deepEqual(resolveExpiryIsoDate('2027-02-15'), {
    expiryMonth: '02-2027',
    expiryIso: '2027-02-15',
  });
  assert.deepEqual(resolveExpiryIsoDate('04-2027'), {
    expiryMonth: '04-2027',
    expiryIso: '2027-04-30',
  });
  assert.deepEqual(resolveExpiryIsoDate('Feb-2028'), {
    expiryMonth: '02-2028',
    expiryIso: '2028-02-29',
  });
  assert.deepEqual(resolveExpiryIsoDate(''), { expiryMonth: '', expiryIso: null });
});

test('classifyExpiryDays categorizes expired, critical, short, safe, and missing', () => {
  assert.equal(classifyExpiryDays(-1, 180, 30), 'expired');
  assert.equal(classifyExpiryDays(0, 180, 30), 'critical');
  assert.equal(classifyExpiryDays(30, 180, 30), 'critical');
  assert.equal(classifyExpiryDays(31, 180, 30), 'short');
  assert.equal(classifyExpiryDays(180, 180, 30), 'short');
  assert.equal(classifyExpiryDays(181, 180, 30), 'safe');
  assert.equal(classifyExpiryDays(null, 180, 30), 'missing');
  assert.equal(formatDaysLeftLabel(-5), 'Expired 5d ago');
  assert.equal(formatDaysLeftLabel(0), 'Expires today');
  assert.equal(formatDaysLeftLabel(12), '12 days left');
});

test('evaluateStockExpiryAlerts splits stock accurately and skips zero-qty by default', () => {
  const batches: StockBatch[] = [
    makeBatch({ id: 'exp', company: 'STERIES', expiryDate: '2026-11-30', closingUnits: 5, batchPrice: 200 }),
    makeBatch({ id: 'crit', company: 'STERIES', expiryDate: '2027-01-10', closingUnits: 10, batchPrice: 150 }),
    makeBatch({ id: 'short', company: 'AGP', expiryDate: '04-2027', closingUnits: 20, batchPrice: 50 }),
    makeBatch({ id: 'safe', company: 'AGP', expiryDate: '12-2028', closingUnits: 100, batchPrice: 80 }),
    makeBatch({ id: 'zero', company: 'AGP', expiryDate: '2026-10-01', closingUnits: 0, closingBonus: 0, batchPrice: 500 }),
    makeBatch({ id: 'miss', company: 'GETZ', expiryDate: '', closingUnits: 3, batchPrice: 100 }),
  ];

  const summary = evaluateStockExpiryAlerts(batches, '2026-12-22', { alertDays: 180, criticalDays: 30 });
  assert.equal(summary.expired.length, 1);
  assert.equal(summary.critical.length, 1);
  assert.equal(summary.short.length, 1);
  assert.equal(summary.safe.length, 1);
  assert.equal(summary.missing.length, 1);
  assert.equal(summary.attentionCount, 3);
  assert.equal(summary.expiredValue, 1000);
  assert.equal(summary.criticalValue, 1500);
  assert.equal(summary.shortValue, 1000);
  assert.equal(summary.valueAtRisk, 3500);
  assert.equal(summary.companyBreakdown[0].company, 'STERIES');
  assert.equal(summary.companyBreakdown[0].attentionCount, 2);

  const withZero = evaluateStockExpiryAlerts(batches, '2026-12-22', {
    alertDays: 180,
    criticalDays: 30,
    includeZeroQty: true,
  });
  assert.equal(withZero.expired.length, 2);
});
