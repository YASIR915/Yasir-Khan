import React, { useMemo, useState } from 'react';
import { Calendar, Download, FileText, Layers, MapPin, MessageCircle, Search, TrendingUp, Users } from 'lucide-react';
import { Customer, DistributionSale, ItemNetRate, OrgSettings, PRINCIPAL_COMPANIES, SalesRep, UserRole } from '../../types/erp';
import { getLocalDateKey } from '../../lib/erpService';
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
  formatAssignedGroupsLabel,
  resolveItemGroup,
} from '../../lib/itemGroups';

interface MRSalesViewProps {
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  itemRates?: ItemNetRate[];
  customers?: Customer[];
  role: UserRole;
  sales: DistributionSale[];
  salesReps: SalesRep[];
  matchedRep?: SalesRep | null;
}

export function MRSalesView({
  companyName,
  companies,
  settings,
  itemRates = [],
  customers = [],
  role,
  sales,
  salesReps,
  matchedRep = null,
}: MRSalesViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const todayStr = getLocalDateKey();
  const monthStart = `${todayStr.slice(0, 7)}-01`;
  const isMR = role === 'employee';

  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(todayStr);
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [partySearch, setPartySearch] = useState('');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [scopeToOwnRep, setScopeToOwnRep] = useState<boolean>(Boolean(isMR && matchedRep));
  const [selectedRepScopeId, setSelectedRepScopeId] = useState<string>(matchedRep?.id || '');
  const [activeTab, setActiveTab] = useState<'area' | 'party' | 'group' | 'lines'>('area');

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, sales),
    [customers, sales]
  );

  const resolveSalePartyCached = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof resolveDistributionSaleParties>>();
    return (s: { custCode?: string; custName?: string }) => {
      const key = `${s.custCode || ''}::${s.custName || ''}`;
      let res = cache.get(key);
      if (!res) {
        res = resolveDistributionSaleParties(s, unifiedParties);
        cache.set(key, res);
      }
      return res;
    };
  }, [unifiedParties]);

  const activeRepScope = useMemo(() => {
    if (isMR) return matchedRep;
    if (!selectedRepScopeId) return null;
    return salesReps.find((r) => r.id === selectedRepScopeId) || null;
  }, [isMR, matchedRep, selectedRepScopeId, salesReps]);

  const companyOptions = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    sales.forEach((s) => {
      if (s.company) set.add(s.company.toUpperCase());
    });
    return ['ALL', ...Array.from(set)];
  }, [companies, sales]);

  const areaOptions = useMemo(() => {
    const set = new Set<string>();
    sales.forEach((s) => {
      const area = (s.custAdd1 || s.custAdd2 || '').trim();
      if (area) set.add(area);
    });
    return ['ALL', ...Array.from(set).sort()];
  }, [sales]);

  const groupOptions = useMemo(() => {
    return groupLookup.allGroupKeys.filter((k) => {
      if (companyFilter === 'ALL') return true;
      const dec = decodeGroupKey(k);
      return dec?.company === companyFilter;
    });
  }, [groupLookup.allGroupKeys, companyFilter]);

  const filteredSales = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    return sales.filter((s) => {
      const sDate = s.isoDate || s.date || '';
      if (fromDate && sDate && sDate < fromDate) return false;
      if (toDate && sDate && sDate > toDate) return false;

      const comp = (s.company || 'LISKO').toUpperCase();
      if (companyFilter !== 'ALL' && comp !== companyFilter) return false;
      if (!doesSaleMatchGroupFilter(s, groupFilter, groupLookup)) return false;

      const area = (s.custAdd1 || s.custAdd2 || 'Unspecified').trim();
      if (areaFilter !== 'ALL' && area !== areaFilter) return false;

      if (scopeToOwnRep && activeRepScope) {
        const repComps = activeRepScope.companies.map((c) => c.toUpperCase());
        if (repComps.length > 0 && !repComps.includes(comp)) return false;
        if (
          activeRepScope.areas.length > 0 &&
          !activeRepScope.areas.includes(s.custAdd1) &&
          !activeRepScope.areas.includes(s.custAdd2)
        ) {
          return false;
        }
        if (!doesItemMatchRepScope(s.prodCode, s.company, activeRepScope, groupLookup)) {
          return false;
        }
      }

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
        const itemGrp = resolveItemGroup(s.prodCode, comp, groupLookup).itemGroup;
        const hay = `${s.custName} ${s.custCode} ${resolved.settlementName} ${resolved.settlementCode} ${s.custAdd1} ${s.custAdd2} ${s.prodName} ${s.prodCode} ${itemGrp} ${comp} ${s.invoiceNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    sales,
    fromDate,
    toDate,
    companyFilter,
    groupFilter,
    areaFilter,
    scopeToOwnRep,
    activeRepScope,
    partySearch,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    resolveSalePartyCached,
    groupLookup,
  ]);

  const { totalTpPkr, totalUnits, totalBonus, areaSummary, partySummary, groupSummary } = useMemo(() => {
    let tpSum = 0;
    let unitSum = 0;
    let bonusSum = 0;

    const areaMap = new Map<
      string,
      { area: string; parties: Set<string>; lines: number; units: number; bonus: number; tpValue: number }
    >();
    const partyMap = new Map<
      string,
      {
        custCode: string;
        custName: string;
        area: string;
        lines: number;
        units: number;
        bonus: number;
        tpValue: number;
        isFake: boolean;
        settlementName: string;
      }
    >();
    const groupMap = new Map<
      string,
      {
        company: string;
        itemGroup: string;
        items: Set<string>;
        lines: number;
        units: number;
        bonus: number;
        tpValue: number;
      }
    >();

    filteredSales.forEach((s) => {
      tpSum += s.netValue || 0;
      unitSum += s.unit || 0;
      bonusSum += s.bonus || 0;

      const resolvedGroup = resolveItemGroup(s.prodCode, s.company, groupLookup);
      const grpName = resolvedGroup.itemGroup || 'Unassigned';
      const grpKey = `${resolvedGroup.company}::${grpName}`;
      const gEntry = groupMap.get(grpKey) || {
        company: resolvedGroup.company,
        itemGroup: grpName,
        items: new Set<string>(),
        lines: 0,
        units: 0,
        bonus: 0,
        tpValue: 0,
      };
      if (s.prodCode) gEntry.items.add(s.prodCode);
      gEntry.lines += 1;
      gEntry.units += s.unit || 0;
      gEntry.bonus += s.bonus || 0;
      gEntry.tpValue += s.netValue || 0;
      groupMap.set(grpKey, gEntry);

      const areaName = (s.custAdd1 || s.custAdd2 || 'Unspecified').trim();
      const aEntry = areaMap.get(areaName) || {
        area: areaName,
        parties: new Set<string>(),
        lines: 0,
        units: 0,
        bonus: 0,
        tpValue: 0,
      };
      aEntry.parties.add(s.custCode || s.custName);
      aEntry.lines += 1;
      aEntry.units += s.unit || 0;
      aEntry.bonus += s.bonus || 0;
      aEntry.tpValue += s.netValue || 0;
      areaMap.set(areaName, aEntry);

      const resolved = resolveSalePartyCached(s);
      const pKey = `${s.custCode || s.custName}`.toLowerCase();
      const pEntry = partyMap.get(pKey) || {
        custCode: s.custCode || '—',
        custName: s.custName || 'Unknown Party',
        area: areaName,
        lines: 0,
        units: 0,
        bonus: 0,
        tpValue: 0,
        isFake: resolved.isFake,
        settlementName: resolved.settlementName,
      };
      pEntry.lines += 1;
      pEntry.units += s.unit || 0;
      pEntry.bonus += s.bonus || 0;
      pEntry.tpValue += s.netValue || 0;
      partyMap.set(pKey, pEntry);
    });

    return {
      totalTpPkr: tpSum,
      totalUnits: unitSum,
      totalBonus: bonusSum,
      areaSummary: Array.from(areaMap.values()).sort((a, b) => b.tpValue - a.tpValue),
      partySummary: Array.from(partyMap.values()).sort((a, b) => b.tpValue - a.tpValue),
      groupSummary: Array.from(groupMap.values()).sort((a, b) => b.tpValue - a.tpValue),
    };
  }, [filteredSales, resolveSalePartyCached, groupLookup]);

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers =
      activeTab === 'area'
        ? ['Area', 'Parties', 'Lines', 'Sold Units', 'Bonus', 'Sales Value (PKR)']
        : activeTab === 'party'
        ? ['Party Code', 'Party Name', 'Area', 'Lines', 'Sold Units', 'Bonus', 'Sales Value (PKR)']
        : activeTab === 'group'
        ? ['Company', 'Item Group', 'Items', 'Lines', 'Sold Units', 'Bonus', 'Sales Value (PKR)']
        : ['Date', 'Invoice', 'Party Name', 'Area', 'Company', 'Item Group', 'Item Name', 'Units', 'Bonus', 'Sales Value (PKR)'];

    const rows =
      activeTab === 'area'
        ? areaSummary.map((a) => [a.area, a.parties.size, a.lines, a.units, a.bonus, Math.round(a.tpValue)])
        : activeTab === 'party'
        ? partySummary.map((p) => [p.custCode, p.custName, p.area, p.lines, p.units, p.bonus, Math.round(p.tpValue)])
        : activeTab === 'group'
        ? groupSummary.map((g) => [g.company, g.itemGroup, g.items.size, g.lines, g.units, g.bonus, Math.round(g.tpValue)])
        : filteredSales
            .slice(0, 300)
            .map((s) => {
              const rg = resolveItemGroup(s.prodCode, s.company, groupLookup);
              return [
                s.isoDate || s.date,
                s.invoiceNo,
                s.custName,
                s.custAdd1 || s.custAdd2 || '—',
                rg.company,
                rg.itemGroup || 'Unassigned',
                s.prodName,
                s.unit,
                s.bonus,
                Math.round(s.netValue),
              ];
            });

    const file = `mr_sales_${activeTab}_${fromDate}_${toDate}`;
    const reportTitle = `Area, Party & Group Sales Report (${activeTab.toUpperCase()})`;
    const subtitle = `Date Range: ${fromDate || 'Start'} to ${toDate || 'Latest'} · Company: ${companyFilter} · Group: ${groupFilter}`;
    if (kind === 'excel') {
      exportReportToExcel(file, 'MR Sales', headers, rows);
    } else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, reportTitle, subtitle, headers, rows);
    } else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        suggestedRecipientName: activeRepScope?.repName,
        suggestedPhone: activeRepScope?.phone,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, rows),
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Quick Presets */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-blue-700" />
              <span>Area-Wise, Party-Wise &amp; Custom Date Sales</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              TP distribution sales filtered by Area, Pharmacy/Party, and Custom Date Range (Profit, Cost Rate aur Inventory hidden hain).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setFromDate(todayStr);
                setToDate(todayStr);
              }}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
            >
              Today ({todayStr.slice(5)})
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                const day = d.getDay();
                const diffToMon = day === 0 ? 6 : day - 1;
                const mon = new Date(d);
                mon.setDate(d.getDate() - diffToMon);
                setFromDate(getLocalDateKey(mon));
                setToDate(todayStr);
              }}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate(monthStart);
                setToDate(todayStr);
              }}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
            >
              All Dates
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-xl"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-xl"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Area</label>
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
            >
              {areaOptions.map((a) => (
                <option key={a} value={a}>
                  {a === 'ALL' ? 'All Areas' : a}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={companyFilter}
              onChange={(e) => {
                setCompanyFilter(e.target.value);
                setGroupFilter('ALL');
              }}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
            >
              {companyOptions.map((c) => (
                <option key={c} value={c}>
                  {c === 'ALL' ? 'All Companies' : c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Item Group</label>
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
            >
              <option value="ALL">All Groups</option>
              {groupOptions.map((gk) => {
                const dec = decodeGroupKey(gk);
                return (
                  <option key={gk} value={gk}>
                    {dec ? `${dec.company}: ${dec.groupName}` : gk}
                  </option>
                );
              })}
              <option value="UNASSIGNED">Unassigned Group</option>
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Search Party / Item / Group</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={partySearch}
                onChange={(e) => setPartySearch(e.target.value)}
                placeholder="Party, item, group, or invoice..."
                className="w-full min-h-[40px] pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl"
              />
            </div>
          </div>
        </div>

        {/* Dual Account Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
          <select
            value={accountOnFilter}
            onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
            aria-label="Filter by Account On"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
          >
            <option value="ALL">Account On: All Parties</option>
            <option value="normal">Normal Account Only</option>
            <option value="fake">Fake (Dual Account) Only</option>
          </select>
          <input
            type="text"
            value={originalPartyFilter}
            onChange={(e) => setOriginalPartyFilter(e.target.value)}
            placeholder="Filter Original Party..."
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
          />
          <input
            type="text"
            value={settlementPartyFilter}
            onChange={(e) => setSettlementPartyFilter(e.target.value)}
            placeholder="Filter Settlement Party..."
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
          />
        </div>

        {(matchedRep || (!isMR && salesReps.length > 0)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              {activeRepScope && (
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scopeToOwnRep}
                    onChange={(e) => setScopeToOwnRep(e.target.checked)}
                  />
                  <span>
                    Filter by <strong>{activeRepScope.repName}</strong> Assigned Companies/Areas/Groups
                    {activeRepScope.assignedGroups?.length ? ` (${formatAssignedGroupsLabel(activeRepScope.assignedGroups)})` : ''}
                  </span>
                </label>
              )}
              {!isMR && salesReps.length > 0 && (
                <select
                  value={selectedRepScopeId}
                  onChange={(e) => {
                    setSelectedRepScopeId(e.target.value);
                    setScopeToOwnRep(Boolean(e.target.value));
                  }}
                  className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">All Distribution Areas (Unscoped)</option>
                  {salesReps.map((r) => (
                    <option key={r.id} value={r.id}>
                      Rep Scope: {r.repName} ({r.repCode})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExport('excel')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('whatsapp')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Sales-Only KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Sales Value (TP)</div>
          <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(totalTpPkr, 'PKR')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{filteredSales.length} lines matched</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Sold Units + Bonus</div>
          <div className="font-mono text-xl font-bold text-blue-700 tabular-nums mt-1">
            {totalUnits.toLocaleString()} <span className="text-xs text-slate-500">+{totalBonus} Bon</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Total packs dispatched</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Active Areas Covered</div>
          <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
            {areaSummary.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Filtered date range</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Active Parties / Pharmacies</div>
          <div className="font-mono text-xl font-bold text-green-700 tabular-nums mt-1">
            {partySummary.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Billed in selected dates</div>
        </div>
      </div>

      {/* Breakdown Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('area')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'area' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>Area-Wise ({areaSummary.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('party')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'party' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Party-Wise ({partySummary.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('group')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'group' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Group-Wise ({groupSummary.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('lines')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeTab === 'lines' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Date &amp; Item Lines ({filteredSales.length})</span>
        </button>
      </div>

      {/* Tables */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {activeTab === 'area' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Area</th>
                  <th className="py-2.5 px-4 font-medium text-right">Parties</th>
                  <th className="py-2.5 px-4 font-medium text-right">Lines</th>
                  <th className="py-2.5 px-4 font-medium text-right">Sold Units</th>
                  <th className="py-2.5 px-4 font-medium text-right">Bonus</th>
                  <th className="py-2.5 px-4 font-medium text-right">Sales Value (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {areaSummary.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No area sales found for this custom date filter.
                    </td>
                  </tr>
                ) : (
                  areaSummary.map((row) => (
                    <tr key={row.area} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{row.area}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.parties.size}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.lines}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.units}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.bonus}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatMoney(row.tpValue, 'PKR')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'party' && (
          <div className="overflow-x-auto max-h-[560px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Party / Pharmacy</th>
                  <th className="py-2.5 px-4 font-medium">Area</th>
                  <th className="py-2.5 px-4 font-medium text-right">Lines</th>
                  <th className="py-2.5 px-4 font-medium text-right">Sold Units</th>
                  <th className="py-2.5 px-4 font-medium text-right">Bonus</th>
                  <th className="py-2.5 px-4 font-medium text-right">Sales Value (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {partySummary.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No party sales found for this filter.
                    </td>
                  </tr>
                ) : (
                  partySummary.map((row) => (
                    <tr key={`${row.custCode}_${row.custName}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{row.custName}</div>
                        <div className="text-[11px] font-mono text-slate-400">{row.custCode}</div>
                        {row.isFake && (
                          <div className="text-[11px] font-medium text-amber-800 mt-0.5">
                            [Fake] Settlement: {row.settlementName}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{row.area}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.lines}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.units}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.bonus}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatMoney(row.tpValue, 'PKR')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'group' && (
          <div className="overflow-x-auto max-h-[560px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Company</th>
                  <th className="py-2.5 px-4 font-medium">Item Group</th>
                  <th className="py-2.5 px-4 font-medium text-right">Items</th>
                  <th className="py-2.5 px-4 font-medium text-right">Lines</th>
                  <th className="py-2.5 px-4 font-medium text-right">Sold Units</th>
                  <th className="py-2.5 px-4 font-medium text-right">Bonus</th>
                  <th className="py-2.5 px-4 font-medium text-right">Sales Value (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {groupSummary.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No group sales found for selected filters.
                    </td>
                  </tr>
                ) : (
                  groupSummary.map((row) => (
                    <tr key={`${row.company}::${row.itemGroup}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-slate-700">{row.company}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{row.itemGroup}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.items.size}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.lines}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.units}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.bonus}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatMoney(row.tpValue, 'PKR')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'lines' && (
          <div className="overflow-x-auto max-h-[560px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Inv #</th>
                  <th className="py-2.5 px-4 font-medium">Party</th>
                  <th className="py-2.5 px-4 font-medium">Area</th>
                  <th className="py-2.5 px-4 font-medium">Company</th>
                  <th className="py-2.5 px-4 font-medium">Item Group</th>
                  <th className="py-2.5 px-4 font-medium">Item</th>
                  <th className="py-2.5 px-4 font-medium text-right">Qty (+Bon)</th>
                  <th className="py-2.5 px-4 font-medium text-right">TP Value (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-500">
                      No invoice lines found for selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredSales.slice(0, 300).map((s) => {
                    const resolved = resolveSalePartyCached(s);
                    const rg = resolveItemGroup(s.prodCode, s.company, groupLookup);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                          {s.isoDate || s.date}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{s.invoiceNo}</td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{s.custName}</div>
                          {resolved.isFake && (
                            <div className="text-[11px] font-medium text-amber-800">
                              [Fake] Settlement: {resolved.settlementName}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{s.custAdd1 || s.custAdd2 || '—'}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{rg.company}</td>
                        <td className="py-2.5 px-4 text-slate-700">{rg.itemGroup || 'Unassigned'}</td>
                        <td className="py-2.5 px-4 text-slate-800">{s.prodName}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {s.unit}
                          {s.bonus > 0 ? <span className="text-slate-400"> (+{s.bonus})</span> : ''}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatMoney(s.netValue, 'PKR')}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
