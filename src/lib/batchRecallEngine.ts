import type { BatchRecall, Customer, DistributionSale, StockBatch } from '../types/erp';

export interface RecallStockImpact {
  batchId: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  expiryDate: string;
  closingUnits: number;
  closingBonus: number;
  unitRate: number;
  stockValue: number;
}

export interface RecallPharmacyImpact {
  custCode: string;
  custName: string;
  phone: string;
  address: string;
  invoiceNos: string[];
  totalUnits: number;
  totalBonus: number;
  totalValue: number;
  lastDate: string;
}

export interface BatchRecallImpactSummary {
  warehouseBatches: RecallStockImpact[];
  warehouseUnits: number;
  warehouseBonus: number;
  warehouseValue: number;
  affectedPharmacies: RecallPharmacyImpact[];
  soldUnits: number;
  soldBonus: number;
  soldValue: number;
}

function normCode(v?: string): string {
  return (v ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Returns the first active recall/quarantine notice matching the given product code & batch code,
 * or null if the batch is clear for billing.
 */
export function findActiveBatchRecall(
  prodCode: string | undefined,
  batchCode: string | undefined,
  recalls: BatchRecall[] | undefined
): BatchRecall | null {
  if (!recalls || recalls.length === 0) return null;
  const targetProd = normCode(prodCode);
  const targetBatch = normCode(batchCode);
  if (!targetBatch || targetBatch === 'DEFAULT') return null;

  for (const r of recalls) {
    if (r.status !== 'active') continue;
    const rBatch = normCode(r.batchCode);
    if (!rBatch || rBatch !== targetBatch) continue;
    const rProd = normCode(r.prodCode);
    if (!rProd || !targetProd || rProd === targetProd) {
      return r;
    }
  }
  return null;
}

/**
 * Traces both remaining warehouse stock and every pharmacy that received the recalled batch.
 */
export function traceBatchRecallImpact(
  recall: Pick<BatchRecall, 'prodCode' | 'prodName' | 'batchCode'>,
  stockBatches: StockBatch[],
  distributionSales: DistributionSale[],
  customers: Customer[]
): BatchRecallImpactSummary {
  const targetProd = normCode(recall.prodCode);
  const targetBatch = normCode(recall.batchCode);

  const warehouseBatches: RecallStockImpact[] = [];
  let warehouseUnits = 0;
  let warehouseBonus = 0;
  let warehouseValue = 0;

  for (const b of stockBatches) {
    if (normCode(b.batchCode) !== targetBatch) continue;
    if (targetProd && normCode(b.prodCode) !== targetProd) continue;
    const units = Math.max(0, Number(b.closingUnits) || 0);
    const bonus = Math.max(0, Number(b.closingBonus) || 0);
    const rate = Number(b.tp) || Number(b.batchPrice) || 0;
    const value = Math.round(units * rate * 100) / 100;
    warehouseUnits += units;
    warehouseBonus += bonus;
    warehouseValue += value;
    warehouseBatches.push({
      batchId: b.id,
      prodCode: b.prodCode,
      prodName: b.prodName || recall.prodName,
      batchCode: b.batchCode,
      expiryDate: b.expiryDate || '',
      closingUnits: units,
      closingBonus: bonus,
      unitRate: rate,
      stockValue: value,
    });
  }

  const custByCode = new Map<string, Customer>();
  const custByName = new Map<string, Customer>();
  for (const c of customers) {
    if (c.custCode) custByCode.set(normCode(c.custCode), c);
    if (c.company) custByName.set(c.company.trim().toLowerCase(), c);
    if (c.name) custByName.set(c.name.trim().toLowerCase(), c);
  }

  const pharmacyMap = new Map<string, RecallPharmacyImpact>();
  let soldUnits = 0;
  let soldBonus = 0;
  let soldValue = 0;

  for (const s of distributionSales) {
    if (normCode(s.batch) !== targetBatch) continue;
    if (targetProd && normCode(s.prodCode) !== targetProd) continue;
    const key = normCode(s.custCode) || (s.custName || 'UNKNOWN').trim().toUpperCase();
    const matchedCust =
      custByCode.get(normCode(s.custCode)) ||
      custByName.get((s.custName || '').trim().toLowerCase());
    const units = Number(s.unit) || 0;
    const bonus = Number(s.bonus) || 0;
    const value = Number(s.netValue) || 0;
    const dateStr = s.isoDate || s.date || '';

    soldUnits += units;
    soldBonus += bonus;
    soldValue += value;

    const existing = pharmacyMap.get(key);
    if (existing) {
      if (s.invoiceNo && !existing.invoiceNos.includes(s.invoiceNo)) {
        existing.invoiceNos.push(s.invoiceNo);
      }
      existing.totalUnits += units;
      existing.totalBonus += bonus;
      existing.totalValue += value;
      if (dateStr > existing.lastDate) existing.lastDate = dateStr;
      if (!existing.phone && (s.custPhone || matchedCust?.phone)) {
        existing.phone = s.custPhone || matchedCust?.phone || '';
      }
    } else {
      pharmacyMap.set(key, {
        custCode: s.custCode || '',
        custName: s.custName || matchedCust?.company || matchedCust?.name || 'Pharmacy',
        phone: s.custPhone || matchedCust?.phone || '',
        address: [s.custAdd1, s.custAdd2].filter(Boolean).join(', ') || matchedCust?.address || '',
        invoiceNos: s.invoiceNo ? [s.invoiceNo] : [],
        totalUnits: units,
        totalBonus: bonus,
        totalValue: value,
        lastDate: dateStr,
      });
    }
  }

  const affectedPharmacies = Array.from(pharmacyMap.values()).sort(
    (a, b) => b.totalUnits - a.totalUnits || a.custName.localeCompare(b.custName)
  );

  return {
    warehouseBatches,
    warehouseUnits,
    warehouseBonus,
    warehouseValue: Math.round(warehouseValue * 100) / 100,
    affectedPharmacies,
    soldUnits,
    soldBonus,
    soldValue: Math.round(soldValue * 100) / 100,
  };
}

export function buildRecallWhatsAppNotice(
  recall: Pick<BatchRecall, 'recallNumber' | 'prodName' | 'batchCode' | 'company' | 'authorityRef' | 'reason'>,
  pharmacy: RecallPharmacyImpact
): string {
  const refPart = recall.authorityRef ? ` (Ref: ${recall.authorityRef})` : '';
  const invs = pharmacy.invoiceNos.slice(0, 8).join(', ');
  return [
    `URGENT BATCH RECALL NOTICE — ${recall.recallNumber}${refPart}`,
    `Dear ${pharmacy.custName},`,
    `Please immediately stop dispensing / quarantine:`,
    `Item: ${recall.prodName} (${recall.company})`,
    `Batch: ${recall.batchCode}`,
    `Supplied Qty: ${pharmacy.totalUnits} (+${pharmacy.totalBonus} bonus)${invs ? ` | Inv: ${invs}` : ''}`,
    `Reason: ${recall.reason}`,
    `Our representative will arrange pickup & return adjustment.`,
  ].join('\n');
}
