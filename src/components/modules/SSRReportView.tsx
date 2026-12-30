import { type ReactNode, useMemo, useState } from 'react';
import { CalendarCheck2, Download, FileText, Lock, Mail, MessageCircle, PackageCheck, Printer, Search } from 'lucide-react';
import {
  Customer,
  DistributionSale,
  Invoice,
  InvoiceItem,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  PharmaReturn,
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
} from '../../lib/itemGroups';
import {
  SsrTotals,
  buildSsrReport,
  formatDisplayDate,
  getInvoiceGrossTpAmount,
} from '../../lib/ssrEngine';

interface SSRReportViewProps {
  role: UserRole;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  salesReps?: SalesRep[];
  customers?: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  pharmaReturns?: PharmaReturn[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  onOpenAutoMail?: () => void;
}

function fmtInt(n: number): string {
  if (!n) return '';
  return Math.round(n).toLocaleString('en-US');
}

function fmtZeroable(n: number): string {
  return Math.round(n || 0).toLocaleString('en-US');
}

function fmtAmt(n: number): string {
  if (!n) return '';
  return Math.round(n).toLocaleString('en-US');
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
  invoiceItemsById = {},
  pharmaReturns = [],
  stockBatches,
  itemRates,
  onOpenAutoMail,
}: SSRReportViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canView = rbac.isManagerOrAdmin(role);
  const todayStr = getLocalDateKey();

  const [todayOnly, setTodayOnly] = useState(false);
  const [todayDateOverride, setTodayDateOverride] = useState('');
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

  // Optional SSR column toggles (user requested Today Sales, Today Return & Total Return to be optional)
  const [showTodaySales, setShowTodaySales] = useState(true);
  const [showTodayReturn, setShowTodayReturn] = useState(true);
  const [showTotalReturn, setShowTotalReturn] = useState(true);

  const effectiveTodayInput = todayDateOverride || dateTo || todayStr;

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

  const hasDualFilter =
    accountOnFilter !== 'ALL' ||
    Boolean(originalPartyFilter.trim()) ||
    Boolean(settlementPartyFilter.trim());

  const ssrReport = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof resolveDistributionSaleParties>>();
    const saleFilter = hasDualFilter
      ? (s: DistributionSale) => {
          const key = `${s.custCode || ''}::${s.custName || ''}`;
          let resolved = cache.get(key);
          if (!resolved) {
            resolved = resolveDistributionSaleParties(s, unifiedParties);
            cache.set(key, resolved);
          }
          return matchesPartyFilter(resolved, {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          });
        }
      : undefined;

    return buildSsrReport({
      distributionSales,
      stockBatches,
      itemRates,
      pharmaReturns,
      groupLookup,
      companyFilter,
      groupFilter,
      activeRepScope,
      todayDate: effectiveTodayInput,
      monthScope,
      dateFrom,
      dateTo,
      search,
      todayOnly,
      saleFilter,
    });
  }, [
    distributionSales,
    stockBatches,
    itemRates,
    pharmaReturns,
    groupLookup,
    companyFilter,
    groupFilter,
    activeRepScope,
    effectiveTodayInput,
    monthScope,
    dateFrom,
    dateTo,
    search,
    todayOnly,
    hasDualFilter,
    unifiedParties,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
  ]);

  const filteredInvoices = useMemo(() => {
    if (role !== 'admin') return [] as Invoice[];
    return invoices.filter((inv) => {
      if (inv.status === 'void') return false;
      const d = (inv.issueDate || '').slice(0, 10);
      if (todayOnly) {
        if (d !== effectiveTodayInput) return false;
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
    effectiveTodayInput,
    monthScope,
    dateFrom,
    dateTo,
    hasDualFilter,
    unifiedParties,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
  ]);

  const invoiceGrossTotal = useMemo(
    () =>
      filteredInvoices.reduce(
        (sum, inv) => sum + getInvoiceGrossTpAmount(inv, invoiceItemsById[inv.id]),
        0
      ),
    [filteredInvoices, invoiceItemsById]
  );

  const invoiceDiscountExcluded = useMemo(
    () => filteredInvoices.reduce((sum, inv) => sum + Number(inv.discountTotal || 0), 0),
    [filteredInvoices]
  );

  const showReturnGroup = showTodayReturn || showTotalReturn;
  const saleColSpan = 3 + (showTodaySales ? 1 : 0);
  const returnColSpan = (showTodayReturn ? 1 : 0) + (showTotalReturn ? 2 : 0);
  const totalTableCols = 1 + 3 + 3 + 5 + saleColSpan + returnColSpan;

  const periodRangeLabel = todayOnly
    ? `Date: ${formatDisplayDate(effectiveTodayInput)}`
    : dateFrom || dateTo
    ? `From: ${formatDisplayDate(dateFrom || 'Start')} To: ${formatDisplayDate(dateTo || effectiveTodayInput)}`
    : monthScope !== 'ALL'
    ? `Month: ${monthScope}`
    : `Up to: ${formatDisplayDate(effectiveTodayInput)}`;

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers: string[] = [
      'Company',
      'Group',
      'Item Name',
      'Net Sale Qty',
      'Net Sale Bonus',
      'Net Sale Amount (TP)',
      'Closing Qty',
      'Closing Bonus',
      'Closing Amt (TP)',
      'TP Rate',
      'Open',
      'Rcvd',
      'Total',
      'Transferred',
      'Last Month',
    ];
    if (showTodaySales) headers.push('Today Sale');
    headers.push('Sale Qty', 'Sale Bonus');
    if (showTodayReturn) headers.push('Today Return');
    if (showTotalReturn) headers.push('Return Qty', 'Return Bonus');

    const mapTotalsRow = (label: string, comp: string, grp: string, t: SsrTotals) => {
      const cells: (string | number)[] = [
        comp,
        grp,
        label,
        t.netSaleQty,
        t.netSaleBonus,
        Math.round(t.netSaleAmount),
        t.closingQty,
        t.closingBonus,
        Math.round(t.closingAmount),
        '',
        t.openQty,
        t.rcvdQty,
        t.totalQty,
        t.transferredQty,
        t.lastMonthQty,
      ];
      if (showTodaySales) cells.push(t.todaySaleQty);
      cells.push(t.saleQty, t.saleBonus);
      if (showTodayReturn) cells.push(t.todayReturnQty);
      if (showTotalReturn) cells.push(t.returnQty, t.returnBonus);
      return cells;
    };

    const rows: (string | number)[][] = [];
    for (const comp of ssrReport.companies) {
      for (const grp of comp.groups) {
        for (const r of grp.rows) {
          const cells: (string | number)[] = [
            comp.company,
            grp.groupName,
            r.prodName,
            r.netSaleQty,
            r.netSaleBonus,
            Math.round(r.netSaleAmount),
            r.closingQty,
            r.closingBonus,
            Math.round(r.closingAmount),
            r.tpRate > 0 ? r.tpRate.toFixed(2) : '',
            r.openQty,
            r.rcvdQty,
            r.totalQty,
            r.transferredQty,
            r.lastMonthQty,
          ];
          if (showTodaySales) cells.push(r.todaySaleQty);
          cells.push(r.saleQty, r.saleBonus);
          if (showTodayReturn) cells.push(r.todayReturnQty);
          if (showTotalReturn) cells.push(r.returnQty, r.returnBonus);
          rows.push(cells);
        }
        rows.push(mapTotalsRow(`TOTAL (${grp.groupName})`, comp.company, grp.groupName, grp.totals));
      }
      rows.push(mapTotalsRow(`COMPANY TOTAL (${comp.company})`, comp.company, '', comp.totals));
    }
    if (ssrReport.companies.length > 1) {
      rows.push(mapTotalsRow('GRAND TOTAL', '', '', ssrReport.grandTotals));
    }

    const scopeLabel = todayOnly
      ? `Today_${effectiveTodayInput}`
      : `${monthScope}_${dateFrom || 'all'}_${dateTo || 'all'}`;
    const file = `ssr_sales_stock_return_${scopeLabel}`;
    const grpLabel =
      groupFilter === 'ALL'
        ? 'All Groups'
        : (() => {
            const dec = decodeGroupKey(groupFilter);
            return dec ? `${dec.company} / ${dec.groupName}` : groupFilter;
          })();
    const subtitle = `${periodRangeLabel} · Today: ${formatDisplayDate(effectiveTodayInput)} · Company: ${companyFilter} · Group: ${grpLabel} · Gross TP (No Discount Less)`;

    if (kind === 'excel') exportReportToExcel(file, 'SSR Report', headers, rows);
    else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, 'SALES, STOCK & RETURN REPORT', subtitle, headers, rows);
    } else {
      openWhatsAppPdf({
        title: 'SALES, STOCK & RETURN REPORT',
        subtitle,
        buildFile: () =>
          createReportPdfFile(file, companyName, 'SALES, STOCK & RETURN REPORT', subtitle, headers, rows),
      });
    }
  };

  const renderTotalsRow = (label: string, totals: SsrTotals, variant: 'group' | 'company' | 'grand') => {
    const rowBg =
      variant === 'grand'
        ? 'bg-slate-200 font-bold text-slate-950'
        : variant === 'company'
        ? 'bg-slate-100 font-bold text-slate-900'
        : 'bg-slate-50 font-semibold text-slate-900';

    return (
      <>
        <tr className={`${rowBg} text-[11px] print:text-[9px]`}>
          <td
            rowSpan={2}
            className="border border-slate-400 px-2 py-1 text-center uppercase tracking-wide align-middle font-bold whitespace-nowrap"
          >
            {label}
          </td>
          {/* NET SALE */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.netSaleQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(totals.netSaleBonus)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.netSaleAmount)}
          </td>
          {/* CLOSING */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.closingQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(totals.closingBonus)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.closingAmount)}
          </td>
          {/* RATE (blank) + OPEN + RCVD + TOTAL + TRANSFERRED */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono text-slate-500">
            <span className="text-[9px] uppercase">Qty</span>
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.openQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(totals.rcvdQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.totalQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(totals.transferredQty)}
          </td>
          {/* SALE */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(totals.lastMonthQty)}
          </td>
          {showTodaySales && (
            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-blue-800">
              {fmtInt(totals.todaySaleQty)}
            </td>
          )}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.saleQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(totals.saleBonus)}
          </td>
          {/* RETURN */}
          {showTodayReturn && (
            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-rose-800">
              {fmtInt(totals.todayReturnQty)}
            </td>
          )}
          {showTotalReturn && (
            <>
              <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
                {fmtInt(totals.returnQty)}
              </td>
              <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
                {fmtInt(totals.returnBonus)}
              </td>
            </>
          )}
        </tr>
        <tr className={`${rowBg} text-[10px] text-slate-700 print:text-[8.5px]`}>
          {/* NET SALE AMT */}
          <td colSpan={3} className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.netSaleAmount)}
          </td>
          {/* CLOSING AMT */}
          <td colSpan={3} className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.closingAmount)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono text-slate-500">
            <span className="text-[9px] uppercase">Amt</span>
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtAmt(totals.openAmount)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtAmt(totals.rcvdAmount)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtAmt(totals.totalAmount)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtAmt(totals.transferredAmount)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtAmt(totals.lastMonthAmount)}
          </td>
          {showTodaySales && (
            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-blue-800">
              {fmtAmt(totals.todaySaleAmount)}
            </td>
          )}
          <td colSpan={2} className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtZeroable(totals.saleAmount)}
          </td>
          {showTodayReturn && (
            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-rose-800">
              {fmtAmt(totals.todayReturnAmount)}
            </td>
          )}
          {showTotalReturn && (
            <td colSpan={2} className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
              {fmtAmt(totals.returnAmount)}
            </td>
          )}
        </tr>
      </>
    );
  };

  if (!canView) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">SSR Report Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Administrators and Managers can inspect the full Sales, Stock &amp; Return (SSR) report.
        </p>
      </section>
    );
  }

  const grand = ssrReport.grandTotals;
  const resolvedFilterGroupLabel =
    groupFilter === 'ALL'
      ? 'All Groups'
      : (() => {
          const dec = decodeGroupKey(groupFilter);
          return dec ? `${dec.groupName} (${dec.company})` : groupFilter;
        })();

  return (
    <div className="space-y-5">
      {/* Filters & Optional Column Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-slate-700" />
              <span>SSR Report (Sales, Stock &amp; Return)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Gross TP pricing (discounts are NOT deducted from sales). Column order: Item &rarr; Net Sale &rarr; Closing Qty/Bonus/Amt &rarr; Stock &amp; Movement.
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
              <span>Today Only ({formatDisplayDate(effectiveTodayInput)})</span>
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

        {/* Date Range & Today Date */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
          {!todayOnly && (
            <>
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
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Date From</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Date To</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </>
          )}
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              Today Column Date
            </label>
            <input
              type="date"
              value={effectiveTodayInput}
              onChange={(e) => setTodayDateOverride(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono border border-blue-300 bg-blue-50/40 rounded-lg"
            />
          </div>
        </div>

        {/* Optional Column Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-800">
            <span className="font-semibold text-slate-600 uppercase tracking-wide text-[11px]">
              Optional Columns:
            </span>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showTodaySales}
                onChange={(e) => setShowTodaySales(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span className="font-medium">Today Sales</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showTodayReturn}
                onChange={(e) => setShowTodayReturn(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-rose-700 focus:ring-rose-600"
              />
              <span className="font-medium">Today Return</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showTotalReturn}
                onChange={(e) => setShowTotalReturn(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-slate-800 focus:ring-slate-600"
              />
              <span className="font-medium">Total Return (Qty &amp; Bonus)</span>
            </label>
          </div>
          {ssrReport.totalDiscountExcluded > 0 && (
            <div className="text-[11px] font-medium text-amber-800">
              Discounts NOT deducted from sales: {formatMoney(ssrReport.totalDiscountExcluded, 'PKR')}
            </div>
          )}
        </div>

        {/* Dual Account Filters */}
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

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 print:hidden">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Net Sale Amount (Gross TP)</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(grand.netSaleAmount, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {fmtZeroable(grand.netSaleQty)} qty + {fmtZeroable(grand.netSaleBonus)} bonus
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">
            Today Activity ({formatDisplayDate(effectiveTodayInput)})
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-blue-700 tabular-nums">
            {formatMoney(grand.todaySaleAmount, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Sale: {fmtZeroable(grand.todaySaleQty)} qty · Return: {fmtZeroable(grand.todayReturnQty)} qty
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Closing Stock Qty &amp; Bonus</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {fmtZeroable(grand.closingQty)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            +{fmtZeroable(grand.closingBonus)} closing bonus packs
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Closing Stock Valuation (TP)</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
            {formatMoney(grand.closingAmount, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Total Return: {fmtZeroable(grand.returnQty)} qty ({formatMoney(grand.returnAmount, 'PKR')})
          </div>
        </div>
      </section>

      {/* Main Classic Spreadsheet SSR Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden print:border-0 print:rounded-none">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item code, name, group, or company..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              disabled={ssrReport.flatRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={ssrReport.flatRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={ssrReport.flatRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('whatsapp')}
              disabled={ssrReport.flatRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
            </button>
            {onOpenAutoMail && (
              <button
                type="button"
                onClick={onOpenAutoMail}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>AutoMail SSR</span>
              </button>
            )}
          </div>
        </div>

        {/* Classic Report Header */}
        <div className="px-4 pt-4 pb-2 bg-white text-slate-900">
          <div className="text-center">
            <h3 className="text-base sm:text-lg font-extrabold tracking-wide underline uppercase">
              SALES, STOCK &amp; RETURN REPORT
            </h3>
            {companyName && (
              <div className="text-xs font-semibold text-slate-600 mt-0.5">{companyName}</div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-800 border-b border-slate-300 pb-1.5">
            <span>{periodRangeLabel}</span>
            <span>Today Date: {formatDisplayDate(effectiveTodayInput)}</span>
            <span>Company: {companyFilter} · Group: {resolvedFilterGroupLabel}</span>
            <span>Valuation: Gross TP (No Discount Less)</span>
          </div>
        </div>

        {ssrReport.flatRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No matching sales, return, or stock rows for this filter.
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-4 print:px-0 print:pb-0">
            <table className="w-full border-collapse border border-slate-400 text-[11px] print:text-[8.5px]">
              <thead>
                <tr className="bg-slate-100 text-slate-900 font-bold uppercase text-[10px] print:text-[8px]">
                  <th
                    rowSpan={2}
                    className="border border-slate-400 px-2 py-1.5 text-left min-w-[165px] align-middle"
                  >
                    ITEM
                  </th>
                  <th
                    colSpan={3}
                    className="border border-slate-400 px-1.5 py-1 text-center bg-emerald-50/70"
                  >
                    NET SALE
                  </th>
                  <th
                    colSpan={3}
                    className="border border-slate-400 px-1.5 py-1 text-center bg-blue-50/70"
                  >
                    CLOSING
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-slate-400 px-1.5 py-1.5 text-right align-middle whitespace-nowrap"
                  >
                    RATE
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-slate-400 px-1.5 py-1.5 text-right align-middle whitespace-nowrap"
                  >
                    OPEN
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-slate-400 px-1.5 py-1.5 text-right align-middle whitespace-nowrap"
                  >
                    RCVD
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-slate-400 px-1.5 py-1.5 text-right align-middle whitespace-nowrap"
                  >
                    TOTAL
                  </th>
                  <th
                    rowSpan={2}
                    className="border border-slate-400 px-1.5 py-1.5 text-center align-middle leading-tight"
                  >
                    TRANS
                    <br />
                    FERED
                  </th>
                  <th
                    colSpan={saleColSpan}
                    className="border border-slate-400 px-1.5 py-1 text-center"
                  >
                    SALE
                  </th>
                  {showReturnGroup && (
                    <th
                      colSpan={returnColSpan}
                      className="border border-slate-400 px-1.5 py-1 text-center bg-rose-50/60"
                    >
                      RETURN
                    </th>
                  )}
                </tr>
                <tr className="bg-slate-100 text-slate-800 font-bold uppercase text-[9.5px] print:text-[7.5px]">
                  {/* NET SALE subheaders */}
                  <th className="border border-slate-400 px-1.5 py-1 text-right bg-emerald-50/70">QTY</th>
                  <th className="border border-slate-400 px-1.5 py-1 text-right bg-emerald-50/70">BONUS</th>
                  <th className="border border-slate-400 px-1.5 py-1 text-right bg-emerald-50/70">AMOUNT</th>
                  {/* CLOSING subheaders */}
                  <th className="border border-slate-400 px-1.5 py-1 text-right bg-blue-50/70">QTY</th>
                  <th className="border border-slate-400 px-1.5 py-1 text-right bg-blue-50/70">BONUS</th>
                  <th className="border border-slate-400 px-1.5 py-1 text-right bg-blue-50/70">AMT</th>
                  {/* SALE subheaders */}
                  <th className="border border-slate-400 px-1.5 py-1 text-right leading-tight">
                    LAST
                    <br />
                    MONTH
                  </th>
                  {showTodaySales && (
                    <th className="border border-slate-400 px-1.5 py-1 text-right bg-blue-50 text-blue-900 leading-tight">
                      TODAY
                      <br />
                      SALES
                    </th>
                  )}
                  <th className="border border-slate-400 px-1.5 py-1 text-right">QTY</th>
                  <th className="border border-slate-400 px-1.5 py-1 text-right">BONUS</th>
                  {/* RETURN subheaders */}
                  {showTodayReturn && (
                    <th className="border border-slate-400 px-1.5 py-1 text-right bg-rose-50 text-rose-900 leading-tight">
                      TODAY
                      <br />
                      RET
                    </th>
                  )}
                  {showTotalReturn && (
                    <>
                      <th className="border border-slate-400 px-1.5 py-1 text-right bg-rose-50/60">QTY</th>
                      <th className="border border-slate-400 px-1.5 py-1 text-right bg-rose-50/60">BONUS</th>
                    </>
                  )}
                </tr>
              </thead>

              <tbody>
                {ssrReport.companies.map((comp) => (
                  <CompanySectionRows
                    key={comp.company}
                    company={comp.company}
                    groups={comp.groups}
                    companyTotals={comp.totals}
                    totalTableCols={totalTableCols}
                    showTodaySales={showTodaySales}
                    showTodayReturn={showTodayReturn}
                    showTotalReturn={showTotalReturn}
                    renderTotalsRow={renderTotalsRow}
                  />
                ))}
                {ssrReport.companies.length > 1 &&
                  renderTotalsRow('GRAND TOTAL', ssrReport.grandTotals, 'grand')}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Matched / Today's ERP Invoices (Admin only, showing Gross TP vs Discount excluded) */}
      {role === 'admin' && (todayOnly || filteredInvoices.length > 0) && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {todayOnly
                  ? `Today's ERP Invoices (${formatDisplayDate(effectiveTodayInput)})`
                  : `Matched ERP Invoices (${filteredInvoices.length})`}
              </h3>
              <p className="text-xs text-slate-500">
                Shown at Gross TP before invoice discounts. Discount excluded:{' '}
                {formatMoney(invoiceDiscountExcluded, 'PKR')}.
              </p>
            </div>
            <div className="font-mono text-sm font-semibold text-blue-700 tabular-nums">
              Gross TP: {formatMoney(invoiceGrossTotal, 'PKR')}
            </div>
          </div>
          {filteredInvoices.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No ERP invoices were issued on {formatDisplayDate(effectiveTodayInput)}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Invoice #</th>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                    <th className="py-2.5 px-4 font-medium">Original Party</th>
                    <th className="py-2.5 px-4 font-medium">Settlement Party</th>
                    <th className="py-2.5 px-4 font-medium">Booker</th>
                    <th className="py-2.5 px-4 font-medium text-right">Discount (Not Less)</th>
                    <th className="py-2.5 px-4 font-medium text-right">Gross TP Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredInvoices.map((inv) => {
                    const p = resolveInvoiceParties(inv, unifiedParties);
                    const grossTp = getInvoiceGrossTpAmount(inv, invoiceItemsById[inv.id]);
                    const disc = Number(inv.discountTotal || 0);
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="py-2 px-4 font-mono font-semibold text-slate-900">{inv.invoiceNumber}</td>
                        <td className="py-2 px-4 font-mono text-slate-600">{inv.issueDate}</td>
                        <td className="py-2 px-4 font-medium text-slate-900">{p.originalName}</td>
                        <td className="py-2 px-4 text-xs">
                          {p.isFake ? (
                            <span className="font-semibold text-amber-800">[Fake] {p.settlementName}</span>
                          ) : (
                            <span className="text-slate-500">Normal</span>
                          )}
                        </td>
                        <td className="py-2 px-4 text-slate-600">{inv.bookerName || '—'}</td>
                        <td className="py-2 px-4 text-right font-mono text-amber-700 tabular-nums">
                          {disc > 0 ? formatMoney(disc, 'PKR') : '—'}
                        </td>
                        <td className="py-2 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {formatMoney(grossTp, 'PKR')}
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
    </div>
  );
}

interface CompanySectionRowsProps {
  company: string;
  groups: ReturnType<typeof buildSsrReport>['companies'][number]['groups'];
  companyTotals: SsrTotals;
  totalTableCols: number;
  showTodaySales: boolean;
  showTodayReturn: boolean;
  showTotalReturn: boolean;
  renderTotalsRow: (label: string, totals: SsrTotals, variant: 'group' | 'company' | 'grand') => ReactNode;
}

function CompanySectionRows({
  company,
  groups,
  companyTotals,
  totalTableCols,
  showTodaySales,
  showTodayReturn,
  showTotalReturn,
  renderTotalsRow,
}: CompanySectionRowsProps) {
  return (
    <>
      {groups.map((grp) => (
        <GroupRows
          key={grp.groupKey}
          company={company}
          groupName={grp.groupName}
          rows={grp.rows}
          totals={grp.totals}
          totalTableCols={totalTableCols}
          showTodaySales={showTodaySales}
          showTodayReturn={showTodayReturn}
          showTotalReturn={showTotalReturn}
          renderTotalsRow={renderTotalsRow}
        />
      ))}
      {renderTotalsRow('COMPANY TOTAL', companyTotals, 'company')}
    </>
  );
}

interface GroupRowsProps {
  company: string;
  groupName: string;
  rows: ReturnType<typeof buildSsrReport>['flatRows'];
  totals: SsrTotals;
  totalTableCols: number;
  showTodaySales: boolean;
  showTodayReturn: boolean;
  showTotalReturn: boolean;
  renderTotalsRow: (label: string, totals: SsrTotals, variant: 'group' | 'company' | 'grand') => ReactNode;
}

function GroupRows({
  company,
  groupName,
  rows,
  totals,
  totalTableCols,
  showTodaySales,
  showTodayReturn,
  showTotalReturn,
  renderTotalsRow,
}: GroupRowsProps) {
  return (
    <>
      <tr className="bg-slate-200/70">
        <td
          colSpan={totalTableCols}
          className="border border-slate-400 px-2 py-1 text-center font-bold text-slate-900 text-[11px] print:text-[9px]"
        >
          Group: {groupName} ({company})
        </td>
      </tr>
      {rows.map((row) => (
        <tr key={`${company}::${groupName}::${row.prodCode}`} className="hover:bg-slate-50/90 text-slate-900">
          <td className="border border-slate-400 px-2 py-0.5 font-medium whitespace-nowrap">
            {row.prodName}
          </td>
          {/* NET SALE (immediately after Item Name) */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums font-semibold bg-emerald-50/20">
            {fmtZeroable(row.netSaleQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums bg-emerald-50/20">
            {fmtInt(row.netSaleBonus)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums font-semibold bg-emerald-50/20">
            {fmtAmt(row.netSaleAmount)}
          </td>
          {/* CLOSING (immediately after Net Sale) */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums font-semibold text-blue-900 bg-blue-50/20">
            {fmtZeroable(row.closingQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-blue-800 bg-blue-50/20">
            {fmtInt(row.closingBonus)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums bg-blue-50/20">
            {fmtAmt(row.closingAmount)}
          </td>
          {/* Stock & Movement Columns */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-slate-700">
            {row.tpRate > 0 ? row.tpRate.toFixed(2) : ''}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(row.openQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(row.rcvdQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(row.totalQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(row.transferredQty)}
          </td>
          {/* SALE Columns */}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-slate-700">
            {fmtInt(row.lastMonthQty)}
          </td>
          {showTodaySales && (
            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums font-semibold text-blue-800 bg-blue-50/30">
              {fmtInt(row.todaySaleQty)}
            </td>
          )}
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(row.saleQty)}
          </td>
          <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums">
            {fmtInt(row.saleBonus)}
          </td>
          {/* RETURN Columns */}
          {showTodayReturn && (
            <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums font-semibold text-rose-800 bg-rose-50/30">
              {fmtInt(row.todayReturnQty)}
            </td>
          )}
          {showTotalReturn && (
            <>
              <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-rose-900">
                {fmtInt(row.returnQty)}
              </td>
              <td className="border border-slate-400 px-1.5 py-0.5 text-right font-mono tabular-nums text-rose-800">
                {fmtInt(row.returnBonus)}
              </td>
            </>
          )}
        </tr>
      ))}
      {renderTotalsRow('TOTAL', totals, 'group')}
    </>
  );
}
