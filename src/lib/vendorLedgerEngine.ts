export interface VendorLedgerVendorInput {
  id: string;
  company: string;
  name?: string;
}

export interface VendorLedgerPurchaseInput {
  id: string;
  vendorId: string;
  vendorName: string;
  poNumber: string;
  grnNumber?: string;
  companyInvoiceNo?: string;
  companyInvoiceDate?: string;
  orderDate: string;
  status: string;
  subtotal?: number;
  salesTaxAmount?: number;
  wht236gAmount?: number;
  totalAmount: number;
  totalCartons?: number;
  cartonAdjustmentTotal?: number;
  remarks?: string;
  notes?: string;
}

export interface VendorLedgerCashInput {
  id: string;
  entryDate: string;
  type: 'in' | 'out';
  category: string;
  partyName: string;
  originalPartyId?: string;
  originalPartyName?: string;
  amount: number;
  notes?: string;
}

export type VendorLedgerEntryType = 'purchase' | 'payment' | 'refund';

export interface VendorLedgerRow {
  id: string;
  date: string;
  vendorId: string;
  vendorName: string;
  type: VendorLedgerEntryType;
  refNo: string;
  poNumber: string;
  companyInvoiceNo: string;
  description: string;
  status: string;
  salesTaxAmount: number;
  wht236gAmount: number;
  purchaseCredit: number; // increases payable
  paymentDebit: number;   // reduces payable
  runningBalance: number;
}

export interface VendorLedgerSummaryRow {
  vendorId: string;
  vendorName: string;
  grnCount: number;
  paymentCount: number;
  openingBalance: number;
  totalPurchases: number;
  totalSalesTax: number;
  totalWht236g: number;
  totalPayments: number;
  closingBalance: number;
  lastActivityDate: string;
}

export interface VendorLedgerResult {
  openingBalance: number;
  totalPurchases: number;
  totalSalesTax: number;
  totalWht236g: number;
  totalPayments: number;
  closingBalance: number;
  rows: VendorLedgerRow[];
  vendorSummaries: VendorLedgerSummaryRow[];
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function norm(s?: string | null): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchVendorForCash(
  entry: VendorLedgerCashInput,
  vendors: VendorLedgerVendorInput[]
): VendorLedgerVendorInput | null {
  if (entry.category !== 'Supplier Payment') return null;

  if (entry.originalPartyId) {
    const byId = vendors.find((v) => v.id === entry.originalPartyId);
    if (byId) return byId;
  }

  const partyCandidates = [norm(entry.originalPartyName), norm(entry.partyName)].filter(Boolean);
  for (const candidate of partyCandidates) {
    const match = vendors.find(
      (v) => norm(v.company) === candidate || (v.name && norm(v.name) === candidate)
    );
    if (match) return match;
  }
  return null;
}

export interface BuildVendorLedgerOptions {
  vendors: VendorLedgerVendorInput[];
  purchaseOrders: VendorLedgerPurchaseInput[];
  cashBookEntries: VendorLedgerCashInput[];
  vendorId?: string;
  fromDate?: string;
  toDate?: string;
  receivedOnly?: boolean;
  search?: string;
}

interface RawLedgerEvent {
  id: string;
  date: string;
  vendorId: string;
  vendorName: string;
  type: VendorLedgerEntryType;
  refNo: string;
  poNumber: string;
  companyInvoiceNo: string;
  description: string;
  status: string;
  salesTaxAmount: number;
  wht236gAmount: number;
  purchaseCredit: number;
  paymentDebit: number;
}

export function buildVendorLedger(opts: BuildVendorLedgerOptions): VendorLedgerResult {
  const fromDate = (opts.fromDate || '').trim();
  const toDate = (opts.toDate || '').trim();
  const selectedVendorId = (opts.vendorId || '').trim();
  const needle = norm(opts.search);

  const rawEvents: RawLedgerEvent[] = [];

  // 1. Purchase / GRN credits (increases vendor payable)
  for (const po of opts.purchaseOrders) {
    if (po.status === 'cancelled') continue;
    if (opts.receivedOnly && po.status !== 'received' && po.status !== 'approved') continue;
    const total = round2(Math.max(0, Number(po.totalAmount) || 0));
    const st = round2(Math.max(0, Number(po.salesTaxAmount) || 0));
    const wht = round2(Math.max(0, Number(po.wht236gAmount) || 0));
    const adj = Number(po.cartonAdjustmentTotal) || 0;
    const remarkPart = (po.remarks || po.notes || '').trim();
    const parts: string[] = [];
    if (po.grnNumber) parts.push(`GRN ${po.grnNumber}`);
    if (po.companyInvoiceNo) parts.push(`Comp Inv ${po.companyInvoiceNo}`);
    if (adj !== 0) parts.push(`Ctn Adj ${adj > 0 ? `+${adj}` : adj}`);
    if (remarkPart) parts.push(remarkPart);

    rawEvents.push({
      id: `po_${po.id}`,
      date: (po.orderDate || '').slice(0, 10),
      vendorId: po.vendorId,
      vendorName: po.vendorName,
      type: 'purchase',
      refNo: po.grnNumber || po.poNumber,
      poNumber: po.poNumber,
      companyInvoiceNo: (po.companyInvoiceNo || '').trim(),
      description: parts.join(' · ') || `Purchase ${po.poNumber}`,
      status: po.status,
      salesTaxAmount: st,
      wht236gAmount: wht,
      purchaseCredit: total,
      paymentDebit: 0,
    });
  }

  // 2. Supplier Payments from Cash Book (reduces vendor payable; 'in' = refund/reversal)
  for (const cb of opts.cashBookEntries) {
    const matched = matchVendorForCash(cb, opts.vendors);
    if (!matched) continue;
    const amt = round2(Math.max(0, Number(cb.amount) || 0));
    if (amt <= 0) continue;
    const isOut = cb.type === 'out';
    rawEvents.push({
      id: `cb_${cb.id}`,
      date: (cb.entryDate || '').slice(0, 10),
      vendorId: matched.id,
      vendorName: matched.company,
      type: isOut ? 'payment' : 'refund',
      refNo: `CB-${cb.id.slice(-6).toUpperCase()}`,
      poNumber: '',
      companyInvoiceNo: '',
      description: (cb.notes || '').trim() || (isOut ? 'Supplier Payment (Cash Book)' : 'Supplier Refund / Adjustment'),
      status: 'posted',
      salesTaxAmount: 0,
      wht236gAmount: 0,
      purchaseCredit: isOut ? 0 : amt,
      paymentDebit: isOut ? amt : 0,
    });
  }

  // Sort chronologically (purchases before payments on the same date for intuitive running balance)
  const typeOrder: Record<VendorLedgerEntryType, number> = {
    purchase: 0,
    refund: 1,
    payment: 2,
  };
  rawEvents.sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    if (cmp !== 0) return cmp;
    const tCmp = typeOrder[a.type] - typeOrder[b.type];
    if (tCmp !== 0) return tCmp;
    return a.refNo.localeCompare(b.refNo);
  });

  // Build per-vendor summaries across all vendors (respecting date range)
  const summaryMap = new Map<string, VendorLedgerSummaryRow>();
  for (const v of opts.vendors) {
    summaryMap.set(v.id, {
      vendorId: v.id,
      vendorName: v.company,
      grnCount: 0,
      paymentCount: 0,
      openingBalance: 0,
      totalPurchases: 0,
      totalSalesTax: 0,
      totalWht236g: 0,
      totalPayments: 0,
      closingBalance: 0,
      lastActivityDate: '',
    });
  }

  for (const ev of rawEvents) {
    if (toDate && ev.date > toDate) continue;
    let s = summaryMap.get(ev.vendorId);
    if (!s) {
      s = {
        vendorId: ev.vendorId,
        vendorName: ev.vendorName,
        grnCount: 0,
        paymentCount: 0,
        openingBalance: 0,
        totalPurchases: 0,
        totalSalesTax: 0,
        totalWht236g: 0,
        totalPayments: 0,
        closingBalance: 0,
        lastActivityDate: '',
      };
      summaryMap.set(ev.vendorId, s);
    }

    const delta = round2(ev.purchaseCredit - ev.paymentDebit);
    if (fromDate && ev.date < fromDate) {
      s.openingBalance = round2(s.openingBalance + delta);
      s.closingBalance = round2(s.closingBalance + delta);
      continue;
    }

    if (ev.type === 'purchase') {
      s.grnCount += 1;
      s.totalPurchases = round2(s.totalPurchases + ev.purchaseCredit);
      s.totalSalesTax = round2(s.totalSalesTax + ev.salesTaxAmount);
      s.totalWht236g = round2(s.totalWht236g + ev.wht236gAmount);
    } else if (ev.type === 'payment') {
      s.paymentCount += 1;
      s.totalPayments = round2(s.totalPayments + ev.paymentDebit);
    } else {
      s.totalPurchases = round2(s.totalPurchases + ev.purchaseCredit);
    }
    s.closingBalance = round2(s.closingBalance + delta);
    if (!s.lastActivityDate || ev.date > s.lastActivityDate) {
      s.lastActivityDate = ev.date;
    }
  }

  const vendorSummaries = Array.from(summaryMap.values())
    .filter((s) => !selectedVendorId || s.vendorId === selectedVendorId)
    .filter((s) => s.grnCount > 0 || s.paymentCount > 0 || s.openingBalance !== 0 || s.closingBalance !== 0)
    .sort((a, b) => b.closingBalance - a.closingBalance || a.vendorName.localeCompare(b.vendorName));

  // Build detailed running statement rows
  let openingBalance = 0;
  let runningBalance = 0;
  let totalPurchases = 0;
  let totalSalesTax = 0;
  let totalWht236g = 0;
  let totalPayments = 0;
  const rows: VendorLedgerRow[] = [];

  for (const ev of rawEvents) {
    if (selectedVendorId && ev.vendorId !== selectedVendorId) continue;
    if (toDate && ev.date > toDate) continue;
    const delta = round2(ev.purchaseCredit - ev.paymentDebit);
    if (fromDate && ev.date < fromDate) {
      openingBalance = round2(openingBalance + delta);
      continue;
    }
    if (rows.length === 0) {
      runningBalance = openingBalance;
    }
    runningBalance = round2(runningBalance + delta);

    const matchesSearch =
      !needle ||
      norm(ev.refNo).includes(needle) ||
      norm(ev.poNumber).includes(needle) ||
      norm(ev.companyInvoiceNo).includes(needle) ||
      norm(ev.vendorName).includes(needle) ||
      norm(ev.description).includes(needle);

    if (matchesSearch) {
      totalPurchases = round2(totalPurchases + ev.purchaseCredit);
      totalSalesTax = round2(totalSalesTax + ev.salesTaxAmount);
      totalWht236g = round2(totalWht236g + ev.wht236gAmount);
      totalPayments = round2(totalPayments + ev.paymentDebit);
      rows.push({
        ...ev,
        runningBalance,
      });
    }
  }

  return {
    openingBalance,
    totalPurchases,
    totalSalesTax,
    totalWht236g,
    totalPayments,
    closingBalance: round2(openingBalance + totalPurchases - totalPayments),
    rows,
    vendorSummaries,
  };
}
