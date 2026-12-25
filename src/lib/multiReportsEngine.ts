import type {
  Customer,
  CustomerClaim,
  DistributionSale,
  Invoice,
  PharmaReturn,
} from '../types/erp';
import type { UnifiedParty } from './dualAccount';
import {
  cleanCompanyName,
  decodeGroupKey,
  resolveItemGroup,
  type ItemGroupLookup,
} from './itemGroups';

export type MonthWiseDimension = 'all' | 'company' | 'item' | 'customer' | 'group';

export interface DimensionOption {
  key: string;
  label: string;
  subLabel?: string;
}

export interface MonthWiseRow {
  monthKey: string;
  monthIndex: number;
  label: string;
  customerCount: number;
  invoiceCount: number;
  units: number;
  bonus: number;
  returnsValue: number;
  discountTotal: number;
  netValue: number;
}

export interface EntityMonthMatrixRow {
  key: string;
  label: string;
  subLabel: string;
  months: Record<string, number>;
  monthUnits: Record<string, number>;
  totalUnits: number;
  totalBonus: number;
  totalReturnsValue: number;
  totalNetValue: number;
  invoiceCount: number;
}

export interface MonthWiseDimensionReport {
  dimension: MonthWiseDimension;
  selectedKey: string;
  selectedLabel: string;
  selectedYear: string;
  availableYears: string[];
  activeMonths: string[];
  dimensionOptions: DimensionOption[];
  monthRows: MonthWiseRow[];
  entityMatrix: EntityMonthMatrixRow[];
  totals: {
    customerCount: number;
    invoiceCount: number;
    units: number;
    bonus: number;
    returnsValue: number;
    discountTotal: number;
    netValue: number;
  };
}

export interface CustomerTotalQtyRow {
  custCode: string;
  custName: string;
  area: string;
  region: string;
  companyList: string;
  invoiceCount: number;
  totalUnits: number;
  totalBonus: number;
  totalQtyWithBonus: number;
  returnUnits: number;
  returnValue: number;
  discountTotal: number;
  netValue: number;
}

export interface CustomerTotalQtyReport {
  rows: CustomerTotalQtyRow[];
  totals: {
    customerCount: number;
    invoiceCount: number;
    totalUnits: number;
    totalBonus: number;
    totalQtyWithBonus: number;
    returnUnits: number;
    returnValue: number;
    discountTotal: number;
    netValue: number;
  };
}

export type RebateCreditCategory = 'rebate_claim' | 'return_credit' | 'invoice_discount';
export type RebateCreditFilter = 'all' | RebateCreditCategory;

export interface MarketRebateCreditRow {
  id: string;
  date: string;
  category: RebateCreditCategory;
  sourceLabel: string;
  refNo: string;
  partyCode: string;
  partyName: string;
  company: string;
  itemLabel: string;
  qty: number;
  amount: number;
  settledAmount: number;
  remainingAmount: number;
  status: string;
  remarks: string;
}

export interface MarketRebateCreditReport {
  rows: MarketRebateCreditRow[];
  companies: string[];
  summary: {
    entryCount: number;
    totalClaimCredit: number;
    totalReturnCredit: number;
    totalInvoiceDiscount: number;
    totalCombinedCredit: number;
    totalPendingClaims: number;
  };
}

export interface PartyListRow {
  id: string;
  custCode: string;
  name: string;
  partyType: string;
  area: string;
  region: string;
  address: string;
  phone: string;
  email: string;
  ntn: string;
  licenseNo: string;
  licenseExpiry: string;
  form9No: string;
  creditLimit: number;
  balance: number;
  totalSales: number;
  invoiceCount: number;
  lastSaleDate: string;
  status: 'active' | 'inactive';
  cashOnly: boolean;
  accountOn: 'normal' | 'fake';
  settlementName: string;
  source: 'directory' | 'distribution';
}

export interface PartiesListReport {
  rows: PartyListRow[];
  filterOptions: {
    areas: string[];
    types: string[];
  };
  summary: {
    totalParties: number;
    activeCount: number;
    inactiveCount: number;
    cashOnlyCount: number;
    totalCreditLimit: number;
    totalBalance: number;
    totalSales: number;
  };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthLabel(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const idx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
  return `${MONTH_NAMES[idx]} ${m[1]}`;
}

function getSaleMonthKey(s: DistributionSale): string {
  if (s.monthKey && /^\d{4}-\d{2}$/.test(s.monthKey)) return s.monthKey;
  if (s.isoDate && /^\d{4}-\d{2}/.test(s.isoDate)) return s.isoDate.slice(0, 7);
  return 'Unknown';
}

function getEntityForSale(
  s: DistributionSale,
  dimension: MonthWiseDimension,
  groupLookup: ItemGroupLookup
): { key: string; label: string; subLabel: string } {
  if (dimension === 'all') {
    return { key: 'ALL', label: 'All Distribution', subLabel: 'Combined Sales' };
  }
  if (dimension === 'company') {
    const meta = resolveItemGroup(s.prodCode, s.company, groupLookup);
    const comp = meta.company || cleanCompanyName(s.company) || 'UNASSIGNED';
    return { key: comp, label: comp, subLabel: 'Principal Company' };
  }
  if (dimension === 'item') {
    const code = (s.prodCode || '').trim() || 'UNKNOWN';
    const meta = resolveItemGroup(code, s.company, groupLookup);
    const name = (s.prodName || code).trim();
    return {
      key: code,
      label: `${name} (${code})`,
      subLabel: [meta.company, meta.itemGroup].filter(Boolean).join(' · '),
    };
  }
  if (dimension === 'customer') {
    const code = (s.custCode || s.custName || 'UNKNOWN').trim();
    const name = (s.custName || code).trim();
    const area = (s.custAdd2 || s.custAdd1 || '').trim();
    return {
      key: code,
      label: `${name} (${code})`,
      subLabel: area || 'Customer',
    };
  }
  // group
  const meta = resolveItemGroup(s.prodCode, s.company, groupLookup);
  if (meta.groupKey) {
    const decoded = decodeGroupKey(meta.groupKey);
    const label = decoded ? `${decoded.company} / ${decoded.groupName}` : meta.groupKey;
    return { key: meta.groupKey, label, subLabel: decoded?.company || meta.company };
  }
  return { key: 'UNASSIGNED', label: 'Unassigned Group', subLabel: meta.company || 'UNASSIGNED' };
}

export function buildMonthWiseDimensionReport(params: {
  sales: DistributionSale[];
  groupLookup: ItemGroupLookup;
  dimension: MonthWiseDimension;
  selectedKey?: string;
  selectedYear?: string;
}): MonthWiseDimensionReport {
  const { sales, groupLookup, dimension } = params;
  const selectedYear = (params.selectedYear || 'ALL').trim() || 'ALL';

  const yearsSet = new Set<string>();
  const optionsMap = new Map<string, DimensionOption>();

  for (const s of sales) {
    const mk = getSaleMonthKey(s);
    if (/^\d{4}-\d{2}$/.test(mk)) yearsSet.add(mk.slice(0, 4));
    if (dimension !== 'all') {
      const entity = getEntityForSale(s, dimension, groupLookup);
      if (!optionsMap.has(entity.key)) {
        optionsMap.set(entity.key, {
          key: entity.key,
          label: entity.label,
          subLabel: entity.subLabel,
        });
      }
    }
  }

  const availableYears = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
  const dimensionOptions = Array.from(optionsMap.values()).sort((a, b) =>
    a.label.localeCompare(b.label)
  );

  const requestedKey = (params.selectedKey || 'ALL').trim();
  const selectedKey =
    dimension === 'all' || requestedKey === 'ALL' || optionsMap.has(requestedKey)
      ? requestedKey
      : 'ALL';

  const selectedLabel =
    selectedKey === 'ALL'
      ? dimension === 'all'
        ? 'All Records'
        : `All ${dimension === 'company' ? 'Companies' : dimension === 'item' ? 'Items' : dimension === 'customer' ? 'Customers' : 'Groups'}`
      : optionsMap.get(selectedKey)?.label || selectedKey;

  const yearScopedSales = sales.filter((s) => {
    if (selectedYear === 'ALL') return true;
    return getSaleMonthKey(s).startsWith(`${selectedYear}-`);
  });

  const matchingSales =
    dimension === 'all' || selectedKey === 'ALL'
      ? yearScopedSales
      : yearScopedSales.filter((s) => getEntityForSale(s, dimension, groupLookup).key === selectedKey);

  // Month rows (when a specific year is selected, show all 12 months so gaps are clearly visible!)
  const monthBuckets = new Map<
    string,
    {
      customers: Set<string>;
      invoices: Set<string>;
      units: number;
      bonus: number;
      returnsValue: number;
      discountTotal: number;
      netValue: number;
    }
  >();

  const ensureMonthBucket = (mk: string) => {
    let b = monthBuckets.get(mk);
    if (!b) {
      b = {
        customers: new Set<string>(),
        invoices: new Set<string>(),
        units: 0,
        bonus: 0,
        returnsValue: 0,
        discountTotal: 0,
        netValue: 0,
      };
      monthBuckets.set(mk, b);
    }
    return b;
  };

  if (selectedYear !== 'ALL') {
    for (let m = 1; m <= 12; m += 1) {
      ensureMonthBucket(`${selectedYear}-${String(m).padStart(2, '0')}`);
    }
  }

  const allCustomers = new Set<string>();
  const allInvoices = new Set<string>();

  const entityMap = new Map<
    string,
    {
      key: string;
      label: string;
      subLabel: string;
      months: Record<string, number>;
      monthUnits: Record<string, number>;
      invoices: Set<string>;
      totalUnits: number;
      totalBonus: number;
      totalReturnsValue: number;
      totalNetValue: number;
    }
  >();

  const activeMonthsSet = new Set<string>();

  for (const s of matchingSales) {
    const mk = getSaleMonthKey(s);
    const b = ensureMonthBucket(mk);
    if (mk !== 'Unknown') activeMonthsSet.add(mk);

    const custId = (s.custCode || s.custName || '').trim();
    const invId = (s.invoiceNo || '').trim();
    if (custId) {
      b.customers.add(custId);
      allCustomers.add(custId);
    }
    if (invId) {
      b.invoices.add(invId);
      allInvoices.add(invId);
    }

    const u = Number(s.unit || 0);
    const bo = Number(s.bonus || 0);
    const nv = Number(s.netValue || 0);
    const disc = Number(s.discount || 0);

    b.units += u;
    b.bonus += bo;
    b.netValue += nv;
    b.discountTotal += disc;
    if (nv < 0) b.returnsValue += Math.abs(nv);

    if (dimension !== 'all') {
      const entity = getEntityForSale(s, dimension, groupLookup);
      let row = entityMap.get(entity.key);
      if (!row) {
        row = {
          key: entity.key,
          label: entity.label,
          subLabel: entity.subLabel,
          months: {},
          monthUnits: {},
          invoices: new Set<string>(),
          totalUnits: 0,
          totalBonus: 0,
          totalReturnsValue: 0,
          totalNetValue: 0,
        };
        entityMap.set(entity.key, row);
      }
      if (invId) row.invoices.add(invId);
      row.months[mk] = (row.months[mk] || 0) + nv;
      row.monthUnits[mk] = (row.monthUnits[mk] || 0) + u;
      row.totalUnits += u;
      row.totalBonus += bo;
      row.totalNetValue += nv;
      if (nv < 0) row.totalReturnsValue += Math.abs(nv);
    }
  }

  const activeMonths =
    selectedYear !== 'ALL'
      ? Array.from({ length: 12 }, (_, idx) => `${selectedYear}-${String(idx + 1).padStart(2, '0')}`)
      : Array.from(activeMonthsSet).sort((a, b) => a.localeCompare(b));

  const monthRows: MonthWiseRow[] = Array.from(monthBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monthKey, b]) => {
      const mMatch = /^(\d{4})-(\d{2})$/.exec(monthKey);
      return {
        monthKey,
        monthIndex: mMatch ? parseInt(mMatch[2], 10) : 0,
        label: formatMonthLabel(monthKey),
        customerCount: b.customers.size,
        invoiceCount: b.invoices.size,
        units: b.units,
        bonus: b.bonus,
        returnsValue: b.returnsValue,
        discountTotal: b.discountTotal,
        netValue: b.netValue,
      };
    });

  const entityMatrix: EntityMonthMatrixRow[] = Array.from(entityMap.values())
    .map((e) => ({
      key: e.key,
      label: e.label,
      subLabel: e.subLabel,
      months: e.months,
      monthUnits: e.monthUnits,
      totalUnits: e.totalUnits,
      totalBonus: e.totalBonus,
      totalReturnsValue: e.totalReturnsValue,
      totalNetValue: e.totalNetValue,
      invoiceCount: e.invoices.size,
    }))
    .sort((a, b) => b.totalNetValue - a.totalNetValue);

  const totals = monthRows.reduce(
    (acc, r) => {
      acc.units += r.units;
      acc.bonus += r.bonus;
      acc.returnsValue += r.returnsValue;
      acc.discountTotal += r.discountTotal;
      acc.netValue += r.netValue;
      return acc;
    },
    {
      customerCount: allCustomers.size,
      invoiceCount: allInvoices.size,
      units: 0,
      bonus: 0,
      returnsValue: 0,
      discountTotal: 0,
      netValue: 0,
    }
  );

  return {
    dimension,
    selectedKey,
    selectedLabel,
    selectedYear,
    availableYears,
    activeMonths,
    dimensionOptions,
    monthRows,
    entityMatrix,
    totals,
  };
}

export function buildCustomerTotalQtyReport(params: {
  sales: DistributionSale[];
  unifiedParties?: UnifiedParty[];
}): CustomerTotalQtyReport {
  const { sales, unifiedParties = [] } = params;
  const partyByCode = new Map<string, UnifiedParty>();
  for (const p of unifiedParties) {
    if (p.custCode) partyByCode.set(p.custCode.trim().toLowerCase(), p);
  }

  const map = new Map<
    string,
    {
      custCode: string;
      custName: string;
      area: string;
      region: string;
      companies: Set<string>;
      invoices: Set<string>;
      totalUnits: number;
      totalBonus: number;
      returnUnits: number;
      returnValue: number;
      discountTotal: number;
      netValue: number;
    }
  >();

  for (const s of sales) {
    const code = (s.custCode || s.custName || 'UNKNOWN').trim();
    const key = code.toLowerCase();
    let row = map.get(key);
    if (!row) {
      const party = partyByCode.get(key);
      row = {
        custCode: code,
        custName: (s.custName || party?.name || code).trim(),
        area: (s.custAdd2 || party?.address || '').trim() || '—',
        region: (s.custAdd1 || '').trim() || '—',
        companies: new Set<string>(),
        invoices: new Set<string>(),
        totalUnits: 0,
        totalBonus: 0,
        returnUnits: 0,
        returnValue: 0,
        discountTotal: 0,
        netValue: 0,
      };
      map.set(key, row);
    }

    const comp = cleanCompanyName(s.company);
    if (comp) row.companies.add(comp);
    if (s.invoiceNo) row.invoices.add(s.invoiceNo.trim());

    const u = Number(s.unit || 0);
    const bo = Number(s.bonus || 0);
    const nv = Number(s.netValue || 0);
    const disc = Number(s.discount || 0);

    row.totalUnits += u;
    row.totalBonus += bo;
    row.discountTotal += disc;
    row.netValue += nv;
    if (u < 0) row.returnUnits += Math.abs(u);
    if (nv < 0) row.returnValue += Math.abs(nv);
  }

  const rows: CustomerTotalQtyRow[] = Array.from(map.values())
    .map((r) => ({
      custCode: r.custCode,
      custName: r.custName,
      area: r.area,
      region: r.region,
      companyList: Array.from(r.companies).sort().join(', ') || '—',
      invoiceCount: r.invoices.size,
      totalUnits: r.totalUnits,
      totalBonus: r.totalBonus,
      totalQtyWithBonus: r.totalUnits + r.totalBonus,
      returnUnits: r.returnUnits,
      returnValue: r.returnValue,
      discountTotal: r.discountTotal,
      netValue: r.netValue,
    }))
    .sort((a, b) => b.totalQtyWithBonus - a.totalQtyWithBonus || b.netValue - a.netValue);

  const totals = rows.reduce(
    (acc, r) => {
      acc.customerCount += 1;
      acc.invoiceCount += r.invoiceCount;
      acc.totalUnits += r.totalUnits;
      acc.totalBonus += r.totalBonus;
      acc.totalQtyWithBonus += r.totalQtyWithBonus;
      acc.returnUnits += r.returnUnits;
      acc.returnValue += r.returnValue;
      acc.discountTotal += r.discountTotal;
      acc.netValue += r.netValue;
      return acc;
    },
    {
      customerCount: 0,
      invoiceCount: 0,
      totalUnits: 0,
      totalBonus: 0,
      totalQtyWithBonus: 0,
      returnUnits: 0,
      returnValue: 0,
      discountTotal: 0,
      netValue: 0,
    }
  );

  return { rows, totals };
}

export function buildMarketRebateCreditReport(params: {
  claims?: CustomerClaim[];
  pharmaReturns?: PharmaReturn[];
  invoices?: Invoice[];
  sales?: DistributionSale[];
  typeFilter?: RebateCreditFilter;
  companyFilter?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}): MarketRebateCreditReport {
  const {
    claims = [],
    pharmaReturns = [],
    invoices = [],
    sales = [],
    typeFilter = 'all',
    companyFilter = 'ALL',
    search = '',
    dateFrom = '',
    dateTo = '',
  } = params;

  const entries: MarketRebateCreditRow[] = [];
  const companySet = new Set<string>();

  for (const c of claims) {
    const amount = Number(c.claimAmount || 0);
    if (amount <= 0) continue;
    const comp = cleanCompanyName(c.company) || 'UNASSIGNED';
    companySet.add(comp);
    entries.push({
      id: `claim_${c.id}`,
      date: c.claimDate || '',
      category: 'rebate_claim',
      sourceLabel: `Claim · ${(c.claimType || 'rebate').replace(/_/g, ' ')}`,
      refNo: c.claimNumber || c.linkedInvoiceNo || '—',
      partyCode: c.customerCode || '—',
      partyName: c.customerName || '—',
      company: comp,
      itemLabel: [c.itemName, c.itemCode ? `(${c.itemCode})` : ''].filter(Boolean).join(' ') || '—',
      qty: Number(c.qty || 0),
      amount,
      settledAmount: Number(c.settledAmount || 0),
      remainingAmount: Number(c.remainingAmount ?? Math.max(0, amount - Number(c.settledAmount || 0))),
      status: c.status || 'pending',
      remarks: c.remarks || '',
    });
  }

  for (const r of pharmaReturns) {
    if (r.status === 'rejected') continue;
    const amount = Math.abs(Number(r.totalAmount || 0));
    if (amount <= 0) continue;
    const comp = cleanCompanyName(r.company) || 'UNASSIGNED';
    companySet.add(comp);
    entries.push({
      id: `ret_${r.id}`,
      date: r.returnDate || '',
      category: 'return_credit',
      sourceLabel: r.returnType === 'company_return' ? 'Company Return' : 'Sales Return Credit',
      refNo: r.returnNumber || r.refNo || '—',
      partyCode: r.partyCode || '—',
      partyName: r.partyName || '—',
      company: comp,
      itemLabel: [r.prodName, r.prodCode ? `(${r.prodCode})` : ''].filter(Boolean).join(' ') || '—',
      qty: Number(r.verifiedQty ?? r.qty ?? 0),
      amount,
      settledAmount: r.status === 'settled' ? amount : 0,
      remainingAmount: r.status === 'settled' ? 0 : amount,
      status: r.status || 'pending',
      remarks: [r.condition ? r.condition.replace(/_/g, ' ') : '', r.remarks || ''].filter(Boolean).join(' · '),
    });
  }

  for (const inv of invoices) {
    if (inv.status === 'void') continue;
    const disc = Number(inv.discountTotal || 0);
    if (disc <= 0) continue;
    entries.push({
      id: `inv_disc_${inv.id}`,
      date: inv.issueDate || '',
      category: 'invoice_discount',
      sourceLabel: 'Invoice Discount / Rebate',
      refNo: inv.invoiceNumber || '—',
      partyCode: inv.partyCode || '—',
      partyName: inv.customerName || '—',
      company: 'ERP INVOICE',
      itemLabel: `${inv.itemCount || 0} line(s)`,
      qty: Number(inv.totalUnits || 0),
      amount: disc,
      settledAmount: disc,
      remainingAmount: 0,
      status: inv.status || 'issued',
      remarks: inv.notes || '',
    });
  }

  for (const s of sales) {
    const comp = cleanCompanyName(s.company) || 'UNASSIGNED';
    const disc = Number(s.discount || 0);
    const nv = Number(s.netValue || 0);
    const u = Number(s.unit || 0);

    if (nv < 0 || u < 0) {
      companySet.add(comp);
      const retAmt = Math.abs(nv);
      entries.push({
        id: `ds_ret_${s.id}`,
        date: s.isoDate || s.date || '',
        category: 'return_credit',
        sourceLabel: 'Dist. Sales Return',
        refNo: s.invoiceNo || '—',
        partyCode: s.custCode || '—',
        partyName: s.custName || '—',
        company: comp,
        itemLabel: [s.prodName, s.prodCode ? `(${s.prodCode})` : ''].filter(Boolean).join(' ') || '—',
        qty: Math.abs(u),
        amount: retAmt,
        settledAmount: retAmt,
        remainingAmount: 0,
        status: 'posted',
        remarks: s.batch ? `Batch ${s.batch}` : '',
      });
    } else if (disc > 0) {
      companySet.add(comp);
      entries.push({
        id: `ds_disc_${s.id}`,
        date: s.isoDate || s.date || '',
        category: 'invoice_discount',
        sourceLabel: 'Dist. Discount / Rebate',
        refNo: s.invoiceNo || '—',
        partyCode: s.custCode || '—',
        partyName: s.custName || '—',
        company: comp,
        itemLabel: [s.prodName, s.prodCode ? `(${s.prodCode})` : ''].filter(Boolean).join(' ') || '—',
        qty: u,
        amount: disc,
        settledAmount: disc,
        remainingAmount: 0,
        status: 'applied',
        remarks: s.batch ? `Batch ${s.batch}` : '',
      });
    }
  }

  const q = search.trim().toLowerCase();
  const compUpper = companyFilter && companyFilter !== 'ALL' ? cleanCompanyName(companyFilter) : '';

  const filtered = entries
    .filter((e) => {
      if (typeFilter !== 'all' && e.category !== typeFilter) return false;
      if (compUpper && cleanCompanyName(e.company) !== compUpper) return false;
      if (dateFrom && e.date && e.date < dateFrom) return false;
      if (dateTo && e.date && e.date > dateTo) return false;
      if (q) {
        const hay = `${e.refNo} ${e.partyCode} ${e.partyName} ${e.company} ${e.itemLabel} ${e.sourceLabel} ${e.remarks}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.amount - a.amount);

  const summary = filtered.reduce(
    (acc, r) => {
      acc.entryCount += 1;
      acc.totalCombinedCredit += r.amount;
      if (r.category === 'rebate_claim') {
        acc.totalClaimCredit += r.amount;
        if (r.status !== 'rejected' && r.status !== 'settled') {
          acc.totalPendingClaims += r.remainingAmount;
        }
      } else if (r.category === 'return_credit') {
        acc.totalReturnCredit += r.amount;
      } else {
        acc.totalInvoiceDiscount += r.amount;
      }
      return acc;
    },
    {
      entryCount: 0,
      totalClaimCredit: 0,
      totalReturnCredit: 0,
      totalInvoiceDiscount: 0,
      totalCombinedCredit: 0,
      totalPendingClaims: 0,
    }
  );

  return {
    rows: filtered,
    companies: Array.from(companySet).sort((a, b) => a.localeCompare(b)),
    summary,
  };
}

export function buildPartiesListReport(params: {
  customers?: Customer[];
  unifiedParties: UnifiedParty[];
  sales?: DistributionSale[];
  search?: string;
  areaFilter?: string;
  typeFilter?: string;
  statusFilter?: 'all' | 'active' | 'inactive' | 'cash_only';
  accountOnFilter?: 'all' | 'normal' | 'fake';
}): PartiesListReport {
  const {
    customers = [],
    unifiedParties,
    sales = [],
    search = '',
    areaFilter = 'ALL',
    typeFilter = 'ALL',
    statusFilter = 'all',
    accountOnFilter = 'all',
  } = params;

  const customerById = new Map<string, Customer>();
  const customerByCode = new Map<string, Customer>();
  for (const c of customers) {
    customerById.set(c.id, c);
    if (c.custCode) customerByCode.set(c.custCode.trim().toLowerCase(), c);
  }

  const statsByCode = new Map<
    string,
    { totalSales: number; invoices: Set<string>; lastSaleDate: string; area: string; region: string }
  >();
  const statsByName = new Map<
    string,
    { totalSales: number; invoices: Set<string>; lastSaleDate: string; area: string; region: string }
  >();

  for (const s of sales) {
    const codeKey = (s.custCode || '').trim().toLowerCase();
    const nameKey = (s.custName || '').trim().toLowerCase();
    const target =
      (codeKey && statsByCode.get(codeKey)) ||
      (nameKey && statsByName.get(nameKey)) || {
        totalSales: 0,
        invoices: new Set<string>(),
        lastSaleDate: '',
        area: (s.custAdd2 || '').trim(),
        region: (s.custAdd1 || '').trim(),
      };
    target.totalSales += Number(s.netValue || 0);
    if (s.invoiceNo) target.invoices.add(s.invoiceNo.trim());
    if (s.isoDate && s.isoDate > target.lastSaleDate) target.lastSaleDate = s.isoDate;
    if (!target.area && s.custAdd2) target.area = s.custAdd2.trim();
    if (!target.region && s.custAdd1) target.region = s.custAdd1.trim();
    if (codeKey) statsByCode.set(codeKey, target);
    if (nameKey) statsByName.set(nameKey, target);
  }

  const allAreas = new Set<string>();
  const allTypes = new Set<string>();

  const built: PartyListRow[] = unifiedParties.map((p) => {
    const custDoc =
      p.customerDoc ||
      (p.customerId ? customerById.get(p.customerId) : undefined) ||
      (p.custCode ? customerByCode.get(p.custCode.trim().toLowerCase()) : undefined);

    const st =
      (p.custCode ? statsByCode.get(p.custCode.trim().toLowerCase()) : undefined) ||
      statsByName.get((p.name || p.company || '').trim().toLowerCase());

    const area = st?.area || '';
    const region = st?.region || '';
    const partyType = (p.custType || custDoc?.custType || '').trim() || 'General';
    if (area) allAreas.add(area);
    allTypes.add(partyType);

    return {
      id: p.id,
      custCode: p.custCode || '—',
      name: (p.company || p.name || p.custCode || 'Unnamed Party').trim(),
      partyType,
      area: area || '—',
      region: region || '—',
      address: (p.address || custDoc?.address || '').trim() || '—',
      phone: (p.phone || custDoc?.phone || '').trim() || '—',
      email: (p.email || custDoc?.email || '').trim() || '—',
      ntn: (p.ntn || custDoc?.ntn || '').trim() || '—',
      licenseNo: (p.licenseNo || custDoc?.licenseNo || '').trim() || '—',
      licenseExpiry: (p.licenseExpiry || custDoc?.licenseExpiry || '').trim() || '—',
      form9No: (p.form9No || custDoc?.form9No || '').trim() || '—',
      creditLimit: Number(custDoc?.creditLimit || 0),
      balance: Number(custDoc?.balance || 0),
      totalSales: st?.totalSales || 0,
      invoiceCount: st?.invoices.size || 0,
      lastSaleDate: st?.lastSaleDate || '—',
      status: custDoc?.status === 'inactive' ? 'inactive' : 'active',
      cashOnly: Boolean(custDoc?.cashOnly),
      accountOn: p.accountOn === 'fake' ? 'fake' : 'normal',
      settlementName: p.accountOn === 'fake' ? p.settlementPartyName || p.settlementPartyCode || '' : '',
      source: p.source,
    };
  });

  const q = search.trim().toLowerCase();
  const filtered = built
    .filter((r) => {
      if (areaFilter !== 'ALL' && r.area !== areaFilter) return false;
      if (typeFilter !== 'ALL' && r.partyType !== typeFilter) return false;
      if (statusFilter === 'active' && r.status !== 'active') return false;
      if (statusFilter === 'inactive' && r.status !== 'inactive') return false;
      if (statusFilter === 'cash_only' && !r.cashOnly) return false;
      if (accountOnFilter !== 'all' && r.accountOn !== accountOnFilter) return false;
      if (q) {
        const hay = `${r.custCode} ${r.name} ${r.partyType} ${r.area} ${r.region} ${r.address} ${r.phone} ${r.ntn} ${r.licenseNo} ${r.settlementName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const summary = filtered.reduce(
    (acc, r) => {
      acc.totalParties += 1;
      if (r.status === 'active') acc.activeCount += 1;
      else acc.inactiveCount += 1;
      if (r.cashOnly) acc.cashOnlyCount += 1;
      acc.totalCreditLimit += r.creditLimit;
      acc.totalBalance += r.balance;
      acc.totalSales += r.totalSales;
      return acc;
    },
    {
      totalParties: 0,
      activeCount: 0,
      inactiveCount: 0,
      cashOnlyCount: 0,
      totalCreditLimit: 0,
      totalBalance: 0,
      totalSales: 0,
    }
  );

  return {
    rows: filtered,
    filterOptions: {
      areas: Array.from(allAreas).sort((a, b) => a.localeCompare(b)),
      types: Array.from(allTypes).sort((a, b) => a.localeCompare(b)),
    },
    summary,
  };
}
