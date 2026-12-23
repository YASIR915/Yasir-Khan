import type {
  Customer,
  DistributionSale,
  ItemNetRate,
  OrgSettings,
  Product,
  StockBatch,
} from '../types/erp.ts';
import { resolveExpiryIsoDate } from './expiryAlerts.ts';
import { daysBetweenIso } from './salesOffersEngine.ts';

export interface InvoiceLockConfig {
  area?: string;
  city?: string;
  salesmanId?: string;
  salesmanName?: string;
  bookerId?: string;
  bookerName?: string;
  company?: string;
  group?: string;
  minExpiryDays?: number | null;
}

export type InvoiceLockFieldKey =
  | 'area'
  | 'city'
  | 'salesman'
  | 'booker'
  | 'company'
  | 'group'
  | 'minExpiryDays';

export const INVOICE_LOCK_EXPIRY_PRESETS = [60, 90, 120, 180, 270, 365] as const;

export function getInvoiceLocksStorageKey(uid?: string | null): string {
  const safeUid = (uid || 'anon').trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'anon';
  return `alharram_invoice_locks_v1_${safeUid}`;
}

function cleanText(raw?: string | null): string {
  return (raw || '').trim().replace(/\s+/g, ' ');
}

function normKey(raw?: string | null): string {
  return cleanText(raw).toUpperCase();
}

export function sanitizeInvoiceLocks(raw: unknown): InvoiceLockConfig {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const out: InvoiceLockConfig = {};

  const area = cleanText(typeof obj.area === 'string' ? obj.area : '');
  const city = cleanText(typeof obj.city === 'string' ? obj.city : '');
  const salesmanId = cleanText(typeof obj.salesmanId === 'string' ? obj.salesmanId : '');
  const salesmanName = cleanText(typeof obj.salesmanName === 'string' ? obj.salesmanName : '');
  const bookerId = cleanText(typeof obj.bookerId === 'string' ? obj.bookerId : '');
  const bookerName = cleanText(typeof obj.bookerName === 'string' ? obj.bookerName : '');
  const company = cleanText(typeof obj.company === 'string' ? obj.company : '');
  const group = cleanText(typeof obj.group === 'string' ? obj.group : '');

  if (area) out.area = area;
  if (city) out.city = city;
  if (salesmanId || salesmanName) {
    if (salesmanId) out.salesmanId = salesmanId;
    if (salesmanName) out.salesmanName = salesmanName;
  }
  if (bookerId || bookerName) {
    if (bookerId) out.bookerId = bookerId;
    if (bookerName) out.bookerName = bookerName;
  }
  if (company) out.company = company;
  if (group) out.group = group;

  const expNum = Number(obj.minExpiryDays);
  if (obj.minExpiryDays !== null && obj.minExpiryDays !== undefined && obj.minExpiryDays !== '' && Number.isFinite(expNum) && expNum > 0) {
    out.minExpiryDays = Math.min(1825, Math.floor(expNum));
  }

  return out;
}

export function loadInvoiceLocks(uid?: string | null): InvoiceLockConfig {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getInvoiceLocksStorageKey(uid));
    if (!raw) return {};
    return sanitizeInvoiceLocks(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveInvoiceLocks(
  uid: string | null | undefined,
  config: InvoiceLockConfig
): InvoiceLockConfig {
  const clean = sanitizeInvoiceLocks(config);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(getInvoiceLocksStorageKey(uid), JSON.stringify(clean));
    } catch {
      // ignore storage errors
    }
  }
  return clean;
}

export function clearInvoiceLockFieldFromConfig(
  config: InvoiceLockConfig,
  field: InvoiceLockFieldKey
): InvoiceLockConfig {
  const next: InvoiceLockConfig = { ...config };
  switch (field) {
    case 'area':
      delete next.area;
      break;
    case 'city':
      delete next.city;
      break;
    case 'salesman':
      delete next.salesmanId;
      delete next.salesmanName;
      break;
    case 'booker':
      delete next.bookerId;
      delete next.bookerName;
      break;
    case 'company':
      delete next.company;
      break;
    case 'group':
      delete next.group;
      break;
    case 'minExpiryDays':
      delete next.minExpiryDays;
      break;
  }
  return sanitizeInvoiceLocks(next);
}

export function clearInvoiceLockField(
  uid: string | null | undefined,
  field: InvoiceLockFieldKey
): InvoiceLockConfig {
  const current = loadInvoiceLocks(uid);
  const next = clearInvoiceLockFieldFromConfig(current, field);
  return saveInvoiceLocks(uid, next);
}

export function clearAllInvoiceLocks(uid?: string | null): InvoiceLockConfig {
  return saveInvoiceLocks(uid, {});
}

export function countActiveInvoiceLocks(config: InvoiceLockConfig): number {
  let count = 0;
  if (cleanText(config.area)) count += 1;
  if (cleanText(config.city)) count += 1;
  if (cleanText(config.salesmanId) || cleanText(config.salesmanName)) count += 1;
  if (cleanText(config.bookerId) || cleanText(config.bookerName)) count += 1;
  if (cleanText(config.company)) count += 1;
  if (cleanText(config.group)) count += 1;
  if (typeof config.minExpiryDays === 'number' && config.minExpiryDays > 0) count += 1;
  return count;
}

export function hasAnyInvoiceLock(config: InvoiceLockConfig): boolean {
  return countActiveInvoiceLocks(config) > 0;
}

// ---------------------------------------------------------------------------
// Customer Area & City Lock Helpers
// ---------------------------------------------------------------------------

export interface CustomerAreaCityMeta {
  areas: string[];
  cities: string[];
  allTokensNorm: string[];
  primaryArea: string;
  primaryCity: string;
}

function splitAddressSegments(raw?: string | null): string[] {
  const cleaned = cleanText(raw);
  if (!cleaned) return [];
  return cleaned
    .split(/[,;|\n]+/)
    .map((s) => cleanText(s))
    .filter((s) => s.length >= 2 && !/^\d+$/.test(s));
}

function buildDistributionSalesCustomerIndex(
  distributionSales: DistributionSale[]
): {
  byCode: Map<string, { add1: Set<string>; add2: Set<string> }>;
  byName: Map<string, { add1: Set<string>; add2: Set<string> }>;
} {
  const byCode = new Map<string, { add1: Set<string>; add2: Set<string> }>();
  const byName = new Map<string, { add1: Set<string>; add2: Set<string> }>();

  const addEntry = (
    map: Map<string, { add1: Set<string>; add2: Set<string> }>,
    key: string,
    a1: string,
    a2: string
  ) => {
    if (!key) return;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { add1: new Set<string>(), add2: new Set<string>() };
      map.set(key, bucket);
    }
    if (a1) bucket.add1.add(a1);
    if (a2) bucket.add2.add(a2);
  };

  for (const s of distributionSales) {
    const a1 = cleanText(s.custAdd1);
    const a2 = cleanText(s.custAdd2);
    if (!a1 && !a2) continue;
    addEntry(byCode, normKey(s.custCode), a1, a2);
    addEntry(byName, normKey(s.custName), a1, a2);
  }
  return { byCode, byName };
}

function extractCustomerAreaCityWithIndex(
  customer: Pick<Customer, 'custCode' | 'company' | 'name' | 'address'>,
  index: ReturnType<typeof buildDistributionSalesCustomerIndex>
): CustomerAreaCityMeta {
  const areaMap = new Map<string, string>();
  const cityMap = new Map<string, string>();
  const allTokensSet = new Set<string>();

  const pushArea = (val: string) => {
    const c = cleanText(val);
    const k = normKey(c);
    if (!k) return;
    if (!areaMap.has(k)) areaMap.set(k, c);
    allTokensSet.add(k);
  };

  const pushCity = (val: string) => {
    const c = cleanText(val);
    const k = normKey(c);
    if (!k) return;
    if (!cityMap.has(k)) cityMap.set(k, c);
    allTokensSet.add(k);
  };

  const segments = splitAddressSegments(customer.address);
  if (segments.length === 1) {
    pushArea(segments[0]);
    pushCity(segments[0]);
  } else if (segments.length >= 2) {
    for (let i = 0; i < segments.length - 1; i += 1) {
      pushArea(segments[i]);
    }
    pushCity(segments[segments.length - 1]);
  }

  const fullAddr = normKey(customer.address);
  if (fullAddr) allTokensSet.add(fullAddr);

  const codeBucket = index.byCode.get(normKey(customer.custCode));
  const nameBucket =
    index.byName.get(normKey(customer.company)) || index.byName.get(normKey(customer.name));

  for (const b of [codeBucket, nameBucket]) {
    if (!b) continue;
    b.add1.forEach((v) => {
      pushArea(v);
      const parts = splitAddressSegments(v);
      parts.forEach((p) => pushArea(p));
    });
    b.add2.forEach((v) => {
      pushCity(v);
      const parts = splitAddressSegments(v);
      parts.forEach((p) => pushCity(p));
    });
  }

  const areas = Array.from(areaMap.values());
  const cities = Array.from(cityMap.values());
  return {
    areas,
    cities,
    allTokensNorm: Array.from(allTokensSet),
    primaryArea: areas[0] || '',
    primaryCity: cities[0] || '',
  };
}

export function extractCustomerAreaCityMeta(
  customer: Pick<Customer, 'custCode' | 'company' | 'name' | 'address'>,
  distributionSales: DistributionSale[] = []
): CustomerAreaCityMeta {
  const index = buildDistributionSalesCustomerIndex(distributionSales);
  return extractCustomerAreaCityWithIndex(customer, index);
}

export function getUniqueAreaOptions(
  customers: Customer[],
  distributionSales: DistributionSale[] = [],
  includeValue?: string
): string[] {
  const map = new Map<string, string>();
  const index = buildDistributionSalesCustomerIndex(distributionSales);
  for (const c of customers) {
    const meta = extractCustomerAreaCityWithIndex(c, index);
    for (const a of meta.areas) {
      const k = normKey(a);
      if (k && !map.has(k)) map.set(k, a);
    }
  }
  if (cleanText(includeValue)) {
    const k = normKey(includeValue);
    if (k && !map.has(k)) map.set(k, cleanText(includeValue));
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export function getUniqueCityOptions(
  customers: Customer[],
  distributionSales: DistributionSale[] = [],
  includeValue?: string
): string[] {
  const map = new Map<string, string>();
  const index = buildDistributionSalesCustomerIndex(distributionSales);
  for (const c of customers) {
    const meta = extractCustomerAreaCityWithIndex(c, index);
    for (const city of meta.cities) {
      const k = normKey(city);
      if (k && !map.has(k)) map.set(k, city);
    }
  }
  if (cleanText(includeValue)) {
    const k = normKey(includeValue);
    if (k && !map.has(k)) map.set(k, cleanText(includeValue));
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

function matchesLocationLock(
  dedicatedValues: string[],
  allTokensNorm: string[],
  rawAddress: string | undefined,
  lockValue: string
): boolean {
  const needle = normKey(lockValue);
  if (!needle) return true;
  if (dedicatedValues.length > 0) {
    return dedicatedValues.some((v) => {
      const k = normKey(v);
      return k === needle || k.includes(needle);
    });
  }
  if (allTokensNorm.some((t) => t === needle || t.includes(needle))) {
    return true;
  }
  const addrNorm = normKey(rawAddress);
  if (addrNorm && addrNorm.includes(needle)) {
    return true;
  }
  return false;
}

export function buildCustomerLockMetaMap(
  customers: Customer[],
  distributionSales: DistributionSale[] = []
): Map<string, CustomerAreaCityMeta> {
  const index = buildDistributionSalesCustomerIndex(distributionSales);
  const map = new Map<string, CustomerAreaCityMeta>();
  for (const c of customers) {
    map.set(c.id, extractCustomerAreaCityWithIndex(c, index));
  }
  return map;
}

export function doesCustomerMatchLocks(
  customer: Pick<Customer, 'id' | 'custCode' | 'company' | 'name' | 'address'>,
  meta: CustomerAreaCityMeta,
  locks: InvoiceLockConfig
): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (cleanText(locks.area)) {
    const ok = matchesLocationLock(meta.areas, meta.allTokensNorm, customer.address, locks.area!);
    if (!ok) {
      reasons.push(`Customer does not match Area Lock "${locks.area}".`);
    }
  }
  if (cleanText(locks.city)) {
    const ok = matchesLocationLock(meta.cities, meta.allTokensNorm, customer.address, locks.city!);
    if (!ok) {
      reasons.push(`Customer does not match City Lock "${locks.city}".`);
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

export function filterCustomersByLocks(
  customers: Customer[],
  distributionSales: DistributionSale[],
  locks: InvoiceLockConfig
): Customer[] {
  if (!cleanText(locks.area) && !cleanText(locks.city)) return customers;
  const metaMap = buildCustomerLockMetaMap(customers, distributionSales);
  return customers.filter((c) => {
    const meta = metaMap.get(c.id) || {
      areas: [],
      cities: [],
      allTokensNorm: [],
      primaryArea: '',
      primaryCity: '',
    };
    return doesCustomerMatchLocks(c, meta, locks).allowed;
  });
}

// ---------------------------------------------------------------------------
// Product Company & Group Lock Helpers
// ---------------------------------------------------------------------------

export interface ProductLockMeta {
  companies: string[];
  groups: string[];
  primaryCompany: string;
  primaryGroup: string;
}

const GROUP_SEP = '::';

function parseGroupMappingEntry(entry?: string): { company: string; group: string; prodCode: string } | null {
  if (!entry) return null;
  const parts = entry.split(GROUP_SEP);
  if (parts.length < 3) return null;
  const company = cleanText(parts[0]);
  const group = cleanText(parts[1]);
  const prodCode = cleanText(parts.slice(2).join(GROUP_SEP));
  if (!group || !prodCode) return null;
  return {
    company: normKey(company) === 'UNASSIGNED' ? '' : company,
    group,
    prodCode,
  };
}

function parseGroupSettingEntry(entry?: string): { company: string; group: string } | null {
  if (!entry) return null;
  const idx = entry.indexOf(GROUP_SEP);
  if (idx <= 0) {
    const g = cleanText(entry);
    return g ? { company: '', group: g } : null;
  }
  const company = cleanText(entry.slice(0, idx));
  const group = cleanText(entry.slice(idx + GROUP_SEP.length));
  if (!group) return null;
  return { company, group };
}

export function buildProductLockMetaMap(
  products: Product[],
  itemRates: ItemNetRate[] = [],
  stockBatches: StockBatch[] = [],
  distributionSales: DistributionSale[] = [],
  settings?: Pick<OrgSettings, 'itemGroupMappings' | 'itemGroups' | 'principalCompanies'> | null
): Map<string, ProductLockMeta> {
  const byCode = new Map<string, { companies: Map<string, string>; groups: Map<string, string> }>();
  const byName = new Map<string, { companies: Map<string, string>; groups: Map<string, string> }>();

  const ensureBucket = (
    map: Map<string, { companies: Map<string, string>; groups: Map<string, string> }>,
    key: string
  ) => {
    let b = map.get(key);
    if (!b) {
      b = { companies: new Map<string, string>(), groups: new Map<string, string>() };
      map.set(key, b);
    }
    return b;
  };

  const recordMeta = (
    codeRaw: string | undefined,
    nameRaw: string | undefined,
    companyRaw: string | undefined,
    groupRaw: string | undefined
  ) => {
    const c = cleanText(companyRaw);
    const g = cleanText(groupRaw);
    if (!c && !g) return;
    const ck = normKey(c);
    const gk = normKey(g);
    const codeKey = normKey(codeRaw);
    const nameKey = normKey(nameRaw);
    if (codeKey) {
      const b = ensureBucket(byCode, codeKey);
      if (ck && !b.companies.has(ck)) b.companies.set(ck, c);
      if (gk && !b.groups.has(gk)) b.groups.set(gk, g);
    }
    if (nameKey) {
      const b = ensureBucket(byName, nameKey);
      if (ck && !b.companies.has(ck)) b.companies.set(ck, c);
      if (gk && !b.groups.has(gk)) b.groups.set(gk, g);
    }
  };

  for (const entry of settings?.itemGroupMappings || []) {
    const parsed = parseGroupMappingEntry(entry);
    if (parsed) {
      recordMeta(parsed.prodCode, undefined, parsed.company, parsed.group);
    }
  }

  for (const rate of itemRates) {
    recordMeta(rate.prodCode, rate.prodName, rate.company, rate.itemGroup);
  }

  for (const batch of stockBatches) {
    recordMeta(batch.prodCode, batch.prodName, batch.company, undefined);
  }

  for (const sale of distributionSales) {
    recordMeta(sale.prodCode, sale.prodName, sale.company, undefined);
  }

  const out = new Map<string, ProductLockMeta>();
  for (const p of products) {
    const companies = new Map<string, string>();
    const groups = new Map<string, string>();
    const mergeBucket = (b?: { companies: Map<string, string>; groups: Map<string, string> }) => {
      if (!b) return;
      b.companies.forEach((val, key) => {
        if (!companies.has(key)) companies.set(key, val);
      });
      b.groups.forEach((val, key) => {
        if (!groups.has(key)) groups.set(key, val);
      });
    };
    mergeBucket(byCode.get(normKey(p.sku)));
    mergeBucket(byName.get(normKey(p.name)));
    const cat = cleanText(p.category);
    if (cat) {
      const ck = normKey(cat);
      if (ck && !groups.has(ck)) groups.set(ck, cat);
    }
    const compArr = Array.from(companies.values());
    const grpArr = Array.from(groups.values());
    out.set(p.id, {
      companies: compArr,
      groups: grpArr,
      primaryCompany: compArr[0] || '',
      primaryGroup: grpArr[0] || '',
    });
  }
  return out;
}

export function getUniqueCompanyOptions(
  metaMap: Map<string, ProductLockMeta>,
  settings?: Pick<OrgSettings, 'principalCompanies'> | null,
  includeValue?: string
): string[] {
  const map = new Map<string, string>();
  const add = (val?: string) => {
    const c = cleanText(val);
    const k = normKey(c);
    if (k && k !== 'UNASSIGNED' && !map.has(k)) map.set(k, c);
  };
  (settings?.principalCompanies || []).forEach(add);
  metaMap.forEach((meta) => meta.companies.forEach(add));
  add(includeValue);
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export function getUniqueGroupOptions(
  metaMap: Map<string, ProductLockMeta>,
  settings?: Pick<OrgSettings, 'itemGroups'> | null,
  includeValue?: string
): string[] {
  const map = new Map<string, string>();
  const add = (val?: string) => {
    const g = cleanText(val);
    const k = normKey(g);
    if (k && !map.has(k)) map.set(k, g);
  };
  (settings?.itemGroups || []).forEach((entry) => {
    const parsed = parseGroupSettingEntry(entry);
    if (parsed) add(parsed.group);
  });
  metaMap.forEach((meta) => meta.groups.forEach(add));
  add(includeValue);
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export function doesProductMatchLocks(
  meta: ProductLockMeta | undefined,
  locks: InvoiceLockConfig
): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (cleanText(locks.company)) {
    const needle = normKey(locks.company);
    const ok = (meta?.companies || []).some((c) => normKey(c) === needle);
    if (!ok) {
      reasons.push(`Item does not belong to Company Lock "${locks.company}".`);
    }
  }
  if (cleanText(locks.group)) {
    const needle = normKey(locks.group);
    const ok = (meta?.groups || []).some((g) => normKey(g) === needle);
    if (!ok) {
      reasons.push(`Item does not belong to Group Lock "${locks.group}".`);
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

export function filterProductsByLocks(
  products: Product[],
  metaMap: Map<string, ProductLockMeta>,
  locks: InvoiceLockConfig
): Product[] {
  if (!cleanText(locks.company) && !cleanText(locks.group)) return products;
  return products.filter((p) => doesProductMatchLocks(metaMap.get(p.id), locks).allowed);
}

// ---------------------------------------------------------------------------
// Short Expiry Lock Helpers
// ---------------------------------------------------------------------------

export interface ExpiryLockCheckResult {
  allowed: boolean;
  daysLeft: number | null;
  expiryIso: string | null;
  reason?: string;
}

export function getBatchExpiryDaysLeft(
  expiryRaw: string | undefined | null,
  refDateIso: string
): { daysLeft: number | null; expiryIso: string | null } {
  const resolved = resolveExpiryIsoDate(expiryRaw);
  if (!resolved.expiryIso) {
    return { daysLeft: null, expiryIso: null };
  }
  const ref = (refDateIso || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  return {
    daysLeft: daysBetweenIso(ref, resolved.expiryIso),
    expiryIso: resolved.expiryIso,
  };
}

/**
 * Strictly greater-than check: if Short Expiry Lock is set to 120 days,
 * only batches with remaining expiry > 120 days are allowed.
 */
export function isBatchAllowedByExpiryLock(
  expiryRaw: string | undefined | null,
  refDateIso: string,
  minExpiryDays?: number | null
): ExpiryLockCheckResult {
  const { daysLeft, expiryIso } = getBatchExpiryDaysLeft(expiryRaw, refDateIso);
  const minDays =
    typeof minExpiryDays === 'number' && Number.isFinite(minExpiryDays) && minExpiryDays > 0
      ? Math.floor(minExpiryDays)
      : 0;

  if (minDays <= 0) {
    return { allowed: true, daysLeft, expiryIso };
  }

  if (daysLeft === null) {
    return {
      allowed: false,
      daysLeft: null,
      expiryIso: null,
      reason: `Expiry date missing — Short Expiry Lock requires > ${minDays} days.`,
    };
  }

  if (daysLeft <= 0) {
    return {
      allowed: false,
      daysLeft,
      expiryIso,
      reason: `Batch expired (${daysLeft}d) — Short Expiry Lock requires > ${minDays} days.`,
    };
  }

  if (daysLeft <= minDays) {
    return {
      allowed: false,
      daysLeft,
      expiryIso,
      reason: `Short expiry (${daysLeft}d left) — Short Expiry Lock requires > ${minDays} days.`,
    };
  }

  return { allowed: true, daysLeft, expiryIso };
}

export function filterBatchesByExpiryLock<T extends { expiryDate?: string }>(
  batches: T[],
  refDateIso: string,
  minExpiryDays?: number | null
): T[] {
  const minDays =
    typeof minExpiryDays === 'number' && Number.isFinite(minExpiryDays) && minExpiryDays > 0
      ? Math.floor(minExpiryDays)
      : 0;
  if (minDays <= 0) return batches;
  return batches.filter((b) => isBatchAllowedByExpiryLock(b.expiryDate, refDateIso, minDays).allowed);
}
