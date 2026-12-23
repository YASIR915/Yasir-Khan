import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyExecutiveSummary,
  buildOwnerSummaryWhatsAppMessage,
  buildPaymentReminderMessage,
  checkPeriodLock,
  computeCashVariance,
  computeDailyCashSummary,
  computeDenominationTotal,
  findLastSaleRateForPartyAndProduct,
  findSaleHistoryForProduct,
  isDateClosedByDailyClosing,
  makeCashReversalDocId,
  makeDailyClosingDocId,
  parseDenominationJson,
  serializeDenominationCounts,
  shouldReverseCashBookOnInvoiceAction,
} from './accountingControlsEngine';

describe('accountingControlsEngine', () => {
  it('computes PKR denomination totals and round-trips JSON safely', () => {
    const counts = { 5000: 4, 1000: 3, 500: 2, 100: 5, 50: 1, 20: 0, 10: 3 };
    assert.equal(computeDenominationTotal(counts), 20000 + 3000 + 1000 + 500 + 50 + 30);
    const json = serializeDenominationCounts(counts);
    assert.deepEqual(parseDenominationJson(json), {
      5000: 4,
      1000: 3,
      500: 2,
      100: 5,
      50: 1,
      10: 3,
    });
    assert.deepEqual(parseDenominationJson('{bad json'), {});
  });

  it('computes daily cash summary excluding bank entries from physical drawer', () => {
    const summary = computeDailyCashSummary(
      [
        { entryDate: '2026-12-20', type: 'in', amount: 10000, paymentMethod: 'cash' },
        { entryDate: '2026-12-20', type: 'in', amount: 50000, paymentMethod: 'bank' },
        { entryDate: '2026-12-21', type: 'in', amount: 5000, paymentMethod: 'cash' },
        { entryDate: '2026-12-21', type: 'out', amount: 2000, paymentMethod: 'cash' },
        { entryDate: '2026-12-21', type: 'out', amount: 7000, paymentMethod: 'bank' },
      ],
      '2026-12-21'
    );
    assert.equal(summary.openingCash, 10000);
    assert.equal(summary.cashIn, 5000);
    assert.equal(summary.cashOut, 2000);
    assert.equal(summary.expectedClosingCash, 13000);
    assert.equal(summary.bankOut, 7000);
    assert.equal(summary.entryCount, 3);

    assert.equal(computeCashVariance(13000, 13000).status, 'balanced');
    assert.equal(computeCashVariance(12500, 13000).status, 'short');
    assert.equal(computeCashVariance(12500, 13000).variance, -500);
    assert.equal(computeCashVariance(13200, 13000).status, 'excess');
    assert.equal(makeDailyClosingDocId('2026-12-21'), 'close_2026_12_21');
    assert.equal(isDateClosedByDailyClosing('2026-12-21', ['2026-12-21']), true);
    assert.equal(isDateClosedByDailyClosing('2026-12-22', ['2026-12-21']), false);
  });

  it('determines cash book reversal cleanly without duplicates', () => {
    assert.equal(makeCashReversalDocId('inv_123'), 'cb_rev_inv_123');
    assert.equal(
      shouldReverseCashBookOnInvoiceAction({
        action: 'void',
        prevStatus: 'paid',
        amount: 4500,
        hasLinkedReceipt: true,
        alreadyReversed: false,
      }).shouldReverse,
      true
    );
    assert.equal(
      shouldReverseCashBookOnInvoiceAction({
        action: 'void',
        prevStatus: 'paid',
        amount: 4500,
        hasLinkedReceipt: true,
        alreadyReversed: true,
      }).shouldReverse,
      false
    );
    assert.equal(
      shouldReverseCashBookOnInvoiceAction({
        action: 'delete',
        prevStatus: 'issued',
        amount: 4500,
        hasLinkedReceipt: true,
        alreadyReversed: false,
      }).shouldReverse,
      false
    );
  });

  it('enforces month-end period accounting lock', () => {
    assert.equal(checkPeriodLock('2026-11-30', '2026-11-30').allowed, false);
    assert.equal(checkPeriodLock('2026-11-15', '2026-11-30').allowed, false);
    assert.equal(checkPeriodLock('2026-12-01', '2026-11-30').allowed, true);
    assert.equal(checkPeriodLock('2026-01-01', '').allowed, true);
  });

  it('finds last sale rate for same party first, then general fallback', () => {
    const sales = [
      {
        custCode: 'C1',
        custName: 'Medask Pharmacy',
        prodCode: 'P1',
        prodName: 'Panadol Tab',
        isoDate: '2026-11-01',
        date: '01/11/2026',
        invoiceNo: 'INV-10',
        tradePrice: 250,
        price: 294,
        bonus: 2,
        discount: 5,
        unit: 20,
        batch: 'B1',
      },
      {
        custCode: 'C2',
        custName: 'City Care',
        prodCode: 'P1',
        prodName: 'Panadol Tab',
        isoDate: '2026-12-10',
        date: '10/12/2026',
        invoiceNo: 'INV-22',
        tradePrice: 265,
        price: 312,
        bonus: 0,
        discount: 0,
        unit: 10,
        batch: 'B2',
      },
    ];
    const hitParty = findLastSaleRateForPartyAndProduct({
      customer: { custCode: 'C1', company: 'Medask Pharmacy', name: 'Ali' },
      product: { sku: 'P1', name: 'Panadol Tab' },
      distributionSales: sales,
    });
    assert.equal(hitParty?.source, 'party');
    assert.equal(hitParty?.rate, 250);
    assert.equal(hitParty?.bonus, 2);

    const hitGeneral = findLastSaleRateForPartyAndProduct({
      customer: { custCode: 'C9', company: 'New Store', name: 'Owner' },
      product: { sku: 'P1', name: 'Panadol Tab' },
      distributionSales: sales,
    });
    assert.equal(hitGeneral?.source, 'general');
    assert.equal(hitGeneral?.rate, 265);

    const hist = findSaleHistoryForProduct({
      customer: { custCode: 'C1', company: 'Medask Pharmacy', name: 'Ali' },
      product: { sku: 'P1', name: 'Panadol Tab' },
      distributionSales: sales,
    });
    assert.equal(hist.partyHistory.length, 1);
    assert.equal(hist.partyHistory[0].invoiceNo, 'INV-10');
    assert.equal(hist.allHistory.length, 2);
    assert.equal(hist.allHistory[0].invoiceNo, 'INV-22');
  });

  it('formats WhatsApp payment reminder and daily executive summary', () => {
    const msg = buildPaymentReminderMessage({
      companyName: 'Al-Harram Pharma',
      partyName: 'Medask Pharmacy',
      partyCode: '3945',
      totalBalance: 45000,
      overdueBills: [{ invoiceNumber: 'INV-2026-0010', issueDate: '2026-11-01', dueAmount: 45000, daysOverdue: 52 }],
      asOfDate: '2026-12-23',
      currency: 'PKR',
    });
    assert.match(msg, /3945 - Medask Pharmacy/);
    assert.match(msg, /INV-2026-0010/);
    assert.match(msg, /52d overdue/);

    const sum = buildDailyExecutiveSummary({
      dateStr: '2026-12-23',
      invoices: [
        { issueDate: '2026-12-23', status: 'paid', totalAmount: 10000 },
        { issueDate: '2026-12-23', status: 'issued', totalAmount: 20000 },
      ],
      distributionSales: [
        { isoDate: '2026-12-23', date: '23/12/2026', netValue: -1500, invoiceNo: 'RET-1' },
      ],
      cashBookEntries: [
        { entryDate: '2026-12-23', type: 'in', amount: 12000, paymentMethod: 'cash', category: 'Customer Receipt' },
        { entryDate: '2026-12-23', type: 'out', amount: 2500, paymentMethod: 'cash', category: 'Operating Expense' },
      ],
      products: [{ status: 'active', stockQty: 2, reorderLevel: 5 }],
    });
    assert.equal(sum.totalSales, 30000);
    assert.equal(sum.cashSales, 10000);
    assert.equal(sum.creditSales, 20000);
    assert.equal(sum.returnsTotal, 1500);
    assert.equal(sum.expensesTotal, 2500);
    assert.equal(sum.netCashInHand, 9500);
    assert.equal(sum.lowStockCount, 1);

    const ownerMsg = buildOwnerSummaryWhatsAppMessage({
      companyName: 'Al-Harram Pharma',
      summary: sum,
    });
    assert.match(ownerMsg, /Total Sale: \*PKR 30,000\*/);
    assert.match(ownerMsg, /Net Cash in Hand: PKR 9,500/);
  });
});
