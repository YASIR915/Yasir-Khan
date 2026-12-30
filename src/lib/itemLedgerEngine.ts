import type {
  CCVDocument,
  CCVInvoiceLock,
  DamagedStockEntry,
  DistributionSale,
  Invoice,
  InvoiceItem,
  PharmaReturn,
  Product,
  StockBatch,
} from '../types/erp';
import { splitBatchAndExpiry } from './ccvEngine';

export type ItemLedgerType = 'normal' | 'fake' | 'all';

export interface ItemLedgerOption {
  key: string;
  prodCode: string;
  prodName: string;
  company: string;
  batchCount: number;
  liveStock: number;
  liveBonus: number;
}

export interface ItemLedgerMovementRow {
  id: string;
  isoDate: string;
  displayDate: string;
  sortOrder: number;
  detail: string;
  party: string;
  batch: string;
  expiry: string;
  received: number;
  receivedBonus: number;
  issued: number;
  issuedBonus: number;
  /** Single display value for the BONUS column (+ for received bonus, plain number for issued bonus). */
  bonus: number;
  bonusDirection: 'in' | 'out' | 'none';
  balance: number;
  source: 'distribution' | 'invoice' | 'sales_return' | 'company_return' | 'damage';
  refNo: string;
  ledgerBucket: 'normal' | 'fake';
  ccvId?: string;
  ccvNumber?: string;
}

export interface ItemLedgerBatchSummary {
  batch: string;
  expiry: string;
  closingUnits: number;
  closingBonus: number;
  totalIssued: number;
  totalBonus: number;
  totalReceived: number;
}

export interface ItemLedgerResult {
  itemKey: string;
  prodCode: string;
  prodName: string;
  company: string;
  fromDate: string;
  toDate: string;
  ledgerType: ItemLedgerType;
  ledgerTypeLabel: string;
  openingBalance: number;
  closingBalance: number;
  liveStockTotal: number;
  totalReceived: number;
  totalIssued: number;
  totalBonus: number;
  totalReceivedBonus: number;
  totalIssuedBonus: number;
  rows: ItemLedgerMovementRow[];
  batchSummaries: ItemLedgerBatchSummary[];
  availableBatches: string[];
}

export interface BuildItemLedgerParams {
  itemKey: string;
  fromDate: string;
  toDate: string;
  ledgerType?: ItemLedgerType;
  batchFilter?: string;
  includeBonusInBalance?: boolean;
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  pharmaReturns?: PharmaReturn[];
  damagedStock?: DamagedStockEntry[];
  ccvs?: CCVDocument[];
  ccvInvoiceLocks?: CCVInvoiceLock[];
}

function normalizeText(value?: string | null): string {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function normalizeBatchCode(value?: string | null): string {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function parseToIsoDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    let yy = dmy[3];
    if (yy.length === 2) yy = `20${yy}`;
    return `${yy}-${mm}-${dd}`;
  }
  return '';
}

export function formatLedgerDate(isoOrRaw?: string | null): string {
  const iso = parseToIsoDate(isoOrRaw);
  if (!iso) return String(isoOrRaw || '').trim() || '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function formatExpiryShort(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  return s;
}

export function getLedgerTypeLabel(ledgerType: ItemLedgerType): string {
  if (ledgerType === 'fake') return 'Fake / Med.Rep Ledger';
  if (ledgerType === 'all') return 'All Ledgers';
  return 'Normal Ledger';
}

function buildItemKey(prodCode?: string | null, prodName?: string | null): string {
  const code = normalizeText(prodCode);
  if (code) return `CODE:${code}`;
  const name = normalizeText(prodName);
  return name ? `NAME:${name}` : '';
}

function roundQty(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(2));
}

function matchesItem(
  targetCode: string,
  targetName: string,
  candidateCode?: string | null,
  candidateName?: string | null
): boolean {
  const cCode = normalizeText(candidateCode);
  const cName = normalizeText(candidateName);
  if (targetCode && cCode && targetCode === cCode) return true;
  if (targetName && cName && targetName === cName) return true;
  return false;
}

/**
 * Builds searchable list of items across Products, Stock Batches, Distribution Sales, and Invoices.
 */
export function buildItemLedgerOptions(params: {
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  ccvs?: CCVDocument[];
}): ItemLedgerOption[] {
  const map = new Map<string, ItemLedgerOption>();
  const nameToKey = new Map<string, string>();
  const codeToKey = new Map<string, string>();
  const batchSets = new Map<string, Set<string>>();

  const ensure = (
    prodCode?: string | null,
    prodName?: string | null,
    company?: string | null
  ): ItemLedgerOption | null => {
    const code = String(prodCode || '').trim();
    const name = String(prodName || '').trim();
    const normCode = normalizeText(code);
    const normName = normalizeText(name);
    if (!normCode && !normName) return null;

    let key = (normCode && codeToKey.get(normCode)) || (normName && nameToKey.get(normName)) || '';
    if (!key) {
      key = buildItemKey(code, name);
      const entry: ItemLedgerOption = {
        key,
        prodCode: code,
        prodName: name || code,
        company: String(company || '').trim().toUpperCase(),
        batchCount: 0,
        liveStock: 0,
        liveBonus: 0,
      };
      map.set(key, entry);
      batchSets.set(key, new Set<string>());
    }
    const entry = map.get(key)!;
    if (!entry.prodCode && code) entry.prodCode = code;
    if ((!entry.prodName || entry.prodName === entry.prodCode) && name) entry.prodName = name;
    if (!entry.company && company) entry.company = String(company).trim().toUpperCase();
    if (normCode) codeToKey.set(normCode, key);
    if (normName) nameToKey.set(normName, key);
    return entry;
  };

  params.stockBatches.forEach((b) => {
    const entry = ensure(b.prodCode, b.prodName, b.company);
    if (!entry) return;
    entry.liveStock = roundQty(entry.liveStock + (Number(b.closingUnits) || 0));
    entry.liveBonus = roundQty(entry.liveBonus + (Number(b.closingBonus) || 0));
    const bCode = normalizeBatchCode(splitBatchAndExpiry(b.batchCode, b.expiryDate).batch);
    if (bCode) batchSets.get(entry.key)!.add(bCode);
  });

  params.products.forEach((p) => {
    const entry = ensure(p.sku, p.name, p.category);
    if (!entry) return;
    if (entry.liveStock === 0 && (Number(p.stockQty) || 0) > 0) {
      entry.liveStock = roundQty(Number(p.stockQty) || 0);
    }
    const bCode = normalizeBatchCode(splitBatchAndExpiry(p.batchNo, p.expiryDate).batch);
    if (bCode) batchSets.get(entry.key)!.add(bCode);
  });

  params.distributionSales.forEach((s) => {
    const entry = ensure(s.prodCode, s.prodName, s.company);
    if (!entry) return;
    const bCode = normalizeBatchCode(splitBatchAndExpiry(s.batch).batch);
    if (bCode) batchSets.get(entry.key)!.add(bCode);
  });

  (params.invoices || []).forEach((inv) => {
    if (inv.status === 'void') return;
    const items = params.invoiceItemsById?.[inv.id] || [];
    items.forEach((it) => {
      const entry = ensure(it.sku, it.productName, '');
      if (!entry) return;
      const bCode = normalizeBatchCode(splitBatchAndExpiry(it.batchExp).batch);
      if (bCode) batchSets.get(entry.key)!.add(bCode);
    });
  });

  (params.ccvs || []).forEach((ccv) => {
    if (ccv.status === 'Cancelled') return;
    (ccv.invoices || []).forEach((ref) => {
      (ref.items || []).forEach((line) => {
        const entry = ensure(line.prodCode, line.prodName, line.company);
        if (!entry) return;
        const bCode = normalizeBatchCode(splitBatchAndExpiry(line.batch, line.expiry).batch);
        if (bCode) batchSets.get(entry.key)!.add(bCode);
      });
    });
  });

  return Array.from(map.values())
    .map((e) => ({
      ...e,
      batchCount: batchSets.get(e.key)?.size || 0,
    }))
    .sort((a, b) => a.prodName.localeCompare(b.prodName));
}

/**
 * Generates an Item Ledger for a selected product matching the classic printable
 * Item Ledger format with Batch, Expiry, Received, Issued, Bonus, and running Balance.
 */
export function buildItemLedger(params: BuildItemLedgerParams): ItemLedgerResult {
  const ledgerType: ItemLedgerType = params.ledgerType || 'normal';
  const includeBonusInBalance = params.includeBonusInBalance !== false;
  const fromDate = parseToIsoDate(params.fromDate) || params.fromDate;
  const toDate = parseToIsoDate(params.toDate) || params.toDate;
  const normBatchFilter =
    params.batchFilter && params.batchFilter !== 'ALL'
      ? normalizeBatchCode(params.batchFilter)
      : '';

  // Resolve target item code, name, and company
  const options = buildItemLedgerOptions({
    products: params.products,
    stockBatches: params.stockBatches,
    distributionSales: params.distributionSales,
    invoices: params.invoices,
    invoiceItemsById: params.invoiceItemsById,
    ccvs: params.ccvs,
  });
  const selectedOption =
    options.find((o) => o.key === params.itemKey) ||
    options.find(
      (o) =>
        normalizeText(o.prodCode) === normalizeText(params.itemKey) ||
        normalizeText(o.prodName) === normalizeText(params.itemKey)
    ) ||
    null;

  const targetCode = normalizeText(selectedOption?.prodCode);
  const targetName = normalizeText(selectedOption?.prodName || params.itemKey);
  const displayProdCode = selectedOption?.prodCode || '';
  const displayProdName = selectedOption?.prodName || params.itemKey || '—';
  const displayCompany = selectedOption?.company || '';

  // Matching live stock batches -> expiry lookup map + live closing total
  const matchingStockBatches = params.stockBatches.filter((b) =>
    matchesItem(targetCode, targetName, b.prodCode, b.prodName)
  );
  const batchExpiryMap = new Map<string, string>();
  const batchLiveMap = new Map<
    string,
    { batch: string; expiry: string; closingUnits: number; closingBonus: number }
  >();
  const availableBatchSet = new Set<string>();

  matchingStockBatches.forEach((b) => {
    const split = splitBatchAndExpiry(b.batchCode, b.expiryDate);
    const displayBatch = split.batch || String(b.batchCode || '').trim();
    const normB = normalizeBatchCode(displayBatch);
    const exp = formatExpiryShort(split.expiry || b.expiryDate);
    if (normB) {
      availableBatchSet.add(displayBatch);
      if (exp && !batchExpiryMap.has(normB)) {
        batchExpiryMap.set(normB, exp);
      }
      const prev = batchLiveMap.get(normB) || {
        batch: displayBatch,
        expiry: exp,
        closingUnits: 0,
        closingBonus: 0,
      };
      if (!prev.expiry && exp) prev.expiry = exp;
      prev.closingUnits = roundQty(prev.closingUnits + (Number(b.closingUnits) || 0));
      prev.closingBonus = roundQty(prev.closingBonus + (Number(b.closingBonus) || 0));
      batchLiveMap.set(normB, prev);
    }
  });

  // Fallback product expiry/batch
  const matchingProduct = params.products.find((p) =>
    matchesItem(targetCode, targetName, p.sku, p.name)
  );
  const fallbackProductExp = formatExpiryShort(matchingProduct?.expiryDate);
  const fallbackProductBatch = normalizeBatchCode(
    splitBatchAndExpiry(matchingProduct?.batchNo, matchingProduct?.expiryDate).batch
  );
  if (fallbackProductBatch && fallbackProductExp && !batchExpiryMap.has(fallbackProductBatch)) {
    batchExpiryMap.set(fallbackProductBatch, fallbackProductExp);
  }

  const resolveBatchAndExpiry = (
    rawBatch?: string | null,
    rawExpiry?: string | null
  ): { batch: string; normBatch: string; expiry: string } => {
    const split = splitBatchAndExpiry(rawBatch ?? undefined, rawExpiry ?? undefined);
    const batch = split.batch || String(rawBatch || '').trim() || '';
    const normBatch = normalizeBatchCode(batch);
    let expiry = formatExpiryShort(split.expiry || rawExpiry);
    if (!expiry && normBatch && batchExpiryMap.has(normBatch)) {
      expiry = batchExpiryMap.get(normBatch)!;
    }
    if (!expiry && normBatch && fallbackProductBatch === normBatch && fallbackProductExp) {
      expiry = fallbackProductExp;
    }
    return { batch, normBatch, expiry };
  };

  // Collect all movements across sources
  const rawEvents: Omit<ItemLedgerMovementRow, 'balance'>[] = [];
  const seenSaleFingerprints = new Set<string>();

  const makeSaleFingerprint = (
    invNo: string,
    normBatch: string,
    qty: number,
    bonus: number
  ) => `${normalizeText(invNo)}|${normBatch}|${roundQty(qty)}|${roundQty(bonus)}`;

  // 1. Distribution Sales (normal sales feed)
  if (ledgerType === 'normal' || ledgerType === 'all') {
    params.distributionSales.forEach((s, idx) => {
      if (!matchesItem(targetCode, targetName, s.prodCode, s.prodName)) return;
      const isoDate = parseToIsoDate(s.isoDate || s.date);
      if (!isoDate) return;
      const { batch, normBatch, expiry } = resolveBatchAndExpiry(s.batch);
      if (batch) availableBatchSet.add(batch);

      const qty = Math.max(0, roundQty(Number(s.unit) || 0));
      const bonus = Math.max(0, roundQty(Number(s.bonus) || 0));
      if (qty === 0 && bonus === 0) return;

      const invNo = String(s.invoiceNo || '').trim();
      const fp = makeSaleFingerprint(invNo, normBatch, qty, bonus);
      seenSaleFingerprints.add(fp);

      rawEvents.push({
        id: `dist-${s.id || idx}`,
        isoDate,
        displayDate: formatLedgerDate(isoDate),
        sortOrder: 20,
        detail: invNo ? `Sale invoice# ${invNo}` : 'Sale invoice',
        party: [s.custName, s.custAdd2 || s.custAdd1].filter(Boolean).join(', ').trim() || s.custName || '—',
        batch: batch || '—',
        expiry: expiry || '—',
        received: 0,
        receivedBonus: 0,
        issued: qty,
        issuedBonus: bonus,
        bonus,
        bonusDirection: bonus > 0 ? 'out' : 'none',
        source: 'distribution',
        refNo: invNo,
        ledgerBucket: 'normal',
      });
    });
  }

  // 2. Live ERP Invoices (deduped against Distribution Sales)
  (params.invoices || []).forEach((inv) => {
    if (inv.status === 'void' || inv.status === 'draft') return;
    const isFake = inv.accountOn === 'fake';
    if (ledgerType === 'normal' && isFake) return;
    if (ledgerType === 'fake' && !isFake) return;

    const isoDate = parseToIsoDate(inv.issueDate);
    if (!isoDate) return;
    const items = params.invoiceItemsById?.[inv.id] || [];
    items.forEach((it, idx) => {
      if (!matchesItem(targetCode, targetName, it.sku, it.productName)) return;
      const { batch, normBatch, expiry } = resolveBatchAndExpiry(it.batchExp);
      if (batch) availableBatchSet.add(batch);

      const qty = Math.max(0, roundQty(Number(it.quantity) || 0));
      const bonus = Math.max(0, roundQty(Number(it.bonus) || 0));
      if (qty === 0 && bonus === 0) return;

      const invNo = String(inv.invoiceNumber || '').trim();
      const fp = makeSaleFingerprint(invNo, normBatch, qty, bonus);
      if (!isFake && seenSaleFingerprints.has(fp)) return;
      if (!isFake) seenSaleFingerprints.add(fp);

      rawEvents.push({
        id: `inv-${inv.id}-${it.id || idx}`,
        isoDate,
        displayDate: formatLedgerDate(isoDate),
        sortOrder: 22,
        detail: invNo
          ? isFake
            ? `Fake invoice# ${invNo}`
            : `Sale invoice# ${invNo}`
          : 'Sale invoice',
        party:
          (isFake ? inv.settlementPartyName || inv.customerName : inv.customerName) || '—',
        batch: batch || '—',
        expiry: expiry || '—',
        received: 0,
        receivedBonus: 0,
        issued: qty,
        issuedBonus: bonus,
        bonus,
        bonusDirection: bonus > 0 ? 'out' : 'none',
        source: 'invoice',
        refNo: invNo,
        ledgerBucket: isFake ? 'fake' : 'normal',
      });
    });
  });

  // 3. Approved / Settled Pharma Returns (Sales Return = Received, Company Return = Issued)
  if (ledgerType === 'normal' || ledgerType === 'all') {
    (params.pharmaReturns || []).forEach((ret, idx) => {
      if (ret.status !== 'approved' && ret.status !== 'settled') return;
      if (!matchesItem(targetCode, targetName, ret.prodCode, ret.prodName)) return;
      const isoDate = parseToIsoDate(ret.returnDate);
      if (!isoDate) return;
      const { batch, expiry } = resolveBatchAndExpiry(ret.batchCode, ret.expiryDate);
      if (batch) availableBatchSet.add(batch);

      const qty = Math.max(0, roundQty(Number(ret.verifiedQty ?? ret.qty) || 0));
      if (qty === 0) return;

      const isSalesReturn = ret.returnType === 'sales_return';
      rawEvents.push({
        id: `ret-${ret.id || idx}`,
        isoDate,
        displayDate: formatLedgerDate(isoDate),
        sortOrder: isSalesReturn ? 10 : 30,
        detail: isSalesReturn
          ? `Sales return# ${ret.returnNumber || ''}`.trim()
          : `Company return# ${ret.returnNumber || ''}`.trim(),
        party: ret.partyName || ret.company || '—',
        batch: batch || '—',
        expiry: expiry || '—',
        received: isSalesReturn ? qty : 0,
        receivedBonus: 0,
        issued: isSalesReturn ? 0 : qty,
        issuedBonus: 0,
        bonus: 0,
        bonusDirection: 'none',
        source: isSalesReturn ? 'sales_return' : 'company_return',
        refNo: ret.returnNumber || '',
        ledgerBucket: 'normal',
      });
    });
  }

  // 4. Damaged Stock Entries (Issued / Deducted from saleable stock)
  if (ledgerType === 'normal' || ledgerType === 'all') {
    (params.damagedStock || []).forEach((dmg, idx) => {
      if (!matchesItem(targetCode, targetName, dmg.prodCode, dmg.prodName)) return;
      const isoDate = parseToIsoDate(dmg.damageDate);
      if (!isoDate) return;
      const { batch, expiry } = resolveBatchAndExpiry(dmg.batchCode, dmg.expiryDate);
      if (batch) availableBatchSet.add(batch);

      const qty = Math.max(0, roundQty(Number(dmg.qty) || 0));
      if (qty === 0) return;

      rawEvents.push({
        id: `dmg-${dmg.id || idx}`,
        isoDate,
        displayDate: formatLedgerDate(isoDate),
        sortOrder: 35,
        detail: `Damage# ${dmg.damageNumber || ''}`.trim(),
        party: dmg.transferTo || dmg.company || 'Quarantine / Damage',
        batch: batch || '—',
        expiry: expiry || '—',
        received: 0,
        receivedBonus: 0,
        issued: qty,
        issuedBonus: 0,
        bonus: 0,
        bonusDirection: 'none',
        source: 'damage',
        refNo: dmg.damageNumber || '',
        ledgerBucket: 'normal',
      });
    });
  }

  // Apply optional batch filter consistently to both events and live stock
  const filteredEvents = normBatchFilter
    ? rawEvents.filter((e) => normalizeBatchCode(e.batch) === normBatchFilter)
    : rawEvents;

  filteredEvents.sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate.localeCompare(b.isoDate);
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.refNo.localeCompare(b.refNo);
  });

  // Compute live stock total for exact backwards balance reconciliation
  let liveStockTotal = 0;
  if (matchingStockBatches.length > 0) {
    matchingStockBatches.forEach((b) => {
      const normB = normalizeBatchCode(splitBatchAndExpiry(b.batchCode, b.expiryDate).batch);
      if (normBatchFilter && normB !== normBatchFilter) return;
      liveStockTotal += (Number(b.closingUnits) || 0);
      if (includeBonusInBalance) {
        liveStockTotal += (Number(b.closingBonus) || 0);
      }
    });
  } else if (!normBatchFilter && matchingProduct) {
    liveStockTotal = Number(matchingProduct.stockQty) || 0;
  }
  liveStockTotal = roundQty(liveStockTotal);

  const eventNetDelta = (e: Omit<ItemLedgerMovementRow, 'balance'>): number => {
    const rec = e.received + (includeBonusInBalance ? e.receivedBonus : 0);
    const iss = e.issued + (includeBonusInBalance ? e.issuedBonus : 0);
    return roundQty(rec - iss);
  };

  // Unwind movements after toDate to get closing balance at end of toDate
  const netAfterToDate = filteredEvents
    .filter((e) => toDate && e.isoDate > toDate)
    .reduce((sum, e) => sum + eventNetDelta(e), 0);
  const closingBalance = roundQty(liveStockTotal - netAfterToDate);

  const periodEvents = filteredEvents.filter((e) => {
    if (fromDate && e.isoDate < fromDate) return false;
    if (toDate && e.isoDate > toDate) return false;
    return true;
  });

  const periodNet = periodEvents.reduce((sum, e) => sum + eventNetDelta(e), 0);
  const openingBalance = roundQty(closingBalance - periodNet);

  let running = openingBalance;
  let totalReceived = 0;
  let totalIssued = 0;
  let totalBonus = 0;
  let totalReceivedBonus = 0;
  let totalIssuedBonus = 0;

  // Map invoice number -> active CCV info so every ledger row shows its CCV#
  const invoiceToCcv = new Map<string, { ccvId: string; ccvNumber: string }>();
  (params.ccvInvoiceLocks || []).forEach((lock) => {
    if (lock.ccvStatus === 'Cancelled') return;
    const no = normalizeText(lock.invoiceNo);
    if (no) invoiceToCcv.set(no, { ccvId: lock.ccvId, ccvNumber: lock.ccvNumber });
  });
  (params.ccvs || []).forEach((ccv) => {
    if (ccv.status === 'Cancelled') return;
    (ccv.invoices || []).forEach((ref) => {
      const no = normalizeText(ref.invoiceNo);
      if (no && !invoiceToCcv.has(no)) {
        invoiceToCcv.set(no, { ccvId: ccv.id, ccvNumber: ccv.ccvNumber });
      }
    });
  });

  const rows: ItemLedgerMovementRow[] = periodEvents.map((e) => {
    running = roundQty(running + eventNetDelta(e));
    totalReceived = roundQty(totalReceived + e.received);
    totalIssued = roundQty(totalIssued + e.issued);
    totalBonus = roundQty(totalBonus + e.bonus);
    totalReceivedBonus = roundQty(totalReceivedBonus + e.receivedBonus);
    totalIssuedBonus = roundQty(totalIssuedBonus + e.issuedBonus);
    const ccvHit = e.refNo ? invoiceToCcv.get(normalizeText(e.refNo)) : undefined;
    return {
      ...e,
      balance: running,
      ccvId: ccvHit?.ccvId,
      ccvNumber: ccvHit?.ccvNumber,
    };
  });

  // Build batch-wise summary across live stock batches + period movements
  const summaryMap = new Map<string, ItemLedgerBatchSummary>();
  batchLiveMap.forEach((live, normB) => {
    if (normBatchFilter && normB !== normBatchFilter) return;
    summaryMap.set(normB, {
      batch: live.batch,
      expiry: live.expiry || '—',
      closingUnits: live.closingUnits,
      closingBonus: live.closingBonus,
      totalIssued: 0,
      totalBonus: 0,
      totalReceived: 0,
    });
  });
  rows.forEach((r) => {
    const normB = normalizeBatchCode(r.batch === '—' ? '' : r.batch) || 'UNASSIGNED';
    const prev = summaryMap.get(normB) || {
      batch: r.batch === '—' ? 'No Batch' : r.batch,
      expiry: r.expiry || '—',
      closingUnits: 0,
      closingBonus: 0,
      totalIssued: 0,
      totalBonus: 0,
      totalReceived: 0,
    };
    if (prev.expiry === '—' && r.expiry && r.expiry !== '—') prev.expiry = r.expiry;
    prev.totalIssued = roundQty(prev.totalIssued + r.issued);
    prev.totalBonus = roundQty(prev.totalBonus + r.bonus);
    prev.totalReceived = roundQty(prev.totalReceived + r.received);
    summaryMap.set(normB, prev);
  });

  return {
    itemKey: selectedOption?.key || params.itemKey,
    prodCode: displayProdCode,
    prodName: displayProdName,
    company: displayCompany,
    fromDate,
    toDate,
    ledgerType,
    ledgerTypeLabel: getLedgerTypeLabel(ledgerType),
    openingBalance,
    closingBalance: running,
    liveStockTotal,
    totalReceived,
    totalIssued,
    totalBonus,
    totalReceivedBonus,
    totalIssuedBonus,
    rows,
    batchSummaries: Array.from(summaryMap.values()).sort((a, b) =>
      a.batch.localeCompare(b.batch)
    ),
    availableBatches: Array.from(availableBatchSet).sort(),
  };
}

export interface CcvItemOption {
  key: string;
  prodCode: string;
  prodName: string;
  company: string;
  totalQty: number;
  totalBonus: number;
  partyCount: number;
}

export interface CcvItemDistributionRow {
  id: string;
  displayDate: string;
  isoDate: string;
  invoiceNo: string;
  party: string;
  area: string;
  salesmanName: string;
  prodCode: string;
  prodName: string;
  company: string;
  batch: string;
  expiry: string;
  issued: number;
  bonus: number;
  totalUnits: number;
  amount: number;
}

export interface CcvItemPartySummary {
  party: string;
  area: string;
  invoices: string[];
  batches: string[];
  totalIssued: number;
  totalBonus: number;
  totalUnits: number;
  totalAmount: number;
}

export interface CcvItemDistributionResult {
  ccv: CCVDocument;
  itemKey: string;
  itemLabel: string;
  items: CcvItemOption[];
  availableBatches: string[];
  rows: CcvItemDistributionRow[];
  partySummaries: CcvItemPartySummary[];
  totalIssued: number;
  totalBonus: number;
  totalUnits: number;
  totalAmount: number;
  totalParties: number;
  totalInvoices: number;
}

/**
 * Builds a CCV-scoped Item Ledger showing exactly which party received each item
 * (with Batch, Expiry, Issued Qty, Bonus Qty, and party-wise totals) for a chosen CCV#.
 */
export function buildCcvItemDistribution(params: {
  ccv: CCVDocument;
  itemKey?: string; // 'ALL' or item key/code/name
  batchFilter?: string;
  stockBatches: StockBatch[];
  products?: Product[];
}): CcvItemDistributionResult {
  const { ccv, stockBatches } = params;
  const normItemFilter =
    params.itemKey && params.itemKey !== 'ALL' ? params.itemKey : '';
  const normBatchFilter =
    params.batchFilter && params.batchFilter !== 'ALL'
      ? normalizeBatchCode(params.batchFilter)
      : '';

  // Build quick batch -> expiry lookup from live stock batches (per product & fallback global batch)
  const prodBatchExpiry = new Map<string, string>();
  const globalBatchExpiry = new Map<string, string>();
  stockBatches.forEach((b) => {
    const split = splitBatchAndExpiry(b.batchCode, b.expiryDate);
    const normB = normalizeBatchCode(split.batch || b.batchCode);
    const exp = formatExpiryShort(split.expiry || b.expiryDate);
    if (!normB || !exp) return;
    if (!globalBatchExpiry.has(normB)) globalBatchExpiry.set(normB, exp);
    const codeKey = `${normalizeText(b.prodCode)}|${normB}`;
    const nameKey = `${normalizeText(b.prodName)}|${normB}`;
    if (b.prodCode && !prodBatchExpiry.has(codeKey)) prodBatchExpiry.set(codeKey, exp);
    if (b.prodName && !prodBatchExpiry.has(nameKey)) prodBatchExpiry.set(nameKey, exp);
  });

  const prodFallbackExpiry = new Map<string, { normBatch: string; expiry: string }>();
  (params.products || []).forEach((p) => {
    const split = splitBatchAndExpiry(p.batchNo, p.expiryDate);
    const normB = normalizeBatchCode(split.batch);
    const exp = formatExpiryShort(split.expiry || p.expiryDate);
    if (!exp) return;
    if (p.sku) prodFallbackExpiry.set(normalizeText(p.sku), { normBatch: normB, expiry: exp });
    if (p.name) prodFallbackExpiry.set(normalizeText(p.name), { normBatch: normB, expiry: exp });
  });

  const resolveLineBatchExpiry = (
    prodCode: string,
    prodName: string,
    rawBatch?: string,
    rawExpiry?: string
  ): { batch: string; normBatch: string; expiry: string } => {
    const split = splitBatchAndExpiry(rawBatch, rawExpiry);
    const batch = split.batch || String(rawBatch || '').trim();
    const normBatch = normalizeBatchCode(batch);
    let expiry = formatExpiryShort(split.expiry || rawExpiry);
    if (!expiry && normBatch) {
      expiry =
        prodBatchExpiry.get(`${normalizeText(prodCode)}|${normBatch}`) ||
        prodBatchExpiry.get(`${normalizeText(prodName)}|${normBatch}`) ||
        globalBatchExpiry.get(normBatch) ||
        '';
    }
    if (!expiry && normBatch) {
      const pf =
        prodFallbackExpiry.get(normalizeText(prodCode)) ||
        prodFallbackExpiry.get(normalizeText(prodName));
      if (pf && pf.normBatch === normBatch) expiry = pf.expiry;
    }
    return { batch, normBatch, expiry };
  };

  // First collect all items inside this CCV for the dropdown
  const itemAggMap = new Map<
    string,
    { key: string; prodCode: string; prodName: string; company: string; totalQty: number; totalBonus: number; parties: Set<string> }
  >();
  const allRows: CcvItemDistributionRow[] = [];
  const batchSet = new Set<string>();

  (ccv.invoices || []).forEach((ref, invIdx) => {
    const invDateIso = parseToIsoDate(ref.invoiceDate || ccv.ccvDate) || ccv.ccvDate;
    const partyName = String(ref.custName || ref.custCode || '—').trim();
    const areaName = String(ref.area || ccv.area || '').trim();
    const partyDisplay = areaName && !partyName.toUpperCase().includes(areaName.toUpperCase())
      ? `${partyName}, ${areaName}`
      : partyName;

    (ref.items || []).forEach((line, lineIdx) => {
      const key = buildItemKey(line.prodCode, line.prodName) || `NAME:${normalizeText(line.prodName)}`;
      const qty = Math.max(0, roundQty(Number(line.qty) || 0));
      const bonus = Math.max(0, roundQty(Number(line.bonus) || 0));
      const amount = roundQty(Number(line.amount) || 0);
      if (qty === 0 && bonus === 0) return;

      const { batch, expiry } = resolveLineBatchExpiry(
        line.prodCode,
        line.prodName,
        line.batch,
        line.expiry
      );
      if (batch) batchSet.add(batch);

      const agg = itemAggMap.get(key) || {
        key,
        prodCode: line.prodCode || '',
        prodName: line.prodName || line.prodCode || '—',
        company: String(line.company || '').trim().toUpperCase(),
        totalQty: 0,
        totalBonus: 0,
        parties: new Set<string>(),
      };
      agg.totalQty = roundQty(agg.totalQty + qty);
      agg.totalBonus = roundQty(agg.totalBonus + bonus);
      agg.parties.add(normalizeText(partyName));
      itemAggMap.set(key, agg);

      allRows.push({
        id: `${ccv.id}-${invIdx}-${lineIdx}`,
        isoDate: invDateIso,
        displayDate: formatLedgerDate(invDateIso),
        invoiceNo: String(ref.invoiceNo || '').trim(),
        party: partyDisplay,
        area: areaName,
        salesmanName: String(ref.salesmanName || ccv.salesmanName || '').trim(),
        prodCode: line.prodCode || '',
        prodName: line.prodName || line.prodCode || '—',
        company: String(line.company || '').trim().toUpperCase(),
        batch: batch || '—',
        expiry: expiry || '—',
        issued: qty,
        bonus,
        totalUnits: roundQty(qty + bonus),
        amount,
      });
    });
  });

  const items: CcvItemOption[] = Array.from(itemAggMap.values())
    .map((a) => ({
      key: a.key,
      prodCode: a.prodCode,
      prodName: a.prodName,
      company: a.company,
      totalQty: a.totalQty,
      totalBonus: a.totalBonus,
      partyCount: a.parties.size,
    }))
    .sort((a, b) => a.prodName.localeCompare(b.prodName));

  const selectedItemObj = normItemFilter
    ? items.find(
        (it) =>
          it.key === normItemFilter ||
          normalizeText(it.prodCode) === normalizeText(normItemFilter) ||
          normalizeText(it.prodName) === normalizeText(normItemFilter)
      )
    : undefined;

  const targetCode = normalizeText(selectedItemObj?.prodCode);
  const targetName = normalizeText(selectedItemObj?.prodName || normItemFilter);

  const filteredRows = allRows.filter((row) => {
    if (normItemFilter && !matchesItem(targetCode, targetName, row.prodCode, row.prodName)) {
      return false;
    }
    if (normBatchFilter && normalizeBatchCode(row.batch) !== normBatchFilter) {
      return false;
    }
    return true;
  });

  filteredRows.sort((a, b) => {
    if (a.prodName !== b.prodName) return a.prodName.localeCompare(b.prodName);
    if (a.party !== b.party) return a.party.localeCompare(b.party);
    return a.invoiceNo.localeCompare(b.invoiceNo);
  });

  const partyMap = new Map<
    string,
    {
      party: string;
      area: string;
      invoices: Set<string>;
      batches: Set<string>;
      totalIssued: number;
      totalBonus: number;
      totalUnits: number;
      totalAmount: number;
    }
  >();
  const uniqueInvoices = new Set<string>();
  let totalIssued = 0;
  let totalBonus = 0;
  let totalUnits = 0;
  let totalAmount = 0;

  filteredRows.forEach((r) => {
    totalIssued = roundQty(totalIssued + r.issued);
    totalBonus = roundQty(totalBonus + r.bonus);
    totalUnits = roundQty(totalUnits + r.totalUnits);
    totalAmount = roundQty(totalAmount + r.amount);
    if (r.invoiceNo) uniqueInvoices.add(r.invoiceNo);

    const pKey = normalizeText(r.party);
    const prev = partyMap.get(pKey) || {
      party: r.party,
      area: r.area,
      invoices: new Set<string>(),
      batches: new Set<string>(),
      totalIssued: 0,
      totalBonus: 0,
      totalUnits: 0,
      totalAmount: 0,
    };
    if (r.invoiceNo) prev.invoices.add(r.invoiceNo);
    if (r.batch && r.batch !== '—') {
      prev.batches.add(r.expiry && r.expiry !== '—' ? `${r.batch} (Exp: ${r.expiry})` : r.batch);
    }
    prev.totalIssued = roundQty(prev.totalIssued + r.issued);
    prev.totalBonus = roundQty(prev.totalBonus + r.bonus);
    prev.totalUnits = roundQty(prev.totalUnits + r.totalUnits);
    prev.totalAmount = roundQty(prev.totalAmount + r.amount);
    partyMap.set(pKey, prev);
  });

  const partySummaries: CcvItemPartySummary[] = Array.from(partyMap.values())
    .map((p) => ({
      party: p.party,
      area: p.area,
      invoices: Array.from(p.invoices).sort(),
      batches: Array.from(p.batches).sort(),
      totalIssued: p.totalIssued,
      totalBonus: p.totalBonus,
      totalUnits: p.totalUnits,
      totalAmount: p.totalAmount,
    }))
    .sort((a, b) => b.totalUnits - a.totalUnits);

  return {
    ccv,
    itemKey: selectedItemObj?.key || (normItemFilter ? normItemFilter : 'ALL'),
    itemLabel: selectedItemObj
      ? `${selectedItemObj.prodName}${selectedItemObj.prodCode ? ` (${selectedItemObj.prodCode})` : ''}`
      : 'ALL ITEMS IN CCV',
    items,
    availableBatches: Array.from(batchSet).sort(),
    rows: filteredRows,
    partySummaries,
    totalIssued,
    totalBonus,
    totalUnits,
    totalAmount,
    totalParties: partySummaries.length,
    totalInvoices: uniqueInvoices.size,
  };
}
