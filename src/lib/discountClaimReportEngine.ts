import type {
  Customer,
  DistributionSale,
  ItemNetRate,
  PharmaReturn,
  Product,
} from '../types/erp';
import type { InvoiceDiscountPoolEntry } from './discountPoolEngine';

export type DiscountClaimTypeOption = 'normal' | 'special' | 'all';
export type DiscountClaimPercentMode = 'all' | 'after' | 'between';
export type DiscountClaimReturnMode = 'this_month' | 'all' | 'none';
export type DiscountClaimReportFormat =
  | 'item_detail'
  | 'pct_detail'
  | 'party_detail'
  | 'group';

export interface DiscountClaimReportFilters {
  discountType: DiscountClaimTypeOption;
  percentMode: DiscountClaimPercentMode;
  claimAfterPct?: number;
  claimMinPct?: number;
  claimMaxPct?: number;
  returnMode: DiscountClaimReturnMode;
  fromDate?: string;
  toDate?: string;
  company?: string;
  group?: string;
  item?: string;
  area?: string;
  city?: string;
  party?: string;
  format: DiscountClaimReportFormat;
}

export interface DiscountClaimLine {
  id: string;
  isoDate: string;
  invoiceNo: string;
  isReturn: boolean;
  source: 'pool' | 'distribution' | 'return';
  company: string;
  group: string;
  prodCode: string;
  prodName: string;
  partyCode: string;
  partyName: string;
  area: string;
  city: string;
  qty: number;
  bonus: number;
  grossAmount: number;
  discountPct: number;
  normalDiscountPct: number;
  normalDiscountAmount: number;
  specialDiscountPct: number;
  specialDiscountAmount: number;
  selectedDiscountAmount: number;
  claimablePct: number;
  claimableAmount: number;
}

export interface DiscountClaimGroupSection {
  groupKey: string;
  groupTitle: string;
  rows: DiscountClaimLine[];
  totalQty: number;
  totalBonus: number;
  totalGross: number;
  totalDiscount: number;
  totalClaimable: number;
  returnCount: number;
  returnAmount: number;
}

export interface DiscountClaimFilterCatalog {
  companies: string[];
  groups: string[];
  items: string[];
  areas: string[];
  cities: string[];
  parties: string[];
}

export interface DiscountClaimReportResult {
  filters: DiscountClaimReportFilters;
  sections: DiscountClaimGroupSection[];
  catalog: DiscountClaimFilterCatalog;
  totalRows: number;
  totalSaleRows: number;
  totalReturnRows: number;
  totalQty: number;
  totalBonus: number;
  totalGross: number;
  totalDiscount: number;
  totalClaimable: number;
  totalReturnDeduction: number;
  netClaimable: number;
  activeReturnMonthKey: string;
}

function roundMoney(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function norm(value?: string | null): string {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function toIsoDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    let yy = dmy[3];
    if (yy.length === 2) yy = `20${yy}`;
    return `${yy}-${mm}-${dd}`;
  }
  return '';
}

export function formatClaimReportDate(iso?: string | null): string {
  const clean = toIsoDate(iso);
  if (!clean) return String(iso || '—');
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

export function formatPctBucket(pct: number): string {
  const rounded = Math.round((Number(pct) || 0) * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

/**
 * Evaluates whether a discount % qualifies under All / Claim After % / Claim Between %,
 * and returns the exact claimable % and amount.
 */
export function evaluateDiscountClaimPct(params: {
  grossAmount: number;
  discountPct: number;
  discountAmount: number;
  mode: DiscountClaimPercentMode;
  claimAfterPct?: number;
  claimMinPct?: number;
  claimMaxPct?: number;
}): { matched: boolean; claimablePct: number; claimableAmount: number } {
  const gross = Number(params.grossAmount) || 0;
  const pct = Number(params.discountPct) || 0;
  const amt = Number(params.discountAmount) || 0;

  if (params.mode === 'after') {
    const threshold = Math.max(0, Number(params.claimAfterPct) || 0);
    if (pct <= threshold + 0.0001) {
      return { matched: false, claimablePct: 0, claimableAmount: 0 };
    }
    const excessPct = roundMoney(pct - threshold);
    const excessAmt =
      gross > 0 ? roundMoney((gross * excessPct) / 100) : roundMoney(amt);
    return { matched: true, claimablePct: excessPct, claimableAmount: excessAmt };
  }

  if (params.mode === 'between') {
    const rawMin = Number(params.claimMinPct);
    const rawMax = Number(params.claimMaxPct);
    const min = Number.isFinite(rawMin) ? Math.max(0, rawMin) : 0;
    const max = Number.isFinite(rawMax) ? Math.max(min, rawMax) : 100;
    if (pct < min - 0.0001 || pct > max + 0.0001) {
      return { matched: false, claimablePct: 0, claimableAmount: 0 };
    }
    return {
      matched: true,
      claimablePct: roundMoney(pct),
      claimableAmount: roundMoney(amt),
    };
  }

  return {
    matched: true,
    claimablePct: roundMoney(pct),
    claimableAmount: roundMoney(amt),
  };
}

export function getDiscountTypeLabel(opt: DiscountClaimTypeOption): string {
  if (opt === 'normal') return 'Normal Discount';
  if (opt === 'special') return 'Special Discount';
  return 'All Discounts (Normal + Special)';
}

export function getReturnModeLabel(opt: DiscountClaimReturnMode): string {
  if (opt === 'this_month') return 'Include This Month Return';
  if (opt === 'all') return 'Include All Return';
  return 'Do Not Include Any Return';
}

export function getFormatLabel(opt: DiscountClaimReportFormat): string {
  switch (opt) {
    case 'item_detail':
      return 'Under Item Detail';
    case 'pct_detail':
      return 'Under % Detail';
    case 'party_detail':
      return 'Under Party Detail';
    case 'group':
      return 'Under Group';
  }
}

export function buildDiscountClaimReport(params: {
  filters: DiscountClaimReportFilters;
  poolEntries: InvoiceDiscountPoolEntry[];
  distributionSales: DistributionSale[];
  pharmaReturns: PharmaReturn[];
  customers: Customer[];
  products: Product[];
  itemRates: ItemNetRate[];
  todayIso?: string;
}): DiscountClaimReportResult {
  const { filters } = params;
  const fromDate = toIsoDate(filters.fromDate);
  const toDate = toIsoDate(filters.toDate);
  const todayIso = toIsoDate(params.todayIso) || new Date().toISOString().slice(0, 10);
  const activeReturnMonthKey = (toDate || fromDate || todayIso).slice(0, 7);

  // Build lookups for Item Group, Area, and City
  const itemGroupMap = new Map<string, string>();
  params.itemRates.forEach((r) => {
    const grp = String(r.itemGroup || '').trim().toUpperCase();
    if (!grp) return;
    if (r.prodCode) itemGroupMap.set(norm(r.prodCode), grp);
    if (r.prodName) itemGroupMap.set(norm(r.prodName), grp);
  });
  params.products.forEach((p) => {
    const grp = String(p.category || '').trim().toUpperCase();
    if (!grp) return;
    if (p.sku && !itemGroupMap.has(norm(p.sku))) itemGroupMap.set(norm(p.sku), grp);
    if (p.name && !itemGroupMap.has(norm(p.name))) itemGroupMap.set(norm(p.name), grp);
  });

  const customerMetaMap = new Map<string, { area: string; city: string; name: string }>();
  params.customers.forEach((c) => {
    const area = String((c as { area?: string }).area || '').trim();
    const city = String((c as { city?: string }).city || c.address || '').trim();
    const meta = { area, city, name: c.name || '' };
    if (c.custCode) customerMetaMap.set(norm(c.custCode), meta);
    if (c.name) customerMetaMap.set(norm(c.name), meta);
    if (c.id) customerMetaMap.set(norm(c.id), meta);
  });

  const resolveGroup = (prodCode?: string, prodName?: string, company?: string): string =>
    itemGroupMap.get(norm(prodCode)) ||
    itemGroupMap.get(norm(prodName)) ||
    String(company || 'GENERAL').trim().toUpperCase() ||
    'GENERAL';

  const resolveAreaCity = (
    partyCode?: string,
    partyName?: string,
    fallbackArea?: string,
    fallbackCity?: string
  ): { area: string; city: string } => {
    const meta =
      customerMetaMap.get(norm(partyCode)) || customerMetaMap.get(norm(partyName));
    const area = String(fallbackArea || meta?.area || '').trim();
    const city = String(fallbackCity || meta?.city || '').trim();
    return { area, city };
  };

  // Catalog sets across all available records
  const companySet = new Set<string>();
  const groupSet = new Set<string>();
  const itemSet = new Set<string>();
  const areaSet = new Set<string>();
  const citySet = new Set<string>();
  const partySet = new Set<string>();

  const registerCatalog = (c: {
    company?: string;
    group?: string;
    prodName?: string;
    area?: string;
    city?: string;
    partyName?: string;
  }) => {
    if (c.company) companySet.add(c.company.toUpperCase());
    if (c.group) groupSet.add(c.group.toUpperCase());
    if (c.prodName) itemSet.add(c.prodName);
    if (c.area) areaSet.add(c.area);
    if (c.city) citySet.add(c.city);
    if (c.partyName) partySet.add(c.partyName);
  };

  const fCompany = filters.company && filters.company !== 'ALL' ? norm(filters.company) : '';
  const fGroup = filters.group && filters.group !== 'ALL' ? norm(filters.group) : '';
  const fItem = filters.item && filters.item !== 'ALL' ? norm(filters.item) : '';
  const fArea = filters.area && filters.area !== 'ALL' ? norm(filters.area) : '';
  const fCity = filters.city && filters.city !== 'ALL' ? norm(filters.city) : '';
  const fParty = filters.party && filters.party !== 'ALL' ? norm(filters.party) : '';

  const matchesSelections = (row: {
    company: string;
    group: string;
    prodName: string;
    prodCode: string;
    area: string;
    city: string;
    partyName: string;
    partyCode: string;
  }): boolean => {
    if (fCompany && norm(row.company) !== fCompany) return false;
    if (fGroup && norm(row.group) !== fGroup) return false;
    if (fItem && norm(row.prodName) !== fItem && norm(row.prodCode) !== fItem) return false;
    if (fArea && norm(row.area) !== fArea) return false;
    if (fCity && norm(row.city) !== fCity) return false;
    if (fParty && norm(row.partyName) !== fParty && norm(row.partyCode) !== fParty) return false;
    return true;
  };

  const poolFingerprints = new Set<string>();
  const lines: DiscountClaimLine[] = [];

  // 1. Discount Pool entries (exact Normal vs Special discount split)
  params.poolEntries.forEach((entry) => {
    if (entry.status === 'void') return;
    const isoDate = toIsoDate(entry.issueDate);
    if (!isoDate) return;
    const { area, city } = resolveAreaCity(entry.customerCode, entry.customerName);

    (entry.lines || []).forEach((ln, idx) => {
      const company = String(ln.company || 'GENERAL').trim().toUpperCase();
      const group = resolveGroup(ln.sku, ln.productName, company);
      registerCatalog({
        company,
        group,
        prodName: ln.productName,
        area,
        city,
        partyName: entry.customerName,
      });

      const fp = `${norm(entry.invoiceNumber)}|${norm(ln.sku || ln.productName)}`;
      poolFingerprints.add(fp);

      if (fromDate && isoDate < fromDate) return;
      if (toDate && isoDate > toDate) return;

      const baseInfo = {
        company,
        group,
        prodName: ln.productName || ln.sku || '—',
        prodCode: ln.sku || '',
        area,
        city,
        partyName: entry.customerName || '—',
        partyCode: entry.customerCode || '',
      };
      if (!matchesSelections(baseInfo)) return;

      const gross = roundMoney(ln.grossAmount);
      const normPct = Number(ln.normalDiscountPct) || 0;
      const normAmt = roundMoney(ln.normalDiscountAmount);
      const specPct = Number(ln.specialDiscountPct) || 0;
      const specAmt = roundMoney(ln.specialDiscountAmount);

      let selPct = 0;
      let selAmt = 0;
      if (filters.discountType === 'normal') {
        selPct = normPct;
        selAmt = normAmt;
      } else if (filters.discountType === 'special') {
        selPct = specPct;
        selAmt = specAmt;
      } else {
        selPct = Number(ln.totalDiscountPct) || (gross > 0 ? roundMoney(((normAmt + specAmt) / gross) * 100) : 0);
        selAmt = roundMoney(ln.totalDiscountAmount || normAmt + specAmt);
      }

      if (selAmt <= 0 && selPct <= 0) return;

      const evalRes = evaluateDiscountClaimPct({
        grossAmount: gross,
        discountPct: selPct,
        discountAmount: selAmt,
        mode: filters.percentMode,
        claimAfterPct: filters.claimAfterPct,
        claimMinPct: filters.claimMinPct,
        claimMaxPct: filters.claimMaxPct,
      });
      if (!evalRes.matched) return;

      lines.push({
        id: `pool-${entry.id}-${idx}`,
        isoDate,
        invoiceNo: entry.invoiceNumber || '',
        isReturn: false,
        source: 'pool',
        ...baseInfo,
        qty: Math.max(0, Number(ln.qty) || 0),
        bonus: Math.max(0, Number(ln.bonus) || 0),
        grossAmount: gross,
        discountPct: roundMoney(selPct),
        normalDiscountPct: normPct,
        normalDiscountAmount: normAmt,
        specialDiscountPct: specPct,
        specialDiscountAmount: specAmt,
        selectedDiscountAmount: selAmt,
        claimablePct: evalRes.claimablePct,
        claimableAmount: evalRes.claimableAmount,
      });
    });
  });

  // 2. Distribution Sales (included for 'normal' and 'all', deduped against pool entries)
  if (filters.discountType === 'normal' || filters.discountType === 'all') {
    params.distributionSales.forEach((s, idx) => {
      const isoDate = toIsoDate(s.isoDate || s.date);
      if (!isoDate) return;
      const company = String(s.company || 'GENERAL').trim().toUpperCase();
      const group = resolveGroup(s.prodCode, s.prodName, company);
      const { area, city } = resolveAreaCity(s.custCode, s.custName, s.custAdd2, s.custAdd1);

      registerCatalog({
        company,
        group,
        prodName: s.prodName,
        area,
        city,
        partyName: s.custName,
      });

      const fp = `${norm(s.invoiceNo)}|${norm(s.prodCode || s.prodName)}`;
      if (poolFingerprints.has(fp)) return;

      if (fromDate && isoDate < fromDate) return;
      if (toDate && isoDate > toDate) return;

      const baseInfo = {
        company,
        group,
        prodName: s.prodName || s.prodCode || '—',
        prodCode: s.prodCode || '',
        area,
        city,
        partyName: s.custName || '—',
        partyCode: s.custCode || '',
      };
      if (!matchesSelections(baseInfo)) return;

      const qty = Math.max(0, Number(s.unit) || 0);
      const tp = Math.max(0, Number(s.tradePrice) || Number(s.price) || 0);
      const disc = roundMoney(Math.max(0, Number(s.discount) || 0));
      const gross = roundMoney(qty * tp > 0 ? qty * tp : (Number(s.netValue) || 0) + disc);
      const pct = gross > 0 ? roundMoney((disc / gross) * 100) : 0;

      if (disc <= 0) return;

      const evalRes = evaluateDiscountClaimPct({
        grossAmount: gross,
        discountPct: pct,
        discountAmount: disc,
        mode: filters.percentMode,
        claimAfterPct: filters.claimAfterPct,
        claimMinPct: filters.claimMinPct,
        claimMaxPct: filters.claimMaxPct,
      });
      if (!evalRes.matched) return;

      lines.push({
        id: `dist-${s.id || idx}`,
        isoDate,
        invoiceNo: s.invoiceNo || '',
        isReturn: false,
        source: 'distribution',
        ...baseInfo,
        qty,
        bonus: Math.max(0, Number(s.bonus) || 0),
        grossAmount: gross,
        discountPct: pct,
        normalDiscountPct: pct,
        normalDiscountAmount: disc,
        specialDiscountPct: 0,
        specialDiscountAmount: 0,
        selectedDiscountAmount: disc,
        claimablePct: evalRes.claimablePct,
        claimableAmount: evalRes.claimableAmount,
      });
    });
  }

  // 3. Sales Returns (Include This Month Return / Include All Return / Do Not Include Any Return)
  if (filters.returnMode !== 'none') {
    params.pharmaReturns.forEach((ret, idx) => {
      if (ret.returnType !== 'sales_return') return;
      if (ret.status !== 'approved' && ret.status !== 'settled') return;
      const isoDate = toIsoDate(ret.returnDate);
      if (!isoDate) return;

      if (filters.returnMode === 'this_month' && !isoDate.startsWith(activeReturnMonthKey)) {
        return;
      }

      const company = String(ret.company || 'GENERAL').trim().toUpperCase();
      const group = resolveGroup(ret.prodCode, ret.prodName, company);
      const { area, city } = resolveAreaCity(ret.partyCode, ret.partyName);

      registerCatalog({
        company,
        group,
        prodName: ret.prodName,
        area,
        city,
        partyName: ret.partyName,
      });

      const baseInfo = {
        company,
        group,
        prodName: ret.prodName || ret.prodCode || '—',
        prodCode: ret.prodCode || '',
        area,
        city,
        partyName: ret.partyName || '—',
        partyCode: ret.partyCode || '',
      };
      if (!matchesSelections(baseInfo)) return;

      const qty = Math.max(0, Number(ret.verifiedQty ?? ret.qty) || 0);
      const amount = roundMoney(Math.max(0, Number(ret.totalAmount) || qty * (Number(ret.rate) || 0)));
      if (amount <= 0 && qty <= 0) return;

      lines.push({
        id: `ret-${ret.id || idx}`,
        isoDate,
        invoiceNo: ret.returnNumber || ret.soldRefInvoice || 'RET',
        isReturn: true,
        source: 'return',
        ...baseInfo,
        qty: -qty,
        bonus: 0,
        grossAmount: -amount,
        discountPct: 0,
        normalDiscountPct: 0,
        normalDiscountAmount: 0,
        specialDiscountPct: 0,
        specialDiscountAmount: 0,
        selectedDiscountAmount: -amount,
        claimablePct: 0,
        claimableAmount: -amount,
      });
    });
  }

  // Group into requested report format
  const sectionMap = new Map<string, DiscountClaimGroupSection>();
  const getGroupBucket = (row: DiscountClaimLine): { key: string; title: string } => {
    switch (filters.format) {
      case 'pct_detail':
        if (row.isReturn) return { key: 'RETURNS', title: 'Sales Return Deductions' };
        return {
          key: formatPctBucket(row.discountPct),
          title: `Discount Rate: ${formatPctBucket(row.discountPct)}`,
        };
      case 'party_detail':
        return {
          key: norm(row.partyName),
          title: `${row.partyName}${row.area ? ` — ${row.area}` : row.city ? ` — ${row.city}` : ''}`,
        };
      case 'group':
        return {
          key: norm(row.group),
          title: `Group: ${row.group}`,
        };
      case 'item_detail':
      default:
        return {
          key: norm(row.prodName),
          title: `${row.prodName}${row.prodCode ? ` (${row.prodCode})` : ''} · ${row.company}`,
        };
    }
  };

  let totalSaleRows = 0;
  let totalReturnRows = 0;
  let totalQty = 0;
  let totalBonus = 0;
  let totalGross = 0;
  let totalDiscount = 0;
  let totalClaimable = 0;
  let totalReturnDeduction = 0;

  lines.forEach((row) => {
    if (row.isReturn) {
      totalReturnRows += 1;
      totalReturnDeduction = roundMoney(totalReturnDeduction + Math.abs(row.claimableAmount));
    } else {
      totalSaleRows += 1;
      totalClaimable = roundMoney(totalClaimable + row.claimableAmount);
    }
    totalQty = roundMoney(totalQty + row.qty);
    totalBonus = roundMoney(totalBonus + row.bonus);
    totalGross = roundMoney(totalGross + row.grossAmount);
    totalDiscount = roundMoney(totalDiscount + row.selectedDiscountAmount);

    const { key, title } = getGroupBucket(row);
    const sec = sectionMap.get(key) || {
      groupKey: key,
      groupTitle: title,
      rows: [],
      totalQty: 0,
      totalBonus: 0,
      totalGross: 0,
      totalDiscount: 0,
      totalClaimable: 0,
      returnCount: 0,
      returnAmount: 0,
    };
    sec.rows.push(row);
    sec.totalQty = roundMoney(sec.totalQty + row.qty);
    sec.totalBonus = roundMoney(sec.totalBonus + row.bonus);
    sec.totalGross = roundMoney(sec.totalGross + row.grossAmount);
    sec.totalDiscount = roundMoney(sec.totalDiscount + row.selectedDiscountAmount);
    sec.totalClaimable = roundMoney(sec.totalClaimable + row.claimableAmount);
    if (row.isReturn) {
      sec.returnCount += 1;
      sec.returnAmount = roundMoney(sec.returnAmount + Math.abs(row.claimableAmount));
    }
    sectionMap.set(key, sec);
  });

  const sections = Array.from(sectionMap.values())
    .map((sec) => ({
      ...sec,
      rows: sec.rows.sort(
        (a, b) =>
          (a.isReturn === b.isReturn ? 0 : a.isReturn ? 1 : -1) ||
          a.isoDate.localeCompare(b.isoDate) ||
          a.invoiceNo.localeCompare(b.invoiceNo)
      ),
    }))
    .sort((a, b) => {
      if (filters.format === 'pct_detail') {
        if (a.groupKey === 'RETURNS') return 1;
        if (b.groupKey === 'RETURNS') return -1;
        return (parseFloat(b.groupKey) || 0) - (parseFloat(a.groupKey) || 0);
      }
      return a.groupTitle.localeCompare(b.groupTitle);
    });

  return {
    filters,
    sections,
    catalog: {
      companies: Array.from(companySet).sort(),
      groups: Array.from(groupSet).sort(),
      items: Array.from(itemSet).sort(),
      areas: Array.from(areaSet).sort(),
      cities: Array.from(citySet).sort(),
      parties: Array.from(partySet).sort(),
    },
    totalRows: lines.length,
    totalSaleRows,
    totalReturnRows,
    totalQty,
    totalBonus,
    totalGross,
    totalDiscount,
    totalClaimable,
    totalReturnDeduction,
    netClaimable: roundMoney(totalClaimable - totalReturnDeduction),
    activeReturnMonthKey,
  };
}
