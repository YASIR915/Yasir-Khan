import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  Printer,
  RotateCcw,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DistributionSale,
  ItemNetRate,
  PharmaReturn,
  Product,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import { getLocalDateKey } from '../../lib/erpService';
import { fetchInvoiceDiscountAdjustments } from '../../lib/serverAuthClient';
import {
  loadLocalDiscountPoolCache,
  mergeDiscountPoolEntries,
  type InvoiceDiscountPoolEntry,
} from '../../lib/discountPoolEngine';
import {
  buildDiscountClaimReport,
  formatClaimReportDate,
  formatPctBucket,
  getDiscountTypeLabel,
  getFormatLabel,
  getReturnModeLabel,
  type DiscountClaimPercentMode,
  type DiscountClaimReportFormat,
  type DiscountClaimReturnMode,
  type DiscountClaimTypeOption,
} from '../../lib/discountClaimReportEngine';

interface DiscountClaimReportViewProps {
  companyName: string;
  currency: CurrencyCode;
  companies?: string[];
  customers: Customer[];
  products: Product[];
  itemRates: ItemNetRate[];
  distributionSales: DistributionSale[];
  pharmaReturns: PharmaReturn[];
  /** Pass pre-fetched pool entries when embedded inside CustomerClaimsView. */
  poolEntriesOverride?: InvoiceDiscountPoolEntry[];
}

function csvCell(value: string | number): string {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatQty(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, '');
}

function getMonthStartIso(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function shiftDaysIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

export function DiscountClaimReportView({
  companyName,
  currency,
  companies,
  customers,
  products,
  itemRates,
  distributionSales,
  pharmaReturns,
  poolEntriesOverride,
}: DiscountClaimReportViewProps) {
  const todayIso = getLocalDateKey();

  const [fetchedPool, setFetchedPool] = useState<InvoiceDiscountPoolEntry[]>(() =>
    loadLocalDiscountPoolCache()
  );
  const [loadingPool, setLoadingPool] = useState(false);

  // Core Discount Claim Report options
  const [discountType, setDiscountType] = useState<DiscountClaimTypeOption>('all');
  const [percentMode, setPercentMode] = useState<DiscountClaimPercentMode>('all');
  const [claimAfterPct, setClaimAfterPct] = useState<string>('10');
  const [claimMinPct, setClaimMinPct] = useState<string>('5');
  const [claimMaxPct, setClaimMaxPct] = useState<string>('20');
  const [returnMode, setReturnMode] = useState<DiscountClaimReturnMode>('this_month');

  // Date & Selection filters
  const [fromDate, setFromDate] = useState<string>(() => getMonthStartIso(todayIso));
  const [toDate, setToDate] = useState<string>(todayIso);
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [itemFilter, setItemFilter] = useState('ALL');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [partyFilter, setPartyFilter] = useState('ALL');

  // Report format
  const [format, setFormat] = useState<DiscountClaimReportFormat>('item_detail');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (poolEntriesOverride) return;
    let active = true;
    setLoadingPool(true);
    fetchInvoiceDiscountAdjustments()
      .then((serverEntries) => {
        if (!active) return;
        setFetchedPool(mergeDiscountPoolEntries(serverEntries, loadLocalDiscountPoolCache()));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPool(false);
      });
    return () => {
      active = false;
    };
  }, [poolEntriesOverride]);

  const poolEntries = poolEntriesOverride ?? fetchedPool;

  const report = useMemo(
    () =>
      buildDiscountClaimReport({
        filters: {
          discountType,
          percentMode,
          claimAfterPct: Number(claimAfterPct) || 0,
          claimMinPct: Number(claimMinPct) || 0,
          claimMaxPct: Number(claimMaxPct) || 100,
          returnMode,
          fromDate,
          toDate,
          company: companyFilter,
          group: groupFilter,
          item: itemFilter,
          area: areaFilter,
          city: cityFilter,
          party: partyFilter,
          format,
        },
        poolEntries,
        distributionSales,
        pharmaReturns,
        customers,
        products,
        itemRates,
        todayIso,
      }),
    [
      discountType,
      percentMode,
      claimAfterPct,
      claimMinPct,
      claimMaxPct,
      returnMode,
      fromDate,
      toDate,
      companyFilter,
      groupFilter,
      itemFilter,
      areaFilter,
      cityFilter,
      partyFilter,
      format,
      poolEntries,
      distributionSales,
      pharmaReturns,
      customers,
      products,
      itemRates,
      todayIso,
    ]
  );

  const companyOptions = useMemo(() => {
    const set = new Set<string>(
      [...(companies || []), ...report.catalog.companies].map((c) => c.toUpperCase()).filter(Boolean)
    );
    return Array.from(set).sort();
  }, [companies, report.catalog.companies]);

  const claimRuleSummary =
    percentMode === 'after'
      ? `Claim After ${claimAfterPct || 0}%`
      : percentMode === 'between'
      ? `Claim Between ${claimMinPct || 0}% – ${claimMaxPct || 100}%`
      : 'All %';

  const handleResetFilters = () => {
    setDiscountType('all');
    setPercentMode('all');
    setClaimAfterPct('10');
    setClaimMinPct('5');
    setClaimMaxPct('20');
    setReturnMode('this_month');
    setFromDate(getMonthStartIso(todayIso));
    setToDate(todayIso);
    setCompanyFilter('ALL');
    setGroupFilter('ALL');
    setItemFilter('ALL');
    setAreaFilter('ALL');
    setCityFilter('ALL');
    setPartyFilter('ALL');
    setFormat('item_detail');
  };

  const handleExportCsv = () => {
    const header = [
      'SECTION',
      'DATE',
      'INV / REF #',
      'TYPE',
      'COMPANY',
      'GROUP',
      'ITEM',
      'PARTY',
      'AREA',
      'CITY',
      'QTY',
      'BONUS',
      'GROSS',
      'DISC %',
      'DISC AMT',
      'CLAIM %',
      'CLAIMABLE AMT',
    ];
    const lines: string[] = [
      csvCell(`${companyName} - DISCOUNT CLAIM REPORT`),
      csvCell(
        `${getDiscountTypeLabel(discountType)} | ${claimRuleSummary} | ${getReturnModeLabel(returnMode)} | ${getFormatLabel(format)} | From: ${fromDate ? formatClaimReportDate(fromDate) : 'ALL'} To: ${toDate ? formatClaimReportDate(toDate) : 'ALL'}`
      ),
      '',
      header.map(csvCell).join(','),
    ];

    report.sections.forEach((sec) => {
      sec.rows.forEach((r) => {
        lines.push(
          [
            sec.groupTitle,
            formatClaimReportDate(r.isoDate),
            r.invoiceNo,
            r.isReturn ? 'RETURN' : r.source.toUpperCase(),
            r.company,
            r.group,
            r.prodName,
            r.partyName,
            r.area,
            r.city,
            formatQty(r.qty),
            formatQty(r.bonus),
            r.grossAmount.toFixed(2),
            r.isReturn ? '' : `${r.discountPct}%`,
            r.selectedDiscountAmount.toFixed(2),
            r.isReturn ? '' : `${r.claimablePct}%`,
            r.claimableAmount.toFixed(2),
          ]
            .map(csvCell)
            .join(',')
        );
      });
      lines.push(
        [
          `${sec.groupTitle} SUBTOTAL`,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          formatQty(sec.totalQty),
          formatQty(sec.totalBonus),
          sec.totalGross.toFixed(2),
          '',
          sec.totalDiscount.toFixed(2),
          '',
          sec.totalClaimable.toFixed(2),
        ]
          .map(csvCell)
          .join(',')
      );
    });

    lines.push(
      [
        'GRAND TOTAL (NET CLAIMABLE)',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        formatQty(report.totalQty),
        formatQty(report.totalBonus),
        report.totalGross.toFixed(2),
        '',
        report.totalDiscount.toFixed(2),
        '',
        report.netClaimable.toFixed(2),
      ]
        .map(csvCell)
        .join(',')
    );

    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Discount_Claim_Report_${format}_${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopySummary = async () => {
    const lines = [
      `*${companyName} — DISCOUNT CLAIM REPORT*`,
      `Type: ${getDiscountTypeLabel(discountType)}`,
      `Rule: ${claimRuleSummary}`,
      `Returns: ${getReturnModeLabel(returnMode)}`,
      `Format: ${getFormatLabel(format)}`,
      `Period: ${fromDate ? formatClaimReportDate(fromDate) : 'All'} to ${toDate ? formatClaimReportDate(toDate) : 'All'}`,
      companyFilter !== 'ALL' ? `Company: ${companyFilter}` : '',
      groupFilter !== 'ALL' ? `Group: ${groupFilter}` : '',
      itemFilter !== 'ALL' ? `Item: ${itemFilter}` : '',
      areaFilter !== 'ALL' ? `Area: ${areaFilter}` : '',
      cityFilter !== 'ALL' ? `City: ${cityFilter}` : '',
      partyFilter !== 'ALL' ? `Party: ${partyFilter}` : '',
      '',
      `Gross Sale: ${formatMoney(report.totalGross, currency)}`,
      `Total Discount: ${formatMoney(report.totalDiscount, currency)}`,
      `Gross Claimable: ${formatMoney(report.totalClaimable, currency)}`,
      `Return Deduction: -${formatMoney(report.totalReturnDeduction, currency)}`,
      `*Net Claimable: ${formatMoney(report.netClaimable, currency)}*`,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-4">
      {/* Control Panel (hidden when printing) */}
      <div className="print:hidden bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Discount Claim Report
              </h2>
              <p className="text-xs text-slate-500">
                Normal / Special / All · Claim After % / Between % · Return Modes · Company / Group / Item / Area / City / Party
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={handleCopySummary}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Summary'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>
          </div>
        </div>

        {/* Row 1: Discount Type + Claim % Rule + Return Mode */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          {/* Discount Type */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              1. Discount Type
            </label>
            <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg">
              {(
                [
                  ['normal', 'Normal Discount'],
                  ['special', 'Special'],
                  ['all', 'All'],
                ] as Array<[DiscountClaimTypeOption, string]>
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDiscountType(val)}
                  className={`flex-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    discountType === val
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Claim After % / Claim Between % */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              2. Claim % Rule
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={percentMode}
                onChange={(e) => setPercentMode(e.target.value as DiscountClaimPercentMode)}
                className="flex-1 min-w-[140px] px-2.5 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="all">All Discount %</option>
                <option value="after">Claim After %</option>
                <option value="between">Claim Between %</option>
              </select>
              {percentMode === 'after' && (
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={claimAfterPct}
                    onChange={(e) => setClaimAfterPct(e.target.value)}
                    className="w-20 px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    placeholder="10"
                  />
                  <span className="text-xs font-bold text-slate-600">%</span>
                </div>
              )}
              {percentMode === 'between' && (
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={claimMinPct}
                    onChange={(e) => setClaimMinPct(e.target.value)}
                    className="w-16 px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    placeholder="Min"
                  />
                  <span className="text-xs text-slate-500">to</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={claimMaxPct}
                    onChange={(e) => setClaimMaxPct(e.target.value)}
                    className="w-16 px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    placeholder="Max"
                  />
                  <span className="text-xs font-bold text-slate-600">%</span>
                </div>
              )}
            </div>
          </div>

          {/* Return Mode */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              3. Return Option
            </label>
            <select
              value={returnMode}
              onChange={(e) => setReturnMode(e.target.value as DiscountClaimReturnMode)}
              className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="this_month">
                Include This Month Return ({report.activeReturnMonthKey})
              </option>
              <option value="all">Include All Return</option>
              <option value="none">Do Not Include Any Return</option>
            </select>
          </div>
        </div>

        {/* Row 2: Date Range + Report Format */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 items-end">
          <div className="lg:col-span-2 space-y-1">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div className="lg:col-span-2 space-y-1">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div className="lg:col-span-3 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => {
                setFromDate(todayIso);
                setToDate(todayIso);
              }}
              className="px-2.5 py-2 text-[11px] font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate(getMonthStartIso(todayIso));
                setToDate(todayIso);
              }}
              className="px-2.5 py-2 text-[11px] font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate(shiftDaysIso(todayIso, -29));
                setToDate(todayIso);
              }}
              className="px-2.5 py-2 text-[11px] font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              30 Days
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2.5 py-2 text-[11px] font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              All
            </button>
          </div>

          <div className="lg:col-span-5 space-y-1">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              4. Report Format
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 bg-slate-100 p-1 rounded-lg">
              {(
                [
                  ['item_detail', 'Under Item'],
                  ['pct_detail', 'Under %'],
                  ['party_detail', 'Under Party'],
                  ['group', 'Under Group'],
                ] as Array<[DiscountClaimReportFormat, string]>
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`px-2 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    format === fmt
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 3: Selection Filters (Company / Group / Item / Area / City / Party) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100">
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1 mb-1">
              <Filter className="w-2.5 h-2.5" /> Company
            </label>
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Companies</option>
              {companyOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500 block mb-1">
              Group
            </label>
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Groups</option>
              {report.catalog.groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500 block mb-1">
              Item
            </label>
            <select
              value={itemFilter}
              onChange={(e) => setItemFilter(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Items</option>
              {report.catalog.items.map((it) => (
                <option key={it} value={it}>
                  {it}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500 block mb-1">
              Area
            </label>
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Areas</option>
              {report.catalog.areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500 block mb-1">
              City
            </label>
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Cities</option>
              {report.catalog.cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold uppercase tracking-wide text-slate-500 block mb-1">
              Party
            </label>
            <select
              value={partyFilter}
              onChange={(e) => setPartyFilter(e.target.value)}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Parties</option>
              {report.catalog.parties.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="print:hidden grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Gross Sale
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-slate-900">
            {formatMoney(report.totalGross, currency)}
          </div>
          <div className="text-[11px] text-slate-500">
            {report.totalSaleRows} sale line(s)
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Total Discount
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-slate-900">
            {formatMoney(report.totalDiscount, currency)}
          </div>
          <div className="text-[11px] text-slate-500">Bonus: {formatQty(report.totalBonus)}</div>
        </div>
        <div className="bg-white rounded-xl border border-teal-200 bg-teal-50/40 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-teal-800">
            Gross Claimable
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-teal-900">
            {formatMoney(report.totalClaimable, currency)}
          </div>
          <div className="text-[11px] text-teal-700">{claimRuleSummary}</div>
        </div>
        <div className="bg-white rounded-xl border border-rose-200 bg-rose-50/40 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-700">
            Return Deduction
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-rose-800">
            -{formatMoney(report.totalReturnDeduction, currency)}
          </div>
          <div className="text-[11px] text-rose-700">
            {report.totalReturnRows} return(s)
          </div>
        </div>
        <div className="bg-white rounded-xl border border-emerald-300 bg-emerald-50/60 p-3.5 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
            Net Claimable
          </div>
          <div className="mt-1 font-mono text-lg font-extrabold text-emerald-900">
            {formatMoney(report.netClaimable, currency)}
          </div>
          <div className="text-[11px] text-emerald-700">
            {loadingPool ? 'Refreshing...' : `${report.sections.length} group(s)`}
          </div>
        </div>
      </div>

      {/* Printable Report Sheet */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-sm print:rounded-none print:border-0 print:shadow-none print:p-0">
        <div className="text-center mb-2">
          <h1 className="text-lg font-extrabold tracking-wide underline underline-offset-4 text-slate-900">
            DISCOUNT CLAIM REPORT
          </h1>
          <div className="text-xs font-semibold text-slate-700 mt-0.5">
            {companyName} · {getDiscountTypeLabel(discountType)} · {claimRuleSummary}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-800 mb-2">
          <span>
            Format: {getFormatLabel(format)} | Returns: {getReturnModeLabel(returnMode)}
          </span>
          <span>
            From: {fromDate ? formatClaimReportDate(fromDate) : 'ALL'} To:{' '}
            {toDate ? formatClaimReportDate(toDate) : 'ALL'} &nbsp;·&nbsp; Printed On:{' '}
            {formatClaimReportDate(todayIso)}
          </span>
        </div>

        {report.sections.length === 0 ? (
          <div className="border border-slate-300 rounded-lg py-10 text-center text-xs text-slate-500 italic">
            No discount claim records match the selected filters and % criteria.
          </div>
        ) : (
          <div className="space-y-4">
            {report.sections.map((sec) => (
              <div key={sec.groupKey} className="break-inside-avoid">
                <div className="bg-slate-800 text-white px-3 py-1.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
                  <span>{sec.groupTitle}</span>
                  <span className="font-mono text-[11px] text-slate-200">
                    {sec.rows.length} line(s) · Claimable:{' '}
                    {formatMoney(sec.totalClaimable, currency)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse border border-slate-800 text-[11.5px] text-slate-900">
                    <thead>
                      <tr className="bg-slate-100 font-extrabold uppercase text-[10.5px]">
                        <th className="border border-slate-700 px-2 py-1.5 text-left whitespace-nowrap">
                          Date
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-left whitespace-nowrap">
                          Inv / Ref #
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-left">
                          Party
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-left">
                          Item
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-left whitespace-nowrap">
                          Area / City
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-right whitespace-nowrap">
                          Qty
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-right whitespace-nowrap">
                          Bonus
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-right whitespace-nowrap">
                          Gross
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-right whitespace-nowrap">
                          Disc %
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-right whitespace-nowrap">
                          Claim %
                        </th>
                        <th className="border border-slate-700 px-2 py-1.5 text-right whitespace-nowrap">
                          Claim Amt
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sec.rows.map((r) => (
                        <tr
                          key={r.id}
                          className={r.isReturn ? 'bg-rose-50/70 text-rose-900' : 'hover:bg-slate-50'}
                        >
                          <td className="border border-slate-700 px-2 py-1 font-mono whitespace-nowrap">
                            {formatClaimReportDate(r.isoDate)}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 font-mono whitespace-nowrap font-semibold">
                            {r.isReturn ? `RET ${r.invoiceNo}` : r.invoiceNo}
                          </td>
                          <td className="border border-slate-700 px-2 py-1">{r.partyName}</td>
                          <td className="border border-slate-700 px-2 py-1">
                            {r.prodName}
                            <span className="text-[10px] text-slate-500 ml-1">({r.company})</span>
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-[10.5px]">
                            {[r.area, r.city].filter(Boolean).join(', ') || '—'}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-right font-mono">
                            {formatQty(r.qty)}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-right font-mono">
                            {formatQty(r.bonus)}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-right font-mono">
                            {r.grossAmount.toLocaleString('en-PK', { maximumFractionDigits: 2 })}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-right font-mono">
                            {r.isReturn ? 'RET' : formatPctBucket(r.discountPct)}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-right font-mono font-semibold">
                            {r.isReturn ? '—' : formatPctBucket(r.claimablePct)}
                          </td>
                          <td className="border border-slate-700 px-2 py-1 text-right font-mono font-bold">
                            {r.claimableAmount.toLocaleString('en-PK', {
                              maximumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-100 font-extrabold">
                        <td
                          colSpan={5}
                          className="border border-slate-700 px-2 py-1.5 text-right"
                        >
                          SUBTOTAL
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right font-mono">
                          {formatQty(sec.totalQty)}
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right font-mono">
                          {formatQty(sec.totalBonus)}
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right font-mono">
                          {sec.totalGross.toLocaleString('en-PK', { maximumFractionDigits: 2 })}
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5" />
                        <td className="border border-slate-700 px-2 py-1.5" />
                        <td className="border border-slate-700 px-2 py-1.5 text-right font-mono">
                          {sec.totalClaimable.toLocaleString('en-PK', {
                            maximumFractionDigits: 2,
                          })}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

            {/* GRAND TOTAL BAR */}
            <div className="border-2 border-slate-900 bg-slate-100 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-extrabold text-slate-900">
              <span>
                GRAND TOTAL · {report.totalSaleRows} Sale Line(s)
                {report.totalReturnRows > 0
                  ? ` · ${report.totalReturnRows} Return Deduction(s)`
                  : ''}
              </span>
              <div className="flex flex-wrap items-center gap-5 font-mono">
                <span>Qty: {formatQty(report.totalQty)}</span>
                <span>Bonus: {formatQty(report.totalBonus)}</span>
                <span>Gross: {formatMoney(report.totalGross, currency)}</span>
                <span>Claimable: {formatMoney(report.totalClaimable, currency)}</span>
                {report.totalReturnDeduction > 0 && (
                  <span className="text-rose-800">
                    Returns: -{formatMoney(report.totalReturnDeduction, currency)}
                  </span>
                )}
                <span className="text-emerald-900 text-sm">
                  NET CLAIM: {formatMoney(report.netClaimable, currency)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
