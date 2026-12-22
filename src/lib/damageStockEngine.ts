import type { DamagedStockEntry, StockBatch } from '../types/erp';

function norm(v?: string): string {
  return (v ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Sums active (not yet transferred/disposed/restored) damaged units for a given product + batch.
 */
export function getActiveDamagedQty(
  prodCode: string | undefined,
  batchCode: string | undefined,
  damagedEntries: DamagedStockEntry[] | undefined
): number {
  if (!damagedEntries || damagedEntries.length === 0) return 0;
  const pNorm = norm(prodCode);
  const bNorm = norm(batchCode);
  if (!pNorm || !bNorm) return 0;

  let total = 0;
  for (const d of damagedEntries) {
    if (d.status !== 'in_damage' && d.status !== 'partial_out') continue;
    if (norm(d.prodCode) === pNorm && norm(d.batchCode) === bNorm) {
      total += Math.max(0, Number(d.remainingQty) || 0);
    }
  }
  return total;
}

/**
 * Checks if a batch has any damaged stock held and whether saleable stock is depleted (0 units left).
 * Used in Sales Invoice to exclude/block damaged stock while keeping it available in Damage Transfer Out.
 */
export function inspectBatchDamageHold(
  prodCode: string | undefined,
  batchCode: string | undefined,
  stockBatches: StockBatch[],
  damagedEntries: DamagedStockEntry[] | undefined
): {
  damagedQty: number;
  saleableQty: number | null;
  isFullyInDamage: boolean;
} {
  const damagedQty = getActiveDamagedQty(prodCode, batchCode, damagedEntries);
  if (damagedQty <= 0) {
    return { damagedQty: 0, saleableQty: null, isFullyInDamage: false };
  }
  const pNorm = norm(prodCode);
  const bNorm = norm(batchCode);
  const matched = stockBatches.filter(
    (b) => norm(b.prodCode) === pNorm && norm(b.batchCode) === bNorm
  );
  if (matched.length === 0) {
    return { damagedQty, saleableQty: null, isFullyInDamage: false };
  }
  const saleableQty = matched.reduce((sum, b) => sum + Math.max(0, Number(b.closingUnits) || 0), 0);
  return {
    damagedQty,
    saleableQty,
    isFullyInDamage: saleableQty <= 0,
  };
}
