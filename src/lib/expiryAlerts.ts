import type { StockBatch } from '../types/erp.ts';
import { daysBetweenIso, normalizeExpiryMonth } from './salesOffersEngine.ts';

export type ExpiryAlertStatus = 'expired' | 'critical' | 'short' | 'safe' | 'missing';

export interface ExpiryAlertRow {
  batch: StockBatch;
  company: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  rawExpiry: string;
  expiryMonth: string;
  expiryIso: string | null;
  daysLeft: number | null;
  status: ExpiryAlertStatus;
  units: number;
  bonus: number;
  rate: number;
  stockValue: number;
}

export interface ExpiryCompanySummary {
  company: string;
  expiredCount: number;
  criticalCount: number;
  shortCount: number;
  attentionCount: number;
  valueAtRisk: number;
}

export interface ExpiryAlertSummary {
  alertDays: number;
  criticalDays: number;
  rows: ExpiryAlertRow[];
  expired: ExpiryAlertRow[];
  critical: ExpiryAlertRow[];
  short: ExpiryAlertRow[];
  safe: ExpiryAlertRow[];
  missing: ExpiryAlertRow[];
  attentionCount: number;
  expiredValue: number;
  criticalValue: number;
  shortValue: number;
  valueAtRisk: number;
  safeValue: number;
  totalUnitsAtRisk: number;
  companyBreakdown: ExpiryCompanySummary[];
}

export const EXPIRY_ALERT_PRESETS = [30, 60, 90, 120, 180, 270, 365] as const;
export const DEFAULT_EXPIRY_ALERT_DAYS = 180;
export const CRITICAL_EXPIRY_DAYS = 30;

const STORAGE_DAYS_KEY = 'alharram_expiry_alert_days_v1';
const STORAGE_SNOOZE_KEY = 'alharram_expiry_alert_snooze_date_v1';

export function getExpiryAlertDays(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_EXPIRY_ALERT_DAYS;
  try {
    const raw = Number(localStorage.getItem(STORAGE_DAYS_KEY));
    if (Number.isFinite(raw) && raw >= 7 && raw <= 730) {
      return Math.round(raw);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_EXPIRY_ALERT_DAYS;
}

export function saveExpiryAlertDays(days: number): number {
  const clamped = Math.max(7, Math.min(730, Math.round(Number(days) || DEFAULT_EXPIRY_ALERT_DAYS)));
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_DAYS_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }
  return clamped;
}

export function isExpiryBannerSnoozedToday(todayIso: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(STORAGE_SNOOZE_KEY) === todayIso;
  } catch {
    return false;
  }
}

export function snoozeExpiryBannerToday(todayIso: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_SNOOZE_KEY, todayIso);
  } catch {
    // ignore storage errors
  }
}

function lastDayOfMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

/**
 * Resolve a raw expiry string into an exact YYYY-MM-DD date.
 * If the string has a full day (YYYY-MM-DD or YYYY/MM/DD), preserve it.
 * Otherwise use the last day of the expiry month (standard pharma convention).
 */
export function resolveExpiryIsoDate(raw?: string | null): { expiryMonth: string; expiryIso: string | null } {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { expiryMonth: '', expiryIso: null };

  const fullMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (fullMatch) {
    const year = Number(fullMatch[1]);
    const month = Number(fullMatch[2]);
    const day = Number(fullMatch[3]);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
      const clampedDay = Math.max(1, Math.min(lastDayOfMonth(year, month), day));
      const mm = String(month).padStart(2, '0');
      const dd = String(clampedDay).padStart(2, '0');
      return { expiryMonth: `${mm}-${year}`, expiryIso: `${year}-${mm}-${dd}` };
    }
  }

  const expiryMonth = normalizeExpiryMonth(trimmed);
  if (!expiryMonth) return { expiryMonth: '', expiryIso: null };

  const [mmStr, yyyyStr] = expiryMonth.split('-');
  const year = Number(yyyyStr);
  const month = Number(mmStr);
  const lastDay = lastDayOfMonth(year, month);
  return {
    expiryMonth,
    expiryIso: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function classifyExpiryDays(
  daysLeft: number | null,
  alertDays: number = DEFAULT_EXPIRY_ALERT_DAYS,
  criticalDays: number = CRITICAL_EXPIRY_DAYS
): ExpiryAlertStatus {
  if (daysLeft === null || !Number.isFinite(daysLeft)) return 'missing';
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= criticalDays) return 'critical';
  if (daysLeft <= alertDays) return 'short';
  return 'safe';
}

export function formatDaysLeftLabel(daysLeft: number | null): string {
  if (daysLeft === null || !Number.isFinite(daysLeft)) return 'No expiry';
  if (daysLeft < 0) return `Expired ${Math.abs(daysLeft)}d ago`;
  if (daysLeft === 0) return 'Expires today';
  if (daysLeft === 1) return '1 day left';
  return `${daysLeft} days left`;
}

export function evaluateStockExpiryAlerts(
  stockBatches: StockBatch[],
  todayIso: string,
  options?: {
    alertDays?: number;
    criticalDays?: number;
    includeZeroQty?: boolean;
  }
): ExpiryAlertSummary {
  const alertDays = Math.max(7, Math.min(730, Math.round(options?.alertDays ?? DEFAULT_EXPIRY_ALERT_DAYS)));
  const criticalDays = Math.max(1, Math.min(alertDays, Math.round(options?.criticalDays ?? CRITICAL_EXPIRY_DAYS)));
  const includeZeroQty = Boolean(options?.includeZeroQty);

  const rows: ExpiryAlertRow[] = [];
  const expired: ExpiryAlertRow[] = [];
  const critical: ExpiryAlertRow[] = [];
  const short: ExpiryAlertRow[] = [];
  const safe: ExpiryAlertRow[] = [];
  const missing: ExpiryAlertRow[] = [];
  const companyMap = new Map<string, ExpiryCompanySummary>();

  let expiredValue = 0;
  let criticalValue = 0;
  let shortValue = 0;
  let safeValue = 0;
  let totalUnitsAtRisk = 0;

  for (const batch of stockBatches) {
    const units = Math.max(0, Number(batch.closingUnits) || 0);
    const bonus = Math.max(0, Number(batch.closingBonus) || 0);
    if (!includeZeroQty && units <= 0 && bonus <= 0) continue;

    const rawExpiry = (batch.expiryDate || '').trim();
    const { expiryMonth, expiryIso } = resolveExpiryIsoDate(rawExpiry);
    const daysLeft = expiryIso ? daysBetweenIso(todayIso, expiryIso) : null;
    const status = classifyExpiryDays(daysLeft, alertDays, criticalDays);

    const rate = Math.max(
      0,
      Number(batch.batchPrice) || Number(batch.tp) || Number(batch.mrp) || 0
    );
    const stockValue = Math.round(units * rate * 100) / 100;
    const company = (batch.company || 'GENERAL').trim() || 'GENERAL';

    const row: ExpiryAlertRow = {
      batch,
      company,
      prodCode: (batch.prodCode || '').trim(),
      prodName: (batch.prodName || batch.prodCode || 'Unnamed Item').trim(),
      batchCode: (batch.batchCode || '-').trim(),
      rawExpiry,
      expiryMonth,
      expiryIso,
      daysLeft,
      status,
      units,
      bonus,
      rate,
      stockValue,
    };

    rows.push(row);

    const cSum = companyMap.get(company) || {
      company,
      expiredCount: 0,
      criticalCount: 0,
      shortCount: 0,
      attentionCount: 0,
      valueAtRisk: 0,
    };

    if (status === 'expired') {
      expired.push(row);
      expiredValue += stockValue;
      totalUnitsAtRisk += units + bonus;
      cSum.expiredCount += 1;
      cSum.attentionCount += 1;
      cSum.valueAtRisk += stockValue;
    } else if (status === 'critical') {
      critical.push(row);
      criticalValue += stockValue;
      totalUnitsAtRisk += units + bonus;
      cSum.criticalCount += 1;
      cSum.attentionCount += 1;
      cSum.valueAtRisk += stockValue;
    } else if (status === 'short') {
      short.push(row);
      shortValue += stockValue;
      totalUnitsAtRisk += units + bonus;
      cSum.shortCount += 1;
      cSum.attentionCount += 1;
      cSum.valueAtRisk += stockValue;
    } else if (status === 'safe') {
      safe.push(row);
      safeValue += stockValue;
    } else {
      missing.push(row);
    }

    if (cSum.attentionCount > 0) {
      companyMap.set(company, cSum);
    }
  }

  const byUrgency = (a: ExpiryAlertRow, b: ExpiryAlertRow): number => {
    const da = a.daysLeft ?? Number.POSITIVE_INFINITY;
    const db = b.daysLeft ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return b.stockValue - a.stockValue;
  };

  rows.sort(byUrgency);
  expired.sort(byUrgency);
  critical.sort(byUrgency);
  short.sort(byUrgency);
  safe.sort(byUrgency);

  const companyBreakdown = Array.from(companyMap.values()).sort(
    (a, b) => b.expiredCount - a.expiredCount || b.valueAtRisk - a.valueAtRisk
  );

  const round2 = (n: number) => Math.round(n * 100) / 100;

  return {
    alertDays,
    criticalDays,
    rows,
    expired,
    critical,
    short,
    safe,
    missing,
    attentionCount: expired.length + critical.length + short.length,
    expiredValue: round2(expiredValue),
    criticalValue: round2(criticalValue),
    shortValue: round2(shortValue),
    valueAtRisk: round2(expiredValue + criticalValue + shortValue),
    safeValue: round2(safeValue),
    totalUnitsAtRisk,
    companyBreakdown,
  };
}

export interface FefoCandidate {
  batchNo: string;
  expiryDate?: string;
  closingUnits: number;
}

/**
 * First-Expiry-First-Out (FEFO) batch picker.
 * Prefers stocked (`closingUnits > 0`) batches with a non-expired expiry date sorted earliest first.
 * Falls back to the earliest stocked batch if none have a future expiry date.
 */
export function pickFefoBatchNo<T extends FefoCandidate>(
  options: T[],
  todayIso: string
): T | null {
  if (!Array.isArray(options) || options.length === 0) return null;
  const stocked = options.filter((o) => (Number(o.closingUnits) || 0) > 0);
  const pool = stocked.length > 0 ? stocked : options;

  const withExpiry = pool
    .map((opt) => {
      const { expiryIso } = resolveExpiryIsoDate(opt.expiryDate);
      const daysLeft = expiryIso ? daysBetweenIso(todayIso, expiryIso) : null;
      return { opt, daysLeft };
    })
    .filter((entry) => entry.daysLeft !== null && entry.daysLeft >= 0)
    .sort((a, b) => (a.daysLeft as number) - (b.daysLeft as number));

  if (withExpiry.length > 0) return withExpiry[0].opt;
  return pool[0] || null;
}

