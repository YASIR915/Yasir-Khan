import {
  ORG_ID,
  type DistributionSale,
  type Invoice,
  type InvoiceItem,
  type PharmaReturn,
  type PharmaReturnCondition,
  type StockBatch,
} from '../types/erp';
import { auth } from './firebase';
import { emitLiveSyncEvent } from './liveSyncClient';
import { createPharmaReturn } from './pharmaOpsService';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';
import type { ActorContext } from './erpService';
import { assertPortalWritable } from './devotechPortalMode';

export interface InvoiceLineForReturn {
  lineKey: string;
  prodCode: string;
  prodName: string;
  company: string;
  batchCode: string;
  expiryDate: string;
  soldQty: number;
  bonusQty: number;
  alreadyReturnedQty: number;
  maxReturnableQty: number;
  unitRate: number;
  netValue: number;
}

export interface InvoiceOptionForReturn {
  invoiceKey: string;
  invoiceNo: string;
  invoiceDate: string;
  custCode: string;
  custName: string;
  area: string;
  salesmanName: string;
  company: string;
  totalNetValue: number;
  lines: InvoiceLineForReturn[];
  source: 'distribution' | 'erp';
}

function norm(v?: string | null): string {
  return (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function computeReturnedMap(existingReturns: PharmaReturn[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of existingReturns) {
    if (r.returnType !== 'sales_return' || r.status === 'rejected') continue;
    const invNo = norm(r.soldRefInvoice || r.refNo);
    if (!invNo) continue;
    const qty = Number(r.verifiedQty ?? r.qty) || 0;
    const kExact = `${invNo}|${norm(r.prodCode)}|${norm(r.batchCode)}`;
    map.set(kExact, (map.get(kExact) || 0) + qty);
    const kProd = `${invNo}|${norm(r.prodCode)}|*`;
    map.set(kProd, (map.get(kProd) || 0) + qty);
  }
  return map;
}

export function buildInvoiceOptionsForReturn(params: {
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  stockBatches?: StockBatch[];
  existingReturns?: PharmaReturn[];
}): InvoiceOptionForReturn[] {
  const {
    distributionSales,
    invoices = [],
    invoiceItemsById = {},
    stockBatches = [],
    existingReturns = [],
  } = params;

  const returnedMap = computeReturnedMap(existingReturns);
  const expiryByProdBatch = new Map<string, string>();
  for (const b of stockBatches) {
    const key = `${norm(b.prodCode)}|${norm(b.batchCode)}`;
    if (b.expiryDate && !expiryByProdBatch.has(key)) {
      expiryByProdBatch.set(key, b.expiryDate);
    }
  }

  const distGrouped = new Map<string, DistributionSale[]>();
  for (const row of distributionSales) {
    const invNo = (row.invoiceNo || '').trim();
    if (!invNo) continue;
    const list = distGrouped.get(invNo) || [];
    list.push(row);
    distGrouped.set(invNo, list);
  }

  const options: InvoiceOptionForReturn[] = [];

  for (const [invoiceNo, rows] of distGrouped.entries()) {
    const first = rows[0];
    const invNorm = norm(invoiceNo);
    const lines: InvoiceLineForReturn[] = rows.map((row, idx) => {
      const prodCode = (row.prodCode || '').trim();
      const batchCode = (row.batch || '').trim().toUpperCase();
      const soldQty = Math.max(0, Number(row.unit) || 0);
      const bonusQty = Math.max(0, Number(row.bonus) || 0);
      const netValue = round2(Number(row.netValue) || soldQty * (Number(row.tradePrice) || Number(row.price) || 0));
      const unitRate =
        soldQty > 0
          ? round2(netValue / soldQty)
          : round2(Number(row.tradePrice) || Number(row.price) || 0);

      const retExact = returnedMap.get(`${invNorm}|${norm(prodCode)}|${norm(batchCode)}`) || 0;
      const retFallback = batchCode ? 0 : returnedMap.get(`${invNorm}|${norm(prodCode)}|*`) || 0;
      const alreadyReturnedQty = Math.max(0, retExact || retFallback);
      const maxReturnableQty = Math.max(0, soldQty - alreadyReturnedQty);
      const expiryDate = expiryByProdBatch.get(`${norm(prodCode)}|${norm(batchCode)}`) || '';

      return {
        lineKey: `${invoiceNo}-${idx}-${prodCode}-${batchCode}`,
        prodCode,
        prodName: (row.prodName || prodCode || 'Item').trim(),
        company: (row.company || 'GENERAL').trim(),
        batchCode,
        expiryDate,
        soldQty,
        bonusQty,
        alreadyReturnedQty,
        maxReturnableQty,
        unitRate,
        netValue,
      };
    });

    const totalNetValue = round2(lines.reduce((s, l) => s + l.netValue, 0));
    options.push({
      invoiceKey: `dist:${invoiceNo}`,
      invoiceNo,
      invoiceDate: first.isoDate || first.date || '',
      custCode: (first.custCode || '').trim(),
      custName: (first.custName || 'Party').trim(),
      area: (first.custAdd2 || first.custAdd1 || '').trim(),
      salesmanName: (first.bookerName || '').trim(),
      company: (first.company || 'GENERAL').trim(),
      totalNetValue,
      lines,
      source: 'distribution',
    });
  }

  // Also include ERP invoices that have line items and aren't already in distributionSales
  for (const inv of invoices) {
    const invNo = (inv.invoiceNumber || '').trim();
    if (!invNo || distGrouped.has(invNo)) continue;
    const items = invoiceItemsById[inv.id] || [];
    if (items.length === 0) continue;
    const invNorm = norm(invNo);
    const lines: InvoiceLineForReturn[] = items.map((it, idx) => {
      const prodCode = (it.productId || `ITEM-${idx + 1}`).trim();
      const soldQty = Math.max(0, Number(it.quantity) || 0);
      const unitRate = round2(Number(it.unitPrice) || 0);
      const alreadyReturnedQty = returnedMap.get(`${invNorm}|${norm(prodCode)}|*`) || 0;
      const maxReturnableQty = Math.max(0, soldQty - alreadyReturnedQty);
      return {
        lineKey: `${invNo}-erp-${idx}-${prodCode}`,
        prodCode,
        prodName: (it.productName || prodCode).trim(),
        company: 'GENERAL',
        batchCode: '',
        expiryDate: '',
        soldQty,
        bonusQty: 0,
        alreadyReturnedQty,
        maxReturnableQty,
        unitRate,
        netValue: round2(Number(it.lineTotal) || soldQty * unitRate),
      };
    });

    options.push({
      invoiceKey: `erp:${inv.id}`,
      invoiceNo: invNo,
      invoiceDate: inv.issueDate || '',
      custCode: '',
      custName: (inv.customerName || 'Party').trim(),
      area: '',
      salesmanName: '',
      company: 'GENERAL',
      totalNetValue: round2(Number(inv.totalAmount) || lines.reduce((s, l) => s + l.netValue, 0)),
      lines,
      source: 'erp',
    });
  }

  return options.sort(
    (a, b) =>
      String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || '')) ||
      String(b.invoiceNo || '').localeCompare(String(a.invoiceNo || ''))
  );
}

export interface InvoiceReturnLineSubmission {
  prodCode: string;
  prodName: string;
  company: string;
  batchCode: string;
  expiryDate: string;
  qty: number;
  rate: number;
  condition: PharmaReturnCondition;
  soldQtyRef: number;
  exceedsSold: boolean;
}

export async function submitInvoiceWiseSalesReturns(params: {
  actor: ActorContext;
  invoice: InvoiceOptionForReturn;
  returnDate: string;
  collectedByName: string;
  remarks: string;
  exceptionReason?: string;
  lines: InvoiceReturnLineSubmission[];
}): Promise<{ createdCount: number; totalAmount: number; requiresAdminApprovalCount: number }> {
  assertPortalWritable('Sales Return Entry');
  const { actor, invoice, returnDate, collectedByName, remarks, exceptionReason, lines } = params;
  if (lines.length === 0) throw new Error('Select at least one item with Return Qty > 0.');

  const cleanCollector = (collectedByName || invoice.salesmanName || actor.displayName || 'Staff')
    .trim()
    .slice(0, 100);
  const cleanRemarks = remarks.trim().slice(0, 300);
  const cleanException = (exceptionReason || '').trim().slice(0, 300);

  let createdCount = 0;
  let totalAmount = 0;
  let requiresAdminApprovalCount = 0;

  if (auth.currentUser) {
    for (const line of lines) {
      const needsAdmin = line.exceedsSold;
      await createPharmaReturn(actor, {
        returnType: 'sales_return',
        returnDate,
        company: line.company || invoice.company || 'GENERAL',
        partyName: invoice.custName,
        partyCode: invoice.custCode || undefined,
        prodCode: line.prodCode,
        prodName: line.prodName,
        batchCode: line.batchCode,
        expiryDate: line.expiryDate,
        qty: line.qty,
        rate: line.rate,
        condition: line.condition,
        refNo: invoice.invoiceNo,
        remarks: [
          `Invoice #${invoice.invoiceNo}`,
          invoice.area ? `Area: ${invoice.area}` : '',
          cleanRemarks,
        ]
          .filter(Boolean)
          .join(' | '),
        collectedByName: cleanCollector,
        matchStatus: needsAdmin ? 'qty_exceeded' : 'matched',
        soldRefInvoice: invoice.invoiceNo,
        soldQtyRef: line.soldQtyRef,
        requiresAdminApproval: needsAdmin,
        exceptionReason: needsAdmin ? cleanException || 'Return qty exceeds invoice qty' : undefined,
      });
      createdCount += 1;
      totalAmount += round2(line.qty * line.rate);
      if (needsAdmin) requiresAdminApprovalCount += 1;
    }
  } else {
    const nowIso = new Date().toISOString();
    const yr = (returnDate || nowIso.slice(0, 10)).slice(0, 4);
    const records = lines.map((line, idx) => {
      const id = `ret_inv_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
      const needsAdmin = line.exceedsSold;
      const amt = round2(line.qty * line.rate);
      totalAmount += amt;
      if (needsAdmin) requiresAdminApprovalCount += 1;
      return {
        id,
        orgId: ORG_ID,
        returnNumber: `SRN-${yr}-${String(Date.now() + idx).slice(-5)}`,
        returnType: 'sales_return',
        returnDate,
        company: (line.company || invoice.company || 'GENERAL').slice(0, 60),
        partyName: invoice.custName.slice(0, 140),
        partyCode: invoice.custCode ? invoice.custCode.slice(0, 40) : undefined,
        prodCode: line.prodCode.slice(0, 40),
        prodName: line.prodName.slice(0, 140),
        batchCode: line.batchCode.trim().toUpperCase().slice(0, 40),
        expiryDate: line.expiryDate.trim().slice(0, 20),
        qty: line.qty,
        rate: line.rate,
        totalAmount: amt,
        condition: line.condition,
        status: 'pending',
        erpAdjusted: false,
        refNo: invoice.invoiceNo.slice(0, 80),
        soldRefInvoice: invoice.invoiceNo.slice(0, 60),
        soldQtyRef: line.soldQtyRef,
        matchStatus: needsAdmin ? 'qty_exceeded' : 'matched',
        requiresAdminApproval: needsAdmin || undefined,
        exceptionReason: needsAdmin ? cleanException || 'Return qty exceeds invoice qty' : undefined,
        collectedByName: cleanCollector,
        remarks: [
          `Invoice #${invoice.invoiceNo}`,
          invoice.area ? `Area: ${invoice.area}` : '',
          cleanRemarks,
        ]
          .filter(Boolean)
          .join(' | ')
          .slice(0, 400),
        createdBy: actor.uid,
        createdByName: (actor.displayName || 'Staff').slice(0, 100),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    });

    const token = await getActiveBearerToken();
    const res = await fetch(resolveApiUrl('/api/erp/returns/create-batch'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token || ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ records }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload?.error || `Failed to save invoice-wise return (HTTP ${res.status}).`);
    }
    createdCount = records.length;
  }

  void emitLiveSyncEvent({
    module: 'warehouse',
    action: 'sales_return.invoice_wise_create',
    targetId: invoice.invoiceNo,
  });

  return {
    createdCount,
    totalAmount: round2(totalAmount),
    requiresAdminApprovalCount,
  };
}
