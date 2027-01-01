import {
  DistributionSale,
  Invoice,
  InvoiceItem,
  ItemNetRate,
  PharmaReturn,
  Product,
  SalesRep,
  StockBatch,
} from '../types/erp';
import {
  ItemGroupLookup,
  doesItemMatchRepScope,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from './itemGroups.ts';

export interface SsrColumnOptions {
  showTodaySales: boolean;
  showTodayReturn: boolean;
  showTotalReturn: boolean;
}

export interface SsrItemRow {
  prodCode: string;
  prodName: string;
  company: string;
  itemGroup: string;
  tpRate: number;
  // Net Sale (shown right after Item Name)
  netSaleQty: number;
  netSaleBonus: number;
  netSaleAmount: number;
  // Closing (shown right after Net Sale)
  closingQty: number;
  closingBonus: number;
  closingAmount: number;
  // Stock movement columns (shown after Closing)
  openQty: number;
  rcvdQty: number;
  totalQty: number;
  transferredQty: number;
  // Sale columns
  lastMonthQty: number;
  todaySaleQty: number;
  todaySaleBonus: number;
  saleQty: number;
  saleBonus: number;
  saleAmount: number;
  // Return columns
  todayReturnQty: number;
  todayReturnBonus: number;
  returnQty: number;
  returnBonus: number;
  returnAmount: number;
  // Reference only (never deducted from salesAmount/netSaleAmount)
  discountTotalExcluded: number;
}

export interface SsrTotals {
  netSaleQty: number;
  netSaleBonus: number;
  netSaleAmount: number;
  closingQty: number;
  closingBonus: number;
  closingAmount: number;
  openQty: number;
  openAmount: number;
  rcvdQty: number;
  rcvdAmount: number;
  totalQty: number;
  totalAmount: number;
  transferredQty: number;
  transferredAmount: number;
  lastMonthQty: number;
  lastMonthAmount: number;
  todaySaleQty: number;
  todaySaleBonus: number;
  todaySaleAmount: number;
  saleQty: number;
  saleBonus: number;
  saleAmount: number;
  todayReturnQty: number;
  todayReturnBonus: number;
  todayReturnAmount: number;
  returnQty: number;
  returnBonus: number;
  returnAmount: number;
}

export interface SsrGroupSection {
  groupKey: string;
  company: string;
  groupName: string;
  rows: SsrItemRow[];
  totals: SsrTotals;
}

export interface SsrCompanySection {
  company: string;
  groups: SsrGroupSection[];
  totals: SsrTotals;
}

export interface SsrReportResult {
  companies: SsrCompanySection[];
  flatRows: SsrItemRow[];
  grandTotals: SsrTotals;
  totalDiscountExcluded: number;
  effectiveTodayDate: string;
  previousMonthKey: string;
}

export interface BuildSsrReportParams {
  distributionSales: DistributionSale[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  pharmaReturns?: PharmaReturn[];
  products?: Product[];
  groupLookup: ItemGroupLookup;
  companyFilter: string;
  groupFilter: string;
  activeRepScope?: Pick<SalesRep, 'allItems' | 'assignedGroups' | 'companies' | 'selectedProdCodes'> | null;
  todayDate: string;
  monthScope: string;
  dateFrom: string;
  dateTo: string;
  search?: string;
  todayOnly?: boolean;
  /** Optional predicate for dual-account filtering of distribution sales */
  saleFilter?: (sale: DistributionSale) => boolean;
}

export function isDistributionReturnRow(sale: DistributionSale): boolean {
  const flag = (sale.flag || '').trim().toUpperCase();
  if (flag === 'R' || flag === 'RET' || flag === 'RETURN' || flag === 'SR' || flag === 'CR') {
    return true;
  }
  return Number(sale.unit || 0) < 0 || Number(sale.bonus || 0) < 0 || Number(sale.netValue || 0) < 0;
}

/**
 * Returns the Trade Price (TP) unit rate for a row.
 * Priority: saved itemRates.tpRate -> row.tradePrice -> row.price -> batch price.
 */
export function resolveRowTpRate(
  savedTpRate: number | undefined,
  sale: Pick<DistributionSale, 'tradePrice' | 'price' | 'unit' | 'netValue' | 'discount'>,
  fallbackBatchPrice = 0
): number {
  if (savedTpRate && savedTpRate > 0) return savedTpRate;
  if (sale.tradePrice && sale.tradePrice > 0) return sale.tradePrice;
  if (sale.price && sale.price > 0) return sale.price;
  if (fallbackBatchPrice > 0) return fallbackBatchPrice;
  const absUnits = Math.abs(Number(sale.unit || 0));
  if (absUnits > 0) {
    // Reconstruct gross TP before discount if only netValue + discount exist
    const grossVal = Math.abs(Number(sale.netValue || 0)) + Math.abs(Number(sale.discount || 0));
    if (grossVal > 0) return grossVal / absUnits;
  }
  return 0;
}

/**
 * Computes gross TP value for an ERP Invoice without subtracting transaction discounts.
 */
export function getInvoiceGrossTpAmount(invoice: Invoice, items?: InvoiceItem[]): number {
  if (items && items.length > 0) {
    return items.reduce((sum, item) => {
      const qty = Math.max(0, Number(item.quantity || 0));
      const tp = Math.max(0, Number(item.unitPrice || 0));
      if (tp > 0) return sum + qty * tp;
      const gross = Number(item.grossAmount || 0);
      if (gross > 0) return sum + gross;
      return sum + Number(item.lineTotal || 0) + Number(item.discountAmount || 0);
    }, 0);
  }
  // Fall back to subtotal (before discountTotal/tax) or totalAmount + discountTotal
  const subtotal = Number(invoice.subtotal || 0);
  if (subtotal > 0) return subtotal;
  return Number(invoice.totalAmount || 0) + Number(invoice.discountTotal || 0);
}

/**
 * Computes the previous YYYY-MM key relative to a YYYY-MM month key or YYYY-MM-DD date.
 */
export function getPreviousMonthKey(ref: string): string {
  const match = (ref || '').match(/^(\d{4})-(\d{2})/);
  if (!match) return '';
  let year = Number(match[1]);
  let month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return '';
  month -= 1;
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function formatDisplayDate(isoDate: string): string {
  const m = (isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function emptyTotals(): SsrTotals {
  return {
    netSaleQty: 0,
    netSaleBonus: 0,
    netSaleAmount: 0,
    closingQty: 0,
    closingBonus: 0,
    closingAmount: 0,
    openQty: 0,
    openAmount: 0,
    rcvdQty: 0,
    rcvdAmount: 0,
    totalQty: 0,
    totalAmount: 0,
    transferredQty: 0,
    transferredAmount: 0,
    lastMonthQty: 0,
    lastMonthAmount: 0,
    todaySaleQty: 0,
    todaySaleBonus: 0,
    todaySaleAmount: 0,
    saleQty: 0,
    saleBonus: 0,
    saleAmount: 0,
    todayReturnQty: 0,
    todayReturnBonus: 0,
    todayReturnAmount: 0,
    returnQty: 0,
    returnBonus: 0,
    returnAmount: 0,
  };
}

function accumulateTotals(totals: SsrTotals, row: SsrItemRow): void {
  const rate = row.tpRate || 0;
  totals.netSaleQty += row.netSaleQty;
  totals.netSaleBonus += row.netSaleBonus;
  totals.netSaleAmount += row.netSaleAmount;
  totals.closingQty += row.closingQty;
  totals.closingBonus += row.closingBonus;
  totals.closingAmount += row.closingAmount;
  totals.openQty += row.openQty;
  totals.openAmount += row.openQty * rate;
  totals.rcvdQty += row.rcvdQty;
  totals.rcvdAmount += row.rcvdQty * rate;
  totals.totalQty += row.totalQty;
  totals.totalAmount += row.totalQty * rate;
  totals.transferredQty += row.transferredQty;
  totals.transferredAmount += row.transferredQty * rate;
  totals.lastMonthQty += row.lastMonthQty;
  totals.lastMonthAmount += row.lastMonthQty * rate;
  totals.todaySaleQty += row.todaySaleQty;
  totals.todaySaleBonus += row.todaySaleBonus;
  totals.todaySaleAmount += row.todaySaleQty * rate;
  totals.saleQty += row.saleQty;
  totals.saleBonus += row.saleBonus;
  totals.saleAmount += row.saleAmount;
  totals.todayReturnQty += row.todayReturnQty;
  totals.todayReturnBonus += row.todayReturnBonus;
  totals.todayReturnAmount += row.todayReturnQty * rate;
  totals.returnQty += row.returnQty;
  totals.returnBonus += row.returnBonus;
  totals.returnAmount += row.returnAmount;
}

function normalizeIsoDate(d?: string): string {
  if (!d) return '';
  const trimmed = d.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return trimmed.slice(0, 10);
}

/**
 * Pure SSR calculation engine.
 * - Gross TP pricing ONLY: discounts on transactions/TP are NEVER deducted from sales amounts.
 * - Separates Sale, Return, Today Sales, Today Return, and Last Month Sales.
 * - Groups output by Company -> Item Group with TOTAL, COMPANY TOTAL, and GRAND TOTAL rows.
 */
export function buildSsrReport(params: BuildSsrReportParams): SsrReportResult {
  const {
    distributionSales,
    stockBatches,
    itemRates,
    pharmaReturns = [],
    groupLookup,
    companyFilter,
    groupFilter,
    activeRepScope,
    todayDate,
    monthScope,
    dateFrom,
    dateTo,
    search = '',
    todayOnly = false,
    saleFilter,
  } = params;

  const effectiveTodayDate = normalizeIsoDate(todayDate) || normalizeIsoDate(dateTo) || '';
  const referenceMonth =
    monthScope && monthScope !== 'ALL'
      ? monthScope
      : effectiveTodayDate.slice(0, 7) || dateFrom.slice(0, 7) || '';
  const previousMonthKey = getPreviousMonthKey(referenceMonth);

  const rateMap = new Map<string, ItemNetRate>();
  itemRates.forEach((r) => rateMap.set(r.prodCode, r));

  interface AccRow {
    prodCode: string;
    prodName: string;
    company: string;
    tpRate: number;
    batchPriceFallback: number;
    closingQty: number;
    closingBonus: number;
    closingBatchValue: number;
    rcvdQty: number;
    transferredQty: number;
    lastMonthQty: number;
    todaySaleQty: number;
    todaySaleBonus: number;
    saleQty: number;
    saleBonus: number;
    saleAmountRaw: number;
    todayReturnQty: number;
    todayReturnBonus: number;
    returnQty: number;
    returnBonus: number;
    returnAmountRaw: number;
    discountTotalExcluded: number;
  }

  const map = new Map<string, AccRow>();
  const ensureRow = (prodCode: string, prodName: string, company: string, tpHint = 0): AccRow => {
    const existing = map.get(prodCode);
    if (existing) {
      if (prodName && (existing.prodName.startsWith('Item ') || !existing.prodName)) {
        existing.prodName = prodName;
      }
      if (tpHint > 0 && existing.tpRate <= 0) existing.tpRate = tpHint;
      return existing;
    }
    const created: AccRow = {
      prodCode,
      prodName: prodName || `Item ${prodCode}`,
      company: (company || 'LISKO').toUpperCase(),
      tpRate: tpHint > 0 ? tpHint : 0,
      batchPriceFallback: 0,
      closingQty: 0,
      closingBonus: 0,
      closingBatchValue: 0,
      rcvdQty: 0,
      transferredQty: 0,
      lastMonthQty: 0,
      todaySaleQty: 0,
      todaySaleBonus: 0,
      saleQty: 0,
      saleBonus: 0,
      saleAmountRaw: 0,
      todayReturnQty: 0,
      todayReturnBonus: 0,
      returnQty: 0,
      returnBonus: 0,
      returnAmountRaw: 0,
      discountTotalExcluded: 0,
    };
    map.set(prodCode, created);
    return created;
  };

  const passesScope = (prodCode: string, company: string): boolean => {
    const comp = (company || 'LISKO').toUpperCase();
    if (companyFilter !== 'ALL' && comp !== companyFilter) return false;
    if (!doesSaleMatchGroupFilter({ prodCode, company: comp }, groupFilter, groupLookup)) return false;
    if (activeRepScope && !doesItemMatchRepScope(prodCode, comp, activeRepScope, groupLookup)) {
      return false;
    }
    return true;
  };

  // 1) Seed closing stock from stockBatches
  for (const b of stockBatches) {
    const comp = (b.company || 'LISKO').toUpperCase();
    if (!passesScope(b.prodCode, comp)) continue;
    const row = ensureRow(b.prodCode, b.prodName || '', comp, b.tp || b.batchPrice || 0);
    row.closingQty += Number(b.closingUnits || 0);
    row.closingBonus += Number(b.closingBonus || 0);
    const bRate = Number(b.tp || b.batchPrice || 0);
    row.closingBatchValue += Number(b.closingUnits || 0) * bRate;
    if (bRate > 0) row.batchPriceFallback = bRate;
  }

  const inSelectedWindow = (d: string, monthKey: string): boolean => {
    if (todayOnly) {
      return Boolean(effectiveTodayDate) && d === effectiveTodayDate;
    }
    if (monthScope !== 'ALL' && monthKey && monthKey !== monthScope) return false;
    if (dateFrom && d && d < dateFrom) return false;
    if (dateTo && d && d > dateTo) return false;
    return true;
  };

  const returnRefsSeen = new Set<string>();

  // 2) Process distribution sales & returns (and previous month net sales)
  for (const s of distributionSales) {
    const comp = (s.company || 'LISKO').toUpperCase();
    if (!passesScope(s.prodCode, comp)) continue;
    if (saleFilter && !saleFilter(s)) continue;

    const iso = normalizeIsoDate(s.isoDate || s.date);
    const mKey = s.monthKey || iso.slice(0, 7);
    const isPrevMonth = Boolean(previousMonthKey) && mKey === previousMonthKey;
    const isInWindow = inSelectedWindow(iso, mKey);
    const isToday = Boolean(effectiveTodayDate) && iso === effectiveTodayDate;

    if (!isInWindow && !isPrevMonth) continue;

    const savedTp = rateMap.get(s.prodCode)?.tpRate;
    const row = ensureRow(s.prodCode, s.prodName || '', comp, savedTp || s.tradePrice || s.price || 0);
    const unitTp = resolveRowTpRate(savedTp, s, row.batchPriceFallback);
    if (unitTp > 0 && row.tpRate <= 0) row.tpRate = unitTp;

    const isRet = isDistributionReturnRow(s);
    const absQty = Math.abs(Number(s.unit || 0));
    const absBonus = Math.abs(Number(s.bonus || 0));
    // Gross TP value: NEVER subtract discount from sales or returns
    const grossValue =
      unitTp > 0
        ? absQty * unitTp
        : Math.abs(Number(s.netValue || 0)) + Math.abs(Number(s.discount || 0));

    if (isPrevMonth) {
      row.lastMonthQty += isRet ? -absQty : absQty;
    }

    if (isInWindow) {
      row.discountTotalExcluded += Math.abs(Number(s.discount || 0));
      if (isRet) {
        row.returnQty += absQty;
        row.returnBonus += absBonus;
        row.returnAmountRaw += grossValue;
        if (isToday) {
          row.todayReturnQty += absQty;
          row.todayReturnBonus += absBonus;
        }
        if (s.invoiceNo) {
          returnRefsSeen.add(`${s.prodCode}::${s.invoiceNo.trim().toUpperCase()}`);
        }
      } else {
        row.saleQty += absQty;
        row.saleBonus += absBonus;
        row.saleAmountRaw += grossValue;
        if (isToday) {
          row.todaySaleQty += absQty;
          row.todaySaleBonus += absBonus;
        }
      }
    }
  }

  // 3) Include PharmaReturns (sales_return -> Return; company_return -> Transferred)
  for (const pr of pharmaReturns) {
    if (pr.status === 'rejected') continue;
    const comp = (pr.company || 'LISKO').toUpperCase();
    if (!passesScope(pr.prodCode, comp)) continue;
    const iso = normalizeIsoDate(pr.returnDate);
    const mKey = iso.slice(0, 7);
    const isPrevMonth = Boolean(previousMonthKey) && mKey === previousMonthKey;
    const isInWindow = inSelectedWindow(iso, mKey);
    if (!isInWindow && !isPrevMonth) continue;

    // Avoid double-counting if this return is already represented by a negative distribution sale row
    if (pr.returnNumber && returnRefsSeen.has(`${pr.prodCode}::${pr.returnNumber.trim().toUpperCase()}`)) {
      continue;
    }
    if (pr.refNo && returnRefsSeen.has(`${pr.prodCode}::${pr.refNo.trim().toUpperCase()}`)) {
      continue;
    }

    const qty = Math.abs(Number(pr.verifiedQty ?? pr.qty ?? 0));
    if (qty <= 0) continue;
    const savedTp = rateMap.get(pr.prodCode)?.tpRate;
    const row = ensureRow(pr.prodCode, pr.prodName || '', comp, savedTp || pr.rate || 0);
    const unitTp = savedTp && savedTp > 0 ? savedTp : pr.rate > 0 ? pr.rate : row.tpRate;

    if (isPrevMonth && pr.returnType !== 'company_return') {
      row.lastMonthQty -= qty;
    }
    if (!isInWindow) continue;

    if (pr.returnType === 'company_return') {
      row.transferredQty += qty;
    } else {
      row.returnQty += qty;
      row.returnAmountRaw += unitTp > 0 ? qty * unitTp : Math.abs(Number(pr.totalAmount || 0));
      if (effectiveTodayDate && iso === effectiveTodayDate) {
        row.todayReturnQty += qty;
      }
    }
  }

  // 4) Build final rows sorted by Company -> Group -> Item Name (matching screenshot)
  const q = search.trim().toLowerCase();
  const flatRows: SsrItemRow[] = [];
  let totalDiscountExcluded = 0;

  for (const acc of map.values()) {
    const savedTp = rateMap.get(acc.prodCode)?.tpRate;
    const tpRate = savedTp && savedTp > 0 ? savedTp : acc.tpRate || acc.batchPriceFallback || 0;
    const resolvedGrp = resolveItemGroup(acc.prodCode, acc.company, groupLookup);
    const itemGroup = resolvedGrp.itemGroup || 'Unassigned';

    if (q) {
      const hay = `${acc.prodCode} ${acc.prodName} ${resolvedGrp.company} ${itemGroup}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const netSaleQty = acc.saleQty - acc.returnQty;
    const netSaleBonus = acc.saleBonus - acc.returnBonus;
    // Gross TP Amount strictly (NO discount less)
    const saleAmount = tpRate > 0 ? acc.saleQty * tpRate : acc.saleAmountRaw;
    const returnAmount = tpRate > 0 ? acc.returnQty * tpRate : acc.returnAmountRaw;
    const netSaleAmount = tpRate > 0 ? netSaleQty * tpRate : acc.saleAmountRaw - acc.returnAmountRaw;
    const closingAmount = tpRate > 0 ? acc.closingQty * tpRate : acc.closingBatchValue;

    // Balance formula: OPEN + RCVD = TOTAL; TOTAL - TRANSFERRED - NET SALE = CLOSING
    const openQty = Math.max(0, acc.closingQty + netSaleQty + acc.transferredQty - acc.rcvdQty);
    const totalQty = openQty + acc.rcvdQty;

    totalDiscountExcluded += acc.discountTotalExcluded;

    flatRows.push({
      prodCode: acc.prodCode,
      prodName: acc.prodName,
      company: resolvedGrp.company,
      itemGroup,
      tpRate,
      netSaleQty,
      netSaleBonus,
      netSaleAmount,
      closingQty: acc.closingQty,
      closingBonus: acc.closingBonus,
      closingAmount,
      openQty,
      rcvdQty: acc.rcvdQty,
      totalQty,
      transferredQty: acc.transferredQty,
      lastMonthQty: acc.lastMonthQty,
      todaySaleQty: acc.todaySaleQty,
      todaySaleBonus: acc.todaySaleBonus,
      saleQty: acc.saleQty,
      saleBonus: acc.saleBonus,
      saleAmount,
      todayReturnQty: acc.todayReturnQty,
      todayReturnBonus: acc.todayReturnBonus,
      returnQty: acc.returnQty,
      returnBonus: acc.returnBonus,
      returnAmount,
      discountTotalExcluded: acc.discountTotalExcluded,
    });
  }

  flatRows.sort((a, b) => {
    const cCmp = a.company.localeCompare(b.company);
    if (cCmp !== 0) return cCmp;
    const gCmp = a.itemGroup.localeCompare(b.itemGroup);
    if (gCmp !== 0) return gCmp;
    return a.prodName.localeCompare(b.prodName);
  });

  // 5) Group into Company -> Group sections with TOTAL / COMPANY TOTAL / GRAND TOTAL
  const companyMap = new Map<string, Map<string, SsrItemRow[]>>();
  for (const row of flatRows) {
    let gMap = companyMap.get(row.company);
    if (!gMap) {
      gMap = new Map<string, SsrItemRow[]>();
      companyMap.set(row.company, gMap);
    }
    let list = gMap.get(row.itemGroup);
    if (!list) {
      list = [];
      gMap.set(row.itemGroup, list);
    }
    list.push(row);
  }

  const grandTotals = emptyTotals();
  const companies: SsrCompanySection[] = [];

  for (const [company, gMap] of companyMap.entries()) {
    const companyTotals = emptyTotals();
    const groups: SsrGroupSection[] = [];
    for (const [groupName, rows] of gMap.entries()) {
      const groupTotals = emptyTotals();
      for (const r of rows) {
        accumulateTotals(groupTotals, r);
        accumulateTotals(companyTotals, r);
        accumulateTotals(grandTotals, r);
      }
      groups.push({
        groupKey: `${company}::${groupName}`,
        company,
        groupName,
        rows,
        totals: groupTotals,
      });
    }
    companies.push({
      company,
      groups,
      totals: companyTotals,
    });
  }

  return {
    companies,
    flatRows,
    grandTotals,
    totalDiscountExcluded,
    effectiveTodayDate,
    previousMonthKey,
  };
}
