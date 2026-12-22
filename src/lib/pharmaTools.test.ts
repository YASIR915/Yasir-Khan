import assert from 'node:assert/strict';
import test from 'node:test';
import type { Customer, DistributionSale, Product, StockBatch } from '../types/erp.ts';
import { pickFefoBatchNo } from './expiryAlerts.ts';
import { evaluateCustomerLicenseAlerts } from './licenseAlerts.ts';
import { computeReorderSuggestions } from './reorderPlanner.ts';

test('pickFefoBatchNo picks earliest non-expired stocked batch first', () => {
  const chosen = pickFefoBatchNo(
    [
      { batchNo: 'EXPIRED', expiryDate: '10/26', closingUnits: 20 },
      { batchNo: 'LATER', expiryDate: '12/28', closingUnits: 50 },
      { batchNo: 'SOON', expiryDate: '04/27', closingUnits: 10 },
      { batchNo: 'ZERO-SOON', expiryDate: '01/27', closingUnits: 0 },
    ],
    '2026-12-22'
  );
  assert.equal(chosen?.batchNo, 'SOON');
});

test('evaluateCustomerLicenseAlerts classifies drug license and form-9 expiry', () => {
  const base = {
    orgId: 'atlas-hq' as const,
    name: 'Test',
    email: 'a@b.com',
    creditLimit: 0,
    balance: 0,
    status: 'active' as const,
    createdBy: 'u1',
  };
  const customers: Customer[] = [
    { ...base, id: 'c1', company: 'City Care', licenseNo: 'L1', licenseExpiry: '2026-11-01' },
    { ...base, id: 'c2', company: 'Shifa Med', licenseNo: 'L2', licenseExpiry: '2027-01-10' },
    { ...base, id: 'c3', company: 'Ali Pharma', licenseNo: 'L3', licenseExpiry: '2028-06-01', form9Expiry: '2027-02-20' },
    { ...base, id: 'c4', company: 'Fresh Mart', licenseNo: 'L4', licenseExpiry: '2029-01-01' },
    { ...base, id: 'c5', company: 'No Lic Store' },
  ];
  const res = evaluateCustomerLicenseAlerts(customers, '2026-12-22', 90);
  assert.equal(res.expired.length, 1);
  assert.equal(res.critical.length, 1);
  assert.equal(res.expiring.length, 1);
  assert.equal(res.valid.length, 1);
  assert.equal(res.missing.length, 1);
  assert.equal(res.attentionCount, 3);
});

test('computeReorderSuggestions calculates velocity, cover days, and suggested qty', () => {
  const products: Product[] = [
    {
      id: 'p1',
      orgId: 'atlas-hq',
      sku: 'SKU1',
      name: 'Fast Tab',
      category: 'STERIES',
      unit: 'Pack',
      unitPrice: 120,
      costPrice: 100,
      stockQty: 0,
      reorderLevel: 10,
      status: 'active',
      createdBy: 'u1',
    },
    {
      id: 'p2',
      orgId: 'atlas-hq',
      sku: 'SKU2',
      name: 'Slow Syp',
      category: 'AGP',
      unit: 'Bottle',
      unitPrice: 200,
      costPrice: 150,
      stockQty: 40,
      reorderLevel: 5,
      status: 'active',
      createdBy: 'u1',
    },
  ];
  const batches: StockBatch[] = [
    {
      id: 'b1',
      orgId: 'atlas-hq',
      company: 'STERIES',
      prodCode: 'SKU1',
      prodName: 'Fast Tab',
      batchCode: 'B1',
      batchPrice: 100,
      closingUnits: 5,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'u1',
    },
  ];
  const sales: DistributionSale[] = [
    {
      id: 's1',
      orgId: 'atlas-hq',
      company: 'STERIES',
      date: '10/12/2026',
      isoDate: '2026-12-10',
      monthKey: '2026-12',
      invoiceNo: '1',
      custCode: 'C1',
      custName: 'Med',
      custAdd1: 'Area',
      custAdd2: '',
      custType: 'Pharmacy',
      prodCode: 'SKU1',
      prodName: 'Fast Tab',
      price: 140,
      batch: 'B1',
      tradePrice: 120,
      unit: 60,
      bonus: 0,
      discount: 0,
      netValue: 7200,
      bookerCode: 'B',
      bookerName: 'B',
      createdBy: 'u1',
    },
  ];
  const res = computeReorderSuggestions(products, batches, sales, '2026-12-22', {
    lookbackDays: 30,
    targetCoverDays: 30,
  });
  assert.equal(res.critical.length, 1);
  assert.equal(res.critical[0].prodCode, 'SKU1');
  assert.equal(res.critical[0].suggestedQty, 55); // 2/day * 30 - 5
  assert.equal(res.critical[0].estOrderValue, 5500);
  assert.equal(res.deadStock.length, 1);
  assert.equal(res.deadStock[0].prodCode, 'SKU2');
});
