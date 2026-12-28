/**
 * Mandatory Batch No & Expiry Date validation for every stock IN / OUT movement
 * (Purchase/GRN, PO Receive, Sales Invoice, Availability, Order -> Invoice, Inventory adjustments).
 *
 * Strictly rejects blank, NIL, N/A, NA, NONE, NULL, DEFAULT, 0 / 00 / all-zeros, dashes,
 * and placeholder text while accepting standard pharmaceutical batch and expiry formats.
 */

export interface ParsedExpiry {
  valid: boolean;
  year?: number;
  month?: number;
  day?: number;
  formatted?: string;
  isExpired: boolean;
  isNearExpiry: boolean; // within 90 days
  reason?: string;
}

export interface BatchExpiryValidationResult {
  valid: boolean;
  batchNo: string;
  expiryRaw: string;
  expiry?: ParsedExpiry;
  error?: string;
  warning?: string;
}

export interface StockBatchLineInput {
  itemName: string;
  batchNo?: string | null;
  expiryDate?: string | null;
  batchExp?: string | null;
  qty?: number | null;
}

export type StockMovementContext =
  | 'PURCHASE'
  | 'GRN_RECEIVE'
  | 'SALES_INVOICE'
  | 'AVAILABILITY'
  | 'BOOKER_TO_INVOICE'
  | 'STOCK_ADJUSTMENT';

const PLACEHOLDER_BATCH_VALUES = new Set([
  '',
  '-',
  '--',
  '---',
  '.',
  '..',
  '/',
  'N/A',
  'NA',
  'N.A',
  'N.A.',
  'NIL',
  'NILL',
  'NONE',
  'NO',
  'NULL',
  'UNDEF',
  'UNDEFINED',
  'DEFAULT',
  'TEMP',
  'TMP',
  'TBD',
  'TBA',
  'PENDING',
  'UNKNOWN',
  'UNK',
  'UNSET',
  'MISSING',
  'BLANK',
  'EMPTY',
  'BATCH',
  'BATCHNO',
  'EXP',
  'EXPIRY',
  'TEST',
  'DUMMY',
  'SAMPLE',
  'XXX',
  'XXXX',
  'XXXXX',
  'ZERO',
  'GENERAL',
  'GEN',
  'MIX',
  'MIXED',
  'VARIOUS',
  'ANY',
  'OPEN',
  'OLD',
  'NEW',
  'STOCK',
  'LOCAL',
  'NO BATCH',
  'NOBATCH',
  'NO EXP',
  'NOEXP',
  'WITHOUT BATCH',
]);

const MONTH_NAMES: Record<string, number> = {
  JAN: 1,
  JANUARY: 1,
  FEB: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCH: 3,
  APR: 4,
  APRIL: 4,
  MAY: 5,
  JUN: 6,
  JUNE: 6,
  JUL: 7,
  JULY: 7,
  AUG: 8,
  AUGUST: 8,
  SEP: 9,
  SEPT: 9,
  SEPTEMBER: 9,
  OCT: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBER: 11,
  DEC: 12,
  DECEMBER: 12,
};

function cleanString(raw?: string | null): string {
  return String(raw ?? '').trim().replace(/\s+/g, ' ');
}

function isOnlyZerosOrSymbols(value: string): boolean {
  const alnum = value.replace(/[^A-Za-z0-9]/g, '');
  if (!alnum) return true;
  if (/^0+$/.test(alnum)) return true;
  return false;
}

/**
 * Checks whether a batch number is a genuine batch code (rejecting blank, NIL, N/A, 0, DEFAULT, etc.).
 */
export function isValidBatchNo(raw?: string | null): boolean {
  const value = cleanString(raw);
  if (!value) return false;
  const upper = value.toUpperCase();
  if (PLACEHOLDER_BATCH_VALUES.has(upper)) return false;
  // Also reject compact variants like "N / A", "NO-BATCH", "0-0", "00/00"
  const compact = upper.replace(/[\s\-_./]/g, '');
  if (PLACEHOLDER_BATCH_VALUES.has(compact)) return false;
  if (isOnlyZerosOrSymbols(value)) return false;
  // Reject repeated single placeholder symbol/letter like "X", "XX", "ZZZ", "-"
  if (/^([A-Z])\1{1,}$/.test(compact) && ['X', 'Z', 'A', 'N'].includes(compact[0])) return false;
  if (/^0+[A-Z]?$/.test(compact) && compact.length <= 2 && compact.startsWith('0')) return false;
  const alnumCount = value.replace(/[^A-Za-z0-9]/g, '').length;
  if (alnumCount < 1) return false;
  return true;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function normalizeYear(rawYear: number): number {
  if (rawYear >= 0 && rawYear <= 99) return 2000 + rawYear;
  return rawYear;
}

function buildExpiryResult(year: number, month: number, day: number | undefined, referenceDate: Date): ParsedExpiry {
  if (month < 1 || month > 12) {
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Invalid expiry month.' };
  }
  if (year < 2000 || year > 2099) {
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Invalid expiry year.' };
  }
  const maxDay = daysInMonth(year, month);
  if (day !== undefined && (day < 1 || day > maxDay)) {
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Invalid expiry day.' };
  }

  // Expiry is considered end-of-month if day is omitted (standard pharma convention)
  const effectiveDay = day ?? maxDay;
  const expiryDate = new Date(year, month - 1, effectiveDay, 23, 59, 59, 999);
  const todayStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate(), 0, 0, 0, 0);
  const diffMs = expiryDate.getTime() - todayStart.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  const isExpired = diffDays < 0;
  const isNearExpiry = !isExpired && diffDays <= 90;

  const mm = String(month).padStart(2, '0');
  const formatted = day !== undefined ? `${year}-${mm}-${String(day).padStart(2, '0')}` : `${year}-${mm}`;

  return {
    valid: true,
    year,
    month,
    day,
    formatted,
    isExpired,
    isNearExpiry,
  };
}

/**
 * Parses common pharma expiry formats:
 * - YYYY-MM-DD / YYYY/MM/DD
 * - YYYY-MM / YYYY/MM
 * - MM/YYYY / MM-YYYY / MM/YY / MM-YY
 * - DD/MM/YYYY / DD-MM-YYYY
 * - MMM-YY / MMM-YYYY / MMM YY / MMM YYYY (e.g., Aug-27, Aug 2027, Sep-2026)
 */
export function parseExpiryDate(raw?: string | null, referenceDate: Date = new Date()): ParsedExpiry {
  const value = cleanString(raw);
  if (!value) {
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Expiry date is required.' };
  }
  const upper = value.toUpperCase();
  if (PLACEHOLDER_BATCH_VALUES.has(upper) || isOnlyZerosOrSymbols(value)) {
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Expiry date cannot be NIL or 0.' };
  }

  // Strip common prefix like "EXP:" or "EXP "
  const cleaned = value.replace(/^(?:EXP(?:IRY)?(?:\s*DATE)?\s*[:.\-]?\s*)/i, '').trim();
  if (!cleaned || PLACEHOLDER_BATCH_VALUES.has(cleaned.toUpperCase()) || isOnlyZerosOrSymbols(cleaned)) {
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Expiry date cannot be NIL or 0.' };
  }

  // 1) YYYY-MM-DD or YYYY/MM/DD
  let m = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return buildExpiryResult(Number(m[1]), Number(m[2]), Number(m[3]), referenceDate);
  }

  // 2) YYYY-MM or YYYY/MM
  m = cleaned.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) {
    return buildExpiryResult(Number(m[1]), Number(m[2]), undefined, referenceDate);
  }

  // 3) DD/MM/YYYY or DD-MM-YYYY (when first part > 12 or unambiguous 4-digit year)
  m = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    // If b <= 12, treat as DD/MM/YYYY (Pakistan/UK pharma standard)
    if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      return buildExpiryResult(y, b, a, referenceDate);
    }
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      return buildExpiryResult(y, a, b, referenceDate);
    }
    return { valid: false, isExpired: false, isNearExpiry: false, reason: 'Invalid expiry date.' };
  }

  // 4) MM/YYYY, MM-YYYY, MM/YY, MM-YY
  m = cleaned.match(/^(\d{1,2})[-/](\d{2}|\d{4})$/);
  if (m) {
    return buildExpiryResult(normalizeYear(Number(m[2])), Number(m[1]), undefined, referenceDate);
  }

  // 5) MMM-YY, MMM-YYYY, MMM/YY, MMM YY, MMM YYYY
  m = cleaned.match(/^([A-Za-z]{3,9})[\s\-/,.]+(\d{2}|\d{4})$/);
  if (m) {
    const month = MONTH_NAMES[m[1].toUpperCase()];
    if (month) {
      return buildExpiryResult(normalizeYear(Number(m[2])), month, undefined, referenceDate);
    }
  }

  // 6) YYYY MMM (e.g., 2027 Aug)
  m = cleaned.match(/^(\d{4})[\s\-/,.]+([A-Za-z]{3,9})$/);
  if (m) {
    const month = MONTH_NAMES[m[2].toUpperCase()];
    if (month) {
      return buildExpiryResult(Number(m[1]), month, undefined, referenceDate);
    }
  }

  return {
    valid: false,
    isExpired: false,
    isNearExpiry: false,
    reason: 'Invalid expiry format (use YYYY-MM, MM/YYYY, or Aug-27).',
  };
}

export function isValidExpiryDate(raw?: string | null, referenceDate: Date = new Date()): boolean {
  return parseExpiryDate(raw, referenceDate).valid;
}

const EMBEDDED_EXPIRY_PATTERN =
  /(?:^|[\s(,:·•|/])(?:EXP(?:IRY)?\s*[:.\-]?\s*)?(\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}[-/]\d{4}|\d{1,2}[-/]\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[\s\-/,.]+\d{2,4})(?=$|[\s),;·•|])/gi;

/**
 * Splits a combined `batchExp` string such as:
 *   "B-102 · 08/2027"
 *   "B-102 / 2027-08"
 *   "B-102 | 2027-08-31"
 *   "DP5-002 09/27"
 *   "L2409 (Aug-27)"
 *   "B-102 EXP: 08/2027"
 * and validates that BOTH Batch No AND Expiry Date exist and are non-placeholder.
 */
export function parseAndValidateBatchExp(
  rawBatchExp?: string | null,
  referenceDate: Date = new Date(),
): BatchExpiryValidationResult {
  const combined = cleanString(rawBatchExp);
  if (!combined) {
    return {
      valid: false,
      batchNo: '',
      expiryRaw: '',
      error: 'Batch No aur Expiry Date dono zaroori hain.',
    };
  }

  if (PLACEHOLDER_BATCH_VALUES.has(combined.toUpperCase()) || isOnlyZerosOrSymbols(combined)) {
    return {
      valid: false,
      batchNo: '',
      expiryRaw: '',
      error: 'Batch No / Expiry NIL ya 0 nahi ho sakta.',
    };
  }

  // First try splitting on strong separators that never occur inside dates
  let candidateBatch = '';
  let candidateExpiry = '';

  const strongParts = combined.split(/[·•|,;]+/).map((p) => p.trim()).filter(Boolean);
  if (strongParts.length >= 2) {
    // Find which part parses as an expiry date (prefer last matching part)
    let expiryIdx = -1;
    for (let i = strongParts.length - 1; i >= 0; i -= 1) {
      if (parseExpiryDate(strongParts[i], referenceDate).valid) {
        expiryIdx = i;
        break;
      }
    }
    if (expiryIdx >= 0) {
      candidateExpiry = strongParts[expiryIdx];
      candidateBatch = strongParts.filter((_, i) => i !== expiryIdx).join(' ');
    } else {
      candidateBatch = strongParts[0];
      candidateExpiry = strongParts.slice(1).join(' ');
    }
  } else {
    // Scan boundary-aligned expiry candidates and pick the last valid date token (preserves DP5-002 and 09/27!)
    EMBEDDED_EXPIRY_PATTERN.lastIndex = 0;
    const candidates: Array<{ token: string; start: number; end: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = EMBEDDED_EXPIRY_PATTERN.exec(combined)) !== null) {
      const token = (match[1] || '').trim();
      if (token && parseExpiryDate(token, referenceDate).valid) {
        const tokenOffset = match[0].indexOf(match[1]);
        const start = match.index + Math.max(0, tokenOffset);
        candidates.push({
          token,
          start,
          end: start + match[1].length,
        });
      }
    }
    const chosen = candidates.length > 0 ? candidates[candidates.length - 1] : null;
    if (chosen) {
      candidateExpiry = chosen.token;
      const before = combined.slice(0, chosen.start);
      const after = combined.slice(chosen.end);
      candidateBatch = `${before} ${after}`
        .replace(/\bEXP(?:IRY)?(?:\s*DATE)?\b\s*[:.\-]?/gi, '')
        .replace(/\bBATCH(?:\s*NO)?\b\s*[:.\-]?/gi, '')
        .replace(/^[\s\-/:·•|,()]+|[\s\-/:·•|,()]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    } else {
      // No recognizable expiry date found — check if the whole text is only a batch
      candidateBatch = combined;
      candidateExpiry = '';
    }
  }

  return validateBatchAndExpiry(candidateBatch, candidateExpiry, { referenceDate });
}

export interface ValidateBatchOptions {
  referenceDate?: Date;
  blockExpired?: boolean;
}

/**
 * Validates separate Batch No and Expiry Date fields.
 */
export function validateBatchAndExpiry(
  rawBatch?: string | null,
  rawExpiry?: string | null,
  options: ValidateBatchOptions = {},
): BatchExpiryValidationResult {
  const referenceDate = options.referenceDate ?? new Date();
  const blockExpired = options.blockExpired ?? false;

  const batchNo = cleanString(rawBatch)
    .replace(/^BATCH(?:\s*NO)?\s*[:.\-]\s*/i, '')
    .trim();
  const expiryRaw = cleanString(rawExpiry)
    .replace(/^EXP(?:IRY)?(?:\s*DATE)?\s*[:.\-]\s*/i, '')
    .trim();

  if (!batchNo) {
    return {
      valid: false,
      batchNo: '',
      expiryRaw,
      error: 'Batch No missing hai (NIL / 0 / blank allowed nahi).',
    };
  }
  if (!isValidBatchNo(batchNo)) {
    return {
      valid: false,
      batchNo,
      expiryRaw,
      error: `Invalid Batch No "${batchNo}" (NIL / N/A / 0 / DEFAULT allowed nahi).`,
    };
  }
  if (!expiryRaw) {
    return {
      valid: false,
      batchNo,
      expiryRaw: '',
      error: 'Expiry Date missing hai (maslan 2027-08 ya 08/2027 likhein).',
    };
  }

  const parsedExpiry = parseExpiryDate(expiryRaw, referenceDate);
  if (!parsedExpiry.valid) {
    return {
      valid: false,
      batchNo,
      expiryRaw,
      expiry: parsedExpiry,
      error: `Invalid Expiry "${expiryRaw}" — ${parsedExpiry.reason || 'sahih date likhein.'}`,
    };
  }

  if (parsedExpiry.isExpired && blockExpired) {
    return {
      valid: false,
      batchNo,
      expiryRaw,
      expiry: parsedExpiry,
      error: `Batch "${batchNo}" EXPIRED ho chuka hai (${parsedExpiry.formatted}).`,
    };
  }

  let warning: string | undefined;
  if (parsedExpiry.isExpired) {
    warning = `Warning: Batch "${batchNo}" expired hai (${parsedExpiry.formatted}).`;
  } else if (parsedExpiry.isNearExpiry) {
    warning = `Near expiry: Batch "${batchNo}" (${parsedExpiry.formatted}) 90 din ke andar expire hoga.`;
  }

  return {
    valid: true,
    batchNo,
    expiryRaw: parsedExpiry.formatted || expiryRaw,
    expiry: parsedExpiry,
    warning,
  };
}

/**
 * Validates a stock movement line item using either separate batchNo/expiryDate OR combined batchExp.
 */
export function validateStockLine(
  line: StockBatchLineInput,
  options: ValidateBatchOptions = {},
): BatchExpiryValidationResult {
  const hasSeparate =
    cleanString(line.batchNo).length > 0 || cleanString(line.expiryDate).length > 0;
  if (hasSeparate) {
    return validateBatchAndExpiry(line.batchNo, line.expiryDate, options);
  }
  return parseAndValidateBatchExp(line.batchExp, options.referenceDate);
}

const CONTEXT_LABELS: Record<StockMovementContext, string> = {
  PURCHASE: 'Purchase / GRN',
  GRN_RECEIVE: 'PO Stock Receive',
  SALES_INVOICE: 'Sales Invoice',
  AVAILABILITY: 'Availability',
  BOOKER_TO_INVOICE: 'Order to Invoice',
  STOCK_ADJUSTMENT: 'Stock Adjustment',
};

export interface BatchCheckSummary {
  valid: boolean;
  errors: Array<{ index: number; itemName: string; message: string }>;
  warnings: Array<{ index: number; itemName: string; message: string }>;
  firstError?: string;
}

/**
 * Validates a list of stock IN/OUT lines. Only skips lines with qty === 0 when skipZeroQty is true.
 */
export function checkStockBatchExpiryLines(
  context: StockMovementContext,
  lines: StockBatchLineInput[],
  options: ValidateBatchOptions & { skipZeroQty?: boolean } = {},
): BatchCheckSummary {
  const errors: BatchCheckSummary['errors'] = [];
  const warnings: BatchCheckSummary['warnings'] = [];
  const skipZeroQty = options.skipZeroQty ?? false;

  lines.forEach((line, index) => {
    if (skipZeroQty && line.qty !== undefined && line.qty !== null && Number(line.qty) <= 0) {
      return;
    }
    const label = cleanString(line.itemName) || `Item #${index + 1}`;
    const res = validateStockLine(line, options);
    if (!res.valid) {
      errors.push({
        index,
        itemName: label,
        message: `${label}: ${res.error}`,
      });
    } else if (res.warning) {
      warnings.push({
        index,
        itemName: label,
        message: `${label}: ${res.warning}`,
      });
    }
  });

  if (errors.length === 0) {
    return { valid: true, errors: [], warnings };
  }

  const header = `${CONTEXT_LABELS[context]} block — valid Batch No & Expiry Date zaroori hai:`;
  const preview = errors.slice(0, 3).map((e) => e.message).join(' | ');
  const more = errors.length > 3 ? ` (+${errors.length - 3} more)` : '';
  return {
    valid: false,
    errors,
    warnings,
    firstError: `${header} ${preview}${more}`,
  };
}

/**
 * Throws a crisp Error if any stock movement line lacks a valid Batch No or Expiry Date.
 */
export function assertValidBatchExpiryLines(
  context: StockMovementContext,
  lines: StockBatchLineInput[],
  options: ValidateBatchOptions & { skipZeroQty?: boolean } = {},
): void {
  const summary = checkStockBatchExpiryLines(context, lines, options);
  if (!summary.valid && summary.firstError) {
    throw new Error(summary.firstError);
  }
}

/**
 * Formats a normalized combined string for Invoices / Availability (`B-102 · 2027-08`).
 */
export function formatBatchExpLabel(batchNo: string, expiryDate: string): string {
  const b = cleanString(batchNo);
  const e = parseExpiryDate(expiryDate);
  const expText = e.valid && e.formatted ? e.formatted : cleanString(expiryDate);
  if (!b && !expText) return '';
  if (!expText) return b;
  if (!b) return expText;
  return `${b} · ${expText}`;
}
