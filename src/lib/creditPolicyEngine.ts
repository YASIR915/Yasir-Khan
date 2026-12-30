import type { Customer, Invoice } from '../types/erp';

export interface CreditLimitRule {
  /** Normalized lookup key (e.g. lowercase id or name) */
  key: string;
  name: string;
  code?: string;
  /** Maximum unpaid balance allowed (0 = no custom limit) */
  creditLimit: number;
  /** Optional entity-specific closing day (1-31). Falls back to globalClosingDay. */
  closingDay?: number;
  /** When Admin/Manager clears ledger manually for YYYY-MM, Normal Invoice unlocks for that month */
  clearedMonthKey?: string;
  updatedAt?: string;
}

export interface CreditPolicyConfig {
  /** Day of month (1-31) when ledger must be cleared. Null/0 = disabled. */
  globalClosingDay: number | null;
  /** When true, block operators from creating Normal Invoice on/after closing day if balance > 0 */
  blockOperatorAfterClosingDay: boolean;
  medRepLimits: CreditLimitRule[];
  salesmanLimits: CreditLimitRule[];
  partyLimits: CreditLimitRule[];
  updatedBy?: string;
  updatedAt?: string;
}

export const DEFAULT_CREDIT_POLICY: CreditPolicyConfig = {
  globalClosingDay: null,
  blockOperatorAfterClosingDay: true,
  medRepLimits: [],
  salesmanLimits: [],
  partyLimits: [],
};

export function normalizePolicyKey(val?: string | null): string {
  return (val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function getEffectiveClosingDayInMonth(dateIso: string, closingDay: number): number {
  const parts = (dateIso || '').slice(0, 10).split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const month = parts[1] || new Date().getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  return Math.max(1, Math.min(daysInMonth, Math.round(closingDay)));
}

export function isClosingDayReached(dateIso: string, closingDay?: number | null): boolean {
  if (!closingDay || closingDay < 1 || closingDay > 31) return false;
  const clean = (dateIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const day = Number(clean.slice(8, 10));
  const effDay = getEffectiveClosingDayInMonth(clean, closingDay);
  return day >= effDay;
}

function getUnpaidInvoiceAmount(inv: Invoice): number {
  if (inv.status === 'paid' || inv.status === 'void' || inv.status === 'draft') return 0;
  const raw = typeof inv.totalAmount === 'number' ? inv.totalAmount : Number(inv.totalAmount) || 0;
  const paid = typeof (inv as { paidAmount?: number }).paidAmount === 'number'
    ? Number((inv as { paidAmount?: number }).paidAmount)
    : 0;
  return Math.max(0, Math.round((raw - paid) * 100) / 100);
}

export function computeOutstandingMaps(invoices: Invoice[]): {
  byParty: Map<string, number>;
  bySalesman: Map<string, number>;
  byMedRep: Map<string, number>;
} {
  const byParty = new Map<string, number>();
  const bySalesman = new Map<string, number>();
  const byMedRep = new Map<string, number>();

  for (const inv of invoices) {
    const due = getUnpaidInvoiceAmount(inv);
    if (due <= 0) continue;

    // Party balance
    const pKeys = new Set<string>();
    if (inv.customerId) pKeys.add(normalizePolicyKey(inv.customerId));
    if (inv.customerName) pKeys.add(normalizePolicyKey(inv.customerName));
    for (const k of pKeys) {
      if (k) byParty.set(k, Math.round(((byParty.get(k) || 0) + due) * 100) / 100);
    }

    // Salesman balance (index by name and optional salesmanCode)
    const invAny = inv as Omit<Invoice, 'accountOn'> & {
      accountOn?: string;
      settlementPartyType?: string;
      settlementPartyName?: string;
      salesmanCode?: string;
    };
    const smKeys = new Set<string>();
    if (inv.salesmanName) smKeys.add(normalizePolicyKey(inv.salesmanName));
    if (invAny.salesmanCode) smKeys.add(normalizePolicyKey(invAny.salesmanCode));
    for (const smKey of smKeys) {
      if (smKey) bySalesman.set(smKey, Math.round(((bySalesman.get(smKey) || 0) + due) * 100) / 100);
    }

    // Med.Rep balance (invoices routed to Med.Rep settlement: accountOn='fake' + settlementPartyType='Med.Rep')
    const isMedRep =
      invAny.accountOn === 'med_rep' ||
      (invAny.accountOn === 'fake' &&
        String(invAny.settlementPartyType || '').trim().toLowerCase() === 'med.rep');
    if (isMedRep && invAny.settlementPartyName) {
      const mrKey = normalizePolicyKey(invAny.settlementPartyName);
      if (mrKey) {
        byMedRep.set(mrKey, Math.round(((byMedRep.get(mrKey) || 0) + due) * 100) / 100);
      }
    }
  }

  return { byParty, bySalesman, byMedRep };
}

function findRule(rules: CreditLimitRule[], ...keys: Array<string | undefined | null>): CreditLimitRule | undefined {
  const normKeys = keys.map(normalizePolicyKey).filter(Boolean);
  if (normKeys.length === 0) return undefined;
  return rules.find((r) => {
    const rk = normalizePolicyKey(r.key);
    const rn = normalizePolicyKey(r.name);
    const rc = normalizePolicyKey(r.code);
    return normKeys.some((k) => k === rk || k === rn || (rc && k === rc));
  });
}

export interface CreditPolicyEvaluation {
  allowed: boolean;
  blockedReasons: string[];
  closingDayBlocked: boolean;
  effectiveClosingDay: number | null;
  partyUsed: number;
  partyLimit: number;
  salesmanUsed: number;
  salesmanLimit: number;
  medRepUsed: number;
  medRepLimit: number;
}

export function evaluateCreditAndClosingPolicy(params: {
  policy: CreditPolicyConfig;
  refDateIso: string;
  invoiceAmount: number;
  customer: Pick<Customer, 'id' | 'name' | 'company' | 'custCode' | 'balance' | 'creditLimit'>;
  salesmanName?: string;
  salesmanCode?: string;
  medRepName?: string;
  isMedRepMode?: boolean;
  outstanding: {
    byParty: Map<string, number>;
    bySalesman: Map<string, number>;
    byMedRep: Map<string, number>;
  };
}): CreditPolicyEvaluation {
  const {
    policy,
    refDateIso,
    invoiceAmount,
    customer,
    salesmanName,
    salesmanCode,
    medRepName,
    isMedRepMode,
    outstanding,
  } = params;

  const amount = Math.max(0, Number(invoiceAmount) || 0);
  const currentMonthKey = (refDateIso || new Date().toISOString().slice(0, 10)).slice(0, 7);
  const blockedReasons: string[] = [];
  let closingDayBlocked = false;

  // 1. Party Credit Limit
  const partyRule = findRule(policy.partyLimits, customer.id, customer.custCode, customer.company, customer.name);
  const partyUsedFromInv = Math.max(
    outstanding.byParty.get(normalizePolicyKey(customer.id)) || 0,
    outstanding.byParty.get(normalizePolicyKey(customer.company || customer.name)) || 0
  );
  const partyUsed = Math.max(Number(customer.balance) || 0, partyUsedFromInv);
  const partyLimit =
    partyRule && partyRule.creditLimit > 0
      ? partyRule.creditLimit
      : Math.max(0, Number(customer.creditLimit) || 0);

  if (partyLimit > 0 && partyUsed + amount > partyLimit) {
    blockedReasons.push(
      `Party Credit Limit exceeded (${customer.company || customer.name}): Balance + Bill PKR ${Math.round(partyUsed + amount).toLocaleString('en-PK')} > Limit PKR ${Math.round(partyLimit).toLocaleString('en-PK')}.`
    );
  }

  // 2. Salesman Credit Limit
  const smRule = salesmanName
    ? findRule(policy.salesmanLimits, salesmanCode, salesmanName)
    : undefined;
  const salesmanUsed = salesmanName || salesmanCode
    ? Math.max(
        salesmanName ? outstanding.bySalesman.get(normalizePolicyKey(salesmanName)) || 0 : 0,
        salesmanCode ? outstanding.bySalesman.get(normalizePolicyKey(salesmanCode)) || 0 : 0
      )
    : 0;
  const salesmanLimit = smRule && smRule.creditLimit > 0 ? smRule.creditLimit : 0;
  if (salesmanLimit > 0 && salesmanUsed + amount > salesmanLimit) {
    blockedReasons.push(
      `Salesman Credit Limit exceeded (${salesmanName}): Balance + Bill PKR ${Math.round(salesmanUsed + amount).toLocaleString('en-PK')} > Limit PKR ${Math.round(salesmanLimit).toLocaleString('en-PK')}.`
    );
  }

  // 3. Med.Rep Credit Limit
  const mrRule = medRepName ? findRule(policy.medRepLimits, medRepName) : undefined;
  const medRepUsed = medRepName
    ? outstanding.byMedRep.get(normalizePolicyKey(medRepName)) || 0
    : 0;
  const medRepLimit = mrRule && mrRule.creditLimit > 0 ? mrRule.creditLimit : 0;
  if (isMedRepMode && medRepLimit > 0 && medRepUsed + amount > medRepLimit) {
    blockedReasons.push(
      `Med.Rep Credit Limit exceeded (${medRepName}): Balance + Bill PKR ${Math.round(medRepUsed + amount).toLocaleString('en-PK')} > Limit PKR ${Math.round(medRepLimit).toLocaleString('en-PK')}.`
    );
  }

  // 4. Monthly Closing Day (Ledger Clear Day) enforcement
  const partyClosingDay = partyRule?.closingDay || policy.globalClosingDay || null;
  const smClosingDay = smRule?.closingDay || policy.globalClosingDay || null;
  const mrClosingDay = mrRule?.closingDay || policy.globalClosingDay || null;
  const effectiveClosingDay = partyClosingDay || smClosingDay || mrClosingDay || null;

  if (policy.blockOperatorAfterClosingDay) {
    if (
      partyClosingDay &&
      isClosingDayReached(refDateIso, partyClosingDay) &&
      partyUsed > 0 &&
      partyRule?.clearedMonthKey !== currentMonthKey
    ) {
      closingDayBlocked = true;
      blockedReasons.push(
        `Closing Day (${partyClosingDay} tareekh) guzar chuki hai — Party "${customer.company || customer.name}" ka ledger PKR ${Math.round(partyUsed).toLocaleString('en-PK')} clear hona baqi hai. Normal Invoice band hai.`
      );
    }

    if (
      smRule &&
      smClosingDay &&
      isClosingDayReached(refDateIso, smClosingDay) &&
      salesmanUsed > 0 &&
      smRule.clearedMonthKey !== currentMonthKey
    ) {
      closingDayBlocked = true;
      blockedReasons.push(
        `Closing Day (${smClosingDay} tareekh) guzar chuki hai — Salesman "${salesmanName}" ka ledger PKR ${Math.round(salesmanUsed).toLocaleString('en-PK')} clear hona baqi hai.`
      );
    }

    if (
      isMedRepMode &&
      mrRule &&
      mrClosingDay &&
      isClosingDayReached(refDateIso, mrClosingDay) &&
      medRepUsed > 0 &&
      mrRule.clearedMonthKey !== currentMonthKey
    ) {
      closingDayBlocked = true;
      blockedReasons.push(
        `Closing Day (${mrClosingDay} tareekh) guzar chuki hai — Med.Rep "${medRepName}" ka ledger PKR ${Math.round(medRepUsed).toLocaleString('en-PK')} clear hona baqi hai.`
      );
    }
  }

  return {
    allowed: blockedReasons.length === 0,
    blockedReasons,
    closingDayBlocked,
    effectiveClosingDay,
    partyUsed,
    partyLimit,
    salesmanUsed,
    salesmanLimit,
    medRepUsed,
    medRepLimit,
  };
}

export function sanitizeCreditPolicy(raw: unknown): CreditPolicyConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CREDIT_POLICY };
  const obj = raw as Record<string, unknown>;
  const cleanClosing = (val: unknown): number | null => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 1 || n > 31) return null;
    return Math.round(n);
  };
  const cleanRules = (arr: unknown): CreditLimitRule[] => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const out: CreditLimitRule[] = [];
    for (const item of arr.slice(0, 1000)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = typeof r.name === 'string' ? r.name.trim().slice(0, 160) : '';
      const key = normalizePolicyKey(typeof r.key === 'string' && r.key.trim() ? r.key : name);
      if (!key || !name || seen.has(key)) continue;
      seen.add(key);
      const closing = cleanClosing(r.closingDay);
      const cleared =
        typeof r.clearedMonthKey === 'string' && /^\d{4}-\d{2}$/.test(r.clearedMonthKey.trim())
          ? r.clearedMonthKey.trim()
          : undefined;
      out.push({
        key,
        name,
        code: typeof r.code === 'string' ? r.code.trim().slice(0, 40) || undefined : undefined,
        creditLimit: Math.max(0, Math.round((Number(r.creditLimit) || 0) * 100) / 100),
        closingDay: closing ?? undefined,
        clearedMonthKey: cleared,
        updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
      });
    }
    return out;
  };
  return {
    globalClosingDay: cleanClosing(obj.globalClosingDay),
    blockOperatorAfterClosingDay: obj.blockOperatorAfterClosingDay !== false,
    medRepLimits: cleanRules(obj.medRepLimits),
    salesmanLimits: cleanRules(obj.salesmanLimits),
    partyLimits: cleanRules(obj.partyLimits),
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : undefined,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

const LOCAL_CREDIT_POLICY_KEY = 'alharram_credit_policy_v1';

export function loadLocalCreditPolicyCache(): CreditPolicyConfig {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_CREDIT_POLICY };
  try {
    const raw = localStorage.getItem(LOCAL_CREDIT_POLICY_KEY);
    if (!raw) return { ...DEFAULT_CREDIT_POLICY };
    return sanitizeCreditPolicy(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CREDIT_POLICY };
  }
}

export function saveLocalCreditPolicyCache(policy: CreditPolicyConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_CREDIT_POLICY_KEY, JSON.stringify(policy));
  } catch {
    // Ignore storage quota errors
  }
}
