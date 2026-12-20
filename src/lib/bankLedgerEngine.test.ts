import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBankLedger, buildBankBalanceMap } from './bankLedgerEngine.ts';

test('bank ledger computes opening, bank payments out, refunds in, and closing balance accurately', () => {
  const banks = [
    {
      id: 'b1',
      bankName: 'HBL',
      accountTitle: 'Al-Harram Main',
      accountNumber: '001122334455',
      openingBalance: 100000,
      status: 'active' as const,
    },
    {
      id: 'b2',
      bankName: 'Meezan Bank',
      accountTitle: 'Al-Harram Corporate',
      accountNumber: '998877665544',
      openingBalance: 50000,
      status: 'active' as const,
    },
  ];

  const cashBookEntries = [
    {
      id: 'cb1',
      entryDate: '2026-12-01',
      type: 'out' as const,
      category: 'Supplier Payment',
      partyName: 'Alpha Pharma',
      amount: 20000,
      paymentMethod: 'bank' as const,
      bankId: 'b1',
      chequeOrRefNo: 'CHQ-101',
    },
    {
      id: 'cb2',
      entryDate: '2026-12-05',
      type: 'out' as const,
      category: 'Operating Expense',
      partyName: 'Cash Rent',
      amount: 15000,
      paymentMethod: 'cash' as const, // excluded from bank ledger
    },
    {
      id: 'cb3',
      entryDate: '2026-12-10',
      type: 'out' as const,
      category: 'Supplier Payment',
      partyName: 'Beta Meds',
      amount: 30000,
      paymentMethod: 'bank' as const,
      bankId: 'b1',
      chequeOrRefNo: 'TRF-202',
    },
    {
      id: 'cb4',
      entryDate: '2026-12-12',
      type: 'in' as const,
      category: 'Other',
      partyName: 'Alpha Refund',
      amount: 5000,
      paymentMethod: 'bank' as const,
      bankId: 'b1',
    },
  ];

  const hbl = buildBankLedger({
    banks,
    cashBookEntries,
    bankId: 'b1',
    fromDate: '2026-12-05',
    toDate: '2026-12-31',
  });

  // Opening on 2026-12-05 = 100000 - 20000 = 80000
  assert.equal(hbl.openingBalance, 80000);
  assert.equal(hbl.totalOut, 30000);
  assert.equal(hbl.totalIn, 5000);
  assert.equal(hbl.closingBalance, 55000);
  assert.equal(hbl.rows.length, 2);
  assert.equal(hbl.rows[0].runningBalance, 50000);
  assert.equal(hbl.rows[1].runningBalance, 55000);

  const map = buildBankBalanceMap(banks, cashBookEntries);
  assert.equal(map.get('b1'), 55000);
  assert.equal(map.get('b2'), 50000);
});
