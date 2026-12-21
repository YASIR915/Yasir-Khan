import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysToIsoDate,
  applySettlementToClaim,
  computeClaimAging,
  computeClaimLineAmount,
  computeReplacementStockValue,
  formatAnnualClaimNumber,
  groupClaimsByCompany,
  groupClaimsByParty,
  summarizeClaims,
} from './claimsEngine.ts';
import type { ClaimSettlement, CustomerClaim } from '../types/erp.ts';

function makeClaim(overrides: Partial<CustomerClaim>): CustomerClaim {
  return {
    id: 'clm_1',
    orgId: 'atlas-hq',
    claimNumber: 'CLM-2026-0001',
    claimDate: '2026-11-01',
    expectedSettleDate: '2026-11-26',
    waitingDays: 25,
    customerName: 'Al-Shifa Pharmacy',
    company: 'LISKO',
    claimType: 'discount_claim',
    claimAmount: 10000,
    settledAmount: 0,
    remainingAmount: 10000,
    status: 'pending',
    createdBy: 'uid_admin',
    ...overrides,
  };
}

test('formatAnnualClaimNumber formats CLM and STL sequences safely', () => {
  assert.equal(formatAnnualClaimNumber('CLM', 2026, 1), 'CLM-2026-0001');
  assert.equal(formatAnnualClaimNumber('STL', 2027, 42), 'STL-2027-0042');
});

test('addDaysToIsoDate calculates 20, 25, and 30 day settlement dates accurately', () => {
  assert.equal(addDaysToIsoDate('2026-11-01', 20), '2026-11-21');
  assert.equal(addDaysToIsoDate('2026-11-01', 25), '2026-11-26');
  assert.equal(addDaysToIsoDate('2026-11-01', 30), '2026-12-01');
});

test('computeClaimAging classifies waiting, 20-30 day due window, overdue, and settled accurately', () => {
  const waiting = computeClaimAging(makeClaim({ claimDate: '2026-12-10', expectedSettleDate: '2027-01-04' }), '2026-12-20');
  assert.equal(waiting.bucket, 'waiting');
  assert.equal(waiting.daysOpen, 10);

  const dueWindow = computeClaimAging(makeClaim({ claimDate: '2026-11-25', expectedSettleDate: '2026-12-25' }), '2026-12-20');
  assert.equal(dueWindow.bucket, 'due_window');
  assert.equal(dueWindow.daysOpen, 25);

  const overdue = computeClaimAging(makeClaim({ claimDate: '2026-11-10', expectedSettleDate: '2026-12-05' }), '2026-12-20');
  assert.equal(overdue.bucket, 'overdue');
  assert.ok(overdue.daysOpen > 30);

  const settled = computeClaimAging(
    makeClaim({ claimDate: '2026-11-01', expectedSettleDate: '2026-11-26', status: 'settled', lastSettledDate: '2026-11-24' }),
    '2026-12-20'
  );
  assert.equal(settled.bucket, 'settled');
  assert.equal(settled.daysOpen, 23);
});

test('computeClaimLineAmount calculates qty * rate * discount% or direct PKR', () => {
  assert.equal(computeClaimLineAmount({ qty: 100, rate: 250, discountPct: 10 }), 2500);
  assert.equal(computeClaimLineAmount({ qty: 10, rate: 120 }), 1200);
  assert.equal(computeClaimLineAmount({ directAmount: 4750.5 }), 4750.5);
  assert.equal(computeReplacementStockValue(25, 180.5), 4512.5);
});

test('applySettlementToClaim supports partial settlement then full settlement and blocks overpayment', () => {
  const claim = makeClaim({ claimAmount: 50000, settledAmount: 0, remainingAmount: 50000 });
  const first = applySettlementToClaim(claim, 20000);
  assert.equal(first.settledAmount, 20000);
  assert.equal(first.remainingAmount, 30000);
  assert.equal(first.status, 'partial');

  const second = applySettlementToClaim({ claimAmount: 50000, settledAmount: first.settledAmount, status: first.status }, 30000);
  assert.equal(second.settledAmount, 50000);
  assert.equal(second.remainingAmount, 0);
  assert.equal(second.status, 'settled');

  assert.throws(() => applySettlementToClaim({ claimAmount: 50000, settledAmount: 40000, status: 'partial' }, 15000));
});

test('summarizeClaims, groupClaimsByCompany, and groupClaimsByParty exclude rejected claims and break down modes', () => {
  const claims: CustomerClaim[] = [
    makeClaim({ id: '1', company: 'LISKO', customerCode: 'C1', customerName: 'Party A', claimDate: '2026-11-25', expectedSettleDate: '2026-12-22', claimAmount: 10000, settledAmount: 4000, remainingAmount: 6000, status: 'partial' }),
    makeClaim({ id: '2', company: 'STERIES', customerCode: 'C2', customerName: 'Party B', claimDate: '2026-11-05', expectedSettleDate: '2026-11-30', claimAmount: 20000, settledAmount: 0, remainingAmount: 20000, status: 'sent_to_company' }),
    makeClaim({ id: '3', company: 'LISKO', customerCode: 'C1', customerName: 'Party A', claimAmount: 5000, settledAmount: 0, remainingAmount: 5000, status: 'rejected' }),
  ];
  const settlements: ClaimSettlement[] = [
    {
      id: 's1',
      orgId: 'atlas-hq',
      settlementNumber: 'STL-2026-0001',
      claimId: '1',
      claimNumber: 'CLM-2026-0001',
      customerName: 'Party A',
      company: 'LISKO',
      settlementDate: '2026-12-18',
      settlementType: 'replacement_stock',
      amount: 2500,
      createdBy: 'uid_admin',
    },
    {
      id: 's2',
      orgId: 'atlas-hq',
      settlementNumber: 'STL-2026-0002',
      claimId: '1',
      claimNumber: 'CLM-2026-0001',
      customerName: 'Party A',
      company: 'LISKO',
      settlementDate: '2026-12-19',
      settlementType: 'bank_refund',
      amount: 1500,
      createdBy: 'uid_admin',
    },
  ];

  const totals = summarizeClaims(claims, settlements, '2026-12-20');
  assert.equal(totals.totalClaims, 3);
  assert.equal(totals.rejectedCount, 1);
  assert.equal(totals.totalClaimAmount, 30000);
  assert.equal(totals.totalSettledAmount, 4000);
  assert.equal(totals.totalPendingAmount, 26000);
  assert.equal(totals.dueWindowCount, 1);
  assert.equal(totals.overdueCount, 1);
  assert.equal(totals.stockSettledValue, 2500);
  assert.equal(totals.cashBankSettledValue, 1500);

  const byCompany = groupClaimsByCompany(claims, '2026-12-20');
  assert.equal(byCompany.length, 2);
  assert.equal(byCompany[0].company, 'STERIES');
  assert.equal(byCompany[0].pendingAmount, 20000);

  const byParty = groupClaimsByParty(claims);
  assert.equal(byParty.length, 2);
  assert.equal(byParty[0].customerName, 'Party B');
});
