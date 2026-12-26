import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCashBookDetailLines,
  buildCashBookLedger,
  formatCashBookDisplayDate,
  formatCashBookEntryTime,
  getCashBookEntryTimestampMs,
} from './cashBookLedgerEngine.ts';
import { CashBookEntry, ORG_ID } from '../types/erp.ts';

function makeEntry(overrides: Partial<CashBookEntry> = {}): CashBookEntry {
  return {
    id: 'cb_1',
    orgId: ORG_ID,
    entryDate: '2026-12-23',
    type: 'in',
    category: 'Customer Receipt',
    partyName: 'AL-HAJJ PHARMACY',
    amount: 1000,
    paymentMethod: 'cash',
    createdBy: 'admin',
    ...overrides,
  };
}

describe('cashBookLedgerEngine', () => {
  it('sorts same-day transactions chronologically by entry time and rolls opening balance', () => {
    const entries: CashBookEntry[] = [
      // Prior day -> Opening Balance = 5000 - 1000 = 4000
      makeEntry({
        id: 'prev_1',
        entryDate: '2026-12-22',
        type: 'in',
        category: 'Opening Balance',
        amount: 5000,
        createdAt: '2026-12-22T09:00:00.000Z',
      }),
      makeEntry({
        id: 'prev_2',
        entryDate: '2026-12-22',
        type: 'out',
        category: 'Operating Expense',
        amount: 1000,
        createdAt: '2026-12-22T15:30:00.000Z',
      }),
      // Same day entered out of order -> MUST sort by time (08:30 -> 11:15 -> 16:45)
      makeEntry({
        id: 'late',
        entryDate: '2026-12-23',
        type: 'out',
        category: 'Supplier Payment',
        partyName: 'MEEZAN BANK',
        amount: 2000,
        createdAt: { seconds: Math.floor(Date.parse('2026-12-23T16:45:00.000Z') / 1000) },
      }),
      makeEntry({
        id: 'early',
        entryDate: '2026-12-23',
        type: 'in',
        partyName: 'REHMAN MEDICOSE',
        amount: 1500,
        createdAt: '2026-12-23T08:30:00.000Z',
      }),
      makeEntry({
        id: 'mid',
        entryDate: '2026-12-23',
        type: 'in',
        partyName: 'NISAR MEDICAL',
        amount: 500,
        createdAt: new Date('2026-12-23T11:15:00.000Z'),
      }),
    ];

    const ledger = buildCashBookLedger(entries, {
      dateFrom: '2026-12-23',
      dateTo: '2026-12-23',
      sortOrder: 'asc',
    });

    assert.equal(ledger.openingBalance, 4000);
    assert.equal(ledger.rows.length, 3);
    assert.deepEqual(
      ledger.rows.map((r) => r.entry.id),
      ['early', 'mid', 'late']
    );
    assert.deepEqual(
      ledger.rows.map((r) => r.serialNo),
      [1, 2, 3]
    );
    assert.deepEqual(
      ledger.rows.map((r) => r.runningBalance),
      [5500, 6000, 4000]
    );
    assert.equal(ledger.totalReceipts, 2000);
    assert.equal(ledger.totalPayments, 2000);
    assert.equal(ledger.closingBalance, 4000);
  });

  it('reverses display order cleanly when sortOrder is desc while keeping serialNo and runningBalance intact', () => {
    const entries = [
      makeEntry({ id: 'e1', amount: 100, createdAt: '2026-12-23T08:00:00.000Z' }),
      makeEntry({ id: 'e2', amount: 250, createdAt: '2026-12-23T10:00:00.000Z' }),
    ];
    const ledger = buildCashBookLedger(entries, { sortOrder: 'desc' });
    assert.equal(ledger.rows[0].entry.id, 'e2');
    assert.equal(ledger.rows[0].serialNo, 2);
    assert.equal(ledger.rows[0].runningBalance, 350);
    assert.equal(ledger.rows[1].entry.id, 'e1');
    assert.equal(ledger.rows[1].serialNo, 1);
    assert.equal(ledger.rows[1].runningBalance, 100);
  });

  it('formats entry timestamps, dates, and classic 2-line details', () => {
    const entry = makeEntry({
      linkedInvoiceId: 'inv_1',
      chequeOrRefNo: '41832',
      createdAt: '2026-12-23T10:42:00.000Z',
    });
    assert.ok(getCashBookEntryTimestampMs(entry) > 0);
    assert.notEqual(formatCashBookEntryTime(entry), '—');
    assert.equal(formatCashBookDisplayDate('2026-12-23'), '23/12/2026');

    const invDetail = buildCashBookDetailLines(entry, 'REHMAN MEDICOSE', 'REHMAN MEDICOSE', false);
    assert.equal(invDetail.title, 'REHMAN MEDICOSE');
    assert.ok(invDetail.subtitle.includes('41832'));

    const bankEntry = makeEntry({
      type: 'out',
      paymentMethod: 'bank',
      bankName: 'Faysal Bank (9394)',
      chequeOrRefNo: '50079',
      partyName: 'JHANZAIB',
    });
    const bankDetail = buildCashBookDetailLines(bankEntry, 'JHANZAIB', 'JHANZAIB', false);
    assert.equal(bankDetail.title, 'FAYSAL BANK (9394)');
    assert.ok(bankDetail.subtitle.includes('50079'));
    assert.ok(bankDetail.subtitle.includes('JHANZAIB'));
  });
});
