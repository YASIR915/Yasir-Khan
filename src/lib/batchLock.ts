import type { Product, StockBatch } from '../types/erp.ts';
import { calcMrpFromTp, calcTpFromMrp } from './rbac.ts';

export interface PurchasedBatchOption {
  batchNo: string;
  expiryDate: string;
  batchExp: string;
  mrp: number;
  tp: number;
  closingUnits: number;
  date: string;
  supplier: string;
  source: 'stock_batch' | 'product';
}

export interface LockedBatchResolution {
  batchNo: string;
  expiryDate: string;
  batchExp: string;
  mrp: number;
  tp: number;
  isLocked: boolean;
  isPriceLocked: boolean;
  options: PurchasedBatchOption[];
}

/** Normalize a batch number for consistent storage and matching. */
export function normalizeBatchNo(raw?: string): string {
  if (!raw) return '';
  return raw.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 40);
}

/**
 * Normalize expiry date into a compact display string (MM/YY when YYYY-MM or YYYY-MM-DD is provided).
 * Preserves existing short formats like "09/27" or "09/2027".
 */
export function normalizeExpiry(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';

  // ISO full date: YYYY-MM-DD -> MM/YY
  const isoFull = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoFull) {
    const yy = isoFull[1].slice(-2);
    const mm = isoFull[2].padStart(2, '0');
    return `${mm}/${yy}`;
  }

  // ISO month: YYYY-MM -> MM/YY
  const isoMonth = /^(\d{4})-(\d{1,2})$/.exec(trimmed);
  if (isoMonth) {
    const yy = isoMonth[1].slice(-2);
    const mm = isoMonth[2].padStart(2, '0');
    return `${mm}/${yy}`;
  }

  // Slash format: MM/YYYY -> MM/YY
  const slashFull = /^(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slashFull) {
    const mm = slashFull[1].padStart(2, '0');
    const yy = slashFull[2].slice(-2);
    return `${mm}/${yy}`;
  }

  // Slash format: MM/YY -> padded MM/YY
  const slashShort = /^(\d{1,2})\/(\d{2})$/.exec(trimmed);
  if (slashShort) {
    const mm = slashShort[1].padStart(2, '0');
    return `${mm}/${slashShort[2]}`;
  }

  return trimmed.slice(0, 20);
}

/** Round a positive rate to 2 decimal places, returning 0 for empty/invalid/non-positive values. */
export function normalizeRate(raw?: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number(num.toFixed(2));
}

/** Resolve synchronized MRP and TP (-15%) for a Purchase Order line or stock batch. */
export function resolveBatchPricing(input: {
  mrp?: number;
  tp?: number;
  fallbackMrp?: number;
  fallbackTp?: number;
}): { mrp: number; tp: number } {
  const explicitTp = normalizeRate(input.tp);
  const explicitMrp = normalizeRate(input.mrp);

  if (explicitTp > 0 && explicitMrp > 0) {
    return { mrp: explicitMrp, tp: explicitTp };
  }
  if (explicitTp > 0) {
    return { mrp: calcMrpFromTp(explicitTp), tp: explicitTp };
  }
  if (explicitMrp > 0) {
    return { mrp: explicitMrp, tp: calcTpFromMrp(explicitMrp) };
  }

  const fbTp = normalizeRate(input.fallbackTp);
  const fbMrp = normalizeRate(input.fallbackMrp);
  if (fbTp > 0 && fbMrp > 0) {
    return { mrp: fbMrp, tp: fbTp };
  }
  if (fbTp > 0) {
    return { mrp: calcMrpFromTp(fbTp), tp: fbTp };
  }
  if (fbMrp > 0) {
    return { mrp: fbMrp, tp: calcTpFromMrp(fbMrp) };
  }

  return { mrp: 0, tp: 0 };
}

/** Format Batch No and Expiry together in the standard invoice column format (e.g. "DP5-002 09/27"). */
export function formatBatchExp(batchNo?: string, expiryDate?: string): string {
  const b = normalizeBatchNo(batchNo);
  const e = normalizeExpiry(expiryDate);
  if (b && e) return `${b} ${e}`;
  if (b) return b;
  if (e) return `EXP ${e}`;
  return '';
}

function normKey(raw?: string): string {
  return (raw || '').trim().toUpperCase();
}

type ProductBatchSource = Pick<
  Product,
  'sku' | 'name' | 'category' | 'batchNo' | 'expiryDate' | 'stockQty'
> & {
  mrp?: number;
  unitPrice?: number;
};

/**
 * Returns all unique purchased/active batches for a product along with each batch's exact
 * purchased MRP and TP (Trade Price). In `stockBatches`, `batchPrice` stores TP across all
 * CSV stock imports and PO receipts.
 */
export function getAvailableProductBatches(
  product: ProductBatchSource,
  stockBatches: StockBatch[]
): PurchasedBatchOption[] {
  const skuKey = normKey(product.sku);
  const nameKey = normKey(product.name);
  const seen = new Set<string>();
  const results: PurchasedBatchOption[] = [];

  const matchedBatches = stockBatches.filter((b) => {
    const bCode = normKey(b.prodCode);
    const bName = normKey(b.prodName);
    if (skuKey && bCode && bCode === skuKey) return true;
    if (nameKey && bName && bName === nameKey) return true;
    return false;
  });

  // Sort: stock > 0 first, then has expiryDate first, then newest date desc
  const sorted = [...matchedBatches].sort((a, b) => {
    const aHasStock = (Number(a.closingUnits) || 0) > 0 ? 1 : 0;
    const bHasStock = (Number(b.closingUnits) || 0) > 0 ? 1 : 0;
    if (aHasStock !== bHasStock) return bHasStock - aHasStock;

    const aHasExp = a.expiryDate?.trim() ? 1 : 0;
    const bHasExp = b.expiryDate?.trim() ? 1 : 0;
    if (aHasExp !== bHasExp) return bHasExp - aHasExp;

    return (b.date || '').localeCompare(a.date || '');
  });

  for (const b of sorted) {
    const batchNo = normalizeBatchNo(b.batchCode);
    if (!batchNo || batchNo === 'DEFAULT') continue;
    const expiryDate = normalizeExpiry(b.expiryDate);
    const pricing = resolveBatchPricing({
      mrp: b.mrp,
      tp: normalizeRate(b.tp) > 0 ? b.tp : b.batchPrice,
      fallbackMrp: product.mrp,
      fallbackTp: product.unitPrice,
    });
    const dedupeKey = `${batchNo}__${expiryDate}__${pricing.tp}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push({
      batchNo,
      expiryDate,
      batchExp: formatBatchExp(batchNo, expiryDate),
      mrp: pricing.mrp,
      tp: pricing.tp,
      closingUnits: Number(b.closingUnits) || 0,
      date: b.date || '',
      supplier: b.supplier || '',
      source: 'stock_batch',
    });
  }

  // Fallback/supplement with product-level fixed batch & expiry from last received Purchase
  const prodBatchNo = normalizeBatchNo(product.batchNo);
  const prodExpiry = normalizeExpiry(product.expiryDate);
  const prodPricing = resolveBatchPricing({
    mrp: product.mrp,
    tp: product.unitPrice,
  });
  if (prodBatchNo) {
    const dedupeKey = `${prodBatchNo}__${prodExpiry}__${prodPricing.tp}`;
    const alreadyExists = seen.has(dedupeKey);
    const sameBatchIdx = results.findIndex((r) => r.batchNo === prodBatchNo);
    if (sameBatchIdx >= 0) {
      const existing = results[sameBatchIdx];
      const nextExpiry = existing.expiryDate || prodExpiry;
      const nextTp = existing.tp > 0 ? existing.tp : prodPricing.tp;
      const nextMrp = existing.mrp > 0 ? existing.mrp : prodPricing.mrp;
      results[sameBatchIdx] = {
        ...existing,
        expiryDate: nextExpiry,
        batchExp: formatBatchExp(prodBatchNo, nextExpiry),
        tp: nextTp,
        mrp: nextMrp,
      };
    } else if (!alreadyExists) {
      results.unshift({
        batchNo: prodBatchNo,
        expiryDate: prodExpiry,
        batchExp: formatBatchExp(prodBatchNo, prodExpiry),
        mrp: prodPricing.mrp,
        tp: prodPricing.tp,
        closingUnits: Number(product.stockQty) || 0,
        date: '',
        supplier: '',
        source: 'product',
      });
    }
  }

  return results;
}

/**
 * Resolves the locked Batch No, Expiry, MRP, and TP for an invoice line item from Purchase records.
 * - When any purchased batch exists for the product, `isLocked` is `true` so batch & expiry cannot be edited.
 * - Whenever the selected batch (or catalog product) has a positive TP or MRP, `isPriceLocked` is `true`
 *   so the Invoice automatically picks that exact batch's TP & MRP and locks them read-only.
 */
export function resolveLockedBatchForProduct(
  product: ProductBatchSource,
  stockBatches: StockBatch[],
  preferredBatchNo?: string
): LockedBatchResolution {
  const options = getAvailableProductBatches(product, stockBatches);
  if (options.length === 0) {
    const prodPricing = resolveBatchPricing({
      mrp: product.mrp,
      tp: product.unitPrice,
    });
    return {
      batchNo: '',
      expiryDate: '',
      batchExp: '',
      mrp: prodPricing.mrp,
      tp: prodPricing.tp,
      isLocked: false,
      isPriceLocked: prodPricing.tp > 0 || prodPricing.mrp > 0,
      options: [],
    };
  }

  const pref = normalizeBatchNo(preferredBatchNo);
  const chosen = (pref ? options.find((o) => o.batchNo === pref) : undefined) || options[0];

  return {
    batchNo: chosen.batchNo,
    expiryDate: chosen.expiryDate,
    batchExp: chosen.batchExp,
    mrp: chosen.mrp,
    tp: chosen.tp,
    isLocked: true,
    isPriceLocked: chosen.tp > 0 || chosen.mrp > 0,
    options,
  };
}

/** Summarize batch & expiry values across PO line items for display in tables. */
export function buildPoBatchSummary(
  items: Array<{ batchNo?: string; expiryDate?: string }>
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const b = normalizeBatchNo(it.batchNo);
    const e = normalizeExpiry(it.expiryDate);
    if (!b && !e) continue;
    const label = b && e ? `${b} (${e})` : b || `Exp ${e}`;
    if (!seen.has(label)) {
      seen.add(label);
      parts.push(label);
    }
  }
  return parts.join(', ');
}
