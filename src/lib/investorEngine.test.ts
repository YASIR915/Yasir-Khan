import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProfitBulkDistributionRows,
  computeInvestorSummary,
  computePartnerHeadSummaries,
  computeProfitBreakdownByInvestor,
  computeRunningLedger,
  generateInvestorCode,
  generateInvestorVoucherNo,
} from './investorEngine';
import type { InvestorLedgerEntry, InvestorProfile } from '../types/extensions';

const profileA: InvestorProfile = {
  id: 'inv_a',
  investorCode: 'INV-001',
  fullName: 'Haji Akram',
  partnerHead: 'tahir_gul',
  profitRatePct: 2,
  profitFrequency: 'monthly',
  openingBalance: 100000,
  joiningDate: '2026-01-01',
  status: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const profileB: InvestorProfile = {
  id: 'inv_b',
  investorCode: 'INV-002',
  fullName: 'Tariq Mahmood',
  partnerHead: 'gul_rehman',
  profitRatePct: 3,
  profitFrequency: 'monthly',
  openingBalance: 0,
  joiningDate: '2026-02-01',
  status: 'active',
  createdAt: '2026-02-01T00:00:00Z',
  updatedAt: '2026-02-01T00:00:00Z',
};

const entries: InvestorLedgerEntry[] = [
  {
    id: 'e1',
    voucherNo: 'RCP-2612-001',
    investorId: 'inv_a',
    investorName: 'Haji Akram',
    investorCode: 'INV-001',
    entryType: 'receipt',
    partnerHead: 'tahir_gul',
    date: '2026-12-01',
    amount: 50000,
    createdBy: 'Admin',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  },
  {
    id: 'e2',
    voucherNo: 'PRF-2612-001',
    investorId: 'inv_a',
    investorName: 'Haji Akram',
    investorCode: 'INV-001',
    entryType: 'profit',
    partnerHead: 'tahir_gul',
    date: '2026-12-10',
    amount: 3000,
    payoutType: 'paid_out',
    profitMonth: '2026-12',
    createdBy: 'Admin',
    createdAt: '2026-12-10T10:00:00Z',
    updatedAt: '2026-12-10T10:00:00Z',
  },
  {
    id: 'e3',
    voucherNo: 'PRF-2612-002',
    investorId: 'inv_a',
    investorName: 'Haji Akram',
    investorCode: 'INV-001',
    entryType: 'profit',
    partnerHead: 'yasir_office',
    date: '2026-12-15',
    amount: 5000,
    payoutType: 'reinvested',
    profitMonth: '2026-12',
    createdBy: 'Admin',
    createdAt: '2026-12-15T10:00:00Z',
    updatedAt: '2026-12-15T10:00:00Z',
  },
  {
    id: 'e4',
    voucherNo: 'WDR-2612-001',
    investorId: 'inv_a',
    investorName: 'Haji Akram',
    investorCode: 'INV-001',
    entryType: 'withdrawal',
    partnerHead: 'tahir_gul',
    date: '2026-12-20',
    amount: 20000,
    createdBy: 'Admin',
    createdAt: '2026-12-20T10:00:00Z',
    updatedAt: '2026-12-20T10:00:00Z',
  },
  {
    id: 'e5',
    voucherNo: 'INT-2612-001',
    investorId: 'inv_a',
    investorName: 'Haji Akram',
    investorCode: 'INV-001',
    entryType: 'intimation',
    partnerHead: 'tahir_gul',
    date: '2026-12-25',
    expectedDate: '2027-01-05',
    amount: 15000,
    intimationStatus: 'pending',
    createdBy: 'Admin',
    createdAt: '2026-12-25T10:00:00Z',
    updatedAt: '2026-12-25T10:00:00Z',
  },
  {
    id: 'e6',
    voucherNo: 'RCP-2612-002',
    investorId: 'inv_b',
    investorName: 'Tariq Mahmood',
    investorCode: 'INV-002',
    entryType: 'receipt',
    partnerHead: 'gul_rehman',
    date: '2026-12-05',
    amount: 200000,
    createdBy: 'Admin',
    createdAt: '2026-12-05T10:00:00Z',
    updatedAt: '2026-12-05T10:00:00Z',
  },
];

test('computeInvestorSummary tracks opening, receipts, reinvested vs paid profit, withdrawals, and pending intimations', () => {
  const s = computeInvestorSummary(profileA, entries);
  assert.equal(s.openingBalance, 100000);
  assert.equal(s.totalReceipts, 50000);
  assert.equal(s.totalProfitPaidOut, 3000);
  assert.equal(s.totalProfitReinvested, 5000);
  assert.equal(s.totalProfitEarned, 8000);
  assert.equal(s.totalWithdrawals, 20000);
  assert.equal(s.pendingIntimationAmount, 15000);
  assert.equal(s.pendingIntimationCount, 1);
  // 100k + 50k + 5k reinvested - 20k withdrawn = 135k
  assert.equal(s.currentCapitalBalance, 135000);
});

test('computePartnerHeadSummaries splits transactions accurately across Tahir Gul, Gul Rehman, and Yasir Office', () => {
  const heads = computePartnerHeadSummaries([profileA, profileB], entries);
  assert.equal(heads.length, 3);
  const tahir = heads.find((h) => h.id === 'tahir_gul')!;
  const gul = heads.find((h) => h.id === 'gul_rehman')!;
  const yasir = heads.find((h) => h.id === 'yasir_office')!;

  assert.equal(tahir.totalReceipts, 50000);
  assert.equal(tahir.totalWithdrawals, 20000);
  assert.equal(tahir.totalProfitPaidOut, 3000);
  assert.equal(tahir.netCapitalHeld, 130000); // 100k opening + 50k - 20k

  assert.equal(gul.totalReceipts, 200000);
  assert.equal(gul.netCapitalHeld, 200000);

  assert.equal(yasir.totalProfitReinvested, 5000);
  assert.equal(yasir.netCapitalHeld, 5000);
});

test('computeProfitBreakdownByInvestor aggregates paid and reinvested profit per investor', () => {
  const rows = computeProfitBreakdownByInvestor(entries);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].investorId, 'inv_a');
  assert.equal(rows[0].paidOut, 3000);
  assert.equal(rows[0].reinvested, 5000);
  assert.equal(rows[0].totalProfit, 8000);
});

test('computeRunningLedger excludes intimations and calculates running principal balance', () => {
  const ledger = computeRunningLedger(profileA, entries);
  assert.equal(ledger.length, 4);
  assert.equal(ledger[0].runningBalance, 150000);
  assert.equal(ledger[1].runningBalance, 150000); // paid out profit does not reduce principal
  assert.equal(ledger[2].runningBalance, 155000); // reinvested profit increases principal
  assert.equal(ledger[3].runningBalance, 135000); // withdrawal reduces principal
});

test('codes, vouchers, and bulk distribution rows generate correctly', () => {
  assert.equal(generateInvestorCode([profileA, profileB]), 'INV-003');
  assert.equal(generateInvestorVoucherNo('receipt', entries, '2026-12-28'), 'RCP-2612-003');
  assert.equal(generateInvestorVoucherNo('profit', entries, '2026-12-28'), 'PRF-2612-003');
  assert.equal(generateInvestorVoucherNo('withdrawal', entries, '2026-12-28'), 'WDR-2612-002');
  assert.equal(generateInvestorVoucherNo('intimation', entries, '2026-12-28'), 'INT-2612-002');

  const bulk = buildProfitBulkDistributionRows([profileA, profileB], entries, {
    partnerHeadFilter: 'ALL',
  });
  assert.equal(bulk.length, 2);
  assert.equal(bulk.find((r) => r.investorId === 'inv_a')!.suggestedAmount, 2700); // 2% of 135000
  assert.equal(bulk.find((r) => r.investorId === 'inv_b')!.suggestedAmount, 6000); // 3% of 200000
});
