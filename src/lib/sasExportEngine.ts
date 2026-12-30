import type {
  Customer,
  DamagedStockEntry,
  DistributionSale,
  ItemNetRate,
  PharmaReturn,
  Product,
  StockBatch,
} from '../types/erp.ts';

export const SAS_STOCK_HEADER =
  'dstbid date       itemid    itemname                                           batch             closing      INTRANSIT       SHORTAGE        EXPIRED';
export const SAS_INV_HEADER =
  'dstbid docno        date       custid     ct areaid           itemid    itemname                                           batch             price          qty         bqty      discamt          net R';
export const SAS_CUST_HEADER =
  'dstbid custid     custname                                           address                                            ct areaid           areaname                                          ';

export const SAS_LINE_LENGTHS = {
  stock: 149,
  inv: 200,
  cust: 190,
} as const;

const CRLF = '\r\n';
const DEFAULT_DSTBID = '116';
const DSTBID_STORAGE_KEY = 'alharram_sas_dstbid_map_v1';

export interface SasExportOptions {
  company: string;
  dstbid: string;
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
  stockAsOfDate: string; // YYYY-MM-DD
  includeBonusInClosing?: boolean;
  includeZeroStock?: boolean;
  includeApprovedReturns?: boolean;
  includeDamagedAsShortage?: boolean;
  areaCodeSeed?: Record<string, string>;
}

export interface SasExportInput {
  customers: Customer[];
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  pharmaReturns: PharmaReturn[];
  damagedStock?: DamagedStockEntry[];
  itemRates?: ItemNetRate[];
}

export interface SasExportStats {
  stockRows: number;
  closingUnits: number;
  expiredUnits: number;
  shortageUnits: number;
  invRows: number;
  saleRows: number;
  returnRows: number;
  grossSaleValue: number;
  returnValue: number;
  netSaleValue: number;
  discountTotal: number;
  customerRows: number;
  uniqueAreas: number;
}

export interface SasExportBundle {
  company: string;
  dstbid: string;
  zipFileName: string;
  fileNames: {
    stock: string;
    inv: string;
    cust: string;
  };
  files: {
    stock: string;
    inv: string;
    cust: string;
  };
  zipBytes: Uint8Array;
  stats: SasExportStats;
  areaCodeMap: Record<string, string>;
}

/**
 * Cleans arbitrary text into single-line ASCII safe for fixed-width legacy pharma SAS readers.
 */
export function cleanSasText(value?: string | number | null): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fitLeft(value: string | number | null | undefined, width: number): string {
  const cleaned = cleanSasText(value);
  if (cleaned.length >= width) return cleaned.slice(0, width);
  return cleaned.padEnd(width, ' ');
}

function fitRight(value: string, width: number): string {
  const cleaned = cleanSasText(value);
  if (cleaned.length >= width) return cleaned.slice(cleaned.length - width);
  return cleaned.padStart(width, ' ');
}

function fmtInt(n: number): string {
  const safe = Number.isFinite(n) ? Math.round(n) : 0;
  return String(safe);
}

function fmtMoney2(n: number): string {
  const safe = Number.isFinite(n) ? n : 0;
  return safe.toFixed(2);
}

/**
 * Normalizes various date strings into YYYY-MM-DD (or '' if unparseable).
 */
export function normalizeToIsoDate(raw?: string | null): string {
  const s = cleanSasText(raw);
  if (!s) return '';

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // YYYY-MM -> last day of month (useful for expiry dates)
  m = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12) {
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }

  // MM/YYYY or MM-YYYY -> last day of month
  m = s.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) {
    const mo = Number(m[1]);
    const y = Number(m[2]);
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12) {
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }

  // MM-YY or MM/YY -> last day of month
  m = s.match(/^(\d{1,2})[-/](\d{2})$/);
  if (m) {
    const mo = Number(m[1]);
    const y = 2000 + Number(m[2]);
    if (mo >= 1 && mo <= 12) {
      const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }

  return '';
}

/**
 * Formats YYYY-MM-DD (or raw date) into DD/MM/YYYY for SAS output.
 */
export function formatSasDate(raw?: string | null, fallbackIso = '2026-01-01'): string {
  const iso = normalizeToIsoDate(raw) || normalizeToIsoDate(fallbackIso) || '2026-01-01';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Maps ERP customer type text into pharma SAS 2-digit ct code:
 * 01 = Wholesale / Distributor / Agency
 * 02 = Retail / Pharmacy / Medical Store (default)
 * 04 = Hospital / Clinic / Doctor / Institution
 */
export function mapSasCustomerType(rawType?: string | null, custName?: string | null): '01' | '02' | '04' {
  const t = `${cleanSasText(rawType)} ${cleanSasText(custName)}`.toUpperCase();
  if (
    /\b(01|WHOLE\s*SALE|WHOLESALER|DISTRIBUT|AGENCY|DEALER|STOCKIST|TRADER|SUB\s*DIST)\b/.test(t)
  ) {
    return '01';
  }
  if (
    /\b(04|HOSP|HOSPITAL|CLINIC|DOCTOR|DR\.?|SURGICAL|LAB|LABORATORY|DISPENSARY|INSTITUTE|FOUNDATION|CENTRE|CENTER|TRUST|DHQ|THQ|BHU|RHC|MCH)\b/.test(
      t
    )
  ) {
    return '04';
  }
  return '02';
}

function normalizeCompany(raw?: string | null): string {
  return cleanSasText(raw).toUpperCase();
}

function normalizeAreaName(custAdd2?: string | null, custAdd1?: string | null, fallback = 'OTHERS'): string {
  const candidate = cleanSasText(custAdd2) || cleanSasText(custAdd1);
  if (!candidate || candidate === '.' || candidate === '..' || candidate === '-') {
    return fallback;
  }
  return candidate.toUpperCase();
}

function resolveAddressText(custAdd1?: string | null, custAdd2?: string | null, areaName = 'OTHERS'): string {
  const a1 = cleanSasText(custAdd1);
  const a2 = cleanSasText(custAdd2);
  if (a1 && a1 !== '.' && a1 !== '..' && a1 !== '-') return a1.toUpperCase();
  if (a2 && a2 !== '.' && a2 !== '..' && a2 !== '-') return a2.toUpperCase();
  return areaName;
}

function stableNumericAreaId(areaName: string, used: Set<string>): string {
  // Deterministic hash in 100..9999 so same area name produces same ID across exports
  let hash = 5381;
  for (let i = 0; i < areaName.length; i += 1) {
    hash = ((hash << 5) + hash + areaName.charCodeAt(i)) >>> 0;
  }
  let candidate = 100 + (hash % 9800);
  while (used.has(String(candidate))) {
    candidate = candidate >= 9999 ? 100 : candidate + 1;
  }
  return String(candidate);
}

function getOrAssignAreaId(
  areaName: string,
  map: Map<string, string>,
  used: Set<string>
): string {
  const key = areaName.toUpperCase();
  const existing = map.get(key);
  if (existing) return existing;
  // If the area itself is already a short numeric code, preserve it
  const num = /^\d{1,6}$/.test(key) ? key : stableNumericAreaId(key, used);
  map.set(key, num);
  used.add(num);
  return num;
}

export function sanitizeDstbid(raw?: string | null): string {
  const clean = cleanSasText(raw).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
  return clean || DEFAULT_DSTBID;
}

function sanitizeFileSlug(raw: string): string {
  return (
    cleanSasText(raw)
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toUpperCase() || 'COMPANY'
  );
}

export function buildSasStockLine(fields: {
  dstbid: string;
  date: string; // DD/MM/YYYY
  itemId: string;
  itemName: string;
  batch: string;
  closing: number;
  intransit: number;
  shortage: number;
  expired: number;
}): string {
  const line =
    fitLeft(fields.dstbid, 6) +
    ' ' +
    fitLeft(fields.date, 10) +
    ' ' +
    fitLeft(fields.itemId, 9) +
    ' ' +
    fitLeft(fields.itemName.toUpperCase(), 50) +
    ' ' +
    fitLeft(fields.batch.toUpperCase(), 17) +
    ' ' +
    fitRight(fmtInt(fields.closing), 7) +
    fitRight(fmtInt(fields.intransit), 15) +
    fitRight(fmtInt(fields.shortage), 15) +
    fitRight(fmtInt(fields.expired), 15);
  return line;
}

export function buildSasInvLine(fields: {
  dstbid: string;
  docno: string;
  date: string; // DD/MM/YYYY
  custId: string;
  ct: '01' | '02' | '04';
  areaId: string;
  itemId: string;
  itemName: string;
  batch: string;
  price: number;
  qty: number;
  bqty: number;
  discamt: number;
  net: number;
  flag: 'S' | 'R';
}): string {
  // Exact 23-char span [123:146]: batch (left 14) + price (right 9)
  // Matches sample files byte-for-byte for batches <= 9 chars & prices <= 999999.99,
  // while also accommodating longer batch codes cleanly without shifting columns.
  const priceStr = fmtMoney2(Math.abs(fields.price));
  const batchField =
    priceStr.length > 8
      ? fitLeft(fields.batch.toUpperCase(), 23 - priceStr.length - 1) + ' '
      : fitLeft(fields.batch.toUpperCase(), 14);
  const priceField = fitRight(priceStr, 23 - batchField.length);

  return (
    fitLeft(fields.dstbid, 6) +
    ' ' +
    fitLeft(fields.docno, 12) +
    ' ' +
    fitLeft(fields.date, 10) +
    ' ' +
    fitLeft(fields.custId, 10) +
    ' ' +
    fitLeft(fields.ct, 2) +
    ' ' +
    fitLeft(fields.areaId, 16) +
    ' ' +
    fitLeft(fields.itemId, 9) +
    ' ' +
    fitLeft(fields.itemName.toUpperCase(), 50) +
    ' ' +
    batchField +
    priceField +
    fitRight(fmtInt(fields.qty), 13) +
    fitRight(fmtInt(fields.bqty), 13) +
    fitRight(fmtMoney2(Math.abs(fields.discamt)), 13) +
    fitRight(fmtMoney2(Math.abs(fields.net)), 13) +
    ' ' +
    fields.flag
  );
}

export function buildSasCustLine(fields: {
  dstbid: string;
  custId: string;
  custName: string;
  address: string;
  ct: '01' | '02' | '04';
  areaId: string;
  areaName: string;
}): string {
  return (
    fitLeft(fields.dstbid, 6) +
    ' ' +
    fitLeft(fields.custId, 10) +
    ' ' +
    fitLeft(fields.custName.toUpperCase(), 50) +
    ' ' +
    fitLeft(fields.address.toUpperCase(), 50) +
    ' ' +
    fitLeft(fields.ct, 2) +
    ' ' +
    fitLeft(fields.areaId, 16) +
    ' ' +
    fitLeft(fields.areaName.toUpperCase(), 50)
  );
}

/**
 * Generates all 3 fixed-width pharma SAS files (`STOCK`, `inv`, `cust`) plus a valid
 * uncompressed PKZIP archive containing them, filtered to one principal company.
 */
export function buildSasCompanyZip(
  input: SasExportInput,
  options: SasExportOptions
): SasExportBundle {
  const targetCompany = normalizeCompany(options.company);
  const isAllCompanies = !targetCompany || targetCompany === 'ALL';
  const dstbid = sanitizeDstbid(options.dstbid);
  const fromIso = normalizeToIsoDate(options.fromDate);
  const toIso = normalizeToIsoDate(options.toDate);
  const asOfIso = normalizeToIsoDate(options.stockAsOfDate) || toIso || '2026-12-30';
  const asOfSasDate = formatSasDate(asOfIso);
  const includeBonusInClosing = options.includeBonusInClosing ?? true;
  const includeZeroStock = options.includeZeroStock ?? false;
  const includeApprovedReturns = options.includeApprovedReturns ?? true;
  const includeDamagedAsShortage = options.includeDamagedAsShortage ?? true;

  // Lookup helpers for resolving company/name on records missing optional fields
  const prodCompanyByCode = new Map<string, string>();
  const prodNameByCode = new Map<string, string>();

  (input.itemRates || []).forEach((r) => {
    const code = cleanSasText(r.prodCode).toUpperCase();
    if (!code) return;
    if (r.company) prodCompanyByCode.set(code, normalizeCompany(r.company));
    if (r.prodName) prodNameByCode.set(code, cleanSasText(r.prodName));
  });
  input.stockBatches.forEach((b) => {
    const code = cleanSasText(b.prodCode).toUpperCase();
    if (!code) return;
    if (b.company && !prodCompanyByCode.has(code)) prodCompanyByCode.set(code, normalizeCompany(b.company));
    if (b.prodName && !prodNameByCode.has(code)) prodNameByCode.set(code, cleanSasText(b.prodName));
  });
  input.products.forEach((p) => {
    const code = cleanSasText(p.sku).toUpperCase();
    if (!code) return;
    if (p.category && !prodCompanyByCode.has(code)) prodCompanyByCode.set(code, normalizeCompany(p.category));
    if (p.name && !prodNameByCode.has(code)) prodNameByCode.set(code, cleanSasText(p.name));
  });

  const matchesCompany = (rawCompany?: string | null, prodCode?: string | null): boolean => {
    if (isAllCompanies) return true;
    const direct = normalizeCompany(rawCompany);
    if (direct) return direct === targetCompany;
    if (prodCode) {
      const mapped = prodCompanyByCode.get(cleanSasText(prodCode).toUpperCase());
      if (mapped) return mapped === targetCompany;
    }
    return false;
  };

  // Seed deterministic area code map
  const areaMap = new Map<string, string>();
  const usedAreaIds = new Set<string>();
  if (options.areaCodeSeed) {
    Object.entries(options.areaCodeSeed).forEach(([k, v]) => {
      const key = cleanSasText(k).toUpperCase();
      const val = cleanSasText(v);
      if (key && val) {
        areaMap.set(key, val);
        usedAreaIds.add(val);
      }
    });
  }

  // Index master customers by code (and uppercase name fallback)
  const customerByCode = new Map<string, Customer>();
  const customerByName = new Map<string, Customer>();
  input.customers.forEach((c) => {
    const code = cleanSasText(c.custCode || c.id);
    if (code) customerByCode.set(code.toUpperCase(), c);
    const nameKey = cleanSasText(c.company || c.name).toUpperCase();
    if (nameKey) customerByName.set(nameKey, c);
  });

  // ---- 1. STOCK FILE ----
  interface StockAggRow {
    itemId: string;
    itemName: string;
    batch: string;
    closing: number;
    intransit: number;
    shortage: number;
    expired: number;
  }

  const stockAgg = new Map<string, StockAggRow>();
  const seenProdCodesInStock = new Set<string>();

  input.stockBatches.forEach((b) => {
    if (!matchesCompany(b.company, b.prodCode)) return;
    const itemId = cleanSasText(b.prodCode);
    if (!itemId) return;
    const batch = cleanSasText(b.batchCode || 'GEN') || 'GEN';
    const itemName =
      cleanSasText(b.prodName) ||
      prodNameByCode.get(itemId.toUpperCase()) ||
      itemId;
    const units = Math.round(
      (Number(b.closingUnits) || 0) + (includeBonusInClosing ? Number(b.closingBonus) || 0 : 0)
    );
    const expIso = normalizeToIsoDate(b.expiryDate);
    const isExpired = Boolean(expIso && expIso < asOfIso);

    const key = `${itemId.toUpperCase()}||${batch.toUpperCase()}`;
    seenProdCodesInStock.add(itemId.toUpperCase());
    const cur = stockAgg.get(key) || {
      itemId,
      itemName,
      batch,
      closing: 0,
      intransit: 0,
      shortage: 0,
      expired: 0,
    };
    if (isExpired) {
      cur.expired += Math.max(0, units);
    } else {
      cur.closing += units;
    }
    if (!cur.itemName || cur.itemName === cur.itemId) cur.itemName = itemName;
    stockAgg.set(key, cur);
  });

  // Merge active damaged/quarantine stock into SHORTAGE column when enabled
  if (includeDamagedAsShortage && input.damagedStock && input.damagedStock.length > 0) {
    input.damagedStock.forEach((d) => {
      if (d.status !== 'in_damage' && d.status !== 'partial_out') return;
      if (!matchesCompany(d.company, d.prodCode)) return;
      const remQty = Math.round(Number(d.remainingQty) || 0);
      if (remQty <= 0) return;
      const itemId = cleanSasText(d.prodCode);
      if (!itemId) return;
      const batch = cleanSasText(d.batchCode || 'DMG') || 'DMG';
      const itemName =
        cleanSasText(d.prodName) ||
        prodNameByCode.get(itemId.toUpperCase()) ||
        itemId;
      const key = `${itemId.toUpperCase()}||${batch.toUpperCase()}`;
      seenProdCodesInStock.add(itemId.toUpperCase());
      const cur = stockAgg.get(key) || {
        itemId,
        itemName,
        batch,
        closing: 0,
        intransit: 0,
        shortage: 0,
        expired: 0,
      };
      cur.shortage += remQty;
      stockAgg.set(key, cur);
    });
  }

  // Fallback: include master catalog products that have no batch record yet if they carry stockQty > 0
  input.products.forEach((p) => {
    const itemId = cleanSasText(p.sku);
    if (!itemId || seenProdCodesInStock.has(itemId.toUpperCase())) return;
    if (!matchesCompany(p.category, itemId)) return;
    const qty = Math.round(Number(p.stockQty) || 0);
    if (!includeZeroStock && qty <= 0) return;
    const batch = cleanSasText(p.batchNo || 'OPEN') || 'OPEN';
    const expIso = normalizeToIsoDate(p.expiryDate);
    const isExpired = Boolean(expIso && expIso < asOfIso);
    const key = `${itemId.toUpperCase()}||${batch.toUpperCase()}`;
    stockAgg.set(key, {
      itemId,
      itemName: cleanSasText(p.name) || itemId,
      batch,
      closing: isExpired ? 0 : qty,
      intransit: 0,
      shortage: 0,
      expired: isExpired ? qty : 0,
    });
  });

  const stockRows = Array.from(stockAgg.values())
    .filter((r) => includeZeroStock || r.closing !== 0 || r.intransit !== 0 || r.shortage !== 0 || r.expired !== 0)
    .sort((a, b) => a.itemName.localeCompare(b.itemName) || a.batch.localeCompare(b.batch));

  const stockLines = [
    SAS_STOCK_HEADER,
    ...stockRows.map((r) =>
      buildSasStockLine({
        dstbid,
        date: asOfSasDate,
        itemId: r.itemId,
        itemName: r.itemName,
        batch: r.batch,
        closing: r.closing,
        intransit: r.intransit,
        shortage: r.shortage,
        expired: r.expired,
      })
    ),
  ];

  // ---- 2. INVOICE / SALES / RETURNS FILE ----
  interface InvRecord {
    docno: string;
    isoDate: string;
    sasDate: string;
    custId: string;
    custName: string;
    address: string;
    areaName: string;
    areaId: string;
    ct: '01' | '02' | '04';
    itemId: string;
    itemName: string;
    batch: string;
    price: number;
    qty: number; // negative for R
    bqty: number;
    discamt: number;
    net: number; // always positive
    flag: 'S' | 'R';
  }

  const invRecords: InvRecord[] = [];
  const returnDedupKeys = new Set<string>();
  const referencedCustomers = new Map<
    string,
    { custId: string; custName: string; address: string; ct: '01' | '02' | '04'; areaId: string; areaName: string }
  >();

  const registerCustomer = (info: {
    custId: string;
    custName: string;
    address: string;
    ct: '01' | '02' | '04';
    areaId: string;
    areaName: string;
  }) => {
    const key = info.custId.toUpperCase();
    const prev = referencedCustomers.get(key);
    if (!prev) {
      referencedCustomers.set(key, info);
      return;
    }
    // Upgrade placeholder name/address if better info arrives
    if ((!prev.custName || prev.custName === '.' || prev.custName === '..') && info.custName) {
      prev.custName = info.custName;
    }
    if ((prev.address === 'OTHERS' || !prev.address) && info.address && info.address !== 'OTHERS') {
      prev.address = info.address;
    }
  };

  input.distributionSales.forEach((s) => {
    if (!matchesCompany(s.company, s.prodCode)) return;
    const iso = normalizeToIsoDate(s.isoDate) || normalizeToIsoDate(s.date);
    if (fromIso && iso && iso < fromIso) return;
    if (toIso && iso && iso > toIso) return;

    const rawUnit = Number(s.unit) || 0;
    const rawNet = Number(s.netValue) || 0;
    const rawFlag = cleanSasText(s.flag).toUpperCase();
    const isReturn = rawFlag === 'R' || rawUnit < 0 || rawNet < 0;
    const flag: 'S' | 'R' = isReturn ? 'R' : 'S';

    const absQty = Math.round(Math.abs(rawUnit));
    const signedQty = isReturn ? -absQty : absQty;
    const bqty = Math.round(Math.abs(Number(s.bonus) || 0));
    const price = Math.abs(Number(s.tradePrice) || Number(s.price) || 0);
    const discamt = Math.abs(Number(s.discount) || 0);
    const computedNet = Math.max(0, absQty * price - discamt);
    const net = Math.abs(rawNet) > 0 ? Math.abs(rawNet) : computedNet;

    const custId = cleanSasText(s.custCode || s.custName || '0').slice(0, 10) || '0';
    const masterCust =
      customerByCode.get(custId.toUpperCase()) ||
      customerByName.get(cleanSasText(s.custName).toUpperCase());

    const custName = cleanSasText(s.custName || masterCust?.company || masterCust?.name) || custId;
    const areaName = normalizeAreaName(s.custAdd2, masterCust?.address || s.custAdd1, 'OTHERS');
    const address = resolveAddressText(s.custAdd1 || masterCust?.address, s.custAdd2, areaName);
    const areaId = getOrAssignAreaId(areaName, areaMap, usedAreaIds);
    const ct = mapSasCustomerType(s.custType || masterCust?.custType, custName);

    const itemId = cleanSasText(s.prodCode);
    const itemName =
      cleanSasText(s.prodName) ||
      prodNameByCode.get(itemId.toUpperCase()) ||
      itemId;
    const batch = cleanSasText(s.batch);
    const docno = cleanSasText(s.invoiceNo || '0');

    if (isReturn) {
      returnDedupKeys.add(
        `${docno.toUpperCase()}|${itemId.toUpperCase()}|${batch.toUpperCase()}|${absQty}`
      );
    }

    invRecords.push({
      docno,
      isoDate: iso || asOfIso,
      sasDate: formatSasDate(iso || asOfIso),
      custId,
      custName,
      address,
      areaName,
      areaId,
      ct,
      itemId,
      itemName,
      batch,
      price,
      qty: signedQty,
      bqty,
      discamt,
      net,
      flag,
    });

    registerCustomer({ custId, custName, address, ct, areaId, areaName });
  });

  if (includeApprovedReturns) {
    input.pharmaReturns.forEach((ret) => {
      if (ret.returnType !== 'sales_return') return;
      if (ret.status !== 'approved' && ret.status !== 'settled') return;
      if (!matchesCompany(ret.company, ret.prodCode)) return;

      const iso = normalizeToIsoDate(ret.returnDate);
      if (fromIso && iso && iso < fromIso) return;
      if (toIso && iso && iso > toIso) return;

      const docno = cleanSasText(ret.returnNumber || ret.refNo || ret.id);
      const itemId = cleanSasText(ret.prodCode);
      const batch = cleanSasText(ret.batchCode);
      const absQty = Math.round(Math.abs(Number(ret.verifiedQty ?? ret.qty) || 0));
      if (absQty <= 0) return;

      const dedupKey = `${docno.toUpperCase()}|${itemId.toUpperCase()}|${batch.toUpperCase()}|${absQty}`;
      if (returnDedupKeys.has(dedupKey)) return;
      returnDedupKeys.add(dedupKey);

      const price = Math.abs(Number(ret.rate) || 0);
      const net = Math.abs(Number(ret.totalAmount) || absQty * price);
      const masterCust =
        (ret.partyCode ? customerByCode.get(cleanSasText(ret.partyCode).toUpperCase()) : undefined) ||
        customerByName.get(cleanSasText(ret.partyName).toUpperCase());

      const custId =
        cleanSasText(ret.partyCode || masterCust?.custCode || ret.partyName || '0').slice(0, 10) || '0';
      const custName = cleanSasText(ret.partyName || masterCust?.company || masterCust?.name) || custId;
      const areaName = normalizeAreaName(masterCust?.address, undefined, 'OTHERS');
      const address = resolveAddressText(masterCust?.address, undefined, areaName);
      const areaId = getOrAssignAreaId(areaName, areaMap, usedAreaIds);
      const ct = mapSasCustomerType(masterCust?.custType, custName);
      const itemName =
        cleanSasText(ret.prodName) ||
        prodNameByCode.get(itemId.toUpperCase()) ||
        itemId;

      invRecords.push({
        docno,
        isoDate: iso || asOfIso,
        sasDate: formatSasDate(iso || asOfIso),
        custId,
        custName,
        address,
        areaName,
        areaId,
        ct,
        itemId,
        itemName,
        batch,
        price,
        qty: -absQty,
        bqty: 0,
        discamt: 0,
        net,
        flag: 'R',
      });

      registerCustomer({ custId, custName, address, ct, areaId, areaName });
    });
  }

  invRecords.sort(
    (a, b) =>
      a.isoDate.localeCompare(b.isoDate) ||
      a.flag.localeCompare(b.flag) ||
      a.docno.localeCompare(b.docno) ||
      a.itemId.localeCompare(b.itemId)
  );

  const invLines = [
    SAS_INV_HEADER,
    ...invRecords.map((r) =>
      buildSasInvLine({
        dstbid,
        docno: r.docno,
        date: r.sasDate,
        custId: r.custId,
        ct: r.ct,
        areaId: r.areaId,
        itemId: r.itemId,
        itemName: r.itemName,
        batch: r.batch,
        price: r.price,
        qty: r.qty,
        bqty: r.bqty,
        discamt: r.discamt,
        net: r.net,
        flag: r.flag,
      })
    ),
  ];

  // ---- 3. CUSTOMERS FILE ----
  // Start with all master customers so principals also receive full customer master,
  // then union every customer referenced by inv.txt for 100% referential integrity.
  input.customers.forEach((c) => {
    const custId = cleanSasText(c.custCode || c.id).slice(0, 10);
    if (!custId) return;
    const custName = cleanSasText(c.company || c.name) || custId;
    const areaName = normalizeAreaName(c.address, undefined, 'OTHERS');
    const address = resolveAddressText(c.address, undefined, areaName);
    const areaId = getOrAssignAreaId(areaName, areaMap, usedAreaIds);
    const ct = mapSasCustomerType(c.custType, custName);
    registerCustomer({ custId, custName, address, ct, areaId, areaName });
  });

  const customerRows = Array.from(referencedCustomers.values()).sort(
    (a, b) => a.custId.localeCompare(b.custId, undefined, { numeric: true })
  );

  const custLines = [
    SAS_CUST_HEADER,
    ...customerRows.map((c) =>
      buildSasCustLine({
        dstbid,
        custId: c.custId,
        custName: c.custName,
        address: c.address,
        ct: c.ct,
        areaId: c.areaId,
        areaName: c.areaName,
      })
    ),
  ];

  const stockContent = stockLines.join(CRLF) + CRLF;
  const invContent = invLines.join(CRLF) + CRLF;
  const custContent = custLines.join(CRLF) + CRLF;

  const fileNames = {
    stock: `${dstbid}STOCK.txt`,
    inv: `${dstbid}inv.txt`,
    cust: `${dstbid}cust.txt`,
  };

  const zipBytes = buildZipBytes([
    { name: fileNames.stock, content: stockContent },
    { name: fileNames.inv, content: invContent },
    { name: fileNames.cust, content: custContent },
  ]);

  const dateStamp = asOfIso.replace(/-/g, '');
  const companySlug = isAllCompanies ? 'ALL_COMPANIES' : sanitizeFileSlug(targetCompany);
  const zipFileName = `${dstbid}_${companySlug}_SAS_${dateStamp}.zip`;

  let saleRows = 0;
  let returnRows = 0;
  let grossSaleValue = 0;
  let returnValue = 0;
  let discountTotal = 0;
  invRecords.forEach((r) => {
    if (r.flag === 'R') {
      returnRows += 1;
      returnValue += r.net;
    } else {
      saleRows += 1;
      grossSaleValue += r.net;
      discountTotal += r.discamt;
    }
  });

  const stats: SasExportStats = {
    stockRows: stockRows.length,
    closingUnits: stockRows.reduce((acc, r) => acc + r.closing, 0),
    expiredUnits: stockRows.reduce((acc, r) => acc + r.expired, 0),
    shortageUnits: stockRows.reduce((acc, r) => acc + r.shortage, 0),
    invRows: invRecords.length,
    saleRows,
    returnRows,
    grossSaleValue,
    returnValue,
    netSaleValue: grossSaleValue - returnValue,
    discountTotal,
    customerRows: customerRows.length,
    uniqueAreas: areaMap.size,
  };

  const areaCodeMap: Record<string, string> = {};
  areaMap.forEach((v, k) => {
    areaCodeMap[k] = v;
  });

  return {
    company: isAllCompanies ? 'ALL' : targetCompany,
    dstbid,
    zipFileName,
    fileNames,
    files: {
      stock: stockContent,
      inv: invContent,
      cust: custContent,
    },
    zipBytes,
    stats,
    areaCodeMap,
  };
}

// ============================================================
// Zero-dependency PKZIP (STORE / method 0) archive builder
// ============================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toAsciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    out[i] = str.charCodeAt(i) & 0x7f;
  }
  return out;
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Builds a valid standard PKZIP (.zip) file using STORE (method 0) compression.
 * Compatible with Windows Explorer, WinRAR, 7-Zip, macOS Archive Utility, and Python zipfile.
 */
export function buildZipBytes(
  entries: Array<{ name: string; content: string | Uint8Array }>,
  timestamp = new Date()
): Uint8Array {
  const { dosTime, dosDate } = getDosDateTime(timestamp);
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = toAsciiBytes(entry.name);
    const dataBytes =
      typeof entry.content === 'string'
        ? new TextEncoder().encode(entry.content)
        : entry.content;
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 + nameBytes.length)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfv = new DataView(lfh.buffer);
    lfv.setUint32(0, 0x04034b50, true); // local file header sig
    lfv.setUint16(4, 20, true); // version needed to extract
    lfv.setUint16(6, 0, true); // general purpose bit flag
    lfv.setUint16(8, 0, true); // compression method = 0 (STORE)
    lfv.setUint16(10, dosTime, true);
    lfv.setUint16(12, dosDate, true);
    lfv.setUint32(14, crc, true);
    lfv.setUint32(18, size, true); // compressed size
    lfv.setUint32(22, size, true); // uncompressed size
    lfv.setUint16(26, nameBytes.length, true);
    lfv.setUint16(28, 0, true); // extra field length
    lfh.set(nameBytes, 30);

    localParts.push(lfh, dataBytes);

    // Central Directory File Header (46 + nameBytes.length)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014b50, true); // central dir sig
    cdv.setUint16(4, 20, true); // version made by
    cdv.setUint16(6, 20, true); // version needed
    cdv.setUint16(8, 0, true); // flags
    cdv.setUint16(10, 0, true); // method STORE
    cdv.setUint16(12, dosTime, true);
    cdv.setUint16(14, dosDate, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true); // extra length
    cdv.setUint16(32, 0, true); // comment length
    cdv.setUint16(34, 0, true); // disk number start
    cdv.setUint16(36, 0, true); // internal attrs
    cdv.setUint32(38, 0, true); // external attrs
    cdv.setUint32(42, offset, true); // relative offset of local header
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // end of central dir sig
  ev.setUint16(4, 0, true); // disk number
  ev.setUint16(6, 0, true); // disk where central dir starts
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true); // comment length

  const totalSize = offset + centralSize + eocd.length;
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    result.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    result.set(part, pos);
    pos += part.length;
  }
  result.set(eocd, pos);
  return result;
}

// ============================================================
// Browser helpers for DSTBID persistence & downloads
// ============================================================

export function loadSasDstbidMap(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DSTBID_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const clean: Record<string, string> = {};
    Object.entries(parsed).forEach(([k, v]) => {
      if (k && typeof v === 'string') clean[k.toUpperCase()] = sanitizeDstbid(v);
    });
    return clean;
  } catch {
    return {};
  }
}

export function saveSasDstbidMap(map: Record<string, string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(DSTBID_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function triggerBinaryDownload(bytes: Uint8Array, fileName: string, mimeType: string): void {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const blob = new Blob([buf], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerTextDownload(text: string, fileName: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=ascii' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
