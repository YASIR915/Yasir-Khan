import { CashBookEntry } from '../types/erp';

export interface CashBookDateRangeOptions {
  dateFrom?: string;
  dateTo?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface ComputedCashBookEntry<T extends CashBookEntry = CashBookEntry> {
  entry: T;
  timestampMs: number;
  timeLabel: string;
  displayDate: string;
  runningBalance: number;
  serialNo: number;
}

export interface CashBookLedgerResult<T extends CashBookEntry = CashBookEntry> {
  openingBalance: number;
  closingBalance: number;
  totalReceipts: number;
  totalPayments: number;
  rows: ComputedCashBookEntry<T>[];
  effectiveFrom: string;
  effectiveTo: string;
}

/**
 * Extracts a reliable millisecond timestamp from a CashBookEntry's createdAt field.
 * Supports Firestore Timestamp (.toDate / .seconds), ISO strings, Date, or numeric ms.
 */
export function getCashBookEntryTimestampMs(
  entry: Pick<CashBookEntry, 'entryDate' | 'createdAt' | 'updatedAt' | 'id'>
): number {
  const candidates = [entry.createdAt, entry.updatedAt];
  for (const raw of candidates) {
    if (!raw) continue;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return raw;
    }
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      return raw.getTime();
    }
    if (typeof raw === 'string') {
      const parsed = Date.parse(raw);
      if (!Number.isNaN(parsed)) return parsed;
    }
    if (typeof raw === 'object') {
      const obj = raw as { toDate?: () => Date; seconds?: number; nanoseconds?: number; _seconds?: number };
      if (typeof obj.toDate === 'function') {
        try {
          const d = obj.toDate();
          if (d instanceof Date && !Number.isNaN(d.getTime())) return d.getTime();
        } catch {
          // ignore invalid timestamp object
        }
      }
      const secs =
        typeof obj.seconds === 'number'
          ? obj.seconds
          : typeof obj._seconds === 'number'
          ? obj._seconds
          : NaN;
      if (Number.isFinite(secs)) {
        const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
        return secs * 1000 + Math.floor(nanos / 1_000_000);
      }
    }
  }
  const dateOnly = Date.parse(`${(entry.entryDate || '').slice(0, 10)}T00:00:00`);
  return Number.isNaN(dateOnly) ? 0 : dateOnly;
}

/**
 * Returns true if the entry carries a real time-of-day timestamp (not just a date-only fallback).
 */
export function hasExplicitEntryTime(
  entry: Pick<CashBookEntry, 'createdAt' | 'updatedAt'>
): boolean {
  const raw = entry.createdAt ?? entry.updatedAt;
  if (!raw) return false;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return true;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return true;
  if (typeof raw === 'string' && raw.includes('T')) return !Number.isNaN(Date.parse(raw));
  if (typeof raw === 'object') {
    const obj = raw as { toDate?: () => Date; seconds?: number; _seconds?: number };
    return (
      typeof obj.toDate === 'function' ||
      typeof obj.seconds === 'number' ||
      typeof obj._seconds === 'number'
    );
  }
  return false;
}

/**
 * Formats an entry's exact creation time in readable 12-hour format (e.g. "10:42 AM").
 */
export function formatCashBookEntryTime(
  entry: Pick<CashBookEntry, 'entryDate' | 'createdAt' | 'updatedAt' | 'id'>,
  locale = 'en-US'
): string {
  if (!hasExplicitEntryTime(entry)) return '—';
  const ms = getCashBookEntryTimestampMs(entry);
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    const d = new Date(ms);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
}

export function formatCashBookDisplayDate(isoDate?: string): string {
  const m = (isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Chronologically sorts Cash Book entries by:
 * 1) entryDate ASC
 * 2) exact entry timestamp (createdAt) ASC
 * 3) id ASC (stable deterministic tiebreaker)
 */
export function compareCashBookChronologically(
  a: Pick<CashBookEntry, 'entryDate' | 'createdAt' | 'updatedAt' | 'id'>,
  b: Pick<CashBookEntry, 'entryDate' | 'createdAt' | 'updatedAt' | 'id'>
): number {
  const dateA = (a.entryDate || '').slice(0, 10);
  const dateB = (b.entryDate || '').slice(0, 10);
  if (dateA !== dateB) return dateA.localeCompare(dateB);

  const tsA = getCashBookEntryTimestampMs(a);
  const tsB = getCashBookEntryTimestampMs(b);
  if (tsA !== tsB) return tsA - tsB;

  return (a.id || '').localeCompare(b.id || '');
}

/**
 * Builds the classic Cash Book ledger with:
 * - Opening Balance from all entries strictly before dateFrom
 * - Strict chronological time-based sorting & running balance
 * - Total Receipts, Total Payments, and Closing Balance
 * - Optional display ordering ('asc' = oldest->newest matching classic sheet, 'desc' = newest first)
 */
export function buildCashBookLedger<T extends CashBookEntry>(
  entries: T[],
  options: CashBookDateRangeOptions = {},
  rowPredicate?: (entry: T) => boolean
): CashBookLedgerResult<T> {
  const { dateFrom = '', dateTo = '', sortOrder = 'asc' } = options;

  const sorted = [...entries].sort(compareCashBookChronologically);

  let openingBalance = 0;
  let running = 0;
  let totalReceipts = 0;
  let totalPayments = 0;
  const rowsAsc: ComputedCashBookEntry<T>[] = [];
  let minDate = '';
  let maxDate = '';

  for (const entry of sorted) {
    const d = (entry.entryDate || '').slice(0, 10);
    const delta = entry.type === 'in' ? Number(entry.amount || 0) : -Number(entry.amount || 0);

    // Entries before dateFrom roll into Opening Balance (respecting rowPredicate if active)
    if (dateFrom && d && d < dateFrom) {
      if (!rowPredicate || rowPredicate(entry)) {
        openingBalance += delta;
        running += delta;
      }
      continue;
    }

    if (dateTo && d && d > dateTo) {
      continue;
    }

    if (rowPredicate && !rowPredicate(entry)) {
      continue;
    }

    if (d && (!minDate || d < minDate)) minDate = d;
    if (d && (!maxDate || d > maxDate)) maxDate = d;

    running += delta;
    if (entry.type === 'in') totalReceipts += Number(entry.amount || 0);
    else totalPayments += Number(entry.amount || 0);

    rowsAsc.push({
      entry,
      timestampMs: getCashBookEntryTimestampMs(entry),
      timeLabel: formatCashBookEntryTime(entry),
      displayDate: formatCashBookDisplayDate(d),
      runningBalance: running,
      serialNo: rowsAsc.length + 1,
    });
  }

  const rows = sortOrder === 'desc' ? [...rowsAsc].reverse() : rowsAsc;

  return {
    openingBalance,
    closingBalance: running,
    totalReceipts,
    totalPayments,
    rows,
    effectiveFrom: dateFrom || minDate,
    effectiveTo: dateTo || maxDate,
  };
}

/**
 * Formats the classic 2-line DETAIL block matching the printed Cash Book sheet:
 * - title: bold underlined Party / Bank / Account name
 * - subtitle: voucher/invoice/reference description
 */
export function buildCashBookDetailLines(
  entry: CashBookEntry,
  settlementName: string,
  originalName: string,
  isFake: boolean
): { title: string; subtitle: string } {
  const refPart = entry.chequeOrRefNo ? `# ${entry.chequeOrRefNo}` : '';
  const notesClean = (entry.notes || '').trim();

  if (entry.paymentMethod === 'bank' && entry.bankName) {
    const title = entry.bankName.toUpperCase();
    const parts = [
      refPart ? `Ref ${refPart}` : '',
      entry.type === 'in' ? `Received from ${settlementName}` : `Paid cash due to ${settlementName}`,
      isFake && originalName ? `(Orig: ${originalName})` : '',
      notesClean,
    ].filter(Boolean);
    return { title, subtitle: parts.join(', ') || entry.category };
  }

  const title = (settlementName || entry.partyName || entry.category || 'CASH ENTRY').toUpperCase();
  const detailParts: string[] = [];

  if (entry.linkedInvoiceId) {
    detailParts.push(
      entry.type === 'in'
        ? `Cash received from sale invoice${refPart ? ` ${refPart}` : ''}`
        : `Reversal for sale invoice${refPart ? ` ${refPart}` : ''}`
    );
  } else if (entry.category === 'Opening Balance') {
    detailParts.push(notesClean || 'Opening cash balance entry');
  } else {
    detailParts.push(entry.category);
    if (refPart) detailParts.push(refPart);
  }

  if (isFake && originalName && originalName !== settlementName) {
    detailParts.push(`Orig: ${originalName}`);
  }
  if (notesClean && entry.category !== 'Opening Balance') {
    detailParts.push(notesClean);
  }

  return {
    title,
    subtitle: detailParts.filter(Boolean).join(' · '),
  };
}
