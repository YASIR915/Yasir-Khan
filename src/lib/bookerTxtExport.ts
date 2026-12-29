import type { BookerOrder } from '../types/erp';

export interface GeneratedOrderTxtFile {
  fileName: string;
  content: string;
  bookerName: string;
  orderCount: number;
  rowCount: number;
}

export interface BuildOrderTxtOptions {
  /** Prefix before booker slug in filename (default: "haramkht") */
  filePrefix?: string;
  /** Override booker name header inside the TXT file */
  bookerName?: string;
  /** Upload/export timestamp used in filename YYYYMMDDHHmm (default: now) */
  uploadedAt?: Date;
  /** Trailing flag/bonus column (sample file uses 0 for every row) */
  includeBonusInLastCol?: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Converts a booker display name to a lowercase underscore slug.
 * Example: "GUL TAJ" -> "gul_taj"
 */
export function slugifyBookerName(name: string): string {
  const cleaned = (name || 'booker')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'booker';
}

/**
 * Formats filename upload timestamp as local YYYYMMDDHHmm.
 * Example: 2025-09-11 11:47 -> "202509111147"
 */
export function formatLegacyFilenameTimestamp(date: Date = new Date()): string {
  return [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
    pad2(date.getHours()),
    pad2(date.getMinutes()),
  ].join('');
}

function parseTimestampValue(value: unknown, fallbackDate?: string): Date | null {
  if (!value) {
    if (fallbackDate && /^\d{4}-\d{2}-\d{2}/.test(fallbackDate)) {
      const parsed = new Date(`${fallbackDate.slice(0, 10)}T12:00:00`);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === 'object') {
    const rec = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof rec.toDate === 'function') {
      try {
        const d = rec.toDate();
        return Number.isNaN(d.getTime()) ? null : d;
      } catch {
        return null;
      }
    }
    const secs = typeof rec.seconds === 'number' ? rec.seconds : rec._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      return new Date(secs * 1000);
    }
  }
  return null;
}

/**
 * Formats an order row timestamp exactly like the legacy sync file:
 * D/M/YYYY h:mm:ss AM/PM   (e.g. "2/9/2025 11:20:06 PM")
 */
export function formatLegacyOrderRowTimestamp(value: unknown, fallbackDate?: string): string {
  const date = parseTimestampValue(value, fallbackDate) || new Date();
  const day = date.getDate();
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  const hours24 = date.getHours();
  const ampm = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `${day}/${month}/${year} ${hours12}:${minutes}:${seconds} ${ampm}`;
}

function sanitizeCsvToken(value: string | number | undefined): string {
  return String(value ?? '')
    .replace(/[\r\n,]+/g, ' ')
    .trim();
}

/**
 * Builds a single legacy order sync TXT file for the supplied orders.
 * Exact format matching `haramkht_gul_taj_orders_202509111147.txt`:
 * - Filename: `<prefix>_<booker_slug>_orders_<YYYYMMDDHHmm>.txt`
 * - Line 1: `<BOOKER NAME>` followed by `\r`
 * - Rows joined by `\n`: `<custCode>,<prodCode>,<qty>,<D/M/YYYY h:mm:ss AM/PM>,<0|bonus>`
 */
export function buildHaramkhtOrdersTxt(
  orders: BookerOrder[],
  options: BuildOrderTxtOptions = {}
): GeneratedOrderTxtFile {
  const activeOrders = orders.filter((o) => o.status !== 'cancelled');
  const filePrefix = slugifyBookerName(options.filePrefix || 'haramkht');
  const resolvedBooker = (
    options.bookerName ||
    activeOrders[0]?.bookerName ||
    'BOOKER'
  )
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .toUpperCase();
  const bookerSlug = slugifyBookerName(resolvedBooker);
  const uploadedAt = options.uploadedAt || new Date();
  const stamp = formatLegacyFilenameTimestamp(uploadedAt);
  const fileName = `${filePrefix}_${bookerSlug}_orders_${stamp}.txt`;

  const rows: string[] = [];
  for (const order of activeOrders) {
    const custCode = sanitizeCsvToken(order.custCode);
    const rowTime = formatLegacyOrderRowTimestamp(order.createdAt, order.orderDate);
    for (const item of order.items || []) {
      const prodCode = sanitizeCsvToken(item.prodCode);
      const qty = Math.max(0, Number(item.qty) || 0);
      if (!custCode || !prodCode || qty <= 0) continue;
      const tail = options.includeBonusInLastCol
        ? String(Math.max(0, Number(item.bonus) || 0))
        : '0';
      rows.push(`${custCode},${prodCode},${qty},${rowTime},${tail}`);
    }
  }

  // Exact line ending pattern from sample file: header terminated with \r, each row terminated with \n
  const content = rows.length > 0 ? `${resolvedBooker}\r${rows.join('\n')}\n` : `${resolvedBooker}\r`;

  return {
    fileName,
    content,
    bookerName: resolvedBooker,
    orderCount: activeOrders.length,
    rowCount: rows.length,
  };
}

/**
 * Groups orders by bookerName and generates one correctly named TXT file per booker.
 */
export function buildHaramkhtOrderFilesByBooker(
  orders: BookerOrder[],
  options: Omit<BuildOrderTxtOptions, 'bookerName'> = {}
): GeneratedOrderTxtFile[] {
  const activeOrders = orders.filter((o) => o.status !== 'cancelled');
  const grouped = new Map<string, BookerOrder[]>();

  for (const order of activeOrders) {
    const key = (order.bookerName || 'BOOKER').trim().toUpperCase() || 'BOOKER';
    const existing = grouped.get(key) || [];
    existing.push(order);
    grouped.set(key, existing);
  }

  const uploadedAt = options.uploadedAt || new Date();
  const files: GeneratedOrderTxtFile[] = [];
  for (const [bookerName, list] of grouped.entries()) {
    const built = buildHaramkhtOrdersTxt(list, {
      ...options,
      bookerName,
      uploadedAt,
    });
    if (built.rowCount > 0) {
      files.push(built);
    }
  }
  return files;
}

export function downloadTextFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports orders as legacy `haramkht_<booker>_orders_YYYYMMDDHHmm.txt` file(s).
 * Returns the generated files metadata so callers can show confirmation feedback.
 */
export function exportOrdersAsHaramkhtTxt(
  orders: BookerOrder[],
  options: BuildOrderTxtOptions = {}
): GeneratedOrderTxtFile[] {
  const files = options.bookerName
    ? [buildHaramkhtOrdersTxt(orders, options)].filter((f) => f.rowCount > 0)
    : buildHaramkhtOrderFilesByBooker(orders, options);

  files.forEach((file, idx) => {
    if (idx === 0) {
      downloadTextFile(file.fileName, file.content);
    } else {
      // Stagger multiple downloads slightly so browsers don't block the 2nd+ file
      setTimeout(() => downloadTextFile(file.fileName, file.content), idx * 250);
    }
  });

  return files;
}
