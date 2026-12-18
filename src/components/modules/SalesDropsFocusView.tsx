import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Download, FileText, MessageCircle, Search, TrendingDown } from 'lucide-react';
import { Customer, DistributionSale, ItemNetRate, OrgSettings, PRINCIPAL_COMPANIES, SalesRep } from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveDistributionSaleParties,
} from '../../lib/dualAccount';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesItemMatchRepScope,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from '../../lib/itemGroups';

type FocusDimension = 'customer' | 'company' | 'group' | 'product' | 'area';
type FocusFilter = 'all' | 'drops' | 'ups';

interface SalesDropsFocusViewProps {
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  itemRates?: ItemNetRate[];
  salesReps?: SalesRep[];
  customers?: Customer[];
  sales: DistributionSale[];
}

interface CompareRow {
  key: string;
  title: string;
  subtitle: string;
  unitsA: number;
  unitsB: number;
  unitDiff: number;
  unitPct: number;
  valA: number;
  valB: number;
  valDiff: number;
  valPct: number;
}

export function SalesDropsFocusView({
  companyName,
  companies,
  settings,
  itemRates = [],
  salesReps = [],
  customers = [],
  sales,
}: SalesDropsFocusViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const months = useMemo(
    () => Array.from(new Set(sales.map((s) => s.monthKey).filter(Boolean))).sort(),
    [sales]
  );

  const [dimension, setDimension] = useState<FocusDimension>('customer');
  const [focusFilter, setFocusFilter] = useState<FocusFilter>('all');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [selectedRepScopeId, setSelectedRepScopeId] = useState('');
  const [search, setSearch] = useState('');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  const activeRepScope = useMemo(
    () => salesReps.find((r) => r.id === selectedRepScopeId) || null,
    [salesReps, selectedRepScopeId]
  );

  const availableGroupOptions = useMemo(() => {
    if (companyFilter === 'ALL') return groupLookup.allGroupKeys;
    return groupLookup.allGroupKeys.filter((gk) => {
      const dec = decodeGroupKey(gk);
      return dec ? dec.company === companyFilter : false;
    });
  }, [groupLookup.allGroupKeys, companyFilter]);

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, sales),
    [customers, sales]
  );

  const [compareMode, setCompareMode] = useState<'months' | 'dates'>('months');
  const [monthA, setMonthA] = useState<string>(() => months[months.length - 2] || months[0] || '');
  const [monthB, setMonthB] = useState<string>(() => months[months.length - 1] || '');
  const [aFrom, setAFrom] = useState('');
  const [aTo, setATo] = useState('');
  const [bFrom, setBFrom] = useState('');
  const [bTo, setBTo] = useState('');

  const effectiveMonthA = monthA && months.includes(monthA) ? monthA : months[months.length - 2] || months[0] || '';
  const effectiveMonthB = monthB && months.includes(monthB) ? monthB : months[months.length - 1] || '';

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    sales.forEach((s) => s.company && set.add(s.company.toUpperCase()));
    return Array.from(set);
  }, [companies, sales]);

  const compareRows = useMemo<CompareRow[]>(() => {
    const map = new Map<
      string,
      { key: string; title: string; subtitle: string; unitsA: number; unitsB: number; valA: number; valB: number }
    >();

    const inPeriodA = (s: DistributionSale) => {
      if (compareMode === 'months') {
        return Boolean(effectiveMonthA) && s.monthKey === effectiveMonthA;
      }
      const d = s.isoDate || s.date || '';
      if (!d) return false;
      if (aFrom && d < aFrom) return false;
      if (aTo && d > aTo) return false;
      return Boolean(aFrom || aTo);
    };

    const inPeriodB = (s: DistributionSale) => {
      if (compareMode === 'months') {
        return Boolean(effectiveMonthB) && s.monthKey === effectiveMonthB;
      }
      const d = s.isoDate || s.date || '';
      if (!d) return false;
      if (bFrom && d < bFrom) return false;
      if (bTo && d > bTo) return false;
      return Boolean(bFrom || bTo);
    };

    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    const partyCache = new Map<string, ReturnType<typeof resolveDistributionSaleParties>>();
    const getResolved = (s: DistributionSale) => {
      const cacheKey = `${s.custCode || ''}::${s.custName || ''}`;
      let res = partyCache.get(cacheKey);
      if (!res) {
        res = resolveDistributionSaleParties(s, unifiedParties);
        partyCache.set(cacheKey, res);
      }
      return res;
    };

    sales.forEach((s) => {
      const comp = (s.company || 'LISKO').toUpperCase();
      if (companyFilter !== 'ALL' && comp !== companyFilter) return;
      if (!doesSaleMatchGroupFilter(s, groupFilter, groupLookup)) return;
      if (activeRepScope && !doesItemMatchRepScope(s.prodCode, s.company, activeRepScope, groupLookup)) {
        return;
      }

      const resolved = getResolved(s);
      if (
        hasDualFilter &&
        !matchesPartyFilter(resolved, {
          accountOnFilter,
          originalQuery: originalPartyFilter,
          settlementQuery: settlementPartyFilter,
        })
      ) {
        return;
      }

      const hitA = inPeriodA(s);
      const hitB = inPeriodB(s);
      if (!hitA && !hitB) return;

      let key = '';
      let title = '';
      let subtitle = '';

      if (dimension === 'customer') {
        key = s.custCode;
        title = s.custName || s.custCode;
        subtitle = resolved.isFake
          ? `${s.custCode} · ${s.custAdd1 || '—'} · [Fake] Settlement: ${resolved.settlementName}`
          : `${s.custCode} · ${s.custAdd1 || '—'}`;
      } else if (dimension === 'company') {
        key = comp;
        title = comp;
        subtitle = 'Principal Company';
      } else if (dimension === 'group') {
        const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
        const grpName = resolvedGrp.itemGroup || 'Unassigned';
        key = `${resolvedGrp.company}::${grpName}`;
        title = grpName;
        subtitle = `Company: ${resolvedGrp.company}`;
      } else if (dimension === 'product') {
        const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
        key = s.prodCode;
        title = s.prodName || s.prodCode;
        subtitle = `${s.prodCode} · ${resolvedGrp.company} · ${resolvedGrp.itemGroup || 'Unassigned'}`;
      } else {
        title = (s.custAdd1 || 'Unspecified').trim() || 'Unspecified';
        key = title.toUpperCase();
        subtitle = s.custAdd2 && s.custAdd2 !== title ? s.custAdd2 : 'Sales Area';
      }

      const prev = map.get(key) || {
        key,
        title,
        subtitle,
        unitsA: 0,
        unitsB: 0,
        valA: 0,
        valB: 0,
      };
      if (hitA) {
        prev.unitsA += s.unit;
        prev.valA += s.netValue;
      }
      if (hitB) {
        prev.unitsB += s.unit;
        prev.valB += s.netValue;
      }
      map.set(key, prev);
    });

    const q = search.trim().toLowerCase();

    return Array.from(map.values())
      .map((r) => {
        const unitDiff = r.unitsB - r.unitsA;
        const unitPct = r.unitsA > 0 ? (unitDiff / r.unitsA) * 100 : r.unitsB > 0 ? 100 : 0;
        const valDiff = r.valB - r.valA;
        const valPct = r.valA > 0 ? (valDiff / r.valA) * 100 : r.valB > 0 ? 100 : 0;
        return {
          ...r,
          unitDiff,
          unitPct,
          valDiff,
          valPct,
        };
      })
      .filter((r) => {
        if (focusFilter === 'drops' && r.valDiff >= 0 && r.unitDiff >= 0) return false;
        if (focusFilter === 'ups' && r.valDiff <= 0 && r.unitDiff <= 0) return false;
        if (!q) return true;
        return `${r.title} ${r.subtitle}`.toLowerCase().includes(q);
      })
      .sort((a, b) => a.valDiff - b.valDiff);
  }, [
    sales,
    dimension,
    focusFilter,
    companyFilter,
    groupFilter,
    activeRepScope,
    groupLookup,
    compareMode,
    effectiveMonthA,
    effectiveMonthB,
    aFrom,
    aTo,
    bFrom,
    bTo,
    search,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    unifiedParties,
  ]);

  const summary = useMemo(() => {
    let dropCount = 0;
    let upCount = 0;
    let totalDropValue = 0;
    let totalDropUnits = 0;
    let totalUpValue = 0;
    let totalUpUnits = 0;

    compareRows.forEach((r) => {
      if (r.valDiff < 0 || r.unitDiff < 0) {
        dropCount += 1;
        if (r.valDiff < 0) totalDropValue += r.valDiff;
        if (r.unitDiff < 0) totalDropUnits += r.unitDiff;
      }
      if (r.valDiff > 0 || r.unitDiff > 0) {
        upCount += 1;
        if (r.valDiff > 0) totalUpValue += r.valDiff;
        if (r.unitDiff > 0) totalUpUnits += r.unitDiff;
      }
    });

    return { dropCount, upCount, totalDropValue, totalDropUnits, totalUpValue, totalUpUnits };
  }, [compareRows]);

  const periodALabel = compareMode === 'months' ? effectiveMonthA || 'Period A' : `${aFrom || '...'} → ${aTo || '...'}`;
  const periodBLabel = compareMode === 'months' ? effectiveMonthB || 'Period B' : `${bFrom || '...'} → ${bTo || '...'}`;

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const dimTitle =
      dimension === 'customer'
        ? 'Customer'
        : dimension === 'company'
          ? 'Company'
          : dimension === 'group'
            ? 'Item Group'
            : dimension === 'product'
              ? 'Product'
              : 'Area';
    const headers = [
      dimTitle,
      'Details',
      `${periodALabel} Units`,
      `${periodBLabel} Units`,
      'Unit Diff',
      'Unit %',
      `${periodALabel} Value (PKR)`,
      `${periodBLabel} Value (PKR)`,
      'Value Diff (PKR)',
      'Value %',
      'Status',
    ];
    const rows = compareRows.map((r) => [
      r.title,
      r.subtitle,
      r.unitsA,
      r.unitsB,
      r.unitDiff,
      `${r.unitPct.toFixed(1)}%`,
      Math.round(r.valA),
      Math.round(r.valB),
      Math.round(r.valDiff),
      `${r.valPct.toFixed(1)}%`,
      r.valDiff < 0 ? 'DROP (Focus)' : r.valDiff > 0 ? 'UP' : 'FLAT',
    ]);
    const file = `sales_drops_focus_${dimension}_${new Date().toISOString().slice(0, 10)}`;
    const reportTitle = `${dimTitle}-Wise Sales Drop & Up Focus (Units & Value)`;
    const subtitle = `Comparing ${periodALabel} vs ${periodBLabel} · Filter: ${focusFilter}`;
    if (kind === 'excel') exportReportToExcel(file, `${dimTitle} Drop Focus`, headers, rows);
    else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, reportTitle, subtitle, headers, rows);
    } else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, rows),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Comparison Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-red-700" />
              <span>Sales Drop &amp; Up Focus (Unit-Wise &amp; Value-Wise)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Pinpoint exact sales drops and growth across Customers, Companies, Products, and Areas so MRs know where to focus.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value as 'months' | 'dates')}
              aria-label="Comparison period mode"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="months">Compare Two Months</option>
              <option value="dates">Compare Custom Date Ranges</option>
            </select>

            <select
              value={companyFilter}
              onChange={(e) => {
                setCompanyFilter(e.target.value);
                setGroupFilter('ALL');
              }}
              aria-label="Filter company"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Companies</option>
              {availableCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              aria-label="Filter by item group"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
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
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
              >
                <option value="">All MRs (All Groups)</option>
                {salesReps.map((rep) => (
                  <option key={rep.id} value={rep.id}>
                    MR: {rep.repName} ({rep.assignedGroups?.length ? `${rep.assignedGroups.length} grp` : 'All'})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Period Pickers */}
        {compareMode === 'months' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Base Period A (Previous Month)
              </label>
              <select
                value={effectiveMonthA}
                onChange={(e) => setMonthA(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Current Period B (Latest Month)
              </label>
              <select
                value={effectiveMonthB}
                onChange={(e) => setMonthB(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Period A From</label>
              <input
                type="date"
                value={aFrom}
                onChange={(e) => setAFrom(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Period A To</label>
              <input
                type="date"
                value={aTo}
                onChange={(e) => setATo(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Period B From</label>
              <input
                type="date"
                value={bFrom}
                onChange={(e) => setBFrom(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Period B To</label>
              <input
                type="date"
                value={bTo}
                onChange={(e) => setBTo(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <select
            value={accountOnFilter}
            onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
            aria-label="Filter by Account On"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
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
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            value={settlementPartyFilter}
            onChange={(e) => setSettlementPartyFilter(e.target.value)}
            placeholder="Filter Settlement Party (Payment / Print)..."
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>
      </section>

      {/* Summary KPIs */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Focus Accounts Dropping</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {summary.dropCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Need immediate MR follow-up</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Value &amp; Unit Drops</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-red-700 tabular-nums">
            {formatMoney(summary.totalDropValue, 'PKR')}
          </div>
          <div className="mt-1 font-mono text-xs text-red-600 tabular-nums">
            {summary.totalDropUnits.toLocaleString()} units dropped
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Growing Accounts (Up)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-green-700 tabular-nums">
            {summary.upCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Positive period-over-period growth</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Value &amp; Unit Growth</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-green-700 tabular-nums">
            +{formatMoney(summary.totalUpValue, 'PKR')}
          </div>
          <div className="mt-1 font-mono text-xs text-green-600 tabular-nums">
            +{summary.totalUpUnits.toLocaleString()} units gained
          </div>
        </div>
      </section>

      {/* Dimension Tabs + Focus Filter + Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'customer', label: 'Customer-Wise' },
                { id: 'company', label: 'Company-Wise' },
                { id: 'group', label: 'Group-Wise' },
                { id: 'product', label: 'Product-Wise' },
                { id: 'area', label: 'Area-Wise' },
              ] as Array<{ id: FocusDimension; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDimension(t.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  dimension === t.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={focusFilter}
              onChange={(e) => setFocusFilter(e.target.value as FocusFilter)}
              aria-label="Filter drops or up"
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="all">All (Drops &amp; Up)</option>
              <option value="drops">Drops Only (Focus)</option>
              <option value="ups">Up / Growth Only</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-40"
              />
            </div>

            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={compareRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={compareRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('whatsapp')}
              disabled={compareRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
            </button>
          </div>
        </div>

        {compareRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No sales comparison rows found for {periodALabel} vs {periodBLabel}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-3 font-medium">Name / Area / Code</th>
                  <th className="py-3 px-3 font-medium text-right">{periodALabel} Units</th>
                  <th className="py-3 px-3 font-medium text-right">{periodBLabel} Units</th>
                  <th className="py-3 px-3 font-medium text-right">Unit Drop / Up</th>
                  <th className="py-3 px-3 font-medium text-right">{periodALabel} Value</th>
                  <th className="py-3 px-3 font-medium text-right">{periodBLabel} Value</th>
                  <th className="py-3 px-3 font-medium text-right">Value Drop / Up</th>
                  <th className="py-3 px-3 font-medium text-right">Focus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {compareRows.map((row) => {
                  const isDrop = row.valDiff < 0 || row.unitDiff < 0;
                  const isUp = row.valDiff > 0 && row.unitDiff >= 0;
                  return (
                    <tr key={row.key} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{row.title}</div>
                        <div className="font-mono text-xs text-slate-500">{row.subtitle}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                        {row.unitsA.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                        {row.unitsB.toLocaleString()}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums ${
                          row.unitDiff < 0 ? 'text-red-700' : row.unitDiff > 0 ? 'text-green-700' : 'text-slate-500'
                        }`}
                      >
                        {row.unitDiff > 0 ? `+${row.unitDiff.toLocaleString()}` : row.unitDiff.toLocaleString()}{' '}
                        <span className="font-normal">({row.unitPct.toFixed(1)}%)</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                        {formatMoney(row.valA, 'PKR')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                        {formatMoney(row.valB, 'PKR')}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums ${
                          row.valDiff < 0 ? 'text-red-700' : row.valDiff > 0 ? 'text-green-700' : 'text-slate-500'
                        }`}
                      >
                        {row.valDiff > 0 ? `+${formatMoney(row.valDiff, 'PKR')}` : formatMoney(row.valDiff, 'PKR')}{' '}
                        <span className="font-normal">({row.valPct.toFixed(1)}%)</span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {isDrop ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                            <ArrowDownRight className="w-3.5 h-3.5" />
                            <span>DROP</span>
                          </span>
                        ) : isUp ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700">
                            <ArrowUpRight className="w-3.5 h-3.5" />
                            <span>UP</span>
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">FLAT</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
