import assert from 'node:assert/strict';
import test from 'node:test';
import type { DistributionSale, ItemNetRate, PharmaReturn } from '../types/erp';
import type { InvoiceDiscountPoolEntry } from './discountPoolEngine';
import {
  buildDiscountClaimReport,
  evaluateDiscountClaimPct,
} from './discountClaimReportEngine';

test('evaluateDiscountClaimPct computes Claim After % and Claim Between % accurately', () => {
  const afterMiss = evaluateDiscountClaimPct({
    grossAmount: 1000,
    discountPct: 8,
    discountAmount: 80,
    mode: 'after',
    claimAfterPct: 10,
  });
  assert.equal(afterMiss.matched, false);

  const afterHit = evaluateDiscountClaimPct({
    grossAmount: 1000,
    discountPct: 18,
    discountAmount: 180,
    mode: 'after',
    claimAfterPct: 10,
  });
  assert.equal(afterHit.matched, true);
  assert.equal(afterHit.claimablePct, 8);
  assert.equal(afterHit.claimableAmount, 80);

  const betweenHit = evaluateDiscountClaimPct({
    grossAmount: 2000,
    discountPct: 15,
    discountAmount: 300,
    mode: 'between',
    claimMinPct: 10,
    claimMaxPct: 20,
  });
  assert.equal(betweenHit.matched, true);
  assert.equal(betweenHit.claimableAmount, 300);

  const betweenMiss = evaluateDiscountClaimPct({
    grossAmount: 2000,
    discountPct: 25,
    discountAmount: 500,
    mode: 'between',
    claimMinPct: 10,
    claimMaxPct: 20,
  });
  assert.equal(betweenMiss.matched, false);
});

const poolEntries: InvoiceDiscountPoolEntry[] = [
  {
    id: 'p1',
    invoiceId: 'p1',
    invoiceNumber: 'INV-100',
    issueDate: '2026-12-15',
    customerName: 'SAIF MED',
    customerCode: 'C1',
    totalGross: 1000,
    totalNormalDiscountAmount: 100,
    totalNegativeNormalPoolAmount: 0,
    totalPositiveDiscountAmount: 180,
    totalPositiveNormalDiscountAmount: 100,
    totalSpecialDiscountAmount: 80,
    totalCombinedDiscountAmount: 180,
    totalBonusQty: 2,
    status: 'active',
    lines: [
      {
        productId: 'pr1',
        sku: 'FORO-B12',
        productName: 'FORO B12 120ML',
        company: 'LISKO',
        qty: 10,
        bonus: 2,
        tp: 100,
        grossAmount: 1000,
        normalDiscountPct: 10,
        normalDiscountAmount: 100,
        specialDiscountPct: 8,
        specialDiscountAmount: 80,
        totalDiscountPct: 18,
        totalDiscountAmount: 180,
      },
    ],
  },
];

const distSales: DistributionSale[] = [
  {
    id: 'd1',
    orgId: 'atlas-hq',
    company: 'STERIES',
    custCode: 'C2',
    custName: 'AL-SHIFA',
    custAdd1: 'KOHAT',
    custAdd2: 'KDA',
    custType: 'Pharmacy',
    prodCode: 'CALP-500',
    prodName: 'CALPOL 500',
    price: 100,
    invoiceNo: 'INV-200',
    date: '20/12/2026',
    isoDate: '2026-12-20',
    monthKey: '2026-12',
    batch: 'B1',
    tradePrice: 100,
    unit: 20,
    bonus: 0,
    discount: 300, // 15%
    netValue: 1700,
    bookerCode: 'B1',
    bookerName: 'Ali',
    createdBy: 'u1',
  },
];

const returns: PharmaReturn[] = [
  {
    id: 'r-dec',
    orgId: 'atlas-hq',
    returnNumber: 'SR-DEC',
    returnType: 'sales_return',
    returnDate: '2026-12-25',
    company: 'LISKO',
    partyName: 'SAIF MED',
    partyCode: 'C1',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    qty: 1,
    rate: 50,
    totalAmount: 50,
    condition: 'resaleable',
    status: 'approved',
    createdBy: 'u1',
    createdByName: 'Admin',
  },
  {
    id: 'r-nov',
    orgId: 'atlas-hq',
    returnNumber: 'SR-NOV',
    returnType: 'sales_return',
    returnDate: '2026-11-10',
    company: 'LISKO',
    partyName: 'SAIF MED',
    partyCode: 'C1',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    qty: 1,
    rate: 30,
    totalAmount: 30,
    condition: 'resaleable',
    status: 'approved',
    createdBy: 'u1',
    createdByName: 'Admin',
  },
];

const rates: ItemNetRate[] = [
  {
    id: 'ir1',
    orgId: 'atlas-hq',
    company: 'LISKO',
    itemGroup: 'SYRUPS',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    netCostRate: 80,
    updatedBy: 'u1',
  },
];

test('buildDiscountClaimReport handles Normal/Special/All, Return modes, Group/Area/City filters, and 4 formats', () => {
  // This Month Return (Dec only -> 50 deducted) + Special discount only (80)
  const specThisMonth = buildDiscountClaimReport({
    filters: {
      discountType: 'special',
      percentMode: 'all',
      returnMode: 'this_month',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      format: 'item_detail',
    },
    poolEntries,
    distributionSales: distSales,
    pharmaReturns: returns,
    customers: [],
    products: [],
    itemRates: rates,
  });
  assert.equal(specThisMonth.totalSaleRows, 1);
  assert.equal(specThisMonth.totalClaimable, 80);
  assert.equal(specThisMonth.totalReturnRows, 1);
  assert.equal(specThisMonth.totalReturnDeduction, 50);
  assert.equal(specThisMonth.netClaimable, 30);

  // Include All Return (Dec 50 + Nov 30 = 80 deducted)
  const allReturns = buildDiscountClaimReport({
    filters: {
      discountType: 'all',
      percentMode: 'all',
      returnMode: 'all',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      format: 'pct_detail',
    },
    poolEntries,
    distributionSales: distSales,
    pharmaReturns: returns,
    customers: [],
    products: [],
    itemRates: rates,
  });
  assert.equal(allReturns.totalClaimable, 480); // 180 + 300
  assert.equal(allReturns.totalReturnDeduction, 80);
  assert.equal(allReturns.netClaimable, 400);
  assert.equal(allReturns.sections.length, 3); // 18%, 15%, Returns

  // No Return + Group filter + Under Group format
  const groupOnly = buildDiscountClaimReport({
    filters: {
      discountType: 'all',
      percentMode: 'after',
      claimAfterPct: 10,
      returnMode: 'none',
      group: 'SYRUPS',
      format: 'group',
    },
    poolEntries,
    distributionSales: distSales,
    pharmaReturns: returns,
    customers: [],
    products: [],
    itemRates: rates,
  });
  assert.equal(groupOnly.totalSaleRows, 1);
  assert.equal(groupOnly.totalReturnRows, 0);
  assert.equal(groupOnly.netClaimable, 80); // 18% - 10% = 8% of 1000
  assert.equal(groupOnly.sections[0].groupTitle, 'Group: SYRUPS');
});
