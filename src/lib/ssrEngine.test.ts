import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSsrReport,
  formatDisplayDate,
  getInvoiceGrossTpAmount,
  getPreviousMonthKey,
  isDistributionReturnRow,
} from './ssrEngine.ts';
import { buildItemGroupLookup } from './itemGroups.ts';
import {
  DistributionSale,
  Invoice,
  InvoiceItem,
  ItemNetRate,
  ORG_ID,
  PharmaReturn,
  StockBatch,
} from '../types/erp.ts';

function makeSale(overrides: Partial<DistributionSale> = {}): DistributionSale {
  return {
    id: 's1',
    orgId: ORG_ID,
    company: 'ANMAR PHARMA',
    custCode: 'C001',
    custName: 'Test Pharmacy',
    custAdd1: '',
    custAdd2: '',
    custType: 'Retail',
    prodCode: 'P001',
    prodName: 'BIRISTON 10S CAP',
    price: 552.5,
    invoiceNo: 'INV-1',
    date: '2026-12-25',
    isoDate: '2026-12-25',
    monthKey: '2026-12',
    batch: 'B1',
    tradePrice: 552.5,
    unit: 10,
    bonus: 1,
    discount: 0,
    netValue: 5525,
    bookerCode: 'BK1',
    bookerName: 'Ali',
    createdBy: 'admin',
    ...overrides,
  };
}

function makeBatch(overrides: Partial<StockBatch> = {}): StockBatch {
  return {
    id: 'b1',
    orgId: ORG_ID,
    company: 'ANMAR PHARMA',
    prodCode: 'P001',
    prodName: 'BIRISTON 10S CAP',
    batchCode: 'B1',
    batchPrice: 552.5,
    tp: 552.5,
    closingUnits: 20,
    closingBonus: 2,
    date: '2026-12-25',
    createdBy: 'admin',
    ...overrides,
  };
}

describe('ssrEngine', () => {
  it('never deducts transaction or TP discounts from SSR sales amount', () => {
    const itemRates: ItemNetRate[] = [
      {
        id: 'r1',
        orgId: ORG_ID,
        company: 'ANMAR PHARMA',
        itemGroup: 'ANMAR-1',
        prodCode: 'P001',
        prodName: 'BIRISTON 10S CAP',
        tpRate: 500,
        netCostRate: 380,
        updatedBy: 'admin',
      },
    ];
    const lookup = buildItemGroupLookup(itemRates);

    const sales: DistributionSale[] = [
      makeSale({
        id: 's1',
        prodCode: 'P001',
        tradePrice: 500,
        unit: 10,
        bonus: 1,
        discount: 750, // Heavy transaction discount!
        netValue: 4250, // Discounted net value must NOT reduce SSR sales
        isoDate: '2026-12-25',
      }),
    ];

    const result = buildSsrReport({
      distributionSales: sales,
      stockBatches: [makeBatch({ closingUnits: 15, closingBonus: 1, tp: 500, batchPrice: 500 })],
      itemRates,
      groupLookup: lookup,
      companyFilter: 'ALL',
      groupFilter: 'ALL',
      todayDate: '2026-12-25',
      monthScope: '2026-12',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-25',
    });

    assert.equal(result.flatRows.length, 1);
    const row = result.flatRows[0];
    assert.equal(row.saleAmount, 5000);
    assert.equal(row.netSaleAmount, 5000);
    assert.equal(row.discountTotalExcluded, 750);
    assert.equal(result.totalDiscountExcluded, 750);
    assert.equal(row.closingAmount, 7500);
  });

  it('computes gross TP amount for ERP invoices without subtracting discountTotal', () => {
    const inv: Invoice = {
      id: 'inv1',
      orgId: ORG_ID,
      invoiceNumber: 'INV-2026-0001',
      customerId: 'c1',
      customerName: 'City Medicos',
      issueDate: '2026-12-25',
      dueDate: '2027-01-10',
      status: 'issued',
      subtotal: 10000,
      discountTotal: 1200,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 8800,
      itemCount: 1,
      createdBy: 'admin',
    };
    const items: InvoiceItem[] = [
      {
        id: 'ii1',
        productId: 'p1',
        sku: 'P001',
        productName: 'BIRISTON',
        quantity: 20,
        unitPrice: 500,
        grossAmount: 10000,
        discountAmount: 1200,
        lineTotal: 8800,
      },
    ];
    assert.equal(getInvoiceGrossTpAmount(inv, items), 10000);
    assert.equal(getInvoiceGrossTpAmount(inv), 10000);
  });

  it('splits Today Sales, Today Return, Total Return, Last Month, and reconciles stock', () => {
    const itemRates: ItemNetRate[] = [
      {
        id: 'r1',
        orgId: ORG_ID,
        company: 'ANMAR PHARMA',
        itemGroup: 'ANMAR-1',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        tpRate: 100,
        netCostRate: 70,
        updatedBy: 'admin',
      },
    ];
    const lookup = buildItemGroupLookup(itemRates);

    const sales: DistributionSale[] = [
      // Previous month net sale = 13
      makeSale({
        id: 'lm1',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        isoDate: '2026-11-18',
        monthKey: '2026-11',
        unit: 15,
        bonus: 0,
        tradePrice: 100,
        netValue: 1500,
      }),
      makeSale({
        id: 'lm2',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        isoDate: '2026-11-22',
        monthKey: '2026-11',
        unit: -2,
        bonus: 0,
        tradePrice: 100,
        netValue: -200,
      }),
      // Current month earlier sale = 12
      makeSale({
        id: 'cm1',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        isoDate: '2026-12-10',
        monthKey: '2026-12',
        unit: 12,
        bonus: 1,
        tradePrice: 100,
        netValue: 1200,
      }),
      // Today sale = 8
      makeSale({
        id: 'cm2',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        isoDate: '2026-12-25',
        monthKey: '2026-12',
        unit: 8,
        bonus: 1,
        tradePrice: 100,
        netValue: 800,
      }),
      // Current month earlier return = 4
      makeSale({
        id: 'ret1',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        invoiceNo: 'RET-1',
        isoDate: '2026-12-15',
        monthKey: '2026-12',
        unit: -4,
        bonus: 0,
        tradePrice: 100,
        netValue: -400,
      }),
      // Today return = 2
      makeSale({
        id: 'ret2',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        invoiceNo: 'RET-2',
        isoDate: '2026-12-25',
        monthKey: '2026-12',
        unit: -2,
        bonus: 0,
        tradePrice: 100,
        netValue: -200,
      }),
    ];

    const pharmaReturns: PharmaReturn[] = [
      // Duplicate refNo -> MUST be skipped
      {
        id: 'pr_dup',
        orgId: ORG_ID,
        returnNumber: 'RET-2',
        returnType: 'sales_return',
        returnDate: '2026-12-25',
        company: 'ANMAR PHARMA',
        partyName: 'Test Pharmacy',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        qty: 2,
        rate: 100,
        totalAmount: 200,
        condition: 'resaleable',
        status: 'approved',
        createdBy: 'admin',
        createdByName: 'Admin',
      },
      // Company return -> goes to Transferred
      {
        id: 'pr_comp',
        orgId: ORG_ID,
        returnNumber: 'CRET-1',
        returnType: 'company_return',
        returnDate: '2026-12-20',
        company: 'ANMAR PHARMA',
        partyName: 'ANMAR PHARMA',
        prodCode: 'P002',
        prodName: 'DIONE TAB',
        qty: 3,
        rate: 100,
        totalAmount: 300,
        condition: 'expired',
        status: 'approved',
        createdBy: 'admin',
        createdByName: 'Admin',
      },
    ];

    const res = buildSsrReport({
      distributionSales: sales,
      stockBatches: [makeBatch({ prodCode: 'P002', prodName: 'DIONE TAB', closingUnits: 10, closingBonus: 1, tp: 100 })],
      itemRates,
      pharmaReturns,
      groupLookup: lookup,
      companyFilter: 'ALL',
      groupFilter: 'ALL',
      todayDate: '2026-12-25',
      monthScope: '2026-12',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-25',
    });

    const row = res.flatRows[0];
    assert.equal(row.lastMonthQty, 13);
    assert.equal(row.saleQty, 20);
    assert.equal(row.saleBonus, 2);
    assert.equal(row.todaySaleQty, 8);
    assert.equal(row.todaySaleBonus, 1);
    assert.equal(row.returnQty, 6);
    assert.equal(row.todayReturnQty, 2);
    assert.equal(row.transferredQty, 3);
    assert.equal(row.netSaleQty, 14);
    assert.equal(row.netSaleAmount, 1400);
    assert.equal(row.closingQty, 10);
    assert.equal(row.closingBonus, 1);
    assert.equal(row.openQty, 27); // 10 closing + 14 net sale + 3 transferred
    assert.equal(row.totalQty, 27);

    // Grouping & totals
    assert.equal(res.companies.length, 1);
    assert.equal(res.companies[0].groups.length, 1);
    assert.equal(res.companies[0].totals.netSaleAmount, 1400);
    assert.equal(res.grandTotals.closingAmount, 1000);
  });

  it('provides date helpers and return-row detection', () => {
    assert.equal(getPreviousMonthKey('2026-01'), '2025-12');
    assert.equal(getPreviousMonthKey('2026-12-25'), '2026-11');
    assert.equal(formatDisplayDate('2026-12-25'), '25/12/2026');
    assert.equal(isDistributionReturnRow(makeSale({ flag: 'R', unit: 5, netValue: 500 })), true);
    assert.equal(isDistributionReturnRow(makeSale({ unit: -2, netValue: -200 })), true);
    assert.equal(isDistributionReturnRow(makeSale({ unit: 2, netValue: 200 })), false);
  });
});
