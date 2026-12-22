import assert from 'node:assert/strict';
import test from 'node:test';
import type { Customer, DistributionSale, Invoice, ItemNetRate } from '../types/erp.ts';
import { computeOverdueAging, computeRouteProfitability } from './agingProfitEngine.ts';

test('computeOverdueAging splits unpaid invoices into 0-30, 31-60, 61-90, and 90+ buckets', () => {
  const customers: Customer[] = [
    {
      id: 'c1',
      orgId: 'atlas-hq',
      name: 'Ali',
      company: 'Ali Medical',
      email: 'a@b.com',
      creditLimit: 0,
      balance: 0,
      status: 'active',
      createdBy: 'u1',
    },
  ];
  const invoices: Invoice[] = [
    {
      id: 'i1',
      orgId: 'atlas-hq',
      invoiceNumber: 'INV-1',
      customerId: 'c1',
      customerName: 'Ali Medical',
      status: 'issued',
      issueDate: '2026-12-01',
      dueDate: '2026-12-10',
      subtotal: 1000,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 1000,
      itemCount: 1,
      createdBy: 'u1',
    },
    {
      id: 'i2',
      orgId: 'atlas-hq',
      invoiceNumber: 'INV-2',
      customerId: 'c1',
      customerName: 'Ali Medical',
      status: 'overdue',
      issueDate: '2026-08-01',
      dueDate: '2026-09-01',
      subtotal: 5000,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 5000,
      itemCount: 1,
      createdBy: 'u1',
    },
  ];

  const aging = computeOverdueAging(customers, invoices, [], '2026-12-22');
  assert.equal(aging.rows.length, 1);
  assert.equal(aging.total0to30, 1000);
  assert.equal(aging.total90plus, 5000);
  assert.equal(aging.grandTotal, 6000);
});

test('computeRouteProfitability includes bonus units in COGS', () => {
  const sales: DistributionSale[] = [
    {
      id: 's1',
      orgId: 'atlas-hq',
      company: 'STERIES',
      custCode: 'C1',
      custName: 'Care',
      custAdd1: 'Gulberg',
      custAdd2: '',
      custType: 'Pharmacy',
      prodCode: 'P1',
      prodName: 'Tab A',
      price: 120,
      invoiceNo: '101',
      date: '20/12/2026',
      isoDate: '2026-12-20',
      monthKey: '2026-12',
      batch: 'B1',
      tradePrice: 100,
      unit: 10,
      bonus: 2,
      discount: 0,
      netValue: 1000,
      bookerCode: 'BK1',
      bookerName: 'Imran',
      createdBy: 'u1',
    },
  ];
  const rates: ItemNetRate[] = [
    {
      id: 'r1',
      orgId: 'atlas-hq',
      prodCode: 'P1',
      prodName: 'Tab A',
      netCostRate: 70,
      updatedBy: 'u1',
    },
  ];
  const res = computeRouteProfitability(sales, rates, 'area');
  assert.equal(res.length, 1);
  assert.equal(res[0].label, 'Gulberg');
  assert.equal(res[0].estimatedCogs, 840); // (10 + 2) * 70
  assert.equal(res[0].grossProfit, 160);
});
