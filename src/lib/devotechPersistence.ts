import type { DistributionSale, Invoice, InvoiceItem } from '../types/erp';
import type { ErpBackupDataset } from './backupService';

export interface DevotechImportMeta {
  importedAt: string;
  sourceFiles: string[];
  applyMode: 'merge' | 'replace';
  replaceAll?: boolean;
  replacedModules: {
    banks?: boolean;
    customers?: boolean;
    cashbook?: boolean;
    sales?: boolean;
    salesmanCredit?: boolean;
    medRepCredit?: boolean;
    purchases?: boolean;
    inventory?: boolean;
    journalVouchers?: boolean;
  };
  unmappedTables?: Array<{
    table: string;
    rowCount: number;
    suggestedFeature: string;
  }>;
}

/**
 * Keeps only records created/updated strictly after the Devotech takeover timestamp
 * (used for non-Devotech modules when replaceAll/Portal Mode is enabled).
 */
export function filterPostImportItems<T>(items: T[] | undefined, importedAtIso?: string): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (!importedAtIso) return items;
  const importedAtMs = Date.parse(importedAtIso);
  if (!Number.isFinite(importedAtMs) || importedAtMs <= 0) return items;
  return items.filter((item) => getRecordTimestampMs(item) > importedAtMs);
}

function getRecordTimestampMs(rec: unknown): number {
  if (!rec || typeof rec !== 'object') return 0;
  const obj = rec as { updatedAt?: unknown; createdAt?: unknown };
  const raw = obj.updatedAt ?? obj.createdAt;
  if (!raw) return 0;
  if (typeof raw === 'string') {
    const t = Date.parse(raw);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'object' && 'toDate' in raw && typeof (raw as { toDate: () => Date }).toDate === 'function') {
    const t = (raw as { toDate: () => Date }).toDate().getTime();
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

/**
 * Merges a live Firestore (or partial server) collection with a persisted Devotech snapshot
 * so imported records survive reloads/syncs while live post-import edits/additions stay on top.
 */
export function mergeCollectionWithSnapshot<T extends { id: string }>(
  liveItems: T[] | undefined,
  snapshotItems: T[] | undefined,
  importedAtMs: number,
  isReplaced: boolean
): T[] {
  const live = Array.isArray(liveItems) ? liveItems : [];
  const snap = Array.isArray(snapshotItems) ? snapshotItems : [];
  if (snap.length === 0 && !isReplaced) return live;

  const byId = new Map<string, T>();
  for (const item of snap) {
    if (item && item.id) byId.set(item.id, item);
  }

  for (const item of live) {
    if (!item || !item.id) continue;
    const existing = byId.get(item.id);
    if (isReplaced) {
      // In replace mode, keep snapshot intact and only overlay live records created/updated AFTER import.
      const ts = getRecordTimestampMs(item);
      if (ts > importedAtMs) {
        byId.set(item.id, item);
      } else if (existing && ts > getRecordTimestampMs(existing)) {
        byId.set(item.id, item);
      }
      continue;
    }

    if (!existing) {
      byId.set(item.id, item);
    } else if (getRecordTimestampMs(item) >= getRecordTimestampMs(existing)) {
      byId.set(item.id, item);
    }
  }

  return Array.from(byId.values());
}

/**
 * Merges an entire ErpBackupDataset loaded from Firestore with a persisted Devotech snapshot
 * so every module (invoices, receipts, cashbook, banks, customers, salesmen, stock, returns) stays visible.
 */
export function mergeDatasetWithDevotechSnapshot(
  liveDataset: ErpBackupDataset,
  snapshotDataset: ErpBackupDataset | null | undefined
): ErpBackupDataset {
  if (!snapshotDataset || !snapshotDataset.devotechMeta?.importedAt) {
    return liveDataset;
  }

  const meta = snapshotDataset.devotechMeta;
  const importedAtMs = Date.parse(meta.importedAt) || 0;
  const replaceAll = Boolean(meta.replaceAll);
  const rep = meta.applyMode === 'replace' ? meta.replacedModules || {} : {};

  const salesReplaced = replaceAll || Boolean(rep.sales);
  const custReplaced = replaceAll || Boolean(rep.customers);
  const cashReplaced = replaceAll || Boolean(rep.cashbook);
  const bankReplaced = replaceAll || Boolean(rep.banks);
  const purchReplaced = replaceAll || Boolean(rep.purchases);
  const invReplaced = replaceAll || Boolean(rep.inventory);
  const smReplaced = replaceAll || Boolean(rep.salesmanCredit);
  const mrReplaced = replaceAll || Boolean(rep.medRepCredit);

  const pickPortalCollection = <T extends { id: string }>(
    liveItems: T[] | undefined,
    snapItems: T[] | undefined
  ): T[] => {
    if (!replaceAll) {
      return Array.isArray(liveItems) ? liveItems : Array.isArray(snapItems) ? snapItems : [];
    }
    return mergeCollectionWithSnapshot(liveItems, snapItems, importedAtMs, true);
  };

  return {
    ...liveDataset,
    devotechMeta: meta,
    banks: mergeCollectionWithSnapshot(liveDataset.banks, snapshotDataset.banks, importedAtMs, bankReplaced),
    customers: mergeCollectionWithSnapshot(liveDataset.customers, snapshotDataset.customers, importedAtMs, custReplaced),
    vendors: mergeCollectionWithSnapshot(liveDataset.vendors, snapshotDataset.vendors, importedAtMs, purchReplaced),
    purchaseOrders: mergeCollectionWithSnapshot(
      liveDataset.purchaseOrders,
      snapshotDataset.purchaseOrders,
      importedAtMs,
      purchReplaced
    ),
    products: mergeCollectionWithSnapshot(liveDataset.products, snapshotDataset.products, importedAtMs, invReplaced),
    itemRates: mergeCollectionWithSnapshot(liveDataset.itemRates, snapshotDataset.itemRates, importedAtMs, invReplaced),
    stockBatches: mergeCollectionWithSnapshot(
      liveDataset.stockBatches,
      snapshotDataset.stockBatches,
      importedAtMs,
      invReplaced
    ),
    invoices: mergeCollectionWithSnapshot(liveDataset.invoices, snapshotDataset.invoices, importedAtMs, salesReplaced),
    distributionSales: mergeCollectionWithSnapshot(
      liveDataset.distributionSales,
      snapshotDataset.distributionSales,
      importedAtMs,
      salesReplaced
    ),
    pharmaReturns: mergeCollectionWithSnapshot(
      liveDataset.pharmaReturns,
      snapshotDataset.pharmaReturns,
      importedAtMs,
      salesReplaced
    ),
    cashBookEntries: mergeCollectionWithSnapshot(
      liveDataset.cashBookEntries,
      snapshotDataset.cashBookEntries,
      importedAtMs,
      cashReplaced
    ),
    expenses: mergeCollectionWithSnapshot(liveDataset.expenses, snapshotDataset.expenses, importedAtMs, cashReplaced),
    recoveryVouchers: mergeCollectionWithSnapshot(
      liveDataset.recoveryVouchers,
      snapshotDataset.recoveryVouchers,
      importedAtMs,
      cashReplaced
    ),
    salesmen: mergeCollectionWithSnapshot(liveDataset.salesmen, snapshotDataset.salesmen, importedAtMs, smReplaced),
    salesReps: mergeCollectionWithSnapshot(
      liveDataset.salesReps,
      snapshotDataset.salesReps,
      importedAtMs,
      smReplaced && mrReplaced
    ),
    partyLedgerNotes: mergeCollectionWithSnapshot(
      liveDataset.partyLedgerNotes,
      snapshotDataset.partyLedgerNotes,
      importedAtMs,
      replaceAll || (custReplaced && salesReplaced)
    ),
    customerTargets: replaceAll
      ? filterPostImportItems(liveDataset.customerTargets, meta.importedAt)
      : liveDataset.customerTargets,
    investments: replaceAll
      ? filterPostImportItems(liveDataset.investments, meta.importedAt)
      : liveDataset.investments,
    salesRepTargets: replaceAll
      ? filterPostImportItems(liveDataset.salesRepTargets, meta.importedAt)
      : liveDataset.salesRepTargets,
    bookerOrders: pickPortalCollection(liveDataset.bookerOrders, snapshotDataset.bookerOrders),
    attendanceLogs: pickPortalCollection(liveDataset.attendanceLogs, snapshotDataset.attendanceLogs),
    repLocations: pickPortalCollection(liveDataset.repLocations, snapshotDataset.repLocations),
    salarySlips: pickPortalCollection(liveDataset.salarySlips, snapshotDataset.salarySlips),
    ccvs: pickPortalCollection(liveDataset.ccvs, snapshotDataset.ccvs),
    ccvInvoiceLocks: replaceAll
      ? filterPostImportItems(liveDataset.ccvInvoiceLocks, meta.importedAt)
      : liveDataset.ccvInvoiceLocks,
    ccvNotifications: pickPortalCollection(liveDataset.ccvNotifications, snapshotDataset.ccvNotifications),
    warehouseReceipts: pickPortalCollection(liveDataset.warehouseReceipts, snapshotDataset.warehouseReceipts),
  };
}

export function isDevotechInvoiceId(invoiceId: string | undefined | null): boolean {
  return typeof invoiceId === 'string' && invoiceId.startsWith('devo_inv_');
}

/**
 * Reconstructs InvoiceItem[] line items from imported distributionSales rows when an invoice
 * does not have a Firestore subcollection `invoices/{id}/items` (e.g. Devotech SQL imports).
 */
export function synthesizeInvoiceItemsFromDistributionSales(
  invoice: Invoice,
  distributionSales: DistributionSale[]
): InvoiceItem[] {
  if (!invoice || !Array.isArray(distributionSales) || distributionSales.length === 0) {
    return [];
  }

  let rows: DistributionSale[] = [];

  // 1. Exact Devotech saleId match: devo_inv_<saleId> -> devo_sl_<saleId>_<sno>
  const saleIdMatch = /^devo_inv_(\d+)$/.exec(String(invoice.id || '').trim());
  if (saleIdMatch) {
    const prefix = `devo_sl_${saleIdMatch[1]}_`;
    rows = distributionSales.filter((row) => String(row.id || '').startsWith(prefix));
  }

  // 2. Fallback: match by invoiceNo (+ isoDate when available)
  if (rows.length === 0) {
    const invNo = String(invoice.invoiceNumber || '').trim();
    const invIso = String(invoice.issueDate || '').trim();
    if (!invNo) return [];

    const exactMatches = distributionSales.filter((row) => {
      if (String(row.invoiceNo || '').trim() !== invNo) return false;
      if (invIso && row.isoDate && row.isoDate !== invIso) return false;
      return true;
    });

    rows =
      exactMatches.length > 0
        ? exactMatches
        : distributionSales.filter((row) => String(row.invoiceNo || '').trim() === invNo);
  }

  // Preserve original Devotech line order using trailing _<sno> when present
  const ordered = [...rows].sort((a, b) => {
    const ma = /_(\d+)$/.exec(String(a.id || ''));
    const mb = /_(\d+)$/.exec(String(b.id || ''));
    if (ma && mb) return Number(ma[1]) - Number(mb[1]);
    return 0;
  });

  return ordered.map((row, idx) => {
    const qty = Number(row.unit) || 0;
    const bonus = Number(row.bonus) || 0;
    const priceVal = Number(row.price) || 0;
    const tpVal = Number(row.tradePrice) || 0;
    // Verified on 1,033/1,034 real Devotech rows where price !== tradePrice: row.price is the billed unit price
    const unitPrice = priceVal > 0 ? priceVal : tpVal;
    const mrp = tpVal > 0 ? tpVal : unitPrice;
    const discountAmount = Number(row.discount) || 0;
    const lineTotal = Number(row.netValue) || Math.max(0, Math.round((qty * unitPrice - discountAmount) * 100) / 100);
    return {
      id: row.id || `${invoice.id}_line_${idx + 1}`,
      productId: `devo_prod_${row.prodCode}`,
      sku: row.prodCode || `ITM-${idx + 1}`,
      productName: row.prodName || `Item ${idx + 1}`,
      batchExp: row.batch || undefined,
      quantity: qty,
      bonus,
      mrp,
      unitPrice,
      grossAmount: Math.round(qty * unitPrice * 100) / 100,
      discountAmount,
      lineTotal,
      createdAt: row.createdAt || invoice.createdAt,
      updatedAt: row.updatedAt || invoice.updatedAt,
    };
  });
}
