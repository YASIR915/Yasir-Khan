export const GRN_COUNTER_PREFIX = 'grn_';
export const DEFAULT_WHT_236G_RATE = 0.1;
export const DEFAULT_SALES_TAX_RATE = 0;

export const WHT_236G_PRESETS = [
  { label: '0% (Exempt)', rate: 0 },
  { label: '0.1% (Filer / ATL)', rate: 0.1 },
  { label: '0.2% (Non-Filer)', rate: 0.2 },
  { label: '0.5%', rate: 0.5 },
  { label: '1%', rate: 1 },
] as const;

export const SALES_TAX_PRESETS = [
  { label: '0% (Exempt)', rate: 0 },
  { label: '18% (Standard GST)', rate: 18 },
] as const;

export function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

export function clampPct(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return round2(Math.max(0, Math.min(100, n)));
}

export function getGrnYearFromDate(orderDate?: string | null, fallbackDate?: Date): number {
  const raw = (orderDate || '').trim();
  const match = /^(\d{4})/.exec(raw);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) {
      return parsed;
    }
  }
  const fb = (fallbackDate || new Date()).getFullYear();
  if (Number.isInteger(fb) && fb >= 2000 && fb <= 2100) {
    return fb;
  }
  return 2026;
}

export function getGrnCounterDocId(year: number): string {
  const safeYear = getGrnYearFromDate(String(year));
  return `${GRN_COUNTER_PREFIX}${safeYear}`;
}

export function formatGrnPrefix(year: number): string {
  return `GRN-${getGrnYearFromDate(String(year))}`;
}

export function formatAnnualGrnNumber(year: number, sequence: number): string {
  const safeYear = getGrnYearFromDate(String(year));
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${formatGrnPrefix(safeYear)}-${String(safeSeq).padStart(4, '0')}`;
}

export function parseGrnSequence(
  grnNumber?: string | null,
  expectedYear?: number
): { year: number; sequence: number } | null {
  const trimmed = (grnNumber || '').trim().toUpperCase();
  if (!trimmed) return null;
  const match = /^GRN-(\d{4})-(\d{1,10})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const sequence = Number(match[2]);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(sequence) || sequence < 1) return null;
  if (expectedYear !== undefined && year !== expectedYear) return null;
  return { year, sequence };
}

export interface GrnSequenceCandidate {
  grnNumber?: string;
  grnYear?: number;
  grnSequence?: number;
  orderDate?: string;
}

export function getMaxGrnSequenceForYear(
  orders: GrnSequenceCandidate[],
  year: number
): number {
  let maxSeq = 0;
  for (const po of orders) {
    if (po.grnYear === year && Number.isFinite(po.grnSequence)) {
      maxSeq = Math.max(maxSeq, Math.floor(Number(po.grnSequence)));
      continue;
    }
    const parsed = parseGrnSequence(po.grnNumber, year);
    if (parsed) {
      maxSeq = Math.max(maxSeq, parsed.sequence);
    }
  }
  return maxSeq;
}

export function previewNextGrnNumber(
  orders: GrnSequenceCandidate[],
  orderDate?: string | null
): { year: number; sequence: number; grnNumber: string; counterId: string } {
  const year = getGrnYearFromDate(orderDate);
  const sequence = getMaxGrnSequenceForYear(orders, year) + 1;
  return {
    year,
    sequence,
    grnNumber: formatAnnualGrnNumber(year, sequence),
    counterId: getGrnCounterDocId(year),
  };
}

export function normalizeCompanyInvoiceNo(raw?: string | null): string {
  return (raw || '').trim().replace(/\s+/g, ' ').slice(0, 60);
}

export interface CompanyInvoiceCandidate {
  id: string;
  vendorId: string;
  companyInvoiceNo?: string;
  grnNumber?: string;
  poNumber?: string;
  status?: string;
}

export function findDuplicateCompanyInvoice<T extends CompanyInvoiceCandidate>(
  orders: T[],
  vendorId: string,
  companyInvoiceNo?: string | null,
  excludePoId?: string
): T | null {
  const needle = normalizeCompanyInvoiceNo(companyInvoiceNo).toLowerCase();
  if (!needle || !vendorId) return null;
  for (const po of orders) {
    if (excludePoId && po.id === excludePoId) continue;
    if (po.status === 'cancelled') continue;
    if (po.vendorId !== vendorId) continue;
    const candidate = normalizeCompanyInvoiceNo(po.companyInvoiceNo).toLowerCase();
    if (candidate && candidate === needle) {
      return po;
    }
  }
  return null;
}

export function discountPctToAmount(grossAmount: number, discountPct: number): number {
  const gross = Math.max(0, Number(grossAmount) || 0);
  const pct = clampPct(discountPct);
  return round2((gross * pct) / 100);
}

export function discountAmountToPct(grossAmount: number, discountAmount: number): number {
  const gross = Math.max(0, Number(grossAmount) || 0);
  if (gross <= 0) return 0;
  const amt = Math.max(0, Math.min(gross, Number(discountAmount) || 0));
  return clampPct((amt / gross) * 100);
}

export interface PurchaseLineInput {
  unitsPerCarton?: number;
  cartons?: number;
  looseUnits?: number;
  cartonAdjustment?: number;
  bonusQty?: number;
  unitCost: number;
  discountPct?: number;
  discountAmount?: number;
  quantity?: number;
}

export interface ComputedPurchaseLine {
  unitsPerCarton: number;
  cartons: number;
  looseUnits: number;
  cartonAdjustment: number;
  baseUnits: number;
  adjustedUnits: number;
  effectiveQty: number;
  bonusQty: number;
  unitCost: number;
  grossAmount: number;
  discountPct: number;
  discountAmount: number;
  lineTotal: number;
}

export function computePurchaseLine(input: PurchaseLineInput): ComputedPurchaseLine {
  const unitsPerCarton = Math.max(1, Math.floor(Number(input.unitsPerCarton) || 1));
  const rawCartons = Number(input.cartons);
  const rawLoose = Number(input.looseUnits);
  const hasCartonBreakdown =
    (Number.isFinite(rawCartons) && rawCartons > 0) ||
    (Number.isFinite(rawLoose) && rawLoose > 0);
  const cartons = hasCartonBreakdown ? Math.max(0, Number(rawCartons) || 0) : 0;
  const looseUnits = hasCartonBreakdown
    ? Math.max(0, Number(rawLoose) || 0)
    : Math.max(0, Number(input.quantity) || 0);
  const cartonAdjustment = Number.isFinite(Number(input.cartonAdjustment))
    ? Number(input.cartonAdjustment)
    : 0;
  const baseUnits = round2(cartons * unitsPerCarton + looseUnits);
  const adjustedUnits = round2(cartonAdjustment * unitsPerCarton);
  const effectiveQty = Math.max(0, round2(baseUnits + adjustedUnits));
  const bonusQty = Math.max(0, Number(input.bonusQty) || 0);
  const unitCost = Math.max(0, Number(input.unitCost) || 0);
  const grossAmount = round2(effectiveQty * unitCost);

  const hasPct = input.discountPct !== undefined && Number(input.discountPct) > 0;
  const discountPct = hasPct ? clampPct(input.discountPct) : 0;
  const discountAmount = hasPct
    ? discountPctToAmount(grossAmount, discountPct)
    : round2(Math.max(0, Math.min(grossAmount, Number(input.discountAmount) || 0)));
  const lineTotal = round2(Math.max(0, grossAmount - discountAmount));

  return {
    unitsPerCarton,
    cartons,
    looseUnits,
    cartonAdjustment,
    baseUnits,
    adjustedUnits,
    effectiveQty,
    bonusQty,
    unitCost,
    grossAmount,
    discountPct,
    discountAmount,
    lineTotal,
  };
}

export interface PurchaseTotalsResult {
  subtotal: number;
  discountTotal: number;
  salesTaxRate: number;
  salesTaxAmount: number;
  wht236gRate: number;
  wht236gAmount: number;
  grandTotal: number;
  totalCartons: number;
  cartonAdjustmentTotal: number;
  totalBonusQty: number;
  totalEffectiveUnits: number;
}

/**
 * Computes Purchase/GRN totals following Pakistan FBR trade tax conventions:
 * - Subtotal = sum of line net totals (after line discounts & carton adjustments)
 * - Sales Tax = Subtotal * salesTaxRate%
 * - WHT u/s 236G = (Subtotal + Sales Tax) * wht236gRate%
 * - Grand Total (Net Payable) = Subtotal + Sales Tax + WHT 236G
 */
export function computePurchaseTotals(
  lines: ComputedPurchaseLine[],
  rates?: { salesTaxRate?: number; wht236gRate?: number }
): PurchaseTotalsResult {
  const salesTaxRate = clampPct(rates?.salesTaxRate);
  const wht236gRate = clampPct(rates?.wht236gRate);

  let subtotal = 0;
  let discountTotal = 0;
  let totalCartons = 0;
  let cartonAdjustmentTotal = 0;
  let totalBonusQty = 0;
  let totalEffectiveUnits = 0;

  for (const line of lines) {
    subtotal += line.lineTotal;
    discountTotal += line.discountAmount;
    totalCartons += line.cartons;
    cartonAdjustmentTotal += line.cartonAdjustment;
    totalBonusQty += line.bonusQty;
    totalEffectiveUnits += line.effectiveQty;
  }

  subtotal = round2(subtotal);
  discountTotal = round2(discountTotal);
  const salesTaxAmount = round2((subtotal * salesTaxRate) / 100);
  const whtBasis = round2(subtotal + salesTaxAmount);
  const wht236gAmount = round2((whtBasis * wht236gRate) / 100);
  const grandTotal = round2(subtotal + salesTaxAmount + wht236gAmount);

  return {
    subtotal,
    discountTotal,
    salesTaxRate,
    salesTaxAmount,
    wht236gRate,
    wht236gAmount,
    grandTotal,
    totalCartons: round2(totalCartons),
    cartonAdjustmentTotal: round2(cartonAdjustmentTotal),
    totalBonusQty: round2(totalBonusQty),
    totalEffectiveUnits: round2(totalEffectiveUnits),
  };
}

export interface PurchaseTaxSummaryCandidate {
  vendorId: string;
  vendorName: string;
  status: string;
  subtotal?: number;
  totalAmount: number;
  salesTaxAmount?: number;
  wht236gAmount?: number;
  totalCartons?: number;
  cartonAdjustmentTotal?: number;
  companyInvoiceNo?: string;
}

export interface PurchaseVendorTaxRow {
  vendorId: string;
  vendorName: string;
  count: number;
  subtotal: number;
  salesTaxAmount: number;
  wht236gAmount: number;
  grandTotal: number;
  totalCartons: number;
  cartonAdjustmentTotal: number;
}

export interface PurchaseTaxSummary {
  count: number;
  withCompanyInvCount: number;
  totalSubtotal: number;
  totalSalesTax: number;
  totalWht236g: number;
  totalGrand: number;
  totalCartons: number;
  totalCartonAdj: number;
  byVendor: PurchaseVendorTaxRow[];
}

export function summarizePurchaseTax(
  orders: PurchaseTaxSummaryCandidate[]
): PurchaseTaxSummary {
  const active = orders.filter((po) => po.status !== 'cancelled');
  const map = new Map<string, PurchaseVendorTaxRow>();

  let withCompanyInvCount = 0;
  let totalSubtotal = 0;
  let totalSalesTax = 0;
  let totalWht236g = 0;
  let totalGrand = 0;
  let totalCartons = 0;
  let totalCartonAdj = 0;

  for (const po of active) {
    const salesTax = round2(Number(po.salesTaxAmount) || 0);
    const wht = round2(Number(po.wht236gAmount) || 0);
    const grand = round2(Number(po.totalAmount) || 0);
    const subtotal =
      po.subtotal !== undefined && Number.isFinite(Number(po.subtotal))
        ? round2(Number(po.subtotal))
        : round2(Math.max(0, grand - salesTax - wht));
    const cartons = round2(Number(po.totalCartons) || 0);
    const adj = round2(Number(po.cartonAdjustmentTotal) || 0);

    if (normalizeCompanyInvoiceNo(po.companyInvoiceNo)) {
      withCompanyInvCount += 1;
    }

    totalSubtotal += subtotal;
    totalSalesTax += salesTax;
    totalWht236g += wht;
    totalGrand += grand;
    totalCartons += cartons;
    totalCartonAdj += adj;

    const existing = map.get(po.vendorId);
    if (existing) {
      existing.count += 1;
      existing.subtotal = round2(existing.subtotal + subtotal);
      existing.salesTaxAmount = round2(existing.salesTaxAmount + salesTax);
      existing.wht236gAmount = round2(existing.wht236gAmount + wht);
      existing.grandTotal = round2(existing.grandTotal + grand);
      existing.totalCartons = round2(existing.totalCartons + cartons);
      existing.cartonAdjustmentTotal = round2(existing.cartonAdjustmentTotal + adj);
    } else {
      map.set(po.vendorId, {
        vendorId: po.vendorId,
        vendorName: po.vendorName,
        count: 1,
        subtotal,
        salesTaxAmount: salesTax,
        wht236gAmount: wht,
        grandTotal: grand,
        totalCartons: cartons,
        cartonAdjustmentTotal: adj,
      });
    }
  }

  return {
    count: active.length,
    withCompanyInvCount,
    totalSubtotal: round2(totalSubtotal),
    totalSalesTax: round2(totalSalesTax),
    totalWht236g: round2(totalWht236g),
    totalGrand: round2(totalGrand),
    totalCartons: round2(totalCartons),
    totalCartonAdj: round2(totalCartonAdj),
    byVendor: Array.from(map.values()).sort((a, b) => b.grandTotal - a.grandTotal),
  };
}
