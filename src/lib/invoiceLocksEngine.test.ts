import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Customer, DistributionSale, Invoice, ItemNetRate, Product, StockBatch } from '../types/erp.ts';
import {
  buildProductLockMetaMap,
  checkAvailableStockLock,
  checkCashOnlyPartyLock,
  checkCreditLimitLock,
  checkDuplicateSameDayLock,
  checkInvoiceDateLock,
  checkLineDiscountBonusLock,
  checkOverdueBillsLock,
  clearInvoiceLockFieldFromConfig,
  countActiveInvoiceLocks,
  filterBatchesByExpiryLock,
  filterCustomersByLocks,
  filterProductsByLocks,
  getUniqueAreaOptions,
  getUniqueCityOptions,
  getUniqueCompanyOptions,
  getUniqueCustTypeOptions,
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
    custType: overrides.custType,
    creditLimit: overrides.creditLimit ?? 50000,
    balance: overrides.balance ?? 0,
    status: 'active',
    cashOnly: overrides.cashOnly,
    cashOnlyReason: overrides.cashOnlyReason,
    createdBy: 'u1',
  };
}

function makeInvoice(overrides: Partial<Invoice>): Invoice {
  return {
    id: overrides.id || 'inv1',
    orgId: 'atlas-hq',
    invoiceNumber: overrides.invoiceNumber || 'INV-2026-0001',
    customerId: overrides.customerId || 'c1',
    customerName: overrides.customerName || 'Test Pharmacy',
    status: overrides.status || 'issued',
    issueDate: overrides.issueDate || '2026-01-01',
    dueDate: overrides.dueDate || '2026-01-15',
    subtotal: 1000,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: overrides.totalAmount ?? 1000,
    itemCount: overrides.itemCount ?? 1,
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

  it('filters customers by Party Type Lock (#5)', () => {
    const customers = [
      makeCustomer({ id: 'c1', company: 'City Pharmacy', custType: 'Pharmacy' }),
      makeCustomer({ id: 'c2', company: 'Al-Shifa Hospital', custType: 'Hospital' }),
      makeCustomer({ id: 'c3', company: 'Dr. Khan', custType: 'Doctor' }),
    ];
    const types = getUniqueCustTypeOptions(customers);
    assert.ok(types.includes('Hospital'));
    assert.ok(types.includes('Wholesale'));
    const hospOnly = filterCustomersByLocks(customers, [], { custType: 'hospital' });
    assert.deepEqual(hospOnly.map((c) => c.id), ['c2']);
  });

  it('enforces Credit Limit and Overdue Bills Lock (#2)', () => {
    const cust = makeCustomer({ id: 'c1', company: 'City Pharmacy', balance: 45000, creditLimit: 50000 });
    assert.equal(checkCreditLimitLock(cust, 5000, true).allowed, true);
    assert.equal(checkCreditLimitLock(cust, 5001, true).allowed, false);
    assert.equal(checkCreditLimitLock(cust, 9000, false).allowed, true);

    const invs = [
      makeInvoice({ id: 'i1', invoiceNumber: 'INV-1', customerId: 'c1', status: 'issued', dueDate: '2026-01-01' }),
      makeInvoice({ id: 'i2', invoiceNumber: 'INV-2', customerId: 'c1', status: 'paid', dueDate: '2025-01-01' }),
    ];
    assert.equal(checkOverdueBillsLock(cust, invs, '2026-01-31', 30).allowed, true); // exact 30d allowed
    assert.equal(checkOverdueBillsLock(cust, invs, '2026-02-01', 30).allowed, false); // 31d blocked
  });

  it('enforces Max Discount & Bonus Limit Lock (#3) including 0% cap', () => {
    assert.equal(
      checkLineDiscountBonusLock({ quantity: 10, unitPrice: 100, discountAmount: 50, bonus: 1, maxDiscountPct: 5, maxBonusPct: 10 }).allowed,
      true
    );
    assert.equal(
      checkLineDiscountBonusLock({ quantity: 10, unitPrice: 100, discountAmount: 51, bonus: 0, maxDiscountPct: 5 }).allowed,
      false
    );
    assert.equal(
      checkLineDiscountBonusLock({ quantity: 10, unitPrice: 100, discountAmount: 0, bonus: 2, maxBonusPct: 10 }).allowed,
      false
    );
    assert.equal(
      checkLineDiscountBonusLock({ quantity: 10, unitPrice: 100, discountAmount: 1, bonus: 0, maxDiscountPct: 0 }).allowed,
      false
    );
  });

  it('enforces Invoice Date / Backdate Lock (#4) including Today-Only (0)', () => {
    assert.equal(checkInvoiceDateLock('2026-05-10', '2026-05-10', 0).allowed, true);
    assert.equal(checkInvoiceDateLock('2026-05-09', '2026-05-10', 0).allowed, false);
    assert.equal(checkInvoiceDateLock('2026-05-11', '2026-05-10', 0).allowed, false);
    assert.equal(checkInvoiceDateLock('2026-05-07', '2026-05-10', 3).allowed, true);
    assert.equal(checkInvoiceDateLock('2026-05-06', '2026-05-10', 3).allowed, false);
  });

  it('enforces Available Stock Lock (#6) and Same-Day Duplicate Lock (#8)', () => {
    assert.equal(checkAvailableStockLock({ requestedQty: 5, availableQty: 5, enabled: true }).allowed, true);
    assert.equal(checkAvailableStockLock({ requestedQty: 6, availableQty: 5, enabled: true }).allowed, false);
    assert.equal(checkAvailableStockLock({ requestedQty: 1, availableQty: 0, enabled: true }).allowed, false);
    assert.equal(checkAvailableStockLock({ requestedQty: 10, availableQty: 0, enabled: false }).allowed, true);

    const cust = makeCustomer({ id: 'c1', company: 'City Pharmacy' });
    const invs = [
      makeInvoice({ id: 'i1', invoiceNumber: 'INV-101', customerId: 'c1', issueDate: '2026-05-10', status: 'issued' }),
      makeInvoice({ id: 'i2', invoiceNumber: 'INV-102', customerId: 'c1', issueDate: '2026-05-10', status: 'void' }),
    ];
    assert.equal(checkDuplicateSameDayLock(cust, '2026-05-10', invs, true).allowed, false);
    assert.equal(checkDuplicateSameDayLock(cust, '2026-05-10', invs, false).allowed, true);
    assert.equal(checkDuplicateSameDayLock(cust, '2026-05-11', invs, true).allowed, true);

    const sanitized = sanitizeInvoiceLocks({
      custType: 'Hospital',
      creditLimitLock: true,
      maxOverdueDays: 30,
      maxDiscountPct: 0,
      maxBonusPct: 10,
      maxBackdateDays: 0,
      preventNegativeStock: true,
      blockDuplicateSameDay: true,
    });
    assert.equal(countActiveInvoiceLocks(sanitized), 8);
  });

  it('enforces Cash-Only / Defaulter Party Lock (#6)', () => {
    const defaulter = makeCustomer({
      id: 'c_def',
      company: 'Defaulter Medicos',
      cashOnly: true,
      cashOnlyReason: 'Cheque bounced',
    });
    const normal = makeCustomer({ id: 'c_ok', company: 'Normal Medicos' });

    assert.equal(checkCashOnlyPartyLock(defaulter, 'issued').allowed, false);
    assert.equal(checkCashOnlyPartyLock(defaulter, 'overdue').allowed, false);
    assert.ok(checkCashOnlyPartyLock(defaulter, 'issued').reason?.includes('Cheque bounced'));
    assert.equal(checkCashOnlyPartyLock(defaulter, 'paid').allowed, true);
    assert.equal(checkCashOnlyPartyLock(defaulter, 'draft').allowed, true);
    assert.equal(checkCashOnlyPartyLock(defaulter, 'void').allowed, true);
    assert.equal(checkCashOnlyPartyLock(normal, 'issued').allowed, true);
  });
});
