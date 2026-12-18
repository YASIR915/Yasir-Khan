import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  MessageCircle,
  Plus,
  Search,
  ShieldCheck,
  TrendingDown,
  Upload,
  X,
} from 'lucide-react';
import {
  Customer,
  CustomerTarget,
  DistributionSale,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  UnifiedParty,
  buildUnifiedPartyList,
  findPartyInDirectory,
  matchesPartyFilter,
  resolveDistributionSaleParties,
} from '../../lib/dualAccount';
import { DualAccountConfigModal } from '../DualAccountConfigModal';
import {
  ActorContext,
  importDistributionSales,
  importStockBatches,
  loadAttachedDistributionDataset,
} from '../../lib/erpService';
import {
  createReportPdfFile,
  exportReportToExcel,
  exportReportToPdf,
  parsePdfFile,
  parseSpreadsheetFile,
} from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesItemMatchRepScope,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from '../../lib/itemGroups';

type ReportTab =
  | 'customer'
  | 'group'
  | 'item'
  | 'month'
  | 'date'
  | 'area'
  | 'booker'
  | 'stock_supplier'
  | 'drops';

type DropEntityMode = 'customer' | 'group' | 'item' | 'area' | 'booker';

interface DistributionReportsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  salesReps?: SalesRep[];
  customers?: Customer[];
  sales: DistributionSale[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  customerTargets: CustomerTarget[];
  onReload: () => Promise<void>;
  onAddCompany?: (name: string) => Promise<void>;
}

const REPORT_TABS: Array<{ id: ReportTab; label: string }> = [
  { id: 'customer', label: 'Customer-Wise' },
  { id: 'group', label: 'Group-Wise' },
  { id: 'item', label: 'Item-Wise' },
  { id: 'month', label: 'Month-Wise' },
  { id: 'date', label: 'Date-Wise' },
  { id: 'area', label: 'Area-Wise' },
  { id: 'booker', label: 'Booker-Wise' },
  { id: 'stock_supplier', label: 'Supplier / Batch Stock' },
  { id: 'drops', label: 'Drop Analysis' },
];

export function DistributionReportsView({
  role,
  actor,
  companyName,
  companies,
  settings,
  salesReps = [],
  customers = [],
  sales,
  stockBatches,
  itemRates,
  customerTargets,
  onReload,
  onAddCompany,
}: DistributionReportsViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<ReportTab>('customer');
  const [dropMode, setDropMode] = useState<DropEntityMode>('customer');
  const [uploadCompany, setUploadCompany] = useState<string>(companies?.[0] || 'LISKO');
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [showQuickCompany, setShowQuickCompany] = useState(false);
  const [quickCompanyName, setQuickCompanyName] = useState('');
  const [addingCompany, setAddingCompany] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [selectedPrincipal, setSelectedPrincipal] = useState('ALL');
  const [selectedGroup, setSelectedGroup] = useState('ALL');
  const [selectedRepScopeId, setSelectedRepScopeId] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedArea, setSelectedArea] = useState('ALL');
  const [selectedBooker, setSelectedBooker] = useState('ALL');
  const [selectedCustomerCode, setSelectedCustomerCode] = useState('ALL');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [dualConfigParty, setDualConfigParty] = useState<UnifiedParty | null>(null);
  const [drillCustomerCode, setDrillCustomerCode] = useState<string | null>(null);

  const canImport = rbac.canImportData(role);
  const canViewProfit = rbac.canViewProfit(role);
  const canManageDual = rbac.canManageDualAccounts(role);

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  const activeRepScope = useMemo(
    () => salesReps.find((r) => r.id === selectedRepScopeId) || null,
    [salesReps, selectedRepScopeId]
  );

  const availableGroupOptions = useMemo(() => {
    if (selectedPrincipal === 'ALL') return groupLookup.allGroupKeys;
    return groupLookup.allGroupKeys.filter((gk) => {
      const dec = decodeGroupKey(gk);
      return dec ? dec.company === selectedPrincipal : false;
    });
  }, [groupLookup.allGroupKeys, selectedPrincipal]);

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, sales),
    [customers, sales]
  );

  const resolveSalePartyCached = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof resolveDistributionSaleParties>>();
    return (s: { custCode?: string; custName?: string }) => {
      const cacheKey = `${s.custCode || ''}::${s.custName || ''}`;
      const hit = cache.get(cacheKey);
      if (hit) return hit;
      const resolved = resolveDistributionSaleParties(s, unifiedParties);
      cache.set(cacheKey, resolved);
      return resolved;
    };
  }, [unifiedParties]);

  const rateByProdCode = useMemo(() => {
    const map = new Map<string, ItemNetRate>();
    itemRates.forEach((r) => map.set(r.prodCode, r));
    return map;
  }, [itemRates]);

  const targetByCustCode = useMemo(() => {
    const map = new Map<string, CustomerTarget>();
    customerTargets.forEach((t) => {
      if (!map.has(t.custCode)) map.set(t.custCode, t);
    });
    return map;
  }, [customerTargets]);

  const stockByProdCode = useMemo(() => {
    const map = new Map<string, { closingUnits: number; closingBonus: number; batches: number; value: number }>();
    stockBatches.forEach((b) => {
      const bComp = (b.company || 'LISKO').toUpperCase();
      if (selectedPrincipal !== 'ALL' && bComp !== selectedPrincipal) return;
      const prev = map.get(b.prodCode) || { closingUnits: 0, closingBonus: 0, batches: 0, value: 0 };
      map.set(b.prodCode, {
        closingUnits: prev.closingUnits + b.closingUnits,
        closingBonus: prev.closingBonus + b.closingBonus,
        batches: prev.batches + 1,
        value: prev.value + b.closingUnits * b.batchPrice,
      });
    });
    return map;
  }, [stockBatches, selectedPrincipal]);

  // Filter options derived from configured companies + full sales & stock
  const filterOptions = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const companySet = new Set<string>(base.map((c) => c.toUpperCase()));
    const months = new Set<string>();
    const areas = new Set<string>();
    const bookers = new Set<string>();
    const customers = new Map<string, string>();

    itemRates.forEach((r) => {
      if (r.company) companySet.add(r.company.toUpperCase());
    });
    sales.forEach((s) => {
      if (s.company) companySet.add(s.company.toUpperCase());
      if (s.monthKey) months.add(s.monthKey);
      if (s.custAdd2) areas.add(s.custAdd2);
      bookers.add(s.bookerName || 'Direct / Office');
      customers.set(s.custCode, `${s.custName} (${s.custCode})`);
    });
    stockBatches.forEach((b) => {
      if (b.company) companySet.add(b.company.toUpperCase());
    });

    return {
      companies: Array.from(companySet),
      months: Array.from(months).sort(),
      areas: Array.from(areas).sort(),
      bookers: Array.from(bookers).sort(),
      customers: Array.from(customers.entries()).sort((a, b) => a[1].localeCompare(b[1])),
    };
  }, [companies, itemRates, sales, stockBatches]);

  // Filtered sales rows
  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    return sales.filter((s) => {
      const comp = (s.company || 'LISKO').toUpperCase();
      if (selectedPrincipal !== 'ALL' && comp !== selectedPrincipal) return false;
      if (!doesSaleMatchGroupFilter(s, selectedGroup, groupLookup)) return false;
      if (activeRepScope && !doesItemMatchRepScope(s.prodCode, s.company, activeRepScope, groupLookup)) {
        return false;
      }
      if (selectedMonth !== 'ALL' && s.monthKey !== selectedMonth) return false;
      if (dateFrom && s.isoDate < dateFrom) return false;
      if (dateTo && s.isoDate > dateTo) return false;
      if (selectedArea !== 'ALL' && s.custAdd2 !== selectedArea) return false;
      if (selectedBooker !== 'ALL' && (s.bookerName || 'Direct / Office') !== selectedBooker) return false;
      if (selectedCustomerCode !== 'ALL' && s.custCode !== selectedCustomerCode) return false;

      const resolved = resolveSalePartyCached(s);
      if (
        hasDualFilter &&
        !matchesPartyFilter(resolved, {
          accountOnFilter,
          originalQuery: originalPartyFilter,
          settlementQuery: settlementPartyFilter,
        })
      ) {
        return false;
      }

      if (q) {
        const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
        const haystack = [
          comp,
          resolvedGrp.itemGroup,
          s.custCode,
          s.custName,
          resolved.settlementName,
          resolved.settlementCode,
          s.custAdd1,
          s.custAdd2,
          s.prodCode,
          s.prodName,
          s.invoiceNo,
          s.bookerName,
          s.batch,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    sales,
    search,
    selectedPrincipal,
    selectedGroup,
    activeRepScope,
    groupLookup,
    selectedMonth,
    dateFrom,
    dateTo,
    selectedArea,
    selectedBooker,
    selectedCustomerCode,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    resolveSalePartyCached,
  ]);

  const kpis = useMemo(() => {
    let netSales = 0;
    let totalUnits = 0;
    let totalBonus = 0;
    let returnValue = 0;
    const invoices = new Set<string>();
    const customers = new Set<string>();

    filteredSales.forEach((s) => {
      netSales += s.netValue;
      totalUnits += s.unit;
      totalBonus += s.bonus;
      if (s.netValue < 0 || s.unit < 0) returnValue += Math.abs(s.netValue);
      if (s.invoiceNo) invoices.add(s.invoiceNo);
      if (s.custCode) customers.add(s.custCode);
    });

    return {
      netSales,
      totalUnits,
      totalBonus,
      returnValue,
      invoiceCount: invoices.size,
      customerCount: customers.size,
    };
  }, [filteredSales]);

  // 1. Customer-wise Aggregation
  const customerRows = useMemo(() => {
    const map = new Map<
      string,
      {
        custCode: string;
        custName: string;
        area: string;
        region: string;
        custType: string;
        companies: Set<string>;
        invoices: Set<string>;
        units: number;
        bonus: number;
        netValue: number;
      }
    >();

    filteredSales.forEach((s) => {
      const prev = map.get(s.custCode) || {
        custCode: s.custCode,
        custName: s.custName,
        area: s.custAdd1,
        region: s.custAdd2,
        custType: s.custType,
        companies: new Set<string>(),
        invoices: new Set<string>(),
        units: 0,
        bonus: 0,
        netValue: 0,
      };
      prev.companies.add((s.company || 'LISKO').toUpperCase());
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      map.set(s.custCode, prev);
    });

    return Array.from(map.values())
      .map((r) => {
        const target = targetByCustCode.get(r.custCode);
        const pct = target && target.targetAmount > 0 ? (r.netValue / target.targetAmount) * 100 : null;
        const resolved = resolveSalePartyCached({ custCode: r.custCode, custName: r.custName });
        const unifiedParty =
          findPartyInDirectory(unifiedParties, { custCode: r.custCode, name: r.custName }) || null;
        return {
          ...r,
          companyList: Array.from(r.companies).join(', '),
          invoiceCount: r.invoices.size,
          targetAmount: target?.targetAmount ?? 0,
          achievementPct: pct,
          accountOn: resolved.accountOn,
          isFake: resolved.isFake,
          settlementName: resolved.settlementName,
          settlementCode: resolved.settlementCode,
          unifiedParty,
        };
      })
      .sort((a, b) => b.netValue - a.netValue);
  }, [filteredSales, targetByCustCode, resolveSalePartyCached, unifiedParties]);

  const drillCustomerMonthly = useMemo(() => {
    if (!drillCustomerCode) return null;
    const custSales = filteredSales.filter((s) => s.custCode === drillCustomerCode);
    if (custSales.length === 0) return null;
    const byMonth = new Map<string, { month: string; units: number; bonus: number; netValue: number; invoices: Set<string> }>();
    custSales.forEach((s) => {
      const m = s.monthKey || 'Unknown';
      const prev = byMonth.get(m) || { month: m, units: 0, bonus: 0, netValue: 0, invoices: new Set<string>() };
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      byMonth.set(m, prev);
    });
    return {
      custName: custSales[0].custName,
      custCode: drillCustomerCode,
      area: `${custSales[0].custAdd1}, ${custSales[0].custAdd2}`,
      months: Array.from(byMonth.values())
        .map((m) => ({ ...m, invoiceCount: m.invoices.size }))
        .sort((a, b) => a.month.localeCompare(b.month)),
    };
  }, [drillCustomerCode, filteredSales]);

  // 2. Item-wise Aggregation
  const itemRows = useMemo(() => {
    const map = new Map<
      string,
      {
        prodCode: string;
        prodName: string;
        companies: Set<string>;
        units: number;
        bonus: number;
        netValue: number;
        invoices: Set<string>;
      }
    >();

    filteredSales.forEach((s) => {
      const prev = map.get(s.prodCode) || {
        prodCode: s.prodCode,
        prodName: s.prodName,
        companies: new Set<string>(),
        units: 0,
        bonus: 0,
        netValue: 0,
        invoices: new Set<string>(),
      };
      prev.companies.add((s.company || 'LISKO').toUpperCase());
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      map.set(s.prodCode, prev);
    });

    return Array.from(map.values())
      .map((r) => {
        const rateInfo = rateByProdCode.get(r.prodCode);
        const stockInfo = stockByProdCode.get(r.prodCode);
        const totalPacks = r.units + r.bonus;
        const netCostRate = rateInfo?.netCostRate ?? 0;
        const cogs = netCostRate > 0 ? totalPacks * netCostRate : 0;
        const profit = netCostRate > 0 ? r.netValue - cogs : null;
        const primaryCompany = Array.from(r.companies)[0] || 'LISKO';
        const resolvedGrp = resolveItemGroup(r.prodCode, primaryCompany, groupLookup);
        return {
          ...r,
          companyLabel: Array.from(r.companies).join(', '),
          itemGroup: resolvedGrp.itemGroup || 'Unassigned',
          supplier: rateInfo?.supplier || '—',
          profit,
          stockUnits: stockInfo?.closingUnits ?? 0,
          stockBonus: stockInfo?.closingBonus ?? 0,
        };
      })
      .sort((a, b) => b.netValue - a.netValue);
  }, [filteredSales, rateByProdCode, stockByProdCode, groupLookup]);

  // 2B. Company -> Item Group Aggregation
  const groupRows = useMemo(() => {
    const map = new Map<
      string,
      {
        groupKey: string;
        company: string;
        itemGroup: string;
        items: Set<string>;
        customers: Set<string>;
        invoices: Set<string>;
        units: number;
        bonus: number;
        netValue: number;
        cogs: number;
        hasCostCount: number;
      }
    >();

    filteredSales.forEach((s) => {
      const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
      const grpName = resolvedGrp.itemGroup || 'Unassigned';
      const gKey = `${resolvedGrp.company}::${grpName}`;
      const prev = map.get(gKey) || {
        groupKey: gKey,
        company: resolvedGrp.company,
        itemGroup: grpName,
        items: new Set<string>(),
        customers: new Set<string>(),
        invoices: new Set<string>(),
        units: 0,
        bonus: 0,
        netValue: 0,
        cogs: 0,
        hasCostCount: 0,
      };
      if (s.prodCode) prev.items.add(s.prodCode);
      if (s.custCode) prev.customers.add(s.custCode);
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      const rateInfo = rateByProdCode.get(s.prodCode);
      if (rateInfo && rateInfo.netCostRate > 0) {
        prev.cogs += (s.unit + s.bonus) * rateInfo.netCostRate;
        prev.hasCostCount += 1;
      }
      map.set(gKey, prev);
    });

    const closingByGroup = new Map<string, number>();
    stockBatches.forEach((b) => {
      const bComp = (b.company || 'LISKO').toUpperCase();
      if (selectedPrincipal !== 'ALL' && bComp !== selectedPrincipal) return;
      if (!doesSaleMatchGroupFilter({ prodCode: b.prodCode, company: bComp }, selectedGroup, groupLookup)) {
        return;
      }
      if (activeRepScope && !doesItemMatchRepScope(b.prodCode, bComp, activeRepScope, groupLookup)) {
        return;
      }
      const resolvedGrp = resolveItemGroup(b.prodCode, bComp, groupLookup);
      const gKey = `${resolvedGrp.company}::${resolvedGrp.itemGroup || 'Unassigned'}`;
      closingByGroup.set(gKey, (closingByGroup.get(gKey) || 0) + b.closingUnits);
    });

    return Array.from(map.values())
      .map((g) => ({
        groupKey: g.groupKey,
        company: g.company,
        itemGroup: g.itemGroup,
        itemCount: g.items.size,
        customerCount: g.customers.size,
        invoiceCount: g.invoices.size,
        units: g.units,
        bonus: g.bonus,
        closingStock: closingByGroup.get(g.groupKey) || 0,
        netValue: g.netValue,
        profit: g.hasCostCount > 0 ? g.netValue - g.cogs : null,
      }))
      .sort((a, b) => b.netValue - a.netValue);
  }, [
    filteredSales,
    groupLookup,
    rateByProdCode,
    stockBatches,
    selectedPrincipal,
    selectedGroup,
    activeRepScope,
  ]);

  // 3. Month-wise
  const monthRows = useMemo(() => {
    const map = new Map<string, { monthKey: string; invoices: Set<string>; customers: Set<string>; units: number; bonus: number; returnsValue: number; netValue: number }>();
    filteredSales.forEach((s) => {
      const key = s.monthKey || 'Unknown';
      const prev = map.get(key) || { monthKey: key, invoices: new Set(), customers: new Set(), units: 0, bonus: 0, returnsValue: 0, netValue: 0 };
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      if (s.custCode) prev.customers.add(s.custCode);
      prev.units += s.unit;
      prev.bonus += s.bonus;
      if (s.netValue < 0) prev.returnsValue += Math.abs(s.netValue);
      prev.netValue += s.netValue;
      map.set(key, prev);
    });
    return Array.from(map.values())
      .map((m) => ({ ...m, invoiceCount: m.invoices.size, customerCount: m.customers.size }))
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [filteredSales]);

  // 4. Date-wise
  const dateRows = useMemo(() => {
    const map = new Map<string, { isoDate: string; displayDate: string; invoices: Set<string>; customers: Set<string>; units: number; bonus: number; netValue: number }>();
    filteredSales.forEach((s) => {
      const key = s.isoDate || s.date;
      const prev = map.get(key) || { isoDate: s.isoDate, displayDate: s.date, invoices: new Set(), customers: new Set(), units: 0, bonus: 0, netValue: 0 };
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      if (s.custCode) prev.customers.add(s.custCode);
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      map.set(key, prev);
    });
    return Array.from(map.values())
      .map((d) => ({ ...d, invoiceCount: d.invoices.size, customerCount: d.customers.size }))
      .sort((a, b) => b.isoDate.localeCompare(a.isoDate));
  }, [filteredSales]);

  // 5. Area-wise
  const areaRows = useMemo(() => {
    const map = new Map<string, { areaKey: string; region: string; town: string; customers: Set<string>; invoices: Set<string>; units: number; bonus: number; netValue: number }>();
    filteredSales.forEach((s) => {
      const areaKey = `${s.custAdd2}||${s.custAdd1}`;
      const prev = map.get(areaKey) || { areaKey, region: s.custAdd2 || 'Unspecified', town: s.custAdd1 || 'Unspecified', customers: new Set(), invoices: new Set(), units: 0, bonus: 0, netValue: 0 };
      if (s.custCode) prev.customers.add(s.custCode);
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      map.set(areaKey, prev);
    });
    return Array.from(map.values())
      .map((a) => ({ ...a, customerCount: a.customers.size, invoiceCount: a.invoices.size }))
      .sort((a, b) => b.netValue - a.netValue);
  }, [filteredSales]);

  // 6. Booker-wise
  const bookerRows = useMemo(() => {
    const map = new Map<string, { bookerKey: string; bookerCode: string; bookerName: string; customers: Set<string>; invoices: Set<string>; units: number; bonus: number; netValue: number }>();
    filteredSales.forEach((s) => {
      const bName = s.bookerName || 'Direct / Office';
      const bKey = `${s.bookerCode}::${bName}`;
      const prev = map.get(bKey) || { bookerKey: bKey, bookerCode: s.bookerCode || '0', bookerName: bName, customers: new Set(), invoices: new Set(), units: 0, bonus: 0, netValue: 0 };
      if (s.custCode) prev.customers.add(s.custCode);
      if (s.invoiceNo) prev.invoices.add(s.invoiceNo);
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netValue += s.netValue;
      map.set(bKey, prev);
    });
    return Array.from(map.values())
      .map((b) => ({ ...b, customerCount: b.customers.size, invoiceCount: b.invoices.size }))
      .sort((a, b) => b.netValue - a.netValue);
  }, [filteredSales]);

  // 7. Supplier / Batch Stock
  const batchStockRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const saleProdNames = new Map<string, string>();
    sales.forEach((s) => {
      if (s.prodCode && s.prodName && !saleProdNames.has(s.prodCode)) {
        saleProdNames.set(s.prodCode, s.prodName);
      }
    });

    return stockBatches
      .filter((b) => {
        const comp = (b.company || 'LISKO').toUpperCase();
        if (selectedPrincipal !== 'ALL' && comp !== selectedPrincipal) return false;
        if (!doesSaleMatchGroupFilter({ prodCode: b.prodCode, company: comp }, selectedGroup, groupLookup)) {
          return false;
        }
        if (activeRepScope && !doesItemMatchRepScope(b.prodCode, comp, activeRepScope, groupLookup)) {
          return false;
        }
        return true;
      })
      .map((b) => {
        const rateInfo = rateByProdCode.get(b.prodCode);
        const comp = (b.company || 'LISKO').toUpperCase();
        const resolvedGrp = resolveItemGroup(b.prodCode, comp, groupLookup);
        const prodName = b.prodName || rateInfo?.prodName || saleProdNames.get(b.prodCode) || 'Unknown Item';
        const supplier = b.supplier || rateInfo?.supplier || comp;
        const stockValue = b.closingUnits * b.batchPrice;
        return {
          ...b,
          company: comp,
          itemGroup: resolvedGrp.itemGroup || 'Unassigned',
          prodName,
          supplier,
          stockValue,
        };
      })
      .filter((row) => {
        if (!q) return true;
        return [row.company, row.itemGroup, row.prodCode, row.prodName, row.batchCode, row.supplier]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => b.stockValue - a.stockValue);
  }, [stockBatches, sales, rateByProdCode, search, selectedPrincipal, selectedGroup, activeRepScope, groupLookup]);

  // 8. Drop Analysis
  const dropAnalysis = useMemo(() => {
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    const scoped = sales.filter((s) => {
      const comp = (s.company || 'LISKO').toUpperCase();
      if (selectedPrincipal !== 'ALL' && comp !== selectedPrincipal) return false;
      if (!doesSaleMatchGroupFilter(s, selectedGroup, groupLookup)) return false;
      if (activeRepScope && !doesItemMatchRepScope(s.prodCode, s.company, activeRepScope, groupLookup)) {
        return false;
      }
      if (selectedArea !== 'ALL' && s.custAdd2 !== selectedArea) return false;
      if (selectedBooker !== 'ALL' && (s.bookerName || 'Direct / Office') !== selectedBooker) return false;
      if (
        hasDualFilter &&
        !matchesPartyFilter(resolveSalePartyCached(s), {
          accountOnFilter,
          originalQuery: originalPartyFilter,
          settlementQuery: settlementPartyFilter,
        })
      ) {
        return false;
      }
      return true;
    });
    const allMonths = Array.from(new Set(scoped.map((s) => s.monthKey).filter(Boolean))).sort();
    const latestMonth = allMonths[allMonths.length - 1] || '';
    const prevMonth = allMonths[allMonths.length - 2] || '';

    if (!latestMonth || !prevMonth) {
      return {
        latestMonth,
        prevMonth,
        rows: [] as Array<{
          key: string;
          label: string;
          subLabel: string;
          prevSales: number;
          currSales: number;
          changeAmount: number;
          dropPct: number;
          status: 'Inactive' | 'Severe Drop' | 'Declining' | 'Growing';
        }>,
      };
    }

    const q = search.trim().toLowerCase();
    const map = new Map<string, { key: string; label: string; subLabel: string; prevSales: number; currSales: number }>();

    scoped.forEach((s) => {
      let key = s.custCode;
      let label = s.custName;
      let subLabel = `${s.custCode} · ${s.custAdd1}, ${s.custAdd2}`;

      if (dropMode === 'customer') {
        const resolved = resolveSalePartyCached(s);
        if (resolved.isFake) {
          subLabel = `${subLabel} · Settlement: ${resolved.settlementName}`;
        }
      } else if (dropMode === 'group') {
        const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
        const grpName = resolvedGrp.itemGroup || 'Unassigned';
        key = `${resolvedGrp.company}::${grpName}`;
        label = grpName;
        subLabel = `Company: ${resolvedGrp.company}`;
      } else if (dropMode === 'item') {
        const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
        key = s.prodCode;
        label = s.prodName;
        subLabel = `${s.prodCode} · ${resolvedGrp.company} · ${resolvedGrp.itemGroup || 'Unassigned'}`;
      } else if (dropMode === 'area') {
        key = `${s.custAdd2}||${s.custAdd1}`;
        label = s.custAdd1;
        subLabel = s.custAdd2;
      } else if (dropMode === 'booker') {
        key = `${s.bookerCode}::${s.bookerName}`;
        label = s.bookerName || 'Direct / Office';
        subLabel = `Booker #${s.bookerCode}`;
      }

      if (q && !`${key} ${label} ${subLabel}`.toLowerCase().includes(q)) return;

      const entry = map.get(key) || { key, label, subLabel, prevSales: 0, currSales: 0 };
      if (s.monthKey === prevMonth) entry.prevSales += s.netValue;
      if (s.monthKey === latestMonth) entry.currSales += s.netValue;
      map.set(key, entry);
    });

    const rows = Array.from(map.values())
      .filter((e) => e.prevSales > 0 || e.currSales !== 0)
      .map((e) => {
        const changeAmount = e.currSales - e.prevSales;
        const dropPct = e.prevSales > 0 ? (changeAmount / e.prevSales) * 100 : e.currSales > 0 ? 100 : 0;
        let status: 'Inactive' | 'Severe Drop' | 'Declining' | 'Growing' = 'Growing';
        if (e.prevSales > 0 && e.currSales <= 0) status = 'Inactive';
        else if (dropPct <= -25) status = 'Severe Drop';
        else if (changeAmount < 0) status = 'Declining';
        return { ...e, changeAmount, dropPct, status };
      })
      .sort((a, b) => a.changeAmount - b.changeAmount);

    return { latestMonth, prevMonth, rows };
  }, [
    sales,
    dropMode,
    search,
    selectedPrincipal,
    selectedGroup,
    activeRepScope,
    groupLookup,
    selectedArea,
    selectedBooker,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    resolveSalePartyCached,
  ]);

  // Handlers
  const handleQuickAddCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddCompany) return;
    const clean = quickCompanyName.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!clean) return;
    setFeedback(null);
    setAddingCompany(true);
    try {
      await onAddCompany(clean);
      setUploadCompany(clean);
      setQuickCompanyName('');
      setShowQuickCompany(false);
      setFeedback({
        kind: 'success',
        text: `Added company "${clean}" and selected it for uploads & reporting.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not add company.',
      });
    } finally {
      setAddingCompany(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFeedback(null);
    setUploading(true);
    try {
      const lower = file.name.toLowerCase();
      const parsed = lower.endsWith('.pdf')
        ? await parsePdfFile(file)
        : await parseSpreadsheetFile(file);

      if (parsed.kind === 'sales') {
        const res = await importDistributionSales(actor, parsed.rows, {
          company: uploadCompany,
          replaceExisting,
          fileName: file.name,
          itemRates,
        });
        const breakdown = Object.entries(res.routedByCompany)
          .map(([c, n]) => `${c}: ${n}`)
          .join(', ');
        const routeNote =
          res.autoRoutedCount > 0
            ? ` · ${res.autoRoutedCount} fixed item row(s) auto-routed to their assigned company`
            : '';
        const dupNote =
          res.skippedDuplicates > 0 ? ` · ${res.skippedDuplicates} duplicate row(s) skipped` : '';
        setFeedback({
          kind: 'success',
          text: `Imported ${res.importedRows} sales rows (${breakdown || uploadCompany})${routeNote}${dupNote}. (${res.customersSynced} customers, ${res.productsSynced} items synced).`,
        });
      } else {
        const res = await importStockBatches(actor, parsed.rows, sales, {
          company: uploadCompany,
          replaceExisting,
          fileName: file.name,
          itemRates,
        });
        const breakdown = Object.entries(res.routedByCompany)
          .map(([c, n]) => `${c}: ${n}`)
          .join(', ');
        const routeNote =
          res.autoRoutedCount > 0
            ? ` · ${res.autoRoutedCount} fixed item batch(es) auto-routed to their assigned company`
            : '';
        setFeedback({
          kind: 'success',
          text: `Imported ${res.importedBatches} stock batch rows (${breakdown || uploadCompany})${routeNote} from ${file.name}.`,
        });
      }
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse or upload file.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSampleCsvs = async () => {
    setFeedback(null);
    setLoadingSample(true);
    try {
      const res = await loadAttachedDistributionDataset(actor, uploadCompany);
      setFeedback({
        kind: 'success',
        text: `Loaded sample [${uploadCompany}] files: ${res.salesCount} sales rows & ${res.stockCount} stock batches.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not load attached sample files.',
      });
    } finally {
      setLoadingSample(false);
    }
  };

  const buildActiveExportPayload = (): {
    title: string;
    sheet: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  } => {
    switch (activeTab) {
      case 'customer':
        return {
          title: 'Customer-Wise Sales Report (PKR)',
          sheet: 'Customer Report',
          headers: ['Code', 'Original Party (Sales/Approval)', 'Account On', 'Settlement / Printed Party', 'Companies', 'Area', 'Region', 'Invoices', 'Units', 'Bonus', 'Net Sales (PKR)', 'Target (PKR)'],
          rows: customerRows.map((r) => [
            r.custCode,
            r.custName,
            r.isFake ? 'Fake' : 'Normal',
            r.isFake ? r.settlementName : r.custName,
            r.companyList,
            r.area,
            r.region,
            r.invoiceCount,
            r.units,
            r.bonus,
            Math.round(r.netValue),
            Math.round(r.targetAmount),
          ]),
        };
      case 'group':
        return {
          title: 'Company & Item Group-Wise Sales & Stock Report (PKR)',
          sheet: 'Group Report',
          headers: canViewProfit
            ? ['Company', 'Item Group', 'Items', 'Customers', 'Invoices', 'Units', 'Bonus', 'Closing Stock', 'Net Sales (PKR)', 'Profit (PKR)']
            : ['Company', 'Item Group', 'Items', 'Customers', 'Invoices', 'Units', 'Bonus', 'Closing Stock', 'Net Sales (PKR)'],
          rows: groupRows.map((r) =>
            canViewProfit
              ? [r.company, r.itemGroup, r.itemCount, r.customerCount, r.invoiceCount, r.units, r.bonus, r.closingStock, Math.round(r.netValue), r.profit !== null ? Math.round(r.profit) : 'No Rate']
              : [r.company, r.itemGroup, r.itemCount, r.customerCount, r.invoiceCount, r.units, r.bonus, r.closingStock, Math.round(r.netValue)]
          ),
        };
      case 'item':
        return {
          title: 'Item-Wise Sales & Stock Report (PKR)',
          sheet: 'Item Report',
          headers: canViewProfit
            ? ['Code', 'Product Name', 'Company', 'Item Group', 'Supplier', 'Units', 'Bonus', 'Closing Stock', 'Net Sales (PKR)', 'Profit (PKR)']
            : ['Code', 'Product Name', 'Company', 'Item Group', 'Units', 'Bonus', 'Closing Stock', 'Net Sales (PKR)'],
          rows: itemRows.map((r) =>
            canViewProfit
              ? [r.prodCode, r.prodName, r.companyLabel, r.itemGroup, r.supplier, r.units, r.bonus, r.stockUnits, Math.round(r.netValue), r.profit !== null ? Math.round(r.profit) : 'No Rate']
              : [r.prodCode, r.prodName, r.companyLabel, r.itemGroup, r.units, r.bonus, r.stockUnits, Math.round(r.netValue)]
          ),
        };
      case 'month':
        return {
          title: 'Month-Wise Sales Summary (PKR)',
          sheet: 'Monthly Report',
          headers: ['Month', 'Customers', 'Invoices', 'Units', 'Bonus', 'Returns (PKR)', 'Net Sales (PKR)'],
          rows: monthRows.map((r) => [r.monthKey, r.customerCount, r.invoiceCount, r.units, r.bonus, Math.round(r.returnsValue), Math.round(r.netValue)]),
        };
      case 'date':
        return {
          title: 'Date-Wise Daily Sales Report (PKR)',
          sheet: 'Date Report',
          headers: ['Date', 'Customers', 'Invoices', 'Units', 'Bonus', 'Net Sales (PKR)'],
          rows: dateRows.map((r) => [r.displayDate, r.customerCount, r.invoiceCount, r.units, r.bonus, Math.round(r.netValue)]),
        };
      case 'area':
        return {
          title: 'Area-Wise Sales Breakdown (PKR)',
          sheet: 'Area Report',
          headers: ['Region', 'Town / Area', 'Customers', 'Invoices', 'Units', 'Bonus', 'Net Sales (PKR)'],
          rows: areaRows.map((r) => [r.region, r.town, r.customerCount, r.invoiceCount, r.units, r.bonus, Math.round(r.netValue)]),
        };
      case 'booker':
        return {
          title: 'Booker-Wise Performance Report (PKR)',
          sheet: 'Booker Report',
          headers: ['Booker Code', 'Booker Name', 'Customers', 'Invoices', 'Units', 'Bonus', 'Net Sales (PKR)'],
          rows: bookerRows.map((r) => [r.bookerCode, r.bookerName, r.customerCount, r.invoiceCount, r.units, r.bonus, Math.round(r.netValue)]),
        };
      case 'stock_supplier':
        return {
          title: 'Supplier & Batch Stock Report (PKR)',
          sheet: 'Stock Batches',
          headers: ['Company', 'Item Group', 'Code', 'Item Name', 'Supplier', 'Batch', 'Batch Price', 'Closing Units', 'Closing Bonus', 'Stock Value (PKR)'],
          rows: batchStockRows.map((r) => [r.company, r.itemGroup, r.prodCode, r.prodName, r.supplier, r.batchCode, r.batchPrice, r.closingUnits, r.closingBonus, Math.round(r.stockValue)]),
        };
      case 'drops':
        return {
          title: `Sales Drop Analysis (${dropAnalysis.prevMonth} vs ${dropAnalysis.latestMonth})`,
          sheet: 'Drop Analysis',
          headers: ['Name', 'Details', `${dropAnalysis.prevMonth} (PKR)`, `${dropAnalysis.latestMonth} (PKR)`, 'Variance (PKR)', 'Change %', 'Status'],
          rows: dropAnalysis.rows.map((r) => [r.label, r.subLabel, Math.round(r.prevSales), Math.round(r.currSales), Math.round(r.changeAmount), `${r.dropPct.toFixed(1)}%`, r.status]),
        };
    }
  };

  const buildFilterSubtitle = () => {
    const periodText = dateFrom || dateTo ? `${dateFrom || 'Start'} to ${dateTo || 'Latest'}` : selectedMonth;
    const grpText = selectedGroup === 'ALL' ? 'All Groups' : selectedGroup === 'UNASSIGNED' ? 'Unassigned' : selectedGroup.replace('::', ' / ');
    return `Company: ${selectedPrincipal} · Group: ${grpText} · Period: ${periodText} · Area: ${selectedArea}`;
  };

  const handleExportExcel = () => {
    const payload = buildActiveExportPayload();
    exportReportToExcel(`atlas_erp_${activeTab}_${new Date().toISOString().slice(0, 10)}`, payload.sheet, payload.headers, payload.rows);
  };

  const handleExportPdf = () => {
    const payload = buildActiveExportPayload();
    const filterNote = buildFilterSubtitle();
    exportReportToPdf(
      `atlas_erp_${activeTab}_${new Date().toISOString().slice(0, 10)}`,
      companyName || 'AL-HARRAM ENTERPRISES, KOHAT.',
      payload.title,
      filterNote,
      payload.headers,
      payload.rows
    );
  };

  const handleShareWhatsAppPdf = () => {
    const payload = buildActiveExportPayload();
    const filterNote = buildFilterSubtitle();
    openWhatsAppPdf({
      title: payload.title,
      subtitle: filterNote,
      buildFile: () =>
        createReportPdfFile(
          `alharram_${activeTab}_${new Date().toISOString().slice(0, 10)}`,
          companyName || 'AL-HARRAM ENTERPRISES, KOHAT.',
          payload.title,
          filterNote,
          payload.headers,
          payload.rows
        ),
    });
  };

  const topGraphCustomers = customerRows.slice(0, 10);
  const maxCustGraphVal = Math.max(...topGraphCustomers.map((c) => Math.max(c.netValue, c.targetAmount)), 1);
  const maxMonthVal = Math.max(...monthRows.map((m) => Math.max(m.netValue, 0)), 1);

  return (
    <div className="space-y-6">
      {/* Import & Export Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Multi-Company Data Upload & Reports ({filterOptions.companies.join(' / ')})
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Select Company before uploading Sales or Stock (.xlsx, .csv, .pdf). Items fixed to a specific Company in Item List auto-route to their own Company even if uploaded under another company.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canImport && (
            <>
              <select
                value={uploadCompany}
                onChange={(e) => setUploadCompany(e.target.value)}
                aria-label="Principal company for upload"
                className="px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {filterOptions.companies.map((c) => (
                  <option key={c} value={c}>
                    Company: {c}
                  </option>
                ))}
              </select>

              {onAddCompany && !showQuickCompany && (
                <button
                  type="button"
                  onClick={() => setShowQuickCompany(true)}
                  title="Add a new Company"
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Comp</span>
                </button>
              )}

              {onAddCompany && showQuickCompany && (
                <form onSubmit={handleQuickAddCompany} className="inline-flex items-center gap-1.5">
                  <input
                    type="text"
                    value={quickCompanyName}
                    onChange={(e) => setQuickCompanyName(e.target.value)}
                    placeholder="Company name"
                    maxLength={40}
                    className="w-32 px-2.5 py-1.5 text-xs font-mono uppercase border border-blue-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={addingCompany || !quickCompanyName.trim()}
                    className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowQuickCompany(false)}
                    className="p-1.5 text-slate-500 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 mr-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                />
                <span>Replace {uploadCompany} only</span>
              </label>

              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.pdf"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || loadingSample}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading ? 'Importing...' : `Upload ${uploadCompany} File`}</span>
              </button>

              <button
                type="button"
                onClick={handleLoadSampleCsvs}
                disabled={uploading || loadingSample}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{loadingSample ? 'Loading...' : 'Sample CSVs'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={sales.length === 0 && stockBatches.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={sales.length === 0 && stockBatches.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={handleShareWhatsAppPdf}
            disabled={sales.length === 0 && stockBatches.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>WhatsApp PDF</span>
          </button>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* KPI Summary Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            Filtered Net Sales {selectedPrincipal !== 'ALL' ? `(${selectedPrincipal})` : ''}
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(kpis.netSales, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {kpis.invoiceCount} invoices · {kpis.customerCount} active customers
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Packs Sold & Bonus Issued</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {kpis.totalUnits.toLocaleString()} <span className="text-sm font-normal text-slate-500">+ {kpis.totalBonus.toLocaleString()} bonus</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Total dispatched: {(kpis.totalUnits + kpis.totalBonus).toLocaleString()} packs
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Sales Returns / Adjustments</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatMoney(kpis.returnValue, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">Tracked from negative invoice quantities</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Closing Batch Stock</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {batchStockRows.reduce((s, b) => s + b.closingUnits, 0).toLocaleString()} units
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {batchStockRows.length} batches · {batchStockRows.filter((b) => b.closingBonus < 0).length} bonus deficits
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, item, company, invoice, area, booker..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Filter className="w-3.5 h-3.5" />
          </div>

          <select
            value={selectedPrincipal}
            onChange={(e) => {
              setSelectedPrincipal(e.target.value);
              setSelectedGroup('ALL');
            }}
            aria-label="Filter by principal company"
            className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Companies</option>
            {filterOptions.companies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={selectedGroup}
            onChange={(e) => setSelectedGroup(e.target.value)}
            aria-label="Filter by item group"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Item Groups</option>
            {availableGroupOptions.map((gk) => {
              const dec = decodeGroupKey(gk);
              return (
                <option key={gk} value={gk}>
                  {dec ? `${dec.company}: ${dec.groupName}` : gk}
                </option>
              );
            })}
            <option value="UNASSIGNED">Unassigned Group</option>
          </select>

          {salesReps.length > 0 && (
            <select
              value={selectedRepScopeId}
              onChange={(e) => setSelectedRepScopeId(e.target.value)}
              aria-label="Filter by MR Assigned Groups"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">All MRs (No Group Scope)</option>
              {salesReps.map((rep) => (
                <option key={rep.id} value={rep.id}>
                  MR: {rep.repName} ({rep.assignedGroups?.length ? `${rep.assignedGroups.length} grp` : 'All'})
                </option>
              ))}
            </select>
          )}

          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="Filter by month"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Months</option>
            {filterOptions.months.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Date from"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Date to"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />

          <select
            value={selectedArea}
            onChange={(e) => setSelectedArea(e.target.value)}
            aria-label="Filter by region"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Areas</option>
            {filterOptions.areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            value={selectedBooker}
            onChange={(e) => setSelectedBooker(e.target.value)}
            aria-label="Filter by booker"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Bookers</option>
            {filterOptions.bookers.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            value={selectedCustomerCode}
            onChange={(e) => setSelectedCustomerCode(e.target.value)}
            aria-label="Filter by customer"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 max-w-[190px] focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Customers</option>
            {filterOptions.customers.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>

          {(search || selectedPrincipal !== 'ALL' || selectedGroup !== 'ALL' || selectedRepScopeId || selectedMonth !== 'ALL' || dateFrom || dateTo || selectedArea !== 'ALL' || selectedBooker !== 'ALL' || selectedCustomerCode !== 'ALL' || accountOnFilter !== 'ALL' || originalPartyFilter || settlementPartyFilter) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSelectedPrincipal('ALL');
                setSelectedGroup('ALL');
                setSelectedRepScopeId('');
                setSelectedMonth('ALL');
                setDateFrom('');
                setDateTo('');
                setSelectedArea('ALL');
                setSelectedBooker('ALL');
                setSelectedCustomerCode('ALL');
                setAccountOnFilter('ALL');
                setOriginalPartyFilter('');
                setSettlementPartyFilter('');
              }}
              className="px-3 py-2 text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
            >
              Reset
            </button>
          )}
        </div>

        {/* Dual Account Filters (Original vs Settlement Party) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
          <select
            value={accountOnFilter}
            onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
            aria-label="Filter by Account On"
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">Account On: All Parties</option>
            <option value="normal">Normal Account Only</option>
            <option value="fake">Fake (Dual Account) Only</option>
          </select>
          <input
            type="text"
            value={originalPartyFilter}
            onChange={(e) => setOriginalPartyFilter(e.target.value)}
            placeholder="Filter Original Party (Sales / Approval)..."
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <input
            type="text"
            value={settlementPartyFilter}
            onChange={(e) => setSettlementPartyFilter(e.target.value)}
            placeholder="Filter Settlement Party (Payment / Print)..."
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {REPORT_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {sales.length === 0 && stockBatches.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <BarChart3 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-900">No distribution sales or stock data uploaded yet</h3>
          <p className="text-sm text-slate-600 max-w-lg mx-auto mt-1 mb-5">
            Select LISKO, STERIES, or UNIHEB above and upload your Excel, CSV, or PDF Sales and Stock sheets.
          </p>
        </section>
      ) : (
        <>
          {activeTab === 'customer' && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">Customer-Wise Sales vs Target Graph (PKR)</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Top {topGraphCustomers.length} customers · Click any row for monthly trend
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
                    <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-2.5 bg-slate-900 rounded-xs" /> Net Sales</span>
                    <span className="flex items-center gap-1.5"><span className="inline-block w-3 h-2.5 bg-blue-600 rounded-xs" /> Target PKR</span>
                  </div>
                </div>

                {topGraphCustomers.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">No customers match your filter.</div>
                ) : (
                  <div className="pt-5 space-y-3.5">
                    {topGraphCustomers.map((c) => {
                      const saleWidth = Math.max(2, Math.round((Math.max(0, c.netValue) / maxCustGraphVal) * 100));
                      const targetWidth = c.targetAmount > 0 ? Math.max(2, Math.round((c.targetAmount / maxCustGraphVal) * 100)) : 0;
                      return (
                        <button
                          key={c.custCode}
                          type="button"
                          onClick={() => setDrillCustomerCode(c.custCode === drillCustomerCode ? null : c.custCode)}
                          className="w-full text-left group hover:bg-slate-50 p-1.5 -mx-1.5 rounded-lg transition-colors"
                        >
                          <div className="flex items-baseline justify-between gap-4 mb-1">
                            <span className="text-xs font-medium text-slate-800 truncate">
                              {c.custName} <span className="text-slate-400 font-mono">({c.custCode}) · {c.companyList}</span>
                            </span>
                            <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                              {formatMoney(c.netValue, 'PKR')}
                              {c.targetAmount > 0 && (
                                <span className="text-blue-700 font-normal"> / {formatMoney(c.targetAmount, 'PKR')} ({c.achievementPct?.toFixed(0)}%)</span>
                              )}
                            </span>
                          </div>
                          <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden relative">
                            {targetWidth > 0 && <div className="absolute inset-y-0 left-0 bg-blue-200/80" style={{ width: `${targetWidth}%` }} />}
                            <div className="relative h-full bg-slate-900 group-hover:bg-blue-700 transition-colors rounded-sm" style={{ width: `${saleWidth}%` }} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {drillCustomerMonthly && (
                <section className="bg-white border border-slate-200 rounded-xl p-6">
                  <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Monthly Trend: {drillCustomerMonthly.custName} ({drillCustomerMonthly.custCode})
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">{drillCustomerMonthly.area}</p>
                    </div>
                    <button type="button" onClick={() => setDrillCustomerCode(null)} className="text-xs font-medium text-slate-600 hover:text-slate-900">
                      Close Trend
                    </button>
                  </div>
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-4 font-medium">Month</th>
                          <th className="py-2 px-3 font-medium text-right">Invoices</th>
                          <th className="py-2 px-3 font-medium text-right">Units</th>
                          <th className="py-2 px-3 font-medium text-right">Bonus</th>
                          <th className="py-2 pl-3 font-medium text-right">Net Sales (PKR)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {drillCustomerMonthly.months.map((m) => (
                          <tr key={m.month}>
                            <td className="py-2.5 pr-4 font-mono text-slate-900">{m.month}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.invoiceCount}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.units}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.bonus}</td>
                            <td className="py-2.5 pl-3 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(m.netValue, 'PKR')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                      <tr>
                        <th className="py-3 px-4 font-medium">Code</th>
                        <th className="py-3 px-4 font-medium">Original Party (Sales/Approval)</th>
                        <th className="py-3 px-4 font-medium">Account On / Settlement Party</th>
                        <th className="py-3 px-4 font-medium">Companies</th>
                        <th className="py-3 px-4 font-medium">Area / Region</th>
                        <th className="py-3 px-4 font-medium text-right">Invoices</th>
                        <th className="py-3 px-4 font-medium text-right">Units + Bonus</th>
                        <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                        {canManageDual && <th className="py-3 px-4 font-medium text-right">Dual Account</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {customerRows.map((row) => (
                        <tr key={row.custCode} onClick={() => setDrillCustomerCode(row.custCode)} className="hover:bg-slate-50 cursor-pointer">
                          <td className="py-3 px-4 font-mono text-xs text-slate-500">{row.custCode}</td>
                          <td className="py-3 px-4 font-medium text-slate-900">
                            {row.custName}
                            <div className="text-xs text-slate-500 font-normal">{row.custType}</div>
                          </td>
                          <td className="py-3 px-4 text-xs">
                            {row.isFake ? (
                              <div>
                                <span className="inline-block font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-[11px]">
                                  Fake
                                </span>
                                <div className="font-medium text-slate-800 mt-0.5">{row.settlementName}</div>
                              </div>
                            ) : (
                              <span className="text-slate-500">Normal</span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-700">{row.companyList}</td>
                          <td className="py-3 px-4 text-xs text-slate-600">{row.area} · {row.region}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{row.invoiceCount}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{row.units} <span className="text-slate-400">+{row.bonus}</span></td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(row.netValue, 'PKR')}</td>
                          {canManageDual && (
                            <td className="py-3 px-4 text-right">
                              {row.unifiedParty && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDualConfigParty(row.unifiedParty);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>{row.isFake ? 'Edit Fake' : 'Configure'}</span>
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'group' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Company → Item Group Summary
                  </h3>
                  <p className="text-xs text-slate-500">
                    Aggregated Net Sales, Units, Closing Stock &amp; Profit grouped by Company and Item Group
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500">{groupRows.length} groups</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">Company</th>
                      <th className="py-3 px-4 font-medium">Item Group</th>
                      <th className="py-3 px-4 font-medium text-right">Items</th>
                      <th className="py-3 px-4 font-medium text-right">Customers</th>
                      <th className="py-3 px-4 font-medium text-right">Invoices</th>
                      <th className="py-3 px-4 font-medium text-right">Units + Bonus</th>
                      <th className="py-3 px-4 font-medium text-right">Closing Stock</th>
                      <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                      {canViewProfit && <th className="py-3 px-4 font-medium text-right">Bonus-Adj. Profit</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {groupRows.map((g) => (
                      <tr key={g.groupKey} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">{g.company}</td>
                        <td className="py-3 px-4 font-medium text-slate-900">{g.itemGroup}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{g.itemCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{g.customerCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{g.invoiceCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {g.units} <span className="text-slate-400">+{g.bonus}</span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{g.closingStock}</td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatMoney(g.netValue, 'PKR')}
                        </td>
                        {canViewProfit && (
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                            {g.profit !== null ? (
                              <span className={g.profit >= 0 ? 'text-green-700 font-semibold' : 'text-red-700 font-semibold'}>
                                {formatMoney(g.profit, 'PKR')}
                              </span>
                            ) : (
                              <span className="text-slate-400">Set net rate</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                    {groupRows.length === 0 && (
                      <tr>
                        <td colSpan={canViewProfit ? 9 : 8} className="py-8 text-center text-xs text-slate-500">
                          No sales match the selected Company / Item Group filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'item' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">Code</th>
                      <th className="py-3 px-4 font-medium">Item Name</th>
                      <th className="py-3 px-4 font-medium">Company</th>
                      <th className="py-3 px-4 font-medium">Item Group</th>
                      {canViewProfit && <th className="py-3 px-4 font-medium">Supplier</th>}
                      <th className="py-3 px-4 font-medium text-right">Units Sold</th>
                      <th className="py-3 px-4 font-medium text-right">Bonus</th>
                      <th className="py-3 px-4 font-medium text-right">Closing Stock</th>
                      <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                      {canViewProfit && <th className="py-3 px-4 font-medium text-right">Bonus-Adj. Profit</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {itemRows.map((row) => (
                      <tr key={row.prodCode} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs text-slate-500">{row.prodCode}</td>
                        <td className="py-3 px-4 font-medium text-slate-900">{row.prodName}</td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700">{row.companyLabel}</td>
                        <td className="py-3 px-4 text-xs text-slate-700">{row.itemGroup}</td>
                        {canViewProfit && <td className="py-3 px-4 text-xs text-slate-600">{row.supplier}</td>}
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{row.units}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">{row.bonus}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{row.stockUnits} <span className="text-slate-400">({row.stockBonus >= 0 ? `+${row.stockBonus}` : row.stockBonus}b)</span></td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(row.netValue, 'PKR')}</td>
                        {canViewProfit && (
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                            {row.profit !== null ? (
                              <span className={row.profit >= 0 ? 'text-green-700 font-semibold' : 'text-red-700 font-semibold'}>{formatMoney(row.profit, 'PKR')}</span>
                            ) : (
                              <span className="text-slate-400">Set net rate</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'month' && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="text-base font-semibold text-slate-900 pb-4 border-b border-slate-200">Monthly Sales Trend (PKR)</h3>
                <div className="pt-5 space-y-3.5">
                  {monthRows.map((m) => {
                    const width = Math.max(2, Math.round((Math.max(0, m.netValue) / maxMonthVal) * 100));
                    return (
                      <div key={m.monthKey}>
                        <div className="flex items-baseline justify-between gap-4 mb-1">
                          <span className="font-mono text-xs font-medium text-slate-800">{m.monthKey}</span>
                          <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">{formatMoney(m.netValue, 'PKR')} · {m.invoiceCount} invoices</span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                          <div className="h-full bg-slate-900 rounded-sm" style={{ width: `${width}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                      <tr>
                        <th className="py-3 px-4 font-medium">Month</th>
                        <th className="py-3 px-4 font-medium text-right">Customers</th>
                        <th className="py-3 px-4 font-medium text-right">Invoices</th>
                        <th className="py-3 px-4 font-medium text-right">Units</th>
                        <th className="py-3 px-4 font-medium text-right">Bonus</th>
                        <th className="py-3 px-4 font-medium text-right">Returns (PKR)</th>
                        <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {monthRows.map((m) => (
                        <tr key={m.monthKey} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono font-medium text-slate-900">{m.monthKey}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{m.customerCount}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{m.invoiceCount}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{m.units}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{m.bonus}</td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-amber-700 tabular-nums">{formatMoney(m.returnsValue, 'PKR')}</td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(m.netValue, 'PKR')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'date' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">Invoice Date</th>
                      <th className="py-3 px-4 font-medium text-right">Customers</th>
                      <th className="py-3 px-4 font-medium text-right">Invoices</th>
                      <th className="py-3 px-4 font-medium text-right">Units</th>
                      <th className="py-3 px-4 font-medium text-right">Bonus</th>
                      <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dateRows.map((d) => (
                      <tr key={d.isoDate} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900">{d.displayDate}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{d.customerCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{d.invoiceCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{d.units}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{d.bonus}</td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(d.netValue, 'PKR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'area' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">Region (cust_add2)</th>
                      <th className="py-3 px-4 font-medium">Area / Town (cust_add1)</th>
                      <th className="py-3 px-4 font-medium text-right">Customers</th>
                      <th className="py-3 px-4 font-medium text-right">Invoices</th>
                      <th className="py-3 px-4 font-medium text-right">Units + Bonus</th>
                      <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {areaRows.map((a) => (
                      <tr key={a.areaKey} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-medium text-slate-900">{a.region}</td>
                        <td className="py-3 px-4 text-slate-700">{a.town}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{a.customerCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{a.invoiceCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{a.units} <span className="text-slate-400">+{a.bonus}</span></td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(a.netValue, 'PKR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'booker' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">Booker Code</th>
                      <th className="py-3 px-4 font-medium">Booker Name</th>
                      <th className="py-3 px-4 font-medium text-right">Customers</th>
                      <th className="py-3 px-4 font-medium text-right">Invoices</th>
                      <th className="py-3 px-4 font-medium text-right">Units + Bonus</th>
                      <th className="py-3 px-4 font-medium text-right">Net Sales (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {bookerRows.map((b) => (
                      <tr key={b.bookerKey} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs text-slate-500">{b.bookerCode}</td>
                        <td className="py-3 px-4 font-medium text-slate-900">{b.bookerName}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{b.customerCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{b.invoiceCount}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{b.units} <span className="text-slate-400">+{b.bonus}</span></td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(b.netValue, 'PKR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'stock_supplier' && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">Company</th>
                      <th className="py-3 px-4 font-medium">Item Group</th>
                      <th className="py-3 px-4 font-medium">Code</th>
                      <th className="py-3 px-4 font-medium">Item Name</th>
                      <th className="py-3 px-4 font-medium">Supplier</th>
                      <th className="py-3 px-4 font-medium">Batch</th>
                      <th className="py-3 px-4 font-medium text-right">Batch Rate</th>
                      <th className="py-3 px-4 font-medium text-right">Closing Units</th>
                      <th className="py-3 px-4 font-medium text-right">Closing Bonus</th>
                      <th className="py-3 px-4 font-medium text-right">Stock Value (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {batchStockRows.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">{b.company}</td>
                        <td className="py-3 px-4 text-xs text-slate-700">{b.itemGroup}</td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-500">{b.prodCode}</td>
                        <td className="py-3 px-4 font-medium text-slate-900">{b.prodName}</td>
                        <td className="py-3 px-4 text-xs text-slate-600">{b.supplier}</td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700">{b.batchCode}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(b.batchPrice, 'PKR')}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">{b.closingUnits}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {b.closingBonus < 0 ? (
                            <span className="inline-flex items-center gap-1 text-red-700 font-semibold"><AlertTriangle className="w-3 h-3" />{b.closingBonus}</span>
                          ) : b.closingBonus}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatMoney(b.stockValue, 'PKR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'drops' && (
            <div className="space-y-4">
              <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <TrendingDown className="w-4 h-4 text-red-600" />
                    <span>Sales Drop Detection ({dropAnalysis.prevMonth || '—'} → {dropAnalysis.latestMonth || '—'})</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">Compares latest active month against previous month for the selected company &amp; group.</p>
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
                  {(['customer', 'group', 'item', 'area', 'booker'] as DropEntityMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDropMode(mode)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                        dropMode === mode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {!dropAnalysis.prevMonth ? (
                  <div className="p-8 text-center text-sm text-slate-500">Upload sales spanning at least two months to compare period-over-period drops.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-medium">Account / Dimension</th>
                          <th className="py-3 px-4 font-medium">Details</th>
                          <th className="py-3 px-4 font-medium text-right">{dropAnalysis.prevMonth} (PKR)</th>
                          <th className="py-3 px-4 font-medium text-right">{dropAnalysis.latestMonth} (PKR)</th>
                          <th className="py-3 px-4 font-medium text-right">Drop / Variance</th>
                          <th className="py-3 px-4 font-medium">Condition</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {dropAnalysis.rows.map((r) => (
                          <tr key={r.key} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-medium text-slate-900">{r.label}</td>
                            <td className="py-3 px-4 text-xs text-slate-500">{r.subLabel}</td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(r.prevSales, 'PKR')}</td>
                            <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(r.currSales, 'PKR')}</td>
                            <td className={`py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums ${r.changeAmount < 0 ? 'text-red-700' : 'text-green-700'}`}>
                              {formatMoney(r.changeAmount, 'PKR')} ({r.dropPct > 0 ? '+' : ''}{r.dropPct.toFixed(1)}%)
                            </td>
                            <td className="py-3 px-4 text-xs font-medium">
                              {r.status === 'Inactive' && <span className="text-red-700">Zero Sales (Dropped)</span>}
                              {r.status === 'Severe Drop' && <span className="text-red-700">Severe Drop</span>}
                              {r.status === 'Declining' && <span className="text-amber-700">Declining</span>}
                              {r.status === 'Growing' && <span className="text-green-700">Growing / Stable</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}

      <DualAccountConfigModal
        open={Boolean(dualConfigParty)}
        party={dualConfigParty}
        allParties={unifiedParties}
        actor={actor}
        onClose={() => setDualConfigParty(null)}
        onSaved={onReload}
      />
    </div>
  );
}
