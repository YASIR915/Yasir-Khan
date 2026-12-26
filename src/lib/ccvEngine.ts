import { PRINCIPAL_COMPANIES } from '../types/erp.ts';
import type {
  AvailabilityDocument,
  CCVAuditEntry,
  CCVDocument,
  CCVInvoiceItemLine,
  CCVInvoiceLock,
  CCVInvoiceRef,
  CCVPermissionKey,
  CCVPickCheckStage,
  CCVPickChecklistState,
  CCVPrintStats,
  CCVStatus,
  Customer,
  DistributionSale,
  Invoice,
  InvoiceItem,
  ItemNetRate,
  Product,
  StockBatch,
  UserRole,
} from '../types/erp.ts';
import { hasCcvPermission } from './rbac.ts';
import { getRemainingAvailabilityItems, isAvailabilityCcvEligible } from './availabilityEngine.ts';

export const CCV_STATUS_ORDER: CCVStatus[] = [
  'Draft',
  'Generated',
  'Sent to Warehouse',
  'Received',
  'Picking',
  'Ready',
  'Handed Over',
  'Cancelled',
];

export const CCV_PENDING_HANDOVER_STATUSES: ReadonlySet<CCVStatus> = new Set<CCVStatus>([
  'Generated',
  'Sent to Warehouse',
  'Received',
  'Picking',
  'Ready',
]);

export function formatCcvNumber(year: number, sequence: number): string {
  const safeYear = Number.isFinite(year) && year >= 2000 ? Math.floor(year) : new Date().getFullYear();
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `CCV-${safeYear}-${String(safeSeq).padStart(5, '0')}`;
}

function stableShortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
}

/**
 * Deterministic Firestore-safe document ID for `/ccvInvoiceLocks/{lockId}`.
 * Guaranteed to match `^[a-zA-Z0-9_-]{1,120}$`.
 */
export function makeCcvLockDocId(invoiceKey: string): string {
  const normalized = (invoiceKey || '').trim().toUpperCase();
  const sanitized = normalized.replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'INV';
  const suffix = stableShortHash(normalized);
  const head = sanitized.slice(0, 96);
  return `lock_${head}_${suffix}`;
}

function normCode(value?: string): string {
  return (value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function resolveItemCompany(
  sku: string,
  productName: string,
  itemRates: ItemNetRate[] = [],
  products: Product[] = []
): string {
  const targetCode = normCode(sku);
  const targetName = (productName || '').trim().toUpperCase();

  if (targetCode) {
    const rateMatch = itemRates.find((r) => normCode(r.prodCode) === targetCode && r.company);
    if (rateMatch?.company) return rateMatch.company.trim().toUpperCase();
    const prodMatch = products.find((p) => normCode(p.sku) === targetCode && p.category);
    if (prodMatch?.category) return prodMatch.category.trim().toUpperCase();
  }

  if (targetName) {
    const rateByName = itemRates.find(
      (r) => (r.prodName || '').trim().toUpperCase() === targetName && r.company
    );
    if (rateByName?.company) return rateByName.company.trim().toUpperCase();
    const prodByName = products.find(
      (p) => (p.name || '').trim().toUpperCase() === targetName && p.category
    );
    if (prodByName?.category) return prodByName.category.trim().toUpperCase();
  }

  return 'GENERAL';
}

function extractAreaFromCustomer(cust?: Customer, fallbackAdd1?: string, fallbackAdd2?: string): string {
  const fromFallback = (fallbackAdd1 || '').trim() || (fallbackAdd2 || '').trim();
  if (fromFallback) return fromFallback;
  if (cust?.address) return cust.address.trim();
  return 'Unassigned Area';
}

export interface BuildEligibleInvoicesParams {
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  availabilities?: AvailabilityDocument[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  itemRates?: ItemNetRate[];
  products?: Product[];
  customers?: Customer[];
  activeLocks?: CCVInvoiceLock[];
  ccvs?: CCVDocument[];
  editingCcvId?: string;
}

export interface BuildEligibleInvoicesResult {
  allInvoices: CCVInvoiceRef[];
  eligibleInvoices: CCVInvoiceRef[];
  assignedByInvoiceKey: Record<string, { ccvId: string; ccvNumber: string; ccvStatus: CCVStatus }>;
}

export function buildCcvInvoicePool(params: BuildEligibleInvoicesParams): BuildEligibleInvoicesResult {
  const {
    distributionSales,
    invoices = [],
    availabilities = [],
    invoiceItemsById = {},
    itemRates = [],
    products = [],
    customers = [],
    activeLocks = [],
    ccvs = [],
    editingCcvId,
  } = params;

  const customerByCode = new Map<string, Customer>();
  const customerById = new Map<string, Customer>();
  for (const c of customers) {
    customerById.set(c.id, c);
    if (c.custCode) {
      customerByCode.set(c.custCode.trim().toUpperCase(), c);
    }
  }

  // Track active assignments from both DB locks and non-cancelled CCV documents
  const assignedByInvoiceKey: Record<string, { ccvId: string; ccvNumber: string; ccvStatus: CCVStatus }> = {};

  for (const lock of activeLocks) {
    if (lock.ccvStatus === 'Cancelled') continue;
    if (editingCcvId && lock.ccvId === editingCcvId) continue;
    assignedByInvoiceKey[lock.invoiceKey] = {
      ccvId: lock.ccvId,
      ccvNumber: lock.ccvNumber,
      ccvStatus: lock.ccvStatus,
    };
  }

  for (const ccv of ccvs) {
    if (ccv.status === 'Cancelled') continue;
    if (editingCcvId && ccv.id === editingCcvId) continue;
    for (const inv of ccv.invoices || []) {
      assignedByInvoiceKey[inv.invoiceKey] = {
        ccvId: ccv.id,
        ccvNumber: ccv.ccvNumber,
        ccvStatus: ccv.status,
      };
    }
  }

  const allInvoices: CCVInvoiceRef[] = [];
  const seenKeys = new Set<string>();
  const manualInvoiceNos = new Set<string>();

  // 1. Native manual Invoices (Admin invoices collection)
  for (const inv of invoices) {
    if (inv.status === 'void' || inv.status === 'draft') continue;
    const invoiceKey = `inv:${inv.id}`;
    const lockId = makeCcvLockDocId(invoiceKey);
    const cust = customerById.get(inv.customerId) || (inv.partyCode ? customerByCode.get(inv.partyCode.trim().toUpperCase()) : undefined);
    const rawItems = invoiceItemsById[inv.id] || [];
    const lines: CCVInvoiceItemLine[] = rawItems.map((line) => ({
      prodCode: (line.sku || '').trim() || line.productId,
      prodName: (line.productName || line.sku || 'Item').trim(),
      company: resolveItemCompany(line.sku || '', line.productName || '', itemRates, products),
      qty: Number(line.quantity) || 0,
      bonus: Number(line.bonus) || 0,
      amount: Number(line.lineTotal) || 0,
      batch: line.batchExp,
    }));

    // Only treat native invoice.ccv as assigned if it points to a real active CCV document
    if (inv.ccv && inv.ccv.trim() && !assignedByInvoiceKey[invoiceKey]) {
      const matchingCcv = ccvs.find((c) => c.ccvNumber === inv.ccv?.trim());
      if (matchingCcv && matchingCcv.status !== 'Cancelled' && matchingCcv.id !== editingCcvId) {
        assignedByInvoiceKey[invoiceKey] = {
          ccvId: matchingCcv.id,
          ccvNumber: matchingCcv.ccvNumber,
          ccvStatus: matchingCcv.status,
        };
      }
    }

    const ref: CCVInvoiceRef = {
      invoiceKey,
      lockId,
      source: 'manual_invoice',
      invoiceId: inv.id,
      invoiceNo: inv.invoiceNumber.trim(),
      invoiceDate: (inv.issueDate || '').slice(0, 10),
      custCode: (inv.partyCode || cust?.custCode || inv.customerId).trim(),
      custName: (inv.settlementPartyName || inv.customerName || 'Party').trim(),
      area: extractAreaFromCustomer(cust, inv.partyAddress),
      salesmanName: (inv.salesmanName || inv.bookerName || 'Unassigned').trim(),
      amount: Number(inv.totalAmount) || 0,
      items: lines,
    };

    seenKeys.add(invoiceKey);
    if (ref.invoiceNo) manualInvoiceNos.add(ref.invoiceNo.toUpperCase());
    allInvoices.push(ref);
  }

  // 1b. Pending / Partial Availability (Handcarry) documents — labeled Availability (Pending)
  for (const avail of availabilities) {
    if (!isAvailabilityCcvEligible(avail)) continue;
    const invoiceKey = `avail:${avail.id}`;
    const lockId = makeCcvLockDocId(invoiceKey);
    const cust =
      customerById.get(avail.customerId) ||
      (avail.partyCode ? customerByCode.get(avail.partyCode.trim().toUpperCase()) : undefined);
    const remLines = getRemainingAvailabilityItems(avail).filter((l) => l.remainingQty > 0);
    const lines: CCVInvoiceItemLine[] = remLines.map((line) => ({
      prodCode: (line.sku || '').trim() || line.productId,
      prodName: (line.productName || line.sku || 'Item').trim(),
      company: resolveItemCompany(line.sku || '', line.productName || '', itemRates, products),
      qty: Number(line.remainingQty) || 0,
      bonus: Number(line.bonus) || 0,
      amount: Number(line.remainingAmount) || 0,
      batch: line.batchExp,
    }));

    if (avail.ccv && avail.ccv.trim() && !assignedByInvoiceKey[invoiceKey]) {
      const matchingCcv = ccvs.find((c) => c.ccvNumber === avail.ccv?.trim());
      if (matchingCcv && matchingCcv.status !== 'Cancelled' && matchingCcv.id !== editingCcvId) {
        assignedByInvoiceKey[invoiceKey] = {
          ccvId: matchingCcv.id,
          ccvNumber: matchingCcv.ccvNumber,
          ccvStatus: matchingCcv.status,
        };
      }
    }

    const pendingAmount = lines.reduce((sum, l) => sum + l.amount, 0);
    const ref: CCVInvoiceRef = {
      invoiceKey,
      lockId,
      source: 'availability',
      docLabel: 'Availability',
      isPending: true,
      invoiceId: avail.id,
      invoiceNo: avail.availNumber.trim(),
      invoiceDate: (avail.issueDate || '').slice(0, 10),
      custCode: (avail.partyCode || cust?.custCode || avail.customerId).trim(),
      custName: (avail.settlementPartyName || avail.customerName || 'Party').trim(),
      area: extractAreaFromCustomer(cust, avail.partyAddress),
      salesmanName: (avail.salesmanName || avail.bookerName || 'Unassigned').trim(),
      amount: Number((pendingAmount > 0 ? pendingAmount : avail.totalAmount || 0).toFixed(2)),
      items: lines,
    };

    seenKeys.add(invoiceKey);
    allInvoices.push(ref);
  }

  // 2. Distribution Sales grouped by invoiceNo + custCode
  const distGroups = new Map<
    string,
    {
      invoiceNo: string;
      invoiceDate: string;
      custCode: string;
      custName: string;
      custAdd1: string;
      custAdd2: string;
      salesmanName: string;
      amount: number;
      itemsMap: Map<string, CCVInvoiceItemLine>;
    }
  >();

  for (const row of distributionSales) {
    const invNo = (row.invoiceNo || '').trim();
    if (!invNo) continue;
    if (manualInvoiceNos.has(invNo.toUpperCase())) continue; // Avoid double-counting identical manual invoice numbers

    const custCode = (row.custCode || row.custName || 'WALKIN').trim();
    const groupKey = `dist:${invNo.toUpperCase()}__${custCode.toUpperCase()}`;

    let group = distGroups.get(groupKey);
    if (!group) {
      group = {
        invoiceNo: invNo,
        invoiceDate: (row.isoDate || row.date || '').slice(0, 10),
        custCode,
        custName: (row.custName || custCode).trim(),
        custAdd1: (row.custAdd1 || '').trim(),
        custAdd2: (row.custAdd2 || '').trim(),
        salesmanName: (row.bookerName || row.bookerCode || 'Unassigned').trim(),
        amount: 0,
        itemsMap: new Map<string, CCVInvoiceItemLine>(),
      };
      distGroups.set(groupKey, group);
    }

    const rowAmount = Number(row.netValue) || 0;
    const rowQty = Number(row.unit) || 0;
    const rowBonus = Number(row.bonus) || 0;
    group.amount += rowAmount;

    const company =
      (row.company || '').trim().toUpperCase() ||
      resolveItemCompany(row.prodCode || '', row.prodName || '', itemRates, products);
    const prodCode = (row.prodCode || '').trim() || (row.prodName || 'ITEM').trim();
    const prodName = (row.prodName || row.prodCode || 'Unnamed Item').trim();
    const itemKey = `${company}::${prodName.toUpperCase()}::${prodCode.toUpperCase()}`;

    const existingLine = group.itemsMap.get(itemKey);
    if (existingLine) {
      existingLine.qty += rowQty;
      existingLine.bonus += rowBonus;
      existingLine.amount += rowAmount;
    } else {
      group.itemsMap.set(itemKey, {
        prodCode,
        prodName,
        company,
        qty: rowQty,
        bonus: rowBonus,
        amount: rowAmount,
        batch: row.batch,
      });
    }
  }

  for (const [invoiceKey, group] of distGroups.entries()) {
    if (seenKeys.has(invoiceKey)) continue;
    const items = Array.from(group.itemsMap.values());
    const totalQty = items.reduce((s, x) => s + x.qty, 0);
    // Exclude pure credit-note / zero-outbound returns when net units and net value are negative
    if (totalQty <= 0 && group.amount <= 0) continue;

    const cust = customerByCode.get(group.custCode.toUpperCase());
    allInvoices.push({
      invoiceKey,
      lockId: makeCcvLockDocId(invoiceKey),
      source: 'distribution',
      invoiceNo: group.invoiceNo,
      invoiceDate: group.invoiceDate,
      custCode: group.custCode,
      custName: group.custName,
      area: extractAreaFromCustomer(cust, group.custAdd1, group.custAdd2),
      salesmanName: group.salesmanName,
      amount: Number(group.amount.toFixed(2)),
      items,
    });
  }

  allInvoices.sort((a, b) => {
    const dateCmp = (b.invoiceDate || '').localeCompare(a.invoiceDate || '');
    if (dateCmp !== 0) return dateCmp;
    return compareInvoiceNumbers(a.invoiceNo, b.invoiceNo);
  });

  const eligibleInvoices = allInvoices.filter((inv) => !assignedByInvoiceKey[inv.invoiceKey]);

  return {
    allInvoices,
    eligibleInvoices,
    assignedByInvoiceKey,
  };
}

export function compareInvoiceNumbers(a: string, b: string): number {
  const cleanA = (a || '').trim();
  const cleanB = (b || '').trim();
  const numA = /^\d+$/.test(cleanA) ? Number(cleanA) : null;
  const numB = /^\d+$/.test(cleanB) ? Number(cleanB) : null;
  if (numA !== null && numB !== null) return numA - numB;

  const tailA = cleanA.match(/(\d+)$/);
  const tailB = cleanB.match(/(\d+)$/);
  const prefixA = tailA ? cleanA.slice(0, tailA.index) : cleanA;
  const prefixB = tailB ? cleanB.slice(0, tailB.index) : cleanB;
  if (tailA && tailB && prefixA.toUpperCase() === prefixB.toUpperCase()) {
    return Number(tailA[1]) - Number(tailB[1]);
  }
  return cleanA.localeCompare(cleanB, 'en', { numeric: true, sensitivity: 'base' });
}

export interface CCVInvoiceFilterOptions {
  salesman?: string;
  area?: string;
  dateFrom?: string;
  dateTo?: string;
  invoiceRangeFrom?: string;
  invoiceRangeTo?: string;
  invoiceNumbersManual?: string;
  search?: string;
}

export function filterEligibleCcvInvoices(
  invoices: CCVInvoiceRef[],
  filters: CCVInvoiceFilterOptions
): CCVInvoiceRef[] {
  const salesmanFilter = (filters.salesman || '').trim().toLowerCase();
  const areaFilter = (filters.area || '').trim().toLowerCase();
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();
  const rangeFrom = (filters.invoiceRangeFrom || '').trim();
  const rangeTo = (filters.invoiceRangeTo || '').trim();
  const search = (filters.search || '').trim().toLowerCase();

  const manualTokens = (filters.invoiceNumbersManual || '')
    .split(/[\s,;]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  return invoices.filter((inv) => {
    if (salesmanFilter && salesmanFilter !== 'all') {
      if (inv.salesmanName.toLowerCase() !== salesmanFilter) return false;
    }
    if (areaFilter && areaFilter !== 'all') {
      if (!inv.area.toLowerCase().includes(areaFilter)) return false;
    }
    if (dateFrom && inv.invoiceDate && inv.invoiceDate < dateFrom) return false;
    if (dateTo && inv.invoiceDate && inv.invoiceDate > dateTo) return false;

    if (rangeFrom && compareInvoiceNumbers(inv.invoiceNo, rangeFrom) < 0) return false;
    if (rangeTo && compareInvoiceNumbers(inv.invoiceNo, rangeTo) > 0) return false;

    if (manualTokens.length > 0) {
      const invLower = inv.invoiceNo.toLowerCase();
      if (!manualTokens.some((tok) => invLower === tok || invLower.includes(tok))) {
        return false;
      }
    }

    if (search) {
      const hay = `${inv.invoiceNo} ${inv.custCode} ${inv.custName} ${inv.area} ${inv.salesmanName}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }

    return true;
  });
}

/**
 * Enforces the strict rule: ONE INVOICE = ONE ACTIVE CCV.
 * Checks both duplicate entries in the payload and active DB locks / active CCVs.
 */
export function assertNoDuplicateLockedInvoices(
  selectedInvoices: CCVInvoiceRef[],
  activeLocks: CCVInvoiceLock[],
  existingCcvs: CCVDocument[],
  excludeCcvId?: string
): void {
  if (!selectedInvoices || selectedInvoices.length === 0) {
    throw new Error('Select at least one unassigned invoice before saving a CCV.');
  }

  const seenInSelection = new Set<string>();
  for (const inv of selectedInvoices) {
    if (seenInSelection.has(inv.invoiceKey)) {
      throw new Error(`Duplicate invoice detected in selection: #${inv.invoiceNo}.`);
    }
    seenInSelection.add(inv.invoiceKey);
  }

  const lockByKey = new Map<string, { ccvId: string; ccvNumber: string }>();
  for (const lock of activeLocks) {
    if (lock.ccvStatus === 'Cancelled') continue;
    if (excludeCcvId && lock.ccvId === excludeCcvId) continue;
    lockByKey.set(lock.invoiceKey, { ccvId: lock.ccvId, ccvNumber: lock.ccvNumber });
  }

  for (const ccv of existingCcvs) {
    if (ccv.status === 'Cancelled') continue;
    if (excludeCcvId && ccv.id === excludeCcvId) continue;
    for (const inv of ccv.invoices || []) {
      if (!lockByKey.has(inv.invoiceKey)) {
        lockByKey.set(inv.invoiceKey, { ccvId: ccv.id, ccvNumber: ccv.ccvNumber });
      }
    }
  }

  for (const inv of selectedInvoices) {
    const conflict = lockByKey.get(inv.invoiceKey);
    if (conflict) {
      throw new Error(
        `Invoice #${inv.invoiceNo} is already locked in active CCV ${conflict.ccvNumber}. An invoice cannot belong to more than one active CCV.`
      );
    }
  }
}

export interface CCVItemBreakupRow {
  invoiceNo: string;
  custName: string;
  qty: number;
  bonus: number;
  amount: number;
}

export interface CCVConsolidatedItemRow {
  company: string;
  prodCode: string;
  prodName: string;
  batch: string;
  expiry: string;
  remainingStock: number | null;
  totalQty: number;
  totalBonus: number;
  totalUnits: number;
  totalAmount: number;
  breakup: CCVItemBreakupRow[];
}

export interface CCVCompanyStockSection {
  company: string;
  items: CCVConsolidatedItemRow[];
  subtotalQty: number;
  subtotalBonus: number;
  subtotalUnits: number;
  subtotalAmount: number;
}

export interface CCVConsolidatedSummary {
  companies: CCVCompanyStockSection[];
  invoiceList: Array<{
    invoiceKey: string;
    invoiceNo: string;
    invoiceDate: string;
    custCode: string;
    custName: string;
    area: string;
    salesmanName: string;
    amount: number;
    source?: CCVInvoiceRef['source'];
  }>;
  grandTotalQty: number;
  grandTotalBonus: number;
  grandTotalUnits: number;
  grandTotalAmount: number;
  missingBatchCount: number;
}

export interface CCVLiveStockContext {
  stockBatches?: StockBatch[];
  products?: Product[];
}

export function splitBatchAndExpiry(
  rawBatch?: string,
  rawExpiry?: string
): { batch: string; expiry: string } {
  const cleanBatchInput = String(rawBatch || '').trim();
  const cleanExpiryInput = String(rawExpiry || '').trim();

  if (cleanBatchInput && cleanExpiryInput) {
    return { batch: cleanBatchInput, expiry: cleanExpiryInput };
  }

  if (!cleanBatchInput) {
    return { batch: '', expiry: cleanExpiryInput };
  }

  // Handle common formats: "B-104 / 12-2027", "B-104 | 2027-12", "B-104 (Exp: 12/27)", "B-104 EXP 12-2027"
  const parenMatch = cleanBatchInput.match(/^(.+?)\s*\((?:exp(?:iry)?\s*[:.]?\s*)?([^)]+)\)\s*$/i);
  if (parenMatch) {
    return {
      batch: parenMatch[1].trim(),
      expiry: cleanExpiryInput || parenMatch[2].trim(),
    };
  }

  const slashOrPipe = cleanBatchInput.split(/\s*[\/|]\s*/);
  if (slashOrPipe.length >= 2) {
    return {
      batch: slashOrPipe[0].trim(),
      expiry: cleanExpiryInput || slashOrPipe.slice(1).join(' / ').trim(),
    };
  }

  const expWord = cleanBatchInput.match(/^(.+?)\s+exp(?:iry)?\s*[:.]?\s*(\S.*)$/i);
  if (expWord) {
    return {
      batch: expWord[1].trim(),
      expiry: cleanExpiryInput || expWord[2].trim(),
    };
  }

  return { batch: cleanBatchInput, expiry: cleanExpiryInput };
}

function normalizeLookupToken(val?: string): string {
  return String(val || '').trim().toUpperCase();
}

/**
 * Resolves live remaining stock (at print time) and fills missing batch/expiry
 * from current StockBatches (preferred) or Products catalog.
 */
export function resolveItemLiveStockAndBatch(
  item: {
    prodCode: string;
    prodName: string;
    company: string;
    batch: string;
    expiry: string;
  },
  ctx?: CCVLiveStockContext
): { batch: string; expiry: string; remainingStock: number | null } {
  const stockBatches = ctx?.stockBatches || [];
  const products = ctx?.products || [];
  const codeKey = normalizeLookupToken(item.prodCode);
  const nameKey = normalizeLookupToken(item.prodName);
  const batchKey = normalizeLookupToken(item.batch);

  let batch = item.batch.trim();
  let expiry = item.expiry.trim();

  // Match all StockBatch rows for this product
  const matchingBatches = stockBatches.filter((b) => {
    const bCode = normalizeLookupToken(b.prodCode);
    const bName = normalizeLookupToken(b.prodName);
    if (codeKey && bCode && bCode === codeKey) return true;
    if (nameKey && bName && bName === nameKey) return true;
    return false;
  });

  if (matchingBatches.length > 0) {
    if (batchKey) {
      const exact = matchingBatches.filter(
        (b) => normalizeLookupToken(b.batchCode) === batchKey
      );
      if (exact.length > 0) {
        const rem = exact.reduce((sum, b) => sum + (Number(b.closingUnits) || 0), 0);
        if (!expiry) {
          expiry = String(exact.find((b) => b.expiryDate)?.expiryDate || '').trim();
        }
        return { batch, expiry, remainingStock: Number(rem.toFixed(2)) };
      }
    }

    // No exact batch match -> sum live stock across all batches of this item and fill default batch/expiry
    const totalRem = matchingBatches.reduce((sum, b) => sum + (Number(b.closingUnits) || 0), 0);
    const preferredBatch =
      matchingBatches
        .filter((b) => (Number(b.closingUnits) || 0) > 0)
        .sort((a, b) => String(a.expiryDate || '9999').localeCompare(String(b.expiryDate || '9999')))[0] ||
      matchingBatches[0];
    if (!batch && preferredBatch?.batchCode) {
      batch = String(preferredBatch.batchCode).trim();
    }
    if (!expiry && preferredBatch?.expiryDate) {
      expiry = String(preferredBatch.expiryDate).trim();
    }
    return { batch, expiry, remainingStock: Number(totalRem.toFixed(2)) };
  }

  // Fallback to Products catalog stockQty & batchNo/expiryDate
  const prod = products.find((p) => {
    const skuKey = normalizeLookupToken(p.sku);
    const pNameKey = normalizeLookupToken(p.name);
    return (codeKey && skuKey && skuKey === codeKey) || (nameKey && pNameKey && pNameKey === nameKey);
  });

  if (prod) {
    if (!batch && prod.batchNo) batch = String(prod.batchNo).trim();
    if (!expiry && prod.expiryDate) expiry = String(prod.expiryDate).trim();
    const qty = Number(prod.stockQty);
    return {
      batch,
      expiry,
      remainingStock: Number.isFinite(qty) ? Number(qty.toFixed(2)) : null,
    };
  }

  return { batch, expiry, remainingStock: null };
}

export function formatCcvTimestamp(raw: unknown): string {
  if (!raw) return '—';
  let date: Date | null = null;
  if (raw instanceof Date) {
    date = raw;
  } else if (typeof raw === 'string' || typeof raw === 'number') {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  } else if (typeof raw === 'object' && raw !== null) {
    const maybeTs = raw as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      const d = maybeTs.toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) date = d;
    } else if (typeof maybeTs.seconds === 'number') {
      date = new Date(maybeTs.seconds * 1000);
    }
  }
  if (!date) return '—';

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(date.getDate()).padStart(2, '0');
  const mon = months[date.getMonth()];
  const yy = String(date.getFullYear()).slice(-2);
  let hh = date.getHours();
  const min = String(date.getMinutes()).padStart(2, '0');
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${dd}-${mon}-${yy} ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
}

/**
 * Groups all items across invoices strictly by COMPANY (e.g., LISKO heading -> its items A-Z,
 * then STERIES heading -> its items A-Z), with batch/expiry separation, live print-time
 * remaining stock, optional per-invoice breakup, and bottom invoice table.
 */
export function buildConsolidatedStockSummary(
  invoices: CCVInvoiceRef[],
  companyOrder: string[] = [...PRINCIPAL_COMPANIES],
  liveStockContext?: CCVLiveStockContext
): CCVConsolidatedSummary {
  const companyMap = new Map<string, Map<string, CCVConsolidatedItemRow>>();

  for (const inv of invoices) {
    for (const line of inv.items || []) {
      const company = (line.company || 'GENERAL').trim().toUpperCase() || 'GENERAL';
      const prodName = (line.prodName || line.prodCode || 'Unnamed Item').trim();
      const prodCode = (line.prodCode || '').trim();
      const split = splitBatchAndExpiry(line.batch, line.expiry);
      const resolved = resolveItemLiveStockAndBatch(
        {
          prodCode,
          prodName,
          company,
          batch: split.batch,
          expiry: split.expiry,
        },
        liveStockContext
      );
      const batchKey = resolved.batch.toUpperCase();
      const itemKey = `${prodName.toUpperCase()}::${prodCode.toUpperCase()}::${batchKey}`;

      let itemsMap = companyMap.get(company);
      if (!itemsMap) {
        itemsMap = new Map<string, CCVConsolidatedItemRow>();
        companyMap.set(company, itemsMap);
      }

      const qty = Number(line.qty) || 0;
      const bonus = Number(line.bonus) || 0;
      const amount = Number(line.amount) || 0;

      let row = itemsMap.get(itemKey);
      if (!row) {
        row = {
          company,
          prodCode,
          prodName,
          batch: resolved.batch,
          expiry: resolved.expiry,
          remainingStock: resolved.remainingStock,
          totalQty: 0,
          totalBonus: 0,
          totalUnits: 0,
          totalAmount: 0,
          breakup: [],
        };
        itemsMap.set(itemKey, row);
      } else {
        if (!row.expiry && resolved.expiry) row.expiry = resolved.expiry;
        if (row.remainingStock === null && resolved.remainingStock !== null) {
          row.remainingStock = resolved.remainingStock;
        }
      }

      row.totalQty += qty;
      row.totalBonus += bonus;
      row.totalUnits += qty + bonus;
      row.totalAmount = Number((row.totalAmount + amount).toFixed(2));

      const existingBreakup = row.breakup.find((b) => b.invoiceNo === inv.invoiceNo);
      if (existingBreakup) {
        existingBreakup.qty += qty;
        existingBreakup.bonus += bonus;
        existingBreakup.amount = Number((existingBreakup.amount + amount).toFixed(2));
      } else {
        row.breakup.push({
          invoiceNo: inv.invoiceNo,
          custName: inv.custName,
          qty,
          bonus,
          amount: Number(amount.toFixed(2)),
        });
      }
    }
  }

  const preferredIndex = new Map<string, number>();
  companyOrder.forEach((c, idx) => preferredIndex.set(c.trim().toUpperCase(), idx));

  const sortedCompanyNames = Array.from(companyMap.keys()).sort((a, b) => {
    const idxA = preferredIndex.has(a) ? preferredIndex.get(a)! : Number.MAX_SAFE_INTEGER;
    const idxB = preferredIndex.has(b) ? preferredIndex.get(b)! : Number.MAX_SAFE_INTEGER;
    if (idxA !== idxB) return idxA - idxB;
    return a.localeCompare(b, 'en', { sensitivity: 'base' });
  });

  let grandTotalQty = 0;
  let grandTotalBonus = 0;
  let grandTotalUnits = 0;
  let missingBatchCount = 0;

  const companies: CCVCompanyStockSection[] = sortedCompanyNames.map((company) => {
    const itemsMap = companyMap.get(company)!;
    const items = Array.from(itemsMap.values()).sort((a, b) => {
      const nameCmp = a.prodName.localeCompare(b.prodName, 'en', { sensitivity: 'base' });
      if (nameCmp !== 0) return nameCmp;
      const codeCmp = a.prodCode.localeCompare(b.prodCode, 'en', { sensitivity: 'base' });
      if (codeCmp !== 0) return codeCmp;
      return a.batch.localeCompare(b.batch, 'en', { sensitivity: 'base' });
    });

    items.forEach((item) => {
      item.breakup.sort((a, b) => compareInvoiceNumbers(a.invoiceNo, b.invoiceNo));
      if (!item.batch || !item.expiry) {
        missingBatchCount += 1;
      }
    });

    const subtotalQty = items.reduce((s, r) => s + r.totalQty, 0);
    const subtotalBonus = items.reduce((s, r) => s + r.totalBonus, 0);
    const subtotalUnits = items.reduce((s, r) => s + r.totalUnits, 0);
    const subtotalAmount = Number(items.reduce((s, r) => s + r.totalAmount, 0).toFixed(2));

    grandTotalQty += subtotalQty;
    grandTotalBonus += subtotalBonus;
    grandTotalUnits += subtotalUnits;

    return {
      company,
      items,
      subtotalQty,
      subtotalBonus,
      subtotalUnits,
      subtotalAmount,
    };
  });

  const invoiceList = [...invoices]
    .sort((a, b) => compareInvoiceNumbers(a.invoiceNo, b.invoiceNo))
    .map((inv) => ({
      invoiceKey: inv.invoiceKey,
      invoiceNo: inv.invoiceNo,
      invoiceDate: inv.invoiceDate,
      custCode: inv.custCode,
      custName: inv.custName,
      area: inv.area,
      salesmanName: inv.salesmanName,
      amount: Number((Number(inv.amount) || 0).toFixed(2)),
      source: inv.source,
    }));

  const grandTotalAmount = Number(invoiceList.reduce((s, inv) => s + inv.amount, 0).toFixed(2));

  return {
    companies,
    invoiceList,
    grandTotalQty,
    grandTotalBonus,
    grandTotalUnits,
    grandTotalAmount,
    missingBatchCount,
  };
}

export type CCVTransitionOperation =
  | 'edit'
  | 'generate'
  | 'send_warehouse'
  | 'warehouse_received'
  | 'warehouse_picking'
  | 'warehouse_ready'
  | 'handover'
  | 'cancel'
  | 'reopen';

const OP_PERMISSION_MAP: Record<CCVTransitionOperation, CCVPermissionKey> = {
  edit: 'ccv_edit',
  generate: 'ccv_create',
  send_warehouse: 'ccv_create',
  warehouse_received: 'ccv_warehouse',
  warehouse_picking: 'ccv_warehouse',
  warehouse_ready: 'ccv_warehouse',
  handover: 'ccv_handover',
  cancel: 'ccv_cancel',
  reopen: 'ccv_reopen',
};

export function validateCcvTransition(params: {
  ccv: Pick<CCVDocument, 'ccvNumber' | 'status' | 'isLocked'>;
  operation: CCVTransitionOperation;
  actorRole: UserRole;
  ccvPermissions?: CCVPermissionKey[];
  reason?: string;
}): void {
  const { ccv, operation, actorRole, ccvPermissions, reason } = params;
  const requiredPerm = OP_PERMISSION_MAP[operation];
  if (!hasCcvPermission(actorRole, requiredPerm, ccvPermissions)) {
    throw new Error(`Permission denied: "${requiredPerm}" permission is required for this CCV action.`);
  }

  if (ccv.status === 'Cancelled') {
    throw new Error(`${ccv.ccvNumber} is Cancelled and cannot be modified.`);
  }

  if (ccv.status === 'Handed Over' || ccv.isLocked) {
    if (operation !== 'reopen') {
      throw new Error(
        `${ccv.ccvNumber} is Handed Over and locked. A user with Reopen permission must reopen it with a reason first.`
      );
    }
    if (!reason || reason.trim().length < 3) {
      throw new Error('Reopening a Handed Over CCV requires a mandatory reason (minimum 3 characters).');
    }
    return;
  }

  if (operation === 'reopen') {
    throw new Error(`Only a locked / Handed Over CCV can be reopened (current status: ${ccv.status}).`);
  }

  if (operation === 'cancel' && (!reason || reason.trim().length < 3)) {
    throw new Error('Cancelling a CCV requires a mandatory reason (minimum 3 characters).');
  }
}

export type CCVReportType =
  | 'ccv_wise'
  | 'salesman_wise'
  | 'area_wise'
  | 'date_wise'
  | 'pending_handover'
  | 'receiver_wise'
  | 'unassigned_invoices';

export interface CCVReportFilters {
  dateFrom?: string;
  dateTo?: string;
  salesman?: string;
  area?: string;
  status?: CCVStatus | 'ALL';
}

export interface CCVGroupedReportRow {
  groupKey: string;
  ccvCount: number;
  invoiceCount: number;
  totalUnits: number;
  totalAmount: number;
  pendingCount: number;
  handedOverCount: number;
}

export function filterCcvsForReport(ccvs: CCVDocument[], filters: CCVReportFilters): CCVDocument[] {
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();
  const salesman = (filters.salesman || '').trim().toLowerCase();
  const area = (filters.area || '').trim().toLowerCase();
  const status = filters.status || 'ALL';

  return ccvs.filter((ccv) => {
    if (dateFrom && ccv.ccvDate < dateFrom) return false;
    if (dateTo && ccv.ccvDate > dateTo) return false;
    if (salesman && salesman !== 'all' && ccv.salesmanName.toLowerCase() !== salesman) return false;
    if (area && area !== 'all' && !ccv.area.toLowerCase().includes(area)) return false;
    if (status !== 'ALL' && ccv.status !== status) return false;
    return true;
  });
}

export function aggregateCcvReportGroup(
  ccvs: CCVDocument[],
  groupBy: 'salesman' | 'area' | 'date' | 'receiver'
): CCVGroupedReportRow[] {
  const map = new Map<string, CCVGroupedReportRow>();
  for (const ccv of ccvs) {
    if (ccv.status === 'Cancelled') continue;
    let key = '';
    if (groupBy === 'salesman') key = ccv.salesmanName || 'Unassigned';
    else if (groupBy === 'area') key = ccv.area || 'All Areas';
    else if (groupBy === 'date') key = ccv.ccvDate || 'Unknown';
    else {
      if (ccv.status !== 'Handed Over') continue;
      key = ccv.handover?.receiverName || 'Unknown Receiver';
    }

    let row = map.get(key);
    if (!row) {
      row = {
        groupKey: key,
        ccvCount: 0,
        invoiceCount: 0,
        totalUnits: 0,
        totalAmount: 0,
        pendingCount: 0,
        handedOverCount: 0,
      };
      map.set(key, row);
    }

    row.ccvCount += 1;
    row.invoiceCount += Number(ccv.invoiceCount) || 0;
    row.totalUnits += (Number(ccv.totalUnits) || 0) + (Number(ccv.totalBonus) || 0);
    row.totalAmount = Number((row.totalAmount + (Number(ccv.totalAmount) || 0)).toFixed(2));
    if (ccv.status === 'Handed Over') row.handedOverCount += 1;
    else if (CCV_PENDING_HANDOVER_STATUSES.has(ccv.status)) row.pendingCount += 1;
  }

  return Array.from(map.values()).sort((a, b) =>
    groupBy === 'date' ? b.groupKey.localeCompare(a.groupKey) : b.totalAmount - a.totalAmount
  );
}

export interface ResolvedInvoiceCcvStatus {
  isClosed: boolean;
  isAssigned: boolean;
  ccvNumber: string;
  ccvStatus?: CCVStatus;
  label: string;
  pendingCcvNumber?: string;
  pendingCcvStatus?: CCVStatus;
}

function normInvNo(value: string | undefined): string {
  return (value || '').trim().toUpperCase().replace(/^#+/, '').replace(/\s+/g, '');
}

function isClosedCcvStatus(status: string | undefined, isLocked?: boolean): boolean {
  const s = (status || '').trim().toLowerCase();
  return Boolean(isLocked) || s === 'handed over' || s === 'closed';
}

function isActiveAssignedCcvStatus(status: string | undefined, isLocked?: boolean): boolean {
  const s = (status || '').trim().toLowerCase();
  if (s === 'cancelled' || s === 'draft') return false;
  return Boolean(isLocked) || s.length > 0;
}

/**
 * Resolves the CCV number to display on a Sales Invoice:
 * - Shows the CCV number for any finalized active CCV (Generated, Sent to Warehouse,
 *   Received, Picking, Ready, Handed Over / locked).
 * - Marks `isClosed: true` when the CCV is Handed Over / locked.
 * - Shows "Unposted" when the invoice is not in any active CCV (or only in Draft/Cancelled),
 *   and ignores orphan legacy hardcoded values like "23785" with no matching CCV doc.
 */
export function resolveInvoiceClosedCcv(
  invoice: Pick<Invoice, 'id' | 'invoiceNumber' | 'ccv'>,
  ccvs: CCVDocument[] = [],
  locks: CCVInvoiceLock[] = []
): ResolvedInvoiceCcvStatus {
  const invKey = `inv:${invoice.id}`;
  const invNoNorm = normInvNo(invoice.invoiceNumber);
  const invCcvNorm = (invoice.ccv || '').trim().toUpperCase();

  let activeMatch: { ccvNumber: string; ccvStatus: CCVStatus } | null = null;
  let draftMatch: { ccvNumber: string; ccvStatus: CCVStatus } | null = null;

  for (const ccv of ccvs) {
    const statusNorm = (ccv.status || '').trim().toLowerCase();
    if (statusNorm === 'cancelled') continue;
    const matched = (ccv.invoices || []).some((ref) => {
      if (ref.invoiceKey && ref.invoiceKey === invKey) return true;
      if (ref.invoiceId && ref.invoiceId === invoice.id) return true;
      if (invNoNorm && normInvNo(ref.invoiceNo) === invNoNorm) return true;
      return false;
    });
    if (!matched) continue;
    if (isClosedCcvStatus(ccv.status, ccv.isLocked)) {
      return {
        isClosed: true,
        isAssigned: true,
        ccvNumber: ccv.ccvNumber,
        ccvStatus: ccv.status,
        label: ccv.ccvNumber,
      };
    }
    if (isActiveAssignedCcvStatus(ccv.status, ccv.isLocked)) {
      if (!activeMatch) activeMatch = { ccvNumber: ccv.ccvNumber, ccvStatus: ccv.status };
    } else if (!draftMatch) {
      draftMatch = { ccvNumber: ccv.ccvNumber, ccvStatus: ccv.status };
    }
  }

  for (const lock of locks) {
    const statusNorm = (lock.ccvStatus || '').trim().toLowerCase();
    if (statusNorm === 'cancelled') continue;
    const matched =
      lock.invoiceKey === invKey ||
      (Boolean(lock.invoiceId) && lock.invoiceId === invoice.id) ||
      (Boolean(invNoNorm) && normInvNo(lock.invoiceNo) === invNoNorm);
    if (!matched) continue;
    if (isClosedCcvStatus(lock.ccvStatus)) {
      return {
        isClosed: true,
        isAssigned: true,
        ccvNumber: lock.ccvNumber,
        ccvStatus: lock.ccvStatus,
        label: lock.ccvNumber,
      };
    }
    if (isActiveAssignedCcvStatus(lock.ccvStatus)) {
      if (!activeMatch) activeMatch = { ccvNumber: lock.ccvNumber, ccvStatus: lock.ccvStatus };
    } else if (!draftMatch) {
      draftMatch = { ccvNumber: lock.ccvNumber, ccvStatus: lock.ccvStatus };
    }
  }

  // Fallback: if invoice.ccv explicitly points to a real non-cancelled CCV document
  if (invCcvNorm) {
    const matchedCcv = ccvs.find(
      (c) => (c.ccvNumber || '').trim().toUpperCase() === invCcvNorm && (c.status || '').trim().toLowerCase() !== 'cancelled'
    );
    if (matchedCcv) {
      if (isClosedCcvStatus(matchedCcv.status, matchedCcv.isLocked)) {
        return {
          isClosed: true,
          isAssigned: true,
          ccvNumber: matchedCcv.ccvNumber,
          ccvStatus: matchedCcv.status,
          label: matchedCcv.ccvNumber,
        };
      }
      if (isActiveAssignedCcvStatus(matchedCcv.status, matchedCcv.isLocked) && !activeMatch) {
        activeMatch = { ccvNumber: matchedCcv.ccvNumber, ccvStatus: matchedCcv.status };
      } else if (!draftMatch) {
        draftMatch = { ccvNumber: matchedCcv.ccvNumber, ccvStatus: matchedCcv.status };
      }
    }
  }

  if (activeMatch) {
    return {
      isClosed: false,
      isAssigned: true,
      ccvNumber: activeMatch.ccvNumber,
      ccvStatus: activeMatch.ccvStatus,
      label: activeMatch.ccvNumber,
    };
  }

  if (draftMatch) {
    return {
      isClosed: false,
      isAssigned: false,
      ccvNumber: '',
      label: 'Unposted',
      pendingCcvNumber: draftMatch.ccvNumber,
      pendingCcvStatus: draftMatch.ccvStatus,
    };
  }

  return { isClosed: false, isAssigned: false, ccvNumber: '', label: 'Unposted' };
}

/**
 * Resolves whether an Availability / Handcarry document is currently included/closed in any non-cancelled Summary (CCV).
 */
export function resolveAvailabilityClosedCcv(
  avail: Pick<AvailabilityDocument, 'id' | 'availNumber' | 'ccv'>,
  ccvs: CCVDocument[] = [],
  locks: CCVInvoiceLock[] = []
): ResolvedInvoiceCcvStatus {
  const availKey = `avail:${avail.id}`;
  const availNoNorm = normInvNo(avail.availNumber);
  const availCcvNorm = (avail.ccv || '').trim().toUpperCase();

  let activeMatch: { ccvNumber: string; ccvStatus: CCVStatus } | null = null;
  let draftMatch: { ccvNumber: string; ccvStatus: CCVStatus } | null = null;

  for (const ccv of ccvs) {
    const statusNorm = (ccv.status || '').trim().toLowerCase();
    if (statusNorm === 'cancelled') continue;
    const matched = (ccv.invoices || []).some((ref) => {
      if (ref.invoiceKey && ref.invoiceKey === availKey) return true;
      if (ref.source === 'availability' && ref.invoiceId === avail.id) return true;
      if (ref.source === 'availability' && availNoNorm && normInvNo(ref.invoiceNo) === availNoNorm) return true;
      return false;
    });
    if (!matched) continue;
    if (isClosedCcvStatus(ccv.status, ccv.isLocked)) {
      return {
        isClosed: true,
        isAssigned: true,
        ccvNumber: ccv.ccvNumber,
        ccvStatus: ccv.status,
        label: ccv.ccvNumber,
      };
    }
    if (isActiveAssignedCcvStatus(ccv.status, ccv.isLocked)) {
      if (!activeMatch) activeMatch = { ccvNumber: ccv.ccvNumber, ccvStatus: ccv.status };
    } else if (!draftMatch) {
      draftMatch = { ccvNumber: ccv.ccvNumber, ccvStatus: ccv.status };
    }
  }

  for (const lock of locks) {
    const statusNorm = (lock.ccvStatus || '').trim().toLowerCase();
    if (statusNorm === 'cancelled') continue;
    const matched =
      lock.invoiceKey === availKey ||
      (lock.source === 'availability' && lock.invoiceId === avail.id) ||
      (lock.source === 'availability' && Boolean(availNoNorm) && normInvNo(lock.invoiceNo) === availNoNorm);
    if (!matched) continue;
    if (isClosedCcvStatus(lock.ccvStatus)) {
      return {
        isClosed: true,
        isAssigned: true,
        ccvNumber: lock.ccvNumber,
        ccvStatus: lock.ccvStatus,
        label: lock.ccvNumber,
      };
    }
    if (isActiveAssignedCcvStatus(lock.ccvStatus)) {
      if (!activeMatch) activeMatch = { ccvNumber: lock.ccvNumber, ccvStatus: lock.ccvStatus };
    } else if (!draftMatch) {
      draftMatch = { ccvNumber: lock.ccvNumber, ccvStatus: lock.ccvStatus };
    }
  }

  if (availCcvNorm) {
    const matchedCcv = ccvs.find(
      (c) => (c.ccvNumber || '').trim().toUpperCase() === availCcvNorm && (c.status || '').trim().toLowerCase() !== 'cancelled'
    );
    if (matchedCcv) {
      if (isClosedCcvStatus(matchedCcv.status, matchedCcv.isLocked)) {
        return {
          isClosed: true,
          isAssigned: true,
          ccvNumber: matchedCcv.ccvNumber,
          ccvStatus: matchedCcv.status,
          label: matchedCcv.ccvNumber,
        };
      }
      if (isActiveAssignedCcvStatus(matchedCcv.status, matchedCcv.isLocked) && !activeMatch) {
        activeMatch = { ccvNumber: matchedCcv.ccvNumber, ccvStatus: matchedCcv.status };
      } else if (!draftMatch) {
        draftMatch = { ccvNumber: matchedCcv.ccvNumber, ccvStatus: matchedCcv.status };
      }
    }
  }

  if (activeMatch) {
    return {
      isClosed: false,
      isAssigned: true,
      ccvNumber: activeMatch.ccvNumber,
      ccvStatus: activeMatch.ccvStatus,
      label: activeMatch.ccvNumber,
    };
  }
  if (draftMatch) {
    return {
      isClosed: false,
      isAssigned: false,
      ccvNumber: '',
      label: 'Unposted',
      pendingCcvNumber: draftMatch.ccvNumber,
      pendingCcvStatus: draftMatch.ccvStatus,
    };
  }
  return { isClosed: false, isAssigned: false, ccvNumber: '', label: 'Unposted' };
}

/**
 * Blocks deleting, voiding, or cancelling any bill (Invoice or Availability) that is
 * closed or currently included inside ANY non-cancelled Summary (CCV).
 */
export function checkBillSummaryDeleteProtection(
  meta: ResolvedInvoiceCcvStatus,
  docLabel = 'Bill'
): { allowed: boolean; ccvNumber?: string; reason?: string } {
  const lockedCcv = meta.ccvNumber || meta.pendingCcvNumber;
  if (meta.isClosed && meta.ccvNumber) {
    return {
      allowed: false,
      ccvNumber: meta.ccvNumber,
      reason: `${docLabel} Summary (${meta.ccvNumber}) mein closed hai. Delete/Void karne se pehle isay Summary (${meta.ccvNumber}) se nikalna hoga.`,
    };
  }
  if (meta.isAssigned && meta.ccvNumber) {
    return {
      allowed: false,
      ccvNumber: meta.ccvNumber,
      reason: `${docLabel} Summary (${meta.ccvNumber} - ${meta.ccvStatus || 'Active'}) mein shamil hai. Delete/Void karne se pehle isay Summary (${meta.ccvNumber}) se nikalna hoga.`,
    };
  }
  if (meta.pendingCcvNumber) {
    return {
      allowed: false,
      ccvNumber: lockedCcv,
      reason: `${docLabel} Draft Summary (${meta.pendingCcvNumber}) mein shamil hai. Delete/Void karne se pehle isay Summary (${meta.pendingCcvNumber}) se nikalna hoga.`,
    };
  }
  return { allowed: true };
}

export const CCV_CHECKLIST_PREFIX = 'CHECKLIST_V1:';

export const CCV_CHECKLIST_STAGES: Array<{ key: CCVPickCheckStage; label: string }> = [
  { key: 'picked', label: 'Picked' },
  { key: 'checked', label: 'Checked' },
  { key: 'packed', label: 'Packed' },
  { key: 'loaded', label: 'Loaded' },
];

export function formatCcvCopyBadge(copyNumber: number): string {
  const safe = Math.max(1, Math.floor(Number(copyNumber) || 1));
  return safe <= 1 ? 'ORIGINAL' : `COPY #${safe}`;
}

export function getCcvPrintStats(
  auditTrail: CCVAuditEntry[] = [],
  localFallback?: { count?: number; lastPrintedAt?: string; lastPrintedBy?: string }
): CCVPrintStats {
  const printEntries = (auditTrail || []).filter((e) => e && e.action === 'print');
  const auditCount = printEntries.length;
  const localCount = Math.max(0, Math.floor(Number(localFallback?.count) || 0));
  const printCount = Math.max(auditCount, localCount);

  const lastAudit = printEntries.length > 0 ? printEntries[printEntries.length - 1] : undefined;
  let lastPrintedAt = lastAudit?.at;
  let lastPrintedBy = lastAudit?.actorName;

  if (localFallback?.lastPrintedAt) {
    if (!lastPrintedAt || localFallback.lastPrintedAt > lastPrintedAt) {
      lastPrintedAt = localFallback.lastPrintedAt;
      lastPrintedBy = localFallback.lastPrintedBy || lastPrintedBy;
    }
  }

  return {
    printCount,
    lastPrintedAt,
    lastPrintedBy,
    nextCopyNumber: printCount + 1,
    isReprint: printCount >= 1,
  };
}

export function makeCcvItemCheckKey(
  company: string,
  prodCode: string,
  prodName: string,
  batch: string
): string {
  return [
    (company || 'GENERAL').trim().toUpperCase(),
    (prodCode || '').trim().toUpperCase(),
    (prodName || '').trim().toUpperCase(),
    (batch || '').trim().toUpperCase(),
  ].join('::');
}

export function serializeCcvChecklistState(state: CCVPickChecklistState): string {
  const uniqueKeys = Array.from(new Set((state.checkedKeys || []).filter(Boolean))).slice(0, 250);
  const compactStages: CCVPickChecklistState['stages'] = {};
  for (const s of CCV_CHECKLIST_STAGES) {
    const rec = state.stages?.[s.key];
    if (rec && rec.done) {
      compactStages[s.key] = {
        done: true,
        byName: rec.byName ? String(rec.byName).slice(0, 48) : undefined,
        at: rec.at ? String(rec.at).slice(0, 32) : undefined,
      };
    }
  }
  return `${CCV_CHECKLIST_PREFIX}${JSON.stringify({
    k: uniqueKeys,
    s: compactStages,
  })}`;
}

export function parseCcvChecklistFromAudit(
  auditTrail: CCVAuditEntry[] = [],
  localFallback?: CCVPickChecklistState | null
): CCVPickChecklistState {
  let state: CCVPickChecklistState = { checkedKeys: [], stages: {} };
  const entries = (auditTrail || []).filter(
    (e) => e && e.action === 'checklist' && typeof e.details === 'string' && e.details.startsWith(CCV_CHECKLIST_PREFIX)
  );

  for (const entry of entries) {
    try {
      const parsed = JSON.parse(entry.details.slice(CCV_CHECKLIST_PREFIX.length)) as {
        k?: string[];
        s?: Partial<Record<CCVPickCheckStage, { done?: boolean; byName?: string; at?: string }>>;
      };
      const nextStages: CCVPickChecklistState['stages'] = {};
      if (parsed.s && typeof parsed.s === 'object') {
        for (const stage of CCV_CHECKLIST_STAGES) {
          const rec = parsed.s[stage.key];
          if (rec && rec.done) {
            nextStages[stage.key] = {
              done: true,
              byName: rec.byName || entry.actorName,
              at: rec.at || entry.at,
            };
          }
        }
      }
      state = {
        checkedKeys: Array.isArray(parsed.k) ? Array.from(new Set(parsed.k.filter((x) => typeof x === 'string'))) : [],
        stages: nextStages,
        updatedAt: entry.at,
        updatedByName: entry.actorName,
      };
    } catch {
      // Ignore malformed historical entries
    }
  }

  if (localFallback) {
    const auditTs = state.updatedAt || '';
    const localTs = localFallback.updatedAt || '';
    if (localTs && localTs > auditTs) {
      return {
        checkedKeys: Array.isArray(localFallback.checkedKeys)
          ? Array.from(new Set(localFallback.checkedKeys.filter(Boolean)))
          : [],
        stages: localFallback.stages || {},
        updatedAt: localFallback.updatedAt,
        updatedByName: localFallback.updatedByName,
      };
    }
  }

  return state;
}

export function summarizeCcvChecklist(
  summary: CCVConsolidatedSummary,
  state: CCVPickChecklistState
): {
  totalItems: number;
  checkedItems: number;
  remainingItems: number;
  percent: number;
  isFullyVerified: boolean;
  stagesDoneCount: number;
} {
  const checkedSet = new Set(state.checkedKeys || []);
  let totalItems = 0;
  let checkedItems = 0;

  for (const section of summary.companies) {
    for (const item of section.items) {
      totalItems += 1;
      const key = makeCcvItemCheckKey(section.company, item.prodCode, item.prodName, item.batch);
      if (checkedSet.has(key)) checkedItems += 1;
    }
  }

  const remainingItems = Math.max(0, totalItems - checkedItems);
  const percent = totalItems === 0 ? 0 : Math.round((checkedItems / totalItems) * 100);
  const stagesDoneCount = CCV_CHECKLIST_STAGES.filter((s) => Boolean(state.stages?.[s.key]?.done)).length;

  return {
    totalItems,
    checkedItems,
    remainingItems,
    percent,
    isFullyVerified: totalItems > 0 && remainingItems === 0,
    stagesDoneCount,
  };
}

