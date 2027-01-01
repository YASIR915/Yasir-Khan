import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBlockInvestmentReport,
  buildCustomerStatement,
  buildDailyReport,
  buildDropUpDownReport,
  buildExpiryIntimationReport,
  buildMonthlyReport,
  buildPartyMonthlyClosing,
  formatExpiryIntimationText,
  resolveComparisonPeriods,
  type DevotechReportsInput,
} from './devotechReportsEngine.ts';

const baseInput: DevotechReportsInput = {
  customers: [
    { id: 'c1', orgId: 'atlas-hq', custCode: '101', name: 'AL-NOOR PHARMACY', company: 'AL-NOOR PHARMACY', email: '-', creditLimit: 5000, balance: 8000, status: 'active', createdBy: 't' },
    { id: 'c2', orgId: 'atlas-hq', custCode: '102', name: 'CITY MEDICOSE', company: 'CITY MEDICOSE', email: '-', creditLimit: 10000, balance: 4000, status: 'inactive', createdBy: 't' },
    { id: 'c3', orgId: 'atlas-hq', custCode: '103', name: 'NEW HOPE', company: 'NEW HOPE', email: '-', creditLimit: 20000, balance: 2500, status: 'active', createdBy: 't' },
  ],
  invoices: [
    { id: 'i1', orgId: 'atlas-hq', invoiceNumber: '1001', customerId: 'c1', partyCode: '101', customerName: 'AL-NOOR PHARMACY', salesmanName: 'GUL TAJ', status: 'issued', issueDate: '2026-12-05', dueDate: '2026-12-05', subtotal: 5000, taxRate: 0, taxAmount: 0, totalAmount: 5000, itemCount: 2, createdBy: 't' },
    { id: 'i2', orgId: 'atlas-hq', invoiceNumber: '1002', customerId: 'c1', partyCode: '101', customerName: 'AL-NOOR PHARMACY', salesmanName: 'GUL TAJ', status: 'issued', issueDate: '2026-12-20', dueDate: '2026-12-20', subtotal: 3000, taxRate: 0, taxAmount: 0, totalAmount: 3000, itemCount: 1, createdBy: 't' },
  ],
  distributionSales: [
    { id: 's1', orgId: 'atlas-hq', company: 'LISKO', custCode: '101', custName: 'AL-NOOR PHARMACY', custAdd1: '', custAdd2: 'KOHAT', custType: '1', prodCode: 'P1', prodName: 'PROD 1', price: 100, invoiceNo: '1001', date: '05/12/2026', isoDate: '2026-12-05', monthKey: '2026-12', batch: 'B1', tradePrice: 100, unit: 50, bonus: 5, discount: 0, netValue: 5000, bookerCode: 'SM1', bookerName: 'GUL TAJ', createdBy: 't' },
    { id: 's2', orgId: 'atlas-hq', company: 'SHAIGAN', custCode: '101', custName: 'AL-NOOR PHARMACY', custAdd1: '', custAdd2: 'KOHAT', custType: '1', prodCode: 'P2', prodName: 'PROD 2', price: 100, invoiceNo: '1002', date: '20/12/2026', isoDate: '2026-12-20', monthKey: '2026-12', batch: 'B2', tradePrice: 100, unit: 30, bonus: 0, discount: 0, netValue: 3000, bookerCode: 'SM1', bookerName: 'GUL TAJ', createdBy: 't' },
    { id: 's3', orgId: 'atlas-hq', company: 'LISKO', custCode: '103', custName: 'NEW HOPE', custAdd1: '', custAdd2: 'THALL', custType: '1', prodCode: 'P1', prodName: 'PROD 1', price: 100, invoiceNo: '1003', date: '20/12/2026', isoDate: '2026-12-20', monthKey: '2026-12', batch: 'B1', tradePrice: 100, unit: 10, bonus: 0, discount: 0, netValue: 1000, bookerCode: 'SM1', bookerName: 'GUL TAJ', createdBy: 't' },
  ],
  stockBatches: [
    { id: 'b1', orgId: 'atlas-hq', company: 'LISKO', prodCode: 'P1', prodName: 'EXPIRED MED', batchCode: 'EXP1', expiryDate: '2026-12-01', tp: 100, batchPrice: 100, closingUnits: 10, closingBonus: 2, date: '2026-12-31', createdBy: 't' },
    { id: 'b2', orgId: 'atlas-hq', company: 'LISKO', prodCode: 'P2', prodName: 'SHORT MED', batchCode: 'SHT1', expiryDate: '2027-02-15', tp: 50, batchPrice: 50, closingUnits: 20, closingBonus: 0, date: '2026-12-31', createdBy: 't' },
    { id: 'b3', orgId: 'atlas-hq', company: 'LISKO', prodCode: 'P3', prodName: 'ZERO STOCK EXP', batchCode: 'Z1', expiryDate: '2025-01-01', tp: 200, batchPrice: 200, closingUnits: 0, closingBonus: 0, date: '2026-12-31', createdBy: 't' },
  ],
  cashBookEntries: [
    { id: 'cb1', orgId: 'atlas-hq', entryDate: '2026-12-20', type: 'in', category: 'Customer Receipt', partyName: 'AL-NOOR PHARMACY', amount: 2000, paymentMethod: 'cash', createdBy: 't' },
    { id: 'cb2', orgId: 'atlas-hq', entryDate: '2026-12-20', type: 'out', category: 'Operating Expense', partyName: 'OFFICE', amount: 500, paymentMethod: 'cash', createdBy: 't' },
  ],
  recoveryVouchers: [
    {
      id: 'rv1',
      orgId: 'atlas-hq',
      voucherNo: 'CR-1',
      voucherType: 'single',
      voucherDate: '2026-12-20',
      salesmanName: 'GUL TAJ',
      accountType: 'cash',
      accountName: 'Cash',
      paymentMethod: 'Cash',
      allowAdvance: false,
      totalAmount: 2000,
      partyCount: 1,
      invoiceCount: 0,
      cashBookEntryId: 'cb1',
      allocations: [],
      partyBreakdowns: [{ custCode: '101', custName: 'AL-NOOR PHARMACY', settlementPartyName: 'AL-NOOR PHARMACY', accountOn: 'normal', city: 'KOHAT', salesmanName: 'GUL TAJ', area: 'KOHAT', amount: 2000, invoiceCount: 0 }],
      status: 'posted',
      idempotencyKey: 'k1',
      createdBy: 't',
      createdByName: 't',
    },
  ],
  partyLedgerNotes: [
    { id: 'op1', orgId: 'atlas-hq', voucherNo: 'OP-1', noteDate: '2026-12-01', noteType: 'opening_balance', custCode: '101', custName: 'AL-NOOR PHARMACY', amount: 1000, direction: 'debit', status: 'posted', createdBy: 't', createdByName: 't' },
  ],
  pharmaReturns: [
    { id: 'ret1', orgId: 'atlas-hq', returnNumber: 'SRN-1', returnType: 'sales_return', returnDate: '2026-12-20', company: 'LISKO', partyName: 'AL-NOOR PHARMACY', partyCode: '101', prodCode: 'P1', prodName: 'PROD 1', qty: 5, rate: 100, totalAmount: 500, condition: 'resaleable', status: 'settled', erpAdjusted: true, createdBy: 't', createdByName: 't' },
  ],
  purchaseOrders: [
    { id: 'po1', orgId: 'atlas-hq', poNumber: 'PO-1', vendorId: 'v1', vendorName: 'LISKO', status: 'received', orderDate: '2026-12-20', expectedDate: '2026-12-20', subtotal: 4000, totalAmount: 4000, itemCount: 1, createdBy: 't' },
  ],
};

test('buildDailyReport aggregates sales, returns, recoveries, cash, expenses, and purchases accurately', () => {
  const rep = buildDailyReport(baseInput, '2026-12-20');
  assert.equal(rep.kpis.invoiceCount, 1);
  assert.equal(rep.kpis.netSales, 3000);
  assert.equal(rep.kpis.returnsAmount, 500);
  assert.equal(rep.kpis.afterReturnSales, 2500);
  assert.equal(rep.kpis.recoveryAmount, 2000);
  assert.equal(rep.kpis.cashIn, 2000);
  assert.equal(rep.kpis.cashOut, 500);
  assert.equal(rep.kpis.expenseAmount, 500);
  assert.equal(rep.kpis.purchaseAmount, 4000);
});

test('buildMonthlyReport calculates collection %, trend rows, and company shares', () => {
  const rep = buildMonthlyReport(baseInput, '2026-12');
  assert.equal(rep.kpis.netSales, 8000);
  assert.equal(rep.kpis.returnsAmount, 500);
  assert.equal(rep.kpis.recoveryAmount, 2000);
  assert.equal(rep.kpis.collectionPct, 26.67);
  assert.equal(rep.dailyTrend.length, 2);
  assert.equal(rep.byCompany[0].company, 'LISKO');
});

test('buildCustomerStatement produces exact running balance with opening, invoice, return, and recovery', () => {
  const stmt = buildCustomerStatement(baseInput, '101');
  assert.equal(stmt.openingBalance, 1000);
  assert.equal(stmt.totalDebit, 8000);
  assert.equal(stmt.totalCredit, 2500);
  assert.equal(stmt.closingBalance, 6500);
  assert.equal(stmt.lines.length, 5); // opening + 2 inv + 1 ret + 1 rec
});

test('buildBlockInvestmentReport classifies inactive, over-limit, and no-sale stuck capital', () => {
  const rep = buildBlockInvestmentReport(baseInput, 1);
  assert.equal(rep.kpis.overLimitAmount, 8000); // c1: 8000 > 5000
  assert.equal(rep.kpis.inactiveAmount, 4000); // c2: inactive
  assert.equal(rep.kpis.noSaleAmount, 2500); // c3: 0 sales
  assert.equal(rep.kpis.totalBlockedAmount, 14500);
});

test('buildExpiryIntimationReport ignores 0-stock batches and formats intimation text', () => {
  const rep = buildExpiryIntimationReport(baseInput.stockBatches, '2026-12-31');
  assert.equal(rep.rows.length, 2);
  assert.equal(rep.kpis.expiredBatches, 1);
  assert.equal(rep.kpis.expiredValue, 1000);
  assert.equal(rep.kpis.days90Batches, 1);
  assert.equal(rep.kpis.days90Value, 1000);
  const txt = formatExpiryIntimationText('Al-Harram', rep);
  assert.ok(txt.includes('EXPIRED MED'));
  assert.ok(!txt.includes('ZERO STOCK EXP'));
});

test('buildPartyMonthlyClosing reconciles exact month-end party balances and excludes salesman/MR notes', () => {
  const inputWithSmMr: DevotechReportsInput = {
    ...baseInput,
    partyLedgerNotes: [
      ...baseInput.partyLedgerNotes,
      { id: 'devo_sm_bal_10', orgId: 'atlas-hq', voucherNo: 'SM-OP-10', noteDate: '2026-12-01', noteType: 'opening_balance', custCode: 'SM-0010', custName: 'IRFAN SALES MAN', amount: 500000, direction: 'debit', status: 'posted', createdBy: 't', createdByName: 't' },
      { id: 'devo_mr_bal_2', orgId: 'atlas-hq', voucherNo: 'MR-OP-2', noteDate: '2026-12-01', noteType: 'opening_balance', custCode: 'MR-0002', custName: 'ALI MED REP', amount: 250000, direction: 'debit', status: 'posted', createdBy: 't', createdByName: 't' },
      { id: 'devo_inv_cr_999', orgId: 'atlas-hq', voucherNo: 'INV-1001', noteDate: '2026-12-05', noteType: 'debit_note', custCode: '3401', custName: 'ALI (Med.Rep.)', amount: 5000, direction: 'debit', status: 'posted', createdBy: 't', createdByName: 't' },
    ],
  };
  const rep = buildPartyMonthlyClosing(inputWithSmMr, '2026-12');
  const c1 = rep.rows.find((r) => r.custCode === '101');
  assert.equal(c1?.opening, 1000);
  assert.equal(c1?.salesDr, 8000);
  assert.equal(c1?.returnsCr, 500);
  assert.equal(c1?.recoveryCr, 2000);
  assert.equal(c1?.closing, 6500);
  assert.equal(c1?.status, 'Over Limit');
  assert.equal(rep.rows.find((r) => r.custCode === 'SM-0010'), undefined);
  assert.equal(rep.rows.find((r) => r.custCode === 'MR-0002'), undefined);
  assert.equal(rep.rows.find((r) => r.custCode === '3401'), undefined);
  assert.equal(rep.totals.opening, 1000);
  assert.equal(rep.totals.debitNotesDr, 0);
  assert.equal(rep.totals.closing, 6500);
});

test('buildDropUpDownReport handles single-month half split and ranks drops first', () => {
  const { periodA, periodB } = resolveComparisonPeriods(['2026-12-05', '2026-12-20'], ['2026-12'], 'half_month');
  assert.deepEqual(periodA, ['2026-12-01', '2026-12-15']);
  assert.deepEqual(periodB, ['2026-12-16', '2026-12-31']);

  const rep = buildDropUpDownReport(baseInput.distributionSales, 'company', periodA, periodB);
  assert.equal(rep.rows[0].label, 'LISKO'); // 5000 -> 1000 (-4000, down)
  assert.equal(rep.rows[0].status, 'down');
  assert.equal(rep.rows[0].diffValue, -4000);
  const sh = rep.rows.find((r) => r.label === 'SHAIGAN');
  assert.equal(sh?.status, 'new');
});
