import type { DistributionSale, Product, StockBatch } from '../types/erp.ts';
import { daysBetweenIso } from './salesOffersEngine.ts';

export type ReorderStatus = 'out_of_stock' | 'critical' | 'low' | 'healthy' | 'dead_stock';

export interface ReorderSuggestionRow {
  key: string;
  company: string;
  prodCode: string;
  prodName: string;
  currentStock: number;
  currentBonus: number;
  totalAvailable: number;
  unitsSoldWindow: number;
  bonusSoldWindow: number;
  avgDailySales: number;
  avgMonthlySales: number;
  daysOfCover: number | null;
  targetDays: number;
  suggestedQty: number;
  estUnitCost: number;
  estOrderValue: number;
  status: ReorderStatus;
  lastSaleDate: string;
}

export interface ReorderSummary {
  lookbackDays: number;
  targetCoverDays: number;
  rows: ReorderSuggestionRow[];
  outOfStock: ReorderSuggestionRow[];
  critical: ReorderSuggestionRow[];
  low: ReorderSuggestionRow[];
  healthy: ReorderSuggestionRow[];
  deadStock: ReorderSuggestionRow[];
  reorderCount: number;
  totalSuggestedUnits: number;
  totalEstimatedValue: number;
}

export const REORDER_LOOKBACK_PRESETS = [30, 60, 90] as const;
export const REORDER_COVER_PRESETS = [30, 45, 60, 90] as const;

const STORAGE_REORDER_PREFS = 'alharram_reorder_prefs_v1';

export function loadReorderPrefs(): { lookbackDays: number; targetCoverDays: number } {
  if (typeof localStorage === 'undefined') return { lookbackDays: 60, targetCoverDays: 45 };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_REORDER_PREFS) || '{}') as {
      lookbackDays?: number;
      targetCoverDays?: number;
    };
    const lookbackDays = [30, 60, 90].includes(Number(raw.lookbackDays)) ? Number(raw.lookbackDays) : 60;
    const cover = Number(raw.targetCoverDays);
    const targetCoverDays = Number.isFinite(cover) && cover >= 7 && cover <= 180 ? Math.round(cover) : 45;
    return { lookbackDays, targetCoverDays };
  } catch {
    return { lookbackDays: 60, targetCoverDays: 45 };
  }
}

export function saveReorderPrefs(lookbackDays: number, targetCoverDays: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      STORAGE_REORDER_PREFS,
      JSON.stringify({ lookbackDays, targetCoverDays })
    );
  } catch {
    // ignore storage errors
  }
}

function norm(s?: string): string {
  return (s || '').trim().toUpperCase();
}

export function computeReorderSuggestions(
  products: Product[],
  stockBatches: StockBatch[],
  distributionSales: DistributionSale[],
  todayIso: string,
  options?: {
    lookbackDays?: number;
    targetCoverDays?: number;
  }
): ReorderSummary {
  const lookbackDays = Math.max(7, Math.round(options?.lookbackDays ?? 60));
  const targetCoverDays = Math.max(7, Math.min(180, Math.round(options?.targetCoverDays ?? 45)));

  interface Acc {
    company: string;
    prodCode: string;
    prodName: string;
    stockUnits: number;
    stockBonus: number;
    hasBatchStock: boolean;
    productStockQty: number;
    unitsSold: number;
    bonusSold: number;
    lastSaleDate: string;
    unitCost: number;
  }

  const map = new Map<string, Acc>();

  const getOrCreate = (rawCode: string, rawName: string, rawCompany: string): Acc | null => {
    const code = norm(rawCode);
    const name = (rawName || rawCode || '').trim();
    const key = code || norm(name);
    if (!key) return null;
    let acc = map.get(key);
    if (!acc) {
      acc = {
        company: (rawCompany || 'GENERAL').trim() || 'GENERAL',
        prodCode: code || key,
        prodName: name || key,
        stockUnits: 0,
        stockBonus: 0,
        hasBatchStock: false,
        productStockQty: 0,
        unitsSold: 0,
        bonusSold: 0,
        lastSaleDate: '',
        unitCost: 0,
      };
      map.set(key, acc);
    } else {
      if (acc.company === 'GENERAL' && rawCompany) acc.company = rawCompany.trim();
      if (acc.prodName === acc.prodCode && name) acc.prodName = name;
    }
    return acc;
  };

  for (const p of products) {
    if (p.status === 'discontinued') continue;
    const acc = getOrCreate(p.sku, p.name, p.category);
    if (!acc) continue;
    acc.productStockQty += Math.max(0, Number(p.stockQty) || 0);
    const cost = Number(p.costPrice) || Number(p.unitPrice) || 0;
    if (cost > 0) acc.unitCost = cost;
  }

  for (const b of stockBatches) {
    const acc = getOrCreate(b.prodCode, b.prodName || '', b.company || '');
    if (!acc) continue;
    acc.hasBatchStock = true;
    acc.stockUnits += Math.max(0, Number(b.closingUnits) || 0);
    acc.stockBonus += Math.max(0, Number(b.closingBonus) || 0);
    const rate = Number(b.batchPrice) || Number(b.tp) || Number(b.mrp) || 0;
    if (acc.unitCost <= 0 && rate > 0) acc.unitCost = rate;
  }

  for (const s of distributionSales) {
    const saleDate = (s.isoDate || s.date || '').slice(0, 10);
    if (!saleDate) continue;
    const age = daysBetweenIso(saleDate, todayIso);
    if (age < 0 || age > lookbackDays) continue;

    const acc = getOrCreate(s.prodCode, s.prodName || '', s.company || '');
    if (!acc) continue;
    acc.unitsSold += Math.max(0, Number(s.unit) || 0);
    acc.bonusSold += Math.max(0, Number(s.bonus) || 0);
    if (saleDate > acc.lastSaleDate) acc.lastSaleDate = saleDate;
    if (acc.unitCost <= 0 && Number(s.tradePrice) > 0) acc.unitCost = Number(s.tradePrice);
  }

  const rows: ReorderSuggestionRow[] = [];
  const outOfStock: ReorderSuggestionRow[] = [];
  const critical: ReorderSuggestionRow[] = [];
  const low: ReorderSuggestionRow[] = [];
  const healthy: ReorderSuggestionRow[] = [];
  const deadStock: ReorderSuggestionRow[] = [];

  let totalSuggestedUnits = 0;
  let totalEstimatedValue = 0;

  for (const [key, acc] of map.entries()) {
    const currentStock = acc.hasBatchStock ? acc.stockUnits : acc.productStockQty;
    const currentBonus = acc.hasBatchStock ? acc.stockBonus : 0;
    const totalAvailable = currentStock + currentBonus;
    const totalDemand = acc.unitsSold + acc.bonusSold;
    const avgDailySales = totalDemand / lookbackDays;
    const avgMonthlySales = avgDailySales * 30;
    const daysOfCover =
      avgDailySales > 0 ? Math.floor(totalAvailable / avgDailySales) : null;

    let status: ReorderStatus;
    let suggestedQty = 0;

    if (totalDemand <= 0) {
      status = totalAvailable > 0 ? 'dead_stock' : 'healthy';
    } else if (totalAvailable <= 0) {
      status = 'out_of_stock';
      suggestedQty = Math.max(1, Math.ceil(avgDailySales * targetCoverDays));
    } else if (daysOfCover !== null && daysOfCover <= 7) {
      status = 'critical';
      suggestedQty = Math.max(0, Math.ceil(avgDailySales * targetCoverDays - totalAvailable));
    } else if (daysOfCover !== null && daysOfCover < Math.min(21, targetCoverDays)) {
      status = 'low';
      suggestedQty = Math.max(0, Math.ceil(avgDailySales * targetCoverDays - totalAvailable));
    } else {
      status = 'healthy';
    }

    const estOrderValue = Math.round(suggestedQty * acc.unitCost * 100) / 100;
    const row: ReorderSuggestionRow = {
      key,
      company: acc.company,
      prodCode: acc.prodCode,
      prodName: acc.prodName,
      currentStock,
      currentBonus,
      totalAvailable,
      unitsSoldWindow: acc.unitsSold,
      bonusSoldWindow: acc.bonusSold,
      avgDailySales: Math.round(avgDailySales * 100) / 100,
      avgMonthlySales: Math.round(avgMonthlySales * 10) / 10,
      daysOfCover,
      targetDays: targetCoverDays,
      suggestedQty,
      estUnitCost: Math.round(acc.unitCost * 100) / 100,
      estOrderValue,
      status,
      lastSaleDate: acc.lastSaleDate,
    };

    rows.push(row);
    if (status === 'out_of_stock') outOfStock.push(row);
    else if (status === 'critical') critical.push(row);
    else if (status === 'low') low.push(row);
    else if (status === 'dead_stock') deadStock.push(row);
    else healthy.push(row);

    if (suggestedQty > 0) {
      totalSuggestedUnits += suggestedQty;
      totalEstimatedValue += estOrderValue;
    }
  }

  const rank: Record<ReorderStatus, number> = {
    out_of_stock: 0,
    critical: 1,
    low: 2,
    healthy: 3,
    dead_stock: 4,
  };

  rows.sort((a, b) => {
    const r = rank[a.status] - rank[b.status];
    if (r !== 0) return r;
    if (a.estOrderValue !== b.estOrderValue) return b.estOrderValue - a.estOrderValue;
    return b.avgMonthlySales - a.avgMonthlySales;
  });

  return {
    lookbackDays,
    targetCoverDays,
    rows,
    outOfStock,
    critical,
    low,
    healthy,
    deadStock,
    reorderCount: outOfStock.length + critical.length + low.length,
    totalSuggestedUnits,
    totalEstimatedValue: Math.round(totalEstimatedValue * 100) / 100,
  };
}
