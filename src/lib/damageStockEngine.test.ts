import test from 'node:test';
import assert from 'node:assert/strict';
import { getActiveDamagedQty, inspectBatchDamageHold } from './damageStockEngine.ts';
import type { DamagedStockEntry, StockBatch } from '../types/erp.ts';

const baseDamage: DamagedStockEntry = {
  id: 'dmg1',
  orgId: 'atlas-hq',
  damageNumber: 'DMG-2026-0001',
  damageDate: '2026-12-22',
  company: 'STERIES',
  prodCode: 'STR-101',
  prodName: 'Amoxil 500mg',
  batchCode: 'B-100',
  qty: 10,
  transferredQty: 0,
  remainingQty: 10,
  rate: 100,
  totalValue: 1000,
  reason: 'breakage',
  status: 'in_damage',
  createdBy: 'u1',
  createdByName: 'Admin',
};

test('getActiveDamagedQty sums only active damaged remaining units', () => {
  const entries: DamagedStockEntry[] = [
    baseDamage,
    { ...baseDamage, id: 'dmg2', status: 'partial_out', transferredQty: 4, remainingQty: 6 },
    { ...baseDamage, id: 'dmg3', status: 'transferred_out', transferredQty: 5, remainingQty: 0 },
    { ...baseDamage, id: 'dmg4', status: 'restored', remainingQty: 5 },
  ];
  assert.equal(getActiveDamagedQty('str101', 'b100', entries), 16);
  assert.equal(getActiveDamagedQty('OTHER', 'B-100', entries), 0);
});

test('inspectBatchDamageHold flags batch as fully in damage when saleable closingUnits is zero', () => {
  const zeroStock: StockBatch[] = [
    {
      id: 'sb1',
      orgId: 'atlas-hq',
      prodCode: 'STR-101',
      batchCode: 'B-100',
      batchPrice: 100,
      closingUnits: 0,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'u1',
    },
  ];
  const hold = inspectBatchDamageHold('STR-101', 'B-100', zeroStock, [baseDamage]);
  assert.equal(hold.damagedQty, 10);
  assert.equal(hold.saleableQty, 0);
  assert.equal(hold.isFullyInDamage, true);

  const partialStock: StockBatch[] = [{ ...zeroStock[0], closingUnits: 5 }];
  const partialHold = inspectBatchDamageHold('STR-101', 'B-100', partialStock, [baseDamage]);
  assert.equal(partialHold.damagedQty, 10);
  assert.equal(partialHold.saleableQty, 5);
  assert.equal(partialHold.isFullyInDamage, false);
});
