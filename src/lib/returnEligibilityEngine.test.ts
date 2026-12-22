import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkSalesReturnEligibility,
  getCustomerPurchasedItems,
  parseBatchToken,
} from './returnEligibilityEngine.ts';
import type { DistributionSale, PharmaReturn } from '../types/erp.ts';

const sampleSales: DistributionSale[] = [
  {
    id: 's1',
    orgId: 'atlas-hq',
    company: 'LISKO',
    custCode: 'C101',
    custName: 'Al-Shifa Pharmacy',
    custAdd1: '',
    custAdd2: '',
    custType: 'Pharmacy',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    price: 100,
    invoiceNo: 'INV-1001',
    date: '2026-09-10',
    isoDate: '2026-09-10',
    monthKey: '2026-09',
    batch: 'B123 05/27',
    tradePrice: 85,
    unit: 10,
    bonus: 2,
    discount: 0,
    netValue: 850,
    bookerCode: 'M1',
    bookerName: 'Ali',
    createdBy: 'u1',
  },
];

const priorReturns: PharmaReturn[] = [
  {
    id: 'r1',
    orgId: 'atlas-hq',
    returnNumber: 'SRN-2026-00001',
    returnType: 'sales_return',
    returnDate: '2026-10-01',
    company: 'LISKO',
    partyCode: 'C101',
    partyName: 'Al-Shifa Pharmacy',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    batchCode: 'B123',
    qty: 5,
    rate: 85,
    totalAmount: 425,
    condition: 'short_expiry',
    status: 'approved',
    createdBy: 'u1',
    createdByName: 'Ali',
  },
];

test('parseBatchToken extracts batch code without expiry suffix', () => {
  assert.equal(parseBatchToken('b123 05/27'), 'B123');
  assert.equal(parseBatchToken('LOT-99 / 12-2028'), 'LOT-99');
  assert.equal(parseBatchToken('DEFAULT'), '');
});

test('checkSalesReturnEligibility approves exact sold batch within remaining returnable qty', () => {
  const res = checkSalesReturnEligibility({
    partyCode: 'C101',
    partyName: 'Al-Shifa Pharmacy',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    batchCode: 'B123',
    qty: 4,
    distributionSales: sampleSales,
    existingReturns: priorReturns,
  });
  assert.equal(res.eligible, true);
  assert.equal(res.status, 'matched');
  assert.equal(res.soldQty, 12);
  assert.equal(res.alreadyReturnedQty, 5);
  assert.equal(res.remainingReturnableQty, 7);
});

test('checkSalesReturnEligibility blocks mismatched batch, unsold item, excess qty, and unknown customer', () => {
  const wrongBatch = checkSalesReturnEligibility({
    partyCode: 'C101',
    partyName: 'Al-Shifa Pharmacy',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    batchCode: 'B999',
    qty: 1,
    distributionSales: sampleSales,
    existingReturns: priorReturns,
  });
  assert.equal(wrongBatch.eligible, false);
  assert.equal(wrongBatch.status, 'batch_mismatch');

  const overQty = checkSalesReturnEligibility({
    partyCode: 'C101',
    partyName: 'Al-Shifa Pharmacy',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    batchCode: 'B123',
    qty: 8,
    distributionSales: sampleSales,
    existingReturns: priorReturns,
  });
  assert.equal(overQty.eligible, false);
  assert.equal(overQty.status, 'qty_exceeded');

  const wrongItem = checkSalesReturnEligibility({
    partyCode: 'C101',
    partyName: 'Al-Shifa Pharmacy',
    prodCode: 'P999',
    prodName: 'Augmentin',
    batchCode: 'B123',
    qty: 1,
    distributionSales: sampleSales,
  });
  assert.equal(wrongItem.eligible, false);
  assert.equal(wrongItem.status, 'item_not_sold');

  const unknownCust = checkSalesReturnEligibility({
    partyCode: 'C999',
    partyName: 'New Medical Store',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    batchCode: 'B123',
    qty: 1,
    distributionSales: sampleSales,
  });
  assert.equal(unknownCust.eligible, false);
  assert.equal(unknownCust.status, 'customer_no_history');
});

test('getCustomerPurchasedItems groups items and remaining returnable batches', () => {
  const items = getCustomerPurchasedItems({
    partyCode: 'C101',
    partyName: 'Al-Shifa Pharmacy',
    distributionSales: sampleSales,
    existingReturns: priorReturns,
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].batches[0].batchCode, 'B123');
  assert.equal(items[0].batches[0].remainingReturnableQty, 7);
});
