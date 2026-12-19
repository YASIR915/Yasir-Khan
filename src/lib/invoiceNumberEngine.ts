export const INVOICE_COUNTER_PREFIX = 'invoice_';

export function sanitizeInvoicePrefix(raw?: string | null): string {
  const cleaned = (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10);
  return cleaned.length >= 2 ? cleaned : 'INV';
}

export function getInvoiceYearFromDate(issueDate?: string | null, fallbackDate?: Date): number {
  const raw = (issueDate || '').trim();
  const match = /^(\d{4})/.exec(raw);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) {
      return parsed;
    }
  }
  const fb = (fallbackDate || new Date()).getFullYear();
  if (Number.isInteger(fb) && fb >= 2000 && fb <= 2100) {
    return fb;
  }
  return 2026;
}

export function getInvoiceCounterDocId(year: number): string {
  const safeYear = getInvoiceYearFromDate(String(year));
  return `${INVOICE_COUNTER_PREFIX}${safeYear}`;
}

export function formatInvoiceCounterPrefix(prefix: string | undefined, year: number): string {
  const safePrefix = sanitizeInvoicePrefix(prefix);
  const safeYear = getInvoiceYearFromDate(String(year));
  return `${safePrefix}-${safeYear}`;
}

export function formatAnnualInvoiceNumber(
  prefix: string | undefined,
  year: number,
  sequence: number
): string {
  const safeYear = getInvoiceYearFromDate(String(year));
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${formatInvoiceCounterPrefix(prefix, safeYear)}-${String(safeSeq).padStart(4, '0')}`;
}

export function parseAnnualInvoiceSequence(
  invoiceNumber?: string | null,
  expectedYear?: number
): { year: number; sequence: number } | null {
  const trimmed = (invoiceNumber || '').trim().toUpperCase();
  if (!trimmed) return null;
  const match = /^[A-Z0-9]{2,10}-(\d{4})-(\d{1,10})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const sequence = Number(match[2]);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(sequence) || sequence < 1) return null;
  if (expectedYear !== undefined && year !== expectedYear) return null;
  return { year, sequence };
}

export interface InvoiceSequenceCandidate {
  invoiceNumber?: string;
  invoiceYear?: number;
  invoiceSequence?: number;
  issueDate?: string;
}

/**
 * Returns the highest sequence already used in the given calendar year,
 * ignoring invoices from other years so every year (e.g. 2027) starts fresh at 1.
 */
export function getMaxSequenceForYear(
  invoices: InvoiceSequenceCandidate[],
  year: number
): number {
  let maxSeq = 0;
  for (const inv of invoices) {
    if (inv.invoiceYear === year && Number.isFinite(inv.invoiceSequence)) {
      maxSeq = Math.max(maxSeq, Math.floor(Number(inv.invoiceSequence)));
      continue;
    }
    const parsed = parseAnnualInvoiceSequence(inv.invoiceNumber, year);
    if (parsed) {
      maxSeq = Math.max(maxSeq, parsed.sequence);
    }
  }
  return maxSeq;
}

export function getNextLocalInvoiceSequence(
  invoices: InvoiceSequenceCandidate[],
  year: number
): number {
  return getMaxSequenceForYear(invoices, year) + 1;
}

export function previewNextInvoiceNumber(
  invoices: InvoiceSequenceCandidate[],
  prefix: string | undefined,
  issueDate?: string | null
): { year: number; sequence: number; invoiceNumber: string; counterId: string } {
  const year = getInvoiceYearFromDate(issueDate);
  const sequence = getNextLocalInvoiceSequence(invoices, year);
  return {
    year,
    sequence,
    invoiceNumber: formatAnnualInvoiceNumber(prefix, year, sequence),
    counterId: getInvoiceCounterDocId(year),
  };
}

export function assertInvoiceNumberMandatory(invoiceNumber?: string | null): string {
  const trimmed = (invoiceNumber || '').trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 32) {
    throw new Error('Invoice Number is mandatory (must be 3–32 characters).');
  }
  return trimmed;
}

export function isAnnualInvoiceNumberFormat(value?: string | null): boolean {
  const trimmed = (value || '').trim().toUpperCase();
  return /^[A-Z0-9]{2,10}-20\d{2}-\d{4,}$/.test(trimmed);
}
