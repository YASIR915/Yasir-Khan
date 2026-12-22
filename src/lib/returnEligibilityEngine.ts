import type {
  DistributionSale,
  Invoice,
  InvoiceItem,
  PharmaReturn,
  PharmaReturnMatchStatus,
} from '../types/erp';

function normText(v?: string): string {
  return (v ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Extracts normalized batch code from raw strings like "B123 05/27", "B123 / 05-2027", or "B123".
 */
export function parseBatchToken(raw?: string): string {
  const clean = (raw ?? '').trim().toUpperCase();
  if (!clean) return '';
  // Split at whitespace or slash if followed by expiry date pattern
  const firstToken = clean.split(/[\s|/]+/)[0] || clean;
  const alnum = firstToken.replace(/[^A-Z0-9-]/g, '');
  if (!alnum || alnum === 'DEFAULT' || alnum === 'NA' || alnum === 'NONE') return '';
  return alnum;
}

export interface CustomerPurchasedBatch {
  batchCode: string;
  soldQty: number;
  alreadyReturnedQty: number;
  remainingReturnableQty: number;
  lastDate: string;
  lastInvoiceNo?: string;
  lastRate?: number;
  company?: string;
}

export interface CustomerPurchasedItem {
  prodCode: string;
  prodName: string;
  company: string;
  totalSoldQty: number;
  lastRate?: number;
  batches: CustomerPurchasedBatch[];
}

export interface SalesReturnEligibilityResult {
  eligible: boolean;
  status: PharmaReturnMatchStatus;
  soldQty: number;
  alreadyReturnedQty: number;
  remainingReturnableQty: number;
  matchedInvoiceNo?: string;
  matchedSaleDate?: string;
  matchedRate?: number;
  customerBatchesForItem: CustomerPurchasedBatch[];
  reason: string;
}

interface UnifiedSaleLine {
  custCodeNorm: string;
  custNameNorm: string;
  prodCodeNorm: string;
  prodCode: string;
  prodNameNorm: string;
  prodName: string;
  company: string;
  batchNorm: string;
  batchCode: string;
  qty: number;
  rate: number;
  invoiceNo: string;
  date: string;
}

function collectCustomerSaleLines(params: {
  partyCode?: string;
  partyName: string;
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
}): UnifiedSaleLine[] {
  const pCodeNorm = normText(params.partyCode);
  const pNameNorm = normText(params.partyName);
  if (!pCodeNorm && !pNameNorm) return [];

  const matchesCustomer = (custCode?: string, custName?: string) => {
    const cCode = normText(custCode);
    const cName = normText(custName);
    if (pCodeNorm && cCode && pCodeNorm === cCode) return true;
    if (pNameNorm && cName && pNameNorm === cName) return true;
    // Allow matching when user selected "CODE - NAME"
    if (pNameNorm && cName && pNameNorm.length >= 5 && cName.length >= 5) {
      if (pNameNorm.includes(cName) || cName.includes(pNameNorm)) return true;
    }
    return false;
  };

  const lines: UnifiedSaleLine[] = [];

  for (const s of params.distributionSales || []) {
    if (!matchesCustomer(s.custCode, s.custName)) continue;
    const totalUnits = Math.max(0, Number(s.unit) || 0) + Math.max(0, Number(s.bonus) || 0);
    if (totalUnits <= 0) continue;
    const batchCode = parseBatchToken(s.batch);
    lines.push({
      custCodeNorm: normText(s.custCode),
      custNameNorm: normText(s.custName),
      prodCodeNorm: normText(s.prodCode),
      prodCode: (s.prodCode || '').trim(),
      prodNameNorm: normText(s.prodName),
      prodName: (s.prodName || '').trim(),
      company: (s.company || 'GENERAL').trim() || 'GENERAL',
      batchNorm: normText(batchCode),
      batchCode,
      qty: totalUnits,
      rate: Number(s.tradePrice) || Number(s.price) || 0,
      invoiceNo: (s.invoiceNo || '').trim(),
      date: (s.isoDate || s.date || '').slice(0, 10),
    });
  }

  const invoices = params.invoices || [];
  const itemsMap = params.invoiceItemsById || {};
  for (const inv of invoices) {
    if (inv.status === 'void' || inv.status === 'draft') continue;
    if (!matchesCustomer(undefined, inv.customerName) && !matchesCustomer(undefined, inv.settlementPartyName)) {
      continue;
    }
    const items = itemsMap[inv.id] || [];
    for (const it of items) {
      const totalUnits = Math.max(0, Number(it.quantity) || 0) + Math.max(0, Number(it.bonus) || 0);
      if (totalUnits <= 0) continue;
      const batchCode = parseBatchToken(it.batchExp);
      lines.push({
        custCodeNorm: '',
        custNameNorm: normText(inv.customerName),
        prodCodeNorm: normText(it.sku),
        prodCode: (it.sku || '').trim(),
        prodNameNorm: normText(it.productName),
        prodName: (it.productName || '').trim(),
        company: 'GENERAL',
        batchNorm: normText(batchCode),
        batchCode,
        qty: totalUnits,
        rate: Number(it.unitPrice) || 0,
        invoiceNo: (inv.invoiceNumber || '').trim(),
        date: (inv.issueDate || '').slice(0, 10),
      });
    }
  }

  return lines;
}

function sumAlreadyReturnedQty(params: {
  partyCode?: string;
  partyName: string;
  prodCode?: string;
  prodName?: string;
  batchNorm: string;
  existingReturns: PharmaReturn[];
  excludeReturnId?: string;
}): number {
  const pCodeNorm = normText(params.partyCode);
  const pNameNorm = normText(params.partyName);
  const itemCodeNorm = normText(params.prodCode);
  const itemNameNorm = normText(params.prodName);

  let total = 0;
  for (const r of params.existingReturns || []) {
    if (r.id === params.excludeReturnId) continue;
    if (r.returnType !== 'sales_return' || r.status === 'rejected') continue;
    const rc = normText(r.partyCode);
    const rn = normText(r.partyName);
    const sameParty =
      (pCodeNorm && rc && pCodeNorm === rc) ||
      (pNameNorm && rn && pNameNorm === rn);
    if (!sameParty) continue;

    const sameItem =
      (itemCodeNorm && normText(r.prodCode) === itemCodeNorm) ||
      (itemNameNorm && normText(r.prodName) === itemNameNorm);
    if (!sameItem) continue;

    const rb = normText(parseBatchToken(r.batchCode));
    if (rb !== params.batchNorm) continue;

    total += Math.max(0, Number(r.verifiedQty ?? r.qty) || 0);
  }
  return total;
}

export function getCustomerPurchasedItems(params: {
  partyCode?: string;
  partyName: string;
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  existingReturns?: PharmaReturn[];
}): CustomerPurchasedItem[] {
  const saleLines = collectCustomerSaleLines(params);
  if (saleLines.length === 0) return [];

  const byItem = new Map<
    string,
    {
      prodCode: string;
      prodName: string;
      company: string;
      totalSoldQty: number;
      lastDate: string;
      lastRate?: number;
      batches: Map<string, CustomerPurchasedBatch>;
    }
  >();

  for (const line of saleLines) {
    const itemKey = line.prodCodeNorm || line.prodNameNorm;
    if (!itemKey) continue;
    let bucket = byItem.get(itemKey);
    if (!bucket) {
      bucket = {
        prodCode: line.prodCode || line.prodName,
        prodName: line.prodName || line.prodCode,
        company: line.company,
        totalSoldQty: 0,
        lastDate: line.date,
        lastRate: line.rate > 0 ? line.rate : undefined,
        batches: new Map(),
      };
      byItem.set(itemKey, bucket);
    }
    bucket.totalSoldQty += line.qty;
    if (line.date >= bucket.lastDate && line.rate > 0) {
      bucket.lastDate = line.date;
      bucket.lastRate = line.rate;
    }

    const bKey = line.batchNorm || 'NO_BATCH';
    const existingBatch = bucket.batches.get(bKey);
    if (!existingBatch) {
      bucket.batches.set(bKey, {
        batchCode: line.batchCode || '',
        soldQty: line.qty,
        alreadyReturnedQty: 0,
        remainingReturnableQty: line.qty,
        lastDate: line.date,
        lastInvoiceNo: line.invoiceNo || undefined,
        lastRate: line.rate > 0 ? line.rate : undefined,
        company: line.company,
      });
    } else {
      existingBatch.soldQty += line.qty;
      if (line.date >= existingBatch.lastDate) {
        existingBatch.lastDate = line.date;
        if (line.invoiceNo) existingBatch.lastInvoiceNo = line.invoiceNo;
        if (line.rate > 0) existingBatch.lastRate = line.rate;
      }
    }
  }

  const existingReturns = params.existingReturns || [];
  const results: CustomerPurchasedItem[] = [];
  for (const bucket of byItem.values()) {
    const batches: CustomerPurchasedBatch[] = [];
    for (const b of bucket.batches.values()) {
      const returned = sumAlreadyReturnedQty({
        partyCode: params.partyCode,
        partyName: params.partyName,
        prodCode: bucket.prodCode,
        prodName: bucket.prodName,
        batchNorm: normText(b.batchCode),
        existingReturns,
      });
      batches.push({
        ...b,
        alreadyReturnedQty: returned,
        remainingReturnableQty: Math.max(0, b.soldQty - returned),
      });
    }
    batches.sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
    results.push({
      prodCode: bucket.prodCode,
      prodName: bucket.prodName,
      company: bucket.company,
      totalSoldQty: bucket.totalSoldQty,
      lastRate: bucket.lastRate,
      batches,
    });
  }

  return results.sort((a, b) => a.prodName.localeCompare(b.prodName));
}

export function checkSalesReturnEligibility(params: {
  partyCode?: string;
  partyName: string;
  prodCode?: string;
  prodName?: string;
  batchCode?: string;
  qty: number;
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  existingReturns?: PharmaReturn[];
  excludeReturnId?: string;
}): SalesReturnEligibilityResult {
  const cleanQty = Math.max(0, Number(params.qty) || 0);
  const saleLines = collectCustomerSaleLines(params);

  if (saleLines.length === 0) {
    return {
      eligible: false,
      status: 'customer_no_history',
      soldQty: 0,
      alreadyReturnedQty: 0,
      remainingReturnableQty: 0,
      customerBatchesForItem: [],
      reason: 'Is customer ka koi past sale record nahi mila. Return ke liye Admin approval zaroori hai.',
    };
  }

  const itemCodeNorm = normText(params.prodCode);
  const itemNameNorm = normText(params.prodName);
  const itemLines = saleLines.filter((l) => {
    if (itemCodeNorm && l.prodCodeNorm && l.prodCodeNorm === itemCodeNorm) return true;
    if (itemNameNorm && l.prodNameNorm && l.prodNameNorm === itemNameNorm) return true;
    return false;
  });

  if (itemLines.length === 0) {
    return {
      eligible: false,
      status: 'item_not_sold',
      soldQty: 0,
      alreadyReturnedQty: 0,
      remainingReturnableQty: 0,
      customerBatchesForItem: [],
      reason: 'Customer ne yeh item past mein kabhi purchase nahi kiya. Admin approval bhejein.',
    };
  }

  // Group available batches for this customer + item
  const batchMap = new Map<string, CustomerPurchasedBatch>();
  for (const l of itemLines) {
    const bKey = l.batchNorm || 'NO_BATCH';
    const prev = batchMap.get(bKey);
    if (!prev) {
      batchMap.set(bKey, {
        batchCode: l.batchCode || '',
        soldQty: l.qty,
        alreadyReturnedQty: 0,
        remainingReturnableQty: l.qty,
        lastDate: l.date,
        lastInvoiceNo: l.invoiceNo || undefined,
        lastRate: l.rate > 0 ? l.rate : undefined,
        company: l.company,
      });
    } else {
      prev.soldQty += l.qty;
      if (l.date >= prev.lastDate) {
        prev.lastDate = l.date;
        if (l.invoiceNo) prev.lastInvoiceNo = l.invoiceNo;
        if (l.rate > 0) prev.lastRate = l.rate;
      }
    }
  }
  const customerBatchesForItem: CustomerPurchasedBatch[] = [];
  for (const b of batchMap.values()) {
    const ret = sumAlreadyReturnedQty({
      partyCode: params.partyCode,
      partyName: params.partyName,
      prodCode: params.prodCode,
      prodName: params.prodName,
      batchNorm: normText(b.batchCode),
      existingReturns: params.existingReturns || [],
      excludeReturnId: params.excludeReturnId,
    });
    customerBatchesForItem.push({
      ...b,
      alreadyReturnedQty: ret,
      remainingReturnableQty: Math.max(0, b.soldQty - ret),
    });
  }
  customerBatchesForItem.sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));

  const reqBatchNorm = normText(parseBatchToken(params.batchCode));
  const matchedBatch = reqBatchNorm
    ? customerBatchesForItem.find((b) => normText(b.batchCode) === reqBatchNorm)
    : undefined;

  if (!reqBatchNorm || !matchedBatch) {
    const knownBatches = customerBatchesForItem
      .map((b) => b.batchCode)
      .filter(Boolean)
      .slice(0, 5)
      .join(', ');
    return {
      eligible: false,
      status: 'batch_mismatch',
      soldQty: 0,
      alreadyReturnedQty: 0,
      remainingReturnableQty: 0,
      customerBatchesForItem,
      reason: knownBatches
        ? `Yeh batch customer ko sale nahi hui. Sold batches: ${knownBatches}. Admin approval ke baghair return allow nahi.`
        : 'Valid batch enter karein jo customer ko sale hui ho, warna Admin approval bhejein.',
    };
  }

  if (cleanQty > matchedBatch.remainingReturnableQty) {
    return {
      eligible: false,
      status: 'qty_exceeded',
      soldQty: matchedBatch.soldQty,
      alreadyReturnedQty: matchedBatch.alreadyReturnedQty,
      remainingReturnableQty: matchedBatch.remainingReturnableQty,
      matchedInvoiceNo: matchedBatch.lastInvoiceNo,
      matchedSaleDate: matchedBatch.lastDate,
      matchedRate: matchedBatch.lastRate,
      customerBatchesForItem,
      reason: `Batch ${matchedBatch.batchCode} ke sirf ${matchedBatch.remainingReturnableQty} returnable units baaqi hain (Sold: ${matchedBatch.soldQty}, Pehle return: ${matchedBatch.alreadyReturnedQty}). Extra qty ke liye Admin approval zaroori hai.`,
    };
  }

  return {
    eligible: true,
    status: 'matched',
    soldQty: matchedBatch.soldQty,
    alreadyReturnedQty: matchedBatch.alreadyReturnedQty,
    remainingReturnableQty: matchedBatch.remainingReturnableQty,
    matchedInvoiceNo: matchedBatch.lastInvoiceNo,
    matchedSaleDate: matchedBatch.lastDate,
    matchedRate: matchedBatch.lastRate,
    customerBatchesForItem,
    reason: `Verified sale: Customer bought ${matchedBatch.soldQty} units of batch ${matchedBatch.batchCode}${matchedBatch.lastInvoiceNo ? ` (Inv #${matchedBatch.lastInvoiceNo})` : ''}. Returnable left: ${matchedBatch.remainingReturnableQty}.`,
  };
}
