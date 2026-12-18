import { useMemo, useState } from 'react';
import { CalendarCheck2, Download, FileText, Lock, MessageCircle, PackageCheck, Search } from 'lucide-react';
import {
  Customer,
  DistributionSale,
  Invoice,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveDistributionSaleParties,
  resolveInvoiceParties,
} from '../../lib/dualAccount';
import { getLocalDateKey } from '../../lib/erpService';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesItemMatchRepScope,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from '../../lib/itemGroups';

interface SSRReportViewProps {
  role: UserRole;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  salesReps?: SalesRep[];
  customers?: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
}

export function SSRReportView({
  role,
  companyName,
  companies,
  settings,
  salesReps = [],
  customers = [],
  distributionSales,
  invoices,
  stockBatches,
  itemRates,
}: SSRReportViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canView = rbac.isManagerOrAdmin(role);
  const todayStr = getLocalDateKey();

  const [todayOnly, setTodayOnly] = useState(false);
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [selectedRepScopeId, setSelectedRepScopeId] = useState('');
  const [monthScope, setMonthScope] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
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
    () => buildUnifiedPartyList(customers, distributionSales),
    [customers, distributionSales]
  );

  const months = useMemo(
    () => Array.from(new Set(distributionSales.map((s) => s.monthKey).filter(Boolean))).sort().reverse(),
    [distributionSales]
  );

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    distributionSales.forEach((s) => s.company && set.add(s.company.toUpperCase()));
    stockBatches.forEach((b) => b.company && set.add(b.company.toUpperCase()));
    return Array.from(set);
  }, [companies, distributionSales, stockBatches]);

  const filteredDistSales = useMemo(() => {
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    const cache = new Map<string, ReturnType<typeof resolveDistributionSaleParties>>();

    return distributionSales.filter((s) => {
      const comp = (s.company || 'LISKO').toUpperCase();
      if (companyFilter !== 'ALL' && comp !== companyFilter) return false;
      if (!doesSaleMatchGroupFilter(s, groupFilter, groupLookup)) return false;
      if (activeRepScope && !doesItemMatchRepScope(s.prodCode, s.company, activeRepScope, groupLookup)) {
        return false;
      }
      const d = s.isoDate || s.date || '';
      if (todayOnly) {
        if (d !== todayStr) return false;
      } else {
        if (monthScope !== 'ALL' && s.monthKey !== monthScope) return false;
        if (dateFrom && d && d < dateFrom) return false;
        if (dateTo && d && d > dateTo) return false;
      }
      if (hasDualFilter) {
        const key = `${s.custCode || ''}::${s.custName || ''}`;
        let resolved = cache.get(key);
        if (!resolved) {
          resolved = resolveDistributionSaleParties(s, unifiedParties);
          cache.set(key, resolved);
        }
        if (
          !matchesPartyFilter(resolved, {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          })
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    distributionSales,
    companyFilter,
    groupFilter,
    activeRepScope,
    groupLookup,
    todayOnly,
    todayStr,
    monthScope,
    dateFrom,
    dateTo,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    unifiedParties,
  ]);

  const filteredInvoices = useMemo(() => {
    if (role !== 'admin') return [] as Invoice[];
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    return invoices.filter((inv) => {
      if (inv.status === 'void') return false;
      const d = (inv.issueDate || '').slice(0, 10);
      if (todayOnly) {
        if (d !== todayStr) return false;
      } else {
        if (monthScope !== 'ALL' && !d.startsWith(monthScope)) return false;
        if (dateFrom && d < dateFrom) return false;
        if (dateTo && d && d > dateTo) return false;
      }
      if (hasDualFilter) {
        const resolved = resolveInvoiceParties(inv, unifiedParties);
        if (
          !matchesPartyFilter(resolved, {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          })
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    invoices,
    role,
    todayOnly,
    todayStr,
    monthScope,
    dateFrom,
    dateTo,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    unifiedParties,
  ]);

  const ssrRows = useMemo(() => {
    const map = new Map<
      string,
      {
        prodCode: string;
        prodName: string;
        company: string;
        soldUnits: number;
        soldBonus: number;
        soldValue: number;
        closingUnits: number;
        closingBonus: number;
        closingValue: number;
        batchCount: number;
        tpRate: number;
      }
    >();

    const rateMap = new Map<string, ItemNetRate>();
    itemRates.forEach((r) => rateMap.set(r.prodCode, r));

    stockBatches.forEach((b) => {
      const comp = (b.company || 'LISKO').toUpperCase();
      if (companyFilter !== 'ALL' && comp !== companyFilter) return;
      if (!doesSaleMatchGroupFilter({ prodCode: b.prodCode, company: comp }, groupFilter, groupLookup)) {
        return;
      }
      if (activeRepScope && !doesItemMatchRepScope(b.prodCode, comp, activeRepScope, groupLookup)) {
        return;
      }
      const prev = map.get(b.prodCode) || {
        prodCode: b.prodCode,
        prodName: b.prodName || `Item ${b.prodCode}`,
        company: comp,
        soldUnits: 0,
        soldBonus: 0,
        soldValue: 0,
        closingUnits: 0,
        closingBonus: 0,
        closingValue: 0,
        batchCount: 0,
        tpRate: b.batchPrice || 0,
      };
      if (b.prodName && prev.prodName.startsWith('Item ')) prev.prodName = b.prodName;
      prev.closingUnits += b.closingUnits || 0;
      prev.closingBonus += b.closingBonus || 0;
      prev.closingValue += (b.closingUnits || 0) * (b.batchPrice || 0);
      prev.batchCount += 1;
      if (b.batchPrice > 0) prev.tpRate = b.batchPrice;
      map.set(b.prodCode, prev);
    });

    filteredDistSales.forEach((s) => {
      const comp = (s.company || 'LISKO').toUpperCase();
      const prev = map.get(s.prodCode) || {
        prodCode: s.prodCode,
        prodName: s.prodName || `Item ${s.prodCode}`,
        company: comp,
        soldUnits: 0,
        soldBonus: 0,
        soldValue: 0,
        closingUnits: 0,
        closingBonus: 0,
        closingValue: 0,
        batchCount: 0,
        tpRate: s.tradePrice || 0,
      };
      if (s.prodName && prev.prodName.startsWith('Item ')) prev.prodName = s.prodName;
      prev.soldUnits += s.unit;
      prev.soldBonus += s.bonus;
      prev.soldValue += s.netValue;
      if (s.tradePrice > 0 && prev.tpRate <= 0) prev.tpRate = s.tradePrice;
      map.set(s.prodCode, prev);
    });

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .map((r) => {
        const savedTp = rateMap.get(r.prodCode)?.tpRate;
        const resolvedGrp = resolveItemGroup(r.prodCode, r.company, groupLookup);
        return {
          ...r,
          company: resolvedGrp.company,
          itemGroup: resolvedGrp.itemGroup || 'Unassigned',
          tpRate: savedTp && savedTp > 0 ? savedTp : r.tpRate,
        };
      })
      .filter((r) => {
        if (!q) return true;
        return `${r.prodCode} ${r.prodName} ${r.company} ${r.itemGroup}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.soldValue - a.soldValue || b.closingValue - a.closingValue);
  }, [stockBatches, filteredDistSales, itemRates, companyFilter, groupFilter, activeRepScope, groupLookup, search]);

  const summary = useMemo(() => {
    const distSalesPkr = ssrRows.reduce((s, r) => s + r.soldValue, 0);
    const distSoldUnits = ssrRows.reduce((s, r) => s + r.soldUnits, 0);
    const distSoldBonus = ssrRows.reduce((s, r) => s + r.soldBonus, 0);
    const closingUnits = ssrRows.reduce((s, r) => s + r.closingUnits, 0);
    const closingBonus = ssrRows.reduce((s, r) => s + r.closingBonus, 0);
    const closingValue = ssrRows.reduce((s, r) => s + r.closingValue, 0);
    const todayInvoicedPkr = filteredInvoices.reduce((s, inv) => s + inv.totalAmount, 0);
    return {
      distSalesPkr,
      distSoldUnits,
      distSoldBonus,
      closingUnits,
      closingBonus,
      closingValue,
      todayInvoicedPkr,
      invoiceCount: filteredInvoices.length,
    };
  }, [ssrRows, filteredInvoices]);

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Code',
      'Item Name',
      'Item Group',
      'Comp',
      'TP Rate',
      'Sold Units',
      'Sold Bonus',
      'Sales Value (PKR)',
      'Closing Units',
      'Closing Bonus',
      'Closing Value (PKR)',
    ];
    const rows = ssrRows.map((r) => [
      r.prodCode,
      r.prodName,
      r.itemGroup,
      r.company,
      r.tpRate.toFixed(2),
      r.soldUnits,
      r.soldBonus,
      Math.round(r.soldValue),
      r.closingUnits,
      r.closingBonus,
      Math.round(r.closingValue),
    ]);
    const scopeLabel = todayOnly ? `Today_${todayStr}` : `${monthScope}_${dateFrom || 'all'}_${dateTo || 'all'}`;
    const file = `ssr_sales_stock_report_${scopeLabel}`;
    const grpLabel = groupFilter === 'ALL' ? 'All Groups' : groupFilter.replace('::', ' / ');
    const subtitle = todayOnly
      ? `Today Sales (${todayStr}) · Company: ${companyFilter} · Group: ${grpLabel}`
      : `Company: ${companyFilter} · Group: ${grpLabel} · Month: ${monthScope}${dateFrom || dateTo ? ` (${dateFrom || 'Start'} to ${dateTo || 'Latest'})` : ''}`;
    if (kind === 'excel') exportReportToExcel(file, 'SSR Report', headers, rows);
    else if (kind === 'pdf') {
      exportReportToPdf(
        file,
        companyName,
        'SSR — Combined Sales & Stock Report',
        subtitle,
        headers,
        rows
      );
    } else {
      openWhatsAppPdf({
        title: 'SSR — Combined Sales & Stock Report',
        subtitle,
        buildFile: () =>
          createReportPdfFile(
            file,
            companyName,
            'SSR — Combined Sales & Stock Report',
            subtitle,
            headers,
            rows
          ),
      });
    }
  };

  if (!canView) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">SSR Report Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Administrators and Managers can inspect the full Sales &amp; Stock (SSR) report.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Today Sales Toggle */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-slate-700" />
              <span>SSR Report (Sales &amp; Stock Report)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Combined Item-Wise Sales, Batch Closing Stock Valuation, and Today&apos;s Live Invoicing ({todayStr}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTodayOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                todayOnly
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <CalendarCheck2 className="w-3.5 h-3.5" />
              <span>Today Sales ({todayStr})</span>
            </button>

            <select
              value={companyFilter}
              onChange={(e) => {
                setCompanyFilter(e.target.value);
                setGroupFilter('ALL');
              }}
              aria-label="Filter company"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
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
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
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
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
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

        {!todayOnly && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Month Scope</label>
              <select
                value={monthScope}
                onChange={(e) => setMonthScope(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Months</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Custom Date From</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Custom Date To</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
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

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">
            {todayOnly ? `Today Sales (${todayStr})` : 'Filtered Distribution Sales'}
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(summary.distSalesPkr, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.distSoldUnits.toLocaleString()} units + {summary.distSoldBonus.toLocaleString()} bonus
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">
            {todayOnly ? `Today ERP Invoicing (${todayStr})` : 'Scoped ERP Invoices'}
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-blue-700 tabular-nums">
            {role === 'admin' ? formatMoney(summary.todayInvoicedPkr, 'PKR') : 'Admin Only'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {role === 'admin' ? `${summary.invoiceCount} invoices matched` : 'Invoices hidden for non-admin'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Closing Stock Qty</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {summary.closingUnits.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            +{summary.closingBonus.toLocaleString()} closing bonus packs
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Closing Stock Valuation</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-green-700 tabular-nums">
            {formatMoney(summary.closingValue, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">Batch TP closing inventory value</div>
        </div>
      </section>

      {/* Today's / Scoped ERP Invoices Breakdown (Admin) */}
      {role === 'admin' && (todayOnly || filteredInvoices.length > 0) && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {todayOnly ? `Today's Invoicing (${todayStr})` : `Matched ERP Invoices (${filteredInvoices.length})`}
              </h3>
              <p className="text-xs text-slate-500">Live invoices issued in the selected date window</p>
            </div>
            <div className="font-mono text-sm font-semibold text-blue-700 tabular-nums">
              {formatMoney(summary.todayInvoicedPkr, 'PKR')}
            </div>
          </div>
          {filteredInvoices.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No ERP invoices were issued on {todayStr}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Invoice #</th>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                    <th className="py-2.5 px-4 font-medium">Original Party (Sales/Approval)</th>
                    <th className="py-2.5 px-4 font-medium">Settlement / Printed Party</th>
                    <th className="py-2.5 px-4 font-medium">Booker</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount (PKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredInvoices.map((inv) => {
                    const p = resolveInvoiceParties(inv, unifiedParties);
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="py-2 px-4 font-mono font-semibold text-slate-900">{inv.invoiceNumber}</td>
                        <td className="py-2 px-4 font-mono text-slate-600">{inv.issueDate}</td>
                        <td className="py-2 px-4 font-medium text-slate-900">{p.originalName}</td>
                        <td className="py-2 px-4 text-xs">
                          {p.isFake ? (
                            <span className="font-semibold text-amber-800">
                              [Fake] {p.settlementName}
                            </span>
                          ) : (
                            <span className="text-slate-500">Normal ({p.originalName})</span>
                          )}
                        </td>
                        <td className="py-2 px-4 text-slate-600">{inv.bookerName || '—'}</td>
                        <td className="py-2 px-4 font-mono uppercase text-slate-600">{inv.status}</td>
                        <td className="py-2 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatMoney(inv.totalAmount, 'PKR')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Main SSR Sales & Stock Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item code, name, or company..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={ssrRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={ssrRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('whatsapp')}
              disabled={ssrRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
            </button>
          </div>
        </div>

        {ssrRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No matching sales or stock rows for this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-3 font-medium">Code</th>
                  <th className="py-3 px-3 font-medium">Item Name</th>
                  <th className="py-3 px-3 font-medium">Item Group</th>
                  <th className="py-3 px-3 font-medium">Comp</th>
                  <th className="py-3 px-3 font-medium text-right">TP Rate</th>
                  <th className="py-3 px-3 font-medium text-right">Sold Units</th>
                  <th className="py-3 px-3 font-medium text-right">Sold Bonus</th>
                  <th className="py-3 px-3 font-medium text-right">Sales Value</th>
                  <th className="py-3 px-3 font-medium text-right">Closing Units</th>
                  <th className="py-3 px-3 font-medium text-right">Closing Bonus</th>
                  <th className="py-3 px-3 font-medium text-right">Stock Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {ssrRows.map((row) => (
                  <tr key={row.prodCode} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{row.prodCode}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{row.prodName}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-700">{row.itemGroup}</td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-700">{row.company}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                      {row.tpRate > 0 ? row.tpRate.toFixed(2) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                      {row.soldUnits.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                      {row.soldBonus.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {formatMoney(row.soldValue, 'PKR')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold text-blue-700 tabular-nums">
                      {row.closingUnits.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                      {row.closingBonus.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-900 tabular-nums">
                      {formatMoney(row.closingValue, 'PKR')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
