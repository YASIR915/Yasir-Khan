import type {
  AvailabilityDocument,
  AvailabilityLineItem,
  AvailabilityStatus,
} from '../types/erp';

export function formatAvailNumber(sequence: number): string {
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `AVAIL-${safeSeq}`;
}

export function parseAvailSequence(availNumber?: string): number {
  const m = /AVAIL[-_\s]*(\d+)/i.exec(availNumber || '');
  if (!m) return 0;
  return parseInt(m[1], 10) || 0;
}

export function computeNextAvailSequence(
  docs: Array<Pick<AvailabilityDocument, 'sequence' | 'availNumber'>>
): number {
  let maxSeq = 0;
  for (const d of docs) {
    const seq = Math.max(Number(d.sequence) || 0, parseAvailSequence(d.availNumber));
    if (seq > maxSeq) maxSeq = seq;
  }
  return maxSeq + 1;
}

export function calculateAvailabilityTotals(
  items: Array<Pick<AvailabilityLineItem, 'quantity' | 'bonus' | 'cartons' | 'unitPrice' | 'discountAmount'>>,
  taxRate = 0
): {
  subtotal: number;
  taxAmount: number;
  discountTotal: number;
  totalUnits: number;
  totalBonus: number;
  totalCartons: number;
  totalAmount: number;
} {
  let subtotal = 0;
  let discountTotal = 0;
  let totalUnits = 0;
  let totalBonus = 0;
  let totalCartons = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const bonus = Math.max(0, Number(item.bonus) || 0);
    const cartons = Math.max(0, Number(item.cartons) || 0);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const disc = Math.max(0, Number(item.discountAmount) || 0);
    const gross = qty * unitPrice;
    const lineNet = Math.max(0, gross - disc);
    subtotal += lineNet;
    discountTotal += disc;
    totalUnits += qty;
    totalBonus += bonus;
    totalCartons += cartons;
  }

  const safeTaxRate = Math.max(0, Math.min(100, Number(taxRate) || 0));
  const taxAmount = (subtotal * safeTaxRate) / 100;
  const totalAmount = subtotal + taxAmount;

  return {
    subtotal: Number(subtotal.toFixed(2)),
    taxAmount: Number(taxAmount.toFixed(2)),
    discountTotal: Number(discountTotal.toFixed(2)),
    totalUnits,
    totalBonus,
    totalCartons,
    totalAmount: Number(totalAmount.toFixed(2)),
  };
}

export function isAvailabilityCcvEligible(
  doc: Pick<AvailabilityDocument, 'status'>
): boolean {
  return doc.status === 'pending' || doc.status === 'partial';
}

export interface RemainingAvailabilityLine extends AvailabilityLineItem {
  lineIndex: number;
  remainingQty: number;
  remainingAmount: number;
}

export function getRemainingAvailabilityItems(
  doc: Pick<AvailabilityDocument, 'items'>
): RemainingAvailabilityLine[] {
  return (doc.items || []).map((item, idx) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const conv = Math.max(0, Number(item.convertedQty) || 0);
    const remainingQty = Math.max(0, qty - conv);
    const unitNet = qty > 0 ? Math.max(0, Number(item.lineTotal) || 0) / qty : Number(item.unitPrice) || 0;
    return {
      ...item,
      lineIndex: idx,
      remainingQty,
      remainingAmount: Number((remainingQty * unitNet).toFixed(2)),
    };
  });
}

export interface ConversionLineInput {
  lineIndex: number;
  soldQty: number;
}

export function validateConversionSelection(
  doc: Pick<AvailabilityDocument, 'status' | 'items'>,
  selection: ConversionLineInput[]
): { valid: boolean; error?: string; lines: Array<{ lineIndex: number; soldQty: number; item: AvailabilityLineItem }> } {
  if (doc.status === 'cancelled') {
    return { valid: false, error: 'Cancelled availability cannot be converted to a sale.', lines: [] };
  }
  if (doc.status === 'converted') {
    return { valid: false, error: 'This availability is already fully converted to sales.', lines: [] };
  }

  const lines: Array<{ lineIndex: number; soldQty: number; item: AvailabilityLineItem }> = [];
  for (const sel of selection) {
    const item = doc.items[sel.lineIndex];
    if (!item) continue;
    const qty = Math.max(0, Number(sel.soldQty) || 0);
    if (qty === 0) continue;
    const remaining = Math.max(0, (Number(item.quantity) || 0) - (Number(item.convertedQty) || 0));
    if (qty > remaining) {
      return {
        valid: false,
        error: `${item.productName}: sold qty (${qty}) exceeds pending remaining qty (${remaining}).`,
        lines: [],
      };
    }
    lines.push({ lineIndex: sel.lineIndex, soldQty: qty, item });
  }

  if (lines.length === 0) {
    return { valid: false, error: 'Enter sold qty (greater than 0) for at least one pending item.', lines: [] };
  }

  return { valid: true, lines };
}

export function applyAvailabilityConversion(
  doc: AvailabilityDocument,
  soldLines: Array<{ lineIndex: number; soldQty: number }>,
  invoiceId: string,
  invoiceNumber: string
): {
  status: AvailabilityStatus;
  items: AvailabilityLineItem[];
  convertedUnits: number;
  convertedAmount: number;
  convertedInvoiceIds: string[];
  convertedInvoiceNumbers: string[];
} {
  const soldByIdx = new Map<number, number>();
  for (const sl of soldLines) {
    soldByIdx.set(sl.lineIndex, (soldByIdx.get(sl.lineIndex) || 0) + Math.max(0, Number(sl.soldQty) || 0));
  }

  let addedAmount = 0;
  let allDone = true;
  let totalConvertedUnits = 0;

  const nextItems = (doc.items || []).map((item, idx) => {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const prevConv = Math.max(0, Number(item.convertedQty) || 0);
    const add = soldByIdx.get(idx) || 0;
    const nextConv = Math.min(qty, prevConv + add);
    const unitNet = qty > 0 ? Math.max(0, Number(item.lineTotal) || 0) / qty : Number(item.unitPrice) || 0;
    addedAmount += (nextConv - prevConv) * unitNet;
    totalConvertedUnits += nextConv;
    if (nextConv < qty) allDone = false;
    return {
      ...item,
      convertedQty: nextConv,
    };
  });

  const nextStatus: AvailabilityStatus = allDone
    ? 'converted'
    : totalConvertedUnits > 0
    ? 'partial'
    : 'pending';

  const prevIds = Array.isArray(doc.convertedInvoiceIds) ? doc.convertedInvoiceIds : [];
  const prevNos = Array.isArray(doc.convertedInvoiceNumbers) ? doc.convertedInvoiceNumbers : [];

  return {
    status: nextStatus,
    items: nextItems,
    convertedUnits: totalConvertedUnits,
    convertedAmount: Number(((Number(doc.convertedAmount) || 0) + addedAmount).toFixed(2)),
    convertedInvoiceIds: prevIds.includes(invoiceId) ? prevIds : [...prevIds, invoiceId],
    convertedInvoiceNumbers: prevNos.includes(invoiceNumber) ? prevNos : [...prevNos, invoiceNumber],
  };
}

export function getPendingSummary(docs: AvailabilityDocument[]): {
  pendingCount: number;
  partialCount: number;
  convertedCount: number;
  pendingUnits: number;
  pendingAmount: number;
} {
  let pendingCount = 0;
  let partialCount = 0;
  let convertedCount = 0;
  let pendingUnits = 0;
  let pendingAmount = 0;

  for (const d of docs) {
    if (d.status === 'pending') pendingCount += 1;
    else if (d.status === 'partial') partialCount += 1;
    else if (d.status === 'converted') convertedCount += 1;

    if (d.status === 'pending' || d.status === 'partial') {
      const rem = getRemainingAvailabilityItems(d);
      for (const line of rem) {
        pendingUnits += line.remainingQty;
        pendingAmount += line.remainingAmount;
      }
    }
  }

  return {
    pendingCount,
    partialCount,
    convertedCount,
    pendingUnits,
    pendingAmount: Number(pendingAmount.toFixed(2)),
  };
}
