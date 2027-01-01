import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPartyStatementLines,
  canonicalSalesmanKey,
  computeBookerMobileKpis,
  computeSalesmanAreaSnapshot,
  getMonthKeys,
  matchesAssignedAreas,
  parseAreaList,
} from './salesmanPortalEngine.ts';
import type {
  Customer,
  DistributionSale,
  PartyLedgerNote,
  PharmaReturn,
  RecoveryVoucher,
} from '../types/erp.ts';

function makeSale(overrides: Partial<DistributionSale>): DistributionSale {
  return {
    id: 'ds_1',
    orgId: 'atlas-hq',
    custCode: 'C001',
    custName: 'Al-Shifa Medical',
    custAdd1: 'Main Bazaar',
    custAdd2: 'THALL',
    custType: 'Pharmacy',
    prodCode: 'P01',
    prodName: 'Panadol',
    price: 100,
    invoiceNo: 'INV-1',
    date: '2026-12-10',
    isoDate: '2026-12-10',
    monthKey: '2026-12',
    batch: 'B1',
    tradePrice: 85,
    unit: 10,
    bonus: 0,
    discount: 0,
    netValue: 10000,
    bookerCode: '05',
    bookerName: 'Jahangir',
    createdBy: 'u1',
    ...overrides,
  };
}

function makeRecovery(overrides: Partial<RecoveryVoucher>): RecoveryVoucher {
  return {
    id: 'rv_1',
    orgId: 'atlas-hq',
    voucherNo: 'RV-1001',
    voucherType: 'single',
    voucherDate: '2026-12-15',
    salesmanName: 'Jahangir',
    accountType: 'cash',
    accountName: 'Cash in Hand',
    paymentMethod: 'Cash',
    allowAdvance: false,
    totalAmount: 4000,
    partyCount: 1,
    invoiceCount: 1,
    cashBookEntryId: 'cb_1',
    allocations: [],
    partyBreakdowns: [
      {
        custCode: 'C001',
        custName: 'Al-Shifa Medical',
        settlementPartyName: 'Al-Shifa Medical',
        accountOn: 'normal',
        area: 'THALL',
        city: 'Hangu',
        salesmanName: 'Jahangir',
        amount: 4000,
        invoiceCount: 1,
      },
    ],
    status: 'posted',
    idempotencyKey: 'k1',
    createdBy: 'u1',
    createdByName: 'Admin',
    ...overrides,
  };
}

test('area matching isolates Jahangir (Thall, Hangu) from Ateeq (Gumbat, Doaba)', () => {
  assert.deepEqual(parseAreaList('Thall, Hangu / thall'), ['THALL', 'HANGU']);
  assert.equal(matchesAssignedAreas('Main Bazaar Thall', ['THALL', 'HANGU']), true);
  assert.equal(matchesAssignedAreas('Hangu Road', ['THALL', 'HANGU']), true);
  assert.equal(matchesAssignedAreas('Gumbat Chowk', ['THALL', 'HANGU']), false);
  assert.equal(matchesAssignedAreas('Doaba Market', ['GUMBAT', 'DOABA']), true);
  assert.equal(canonicalSalesmanKey('05-JAHANGIR KHAN'), 'jahangir');
  assert.equal(canonicalSalesmanKey('Atiq'), 'ateeq');
});

test('getMonthKeys handles January year rollover properly', () => {
  assert.deepEqual(getMonthKeys('2026-12-28'), {
    currentMonthKey: '2026-12',
    lastMonthKey: '2026-11',
  });
  assert.deepEqual(getMonthKeys('2026-01-05'), {
    currentMonthKey: '2026-01',
    lastMonthKey: '2025-12',
  });
});

test('computeSalesmanAreaSnapshot aggregates ONLY assigned area monthly/last-month sales & recovery', () => {
  const customers: Customer[] = [
    {
      id: 'c1',
      orgId: 'atlas-hq',
      custCode: 'C001',
      name: 'Al-Shifa Medical',
      company: 'LISKO',
      email: 'a@b.com',
      address: 'Main Bazaar, Thall',
      creditLimit: 0,
      balance: 0,
      status: 'active',
      createdBy: 'u1',
    },
    {
      id: 'c2',
      orgId: 'atlas-hq',
      custCode: 'C002',
      name: 'Gumbat Pharmacy',
      company: 'LISKO',
      email: 'g@b.com',
      address: 'Gumbat City',
      creditLimit: 0,
      balance: 50000,
      status: 'active',
      createdBy: 'u1',
    },
  ];
  const sales: DistributionSale[] = [
    makeSale({ id: 's1', custCode: 'C001', custAdd2: 'THALL', monthKey: '2026-12', isoDate: '2026-12-10', netValue: 15000 }),
    makeSale({ id: 's2', custCode: 'C003', custName: 'Hangu Care', custAdd2: 'HANGU', monthKey: '2026-11', isoDate: '2026-11-20', netValue: 10000 }),
    makeSale({ id: 's3', custCode: 'C002', custName: 'Gumbat Pharmacy', custAdd2: 'GUMBAT', monthKey: '2026-12', isoDate: '2026-12-12', netValue: 99000 }),
  ];
  const recoveries: RecoveryVoucher[] = [
    makeRecovery({ id: 'r1', voucherDate: '2026-12-15' }),
    makeRecovery({
      id: 'r2',
      voucherDate: '2026-11-25',
      partyBreakdowns: [
        {
          custCode: 'C003',
          custName: 'Hangu Care',
          settlementPartyName: 'Hangu Care',
          accountOn: 'normal',
          area: 'HANGU',
          city: 'Hangu',
          salesmanName: 'Jahangir',
          amount: 6000,
          invoiceCount: 1,
        },
      ],
    }),
    makeRecovery({
      id: 'r3',
      voucherDate: '2026-12-18',
      partyBreakdowns: [
        {
          custCode: 'C002',
          custName: 'Gumbat Pharmacy',
          settlementPartyName: 'Gumbat Pharmacy',
          accountOn: 'normal',
          area: 'GUMBAT',
          city: 'Kohat',
          salesmanName: 'Ateeq',
          amount: 55000,
          invoiceCount: 1,
        },
      ],
    }),
  ];
  const notes: PartyLedgerNote[] = [
    {
      id: 'n1',
      orgId: 'atlas-hq',
      voucherNo: 'CN-1',
      noteDate: '2026-12-20',
      noteType: 'sales_return',
      custCode: 'C001',
      custName: 'Al-Shifa Medical',
      area: 'THALL',
      amount: 1000,
      direction: 'credit',
      status: 'posted',
      createdBy: 'u1',
      createdByName: 'Admin',
    },
  ];

  const jahangirSnap = computeSalesmanAreaSnapshot({
    assignedAreas: ['THALL', 'HANGU'],
    customers,
    distributionSales: sales,
    recoveryVouchers: recoveries,
    partyLedgerNotes: notes,
    currentMonthKey: '2026-12',
    lastMonthKey: '2026-11',
  });

  assert.equal(jahangirSnap.summary.thisMonthSales, 15000);
  assert.equal(jahangirSnap.summary.lastMonthSales, 10000);
  assert.equal(jahangirSnap.summary.thisMonthRecovery, 4000);
  assert.equal(jahangirSnap.summary.lastMonthRecovery, 6000);
  // Balance: (15000 + 10000) - (4000 + 6000) - 1000 return = 14000
  assert.equal(jahangirSnap.summary.totalOutstandingBalance, 14000);
  assert.equal(jahangirSnap.partyBalances.some((p) => p.custCode === 'C002'), false);
  assert.equal(jahangirSnap.areaBreakdown.length, 2);
});

test('buildPartyStatementLines computes chronological running balance accurately', () => {
  const lines = buildPartyStatementLines({
    custCode: 'C001',
    custName: 'Al-Shifa Medical',
    distributionSales: [
      makeSale({ id: 's1', invoiceNo: 'INV-1', isoDate: '2026-12-01', netValue: 10000 }),
      makeSale({ id: 's2', invoiceNo: 'INV-1', isoDate: '2026-12-01', netValue: 5000 }),
    ],
    recoveryVouchers: [
      makeRecovery({ id: 'r1', voucherDate: '2026-12-05' }),
    ],
    partyLedgerNotes: [
      {
        id: 'n1',
        orgId: 'atlas-hq',
        voucherNo: 'CN-1',
        noteDate: '2026-12-10',
        noteType: 'sales_return',
        custCode: 'C001',
        custName: 'Al-Shifa Medical',
        amount: 2000,
        direction: 'credit',
        status: 'posted',
        createdBy: 'u1',
        createdByName: 'Admin',
      },
    ],
  });

  assert.equal(lines.length, 3);
  assert.equal(lines[0].runningBalance, 15000);
  assert.equal(lines[1].runningBalance, 11000);
  assert.equal(lines[2].runningBalance, 9000);
});

test('computeBookerMobileKpis calculates sales, recovery, market debit, and return ratio % accurately', () => {
  const customers: Customer[] = [
    {
      id: 'c1',
      orgId: 'atlas-hq',
      custCode: 'C001',
      name: 'Al-Shifa Medical',
      company: 'LISKO',
      email: 'a@b.com',
      address: 'THALL Bazar',
      creditLimit: 0,
      balance: 0,
      status: 'active',
      createdBy: 'u1',
    },
  ];
  const sales: DistributionSale[] = [
    makeSale({ id: 's1', custCode: 'C001', custAdd2: 'THALL', monthKey: '2026-12', isoDate: '2026-12-05', netValue: 20000 }),
    makeSale({ id: 's2', custCode: 'C001', custAdd2: 'THALL', monthKey: '2026-12', isoDate: '2026-12-08', flag: 'R', netValue: -1000, prodCode: 'P001' }),
    makeSale({ id: 's3', custCode: 'C999', custName: 'Outside Shop', custAdd2: 'GUMBAT', monthKey: '2026-12', isoDate: '2026-12-09', netValue: 90000 }),
  ];
  const recoveries: RecoveryVoucher[] = [
    makeRecovery({ id: 'r1', voucherDate: '2026-12-12' }),
  ];
  const pharmaReturns: PharmaReturn[] = [
    {
      id: 'pr1',
      orgId: 'atlas-hq',
      returnNumber: 'SRN-10',
      returnType: 'sales_return',
      returnDate: '2026-12-15',
      company: 'LISKO',
      partyCode: 'C001',
      partyName: 'Al-Shifa Medical',
      prodCode: 'P002',
      prodName: 'Drug B',
      batchCode: 'B1',
      qty: 5,
      rate: 200,
      totalAmount: 1000,
      condition: 'resaleable',
      status: 'approved',
      createdBy: 'u1',
      createdByName: 'Admin',
    },
    {
      id: 'pr2',
      orgId: 'atlas-hq',
      returnNumber: 'TO-1',
      returnType: 'company_return',
      returnDate: '2026-12-16',
      company: 'LISKO',
      partyCode: 'C001',
      partyName: 'Al-Shifa Medical',
      prodCode: 'P003',
      prodName: 'Drug C',
      batchCode: 'B2',
      qty: 10,
      rate: 500,
      totalAmount: 5000,
      condition: 'expired',
      status: 'approved',
      createdBy: 'u1',
      createdByName: 'Admin',
    },
  ];
  const snapshot = computeSalesmanAreaSnapshot({
    assignedAreas: ['THALL'],
    customers,
    distributionSales: sales,
    recoveryVouchers: recoveries,
    partyLedgerNotes: [],
    currentMonthKey: '2026-12',
    lastMonthKey: '2026-11',
  });
  const kpis = computeBookerMobileKpis({
    snapshot,
    distributionSales: sales,
    recoveryVouchers: recoveries,
    pharmaReturns,
    pendingFieldRecoveryAmount: 500,
    period: 'this_month',
  });

  assert.equal(kpis.totalSales, 20000);
  assert.equal(kpis.totalRecovery, 4000);
  assert.equal(kpis.pendingRecovery, 500);
  assert.equal(kpis.totalReturns, 2000);
  assert.equal(kpis.returnRatioPct, 10);
  assert.equal(kpis.recoveryRatioPct, 20);
  assert.equal(kpis.marketDebit, 15000);
});
