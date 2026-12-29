import type { Expense, ExpenseCategory, InvoiceItem, Product } from '../types/erp';

export type InvoicePrintFormat = 'a4' | 'a5' | 'thermal';

export interface PartyRateContract {
  id: string;
  customerId: string;
  customerName: string;
  customerCode?: string;
  productId: string;
  productSku: string;
  productName: string;
  contractTp: number;
  contractDiscountPct?: number;
  notes?: string;
  updatedAt: string;
}

export type ExpenseBudgetMap = Partial<Record<ExpenseCategory, number>>;

export interface ExpenseBudgetStatus {
  category: ExpenseCategory;
  monthKey: string;
  budget: number;
  spent: number;
  remaining: number;
  pctUsed: number;
  status: 'unbudgeted' | 'ok' | 'warning' | 'exceeded';
}

export interface PoReceiveLineInput {
  productId: string;
  productName: string;
  billedQty: number;
  billedBonus: number;
  unitCost: number;
  receivedQty: number;
  shortQty: number;
  extraBonusQty: number;
}

export interface PoReceiveVarianceSummary {
  lines: Array<
    PoReceiveLineInput & {
      varianceQty: number;
      varianceValue: number;
      hasMismatch: boolean;
    }
  >;
  totalShortQty: number;
  totalExtraBonusQty: number;
  totalShortValue: number;
  hasAnyMismatch: boolean;
}

const PARTY_CONTRACTS_KEY = 'alharram_party_rate_contracts_v1';
const EXPENSE_BUDGETS_KEY = 'alharram_expense_budgets_v1';

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

// ---------------------------------------------------------------------------
// #4 Party-wise Custom Rate Contracts
// ---------------------------------------------------------------------------
export function loadPartyRateContracts(): PartyRateContract[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(PARTY_CONTRACTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PartyRateContract[]) : [];
  } catch {
    return [];
  }
}

export function savePartyRateContracts(list: PartyRateContract[]): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(PARTY_CONTRACTS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertPartyRateContract(
  list: PartyRateContract[],
  entry: Omit<PartyRateContract, 'id' | 'updatedAt'>
): PartyRateContract[] {
  const existingIdx = list.findIndex(
    (c) => c.customerId === entry.customerId && c.productId === entry.productId
  );
  const now = new Date().toISOString().slice(0, 10);
  const next: PartyRateContract = {
    ...entry,
    contractTp: Math.max(0, Number(entry.contractTp) || 0),
    contractDiscountPct:
      entry.contractDiscountPct !== undefined && Number(entry.contractDiscountPct) >= 0
        ? Math.min(100, Number(entry.contractDiscountPct))
        : undefined,
    id: existingIdx >= 0 ? list[existingIdx].id : `prc_${entry.customerId}_${entry.productId}`,
    updatedAt: now,
  };
  if (existingIdx >= 0) {
    const copy = [...list];
    copy[existingIdx] = next;
    return copy;
  }
  return [next, ...list];
}

export function findPartyRateContract(
  contracts: PartyRateContract[],
  customerId?: string | null,
  productId?: string | null
): PartyRateContract | null {
  if (!customerId || !productId) return null;
  return (
    contracts.find((c) => c.customerId === customerId && c.productId === productId) || null
  );
}

// ---------------------------------------------------------------------------
// #1 Repeat / Copy Invoice line mapping
// ---------------------------------------------------------------------------
export function matchRepeatInvoiceItems(
  items: Pick<InvoiceItem, 'productId' | 'productName' | 'quantity' | 'bonus' | 'cartons' | 'discountAmount' | 'unitPrice'>[],
  products: Pick<Product, 'id' | 'name' | 'sku' | 'status'>[]
): Array<{
  product: Pick<Product, 'id' | 'name' | 'sku' | 'status'>;
  quantity: number;
  bonus: number;
  cartons: number;
  discountAmount: number;
  unitPrice: number;
}> {
  const out: Array<{
    product: Pick<Product, 'id' | 'name' | 'sku' | 'status'>;
    quantity: number;
    bonus: number;
    cartons: number;
    discountAmount: number;
    unitPrice: number;
  }> = [];
  for (const it of items) {
    const byId = products.find((p) => p.id === it.productId);
    const byName =
      !byId && it.productName
        ? products.find((p) => p.name.trim().toLowerCase() === it.productName.trim().toLowerCase())
        : undefined;
    const matched = byId || byName;
    if (!matched) continue;
    out.push({
      product: matched,
      quantity: Math.max(1, Math.floor(Number(it.quantity) || 1)),
      bonus: Math.max(0, Number(it.bonus) || 0),
      cartons: Math.max(0, Number(it.cartons) || 0),
      discountAmount: Math.max(0, Number(it.discountAmount) || 0),
      unitPrice: Math.max(0, Number(it.unitPrice) || 0),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// #10 Monthly Expense Budget & Limit Alert
// ---------------------------------------------------------------------------
export function loadExpenseBudgets(): ExpenseBudgetMap {
  if (!hasStorage()) return {};
  try {
    const raw = localStorage.getItem(EXPENSE_BUDGETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as ExpenseBudgetMap) : {};
  } catch {
    return {};
  }
}

export function saveExpenseBudgets(map: ExpenseBudgetMap): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(EXPENSE_BUDGETS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function computeExpenseBudgetStatuses(
  categories: ExpenseCategory[],
  expenses: Pick<Expense, 'category' | 'amount' | 'expenseDate' | 'status'>[],
  budgets: ExpenseBudgetMap,
  monthKey: string
): ExpenseBudgetStatus[] {
  const mKey = (monthKey || '').slice(0, 7);
  return categories.map((category) => {
    const budget = Math.max(0, Number(budgets[category]) || 0);
    const spent = expenses
      .filter(
        (e) =>
          e.category === category &&
          e.status !== 'rejected' &&
          (!mKey || (e.expenseDate || '').slice(0, 7) === mKey)
      )
      .reduce((sum, e) => sum + Math.max(0, Number(e.amount) || 0), 0);
    const remaining = budget > 0 ? Math.round((budget - spent) * 100) / 100 : 0;
    const pctUsed = budget > 0 ? Math.round((spent / budget) * 1000) / 10 : 0;
    const status: ExpenseBudgetStatus['status'] =
      budget <= 0 ? 'unbudgeted' : pctUsed >= 100 ? 'exceeded' : pctUsed >= 80 ? 'warning' : 'ok';
    return {
      category,
      monthKey: mKey,
      budget,
      spent: Math.round(spent * 100) / 100,
      remaining,
      pctUsed,
      status,
    };
  });
}

export function checkExpenseBudgetImpact(params: {
  category: ExpenseCategory;
  newAmount: number;
  expenseDate: string;
  expenses: Pick<Expense, 'category' | 'amount' | 'expenseDate' | 'status'>[];
  budgets: ExpenseBudgetMap;
}): { level: 'none' | 'warning' | 'exceeded'; projectedSpent: number; budget: number; pct: number } {
  const { category, newAmount, expenseDate, expenses, budgets } = params;
  const budget = Math.max(0, Number(budgets[category]) || 0);
  if (budget <= 0) return { level: 'none', projectedSpent: 0, budget: 0, pct: 0 };
  const [st] = computeExpenseBudgetStatuses([category], expenses, budgets, (expenseDate || '').slice(0, 7));
  const projectedSpent = Math.round(((st?.spent || 0) + Math.max(0, Number(newAmount) || 0)) * 100) / 100;
  const pct = Math.round((projectedSpent / budget) * 1000) / 10;
  const level = pct >= 100 ? 'exceeded' : pct >= 80 ? 'warning' : 'none';
  return { level, projectedSpent, budget, pct };
}

// ---------------------------------------------------------------------------
// #12 Purchase Bill vs Received (Short-Supply / Excess)
// ---------------------------------------------------------------------------
export function computePoReceiveVariance(lines: PoReceiveLineInput[]): PoReceiveVarianceSummary {
  let totalShortQty = 0;
  let totalExtraBonusQty = 0;
  let totalShortValue = 0;
  let hasAnyMismatch = false;

  const computed = lines.map((ln) => {
    const billed = Math.max(0, Number(ln.billedQty) || 0);
    const recv = Math.max(0, Number(ln.receivedQty) || 0);
    const shortQty = Math.max(0, Number(ln.shortQty) || Math.max(0, billed - recv));
    const extraBonusQty = Math.max(0, Number(ln.extraBonusQty) || 0);
    const varianceQty = recv - billed;
    const varianceValue = Math.round(shortQty * Math.max(0, Number(ln.unitCost) || 0) * 100) / 100;
    const hasMismatch = shortQty > 0 || varianceQty !== 0 || extraBonusQty > 0;
    totalShortQty += shortQty;
    totalExtraBonusQty += extraBonusQty;
    totalShortValue += varianceValue;
    if (hasMismatch) hasAnyMismatch = true;
    return {
      ...ln,
      shortQty,
      extraBonusQty,
      varianceQty,
      varianceValue,
      hasMismatch,
    };
  });

  return {
    lines: computed,
    totalShortQty,
    totalExtraBonusQty,
    totalShortValue: Math.round(totalShortValue * 100) / 100,
    hasAnyMismatch,
  };
}

export function buildShortSupplyClaimText(params: {
  companyName: string;
  vendorName: string;
  poNumber: string;
  companyInvoiceNo?: string;
  variance: PoReceiveVarianceSummary;
  currency?: string;
}): string {
  const { companyName, vendorName, poNumber, companyInvoiceNo, variance, currency = 'PKR' } = params;
  const mismatchLines = variance.lines.filter((l) => l.hasMismatch);
  const header = [
    `*Short-Supply / GRN Variance Claim — ${companyName}*`,
    `Supplier: ${vendorName}`,
    `GRN/PO#: ${poNumber}${companyInvoiceNo ? ` · Bill#: ${companyInvoiceNo}` : ''}`,
    ``,
  ];
  const body = mismatchLines.map(
    (l, idx) =>
      `${idx + 1}. ${l.productName}: Billed ${l.billedQty}, Received ${l.receivedQty}` +
      (l.shortQty > 0 ? `, Short ${l.shortQty} (${currency} ${Math.round(l.varianceValue).toLocaleString('en-PK')})` : '') +
      (l.extraBonusQty > 0 ? `, Extra Bonus +${l.extraBonusQty}` : '')
  );
  const footer = [
    ``,
    `Total Short Qty: ${variance.totalShortQty} · Claim Value: ${currency} ${Math.round(variance.totalShortValue).toLocaleString('en-PK')}`,
    variance.totalExtraBonusQty > 0 ? `Total Extra Bonus: +${variance.totalExtraBonusQty}` : '',
    `Please issue Debit/Credit Note or send replacement stock.`,
  ].filter(Boolean);

  return [...header, ...body, ...footer].join('\n');
}

// ---------------------------------------------------------------------------
// Invoice Discount % & Value helpers
// ---------------------------------------------------------------------------
export function calcDiscountPct(discountAmount: number, grossAmount: number): number {
  const gross = Number(grossAmount) || 0;
  const disc = Number(discountAmount) || 0;
  if (gross <= 0 || disc <= 0) return 0;
  return Math.round((disc / gross) * 10000) / 100;
}

export function calcDiscountAmountFromPct(discountPct: number, grossAmount: number): number {
  const gross = Number(grossAmount) || 0;
  const pct = Math.max(0, Math.min(100, Number(discountPct) || 0));
  if (gross <= 0 || pct <= 0) return 0;
  return Math.round(((gross * pct) / 100) * 100) / 100;
}

export function formatDiscountPctAndValue(
  discountAmount: number,
  grossAmount: number
): { pct: number; pctLabel: string; valueLabel: string; combined: string } {
  const disc = Math.max(0, Number(discountAmount) || 0);
  const pct = calcDiscountPct(disc, grossAmount);
  const pctLabel = pct > 0 ? `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%` : '0%';
  const valueLabel = disc.toFixed(2);
  return {
    pct,
    pctLabel,
    valueLabel,
    combined: disc > 0 ? `${pctLabel} / ${valueLabel}` : '',
  };
}

export interface DualDiscountResult {
  grossAmount: number;
  normalDiscountPct: number;
  normalDiscountAmount: number;
  /** Positive magnitude when normalDiscountPct is negative (e.g. -5% -> +50 added to profit pool) */
  negativeNormalPoolAmount: number;
  specialDiscountPct: number;
  specialDiscountAmount: number;
  /** Sum of all positive discounts (normal if > 0 + special), deducted from profit */
  positiveDiscountAmount: number;
  /** Net impact on profit (+ adds to profit, - less from profit) */
  profitDiscountEffect: number;
  totalDiscountPct: number;
  totalDiscountAmount: number;
  /** True when negative normal discount was clamped so total discount never drops below 0% */
  wasClampedToZero: boolean;
}

/**
 * Computes Normal Discount + Special Discount independently on line gross, then combines
 * them into one printed discount % and value (e.g. -5% Normal + 20% Special = 15% total).
 * Combined discount NEVER drops below 0%: negative Normal % is capped at -specialDiscountPct
 * (so if Special is 0%, Normal cannot go negative at all).
 */
export function calcDualLineDiscount(params: {
  grossAmount: number;
  normalDiscountPct?: number;
  specialDiscountPct?: number;
  allowNegativeNormal?: boolean;
}): DualDiscountResult {
  const gross = Math.max(0, Number(params.grossAmount) || 0);
  const allowNegative = params.allowNegativeNormal !== false;
  const specialDiscountPct = Math.max(0, Math.min(100, Number(params.specialDiscountPct) || 0));
  const requestedNorm = Math.max(-100, Math.min(100, Number(params.normalDiscountPct) || 0));
  const minAllowedNorm = allowNegative ? (specialDiscountPct > 0 ? -specialDiscountPct : 0) : 0;
  const rawClampedNorm = Math.max(minAllowedNorm, requestedNorm);
  const normalDiscountPct = rawClampedNorm === 0 ? 0 : rawClampedNorm;
  const wasClampedToZero = requestedNorm < minAllowedNorm;

  const rawNorm = Math.round(((gross * normalDiscountPct) / 100) * 100) / 100 || 0;
  const rawSpec = Math.round(((gross * specialDiscountPct) / 100) * 100) / 100 || 0;

  // Keep signed normal discount exact; cap positive special discount so total never exceeds gross
  const normalDiscountAmount = (normalDiscountPct >= 0 ? Math.min(gross, rawNorm) : rawNorm) || 0;
  const maxAllowedSpec = Math.max(0, Math.round((gross - Math.max(0, normalDiscountAmount)) * 100) / 100);
  const specialDiscountAmount = Math.min(maxAllowedSpec, rawSpec);

  const negativeNormalPoolAmount =
    normalDiscountAmount < 0 ? Math.round(Math.abs(normalDiscountAmount) * 100) / 100 : 0;
  const positiveDiscountAmount =
    Math.round(((normalDiscountAmount > 0 ? normalDiscountAmount : 0) + specialDiscountAmount) * 100) / 100;
  const profitDiscountEffect = Math.round((negativeNormalPoolAmount - positiveDiscountAmount) * 100) / 100;

  // Printed / Firestore discountAmount is non-negative net discount (e.g. -50 + 200 = 150 -> 15%)
  const signedCombined = Math.round((normalDiscountAmount + specialDiscountAmount) * 100) / 100;
  const totalDiscountAmount = Math.max(0, Math.min(gross, signedCombined));
  const totalDiscountPct = calcDiscountPct(totalDiscountAmount, gross);

  return {
    grossAmount: gross,
    normalDiscountPct,
    normalDiscountAmount,
    negativeNormalPoolAmount,
    specialDiscountPct,
    specialDiscountAmount,
    positiveDiscountAmount,
    profitDiscountEffect,
    totalDiscountPct,
    totalDiscountAmount,
    wasClampedToZero,
  };
}


