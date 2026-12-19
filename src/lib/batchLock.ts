import { Product, StockBatch } from '../types/erp';

export interface PurchasedBatchOption {
  batchNo: string;
  expiryDate: string;
  batchExp: string;
  closingUnits: number;
  date: string;
  supplier: string;
  source: 'stock_batch' | 'product';
}

export interface LockedBatchResolution {
  batchNo: string;
  expiryDate: string;
  batchExp: string;
  isLocked: boolean;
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

/**
 * Returns all unique purchased/active batches for a product, prioritized by:
 * 1. Positive closing stock
 * 2. Presence of expiry date
 * 3. Most recent date
 */
export function getAvailableProductBatches(
  product: Pick<Product, 'sku' | 'name' | 'category' | 'batchNo' | 'expiryDate' | 'stockQty'>,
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
    const dedupeKey = `${batchNo}__${expiryDate}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push({
      batchNo,
      expiryDate,
      batchExp: formatBatchExp(batchNo, expiryDate),
      closingUnits: Number(b.closingUnits) || 0,
      date: b.date || '',
      supplier: b.supplier || '',
      source: 'stock_batch',
    });
  }

  // Fallback/supplement with product-level fixed batch & expiry from last received Purchase
  const prodBatchNo = normalizeBatchNo(product.batchNo);
  const prodExpiry = normalizeExpiry(product.expiryDate);
  if (prodBatchNo) {
    const dedupeKey = `${prodBatchNo}__${prodExpiry}`;
    const alreadyExists = seen.has(dedupeKey);
    const sameBatchNoMissingExpiryIdx = results.findIndex(
      (r) => r.batchNo === prodBatchNo && !r.expiryDate && Boolean(prodExpiry)
    );
    if (sameBatchNoMissingExpiryIdx >= 0) {
      results[sameBatchNoMissingExpiryIdx] = {
        ...results[sameBatchNoMissingExpiryIdx],
        expiryDate: prodExpiry,
        batchExp: formatBatchExp(prodBatchNo, prodExpiry),
      };
    } else if (!alreadyExists) {
      results.unshift({
        batchNo: prodBatchNo,
        expiryDate: prodExpiry,
        batchExp: formatBatchExp(prodBatchNo, prodExpiry),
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
 * Resolves the locked batch & expiry for an invoice line item from Purchase records.
 * When any purchased batch exists for the product, `isLocked` is `true` so the invoice
 * must use the fixed batch number and expiry from Purchase instead of free-text editing.
 */
export function resolveLockedBatchForProduct(
  product: Pick<Product, 'sku' | 'name' | 'category' | 'batchNo' | 'expiryDate' | 'stockQty'>,
  stockBatches: StockBatch[],
  preferredBatchNo?: string
): LockedBatchResolution {
  const options = getAvailableProductBatches(product, stockBatches);
  if (options.length === 0) {
    return {
      batchNo: '',
      expiryDate: '',
      batchExp: '',
      isLocked: false,
      options: [],
    };
  }

  const pref = normalizeBatchNo(preferredBatchNo);
  const chosen = (pref ? options.find((o) => o.batchNo === pref) : undefined) || options[0];

  return {
    batchNo: chosen.batchNo,
    expiryDate: chosen.expiryDate,
    batchExp: chosen.batchExp,
    isLocked: true,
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
