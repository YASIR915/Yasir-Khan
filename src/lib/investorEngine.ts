import {
  INVESTOR_PARTNER_HEADS,
  type InvestorEntryType,
  type InvestorLedgerEntry,
  type InvestorPartnerHeadId,
  type InvestorProfile,
} from '../types/extensions.ts';

export interface InvestorSummary {
  profile: InvestorProfile;
  openingBalance: number;
  totalReceipts: number;
  totalWithdrawals: number;
  totalProfitPaidOut: number;
  totalProfitReinvested: number;
  totalProfitEarned: number;
  pendingIntimationAmount: number;
  pendingIntimationCount: number;
  currentCapitalBalance: number;
  lastActivityDate: string;
  entryCount: number;
}

export interface PartnerHeadSummary {
  id: InvestorPartnerHeadId;
  label: string;
  investorCount: number;
  activeInvestorCount: number;
  totalOpening: number;
  totalReceipts: number;
  totalWithdrawals: number;
  totalProfitPaidOut: number;
  totalProfitReinvested: number;
  totalProfitEarned: number;
  pendingIntimationAmount: number;
  pendingIntimationCount: number;
  netCapitalHeld: number;
}

export interface ProfitBreakdownRow {
  investorId: string;
  investorCode: string;
  investorName: string;
  partnerHead: InvestorPartnerHeadId;
  profitEntries: number;
  paidOut: number;
  reinvested: number;
  totalProfit: number;
  lastProfitDate: string;
}

export function getPartnerHeadLabel(headId: InvestorPartnerHeadId): string {
  return INVESTOR_PARTNER_HEADS.find((h) => h.id === headId)?.label || headId;
}

export function isValidPartnerHead(value: unknown): value is InvestorPartnerHeadId {
  return value === 'tahir_gul' || value === 'gul_rehman' || value === 'yasir_office';
}

export function generateInvestorCode(existing: InvestorProfile[]): string {
  let maxNum = 0;
  for (const p of existing) {
    const match = /^INV-(\d+)$/i.exec((p.investorCode || '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `INV-${String(maxNum + 1).padStart(3, '0')}`;
}

export function generateInvestorVoucherNo(
  entryType: InvestorEntryType,
  existing: InvestorLedgerEntry[],
  dateIso?: string
): string {
  const prefixMap: Record<InvestorEntryType, string> = {
    receipt: 'RCP',
    profit: 'PRF',
    withdrawal: 'WDR',
    intimation: 'INT',
  };
  const prefix = prefixMap[entryType];
  const ym = (dateIso || new Date().toISOString().slice(0, 10)).slice(2, 7).replace('-', '');
  let maxSeq = 0;
  const rx = new RegExp(`^${prefix}-\\d{4}-(\\d+)$`, 'i');
  for (const e of existing) {
    if (e.entryType !== entryType) continue;
    const match = rx.exec((e.voucherNo || '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${ym}-${String(maxSeq + 1).padStart(3, '0')}`;
}

/**
 * Computes live financial summary for one investor.
 * Net Capital Balance = Opening + Receipts + Reinvested Profit - Withdrawals.
 * (Paid-out profit is tracked separately as cash returned profit without reducing principal.)
 */
export function computeInvestorSummary(
  profile: InvestorProfile,
  allEntries: InvestorLedgerEntry[]
): InvestorSummary {
  const mine = allEntries.filter((e) => e.investorId === profile.id);
  const openingBalance = Math.max(0, Number(profile.openingBalance) || 0);
  let totalReceipts = 0;
  let totalWithdrawals = 0;
  let totalProfitPaidOut = 0;
  let totalProfitReinvested = 0;
  let pendingIntimationAmount = 0;
  let pendingIntimationCount = 0;
  let lastActivityDate = profile.joiningDate || '';

  for (const e of mine) {
    const amt = Math.max(0, Number(e.amount) || 0);
    if (e.date && (!lastActivityDate || e.date > lastActivityDate)) {
      lastActivityDate = e.date;
    }
    if (e.entryType === 'receipt') {
      totalReceipts += amt;
    } else if (e.entryType === 'withdrawal') {
      totalWithdrawals += amt;
    } else if (e.entryType === 'profit') {
      if (e.payoutType === 'reinvested') {
        totalProfitReinvested += amt;
      } else {
        totalProfitPaidOut += amt;
      }
    } else if (
      e.entryType === 'intimation' &&
      (e.intimationStatus === 'pending' || e.intimationStatus === 'approved')
    ) {
      pendingIntimationAmount += amt;
      pendingIntimationCount += 1;
    }
  }

  const totalProfitEarned = Number((totalProfitPaidOut + totalProfitReinvested).toFixed(2));
  const currentCapitalBalance = Number(
    (openingBalance + totalReceipts + totalProfitReinvested - totalWithdrawals).toFixed(2)
  );

  return {
    profile,
    openingBalance: Number(openingBalance.toFixed(2)),
    totalReceipts: Number(totalReceipts.toFixed(2)),
    totalWithdrawals: Number(totalWithdrawals.toFixed(2)),
    totalProfitPaidOut: Number(totalProfitPaidOut.toFixed(2)),
    totalProfitReinvested: Number(totalProfitReinvested.toFixed(2)),
    totalProfitEarned,
    pendingIntimationAmount: Number(pendingIntimationAmount.toFixed(2)),
    pendingIntimationCount,
    currentCapitalBalance,
    lastActivityDate,
    entryCount: mine.length,
  };
}

/**
 * Computes totals per Partner Head (Tahir Gul, Gul Rehman, Yasir Office).
 * Transaction-level partnerHead determines which head received/paid each receipt, profit, withdrawal, or intimation;
 * opening balance attributes to the investor's default partnerHead.
 */
export function computePartnerHeadSummaries(
  profiles: InvestorProfile[],
  allEntries: InvestorLedgerEntry[]
): PartnerHeadSummary[] {
  const map = new Map<InvestorPartnerHeadId, PartnerHeadSummary>();
  for (const h of INVESTOR_PARTNER_HEADS) {
    map.set(h.id, {
      id: h.id,
      label: h.label,
      investorCount: 0,
      activeInvestorCount: 0,
      totalOpening: 0,
      totalReceipts: 0,
      totalWithdrawals: 0,
      totalProfitPaidOut: 0,
      totalProfitReinvested: 0,
      totalProfitEarned: 0,
      pendingIntimationAmount: 0,
      pendingIntimationCount: 0,
      netCapitalHeld: 0,
    });
  }

  for (const p of profiles) {
    const bucket = map.get(p.partnerHead);
    if (!bucket) continue;
    bucket.investorCount += 1;
    if (p.status === 'active') bucket.activeInvestorCount += 1;
    bucket.totalOpening += Math.max(0, Number(p.openingBalance) || 0);
  }

  for (const e of allEntries) {
    const bucket = map.get(e.partnerHead);
    if (!bucket) continue;
    const amt = Math.max(0, Number(e.amount) || 0);
    if (e.entryType === 'receipt') {
      bucket.totalReceipts += amt;
    } else if (e.entryType === 'withdrawal') {
      bucket.totalWithdrawals += amt;
    } else if (e.entryType === 'profit') {
      if (e.payoutType === 'reinvested') {
        bucket.totalProfitReinvested += amt;
      } else {
        bucket.totalProfitPaidOut += amt;
      }
    } else if (
      e.entryType === 'intimation' &&
      (e.intimationStatus === 'pending' || e.intimationStatus === 'approved')
    ) {
      bucket.pendingIntimationAmount += amt;
      bucket.pendingIntimationCount += 1;
    }
  }

  return INVESTOR_PARTNER_HEADS.map((h) => {
    const b = map.get(h.id)!;
    const totalProfitEarned = Number((b.totalProfitPaidOut + b.totalProfitReinvested).toFixed(2));
    const netCapitalHeld = Number(
      (b.totalOpening + b.totalReceipts + b.totalProfitReinvested - b.totalWithdrawals).toFixed(2)
    );
    return {
      ...b,
      totalOpening: Number(b.totalOpening.toFixed(2)),
      totalReceipts: Number(b.totalReceipts.toFixed(2)),
      totalWithdrawals: Number(b.totalWithdrawals.toFixed(2)),
      totalProfitPaidOut: Number(b.totalProfitPaidOut.toFixed(2)),
      totalProfitReinvested: Number(b.totalProfitReinvested.toFixed(2)),
      totalProfitEarned,
      pendingIntimationAmount: Number(b.pendingIntimationAmount.toFixed(2)),
      netCapitalHeld,
    };
  });
}

export function computeProfitBreakdownByInvestor(
  entries: InvestorLedgerEntry[]
): ProfitBreakdownRow[] {
  const map = new Map<string, ProfitBreakdownRow>();
  for (const e of entries) {
    if (e.entryType !== 'profit') continue;
    const amt = Math.max(0, Number(e.amount) || 0);
    const existing = map.get(e.investorId);
    if (existing) {
      existing.profitEntries += 1;
      if (e.payoutType === 'reinvested') existing.reinvested += amt;
      else existing.paidOut += amt;
      existing.totalProfit = Number((existing.paidOut + existing.reinvested).toFixed(2));
      if (e.date && (!existing.lastProfitDate || e.date > existing.lastProfitDate)) {
        existing.lastProfitDate = e.date;
      }
    } else {
      map.set(e.investorId, {
        investorId: e.investorId,
        investorCode: e.investorCode,
        investorName: e.investorName,
        partnerHead: e.partnerHead,
        profitEntries: 1,
        paidOut: e.payoutType === 'reinvested' ? 0 : amt,
        reinvested: e.payoutType === 'reinvested' ? amt : 0,
        totalProfit: amt,
        lastProfitDate: e.date || '',
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.totalProfit - a.totalProfit);
}

export function computeRunningLedger(
  profile: InvestorProfile,
  entries: InvestorLedgerEntry[]
): Array<InvestorLedgerEntry & { effectOnCapital: number; runningBalance: number }> {
  const mine = entries
    .filter((e) => e.investorId === profile.id && e.entryType !== 'intimation')
    .sort((a, b) => {
      const cmp = (a.date || '').localeCompare(b.date || '');
      if (cmp !== 0) return cmp;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

  let balance = Math.max(0, Number(profile.openingBalance) || 0);
  return mine.map((e) => {
    const amt = Math.max(0, Number(e.amount) || 0);
    let effect = 0;
    if (e.entryType === 'receipt') effect = amt;
    else if (e.entryType === 'withdrawal') effect = -amt;
    else if (e.entryType === 'profit' && e.payoutType === 'reinvested') effect = amt;
    balance = Number((balance + effect).toFixed(2));
    return { ...e, effectOnCapital: effect, runningBalance: balance };
  });
}

export function buildProfitBulkDistributionRows(
  profiles: InvestorProfile[],
  allEntries: InvestorLedgerEntry[],
  opts: {
    partnerHeadFilter: 'ALL' | InvestorPartnerHeadId;
    overrideRatePct?: number;
  }
): Array<{
  investorId: string;
  investorCode: string;
  investorName: string;
  partnerHead: InvestorPartnerHeadId;
  capitalBalance: number;
  ratePct: number;
  suggestedAmount: number;
}> {
  return profiles
    .filter((p) => p.status === 'active')
    .filter((p) => opts.partnerHeadFilter === 'ALL' || p.partnerHead === opts.partnerHeadFilter)
    .map((p) => {
      const summary = computeInvestorSummary(p, allEntries);
      const ratePct =
        typeof opts.overrideRatePct === 'number' && Number.isFinite(opts.overrideRatePct)
          ? opts.overrideRatePct
          : Number(p.profitRatePct) || 0;
      const suggestedAmount =
        summary.currentCapitalBalance > 0 && ratePct > 0
          ? Math.round((summary.currentCapitalBalance * ratePct) / 100)
          : 0;
      return {
        investorId: p.id,
        investorCode: p.investorCode,
        investorName: p.fullName,
        partnerHead: p.partnerHead,
        capitalBalance: summary.currentCapitalBalance,
        ratePct,
        suggestedAmount,
      };
    })
    .sort((a, b) => a.investorName.localeCompare(b.investorName));
}
