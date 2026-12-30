import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDeadAndSlowStock,
  buildCompanyExpiryClaims,
  buildRecoveryReminders,
  classifyClosingUrgency,
  computeDaysUntilClosingDay,
} from './lossPreventionEngine.ts';
import type { CreditPolicyConfig } from './creditPolicyEngine.ts';
import type { Customer, DistributionSale, Invoice, SalesmanDocument, SalesRep, StockBatch } from '../types/erp';

test('computeDaysUntilClosingDay and classifyClosingUrgency compute exact urgency windows', () => {
  assert.equal(computeDaysUntilClosingDay('2026-12-22', 25), 3);
  assert.equal(classifyClosingUrgency(3), 'due_soon');
  assert.equal(computeDaysUntilClosingDay('2026-12-25', 25), 0);
  assert.equal(classifyClosingUrgency(0), 'due_today');
  assert.equal(computeDaysUntilClosingDay('2026-12-27', 25), -2);
  assert.equal(classifyClosingUrgency(-2), 'overdue');
  assert.equal(computeDaysUntilClosingDay('2026-02-26', 31), 2); // Feb clamped to 28
});

test('buildRecoveryReminders finds Parties, Salesmen, and Med.Reps due before/after Closing Day and skips cleared ledgers', () => {
  const customers: Customer[] = [
    {
      id: 'c1',
      orgId: 'atlas-hq',
      custCode: 'P-101',
      name: 'City Pharmacy',
      company: 'City Pharmacy',
      email: 'city@test.pk',
      phone: '03001234567',
      creditLimit: 50000,
      balance: 15000,
      status: 'active',
      createdBy: 'admin',
    },
    {
      id: 'c2',
      orgId: 'atlas-hq',
      custCode: 'P-102',
      name: 'Cleared Pharmacy',
      company: 'Cleared Pharmacy',
      email: 'ok@test.pk',
      creditLimit: 50000,
      balance: 20000,
      status: 'active',
      createdBy: 'admin',
    },
  ];
  const salesmen: SalesmanDocument[] = [
    {
      id: 'sm1',
      orgId: 'atlas-hq',
      salesmanCode: 'SM-0008',
      sequence: 8,
      name: 'Yasir Junaid',
      mobile: '03011234567',
      joiningDate: '2025-01-01',
      type: 'Salesman',
      status: 'active',
      createdBy: 'admin',
      createdByName: 'Admin',
    },
  ];
  const salesReps: SalesRep[] = [
    {
      id: 'r1',
      orgId: 'atlas-hq',
      repCode: 'MR-01',
      repName: 'Ahmed Khan',
      email: 'ahmed@test.pk',
      phone: '03021234567',
      companies: ['GSK'],
      areas: ['City'],
      allItems: true,
      selectedProdCodes: [],
      dailyEmailTime: '17:00',
      autoEmailEnabled: false,
      status: 'active',
      createdBy: 'admin',
    },
  ];
  const invoices: Invoice[] = [
    {
      id: 'inv1',
      orgId: 'atlas-hq',
      invoiceNumber: 'INV-1',
      customerId: 'c1',
      customerName: 'City Pharmacy',
      salesmanName: 'Yasir Junaid',
      salesmanCode: 'SM-0008',
      status: 'issued',
      issueDate: '2026-12-10',
      dueDate: '2026-12-20',
      subtotal: 15000,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 15000,
      itemCount: 1,
      accountOn: 'fake',
      settlementPartyType: 'Med.Rep',
      settlementPartyName: 'Ahmed Khan',
      createdBy: 'admin',
    },
  ];
  const policy: CreditPolicyConfig = {
    globalClosingDay: 25,
    blockOperatorAfterClosingDay: true,
    partyLimits: [{ key: 'c2', name: 'Cleared Pharmacy', creditLimit: 0, clearedMonthKey: '2026-12' }],
    salesmanLimits: [],
    medRepLimits: [],
  };

  const list = buildRecoveryReminders({
    companyName: 'Al Harram',
    refDateIso: '2026-12-23',
    policy,
    customers,
    salesmen,
    salesReps,
    invoices,
    remindWindowDays: 3,
  });

  assert.equal(list.length, 3); // City Pharmacy + Yasir Junaid + Ahmed Khan (Cleared Pharmacy excluded)
  assert.equal(list.every((i) => i.urgency === 'due_soon'), true);
  assert.equal(list.every((i) => i.whatsappText.includes('PKR 15,000')), true);
});

test('buildCompanyExpiryClaims groups expired and near-expiry batches by company with escaped HTML and CSV', () => {
  const batches: StockBatch[] = [
    {
      id: 'b1',
      orgId: 'atlas-hq',
      company: 'GSK',
      prodCode: 'IT-1',
      prodName: 'Panadol <500mg>',
      batchCode: 'B1',
      expiryDate: '2026-12-10',
      tp: 100,
      batchPrice: 80,
      closingUnits: 10,
      closingBonus: 2,
      date: '2026-12-01',
      createdBy: 'admin',
    },
    {
      id: 'b2',
      orgId: 'atlas-hq',
      company: 'GSK',
      prodCode: 'IT-2',
      prodName: 'Augmentin',
      batchCode: 'B2',
      expiryDate: '2027-03-01',
      tp: 200,
      batchPrice: 150,
      closingUnits: 5,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'admin',
    },
    {
      id: 'b3',
      orgId: 'atlas-hq',
      company: 'ABBOTT',
      prodCode: 'IT-3',
      prodName: 'Safe Long Expiry',
      batchCode: 'B3',
      expiryDate: '2029-01-01',
      tp: 300,
      batchPrice: 200,
      closingUnits: 20,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'admin',
    },
  ];

  const groups = buildCompanyExpiryClaims({
    companyName: 'Al Harram',
    refDateIso: '2026-12-30',
    thresholdDays: 120,
    stockBatches: batches,
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].company, 'GSK');
  assert.equal(groups[0].batchCount, 2);
  assert.equal(groups[0].totalClaimValue, 2000);
  assert.equal(groups[0].expiredValue, 1000);
  assert.equal(groups[0].letterHtml.includes('&lt;500mg&gt;'), true);
  assert.equal(groups[0].csvText.split('\n').length, 3);
});

test('analyzeDeadAndSlowStock flags dead (0 sales) and slow-moving (>120d cover) items', () => {
  const batches: StockBatch[] = [
    {
      id: 'b1',
      orgId: 'atlas-hq',
      company: 'GSK',
      prodCode: 'DEAD-1',
      prodName: 'Dead Syrup',
      batchCode: 'BD1',
      tp: 100,
      batchPrice: 80,
      closingUnits: 50,
      closingBonus: 0,
      date: '2026-08-01',
      createdBy: 'admin',
    },
    {
      id: 'b2',
      orgId: 'atlas-hq',
      company: 'GSK',
      prodCode: 'SLOW-1',
      prodName: 'Slow Cream',
      batchCode: 'BS1',
      tp: 100,
      batchPrice: 50,
      closingUnits: 300,
      closingBonus: 0,
      date: '2026-09-01',
      createdBy: 'admin',
    },
    {
      id: 'b3',
      orgId: 'atlas-hq',
      company: 'GSK',
      prodCode: 'FAST-1',
      prodName: 'Fast Tab',
      batchCode: 'BF1',
      tp: 100,
      batchPrice: 50,
      closingUnits: 20,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'admin',
    },
  ];
  const sales: DistributionSale[] = [
    {
      id: 's1',
      orgId: 'atlas-hq',
      company: 'GSK',
      custCode: 'P-1',
      custName: 'Shop',
      custAdd1: '',
      custAdd2: '',
      custType: 'Retail',
      prodCode: 'SLOW-1',
      prodName: 'Slow Cream',
      price: 100,
      invoiceNo: 'I-1',
      date: '2026-12-10',
      isoDate: '2026-12-10',
      monthKey: '2026-12',
      batch: 'BS1',
      tradePrice: 100,
      unit: 10,
      bonus: 0,
      discount: 0,
      netValue: 1000,
      bookerCode: 'B1',
      bookerName: 'Ali',
      createdBy: 'admin',
    },
    {
      id: 's2',
      orgId: 'atlas-hq',
      company: 'GSK',
      custCode: 'P-1',
      custName: 'Shop',
      custAdd1: '',
      custAdd2: '',
      custType: 'Retail',
      prodCode: 'FAST-1',
      prodName: 'Fast Tab',
      price: 100,
      invoiceNo: 'I-2',
      date: '2026-12-25',
      isoDate: '2026-12-25',
      monthKey: '2026-12',
      batch: 'BF1',
      tradePrice: 100,
      unit: 100,
      bonus: 0,
      discount: 0,
      netValue: 10000,
      bookerCode: 'B1',
      bookerName: 'Ali',
      createdBy: 'admin',
    },
  ];

  const rows = analyzeDeadAndSlowStock({
    refDateIso: '2026-12-30',
    noSaleDaysThreshold: 90,
    stockBatches: batches,
    distributionSales: sales,
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].prodCode, 'DEAD-1');
  assert.equal(rows[0].status, 'dead');
  assert.equal(rows[0].capitalTiedUp, 4000);
  assert.equal(rows[1].prodCode, 'SLOW-1');
  assert.equal(rows[1].status, 'slow_moving');
});
