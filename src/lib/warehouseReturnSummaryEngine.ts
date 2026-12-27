import type {
  Customer,
  DistributionSale,
  PharmaReturn,
  PharmaReturnCondition,
} from '../types/erp';

export interface EnrichedPendingReturn {
  record: PharmaReturn;
  salesmanName: string;
  area: string;
  partyDisplay: string;
}

export interface PartyAllocationResult {
  returnId: string;
  returnNumber: string;
  partyName: string;
  partyCode?: string;
  returnDate: string;
  originalQty: number;
  deductedShortQty: number;
  approvedQty: number;
  rate: number;
  originalAmount: number;
  approvedAmount: number;
  action: 'approve' | 'cancel_zero';
}

export interface ReturnSummaryItemGroup {
  groupKey: string;
  company: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  expiryDate: string;
  condition: PharmaReturnCondition;
  rate: number;
  totalQty: number;
  totalAmount: number;
  invoiceCount: number;
  entries: EnrichedPendingReturn[];
}

export interface ReturnSummaryBatch {
  batchKey: string;
  salesmanName: string;
  area: string;
  invoiceCount: number;
  partyCount: number;
  totalUnits: number;
  totalAmount: number;
  returnIds: string[];
  items: ReturnSummaryItemGroup[];
}

function norm(v?: string | null): string {
  return (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function resolveReturnSalesmanAndArea(
  ret: PharmaReturn,
  customers: Customer[],
  distributionSales: DistributionSale[]
): { salesmanName: string; area: string } {
  const partyCodeNorm = norm(ret.partyCode);
  const partyNameNorm = norm(ret.partyName);

  const matchedCustomer = customers.find(
    (c) =>
      (partyCodeNorm && norm(c.custCode) === partyCodeNorm) ||
      (partyNameNorm && (norm(c.company) === partyNameNorm || norm(c.name) === partyNameNorm))
  );

  const matchedSale = distributionSales.find(
    (s) =>
      (partyCodeNorm && norm(s.custCode) === partyCodeNorm) ||
      (partyNameNorm && norm(s.custName) === partyNameNorm)
  );

  const salesmanName = (
    ret.collectedByName?.trim() ||
    matchedSale?.bookerName?.trim() ||
    'Unassigned Salesman'
  );
  const area = (
    matchedSale?.custAdd2?.trim() ||
    matchedSale?.custAdd1?.trim() ||
    matchedCustomer?.address?.trim() ||
    'General Area'
  );
  return { salesmanName, area };
}

/**
 * Group pending (unadjusted) sales returns into consolidated Warehouse Return Summaries
 * organized under Salesman + Area, aggregating identical items across multiple invoices.
 */
export function buildWarehouseReturnSummaries(
  pharmaReturns: PharmaReturn[],
  customers: Customer[] = [],
  distributionSales: DistributionSale[] = [],
  options?: { combineAllIntoOne?: boolean }
): ReturnSummaryBatch[] {
  const pending = pharmaReturns
    .filter((r) => r.returnType === 'sales_return' && r.status === 'pending' && !r.erpAdjusted)
    .sort((a, b) => {
      const dateCmp = String(a.returnDate || '').localeCompare(String(b.returnDate || ''));
      if (dateCmp !== 0) return dateCmp;
      const numCmp = String(a.returnNumber || '').localeCompare(String(b.returnNumber || ''));
      if (numCmp !== 0) return numCmp;
      return String(a.partyName || '').localeCompare(String(b.partyName || ''));
    });

  const enriched: EnrichedPendingReturn[] = pending.map((record) => {
    const { salesmanName, area } = resolveReturnSalesmanAndArea(record, customers, distributionSales);
    return {
      record,
      salesmanName,
      area,
      partyDisplay: record.partyName || record.partyCode || 'Party',
    };
  });

  const batchMap = new Map<string, EnrichedPendingReturn[]>();
  for (const e of enriched) {
    const key = options?.combineAllIntoOne
      ? 'ALL_PENDING::ALL_AREAS'
      : `${norm(e.salesmanName)}::${norm(e.area)}`;
    const arr = batchMap.get(key) || [];
    arr.push(e);
    batchMap.set(key, arr);
  }

  const batches: ReturnSummaryBatch[] = [];
  for (const [batchKey, entries] of batchMap.entries()) {
    const itemMap = new Map<string, EnrichedPendingReturn[]>();
    const partySet = new Set<string>();
    const returnIdSet = new Set<string>();
    let totalUnits = 0;
    let totalAmount = 0;

    for (const e of entries) {
      partySet.add(norm(e.record.partyCode || e.record.partyName));
      returnIdSet.add(e.record.id);
      totalUnits += Math.max(0, Number(e.record.qty) || 0);
      totalAmount += Math.max(0, Number(e.record.totalAmount) || (Number(e.record.qty) || 0) * (Number(e.record.rate) || 0));

      const iKey = [
        norm(e.record.company),
        norm(e.record.prodCode),
        norm(e.record.batchCode),
      ].join('|');
      const list = itemMap.get(iKey) || [];
      list.push(e);
      itemMap.set(iKey, list);
    }

    const items: ReturnSummaryItemGroup[] = Array.from(itemMap.entries())
      .map(([groupKey, list]) => {
        const first = list[0].record;
        const qtySum = list.reduce((s, x) => s + Math.max(0, Number(x.record.qty) || 0), 0);
        const amtSum = list.reduce(
          (s, x) =>
            s +
            (Number(x.record.totalAmount) ||
              (Number(x.record.qty) || 0) * (Number(x.record.rate) || 0)),
          0
        );
        return {
          groupKey,
          company: first.company || 'GENERAL',
          prodCode: first.prodCode || '',
          prodName: first.prodName || first.prodCode || 'Item',
          batchCode: first.batchCode || '',
          expiryDate: first.expiryDate || '',
          condition: first.condition || 'expired',
          rate: qtySum > 0 ? round2(amtSum / qtySum) : Number(first.rate) || 0,
          totalQty: qtySum,
          totalAmount: round2(amtSum),
          invoiceCount: list.length,
          entries: list,
        };
      })
      .sort((a, b) => a.company.localeCompare(b.company) || a.prodName.localeCompare(b.prodName));

    const salesmanLabel = options?.combineAllIntoOne
      ? 'All Salesmen (Combined)'
      : entries[0]?.salesmanName || 'Unassigned Salesman';
    const areaLabel = options?.combineAllIntoOne
      ? 'All Areas'
      : entries[0]?.area || 'General Area';

    batches.push({
      batchKey,
      salesmanName: salesmanLabel,
      area: areaLabel,
      invoiceCount: returnIdSet.size,
      partyCount: partySet.size,
      totalUnits,
      totalAmount: round2(totalAmount),
      returnIds: Array.from(returnIdSet),
      items,
    });
  }

  return batches.sort(
    (a, b) => b.invoiceCount - a.invoiceCount || a.salesmanName.localeCompare(b.salesmanName)
  );
}

/**
 * FIFO First-Party Shortage Allocation:
 * If total summary is 100 packs and Warehouse receives 99 packs (1 short),
 * deduct 1 pack automatically from the FIRST party return entry in order,
 * cascading to the next party only if the first party runs out.
 * If cancelled = true, sets every linked entry approvedQty = 0 (cancel_zero).
 */
export function allocateShortageFirstParty(
  entries: EnrichedPendingReturn[],
  physicalReceivedQty: number,
  options?: { cancelled?: boolean }
): {
  totalExpected: number;
  totalApproved: number;
  totalShortage: number;
  allocations: PartyAllocationResult[];
} {
  const totalExpected = entries.reduce((s, e) => s + Math.max(0, Number(e.record.qty) || 0), 0);
  const clampedPhysical = options?.cancelled
    ? 0
    : Math.max(0, Math.min(totalExpected, Math.round(Number(physicalReceivedQty) || 0)));
  let remainingShortage = Math.max(0, totalExpected - clampedPhysical);

  const allocations: PartyAllocationResult[] = entries.map((e) => {
    const origQty = Math.max(0, Number(e.record.qty) || 0);
    const rate = Math.max(0, Number(e.record.rate) || 0);
    const origAmount = round2(Number(e.record.totalAmount) || origQty * rate);
    const deducted = Math.min(origQty, remainingShortage);
    remainingShortage -= deducted;
    const approvedQty = origQty - deducted;
    const approvedAmount = round2(approvedQty * rate);
    return {
      returnId: e.record.id,
      returnNumber: e.record.returnNumber,
      partyName: e.record.partyName,
      partyCode: e.record.partyCode,
      returnDate: e.record.returnDate,
      originalQty: origQty,
      deductedShortQty: deducted,
      approvedQty,
      rate,
      originalAmount: origAmount,
      approvedAmount,
      action: approvedQty > 0 ? 'approve' : 'cancel_zero',
    };
  });

  return {
    totalExpected,
    totalApproved: clampedPhysical,
    totalShortage: Math.max(0, totalExpected - clampedPhysical),
    allocations,
  };
}
