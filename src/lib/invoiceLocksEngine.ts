import type {
  Customer,
  DistributionSale,
  Invoice,
  InvoiceStatus,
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
  custType?: string;
  salesmanId?: string;
  salesmanName?: string;
  bookerId?: string;
  bookerName?: string;
  company?: string;
  group?: string;
  minExpiryDays?: number | null;
  creditLimitLock?: boolean;
  maxOverdueDays?: number | null;
  maxDiscountPct?: number | null;
  maxBonusPct?: number | null;
  maxBackdateDays?: number | null;
  preventNegativeStock?: boolean;
  blockDuplicateSameDay?: boolean;
}

export type InvoiceLockFieldKey =
  | 'area'
  | 'city'
  | 'custType'
  | 'salesman'
  | 'booker'
  | 'company'
  | 'group'
  | 'minExpiryDays'
  | 'creditLimitLock'
  | 'maxOverdueDays'
  | 'maxDiscountPct'
  | 'maxBonusPct'
  | 'maxBackdateDays'
  | 'preventNegativeStock'
  | 'blockDuplicateSameDay';

export const INVOICE_LOCK_EXPIRY_PRESETS = [60, 90, 120, 180, 270, 365] as const;
export const INVOICE_LOCK_OVERDUE_PRESETS = [15, 30, 45, 60, 90] as const;
export const INVOICE_LOCK_BACKDATE_PRESETS = [0, 1, 3, 7, 15, 30] as const;
export const DEFAULT_PARTY_TYPES = ['Pharmacy', 'Hospital', 'Doctor', 'Wholesale', 'Clinic'] as const;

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
  const custType = cleanText(typeof obj.custType === 'string' ? obj.custType : '');
  const salesmanId = cleanText(typeof obj.salesmanId === 'string' ? obj.salesmanId : '');
  const salesmanName = cleanText(typeof obj.salesmanName === 'string' ? obj.salesmanName : '');
  const bookerId = cleanText(typeof obj.bookerId === 'string' ? obj.bookerId : '');
  const bookerName = cleanText(typeof obj.bookerName === 'string' ? obj.bookerName : '');
  const company = cleanText(typeof obj.company === 'string' ? obj.company : '');
  const group = cleanText(typeof obj.group === 'string' ? obj.group : '');

  if (area) out.area = area;
  if (city) out.city = city;
  if (custType) out.custType = custType;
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

  if (obj.creditLimitLock === true) out.creditLimitLock = true;
  if (obj.preventNegativeStock === true) out.preventNegativeStock = true;
  if (obj.blockDuplicateSameDay === true) out.blockDuplicateSameDay = true;

  const overdueNum = Number(obj.maxOverdueDays);
  if (obj.maxOverdueDays !== null && obj.maxOverdueDays !== undefined && obj.maxOverdueDays !== '' && Number.isFinite(overdueNum) && overdueNum > 0) {
    out.maxOverdueDays = Math.min(1825, Math.floor(overdueNum));
  }

  const discPctNum = Number(obj.maxDiscountPct);
  if (obj.maxDiscountPct !== null && obj.maxDiscountPct !== undefined && obj.maxDiscountPct !== '' && typeof obj.maxDiscountPct !== 'boolean' && Number.isFinite(discPctNum) && discPctNum >= 0) {
    out.maxDiscountPct = Math.min(100, Number(discPctNum.toFixed(2)));
  }

  const bonusPctNum = Number(obj.maxBonusPct);
  if (obj.maxBonusPct !== null && obj.maxBonusPct !== undefined && obj.maxBonusPct !== '' && typeof obj.maxBonusPct !== 'boolean' && Number.isFinite(bonusPctNum) && bonusPctNum >= 0) {
    out.maxBonusPct = Math.min(500, Number(bonusPctNum.toFixed(2)));
  }

  const backdateNum = Number(obj.maxBackdateDays);
  if (obj.maxBackdateDays !== null && obj.maxBackdateDays !== undefined && obj.maxBackdateDays !== '' && typeof obj.maxBackdateDays !== 'boolean' && Number.isFinite(backdateNum) && backdateNum >= 0) {
    out.maxBackdateDays = Math.min(365, Math.floor(backdateNum));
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
    case 'custType':
      delete next.custType;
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
    case 'creditLimitLock':
      delete next.creditLimitLock;
      break;
    case 'maxOverdueDays':
      delete next.maxOverdueDays;
      break;
    case 'maxDiscountPct':
      delete next.maxDiscountPct;
      break;
    case 'maxBonusPct':
      delete next.maxBonusPct;
      break;
    case 'maxBackdateDays':
      delete next.maxBackdateDays;
      break;
    case 'preventNegativeStock':
      delete next.preventNegativeStock;
      break;
    case 'blockDuplicateSameDay':
      delete next.blockDuplicateSameDay;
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
  if (cleanText(config.custType)) count += 1;
  if (cleanText(config.salesmanId) || cleanText(config.salesmanName)) count += 1;
  if (cleanText(config.bookerId) || cleanText(config.bookerName)) count += 1;
  if (cleanText(config.company)) count += 1;
  if (cleanText(config.group)) count += 1;
  if (typeof config.minExpiryDays === 'number' && config.minExpiryDays > 0) count += 1;
  if (config.creditLimitLock) count += 1;
  if (typeof config.maxOverdueDays === 'number' && config.maxOverdueDays > 0) count += 1;
  if (typeof config.maxDiscountPct === 'number' && config.maxDiscountPct >= 0) count += 1;
  if (typeof config.maxBonusPct === 'number' && config.maxBonusPct >= 0) count += 1;
  if (typeof config.maxBackdateDays === 'number' && config.maxBackdateDays >= 0) count += 1;
  if (config.preventNegativeStock) count += 1;
  if (config.blockDuplicateSameDay) count += 1;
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

export function getUniqueCustTypeOptions(
  customers: Customer[],
  includeValue?: string
): string[] {
  const map = new Map<string, string>();
  const add = (val?: string) => {
    const t = cleanText(val);
    const k = normKey(t);
    if (k && !map.has(k)) map.set(k, t);
  };
  DEFAULT_PARTY_TYPES.forEach(add);
  customers.forEach((c) => add(c.custType || 'Pharmacy'));
  add(includeValue);
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export function doesCustomerMatchLocks(
  customer: Pick<Customer, 'id' | 'custCode' | 'company' | 'name' | 'address' | 'custType'>,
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
  if (cleanText(locks.custType)) {
    const effectiveType = normKey(customer.custType || 'Pharmacy');
    if (effectiveType !== normKey(locks.custType)) {
      reasons.push(`Customer type "${customer.custType || 'Pharmacy'}" does not match Party Type Lock "${locks.custType}".`);
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

export function filterCustomersByLocks(
  customers: Customer[],
  distributionSales: DistributionSale[],
  locks: InvoiceLockConfig
): Customer[] {
  if (!cleanText(locks.area) && !cleanText(locks.city) && !cleanText(locks.custType)) return customers;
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

// ---------------------------------------------------------------------------
// #2 Credit Limit & Overdue Bill Lock Helpers
// ---------------------------------------------------------------------------

export function checkCreditLimitLock(
  customer: Pick<Customer, 'balance' | 'creditLimit'>,
  draftGrandTotal: number,
  enabled?: boolean
): {
  allowed: boolean;
  projectedBalance: number;
  creditLimit: number;
  excess: number;
  reason?: string;
} {
  const balance = Number(customer.balance) || 0;
  const limit = Number(customer.creditLimit) || 0;
  const total = Math.max(0, Number(draftGrandTotal) || 0);
  const projectedBalance = Number((balance + total).toFixed(2));
  const excess = limit > 0 ? Math.max(0, Number((projectedBalance - limit).toFixed(2))) : 0;

  if (!enabled || limit <= 0) {
    return { allowed: true, projectedBalance, creditLimit: limit, excess };
  }
  if (projectedBalance > limit + 0.009) {
    return {
      allowed: false,
      projectedBalance,
      creditLimit: limit,
      excess,
      reason: `Credit limit exceeded by ${excess.toLocaleString('en-PK')} (Balance + Invoice: ${projectedBalance.toLocaleString('en-PK')} / Limit: ${limit.toLocaleString('en-PK')}).`,
    };
  }
  return { allowed: true, projectedBalance, creditLimit: limit, excess };
}

function doesInvoiceBelongToCustomer(
  inv: Pick<Invoice, 'customerId' | 'customerName'>,
  customer: Pick<Customer, 'id' | 'company' | 'name'>
): boolean {
  if (customer.id && inv.customerId && inv.customerId === customer.id) return true;
  const invName = normKey(inv.customerName);
  const custCompany = normKey(customer.company);
  const custName = normKey(customer.name);
  if (invName && ((custCompany && invName === custCompany) || (custName && invName === custName))) {
    return true;
  }
  return false;
}

export function checkOverdueBillsLock(
  customer: Pick<Customer, 'id' | 'company' | 'name'>,
  invoices: Invoice[],
  refDateIso: string,
  maxOverdueDays?: number | null
): {
  allowed: boolean;
  oldestOverdueDays: number;
  overdueCount: number;
  overdueInvoices: Invoice[];
  reason?: string;
} {
  const limitDays =
    typeof maxOverdueDays === 'number' && Number.isFinite(maxOverdueDays) && maxOverdueDays > 0
      ? Math.floor(maxOverdueDays)
      : 0;
  const ref = (refDateIso || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);

  const overdueInvoices: Invoice[] = [];
  let oldestOverdueDays = 0;

  for (const inv of invoices) {
    if (inv.status !== 'issued' && inv.status !== 'overdue') continue;
    if (!doesInvoiceBelongToCustomer(inv, customer)) continue;
    const anchor = (inv.dueDate || inv.issueDate || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) continue;
    const overdueDays = daysBetweenIso(anchor, ref);
    if (overdueDays > 0) {
      overdueInvoices.push(inv);
      if (overdueDays > oldestOverdueDays) oldestOverdueDays = overdueDays;
    }
  }

  if (limitDays <= 0) {
    return { allowed: true, oldestOverdueDays, overdueCount: overdueInvoices.length, overdueInvoices };
  }

  const violating = overdueInvoices.filter((inv) => {
    const anchor = (inv.dueDate || inv.issueDate || '').trim().slice(0, 10);
    return daysBetweenIso(anchor, ref) > limitDays;
  });

  if (violating.length > 0) {
    return {
      allowed: false,
      oldestOverdueDays,
      overdueCount: violating.length,
      overdueInvoices: violating,
      reason: `${violating.length} unpaid bill(s) overdue beyond ${limitDays} days (oldest: ${oldestOverdueDays}d — #${violating[0].invoiceNumber}).`,
    };
  }
  return { allowed: true, oldestOverdueDays, overdueCount: overdueInvoices.length, overdueInvoices };
}

// ---------------------------------------------------------------------------
// #3 Max Discount & Bonus Cap Lock Helpers
// ---------------------------------------------------------------------------

export function checkLineDiscountBonusLock(params: {
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  bonus: number;
  maxDiscountPct?: number | null;
  maxBonusPct?: number | null;
}): {
  allowed: boolean;
  discountPct: number;
  bonusPct: number;
  reasons: string[];
} {
  const qty = Math.max(0, Number(params.quantity) || 0);
  const price = Math.max(0, Number(params.unitPrice) || 0);
  const disc = Math.max(0, Number(params.discountAmount) || 0);
  const bonus = Math.max(0, Number(params.bonus) || 0);
  const gross = qty * price;
  const discountPct = gross > 0 ? Number(((disc / gross) * 100).toFixed(2)) : disc > 0 ? 100 : 0;
  const bonusPct = qty > 0 ? Number(((bonus / qty) * 100).toFixed(2)) : bonus > 0 ? 100 : 0;
  const reasons: string[] = [];

  if (
    typeof params.maxDiscountPct === 'number' &&
    Number.isFinite(params.maxDiscountPct) &&
    params.maxDiscountPct >= 0
  ) {
    if (discountPct > params.maxDiscountPct + 0.01) {
      reasons.push(
        `Discount ${discountPct.toFixed(2)}% exceeds Max Discount Lock (${params.maxDiscountPct}%).`
      );
    }
  }

  if (
    typeof params.maxBonusPct === 'number' &&
    Number.isFinite(params.maxBonusPct) &&
    params.maxBonusPct >= 0
  ) {
    if (bonusPct > params.maxBonusPct + 0.01) {
      reasons.push(
        `Bonus ${bonusPct.toFixed(2)}% exceeds Max Bonus Lock (${params.maxBonusPct}%).`
      );
    }
  }

  return { allowed: reasons.length === 0, discountPct, bonusPct, reasons };
}

// ---------------------------------------------------------------------------
// #4 Invoice Date / Backdate Lock Helper
// ---------------------------------------------------------------------------

export function checkInvoiceDateLock(
  issueDateIso: string,
  todayIso: string,
  maxBackdateDays?: number | null
): { allowed: boolean; daysAgo: number | null; reason?: string } {
  const d = (issueDateIso || '').trim().slice(0, 10);
  const today = (todayIso || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  if (
    typeof maxBackdateDays !== 'number' ||
    !Number.isFinite(maxBackdateDays) ||
    maxBackdateDays < 0
  ) {
    return { allowed: true, daysAgo: /^\d{4}-\d{2}-\d{2}$/.test(d) ? daysBetweenIso(d, today) : null };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return { allowed: false, daysAgo: null, reason: 'Invalid invoice date.' };
  }
  const limit = Math.floor(maxBackdateDays);
  const daysAgo = daysBetweenIso(d, today); // > 0 means past date, < 0 means future date
  if (daysAgo < 0) {
    return {
      allowed: false,
      daysAgo,
      reason: `Future date (${d}) is blocked by Date Lock (Today: ${today}).`,
    };
  }
  if (limit === 0 && daysAgo > 0) {
    return {
      allowed: false,
      daysAgo,
      reason: `Today-Only Date Lock is active — only ${today} is allowed (selected: ${d}).`,
    };
  }
  if (daysAgo > limit) {
    return {
      allowed: false,
      daysAgo,
      reason: `Backdate ${daysAgo}d ago exceeds Date Lock limit of ${limit} day(s) (Today: ${today}).`,
    };
  }
  return { allowed: true, daysAgo };
}

// ---------------------------------------------------------------------------
// #6 Zero / Negative Available Stock Lock Helper
// ---------------------------------------------------------------------------

export function checkAvailableStockLock(params: {
  requestedQty: number;
  availableQty: number | null;
  enabled?: boolean;
  label?: string;
}): { allowed: boolean; reason?: string } {
  if (!params.enabled) return { allowed: true };
  if (params.availableQty === null || !Number.isFinite(params.availableQty)) {
    return { allowed: true };
  }
  const req = Math.max(0, Number(params.requestedQty) || 0);
  const avail = Math.max(0, Number(params.availableQty) || 0);
  if (avail <= 0) {
    return {
      allowed: false,
      reason: `Out of stock${params.label ? ` (${params.label})` : ''} — 0 units available.`,
    };
  }
  if (req > avail) {
    return {
      allowed: false,
      reason: `Requested ${req} unit(s) exceed available stock (${avail})${params.label ? ` for ${params.label}` : ''}.`,
    };
  }
  return { allowed: true };
}

// ---------------------------------------------------------------------------
// #8 Same-Day Duplicate Invoice Lock Helper
// ---------------------------------------------------------------------------

export function findSameDayDuplicateInvoices(
  customer: Pick<Customer, 'id' | 'company' | 'name'>,
  issueDateIso: string,
  invoices: Invoice[],
  excludeInvoiceId?: string
): Invoice[] {
  const targetDate = (issueDateIso || '').trim().slice(0, 10);
  if (!targetDate) return [];
  return invoices.filter((inv) => {
    if (inv.status === 'void') return false;
    if (excludeInvoiceId && inv.id === excludeInvoiceId) return false;
    const invDate = (inv.issueDate || '').trim().slice(0, 10);
    if (invDate !== targetDate) return false;
    return doesInvoiceBelongToCustomer(inv, customer);
  });
}

export function checkDuplicateSameDayLock(
  customer: Pick<Customer, 'id' | 'company' | 'name'>,
  issueDateIso: string,
  invoices: Invoice[],
  enabled?: boolean,
  excludeInvoiceId?: string
): { allowed: boolean; duplicates: Invoice[]; reason?: string } {
  const duplicates = findSameDayDuplicateInvoices(customer, issueDateIso, invoices, excludeInvoiceId);
  if (!enabled || duplicates.length === 0) {
    return { allowed: true, duplicates };
  }
  const nums = duplicates.slice(0, 3).map((d) => `#${d.invoiceNumber}`).join(', ');
  return {
    allowed: false,
    duplicates,
    reason: `Same-day invoice already exists for ${customer.company || customer.name} on ${issueDateIso} (${nums}).`,
  };
}

// ---------------------------------------------------------------------------
// #6 Cash-Only / Defaulter Party Lock Helper
// ---------------------------------------------------------------------------

export function checkCashOnlyPartyLock(
  customer: Pick<Customer, 'cashOnly' | 'cashOnlyReason' | 'company' | 'name'> | null | undefined,
  invoiceStatus: InvoiceStatus
): {
  allowed: boolean;
  isCashOnly: boolean;
  reason?: string;
} {
  if (!customer?.cashOnly) {
    return { allowed: true, isCashOnly: false };
  }
  if (invoiceStatus === 'issued' || invoiceStatus === 'overdue') {
    const why = cleanText(customer.cashOnlyReason);
    return {
      allowed: false,
      isCashOnly: true,
      reason: `Cash-Only / Defaulter party (${customer.company || customer.name})${why ? ` — ${why}` : ''}. Credit billing is blocked; set status to Paid (Cash/Advance) or Draft.`,
    };
  }
  return { allowed: true, isCashOnly: true };
}
