import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecallWhatsAppNotice,
  findActiveBatchRecall,
  traceBatchRecallImpact,
} from './batchRecallEngine.ts';
import type { BatchRecall, Customer, DistributionSale, StockBatch } from '../types/erp.ts';

const baseRecall: BatchRecall = {
  id: 'rec_1',
  orgId: 'atlas-hq',
  recallNumber: 'RCL-2026-0001',
  recallDate: '2026-12-22',
  company: 'STERIES',
  prodCode: 'STR-101',
  prodName: 'Amoxil 500mg',
  batchCode: 'B-2409',
  severity: 'critical_drap',
  authorityRef: 'DRAP/2026/88',
  reason: 'Quality alert from manufacturer',
  status: 'active',
  createdBy: 'uid1',
  createdByName: 'Admin',
};

test('findActiveBatchRecall matches normalized product/batch codes and ignores resolved recalls', () => {
  assert.equal(findActiveBatchRecall('str101', 'b2409', [baseRecall])?.id, 'rec_1');
  assert.equal(findActiveBatchRecall('STR-101', 'OTHER', [baseRecall]), null);
  assert.equal(findActiveBatchRecall('STR-101', 'DEFAULT', [baseRecall]), null);
  assert.equal(
    findActiveBatchRecall('STR-101', 'B-2409', [{ ...baseRecall, status: 'resolved' }]),
    null
  );
});

test('traceBatchRecallImpact aggregates warehouse stock and affected pharmacies accurately', () => {
  const stockBatches: StockBatch[] = [
    {
      id: 'sb1',
      orgId: 'atlas-hq',
      company: 'STERIES',
      prodCode: 'STR-101',
      prodName: 'Amoxil 500mg',
      batchCode: 'B-2409',
      expiryDate: '2027-06',
      tp: 100,
      batchPrice: 100,
      closingUnits: 12,
      closingBonus: 2,
      date: '2026-12-01',
      createdBy: 'u1',
    },
    {
      id: 'sb2',
      orgId: 'atlas-hq',
      company: 'STERIES',
      prodCode: 'STR-101',
      prodName: 'Amoxil 500mg',
      batchCode: 'B-SAFE',
      tp: 100,
      batchPrice: 100,
      closingUnits: 50,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'u1',
    },
  ];
  const sales: DistributionSale[] = [
    {
      id: 's1',
      orgId: 'atlas-hq',
      custCode: 'C001',
      custName: 'City Pharmacy',
      custAdd1: 'Main Bazar',
      custAdd2: 'Lahore',
      custType: 'Retail',
      prodCode: 'STR-101',
      prodName: 'Amoxil 500mg',
      price: 118,
      invoiceNo: 'INV-101',
      date: '2026-12-05',
      isoDate: '2026-12-05',
      monthKey: '2026-12',
      batch: 'B2409',
      tradePrice: 100,
      unit: 10,
      bonus: 1,
      discount: 0,
      netValue: 1000,
      bookerCode: 'B1',
      bookerName: 'Ali',
      createdBy: 'u1',
    },
    {
      id: 's2',
      orgId: 'atlas-hq',
      custCode: 'C001',
      custName: 'City Pharmacy',
      custAdd1: 'Main Bazar',
      custAdd2: 'Lahore',
      custType: 'Retail',
      prodCode: 'STR-101',
      prodName: 'Amoxil 500mg',
      price: 118,
      invoiceNo: 'INV-109',
      date: '2026-12-10',
      isoDate: '2026-12-10',
      monthKey: '2026-12',
      batch: 'B-2409',
      tradePrice: 100,
      unit: 5,
      bonus: 0,
      discount: 0,
      netValue: 500,
      bookerCode: 'B1',
      bookerName: 'Ali',
      createdBy: 'u1',
    },
  ];
  const customers: Customer[] = [
    {
      id: 'c1',
      orgId: 'atlas-hq',
      custCode: 'C001',
      name: 'City Pharmacy',
      company: 'City Pharmacy',
      email: 'city@test.com',
      phone: '0300-1234567',
      creditLimit: 0,
      balance: 0,
      status: 'active',
      createdBy: 'u1',
    },
  ];

  const summary = traceBatchRecallImpact(baseRecall, stockBatches, sales, customers);
  assert.equal(summary.warehouseUnits, 12);
  assert.equal(summary.warehouseBonus, 2);
  assert.equal(summary.warehouseValue, 1200);
  assert.equal(summary.affectedPharmacies.length, 1);
  assert.equal(summary.affectedPharmacies[0].totalUnits, 15);
  assert.equal(summary.affectedPharmacies[0].totalBonus, 1);
  assert.deepEqual(summary.affectedPharmacies[0].invoiceNos, ['INV-101', 'INV-109']);
  assert.equal(summary.affectedPharmacies[0].phone, '0300-1234567');

  const msg = buildRecallWhatsAppNotice(baseRecall, summary.affectedPharmacies[0]);
  assert.match(msg, /RCL-2026-0001/);
  assert.match(msg, /B-2409/);
  assert.match(msg, /INV-101, INV-109/);
});
