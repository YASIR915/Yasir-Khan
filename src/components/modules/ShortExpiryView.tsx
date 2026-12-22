import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  Download,
  PackageX,
  Printer,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { CurrencyCode, StockBatch } from '../../types/erp';
import {
  EXPIRY_ALERT_PRESETS,
  ExpiryAlertRow,
  ExpiryAlertStatus,
  evaluateStockExpiryAlerts,
  formatDaysLeftLabel,
  saveExpiryAlertDays,
} from '../../lib/expiryAlerts';
import { formatMoney } from '../../lib/rbac';

type AlertFilterTab = 'attention' | 'expired' | 'critical' | 'short' | 'safe' | 'missing' | 'all';

interface ShortExpiryViewProps {
  companyName: string;
  currency: CurrencyCode;
  stockBatches: StockBatch[];
  alertDays: number;
  onChangeAlertDays: (days: number) => void;
  onOpenExpiryOffers?: () => void;
  onOpenInventory?: () => void;
}

function csvCell(value: string | number | null | undefined): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function suggestedAction(status: ExpiryAlertStatus): { label: string; className: string } {
  switch (status) {
    case 'expired':
      return {
        label: 'Hold Sale · Return / Claim',
        className: 'bg-rose-50 text-rose-800 border-rose-200',
      };
    case 'critical':
      return {
        label: 'Urgent Clearance Offer',
        className: 'bg-orange-50 text-orange-800 border-orange-200',
      };
    case 'short':
      return {
        label: 'Push with Expiry Offer',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'safe':
      return {
        label: 'Monitor Normally',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      };
    default:
      return {
        label: 'Add Expiry Date',
        className: 'bg-slate-100 text-slate-700 border-slate-200',
      };
  }
}

function daysBadgeClass(status: ExpiryAlertStatus): string {
  switch (status) {
    case 'expired':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'critical':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'short':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'safe':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function ShortExpiryView({
  companyName,
  currency,
  stockBatches,
  alertDays,
  onChangeAlertDays,
  onOpenExpiryOffers,
  onOpenInventory,
}: ShortExpiryViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [tab, setTab] = useState<AlertFilterTab>('attention');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeZeroQty, setIncludeZeroQty] = useState(false);
  const [customDaysInput, setCustomDaysInput] = useState(String(alertDays));
  const [notice, setNotice] = useState<{ kind: 'success' | 'info' | 'error'; text: string } | null>(null);

  const summary = useMemo(
    () =>
      evaluateStockExpiryAlerts(stockBatches, todayIso, {
        alertDays,
        includeZeroQty,
      }),
    [stockBatches, todayIso, alertDays, includeZeroQty]
  );

  const allCompanies = useMemo(() => {
    const set = new Set<string>();
    for (const r of summary.rows) set.add(r.company);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [summary.rows]);

  const filteredRows = useMemo(() => {
    let base: ExpiryAlertRow[];
    switch (tab) {
      case 'expired':
        base = summary.expired;
        break;
      case 'critical':
        base = summary.critical;
        break;
      case 'short':
        base = summary.short;
        break;
      case 'safe':
        base = summary.safe;
        break;
      case 'missing':
        base = summary.missing;
        break;
      case 'all':
        base = summary.rows;
        break;
      case 'attention':
      default:
        base = [...summary.expired, ...summary.critical, ...summary.short];
        break;
    }

    const q = searchQuery.trim().toLowerCase();
    return base.filter((row) => {
      if (companyFilter !== 'ALL' && row.company !== companyFilter) return false;
      if (!q) return true;
      return `${row.company} ${row.prodCode} ${row.prodName} ${row.batchCode} ${row.expiryMonth} ${row.rawExpiry}`
        .toLowerCase()
        .includes(q);
    });
  }, [summary, tab, companyFilter, searchQuery]);

  const applyAlertDays = (days: number) => {
    const saved = saveExpiryAlertDays(days);
    setCustomDaysInput(String(saved));
    onChangeAlertDays(saved);
    setNotice({
      kind: 'success',
      text: `Short-expiry reminder window updated to ${saved} days. All badges and alerts refreshed.`,
    });
  };

  const handleDesktopReminder = async () => {
    setNotice(null);
    if (summary.attentionCount === 0) {
      setNotice({
        kind: 'info',
        text: `No expired or short-expiry stock found within ${alertDays} days.`,
      });
      return;
    }
    const title = `Expiry Reminder — ${companyName}`;
    const body = `${summary.expired.length} expired, ${summary.critical.length} critical (≤30d), and ${summary.short.length} short-expiry batches (${formatMoney(summary.valueAtRisk, currency)} at risk).`;

    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotice({ kind: 'info', text: body });
      return;
    }

    try {
      let perm = Notification.permission;
      if (perm === 'default') {
        perm = await Notification.requestPermission();
      }
      if (perm === 'granted') {
        new Notification(title, { body });
        setNotice({ kind: 'success', text: `Reminder sent: ${body}` });
      } else {
        setNotice({
          kind: 'info',
          text: `Browser notifications blocked — summary: ${body}`,
        });
      }
    } catch {
      setNotice({ kind: 'info', text: body });
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Status',
      'Company',
      'Item Code',
      'Item Name',
      'Batch Code',
      'Expiry Month',
      'Expiry Date',
      'Days Left',
      'Closing Units',
      'Closing Bonus',
      'Rate',
      'Stock Value',
      'Action',
    ];
    const lines = [headers.join(',')];
    for (const r of filteredRows) {
      lines.push(
        [
          csvCell(r.status.toUpperCase()),
          csvCell(r.company),
          csvCell(r.prodCode),
          csvCell(r.prodName),
          csvCell(r.batchCode),
          csvCell(r.expiryMonth || '-'),
          csvCell(r.expiryIso || r.rawExpiry || '-'),
          csvCell(r.daysLeft ?? ''),
          csvCell(r.units),
          csvCell(r.bonus),
          csvCell(r.rate.toFixed(2)),
          csvCell(r.stockValue.toFixed(2)),
          csvCell(suggestedAction(r.status).label),
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expired-short-expiry-${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setNotice({ kind: 'success', text: `Exported ${filteredRows.length} rows to CSV.` });
  };

  const filteredTotalValue = useMemo(
    () => filteredRows.reduce((sum, r) => sum + r.stockValue, 0),
    [filteredRows]
  );

  const tabs: Array<{ id: AlertFilterTab; label: string; count: number; tone: string }> = [
    { id: 'attention', label: 'All Reminders', count: summary.attentionCount, tone: 'text-rose-700' },
    { id: 'expired', label: 'Expired', count: summary.expired.length, tone: 'text-rose-700' },
    { id: 'critical', label: 'Critical (≤30d)', count: summary.critical.length, tone: 'text-orange-700' },
    { id: 'short', label: `Short (≤${alertDays}d)`, count: summary.short.length, tone: 'text-amber-700' },
    { id: 'safe', label: 'Safe Stock', count: summary.safe.length, tone: 'text-emerald-700' },
    { id: 'missing', label: 'No Expiry Date', count: summary.missing.length, tone: 'text-slate-600' },
    { id: 'all', label: 'All Batches', count: summary.rows.length, tone: 'text-slate-700' },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-rose-600" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Expired &amp; Short-Expiry Stock Reminders
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatic alerts for expired stock, critical batches (≤30 days), and short-expiry stock within your reminder window ({alertDays} days). As of <span className="font-mono font-semibold text-slate-700">{todayIso}</span>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => void handleDesktopReminder()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Send Reminder</span>
          </button>
          {onOpenExpiryOffers && (
            <button
              type="button"
              onClick={onOpenExpiryOffers}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Expiry / Batch Offers</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : notice.kind === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="font-bold opacity-70 hover:opacity-100"
          >
            ×
          </button>
        </div>
      )}

      {/* Reminder Threshold Control */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 mr-1">
            Short-Expiry Reminder Window:
          </span>
          {EXPIRY_ALERT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => applyAlertDays(preset)}
              className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-lg border transition-colors ${
                alertDays === preset
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {preset}d{preset === 180 ? ' (6m)' : preset === 365 ? ' (1y)' : ''}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyAlertDays(Number(customDaysInput));
          }}
          className="flex items-center gap-2"
        >
          <label htmlFor="custom-expiry-days" className="text-xs text-slate-500 whitespace-nowrap">
            Custom days:
          </label>
          <input
            id="custom-expiry-days"
            type="number"
            min={7}
            max={730}
            value={customDaysInput}
            onChange={(e) => setCustomDaysInput(e.target.value)}
            className="w-20 px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
          />
          <button
            type="submit"
            className="px-2.5 py-1 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg"
          >
            Apply
          </button>
        </form>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => setTab('expired')}
          className="text-left bg-white border border-rose-200 rounded-xl p-4 hover:bg-rose-50/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>Expired Stock</span>
            <PackageX className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-rose-700 tabular-nums">
            {summary.expired.length}
          </div>
          <div className="mt-1 text-[11px] text-rose-600 font-mono tabular-nums">
            {formatMoney(summary.expiredValue, currency)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('critical')}
          className="text-left bg-white border border-orange-200 rounded-xl p-4 hover:bg-orange-50/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-orange-700">
            <span>Critical (≤30d)</span>
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-orange-700 tabular-nums">
            {summary.critical.length}
          </div>
          <div className="mt-1 text-[11px] text-orange-600 font-mono tabular-nums">
            {formatMoney(summary.criticalValue, currency)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('short')}
          className="text-left bg-white border border-amber-200 rounded-xl p-4 hover:bg-amber-50/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-amber-700">
            <span>Short (31–{alertDays}d)</span>
            <CalendarClock className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {summary.short.length}
          </div>
          <div className="mt-1 text-[11px] text-amber-700 font-mono tabular-nums">
            {formatMoney(summary.shortValue, currency)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('attention')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:bg-slate-50 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Total At Risk</span>
            <Bell className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {formatMoney(summary.valueAtRisk, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            {summary.totalUnitsAtRisk.toLocaleString()} units+bonus
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('safe')}
          className="text-left bg-white border border-emerald-200 rounded-xl p-4 hover:bg-emerald-50/40 transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>Safe Stock (&gt;{alertDays}d)</span>
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {summary.safe.length}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700 font-mono tabular-nums">
            {formatMoney(summary.safeValue, currency)}
          </div>
        </button>
      </div>

      {/* Company Breakdown Strip */}
      {summary.companyBreakdown.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2.5">
            <h3 className="text-xs font-bold text-slate-800">
              Company-Wise Expiry Alerts
            </h3>
            {companyFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setCompanyFilter('ALL')}
                className="text-[11px] font-semibold text-blue-700 hover:underline"
              >
                Show All Companies
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {summary.companyBreakdown.map((c) => {
              const active = companyFilter === c.company;
              return (
                <button
                  key={c.company}
                  type="button"
                  onClick={() => setCompanyFilter(active ? 'ALL' : c.company)}
                  className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2 transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : c.expiredCount > 0
                        ? 'bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100'
                        : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  <span className="font-semibold">{c.company}</span>
                  <span className="font-mono text-[11px] opacity-85">
                    {c.expiredCount > 0 ? `${c.expiredCount} exp · ` : ''}
                    {c.criticalCount + c.shortCount} short
                  </span>
                  <span className="font-mono text-[11px] opacity-75">
                    ({formatMoney(c.valueAtRisk, currency)})
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Tabs + Filters */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                      active ? 'bg-slate-700 text-white' : `bg-white ${t.tone}`
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item, batch, 04-2027..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>

            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            >
              <option value="ALL">All Companies</option>
              {allCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeZeroQty}
                onChange={(e) => setIncludeZeroQty(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Show 0-qty</span>
            </label>
          </div>
        </div>

        {/* Table */}
        {stockBatches.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CalendarClock className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-700">
              No stock batches loaded yet
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Import or add batch-wise stock (with Expiry Dates) from Distribution Reports or Purchases &amp; GRN. As soon as any batch approaches expiry, reminders will appear here and in the top bar automatically.
            </p>
            {onOpenInventory && (
              <button
                type="button"
                onClick={onOpenInventory}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                <span>Open Inventory</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              {tab === 'attention'
                ? `All Clear — no expired or short-expiry stock within ${alertDays} days`
                : 'No batches match the current filter'}
            </div>
            <p className="text-xs text-slate-500">
              Try increasing the reminder window or switching tabs to view all stock batches.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left">Expiry &amp; Reminder</th>
                  <th className="px-3 py-2.5 text-left">Company</th>
                  <th className="px-3 py-2.5 text-left">Item</th>
                  <th className="px-3 py-2.5 text-left">Batch</th>
                  <th className="px-3 py-2.5 text-right">Qty / Bonus</th>
                  <th className="px-3 py-2.5 text-right">Rate</th>
                  <th className="px-3 py-2.5 text-right">Stock Value</th>
                  <th className="px-3 py-2.5 text-left">Recommended Action</th>
                  {onOpenExpiryOffers && (
                    <th className="px-3 py-2.5 text-right print:hidden">Quick Action</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => {
                  const action = suggestedAction(row.status);
                  return (
                    <tr
                      key={row.batch.id}
                      className={
                        row.status === 'expired'
                          ? 'bg-rose-50/40 hover:bg-rose-50/70'
                          : row.status === 'critical'
                            ? 'bg-orange-50/30 hover:bg-orange-50/60'
                            : 'hover:bg-slate-50'
                      }
                    >
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900">
                          {row.expiryMonth || row.rawExpiry || '—'}
                        </div>
                        <span
                          className={`inline-block mt-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold border rounded ${daysBadgeClass(row.status)}`}
                        >
                          {formatDaysLeftLabel(row.daysLeft)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                        {row.company}
                      </td>
                      <td className="px-3 py-2.5 min-w-[200px]">
                        <div className="font-semibold text-slate-900">{row.prodName}</div>
                        <div className="font-mono text-[10px] text-slate-500">{row.prodCode}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {row.batchCode}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-slate-900">{row.units.toLocaleString()}</span>
                        {row.bonus > 0 && (
                          <span className="text-emerald-700 ml-1">+{row.bonus}B</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatMoney(row.rate, currency)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatMoney(row.stockValue, currency)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-semibold border rounded ${action.className}`}
                        >
                          {action.label}
                        </span>
                      </td>
                      {onOpenExpiryOffers && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap print:hidden">
                          {row.status === 'expired' || row.status === 'critical' || row.status === 'short' ? (
                            <button
                              type="button"
                              onClick={onOpenExpiryOffers}
                              className="text-[11px] font-semibold text-blue-700 hover:underline"
                            >
                              Offer →
                            </button>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                <tr>
                  <td colSpan={6} className="px-4 py-2.5 text-right text-slate-600">
                    Showing {filteredRows.length} batches · Total Value:
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                    {formatMoney(filteredTotalValue, currency)}
                  </td>
                  <td colSpan={onOpenExpiryOffers ? 2 : 1} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
