export type DiscountClaimViewMode = 'normal' | 'special' | 'both' | 'combined';

export interface InvoiceDiscountLineEntry {
  productId: string;
  sku?: string;
  productName: string;
  company?: string;
  qty: number;
  bonus: number;
  tp: number;
  grossAmount: number;
  normalDiscountPct: number;
  normalDiscountAmount: number;
  specialDiscountPct: number;
  specialDiscountAmount: number;
  totalDiscountPct: number;
  totalDiscountAmount: number;
}

export interface InvoiceDiscountPoolEntry {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  issueDate: string;
  customerId?: string;
  customerCode?: string;
  customerName: string;
  salesmanName?: string;
  totalGross: number;
  totalNormalDiscountAmount: number;
  /** Positive sum of all negative normal discount entries (e.g. -5% = +50 pooled here and added to profit) */
  totalNegativeNormalPoolAmount: number;
  /** Positive sum of all positive normal + special discounts (deducted from profit) */
  totalPositiveDiscountAmount: number;
  totalPositiveNormalDiscountAmount: number;
  totalSpecialDiscountAmount: number;
  totalCombinedDiscountAmount: number;
  totalBonusQty: number;
  status?: 'active' | 'void';
  lines: InvoiceDiscountLineEntry[];
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DiscountClaimSummary {
  invoiceCount: number;
  lineCount: number;
  totalGross: number;
  totalNormalSigned: number;
  totalNegativeNormalPool: number;
  totalPositiveNormal: number;
  totalSpecial: number;
  totalPositiveAll: number;
  totalCombinedPrinted: number;
  /** Net effect on profit: + adds to profit, - reduces profit */
  netProfitDiscountEffect: number;
  totalBonusQty: number;
}

export interface DiscountPoolFilterOptions {
  fromDate?: string;
  toDate?: string;
  monthKey?: string;
  company?: string;
  search?: string;
  includeVoid?: boolean;
}

export interface DiscountReportRow {
  entryId: string;
  invoiceId: string;
  invoiceNumber: string;
  issueDate: string;
  customerName: string;
  customerCode?: string;
  salesmanName?: string;
  productName: string;
  company: string;
  qty: number;
  bonus: number;
  grossAmount: number;
  normalDiscountPct: number;
  normalDiscountAmount: number;
  negativeNormalPoolAmount: number;
  specialDiscountPct: number;
  specialDiscountAmount: number;
  totalDiscountPct: number;
  totalDiscountAmount: number;
  profitEffect: number;
}

function roundMoney(n: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function buildDiscountPoolEntry(input: {
  invoiceId: string;
  invoiceNumber: string;
  issueDate: string;
  customerId?: string;
  customerCode?: string;
  customerName: string;
  salesmanName?: string;
  createdBy?: string;
  lines: InvoiceDiscountLineEntry[];
}): InvoiceDiscountPoolEntry {
  let totalGross = 0;
  let totalNormalDiscountAmount = 0;
  let totalNegativeNormalPoolAmount = 0;
  let totalPositiveNormalDiscountAmount = 0;
  let totalSpecialDiscountAmount = 0;
  let totalCombinedDiscountAmount = 0;
  let totalBonusQty = 0;

  for (const ln of input.lines) {
    totalGross += Number(ln.grossAmount) || 0;
    const normAmt = Number(ln.normalDiscountAmount) || 0;
    const specAmt = Number(ln.specialDiscountAmount) || 0;
    totalNormalDiscountAmount += normAmt;
    if (normAmt < 0) {
      totalNegativeNormalPoolAmount += Math.abs(normAmt);
    } else {
      totalPositiveNormalDiscountAmount += normAmt;
    }
    totalSpecialDiscountAmount += specAmt;
    totalCombinedDiscountAmount += Number(ln.totalDiscountAmount) || 0;
    totalBonusQty += Math.max(0, Number(ln.bonus) || 0);
  }

  const totalPositiveDiscountAmount = totalPositiveNormalDiscountAmount + totalSpecialDiscountAmount;
  const nowIso = new Date().toISOString();

  return {
    id: input.invoiceId,
    invoiceId: input.invoiceId,
    invoiceNumber: input.invoiceNumber,
    issueDate: (input.issueDate || nowIso.slice(0, 10)).slice(0, 10),
    customerId: input.customerId,
    customerCode: input.customerCode,
    customerName: input.customerName,
    salesmanName: input.salesmanName,
    totalGross: roundMoney(totalGross),
    totalNormalDiscountAmount: roundMoney(totalNormalDiscountAmount),
    totalNegativeNormalPoolAmount: roundMoney(totalNegativeNormalPoolAmount),
    totalPositiveDiscountAmount: roundMoney(totalPositiveDiscountAmount),
    totalPositiveNormalDiscountAmount: roundMoney(totalPositiveNormalDiscountAmount),
    totalSpecialDiscountAmount: roundMoney(totalSpecialDiscountAmount),
    totalCombinedDiscountAmount: roundMoney(totalCombinedDiscountAmount),
    totalBonusQty,
    status: 'active',
    lines: input.lines,
    createdBy: input.createdBy,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function flattenDiscountReportRows(
  entries: InvoiceDiscountPoolEntry[],
  filters: DiscountPoolFilterOptions = {}
): DiscountReportRow[] {
  const fromDate = (filters.fromDate || '').trim();
  const toDate = (filters.toDate || '').trim();
  const monthKey = (filters.monthKey || '').trim().toUpperCase();
  const compFilter = (filters.company || '').trim().toUpperCase();
  const q = (filters.search || '').trim().toLowerCase();

  const rows: DiscountReportRow[] = [];

  for (const entry of entries) {
    if (!filters.includeVoid && entry.status === 'void') continue;
    const dt = (entry.issueDate || '').slice(0, 10);
    if (fromDate && dt < fromDate) continue;
    if (toDate && dt > toDate) continue;
    if (monthKey && monthKey !== 'ALL' && !dt.startsWith(monthKey)) continue;

    for (const ln of entry.lines || []) {
      const comp = (ln.company || 'GENERAL').trim().toUpperCase();
      if (compFilter && compFilter !== 'ALL' && comp !== compFilter) continue;

      if (q) {
        const hay = `${entry.invoiceNumber} ${entry.customerName} ${entry.customerCode || ''} ${entry.salesmanName || ''} ${ln.productName} ${ln.sku || ''} ${comp}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const normAmt = roundMoney(ln.normalDiscountAmount);
      const specAmt = roundMoney(ln.specialDiscountAmount);
      const negPool = normAmt < 0 ? roundMoney(Math.abs(normAmt)) : 0;
      const posLess = roundMoney((normAmt > 0 ? normAmt : 0) + Math.max(0, specAmt));

      rows.push({
        entryId: entry.id,
        invoiceId: entry.invoiceId,
        invoiceNumber: entry.invoiceNumber,
        issueDate: dt,
        customerName: entry.customerName,
        customerCode: entry.customerCode,
        salesmanName: entry.salesmanName,
        productName: ln.productName,
        company: comp,
        qty: Math.max(0, Number(ln.qty) || 0),
        bonus: Math.max(0, Number(ln.bonus) || 0),
        grossAmount: roundMoney(ln.grossAmount),
        normalDiscountPct: Number(ln.normalDiscountPct) || 0,
        normalDiscountAmount: normAmt,
        negativeNormalPoolAmount: negPool,
        specialDiscountPct: Number(ln.specialDiscountPct) || 0,
        specialDiscountAmount: specAmt,
        totalDiscountPct: Number(ln.totalDiscountPct) || 0,
        totalDiscountAmount: roundMoney(ln.totalDiscountAmount),
        profitEffect: roundMoney(negPool - posLess),
      });
    }
  }

  return rows.sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.invoiceNumber.localeCompare(a.invoiceNumber));
}

export function summarizeDiscountClaims(rows: DiscountReportRow[]): DiscountClaimSummary {
  const invSet = new Set<string>();
  let totalGross = 0;
  let totalNormalSigned = 0;
  let totalNegativeNormalPool = 0;
  let totalPositiveNormal = 0;
  let totalSpecial = 0;
  let totalCombinedPrinted = 0;
  let totalBonusQty = 0;

  for (const r of rows) {
    invSet.add(r.invoiceId || r.invoiceNumber);
    totalGross += r.grossAmount;
    totalNormalSigned += r.normalDiscountAmount;
    if (r.normalDiscountAmount < 0) {
      totalNegativeNormalPool += Math.abs(r.normalDiscountAmount);
    } else {
      totalPositiveNormal += r.normalDiscountAmount;
    }
    totalSpecial += r.specialDiscountAmount;
    totalCombinedPrinted += r.totalDiscountAmount;
    totalBonusQty += r.bonus;
  }

  const totalPositiveAll = roundMoney(totalPositiveNormal + totalSpecial);
  const poolRounded = roundMoney(totalNegativeNormalPool);

  return {
    invoiceCount: invSet.size,
    lineCount: rows.length,
    totalGross: roundMoney(totalGross),
    totalNormalSigned: roundMoney(totalNormalSigned),
    totalNegativeNormalPool: poolRounded,
    totalPositiveNormal: roundMoney(totalPositiveNormal),
    totalSpecial: roundMoney(totalSpecial),
    totalPositiveAll,
    totalCombinedPrinted: roundMoney(totalCombinedPrinted),
    netProfitDiscountEffect: roundMoney(poolRounded - totalPositiveAll),
    totalBonusQty,
  };
}

export function computeAdjustedProfitWithDiscounts(
  baseNetProfit: number,
  summary: Pick<DiscountClaimSummary, 'totalNegativeNormalPool' | 'totalPositiveAll'>
): {
  negativeNormalPoolAdd: number;
  positiveDiscountLess: number;
  netDiscountAdjustment: number;
  adjustedNetProfit: number;
} {
  const negativeNormalPoolAdd = roundMoney(Math.max(0, summary.totalNegativeNormalPool));
  const positiveDiscountLess = roundMoney(Math.max(0, summary.totalPositiveAll));
  const netDiscountAdjustment = roundMoney(negativeNormalPoolAdd - positiveDiscountLess);
  return {
    negativeNormalPoolAdd,
    positiveDiscountLess,
    netDiscountAdjustment,
    adjustedNetProfit: roundMoney((Number(baseNetProfit) || 0) + netDiscountAdjustment),
  };
}

const LOCAL_POOL_CACHE_KEY = 'alharram_invoice_discount_pool_v1';

export function loadLocalDiscountPoolCache(): InvoiceDiscountPoolEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_POOL_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as InvoiceDiscountPoolEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalDiscountPoolCache(entries: InvoiceDiscountPoolEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_POOL_CACHE_KEY, JSON.stringify(entries.slice(0, 1000)));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeDiscountPoolEntries(
  serverEntries: InvoiceDiscountPoolEntry[],
  localEntries: InvoiceDiscountPoolEntry[]
): InvoiceDiscountPoolEntry[] {
  const map = new Map<string, InvoiceDiscountPoolEntry>();
  for (const e of localEntries) {
    if (e && e.invoiceId) map.set(e.invoiceId, e);
  }
  for (const e of serverEntries) {
    if (e && e.invoiceId) map.set(e.invoiceId, e);
  }
  return Array.from(map.values()).sort(
    (a, b) => (b.issueDate || '').localeCompare(a.issueDate || '') || (b.invoiceNumber || '').localeCompare(a.invoiceNumber || '')
  );
}
