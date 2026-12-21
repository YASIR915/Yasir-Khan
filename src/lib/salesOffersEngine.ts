import type {
  SalesOffer,
  SalesOfferScope,
  SalesOfferStatus,
  SalesOfferType,
  StockBatch,
} from '../types/erp.ts';

export const OFFER_TYPE_LABELS: Record<SalesOfferType, string> = {
  trade_offer: 'Trade Offer / Scheme',
  discount_approval: 'Discount Approval',
  bonus_approval: 'Bonus Approval',
  special_rate: 'Special Net Rate',
};

export const OFFER_STATUS_LABELS: Record<SalesOfferStatus, string> = {
  pending: 'Pending Approval',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
};

const MONTH_NAME_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

export function round2(value: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function clampPct(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return round2(Math.max(0, Math.min(100, n)));
}

export function formatAnnualOfferNumber(year: number, sequence: number): string {
  const safeYear = Math.max(2000, Math.min(2100, Math.floor(Number(year) || 2026)));
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `OFR-${safeYear}-${String(safeSeq).padStart(4, '0')}`;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/**
 * Normalize diverse expiry date strings into canonical MM-YYYY format (e.g. "04-2027").
 * Supports: "04-2027", "4/27", "2027-04-30", "2027-04", "Apr-2027", "APR 27", "042027".
 */
export function normalizeExpiryMonth(raw?: string | null): string {
  const s = (raw || '').trim();
  if (!s) return '';

  // YYYY-MM or YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
      return `${String(month).padStart(2, '0')}-${year}`;
    }
  }

  // MM-YYYY, M/YYYY, MM-YY, M/YY
  m = s.match(/^(\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) {
    const month = Number(m[1]);
    let year = Number(m[2]);
    if (year < 100) year += 2000;
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
      return `${String(month).padStart(2, '0')}-${year}`;
    }
  }

  // Month name: "Apr-2027", "April 27", "04 Apr 2027"
  const nameMatch = s.match(/(?:^\d{1,2}[\s\-/]+)?([a-zA-Z]{3,9})[\s\-/]+(\d{2}|\d{4})$/);
  if (nameMatch) {
    const mm = MONTH_NAME_MAP[nameMatch[1].toLowerCase()];
    let year = Number(nameMatch[2]);
    if (year < 100) year += 2000;
    if (mm && year >= 2000 && year <= 2100) {
      return `${mm}-${year}`;
    }
  }

  // Compact MMYYYY
  m = s.match(/^(\d{2})(\d{4})$/);
  if (m) {
    const month = Number(m[1]);
    const year = Number(m[2]);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
      return `${String(month).padStart(2, '0')}-${year}`;
    }
  }

  return '';
}

export function parseExpiryList(raw: string): string[] {
  const parts = (raw || '')
    .split(/[,;\n]+/)
    .map((x) => normalizeExpiryMonth(x))
    .filter(Boolean);
  return Array.from(new Set(parts)).slice(0, 30);
}

export function parseBatchList(raw: string): string[] {
  const parts = (raw || '')
    .split(/[,;\n]+/)
    .map((x) => x.trim().toUpperCase().slice(0, 40))
    .filter(Boolean);
  return Array.from(new Set(parts)).slice(0, 40);
}

export function getOfferScope(offer: Pick<SalesOffer, 'offerScope' | 'targetExpiries' | 'targetBatches'>): SalesOfferScope {
  if (offer.offerScope === 'expiry_batch') return 'expiry_batch';
  if ((offer.targetExpiries?.length || 0) > 0 || (offer.targetBatches?.length || 0) > 0) {
    return 'expiry_batch';
  }
  return 'general';
}

export function getOfferCustomerLabels(
  offer: Pick<SalesOffer, 'customerName' | 'customerNames'>
): string[] {
  if (Array.isArray(offer.customerNames) && offer.customerNames.length > 0) {
    return offer.customerNames.filter((x) => Boolean(x && x.trim()));
  }
  return offer.customerName?.trim() ? [offer.customerName.trim()] : [];
}

export function getOfferProductLabels(
  offer: Pick<SalesOffer, 'productCode' | 'productName' | 'productCodes' | 'productNames'>
): string[] {
  if (Array.isArray(offer.productNames) && offer.productNames.length > 0) {
    return offer.productNames.map((name, idx) => {
      const code = offer.productCodes?.[idx];
      return code ? `${code} · ${name}` : name;
    });
  }
  if (Array.isArray(offer.productCodes) && offer.productCodes.length > 0) {
    return offer.productCodes;
  }
  if (offer.productName?.trim()) {
    return [offer.productCode?.trim() ? `${offer.productCode.trim()} · ${offer.productName.trim()}` : offer.productName.trim()];
  }
  return [];
}

export function isOfferActiveOnDate(
  offer: Pick<SalesOffer, 'status' | 'validFrom' | 'validTo' | 'maxUsageCount' | 'usedCount'>,
  asOfDate: string
): boolean {
  if (offer.status !== 'approved') return false;
  if (offer.maxUsageCount !== undefined && offer.maxUsageCount > 0 && offer.usedCount >= offer.maxUsageCount) {
    return false;
  }
  const day = asOfDate.slice(0, 10);
  if (offer.validFrom && day < offer.validFrom.slice(0, 10)) return false;
  if (offer.validTo && day > offer.validTo.slice(0, 10)) return false;
  return true;
}

export function isOfferExpiringSoon(
  offer: Pick<SalesOffer, 'status' | 'validTo'>,
  asOfDate: string,
  withinDays = 7
): boolean {
  if (offer.status !== 'approved' || !offer.validTo) return false;
  const remaining = daysBetweenIso(asOfDate, offer.validTo);
  return remaining >= 0 && remaining <= withinDays;
}

export function getEffectiveUsedQty(
  offer: Pick<
    SalesOffer,
    'usedQtyTotal' | 'usedQtyMonthKey' | 'usedQtyThisMonth' | 'usedQtyDayKey' | 'usedQtyToday'
  >,
  asOfDate: string
): { usedToday: number; usedThisMonth: number; usedTotal: number; dayKey: string; monthKey: string } {
  const dayKey = (asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const monthKey = dayKey.slice(0, 7);
  const usedToday =
    offer.usedQtyDayKey === dayKey ? Math.max(0, Number(offer.usedQtyToday) || 0) : 0;
  const usedThisMonth =
    offer.usedQtyMonthKey === monthKey ? Math.max(0, Number(offer.usedQtyThisMonth) || 0) : 0;
  const usedTotal = Math.max(0, Number(offer.usedQtyTotal) || 0);
  return { usedToday, usedThisMonth, usedTotal, dayKey, monthKey };
}

export function computeOfferBonusQty(
  offer: Pick<SalesOffer, 'minQty' | 'bonusQty'>,
  orderQty: number
): number {
  const qty = Math.max(0, Number(orderQty) || 0);
  const bonus = Math.max(0, Math.floor(Number(offer.bonusQty) || 0));
  if (bonus <= 0 || qty <= 0) return 0;
  const minQty = Math.max(1, Math.floor(Number(offer.minQty) || 1));
  if (qty < minQty) return 0;
  return Math.floor(qty / minQty) * bonus;
}

export function computeOfferDiscountAmount(
  offer: Pick<SalesOffer, 'minQty' | 'discountPct' | 'flatDiscountAmount' | 'specialRate'>,
  orderQty: number,
  unitPrice: number
): number {
  const qty = Math.max(0, Number(orderQty) || 0);
  const rate = Math.max(0, Number(unitPrice) || 0);
  if (qty <= 0) return 0;
  const minQty = Math.max(0, Math.floor(Number(offer.minQty) || 0));
  if (minQty > 0 && qty < minQty) return 0;

  const gross = round2(qty * rate);
  const pct = clampPct(offer.discountPct);
  const flat = Math.max(0, Number(offer.flatDiscountAmount) || 0);
  const specialRateDiff =
    offer.specialRate !== undefined && offer.specialRate > 0 && rate > offer.specialRate
      ? round2((rate - offer.specialRate) * qty)
      : 0;

  const pctAmt = pct > 0 ? round2((gross * pct) / 100) : 0;
  return round2(Math.min(gross, pctAmt + flat + specialRateDiff));
}

export interface OfferCapSplit {
  orderQty: number;
  eligibleQty: number;
  fullRateQty: number;
  remainingDayQty: number | null;
  remainingMonthQty: number | null;
  remainingTotalQty: number | null;
  remainingCapQty: number | null;
  usedToday: number;
  usedThisMonth: number;
  usedTotal: number;
  limitingCap: 'day' | 'month' | 'total' | 'none';
  capExhausted: boolean;
  bonusQty: number;
  discountAmount: number;
  discountedGross: number;
  fullTpAmount: number;
  netOrderTotal: number;
}

/**
 * Splits an order quantity into:
 * - eligibleQty: first N units still within Day / Month / Total caps (discount / bonus applies)
 * - fullRateQty: remaining units billed at regular TP (no offer discount / bonus)
 */
export function computeOfferCapSplit(
  offer: Pick<
    SalesOffer,
    | 'minQty'
    | 'bonusQty'
    | 'discountPct'
    | 'flatDiscountAmount'
    | 'specialRate'
    | 'maxQtyPerDay'
    | 'maxQtyPerMonth'
    | 'maxQtyTotal'
    | 'usedQtyTotal'
    | 'usedQtyMonthKey'
    | 'usedQtyThisMonth'
    | 'usedQtyDayKey'
    | 'usedQtyToday'
  >,
  orderQty: number,
  unitPrice: number,
  asOfDate: string,
  usageOverride?: { usedToday?: number; usedThisMonth?: number; usedTotal?: number }
): OfferCapSplit {
  const qty = Math.max(0, Math.floor(Number(orderQty) || 0));
  const rate = Math.max(0, Number(unitPrice) || 0);
  const tracked = getEffectiveUsedQty(offer, asOfDate);

  const usedToday =
    usageOverride?.usedToday !== undefined ? Math.max(0, usageOverride.usedToday) : tracked.usedToday;
  const usedThisMonth =
    usageOverride?.usedThisMonth !== undefined
      ? Math.max(0, usageOverride.usedThisMonth)
      : tracked.usedThisMonth;
  const usedTotal =
    usageOverride?.usedTotal !== undefined ? Math.max(0, usageOverride.usedTotal) : tracked.usedTotal;

  const remainingDayQty =
    offer.maxQtyPerDay !== undefined && offer.maxQtyPerDay > 0
      ? Math.max(0, Math.floor(offer.maxQtyPerDay) - usedToday)
      : null;
  const remainingMonthQty =
    offer.maxQtyPerMonth !== undefined && offer.maxQtyPerMonth > 0
      ? Math.max(0, Math.floor(offer.maxQtyPerMonth) - usedThisMonth)
      : null;
  const remainingTotalQty =
    offer.maxQtyTotal !== undefined && offer.maxQtyTotal > 0
      ? Math.max(0, Math.floor(offer.maxQtyTotal) - usedTotal)
      : null;

  let remainingCapQty: number | null = null;
  let limitingCap: OfferCapSplit['limitingCap'] = 'none';

  const candidates: Array<{ key: 'day' | 'month' | 'total'; val: number | null }> = [
    { key: 'day', val: remainingDayQty },
    { key: 'month', val: remainingMonthQty },
    { key: 'total', val: remainingTotalQty },
  ];

  for (const c of candidates) {
    if (c.val === null) continue;
    if (remainingCapQty === null || c.val < remainingCapQty) {
      remainingCapQty = c.val;
      limitingCap = c.key;
    }
  }

  const rawEligible = remainingCapQty === null ? qty : Math.max(0, Math.min(qty, remainingCapQty));
  const capExhausted = remainingCapQty !== null && remainingCapQty <= 0;
  const minQty = Math.max(1, Math.floor(Number(offer.minQty) || 1));

  // If remaining capped qty cannot even meet the offer's minQty slab, none qualifies
  const eligibleQty = rawEligible >= minQty ? rawEligible : 0;
  const fullRateQty = Math.max(0, qty - eligibleQty);

  const bonusQty = eligibleQty > 0 ? computeOfferBonusQty(offer, eligibleQty) : 0;
  const discountAmount =
    eligibleQty > 0 ? computeOfferDiscountAmount(offer, eligibleQty, rate) : 0;

  const eligibleGross = round2(eligibleQty * rate);
  const discountedGross = round2(Math.max(0, eligibleGross - discountAmount));
  const fullTpAmount = round2(fullRateQty * rate);
  const netOrderTotal = round2(discountedGross + fullTpAmount);

  return {
    orderQty: qty,
    eligibleQty,
    fullRateQty,
    remainingDayQty,
    remainingMonthQty,
    remainingTotalQty,
    remainingCapQty,
    usedToday,
    usedThisMonth,
    usedTotal,
    limitingCap,
    capExhausted,
    bonusQty,
    discountAmount,
    discountedGross,
    fullTpAmount,
    netOrderTotal,
  };
}

export interface OfferMatchQuery {
  asOfDate: string;
  company?: string;
  customerId?: string;
  customerName?: string;
  productId?: string;
  productCode?: string;
  expiryDate?: string;
  batchCode?: string;
  qty: number;
  unitPrice?: number;
  scopeFilter?: 'all' | SalesOfferScope;
  includeExhausted?: boolean;
  usageOverride?: { usedToday?: number; usedThisMonth?: number; usedTotal?: number };
}

export interface MatchedSalesOffer {
  offer: SalesOffer;
  specificityScore: number;
  computedBonusQty: number;
  computedDiscountAmount: number;
  capSplit: OfferCapSplit;
}

function matchesCustomerScope(
  offer: SalesOffer,
  qCustId: string,
  qCustName: string
): { hasScope: boolean; matched: boolean } {
  const ids = new Set<string>();
  const names = new Set<string>();

  if (offer.customerId?.trim()) ids.add(offer.customerId.trim());
  for (const id of offer.customerIds || []) {
    if (id?.trim()) ids.add(id.trim());
  }
  if (offer.customerName?.trim()) names.add(offer.customerName.trim().toLowerCase());
  for (const nm of offer.customerNames || []) {
    if (nm?.trim()) names.add(nm.trim().toLowerCase());
  }

  const hasScope = ids.size > 0 || names.size > 0;
  if (!hasScope) return { hasScope: false, matched: true };

  const matched =
    (qCustId !== '' && ids.has(qCustId)) ||
    (qCustName !== '' && names.has(qCustName));
  return { hasScope: true, matched };
}

function matchesProductScope(
  offer: SalesOffer,
  qProdId: string,
  qProdCode: string
): { hasScope: boolean; matched: boolean } {
  const ids = new Set<string>();
  const codes = new Set<string>();

  if (offer.productId?.trim()) ids.add(offer.productId.trim());
  for (const id of offer.productIds || []) {
    if (id?.trim()) ids.add(id.trim());
  }
  if (offer.productCode?.trim()) codes.add(offer.productCode.trim().toLowerCase());
  for (const code of offer.productCodes || []) {
    if (code?.trim()) codes.add(code.trim().toLowerCase());
  }

  const hasScope = ids.size > 0 || codes.size > 0;
  if (!hasScope) return { hasScope: false, matched: true };

  const matched =
    (qProdId !== '' && ids.has(qProdId)) ||
    (qProdCode !== '' && codes.has(qProdCode));
  return { hasScope: true, matched };
}

function matchesExpiryBatchScope(
  offer: SalesOffer,
  qExpiryNorm: string,
  qBatchUpper: string
): { hasExpiryScope: boolean; hasBatchScope: boolean; matched: boolean } {
  const expList = (offer.targetExpiries || []).map((e) => normalizeExpiryMonth(e)).filter(Boolean);
  const batchList = (offer.targetBatches || []).map((b) => b.trim().toUpperCase()).filter(Boolean);

  const hasExpiryScope = expList.length > 0;
  const hasBatchScope = batchList.length > 0;

  if (hasExpiryScope) {
    if (!qExpiryNorm || !expList.includes(qExpiryNorm)) {
      return { hasExpiryScope, hasBatchScope, matched: false };
    }
  }
  if (hasBatchScope) {
    if (!qBatchUpper || !batchList.includes(qBatchUpper)) {
      return { hasExpiryScope, hasBatchScope, matched: false };
    }
  }
  return { hasExpiryScope, hasBatchScope, matched: true };
}

export function findApplicableOffers(
  offers: SalesOffer[],
  query: OfferMatchQuery
): MatchedSalesOffer[] {
  const qComp = (query.company || '').trim().toLowerCase();
  const qCustId = (query.customerId || '').trim();
  const qCustName = (query.customerName || '').trim().toLowerCase();
  const qProdId = (query.productId || '').trim();
  const qProdCode = (query.productCode || '').trim().toLowerCase();
  const qExpiryNorm = normalizeExpiryMonth(query.expiryDate);
  const qBatchUpper = (query.batchCode || '').trim().toUpperCase();
  const scopeFilter = query.scopeFilter || 'all';

  const matches: MatchedSalesOffer[] = [];

  for (const offer of offers) {
    if (!isOfferActiveOnDate(offer, query.asOfDate)) continue;
    if (scopeFilter !== 'all' && getOfferScope(offer) !== scopeFilter) continue;

    // Company filter (offer company = 'ALL' applies to all companies)
    const oComp = (offer.company || '').trim().toLowerCase();
    if (oComp && oComp !== 'all' && qComp && oComp !== qComp) continue;
    if (oComp && oComp !== 'all' && !qComp) continue;

    const cust = matchesCustomerScope(offer, qCustId, qCustName);
    if (!cust.matched) continue;

    const prod = matchesProductScope(offer, qProdId, qProdCode);
    if (!prod.matched) continue;

    const exp = matchesExpiryBatchScope(offer, qExpiryNorm, qBatchUpper);
    if (!exp.matched) continue;

    if (offer.minQty > 0 && query.qty < offer.minQty) continue;

    const capSplit = computeOfferCapSplit(
      offer,
      query.qty,
      query.unitPrice || 0,
      query.asOfDate,
      query.usageOverride
    );

    if (!query.includeExhausted && capSplit.capExhausted) continue;

    const specificityScore =
      (exp.hasBatchScope ? 16 : 0) +
      (exp.hasExpiryScope ? 8 : 0) +
      (cust.hasScope ? 4 : 0) +
      (prod.hasScope ? 2 : 0) +
      (oComp && oComp !== 'all' ? 1 : 0);

    matches.push({
      offer,
      specificityScore,
      computedBonusQty: capSplit.bonusQty,
      computedDiscountAmount: capSplit.discountAmount,
      capSplit,
    });
  }

  return matches.sort((a, b) => {
    if (b.specificityScore !== a.specificityScore) return b.specificityScore - a.specificityScore;
    if (b.computedDiscountAmount !== a.computedDiscountAmount) {
      return b.computedDiscountAmount - a.computedDiscountAmount;
    }
    return b.computedBonusQty - a.computedBonusQty;
  });
}

export interface BatchOfferMatchResult {
  batch: StockBatch;
  normalizedExpiry: string;
  matchedOffers: SalesOffer[];
  isEligible: boolean;
}

export function matchStockBatchesToOffers(
  stockBatches: StockBatch[],
  offers: SalesOffer[],
  asOfDate: string
): BatchOfferMatchResult[] {
  const activeExpiryOffers = offers.filter(
    (o) => getOfferScope(o) === 'expiry_batch' && isOfferActiveOnDate(o, asOfDate)
  );

  return stockBatches
    .filter((b) => (Number(b.closingUnits) || 0) > 0)
    .map((batch) => {
      const normalizedExpiry = normalizeExpiryMonth(batch.expiryDate);
      const bComp = (batch.company || '').trim().toLowerCase();
      const bCode = (batch.prodCode || '').trim().toLowerCase();
      const bBatch = (batch.batchCode || '').trim().toUpperCase();

      const matchedOffers = activeExpiryOffers.filter((offer) => {
        const oComp = (offer.company || '').trim().toLowerCase();
        if (oComp && oComp !== 'all' && bComp && oComp !== bComp) return false;
        if (oComp && oComp !== 'all' && !bComp) return false;

        const prod = matchesProductScope(offer, '', bCode);
        if (!prod.matched) return false;

        const exp = matchesExpiryBatchScope(offer, normalizedExpiry, bBatch);
        if (!exp.matched) return false;

        return true;
      });

      return {
        batch,
        normalizedExpiry,
        matchedOffers,
        isEligible: matchedOffers.length > 0,
      };
    });
}

export function formatOfferCapsSummary(
  offer: Pick<SalesOffer, 'maxQtyPerDay' | 'maxQtyPerMonth' | 'maxQtyTotal'>
): string {
  const caps: string[] = [];
  if (offer.maxQtyPerDay && offer.maxQtyPerDay > 0) caps.push(`${offer.maxQtyPerDay}/Day`);
  if (offer.maxQtyPerMonth && offer.maxQtyPerMonth > 0) caps.push(`${offer.maxQtyPerMonth}/Mo`);
  if (offer.maxQtyTotal && offer.maxQtyTotal > 0) caps.push(`${offer.maxQtyTotal} Total`);
  return caps.length > 0 ? `Cap: ${caps.join(', ')}` : '';
}

export function formatOfferRuleSummary(
  offer: Pick<
    SalesOffer,
    | 'minQty'
    | 'bonusQty'
    | 'discountPct'
    | 'flatDiscountAmount'
    | 'specialRate'
    | 'maxQtyPerDay'
    | 'maxQtyPerMonth'
    | 'maxQtyTotal'
    | 'targetExpiries'
  >
): string {
  const parts: string[] = [];
  if (offer.discountPct > 0) parts.push(`${offer.discountPct}% Disc`);
  if (offer.flatDiscountAmount > 0) parts.push(`PKR ${offer.flatDiscountAmount.toLocaleString()} Off`);
  if (offer.specialRate !== undefined && offer.specialRate > 0) {
    parts.push(`Net Rate ${offer.specialRate.toFixed(2)}`);
  }
  if (offer.bonusQty > 0) {
    const min = Math.max(1, offer.minQty || 1);
    parts.push(`Buy ${min} + ${offer.bonusQty} Bonus`);
  } else if (offer.minQty > 1) {
    parts.push(`Min Qty ${offer.minQty}`);
  }
  const capSummary = formatOfferCapsSummary(offer);
  if (capSummary) parts.push(capSummary);
  if (offer.targetExpiries && offer.targetExpiries.length > 0) {
    parts.push(`Exp: ${offer.targetExpiries.join(', ')}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Custom approval terms';
}

export interface SalesOffersSummary {
  total: number;
  pendingCount: number;
  approvedActiveCount: number;
  expiringSoonCount: number;
  rejectedCount: number;
  expiredCount: number;
  discountApprovalsPending: number;
  bonusApprovalsPending: number;
}

export function summarizeSalesOffers(
  offers: SalesOffer[],
  asOfDate: string
): SalesOffersSummary {
  let pendingCount = 0;
  let approvedActiveCount = 0;
  let expiringSoonCount = 0;
  let rejectedCount = 0;
  let expiredCount = 0;
  let discountApprovalsPending = 0;
  let bonusApprovalsPending = 0;

  for (const offer of offers) {
    if (offer.status === 'pending') {
      pendingCount += 1;
      if (offer.offerType === 'discount_approval' || offer.offerType === 'special_rate') {
        discountApprovalsPending += 1;
      }
      if (offer.offerType === 'bonus_approval' || offer.bonusQty > 0) {
        bonusApprovalsPending += 1;
      }
    } else if (offer.status === 'approved') {
      if (isOfferActiveOnDate(offer, asOfDate)) {
        approvedActiveCount += 1;
        if (isOfferExpiringSoon(offer, asOfDate)) expiringSoonCount += 1;
      } else if (offer.validTo && asOfDate.slice(0, 10) > offer.validTo.slice(0, 10)) {
        expiredCount += 1;
      } else {
        approvedActiveCount += 1;
      }
    } else if (offer.status === 'rejected') {
      rejectedCount += 1;
    } else if (offer.status === 'expired') {
      expiredCount += 1;
    }
  }

  return {
    total: offers.length,
    pendingCount,
    approvedActiveCount,
    expiringSoonCount,
    rejectedCount,
    expiredCount,
    discountApprovalsPending,
    bonusApprovalsPending,
  };
}

export interface InvoiceOfferDraftLine {
  productId: string;
  productCode?: string;
  company?: string;
  batchNo?: string;
  expiryDate?: string;
  quantity: number;
  unitPrice: number;
  manualOverride?: boolean;
}

export interface InvoiceLineOfferResolution {
  appliedOffer: SalesOffer | null;
  bonusQty: number;
  discountAmount: number;
  eligibleQty: number;
  fullRateQty: number;
  remainingCapAfterLine: number | null;
  limitingCap: OfferCapSplit['limitingCap'];
  capExhausted: boolean;
  pendingMinQtyOffer: { offer: SalesOffer; minQty: number } | null;
  manualOverride: boolean;
}

/**
 * Evaluates all invoice lines sequentially against active approved offers so:
 * - Typing qty (e.g. "1" on a 1+1 approval) immediately auto-fills bonus & discount
 * - Multiple lines sharing the same offer share its remaining Day / Month / Total cap
 * - Any quantity above the remaining cap bills at regular TP (zero extra bonus/discount)
 */
export function resolveInvoiceLinesWithOffers(
  offers: SalesOffer[],
  lines: InvoiceOfferDraftLine[],
  context: { asOfDate: string; customerId?: string; customerName?: string }
): InvoiceLineOfferResolution[] {
  const inInvoiceUsedByOffer = new Map<string, number>();

  return lines.map((line) => {
    const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
    const unitPrice = Math.max(0, Number(line.unitPrice) || 0);

    if (!line.productId || qty <= 0) {
      return {
        appliedOffer: null,
        bonusQty: 0,
        discountAmount: 0,
        eligibleQty: 0,
        fullRateQty: qty,
        remainingCapAfterLine: null,
        limitingCap: 'none',
        capExhausted: false,
        pendingMinQtyOffer: null,
        manualOverride: Boolean(line.manualOverride),
      };
    }

    const candidates = findApplicableOffers(offers, {
      asOfDate: context.asOfDate,
      company: line.company,
      customerId: context.customerId,
      customerName: context.customerName,
      productId: line.productId,
      productCode: line.productCode,
      expiryDate: line.expiryDate,
      batchCode: line.batchNo,
      qty,
      unitPrice,
      includeExhausted: true,
    });

    if (candidates.length === 0) {
      // Check if an active offer exists for this item/customer/batch with a higher minQty
      const minQtyCandidates = findApplicableOffers(offers, {
        asOfDate: context.asOfDate,
        company: line.company,
        customerId: context.customerId,
        customerName: context.customerName,
        productId: line.productId,
        productCode: line.productCode,
        expiryDate: line.expiryDate,
        batchCode: line.batchNo,
        qty: 999999,
        unitPrice,
        includeExhausted: false,
      }).filter((m) => Math.max(1, Math.floor(Number(m.offer.minQty) || 1)) > qty);

      const bestHint = minQtyCandidates[0];
      return {
        appliedOffer: null,
        bonusQty: 0,
        discountAmount: 0,
        eligibleQty: 0,
        fullRateQty: qty,
        remainingCapAfterLine: null,
        limitingCap: 'none',
        capExhausted: false,
        pendingMinQtyOffer: bestHint
          ? { offer: bestHint.offer, minQty: Math.max(1, Math.floor(Number(bestHint.offer.minQty) || 1)) }
          : null,
        manualOverride: Boolean(line.manualOverride),
      };
    }

    // Re-evaluate each candidate with its own in-invoice running usage offset
    const scored = candidates.map((m) => {
      const priorInInvoice = inInvoiceUsedByOffer.get(m.offer.id) || 0;
      const base = getEffectiveUsedQty(m.offer, context.asOfDate);
      const capSplit = computeOfferCapSplit(m.offer, qty, unitPrice, context.asOfDate, {
        usedToday: base.usedToday + priorInInvoice,
        usedThisMonth: base.usedThisMonth + priorInInvoice,
        usedTotal: base.usedTotal + priorInInvoice,
      });
      return {
        offer: m.offer,
        specificityScore: m.specificityScore,
        capSplit,
      };
    });

    scored.sort((a, b) => {
      const aAvail = !a.capSplit.capExhausted && a.capSplit.eligibleQty > 0 ? 1 : 0;
      const bAvail = !b.capSplit.capExhausted && b.capSplit.eligibleQty > 0 ? 1 : 0;
      if (bAvail !== aAvail) return bAvail - aAvail;
      if (b.specificityScore !== a.specificityScore) return b.specificityScore - a.specificityScore;
      if (b.capSplit.discountAmount !== a.capSplit.discountAmount) {
        return b.capSplit.discountAmount - a.capSplit.discountAmount;
      }
      return b.capSplit.bonusQty - a.capSplit.bonusQty;
    });

    const winner = scored[0];
    const { capSplit, offer } = winner;
    const isManual = Boolean(line.manualOverride);

    if (!isManual && !capSplit.capExhausted && capSplit.eligibleQty > 0) {
      inInvoiceUsedByOffer.set(
        offer.id,
        (inInvoiceUsedByOffer.get(offer.id) || 0) + capSplit.eligibleQty
      );
    }

    const remainingCapAfterLine =
      capSplit.remainingCapQty !== null
        ? Math.max(0, capSplit.remainingCapQty - (isManual ? 0 : capSplit.eligibleQty))
        : null;

    return {
      appliedOffer: offer,
      bonusQty: capSplit.bonusQty,
      discountAmount: capSplit.discountAmount,
      eligibleQty: capSplit.eligibleQty,
      fullRateQty: capSplit.fullRateQty,
      remainingCapAfterLine,
      limitingCap: capSplit.limitingCap,
      capExhausted: capSplit.capExhausted,
      pendingMinQtyOffer: null,
      manualOverride: isManual,
    };
  });
}
