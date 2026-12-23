import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Customer, DistributionSale, ItemNetRate, Product, StockBatch } from '../types/erp.ts';
import {
  buildProductLockMetaMap,
  clearInvoiceLockFieldFromConfig,
  countActiveInvoiceLocks,
  filterBatchesByExpiryLock,
  filterCustomersByLocks,
  filterProductsByLocks,
  getUniqueAreaOptions,
  getUniqueCityOptions,
  getUniqueCompanyOptions,
  getUniqueGroupOptions,
  hasAnyInvoiceLock,
  isBatchAllowedByExpiryLock,
  sanitizeInvoiceLocks,
} from './invoiceLocksEngine.ts';

function makeCustomer(overrides: Partial<Customer>): Customer {
  return {
    id: overrides.id || 'c1',
    orgId: 'atlas-hq',
    custCode: overrides.custCode || '101',
    name: overrides.name || 'Owner',
    company: overrides.company || 'Test Pharmacy',
    email: 'a@b.com',
    address: overrides.address || '',
    creditLimit: 50000,
    balance: 0,
    status: 'active',
    createdBy: 'u1',
  };
}

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: overrides.id || 'p1',
    orgId: 'atlas-hq',
    sku: overrides.sku || 'SKU1',
    name: overrides.name || 'Product 1',
    category: overrides.category || 'Tablets',
    unit: 'Box',
    costPrice: 100,
    unitPrice: 150,
    stockQty: 50,
    reorderLevel: 5,
    status: 'active',
    createdBy: 'u1',
  };
}

function makeSale(overrides: Partial<DistributionSale>): DistributionSale {
  return {
    id: overrides.id || 's1',
    orgId: 'atlas-hq',
    company: overrides.company || '',
    custCode: overrides.custCode || '101',
    custName: overrides.custName || 'Test Pharmacy',
    custAdd1: overrides.custAdd1 || '',
    custAdd2: overrides.custAdd2 || '',
    custType: 'Pharmacy',
    prodCode: overrides.prodCode || 'SKU1',
    prodName: overrides.prodName || 'Product 1',
    price: 100,
    invoiceNo: 'INV-1',
    date: '2026-01-01',
    isoDate: '2026-01-01',
    monthKey: '2026-01',
    batch: 'B1',
    tradePrice: 100,
    unit: 1,
    bonus: 0,
    discount: 0,
    netValue: 100,
    bookerCode: 'B1',
    bookerName: 'Ali',
    createdBy: 'u1',
  };
}

describe('invoiceLocksEngine', () => {
  it('filters customers by Area Lock and City Lock from address and distribution sales', () => {
    const customers = [
      makeCustomer({ id: 'c1', custCode: '101', company: 'Al-Shifa', address: 'Saddar Bazaar, Peshawar' }),
      makeCustomer({ id: 'c2', custCode: '102', company: 'City Medicos', address: 'Kohat Road, Peshawar' }),
      makeCustomer({ id: 'c3', custCode: '103', company: 'Hangu Care', address: 'Main Chowk' }),
    ];
    const distSales = [
      makeSale({ custCode: '103', custName: 'Hangu Care', custAdd1: 'Hangu Bazaar', custAdd2: 'Kohat' }),
    ];

    const areaOptions = getUniqueAreaOptions(customers, distSales);
    assert.ok(areaOptions.includes('Saddar Bazaar'));
    assert.ok(areaOptions.includes('Hangu Bazaar'));

    const cityOptions = getUniqueCityOptions(customers, distSales);
    assert.ok(cityOptions.includes('Peshawar'));
    assert.ok(cityOptions.includes('Kohat'));

    const saddarOnly = filterCustomersByLocks(customers, distSales, { area: 'saddar' });
    assert.deepEqual(saddarOnly.map((c) => c.id), ['c1']);

    const peshawarOnly = filterCustomersByLocks(customers, distSales, { city: 'Peshawar' });
    assert.deepEqual(peshawarOnly.map((c) => c.id), ['c1', 'c2']);

    const kohatOnly = filterCustomersByLocks(customers, distSales, { city: 'Kohat' });
    assert.deepEqual(kohatOnly.map((c) => c.id), ['c3']);

    const combo = filterCustomersByLocks(customers, distSales, { area: 'Kohat Road', city: 'Peshawar' });
    assert.deepEqual(combo.map((c) => c.id), ['c2']);
  });

  it('filters products by Company Lock and Group Lock across settings, itemRates, stockBatches, and category', () => {
    const products = [
      makeProduct({ id: 'p1', sku: 'P001', name: 'Panadol', category: 'Analgesic' }),
      makeProduct({ id: 'p2', sku: 'P002', name: 'Augmentin', category: 'Antibiotics' }),
      makeProduct({ id: 'p3', sku: 'P003', name: 'Risek', category: 'Gastro' }),
    ];
    const itemRates: ItemNetRate[] = [
      {
        id: 'r1',
        orgId: 'atlas-hq',
        company: 'GSK',
        itemGroup: 'General',
        prodCode: 'P001',
        prodName: 'Panadol',
        netCostRate: 50,
        updatedBy: 'u1',
      },
    ];
    const stockBatches: StockBatch[] = [
      {
        id: 'b1',
        orgId: 'atlas-hq',
        company: 'GSK',
        prodCode: 'P002',
        prodName: 'Augmentin',
        batchCode: 'AUG1',
        batchPrice: 200,
        closingUnits: 10,
        closingBonus: 0,
        date: '2026-01-01',
        createdBy: 'u1',
      },
    ];
    const settings = {
      principalCompanies: ['Getz'],
      itemGroups: ['Getz::GI Care'],
      itemGroupMappings: ['Getz::GI Care::P003'],
    };

    const metaMap = buildProductLockMetaMap(products, itemRates, stockBatches, [], settings);
    assert.deepEqual(getUniqueCompanyOptions(metaMap, settings), ['Getz', 'GSK']);
    assert.ok(getUniqueGroupOptions(metaMap, settings).includes('GI Care'));
    assert.ok(getUniqueGroupOptions(metaMap, settings).includes('Antibiotics'));

    const gskOnly = filterProductsByLocks(products, metaMap, { company: 'GSK' });
    assert.deepEqual(gskOnly.map((p) => p.id), ['p1', 'p2']);

    const getzGi = filterProductsByLocks(products, metaMap, { company: 'Getz', group: 'GI Care' });
    assert.deepEqual(getzGi.map((p) => p.id), ['p3']);

    const abxOnly = filterProductsByLocks(products, metaMap, { group: 'Antibiotics' });
    assert.deepEqual(abxOnly.map((p) => p.id), ['p2']);
  });

  it('enforces Short Expiry Lock strictly greater than minExpiryDays', () => {
    const refDate = '2026-01-01'; // +120 days = 2026-05-01, +121 days = 2026-05-02

    assert.equal(isBatchAllowedByExpiryLock('2026-05-02', refDate, 120).allowed, true);
    assert.equal(isBatchAllowedByExpiryLock('2026-05-01', refDate, 120).allowed, false); // exact 120 blocked
    assert.equal(isBatchAllowedByExpiryLock('2026-03-01', refDate, 120).allowed, false); // <120 blocked
    assert.equal(isBatchAllowedByExpiryLock('2025-12-31', refDate, 120).allowed, false); // expired blocked
    assert.equal(isBatchAllowedByExpiryLock('', refDate, 120).allowed, false); // missing blocked
    assert.equal(isBatchAllowedByExpiryLock('', refDate, null).allowed, true); // unlocked allows all

    const filtered = filterBatchesByExpiryLock(
      [
        { batchNo: 'B-EXPIRED', expiryDate: '2025-12-20' },
        { batchNo: 'B-EXACT120', expiryDate: '2026-05-01' },
        { batchNo: 'B-121', expiryDate: '2026-05-02' },
        { batchNo: 'B-MONTH-OK', expiryDate: '06/2026' },
        { batchNo: 'B-MISSING', expiryDate: '' },
      ],
      refDate,
      120
    );
    assert.deepEqual(filtered.map((b) => b.batchNo), ['B-121', 'B-MONTH-OK']);
  });

  it('tracks active lock count, sanitizes input, and clears individual locks cleanly', () => {
    const cfg = sanitizeInvoiceLocks({
      area: '  Saddar  ',
      salesmanId: 'sm1',
      salesmanName: 'Ateeq',
      minExpiryDays: 120.8,
      company: '',
    });
    assert.equal(cfg.area, 'Saddar');
    assert.equal(cfg.salesmanName, 'Ateeq');
    assert.equal(cfg.minExpiryDays, 120);
    assert.equal(cfg.company, undefined);
    assert.equal(hasAnyInvoiceLock(cfg), true);
    assert.equal(countActiveInvoiceLocks(cfg), 3);

    const unlockedSalesman = clearInvoiceLockFieldFromConfig(cfg, 'salesman');
    assert.equal(unlockedSalesman.salesmanId, undefined);
    assert.equal(unlockedSalesman.salesmanName, undefined);
    assert.equal(countActiveInvoiceLocks(unlockedSalesman), 2);
  });
});
