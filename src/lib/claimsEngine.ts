import type { ClaimSettlement, ClaimStatus, ClaimType, CustomerClaim } from '../types/erp';

export const CLAIM_TYPE_LABELS: Record<ClaimType, string> = {
  discount_claim: 'Discount Claim',
  special_rate_diff: 'Special Rate Diff',
  scheme_promo: 'Scheme / Promo',
  expiry_return: 'Expiry / Return',
  bonus_claim: 'Bonus Claim',
  other: 'Other',
};

export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  pending: 'Pending',
  sent_to_company: 'Sent to Company',
  partial: 'Partial Settled',
  settled: 'Settled',
  rejected: 'Rejected',
};

export const SETTLEMENT_TYPE_LABELS: Record<ClaimSettlement['settlementType'], string> = {
  cash_refund: 'Cash Refund / Adjust',
  bank_refund: 'Bank Transfer / Refund',
  credit_note: 'Company Credit Note',
  replacement_stock: 'Replacement Stock (Free)',
};

export type ClaimAgingBucket = 'waiting' | 'due_window' | 'overdue' | 'settled' | 'rejected';

export interface ClaimAgingInfo {
  daysOpen: number;
  daysUntilDue: number;
  bucket: ClaimAgingBucket;
  label: string;
}

export interface ClaimSummaryTotals {
  totalClaims: number;
  totalClaimAmount: number;
  totalSettledAmount: number;
  totalPendingAmount: number;
  waitingCount: number;
  dueWindowCount: number;
  overdueCount: number;
  settledCount: number;
  rejectedCount: number;
  dueWindowAmount: number;
  overdueAmount: number;
  stockSettledValue: number;
  cashBankSettledValue: number;
  creditNoteSettledValue: number;
}

export interface CompanyClaimSummaryRow {
  company: string;
  claimCount: number;
  totalClaimAmount: number;
  settledAmount: number;
  pendingAmount: number;
  dueWindowCount: number;
  overdueCount: number;
}

export interface PartyClaimSummaryRow {
  partyKey: string;
  customerCode: string;
  customerName: string;
  claimCount: number;
  totalClaimAmount: number;
  settledAmount: number;
  pendingAmount: number;
}

function roundMoney(value: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function formatAnnualClaimNumber(prefix: 'CLM' | 'STL', year: number, sequence: number): string {
  const safeYear = Math.max(2000, Math.min(2100, Math.floor(Number(year) || new Date().getFullYear())));
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${prefix}-${safeYear}-${String(safeSeq).padStart(4, '0')}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  const base = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date();
  base.setUTCDate(base.getUTCDate() + Math.round(Number(days) || 0));
  return base.toISOString().slice(0, 10);
}

export function diffDaysBetweenIso(fromIso: string, toIso: string): number {
  const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec((fromIso || '').trim());
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec((toIso || '').trim());
  if (!m1 || !m2) return 0;
  const d1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const d2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  return Math.round((d2 - d1) / 86_400_000);
}

export function computeClaimAging(claim: Pick<CustomerClaim, 'claimDate' | 'expectedSettleDate' | 'status' | 'lastSettledDate'>, todayIso?: string): ClaimAgingInfo {
  const today = (todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (claim.status === 'settled') {
    const daysTaken = Math.max(0, diffDaysBetweenIso(claim.claimDate, claim.lastSettledDate || today));
    return {
      daysOpen: daysTaken,
      daysUntilDue: 0,
      bucket: 'settled',
      label: daysTaken > 0 ? `Settled in ${daysTaken}d` : 'Settled',
    };
  }
  if (claim.status === 'rejected') {
    return {
      daysOpen: Math.max(0, diffDaysBetweenIso(claim.claimDate, today)),
      daysUntilDue: 0,
      bucket: 'rejected',
      label: 'Rejected',
    };
  }
  const daysOpen = Math.max(0, diffDaysBetweenIso(claim.claimDate, today));
  const daysUntilDue = diffDaysBetweenIso(today, claim.expectedSettleDate);

  if (daysOpen > 30 || daysUntilDue < 0) {
    const overBy = daysUntilDue < 0 ? Math.abs(daysUntilDue) : daysOpen - 30;
    return {
      daysOpen,
      daysUntilDue,
      bucket: 'overdue',
      label: `${daysOpen}d · Overdue ${overBy}d`,
    };
  }
  if (daysOpen >= 20) {
    return {
      daysOpen,
      daysUntilDue,
      bucket: 'due_window',
      label: daysUntilDue > 0 ? `${daysOpen}d · Due in ${daysUntilDue}d` : `${daysOpen}d · Due Today`,
    };
  }
  return {
    daysOpen,
    daysUntilDue,
    bucket: 'waiting',
    label: `${daysOpen}d (${daysUntilDue}d left)`,
  };
}

export function computeClaimLineAmount(input: {
  qty?: number;
  rate?: number;
  discountPct?: number;
  directAmount?: number;
}): number {
  const direct = roundMoney(Number(input.directAmount) || 0);
  const qty = Number(input.qty) || 0;
  const rate = Number(input.rate) || 0;
  const discountPct = Math.max(0, Math.min(100, Number(input.discountPct) || 0));
  if (qty > 0 && rate > 0) {
    const gross = qty * rate;
    return roundMoney(discountPct > 0 ? (gross * discountPct) / 100 : gross);
  }
  return Math.max(0, direct);
}

export function computeReplacementStockValue(qty: number, unitRate: number): number {
  const q = Math.max(0, Number(qty) || 0);
  const r = Math.max(0, Number(unitRate) || 0);
  return roundMoney(q * r);
}

export function applySettlementToClaim(
  claim: Pick<CustomerClaim, 'claimAmount' | 'settledAmount' | 'status'>,
  settlementAmount: number
): {
  settledAmount: number;
  remainingAmount: number;
  status: ClaimStatus;
} {
  const total = roundMoney(Math.max(0, claim.claimAmount));
  const currentSettled = roundMoney(Math.max(0, claim.settledAmount));
  const added = roundMoney(Math.max(0, settlementAmount));
  if (added <= 0) {
    throw new Error('Settlement amount must be greater than zero.');
  }
  const remainingBefore = roundMoney(Math.max(0, total - currentSettled));
  if (added > remainingBefore + 0.01) {
    throw new Error(`Settlement amount (${added}) exceeds remaining claim balance (${remainingBefore}).`);
  }
  const nextSettled = roundMoney(Math.min(total, currentSettled + added));
  const nextRemaining = roundMoney(Math.max(0, total - nextSettled));
  const nextStatus: ClaimStatus = nextRemaining <= 0.01 ? 'settled' : 'partial';
  return {
    settledAmount: nextSettled,
    remainingAmount: nextRemaining <= 0.01 ? 0 : nextRemaining,
    status: nextStatus,
  };
}

export function summarizeClaims(
  claims: CustomerClaim[],
  settlements: ClaimSettlement[] = [],
  todayIso?: string
): ClaimSummaryTotals {
  const totals: ClaimSummaryTotals = {
    totalClaims: 0,
    totalClaimAmount: 0,
    totalSettledAmount: 0,
    totalPendingAmount: 0,
    waitingCount: 0,
    dueWindowCount: 0,
    overdueCount: 0,
    settledCount: 0,
    rejectedCount: 0,
    dueWindowAmount: 0,
    overdueAmount: 0,
    stockSettledValue: 0,
    cashBankSettledValue: 0,
    creditNoteSettledValue: 0,
  };

  for (const c of claims) {
    totals.totalClaims += 1;
    if (c.status === 'rejected') {
      totals.rejectedCount += 1;
      continue;
    }
    const amt = roundMoney(c.claimAmount);
    const settled = roundMoney(c.settledAmount);
    const rem = roundMoney(Math.max(0, c.remainingAmount));
    totals.totalClaimAmount = roundMoney(totals.totalClaimAmount + amt);
    totals.totalSettledAmount = roundMoney(totals.totalSettledAmount + settled);
    totals.totalPendingAmount = roundMoney(totals.totalPendingAmount + rem);

    const aging = computeClaimAging(c, todayIso);
    if (aging.bucket === 'settled') totals.settledCount += 1;
    else if (aging.bucket === 'overdue') {
      totals.overdueCount += 1;
      totals.overdueAmount = roundMoney(totals.overdueAmount + rem);
    } else if (aging.bucket === 'due_window') {
      totals.dueWindowCount += 1;
      totals.dueWindowAmount = roundMoney(totals.dueWindowAmount + rem);
    } else if (aging.bucket === 'waiting') {
      totals.waitingCount += 1;
    }
  }

  for (const s of settlements) {
    const val = roundMoney(s.amount);
    if (s.settlementType === 'replacement_stock') {
      totals.stockSettledValue = roundMoney(totals.stockSettledValue + val);
    } else if (s.settlementType === 'credit_note') {
      totals.creditNoteSettledValue = roundMoney(totals.creditNoteSettledValue + val);
    } else {
      totals.cashBankSettledValue = roundMoney(totals.cashBankSettledValue + val);
    }
  }

  return totals;
}

export function groupClaimsByCompany(claims: CustomerClaim[], todayIso?: string): CompanyClaimSummaryRow[] {
  const map = new Map<string, CompanyClaimSummaryRow>();
  for (const c of claims) {
    if (c.status === 'rejected') continue;
    const key = (c.company || 'GENERAL').trim().toUpperCase();
    const existing = map.get(key) || {
      company: key,
      claimCount: 0,
      totalClaimAmount: 0,
      settledAmount: 0,
      pendingAmount: 0,
      dueWindowCount: 0,
      overdueCount: 0,
    };
    existing.claimCount += 1;
    existing.totalClaimAmount = roundMoney(existing.totalClaimAmount + c.claimAmount);
    existing.settledAmount = roundMoney(existing.settledAmount + c.settledAmount);
    existing.pendingAmount = roundMoney(existing.pendingAmount + Math.max(0, c.remainingAmount));
    const aging = computeClaimAging(c, todayIso);
    if (aging.bucket === 'due_window') existing.dueWindowCount += 1;
    if (aging.bucket === 'overdue') existing.overdueCount += 1;
    map.set(key, existing);
  }
  return Array.from(map.values()).sort((a, b) => b.pendingAmount - a.pendingAmount || a.company.localeCompare(b.company));
}

export function groupClaimsByParty(claims: CustomerClaim[]): PartyClaimSummaryRow[] {
  const map = new Map<string, PartyClaimSummaryRow>();
  for (const c of claims) {
    if (c.status === 'rejected') continue;
    const code = (c.customerCode || '').trim();
    const name = (c.customerName || 'Unknown Party').trim();
    const key = `${code.toLowerCase()}::${name.toLowerCase()}`;
    const existing = map.get(key) || {
      partyKey: key,
      customerCode: code,
      customerName: name,
      claimCount: 0,
      totalClaimAmount: 0,
      settledAmount: 0,
      pendingAmount: 0,
    };
    existing.claimCount += 1;
    existing.totalClaimAmount = roundMoney(existing.totalClaimAmount + c.claimAmount);
    existing.settledAmount = roundMoney(existing.settledAmount + c.settledAmount);
    existing.pendingAmount = roundMoney(existing.pendingAmount + Math.max(0, c.remainingAmount));
    map.set(key, existing);
  }
  return Array.from(map.values()).sort((a, b) => b.pendingAmount - a.pendingAmount || a.customerName.localeCompare(b.customerName));
}
