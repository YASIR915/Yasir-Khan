import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  PackageMinus,
  Printer,
  Search,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import type { CurrencyCode, DistributionSale, Product, StockBatch } from '../../types/erp';
import {
  REORDER_COVER_PRESETS,
  REORDER_LOOKBACK_PRESETS,
  ReorderStatus,
  ReorderSuggestionRow,
  computeReorderSuggestions,
  loadReorderPrefs,
  saveReorderPrefs,
} from '../../lib/reorderPlanner';
import { formatMoney } from '../../lib/rbac';

type ReorderTab = 'reorder' | 'out_of_stock' | 'critical' | 'low' | 'dead_stock' | 'healthy' | 'all';

interface ReorderPlannerViewProps {
  currency: CurrencyCode;
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  onOpenProcurement?: () => void;
}

function csvCell(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function statusMeta(status: ReorderStatus): { label: string; className: string } {
  switch (status) {
    case 'out_of_stock':
      return { label: 'Out of Stock', className: 'bg-rose-100 text-rose-800 border-rose-200' };
    case 'critical':
      return { label: 'Critical (≤7d)', className: 'bg-orange-100 text-orange-800 border-orange-200' };
    case 'low':
      return { label: 'Low Cover', className: 'bg-amber-100 text-amber-800 border-amber-200' };
    case 'dead_stock':
      return { label: 'No Sales (Dead)', className: 'bg-slate-200 text-slate-700 border-slate-300' };
    default:
      return { label: 'Healthy', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
}

export function ReorderPlannerView({
  currency,
  products,
  stockBatches,
  distributionSales,
  onOpenProcurement,
}: ReorderPlannerViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const initialPrefs = useMemo(() => loadReorderPrefs(), []);
  const [lookbackDays, setLookbackDays] = useState(initialPrefs.lookbackDays);
  const [targetCoverDays, setTargetCoverDays] = useState(initialPrefs.targetCoverDays);
  const [tab, setTab] = useState<ReorderTab>('reorder');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const summary = useMemo(
    () =>
      computeReorderSuggestions(products, stockBatches, distributionSales, todayIso, {
        lookbackDays,
        targetCoverDays,
      }),
    [products, stockBatches, distributionSales, todayIso, lookbackDays, targetCoverDays]
  );

  const companies = useMemo(() => {
    const s = new Set<string>();
    for (const r of summary.rows) s.add(r.company);
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [summary.rows]);

  const filteredRows = useMemo(() => {
    let base: ReorderSuggestionRow[];
    switch (tab) {
      case 'out_of_stock':
        base = summary.outOfStock;
        break;
      case 'critical':
        base = summary.critical;
        break;
      case 'low':
        base = summary.low;
        break;
      case 'dead_stock':
        base = summary.deadStock;
        break;
      case 'healthy':
        base = summary.healthy;
        break;
      case 'all':
        base = summary.rows;
        break;
      case 'reorder':
      default:
        base = [...summary.outOfStock, ...summary.critical, ...summary.low];
        break;
    }
    const q = searchQuery.trim().toLowerCase();
    return base.filter((r) => {
      if (companyFilter !== 'ALL' && r.company !== companyFilter) return false;
      if (!q) return true;
      return `${r.company} ${r.prodCode} ${r.prodName}`.toLowerCase().includes(q);
    });
  }, [summary, tab, companyFilter, searchQuery]);

  const filteredEstValue = useMemo(
    () => filteredRows.reduce((sum, r) => sum + r.estOrderValue, 0),
    [filteredRows]
  );

  const handleExportCsv = () => {
    const headers = [
      'Status',
      'Company',
      'Item Code',
      'Item Name',
      'Current Stock',
      'Current Bonus',
      `Sold (${lookbackDays}d)`,
      'Avg Monthly Sales',
      'Days Cover',
      'Suggested Order Qty',
      'Est Unit Cost',
      'Est Order Value',
    ];
    const lines = [headers.join(',')];
    for (const r of filteredRows) {
      lines.push(
        [
          csvCell(statusMeta(r.status).label),
          csvCell(r.company),
          csvCell(r.prodCode),
          csvCell(r.prodName),
          csvCell(r.currentStock),
          csvCell(r.currentBonus),
          csvCell(r.unitsSoldWindow + r.bonusSoldWindow),
          csvCell(r.avgMonthlySales),
          csvCell(r.daysOfCover ?? ''),
          csvCell(r.suggestedQty),
          csvCell(r.estUnitCost.toFixed(2)),
          csvCell(r.estOrderValue.toFixed(2)),
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reorder-plan-${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: ReorderTab; label: string; count: number; tone: string }> = [
    { id: 'reorder', label: 'Suggested Orders', count: summary.reorderCount, tone: 'text-rose-700' },
    { id: 'out_of_stock', label: 'Out of Stock', count: summary.outOfStock.length, tone: 'text-rose-700' },
    { id: 'critical', label: 'Critical (≤7d)', count: summary.critical.length, tone: 'text-orange-700' },
    { id: 'low', label: 'Low Cover', count: summary.low.length, tone: 'text-amber-700' },
    { id: 'dead_stock', label: 'Dead Stock', count: summary.deadStock.length, tone: 'text-slate-600' },
    { id: 'healthy', label: 'Healthy', count: summary.healthy.length, tone: 'text-emerald-700' },
    { id: 'all', label: 'All Items', count: summary.rows.length, tone: 'text-slate-700' },
  ];

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
            <ShoppingCart className="w-5 h-5 text-blue-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Auto Reorder Suggestions &amp; Purchase Planning
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Calculates exact purchase order quantities using your last <strong>{lookbackDays} days</strong> sales velocity and current closing stock to maintain <strong>{targetCoverDays} days</strong> of cover.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {onOpenProcurement && (
            <button
              type="button"
              onClick={onOpenProcurement}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800"
            >
              <span>Open Purchases &amp; GRN</span>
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

      {/* Lookback & Cover Presets */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700">Sales Speed Window:</span>
          {REORDER_LOOKBACK_PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                setLookbackDays(d);
                saveReorderPrefs(d, targetCoverDays);
              }}
              className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-lg border ${
                lookbackDays === d
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Last {d}d
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700">Target Stock Cover:</span>
          {REORDER_COVER_PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                setTargetCoverDays(d);
                saveReorderPrefs(lookbackDays, d);
              }}
              className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-lg border ${
                targetCoverDays === d
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setTab('out_of_stock')}
          className="text-left bg-white border border-rose-200 rounded-xl p-4 hover:bg-rose-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>Out of Stock</span>
            <PackageMinus className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-rose-700">{summary.outOfStock.length}</div>
          <div className="mt-1 text-[11px] text-rose-600">Selling items at zero balance</div>
        </button>

        <button
          type="button"
          onClick={() => setTab('critical')}
          className="text-left bg-white border border-orange-200 rounded-xl p-4 hover:bg-orange-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-orange-700">
            <span>Critical / Low Cover</span>
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-orange-700">
            {summary.critical.length + summary.low.length}
          </div>
          <div className="mt-1 text-[11px] text-orange-600">
            {summary.critical.length} critical (≤7d) · {summary.low.length} low
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('reorder')}
          className="text-left bg-white border border-blue-200 rounded-xl p-4 hover:bg-blue-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-blue-700">
            <span>Estimated Reorder Budget</span>
            <TrendingUp className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-blue-800 tabular-nums">
            {formatMoney(summary.totalEstimatedValue, currency)}
          </div>
          <div className="mt-1 text-[11px] text-blue-700 font-mono">
            {summary.totalSuggestedUnits.toLocaleString()} suggested units
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('dead_stock')}
          className="text-left bg-white border border-slate-200 rounded-xl p-4 hover:bg-slate-50"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Slow / Dead Stock</span>
            <CheckCircle2 className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-800">{summary.deadStock.length}</div>
          <div className="mt-1 text-[11px] text-slate-500">Zero sales in last {lookbackDays}d</div>
        </button>
      </div>

      {/* Table */}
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
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                    active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                placeholder="Search item or company..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-48"
              />
            </div>
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            >
              <option value="ALL">All Companies</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              {tab === 'reorder'
                ? 'Stock levels look healthy for current sales speed'
                : 'No items match the current filter'}
            </div>
            <p className="text-xs text-slate-500">
              Import recent Distribution Sales &amp; Stock Batches to generate automatic reorder quantities.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left">Status</th>
                  <th className="px-3 py-2.5 text-left">Company</th>
                  <th className="px-3 py-2.5 text-left">Item</th>
                  <th className="px-3 py-2.5 text-right">Stock / Bonus</th>
                  <th className="px-3 py-2.5 text-right">Sold ({lookbackDays}d)</th>
                  <th className="px-3 py-2.5 text-right">Avg / Month</th>
                  <th className="px-3 py-2.5 text-right">Cover Days</th>
                  <th className="px-3 py-2.5 text-right">Suggested Order</th>
                  <th className="px-3 py-2.5 text-right">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((r) => {
                  const meta = statusMeta(r.status);
                  return (
                    <tr
                      key={r.key}
                      className={
                        r.status === 'out_of_stock'
                          ? 'bg-rose-50/40'
                          : r.status === 'critical'
                            ? 'bg-orange-50/30'
                            : 'hover:bg-slate-50'
                      }
                    >
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 text-[10px] font-semibold border rounded ${meta.className}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-700 whitespace-nowrap">{r.company}</td>
                      <td className="px-3 py-2.5 min-w-[200px]">
                        <div className="font-semibold text-slate-900">{r.prodName}</div>
                        <div className="font-mono text-[10px] text-slate-500">{r.prodCode}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {r.currentStock.toLocaleString()}
                        {r.currentBonus > 0 && <span className="text-emerald-700 ml-1">+{r.currentBonus}B</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {(r.unitsSoldWindow + r.bonusSoldWindow).toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {r.avgMonthlySales.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {r.daysOfCover !== null ? (
                          <span
                            className={
                              r.daysOfCover <= 7
                                ? 'text-rose-700 font-bold'
                                : r.daysOfCover < 21
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-emerald-700'
                            }
                          >
                            {r.daysOfCover}d
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-blue-800 whitespace-nowrap">
                        {r.suggestedQty > 0 ? r.suggestedQty.toLocaleString() : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {r.estOrderValue > 0 ? formatMoney(r.estOrderValue, currency) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                <tr>
                  <td colSpan={8} className="px-4 py-2.5 text-right text-slate-600">
                    Showing {filteredRows.length} items · Estimated Purchase Value:
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                    {formatMoney(filteredEstValue, currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
