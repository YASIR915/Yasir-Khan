import type { Customer, ItemNetRate, Product } from '../types/erp.ts';
import { resolveExpiryIsoDate } from './expiryAlerts.ts';
import { daysBetweenIso } from './salesOffersEngine.ts';

export interface NarcoticsLicenseStatus {
  hasNumber: boolean;
  licenseNo: string;
  hasExpiry: boolean;
  expiryRaw: string;
  expiryIso: string | null;
  daysLeft: number | null;
  isExpired: boolean;
  isValid: boolean;
  statusLabel: string;
  reason: string;
}

export interface NarcoticsSaleLockResult {
  allowed: boolean;
  hasNarcoticItems: boolean;
  narcoticItemNames: string[];
  license: NarcoticsLicenseStatus;
  reason?: string;
}

function normCode(raw?: string | null): string {
  return (raw || '').trim().toUpperCase();
}

/**
 * Determine whether an item is flagged as a Narcotics / Controlled drug.
 * If an ItemNetRate record explicitly sets boolean `isNarcotic`, that takes precedence
 * so toggling Yes -> No in Item List immediately overrides an older Product flag.
 * Otherwise falls back to `product.isNarcotic`.
 */
export function isItemNarcotic(params: {
  product?: Pick<Product, 'id' | 'sku' | 'name' | 'isNarcotic'> | null;
  itemRates?: Array<Pick<ItemNetRate, 'prodCode' | 'isNarcotic'>>;
  prodCode?: string;
}): boolean {
  const code = normCode(params.prodCode || params.product?.sku);
  if (code && Array.isArray(params.itemRates)) {
    const matched = params.itemRates.find((r) => normCode(r.prodCode) === code);
    if (matched && typeof matched.isNarcotic === 'boolean') {
      return matched.isNarcotic;
    }
  }
  return Boolean(params.product?.isNarcotic);
}

/**
 * Build a quick uppercase SKU -> boolean lookup for Narcotics items across
 * both `products` and `itemRates`.
 */
export function buildNarcoticsCodeMap(
  products: Array<Pick<Product, 'sku' | 'isNarcotic'>> = [],
  itemRates: Array<Pick<ItemNetRate, 'prodCode' | 'isNarcotic'>> = []
): Map<string, boolean> {
  const map = new Map<string, boolean>();
  for (const p of products) {
    const k = normCode(p.sku);
    if (!k) continue;
    if (typeof p.isNarcotic === 'boolean') map.set(k, p.isNarcotic);
  }
  for (const r of itemRates) {
    const k = normCode(r.prodCode);
    if (!k) continue;
    if (typeof r.isNarcotic === 'boolean') map.set(k, r.isNarcotic);
  }
  return map;
}

function parseLicenseExpiryIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const dmy = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      if (day >= 1 && day <= maxDay) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
      return null;
    }
  }
  return resolveExpiryIsoDate(trimmed).expiryIso;
}

/**
 * Validate whether a Customer / Party holds a valid, non-expired Narcotics License
 * as of `refDateIso` (YYYY-MM-DD).
 */
export function evaluateCustomerNarcoticsLicense(
  customer:
    | Pick<Customer, 'narcoticsLicenseNo' | 'narcoticsLicenseExpiry' | 'company' | 'name'>
    | null
    | undefined,
  refDateIso?: string
): NarcoticsLicenseStatus {
  const ref = (refDateIso || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  const licenseNo = (customer?.narcoticsLicenseNo || '').trim();
  const expiryRaw = (customer?.narcoticsLicenseExpiry || '').trim();
  const hasNumber = licenseNo.length > 0;
  const expiryIso = parseLicenseExpiryIso(expiryRaw);
  const hasExpiry = Boolean(expiryIso);
  const daysLeft = expiryIso ? daysBetweenIso(ref, expiryIso) : null;
  const isExpired = daysLeft !== null && daysLeft < 0;

  if (!hasNumber) {
    return {
      hasNumber: false,
      licenseNo,
      hasExpiry,
      expiryRaw,
      expiryIso,
      daysLeft,
      isExpired,
      isValid: false,
      statusLabel: 'No Narcotics License',
      reason: 'Party does not have a Narcotics License # on file.',
    };
  }

  if (!expiryRaw) {
    return {
      hasNumber: true,
      licenseNo,
      hasExpiry: false,
      expiryRaw,
      expiryIso: null,
      daysLeft: null,
      isExpired: false,
      isValid: false,
      statusLabel: 'Expiry Missing',
      reason: `Narcotics License #${licenseNo} is missing an expiry date.`,
    };
  }

  if (!hasExpiry || !expiryIso) {
    return {
      hasNumber: true,
      licenseNo,
      hasExpiry: false,
      expiryRaw,
      expiryIso: null,
      daysLeft: null,
      isExpired: false,
      isValid: false,
      statusLabel: 'Invalid Expiry Date',
      reason: `Narcotics License #${licenseNo} has an invalid expiry date ("${expiryRaw}"). Use YYYY-MM-DD or DD/MM/YYYY.`,
    };
  }

  if (isExpired) {
    return {
      hasNumber: true,
      licenseNo,
      hasExpiry: true,
      expiryRaw,
      expiryIso,
      daysLeft,
      isExpired: true,
      isValid: false,
      statusLabel: 'Expired',
      reason: `Narcotics License #${licenseNo} expired on ${expiryIso} (${Math.abs(daysLeft || 0)} day(s) ago).`,
    };
  }

  return {
    hasNumber: true,
    licenseNo,
    hasExpiry: true,
    expiryRaw,
    expiryIso,
    daysLeft,
    isExpired: false,
    isValid: true,
    statusLabel: `Valid (${expiryIso})`,
    reason: '',
  };
}

/**
 * Strict sale lock: if any item in the invoice / availability slip is marked
 * Narcotics = Yes, block the sale unless the party holds a valid, non-expired
 * Narcotics License.
 */
export function checkNarcoticsSaleLock(params: {
  customer:
    | Pick<Customer, 'narcoticsLicenseNo' | 'narcoticsLicenseExpiry' | 'company' | 'name'>
    | null
    | undefined;
  lineProducts: Array<Pick<Product, 'id' | 'sku' | 'name' | 'isNarcotic'>>;
  itemRates?: Array<Pick<ItemNetRate, 'prodCode' | 'isNarcotic'>>;
  refDateIso?: string;
}): NarcoticsSaleLockResult {
  const license = evaluateCustomerNarcoticsLicense(params.customer, params.refDateIso);
  const seen = new Set<string>();
  const narcoticItemNames: string[] = [];

  for (const prod of params.lineProducts) {
    if (!isItemNarcotic({ product: prod, itemRates: params.itemRates })) continue;
    const label = prod.name || prod.sku || 'Item';
    const key = normCode(prod.sku || label);
    if (seen.has(key)) continue;
    seen.add(key);
    narcoticItemNames.push(label);
  }

  if (narcoticItemNames.length === 0) {
    return {
      allowed: true,
      hasNarcoticItems: false,
      narcoticItemNames: [],
      license,
    };
  }

  if (license.isValid) {
    return {
      allowed: true,
      hasNarcoticItems: true,
      narcoticItemNames,
      license,
    };
  }

  const partyName = params.customer?.company || params.customer?.name || 'Selected Party';
  const itemsLabel = narcoticItemNames.slice(0, 4).join(', ');
  const extra = narcoticItemNames.length > 4 ? ` +${narcoticItemNames.length - 4} more` : '';
  return {
    allowed: false,
    hasNarcoticItems: true,
    narcoticItemNames,
    license,
    reason: `Narcotics item(s) [${itemsLabel}${extra}] cannot be sold to "${partyName}". ${license.reason} Only parties with a valid, non-expired Narcotics License are allowed.`,
  };
}
