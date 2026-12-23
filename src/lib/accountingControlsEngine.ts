import type {
  CashBookEntry,
  Customer,
  DistributionSale,
  Expense,
  Invoice,
  Product,
  RecoveryVoucher,
} from '../types/erp';

export const PKR_DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1] as const;

export type DenominationCounts = Partial<Record<(typeof PKR_DENOMINATIONS)[number], number>>;

export interface DailyCashSummary {
  date: string;
  openingCash: number;
  cashIn: number;
  cashOut: number;
  expectedClosingCash: number;
  bankIn: number;
  bankOut: number;
  entryCount: number;
}

export interface CashVarianceResult {
  countedCash: number;
  expectedClosingCash: number;
  variance: number;
  status: 'balanced' | 'short' | 'excess';
}

export interface PeriodLockCheckResult {
  allowed: boolean;
  reason?: string;
}

export interface LastSaleRateHit {
  source: 'party' | 'general';
  date: string;
  invoiceNo: string;
  partyName: string;
  rate: number;
  bonus: number;
  discount: number;
  qty: number;
  batch?: string;
}

export interface OverdueBillLine {
  invoiceNumber: string;
  issueDate: string;
  dueAmount: number;
  daysOverdue: number;
}

export interface DailyExecutiveSummary {
  date: string;
  invoiceCount: number;
  totalSales: number;
  cashSales: number;
  creditSales: number;
  recoveryTotal: number;
  expensesTotal: number;
  cashIn: number;
  cashOut: number;
  netCashInHand: number;
  returnsTotal: number;
  lowStockCount: number;
}

function normStr(v?: string | null): string {
  return (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeIsoDate(raw?: string | null): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return '';
}

export function isValidIsoDate(raw?: string | null): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test((raw || '').trim());
}

/**
 * Computes physical cash total from PKR note/coin counts.
 */
export function computeDenominationTotal(counts: DenominationCounts): number {
  let total = 0;
  for (const denom of PKR_DENOMINATIONS) {
    const qty = Math.max(0, Math.floor(Number(counts[denom]) || 0));
    total += denom * qty;
  }
  return total;
}

export function parseDenominationJson(raw?: string | null): DenominationCounts {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: DenominationCounts = {};
    for (const denom of PKR_DENOMINATIONS) {
      const val = Number(parsed[String(denom)]);
      if (Number.isFinite(val) && val > 0) {
        out[denom] = Math.floor(val);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeDenominationCounts(counts: DenominationCounts): string {
  const clean: Record<string, number> = {};
  for (const denom of PKR_DENOMINATIONS) {
    const qty = Math.max(0, Math.floor(Number(counts[denom]) || 0));
    if (qty > 0) clean[String(denom)] = qty;
  }
  return JSON.stringify(clean).slice(0, 300);
}

/**
 * Computes cash drawer totals for targetDate (YYYY-MM-DD).
 * Bank-method entries are tracked separately and excluded from physical drawer balance.
 */
export function computeDailyCashSummary(
  entries: Pick<CashBookEntry, 'entryDate' | 'type' | 'amount' | 'paymentMethod'>[],
  targetDate: string
): DailyCashSummary {
  const date = normalizeIsoDate(targetDate);
  let openingCash = 0;
  let cashIn = 0;
  let cashOut = 0;
  let bankIn = 0;
  let bankOut = 0;
  let entryCount = 0;

  for (const e of entries) {
    const d = normalizeIsoDate(e.entryDate);
    if (!d) continue;
    const amt = Math.max(0, Number(e.amount) || 0);
    const isBank = e.paymentMethod === 'bank';
    const isIn = e.type === 'in';

    if (date && d < date) {
      if (!isBank) {
        openingCash += isIn ? amt : -amt;
      }
    } else if (!date || d === date) {
      entryCount += 1;
      if (isBank) {
        if (isIn) bankIn += amt;
        else bankOut += amt;
      } else {
        if (isIn) cashIn += amt;
        else cashOut += amt;
      }
    }
  }

  return {
    date,
    openingCash: Math.round(openingCash * 100) / 100,
    cashIn: Math.round(cashIn * 100) / 100,
    cashOut: Math.round(cashOut * 100) / 100,
    expectedClosingCash: Math.round((openingCash + cashIn - cashOut) * 100) / 100,
    bankIn: Math.round(bankIn * 100) / 100,
    bankOut: Math.round(bankOut * 100) / 100,
    entryCount,
  };
}

export function computeCashVariance(countedCash: number, expectedClosingCash: number): CashVarianceResult {
  const counted = Math.round((Number(countedCash) || 0) * 100) / 100;
  const expected = Math.round((Number(expectedClosingCash) || 0) * 100) / 100;
  const variance = Math.round((counted - expected) * 100) / 100;
  const status: CashVarianceResult['status'] =
    Math.abs(variance) < 0.5 ? 'balanced' : variance < 0 ? 'short' : 'excess';
  return { countedCash: counted, expectedClosingCash: expected, variance, status };
}

export function makeDailyClosingDocId(dateStr: string): string {
  const iso = normalizeIsoDate(dateStr);
  return `close_${iso.replace(/[^0-9]/g, '_')}`;
}

export function isDateClosedByDailyClosing(dateStr: string, closedDates: Iterable<string>): boolean {
  const target = normalizeIsoDate(dateStr);
  if (!target) return false;
  for (const d of closedDates) {
    if (normalizeIsoDate(d) === target) return true;
  }
  return false;
}

/**
 * Deterministic ID for Cash Book reversal entry when a paid/cash invoice is voided or deleted.
 */
export function makeCashReversalDocId(invoiceId: string): string {
  return `cb_rev_${invoiceId}`;
}

export function shouldReverseCashBookOnInvoiceAction(params: {
  action: 'void' | 'delete' | 'status_change';
  prevStatus: Invoice['status'];
  nextStatus?: Invoice['status'];
  amount: number;
  hasLinkedReceipt: boolean;
  alreadyReversed: boolean;
}): { shouldReverse: boolean; reason: string } {
  const { action, prevStatus, nextStatus, amount, hasLinkedReceipt, alreadyReversed } = params;
  if (alreadyReversed) {
    return { shouldReverse: false, reason: 'Cash Book reversal already exists for this invoice.' };
  }
  if ((Number(amount) || 0) <= 0) {
    return { shouldReverse: false, reason: 'Invoice amount is zero.' };
  }
  const leavesPaid =
    action === 'delete'
      ? prevStatus === 'paid'
      : action === 'void'
        ? prevStatus === 'paid'
        : prevStatus === 'paid' && Boolean(nextStatus && nextStatus !== 'paid');
  if (!leavesPaid) {
    return { shouldReverse: false, reason: 'Invoice was not in Paid status.' };
  }
  if (!hasLinkedReceipt) {
    return { shouldReverse: false, reason: 'No linked Cash Book receipt found for this invoice.' };
  }
  return { shouldReverse: true, reason: 'Reverses linked Cash Book receipt.' };
}

/**
 * Month-End / Period Accounting Lock:
 * Blocks creating, modifying, voiding, or deleting transactions dated on or before periodLockDate.
 */
export function checkPeriodLock(dateStr?: string | null, periodLockDate?: string | null): PeriodLockCheckResult {
  const lockDate = normalizeIsoDate(periodLockDate);
  if (!lockDate) return { allowed: true };
  const target = normalizeIsoDate(dateStr);
  if (!target) return { allowed: true };
  if (target <= lockDate) {
    return {
      allowed: false,
      reason: `Period locked through ${lockDate}. Entries on or before ${lockDate} cannot be added, edited, voided, or deleted.`,
    };
  }
  return { allowed: true };
}

/**
 * Finds the most recent rate, discount, and bonus given to a party for a product.
 * Falls back to the latest general sale of that product across all parties if never billed to this party.
 */
export function findLastSaleRateForPartyAndProduct(params: {
  customer?: Pick<Customer, 'custCode' | 'company' | 'name'> | null;
  product?: Pick<Product, 'sku' | 'name'> | null;
  distributionSales: Pick<
    DistributionSale,
    'custCode' | 'custName' | 'prodCode' | 'prodName' | 'isoDate' | 'date' | 'invoiceNo' | 'tradePrice' | 'price' | 'bonus' | 'discount' | 'unit' | 'batch'
  >[];
}): LastSaleRateHit | null {
  const { customer, product, distributionSales } = params;
  if (!product) return null;

  const prodCodeNorm = normStr(product.sku);
  const prodNameNorm = normStr(product.name);
  const custCodeNorm = normStr(customer?.custCode);
  const custCompNorm = normStr(customer?.company);
  const custNameNorm = normStr(customer?.name);

  let bestParty: LastSaleRateHit | null = null;
  let bestGeneral: LastSaleRateHit | null = null;

  for (const s of distributionSales) {
    const sProdCode = normStr(s.prodCode);
    const sProdName = normStr(s.prodName);
    const matchesProduct =
      (prodCodeNorm && sProdCode === prodCodeNorm) ||
      (prodNameNorm && sProdName === prodNameNorm);
    if (!matchesProduct) continue;

    const unit = Number(s.unit) || 0;
    const rate = Number(s.tradePrice) || Number(s.price) || 0;
    if (rate <= 0 && unit <= 0) continue;

    const d = normalizeIsoDate(s.isoDate || s.date);
    const hit: LastSaleRateHit = {
      source: 'general',
      date: d || s.date || '',
      invoiceNo: s.invoiceNo || '',
      partyName: s.custName || s.custCode || '',
      rate,
      bonus: Number(s.bonus) || 0,
      discount: Number(s.discount) || 0,
      qty: unit,
      batch: s.batch || undefined,
    };

    if (!bestGeneral || hit.date.localeCompare(bestGeneral.date) > 0) {
      bestGeneral = hit;
    }

    if (customer) {
      const sCustCode = normStr(s.custCode);
      const sCustName = normStr(s.custName);
      const matchesParty =
        (custCodeNorm && sCustCode === custCodeNorm) ||
        (custCompNorm && sCustName === custCompNorm) ||
        (custNameNorm && sCustName === custNameNorm);
      if (matchesParty) {
        const partyHit: LastSaleRateHit = { ...hit, source: 'party' };
        if (!bestParty || partyHit.date.localeCompare(bestParty.date) > 0) {
          bestParty = partyHit;
        }
      }
    }
  }

  return bestParty || bestGeneral;
}

/**
 * Returns recent sales history rows for a product (most recent first),
 * split into party-specific history and all-parties general history.
 */
export function findSaleHistoryForProduct(params: {
  customer?: Pick<Customer, 'custCode' | 'company' | 'name'> | null;
  product?: Pick<Product, 'sku' | 'name'> | null;
  distributionSales: Pick<
    DistributionSale,
    'custCode' | 'custName' | 'prodCode' | 'prodName' | 'isoDate' | 'date' | 'invoiceNo' | 'tradePrice' | 'price' | 'bonus' | 'discount' | 'unit' | 'batch'
  >[];
  limit?: number;
}): { partyHistory: LastSaleRateHit[]; allHistory: LastSaleRateHit[] } {
  const { customer, product, distributionSales, limit = 12 } = params;
  if (!product) return { partyHistory: [], allHistory: [] };

  const prodCodeNorm = normStr(product.sku);
  const prodNameNorm = normStr(product.name);
  const custCodeNorm = normStr(customer?.custCode);
  const custCompNorm = normStr(customer?.company);
  const custNameNorm = normStr(customer?.name);

  const partyHistory: LastSaleRateHit[] = [];
  const allHistory: LastSaleRateHit[] = [];

  for (const s of distributionSales) {
    const sProdCode = normStr(s.prodCode);
    const sProdName = normStr(s.prodName);
    const matchesProduct =
      (prodCodeNorm && sProdCode === prodCodeNorm) ||
      (prodNameNorm && sProdName === prodNameNorm);
    if (!matchesProduct) continue;

    const unit = Number(s.unit) || 0;
    const rate = Number(s.tradePrice) || Number(s.price) || 0;
    if (rate <= 0 && unit <= 0) continue;

    const d = normalizeIsoDate(s.isoDate || s.date);
    const sCustCode = normStr(s.custCode);
    const sCustName = normStr(s.custName);
    const matchesParty = Boolean(
      customer &&
        ((custCodeNorm && sCustCode === custCodeNorm) ||
          (custCompNorm && sCustName === custCompNorm) ||
          (custNameNorm && sCustName === custNameNorm))
    );

    const hit: LastSaleRateHit = {
      source: matchesParty ? 'party' : 'general',
      date: d || s.date || '',
      invoiceNo: s.invoiceNo || '',
      partyName: s.custName || s.custCode || '',
      rate,
      bonus: Number(s.bonus) || 0,
      discount: Number(s.discount) || 0,
      qty: unit,
      batch: s.batch || undefined,
    };

    allHistory.push(hit);
    if (matchesParty) partyHistory.push(hit);
  }

  const byNewest = (a: LastSaleRateHit, b: LastSaleRateHit) =>
    b.date.localeCompare(a.date) || b.invoiceNo.localeCompare(a.invoiceNo);

  partyHistory.sort(byNewest);
  allHistory.sort(byNewest);

  return {
    partyHistory: partyHistory.slice(0, limit),
    allHistory: allHistory.slice(0, limit),
  };
}

export function buildPaymentReminderMessage(params: {
  companyName: string;
  partyName: string;
  partyCode?: string;
  totalBalance: number;
  overdueBills: OverdueBillLine[];
  asOfDate: string;
  currency?: string;
}): string {
  const {
    companyName,
    partyName,
    partyCode,
    totalBalance,
    overdueBills,
    asOfDate,
    currency = 'PKR',
  } = params;
  const fmt = (n: number) => Math.round(Number(n) || 0).toLocaleString('en-PK');
  const headerParty = partyCode ? `${partyCode} - ${partyName}` : partyName;

  const lines: string[] = [
    `*Payment Reminder — ${companyName}*`,
    `Date: ${asOfDate}`,
    ``,
    `Assalam-o-Alaikum, *${headerParty}*`,
    `Aap ke account mein kul wajib-ul-ada raqam (Total Balance): *${currency} ${fmt(totalBalance)}*`,
  ];

  const sortedBills = [...overdueBills]
    .filter((b) => b.dueAmount > 0.01)
    .sort((a, b) => b.daysOverdue - a.daysOverdue || a.issueDate.localeCompare(b.issueDate))
    .slice(0, 10);

  if (sortedBills.length > 0) {
    lines.push(``);
    lines.push(`*Pending / Overdue Bills:*`);
    sortedBills.forEach((b, idx) => {
      const overdueTag = b.daysOverdue > 0 ? ` (${b.daysOverdue}d overdue)` : '';
      lines.push(
        `${idx + 1}. INV #${b.invoiceNumber} · ${b.issueDate} — ${currency} ${fmt(b.dueAmount)}${overdueTag}`
      );
    });
    if (overdueBills.length > sortedBills.length) {
      lines.push(`...aur ${overdueBills.length - sortedBills.length} mazeed bill(s).`);
    }
  }

  lines.push(``);
  lines.push(`Barae meharbani jaldi payment clear kar dein. Shukriya!`);
  return lines.join('\n');
}

export function buildDailyExecutiveSummary(params: {
  dateStr: string;
  invoices: Pick<Invoice, 'issueDate' | 'status' | 'totalAmount'>[];
  distributionSales: Pick<DistributionSale, 'isoDate' | 'date' | 'netValue' | 'invoiceNo'>[];
  cashBookEntries: Pick<CashBookEntry, 'entryDate' | 'type' | 'amount' | 'paymentMethod' | 'category'>[];
  recoveryVouchers?: Pick<RecoveryVoucher, 'voucherDate' | 'totalAmount' | 'status'>[];
  expenses?: Pick<Expense, 'expenseDate' | 'amount' | 'status'>[];
  products: Pick<Product, 'status' | 'stockQty' | 'reorderLevel'>[];
}): DailyExecutiveSummary {
  const target = normalizeIsoDate(params.dateStr);
  let invoiceCount = 0;
  let cashSales = 0;
  let creditSales = 0;
  let returnsTotal = 0;

  const manualInvoiceNos = new Set<string>();
  for (const inv of params.invoices) {
    if (normalizeIsoDate(inv.issueDate) !== target) continue;
    if (inv.status === 'void' || inv.status === 'draft') continue;
    const amt = Number(inv.totalAmount) || 0;
    invoiceCount += 1;
    if (inv.status === 'paid') cashSales += amt;
    else creditSales += amt;
  }

  let distSales = 0;
  const distInvSet = new Set<string>();
  for (const s of params.distributionSales) {
    if (normalizeIsoDate(s.isoDate || s.date) !== target) continue;
    const val = Number(s.netValue) || 0;
    if (val < 0) {
      returnsTotal += Math.abs(val);
    } else {
      distSales += val;
      if (s.invoiceNo && !manualInvoiceNos.has(s.invoiceNo)) distInvSet.add(s.invoiceNo);
    }
  }
  const totalSales = Math.round((cashSales + creditSales + distSales) * 100) / 100;
  invoiceCount += distInvSet.size;

  const cbSummary = computeDailyCashSummary(params.cashBookEntries, target);
  let expensesTotal = 0;
  for (const ex of params.expenses || []) {
    if (normalizeIsoDate(ex.expenseDate) !== target) continue;
    if (ex.status === 'rejected') continue;
    expensesTotal += Math.max(0, Number(ex.amount) || 0);
  }
  // Include cash-book Operating Expense entries if no standalone expense records duplicate them
  const cbExpenses = params.cashBookEntries
    .filter((e) => normalizeIsoDate(e.entryDate) === target && e.type === 'out' && e.category === 'Operating Expense')
    .reduce((sum, e) => sum + Math.max(0, Number(e.amount) || 0), 0);
  if (expensesTotal === 0 && cbExpenses > 0) expensesTotal = cbExpenses;

  let recoveryTotal = 0;
  for (const rv of params.recoveryVouchers || []) {
    if (normalizeIsoDate(rv.voucherDate) !== target) continue;
    if (rv.status === 'cancelled') continue;
    recoveryTotal += Math.max(0, Number(rv.totalAmount) || 0);
  }
  if (recoveryTotal === 0) {
    recoveryTotal = params.cashBookEntries
      .filter((e) => normalizeIsoDate(e.entryDate) === target && e.type === 'in' && e.category === 'Customer Receipt')
      .reduce((sum, e) => sum + Math.max(0, Number(e.amount) || 0), 0);
  }

  const lowStockCount = params.products.filter(
    (p) => p.status === 'active' && (Number(p.stockQty) || 0) <= (Number(p.reorderLevel) || 0)
  ).length;

  return {
    date: target,
    invoiceCount,
    totalSales,
    cashSales: Math.round(cashSales * 100) / 100,
    creditSales: Math.round(creditSales * 100) / 100,
    recoveryTotal: Math.round(recoveryTotal * 100) / 100,
    expensesTotal: Math.round(expensesTotal * 100) / 100,
    cashIn: cbSummary.cashIn,
    cashOut: cbSummary.cashOut,
    netCashInHand: cbSummary.expectedClosingCash,
    returnsTotal: Math.round(returnsTotal * 100) / 100,
    lowStockCount,
  };
}

export function buildOwnerSummaryWhatsAppMessage(params: {
  companyName: string;
  currency?: string;
  summary: DailyExecutiveSummary;
}): string {
  const { companyName, currency = 'PKR', summary } = params;
  const fmt = (n: number) => Math.round(Number(n) || 0).toLocaleString('en-PK');
  return [
    `*Daily Executive Summary — ${companyName}*`,
    `Date: ${summary.date}`,
    ``,
    `Total Sale: *${currency} ${fmt(summary.totalSales)}* (${summary.invoiceCount} bills)`,
    `  • Cash Sale: ${currency} ${fmt(summary.cashSales)}`,
    `  • Credit Sale: ${currency} ${fmt(summary.creditSales)}`,
    `Recovery Received: ${currency} ${fmt(summary.recoveryTotal)}`,
    `Expenses: ${currency} ${fmt(summary.expensesTotal)}`,
    `Returns: ${currency} ${fmt(summary.returnsTotal)}`,
    ``,
    `Cash In (Today): ${currency} ${fmt(summary.cashIn)}`,
    `Cash Out (Today): ${currency} ${fmt(summary.cashOut)}`,
    `*Net Cash in Hand: ${currency} ${fmt(summary.netCashInHand)}*`,
    `Low Stock Items: ${summary.lowStockCount}`,
  ].join('\n');
}
