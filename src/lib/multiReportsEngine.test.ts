import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  Customer,
  CustomerClaim,
  DistributionSale,
  Invoice,
  PharmaReturn,
} from '../types/erp';
import { buildItemGroupLookup } from './itemGroups';
import { buildUnifiedPartyList } from './dualAccount';
import {
  buildCustomerTotalQtyReport,
  buildMarketRebateCreditReport,
  buildMonthWiseDimensionReport,
  buildPartiesListReport,
} from './multiReportsEngine';

function makeSale(overrides: Partial<DistributionSale> = {}): DistributionSale {
  return {
    id: overrides.id || 's1',
    orgId: 'atlas-hq',
    company: 'LISKO',
    custCode: 'C001',
    custName: 'Ali Pharmacy',
    custAdd1: 'Kohat',
    custAdd2: 'Main Bazar',
    custType: 'Pharmacy',
    prodCode: 'P001',
    prodName: 'Panadol 500mg',
    price: 100,
    invoiceNo: 'INV-1',
    date: '10-01-2026',
    isoDate: '2026-01-10',
    monthKey: '2026-01',
    batch: 'B1',
    tradePrice: 90,
    unit: 10,
    bonus: 2,
    discount: 0,
    netValue: 1000,
    bookerCode: 'BK1',
    bookerName: 'Ahmed',
    createdBy: 'u1',
    ...overrides,
  };
}

const sampleLookup = buildItemGroupLookup(
  [
    {
      id: 'r1',
      orgId: 'atlas-hq',
      company: 'LISKO',
      itemGroup: 'GROUP A',
      prodCode: 'P001',
      prodName: 'Panadol 500mg',
      netCostRate: 70,
      updatedBy: 'u1',
    },
    {
      id: 'r2',
      orgId: 'atlas-hq',
      company: 'STERIES',
      itemGroup: 'GROUP B',
      prodCode: 'P002',
      prodName: 'Augmentin 625',
      netCostRate: 150,
      updatedBy: 'u1',
    },
  ],
  null
);

const sampleSales: DistributionSale[] = [
  makeSale({ id: 's1', monthKey: '2026-01', isoDate: '2026-01-10', invoiceNo: 'INV-1', unit: 10, bonus: 2, netValue: 1000, discount: 50 }),
  makeSale({ id: 's2', monthKey: '2026-02', isoDate: '2026-02-12', invoiceNo: 'INV-2', unit: 5, bonus: 1, netValue: 500 }),
  makeSale({ id: 's3', monthKey: '2026-02', isoDate: '2026-02-18', invoiceNo: 'INV-3', unit: -2, bonus: 0, netValue: -200 }),
  makeSale({
    id: 's4',
    company: 'STERIES',
    custCode: 'C002',
    custName: 'City Medical',
    custAdd2: 'Rawalpindi Road',
    prodCode: 'P002',
    prodName: 'Augmentin 625',
    monthKey: '2026-01',
    isoDate: '2026-01-22',
    invoiceNo: 'INV-4',
    unit: 20,
    bonus: 4,
    netValue: 4000,
  }),
];

describe('multiReportsEngine', () => {
  it('builds month-wise report filtered by company, item, customer, and group', () => {
    const byComp = buildMonthWiseDimensionReport({
      sales: sampleSales,
      groupLookup: sampleLookup,
      dimension: 'company',
      selectedKey: 'LISKO',
      selectedYear: '2026',
    });
    assert.equal(byComp.monthRows.length, 12);
    assert.equal(byComp.totals.netValue, 1300);
    assert.equal(byComp.totals.units, 13);
    assert.equal(byComp.totals.returnsValue, 200);
    assert.equal(byComp.monthRows[0].netValue, 1000);
    assert.equal(byComp.monthRows[1].netValue, 300);

    const byItem = buildMonthWiseDimensionReport({
      sales: sampleSales,
      groupLookup: sampleLookup,
      dimension: 'item',
      selectedKey: 'P002',
      selectedYear: 'ALL',
    });
    assert.equal(byItem.monthRows.length, 1);
    assert.equal(byItem.totals.netValue, 4000);
    assert.equal(byItem.totals.units, 20);

    const byCustomer = buildMonthWiseDimensionReport({
      sales: sampleSales,
      groupLookup: sampleLookup,
      dimension: 'customer',
      selectedKey: 'C001',
      selectedYear: 'ALL',
    });
    assert.equal(byCustomer.monthRows.length, 2);
    assert.equal(byCustomer.totals.invoiceCount, 3);

    const byGroup = buildMonthWiseDimensionReport({
      sales: sampleSales,
      groupLookup: sampleLookup,
      dimension: 'group',
      selectedKey: 'ALL',
      selectedYear: 'ALL',
    });
    assert.equal(byGroup.entityMatrix.length, 2);
    assert.equal(byGroup.entityMatrix[0].key, 'STERIES::GROUP B');
    assert.equal(byGroup.entityMatrix[0].totalNetValue, 4000);
  });

  it('aggregates customer total qty across months with no month split', () => {
    const report = buildCustomerTotalQtyReport({
      sales: sampleSales,
    });
    assert.equal(report.rows.length, 2);
    assert.equal(report.rows[0].custCode, 'C002');
    assert.equal(report.rows[0].totalQtyWithBonus, 24);

    const ali = report.rows.find((r) => r.custCode === 'C001');
    assert.ok(ali);
    assert.equal(ali.totalUnits, 13);
    assert.equal(ali.totalBonus, 3);
    assert.equal(ali.totalQtyWithBonus, 16);
    assert.equal(ali.returnUnits, 2);
    assert.equal(ali.returnValue, 200);
    assert.equal(ali.invoiceCount, 3);
    assert.equal(ali.netValue, 1300);

    assert.equal(report.totals.totalUnits, 33);
    assert.equal(report.totals.totalBonus, 7);
    assert.equal(report.totals.totalQtyWithBonus, 40);
    assert.equal(report.totals.netValue, 5300);
  });

  it('combines claims, pharma returns, non-void invoice discounts, and dist discounts/returns', () => {
    const claims: CustomerClaim[] = [
      {
        id: 'cl1',
        orgId: 'atlas-hq',
        claimNumber: 'CLM-001',
        claimDate: '2026-02-01',
        expectedSettleDate: '2026-02-15',
        waitingDays: 14,
        customerName: 'Ali Pharmacy',
        customerCode: 'C001',
        company: 'LISKO',
        claimType: 'discount_claim',
        claimAmount: 800,
        settledAmount: 300,
        remainingAmount: 500,
        status: 'partial',
        createdBy: 'u1',
      },
    ];
    const pharmaReturns: PharmaReturn[] = [
      {
        id: 'pr1',
        orgId: 'atlas-hq',
        returnNumber: 'RET-001',
        returnType: 'sales_return',
        returnDate: '2026-02-05',
        company: 'STERIES',
        partyName: 'City Medical',
        partyCode: 'C002',
        prodCode: 'P002',
        prodName: 'Augmentin 625',
        qty: 3,
        rate: 200,
        totalAmount: 600,
        condition: 'expired',
        status: 'approved',
        createdBy: 'u1',
        createdByName: 'Admin',
      },
      {
        id: 'pr2',
        orgId: 'atlas-hq',
        returnNumber: 'RET-REJ',
        returnType: 'sales_return',
        returnDate: '2026-02-06',
        company: 'LISKO',
        partyName: 'Ali Pharmacy',
        prodCode: 'P001',
        prodName: 'Panadol 500mg',
        qty: 1,
        rate: 100,
        totalAmount: 100,
        condition: 'damaged',
        status: 'rejected',
        createdBy: 'u1',
        createdByName: 'Admin',
      },
    ];
    const invoices: Invoice[] = [
      {
        id: 'i1',
        orgId: 'atlas-hq',
        invoiceNumber: 'INV-101',
        customerId: 'c1',
        partyCode: 'C001',
        customerName: 'Ali Pharmacy',
        status: 'issued',
        issueDate: '2026-02-10',
        dueDate: '2026-02-20',
        subtotal: 2000,
        taxRate: 0,
        taxAmount: 0,
        discountTotal: 150,
        totalAmount: 1850,
        itemCount: 2,
        createdBy: 'u1',
      },
      {
        id: 'i2',
        orgId: 'atlas-hq',
        invoiceNumber: 'INV-VOID',
        customerId: 'c1',
        partyCode: 'C001',
        customerName: 'Ali Pharmacy',
        status: 'void',
        issueDate: '2026-02-11',
        dueDate: '2026-02-21',
        subtotal: 1000,
        taxRate: 0,
        taxAmount: 0,
        discountTotal: 999,
        totalAmount: 1,
        itemCount: 1,
        createdBy: 'u1',
      },
    ];

    const all = buildMarketRebateCreditReport({
      claims,
      pharmaReturns,
      invoices,
      sales: sampleSales,
    });
    assert.equal(all.summary.totalClaimCredit, 800);
    assert.equal(all.summary.totalPendingClaims, 500);
    assert.equal(all.summary.totalReturnCredit, 800); // 600 pharmaReturn + 200 dist return
    assert.equal(all.summary.totalInvoiceDiscount, 200); // 150 invoice + 50 dist discount (void excluded)
    assert.equal(all.summary.totalCombinedCredit, 1800);
    assert.equal(all.summary.entryCount, 5);

    const onlyClaims = buildMarketRebateCreditReport({
      claims,
      pharmaReturns,
      invoices,
      sales: sampleSales,
      typeFilter: 'rebate_claim',
    });
    assert.equal(onlyClaims.rows.length, 1);
    assert.equal(onlyClaims.rows[0].refNo, 'CLM-001');
  });

  it('merges directory customers and distribution-only parties into parties list', () => {
    const customers: Customer[] = [
      {
        id: 'cust_1',
        orgId: 'atlas-hq',
        custCode: 'C001',
        name: 'Ali Pharmacy',
        company: 'Ali Pharmacy',
        email: 'ali@example.com',
        phone: '0300-1234567',
        ntn: '1234567-8',
        licenseNo: 'DL-100',
        creditLimit: 50000,
        balance: 12000,
        status: 'active',
        cashOnly: true,
        createdBy: 'u1',
      },
      {
        id: 'cust_3',
        orgId: 'atlas-hq',
        custCode: 'C003',
        name: 'Inactive Store',
        company: 'Inactive Store',
        email: 'in@example.com',
        creditLimit: 10000,
        balance: 0,
        status: 'inactive',
        createdBy: 'u1',
      },
    ];
    const unified = buildUnifiedPartyList(customers, sampleSales);
    const report = buildPartiesListReport({
      customers,
      unifiedParties: unified,
      sales: sampleSales,
    });

    assert.equal(report.rows.length, 3);
    assert.equal(report.summary.activeCount, 2);
    assert.equal(report.summary.inactiveCount, 1);
    assert.equal(report.summary.cashOnlyCount, 1);
    assert.equal(report.summary.totalCreditLimit, 60000);
    assert.equal(report.summary.totalBalance, 12000);
    assert.equal(report.summary.totalSales, 5300);

    const city = report.rows.find((r) => r.custCode === 'C002');
    assert.ok(city);
    assert.equal(city.source, 'distribution');
    assert.equal(city.totalSales, 4000);

    const cashOnly = buildPartiesListReport({
      customers,
      unifiedParties: unified,
      sales: sampleSales,
      statusFilter: 'cash_only',
    });
    assert.equal(cashOnly.rows.length, 1);
    assert.equal(cashOnly.rows[0].custCode, 'C001');
  });
});
