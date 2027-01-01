import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Copy,
  Search,
} from 'lucide-react';
import {
  buildAllSalesRegister,
  buildAreaSummaryReport,
  buildCompanySummaryReport,
  buildRecoveryActionReport,
  buildSalesmanSummaryReport,
  buildWeeklySummaryReport,
  formatRecoveryReminderText,
  type DevotechReportsInput,
  type RecoveryPriority,
  type SalesmanRating,
} from '../../lib/devotechReportsEngine';

export const fmtPkr = (n: number) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
export const fmtNum = (n: number) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

export type PeriodPreset = 'all' | 'last_7' | 'last_30' | 'this_month' | 'custom';

export function resolvePeriodRange(
  preset: PeriodPreset,
  latestDate: string,
  customFrom: string,
  customTo: string
): [string, string] {
  if (preset === 'all') return ['', ''];
  if (preset === 'custom') return [customFrom, customTo];
  const ref = latestDate || new Date().toISOString().slice(0, 10);
  if (preset === 'this_month') {
    const ym = ref.slice(0, 7);
    return [`${ym}-01`, `${ym}-31`];
  }
  const dt = new Date(`${ref}T00:00:00Z`);
  if (preset === 'last_7') dt.setUTCDate(dt.getUTCDate() - 6);
  else dt.setUTCDate(dt.getUTCDate() - 29);
  return [dt.toISOString().slice(0, 10), ref];
}

export function PeriodFilterBar({
  preset,
  onPresetChange,
  fromDate,
  toDate,
  onFromChange,
  onToChange,
  search,
  onSearchChange,
  searchPlaceholder,
  extra,
}: {
  preset: PeriodPreset;
  onPresetChange: (p: PeriodPreset) => void;
  fromDate: string;
  toDate: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  search?: string;
  onSearchChange?: (v: string) => void;
  searchPlaceholder?: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5 print:hidden">
      <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
        {(
          [
            ['this_month', 'Month'],
            ['last_7', '7 Days'],
            ['all', 'All'],
            ['custom', 'Custom'],
          ] as Array<[PeriodPreset, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onPresetChange(id)}
            className={`px-2.5 py-1.5 ${preset === id ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="flex items-center gap-1.5 text-xs font-mono">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => onFromChange(e.target.value)}
            className="px-2 py-1 border border-slate-300 rounded-lg"
          />
          <span className="text-slate-500">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => onToChange(e.target.value)}
            className="px-2 py-1 border border-slate-300 rounded-lg"
          />
        </div>
      )}
      {onSearchChange !== undefined && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
          <input
            type="text"
            value={search || ''}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder || 'Search...'}
            className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
          />
        </div>
      )}
      {extra}
    </div>
  );
}

function ExtKpi({
  label,
  value,
  sub,
  tone = 'default',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'dark' | 'emerald' | 'rose' | 'amber' | 'blue';
}) {
  const styles: Record<typeof tone, string> = {
    default: 'bg-white border-slate-200 text-slate-900',
    dark: 'bg-slate-900 border-slate-900 text-white',
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-950',
    rose: 'bg-rose-50 border-rose-200 text-rose-950',
    amber: 'bg-amber-50 border-amber-200 text-amber-950',
    blue: 'bg-blue-50 border-blue-200 text-blue-950',
  };
  return (
    <div className={`border rounded-xl p-3 ${styles[tone]}`}>
      <div className="text-[11px] font-semibold opacity-75">{label}</div>
      <div className="text-base font-bold mt-1 tabular-nums truncate">{value}</div>
      {sub && <div className="text-[10px] opacity-70 mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

function ExtTableCard({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-800">{title}</span>
        {right}
      </div>
      <div className="overflow-x-auto max-h-[520px]">{children}</div>
    </section>
  );
}

function ExtEmpty({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className="px-3 py-6 text-center text-xs text-slate-500">
        {text}
      </td>
    </tr>
  );
}

function ExtShowAll({ total, onClick }: { total: number; onClick: () => void }) {
  return (
    <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 text-center print:hidden">
      <button type="button" onClick={onClick} className="text-xs font-semibold text-slate-800 hover:underline">
        Show all {total.toLocaleString()} rows
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Weekly Summary Panel                                                       */
/* -------------------------------------------------------------------------- */
export function WeeklySummaryPanel({
  data,
  fromIso,
  toIso,
  filterBar,
}: {
  data: DevotechReportsInput;
  fromIso: string;
  toIso: string;
  filterBar: React.ReactNode;
}) {
  const report = useMemo(() => buildWeeklySummaryReport(data, fromIso, toIso), [data, fromIso, toIso]);
  return (
    <div className="space-y-4">
      {filterBar}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <ExtKpi label="Total Sales" value={fmtPkr(report.kpis.totalSales)} sub={`${report.kpis.totalWeeks} weeks`} tone="dark" />
        <ExtKpi label="Sales Returns" value={fmtPkr(report.kpis.totalReturns)} sub="Deducted from net" tone="rose" />
        <ExtKpi label="Total Recovery" value={fmtPkr(report.kpis.totalRecovery)} sub={`Collection: ${report.kpis.overallCollectionPct}%`} tone="emerald" />
        <ExtKpi label="Avg Weekly Sales" value={fmtPkr(report.kpis.avgWeeklySales)} sub="Run-rate per week" tone="blue" />
        <ExtKpi label="Best Week" value={report.kpis.bestWeekLabel} sub={fmtPkr(report.kpis.bestWeekSales)} tone="amber" />
        <ExtKpi label="Shortfall Gap" value={fmtPkr(Math.max(0, report.kpis.totalSales - report.kpis.totalReturns - report.kpis.totalRecovery))} sub="Pending collection" />
      </div>

      <ExtTableCard title={`Weekly Sales & Recovery Breakdown (${report.weeks.length} weeks)`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 sticky top-0">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">Week</th>
              <th className="text-left px-2 py-2 font-semibold">Dates</th>
              <th className="text-right px-2 py-2 font-semibold">Inv</th>
              <th className="text-right px-2 py-2 font-semibold">Parties</th>
              <th className="text-right px-2 py-2 font-semibold">Invoiced Sales</th>
              <th className="text-right px-2 py-2 font-semibold">Returns</th>
              <th className="text-right px-2 py-2 font-semibold">After Return</th>
              <th className="text-right px-2 py-2 font-semibold">Recovery</th>
              <th className="text-right px-2 py-2 font-semibold">Col %</th>
              <th className="text-right px-2 py-2 font-semibold">WoW %</th>
              <th className="text-right px-2 py-2 font-semibold">Purchase</th>
              <th className="text-right px-3 py-2 font-semibold">Expense</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {report.weeks.map((w) => (
              <tr key={w.weekKey} className="hover:bg-slate-50">
                <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap">{w.label}</td>
                <td className="px-2 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">{w.rangeLabel}</td>
                <td className="px-2 py-2 text-right">{w.invoices}</td>
                <td className="px-2 py-2 text-right text-slate-600">{w.activeParties}</td>
                <td className="px-2 py-2 text-right font-semibold">{fmtPkr(w.grossSales)}</td>
                <td className="px-2 py-2 text-right text-rose-700">{fmtPkr(w.returnsAmount)}</td>
                <td className="px-2 py-2 text-right font-medium">{fmtPkr(w.afterReturnSales)}</td>
                <td className="px-2 py-2 text-right font-semibold text-emerald-700">{fmtPkr(w.recoveryAmount)}</td>
                <td className={`px-2 py-2 text-right font-semibold ${w.collectionPct >= 90 ? 'text-emerald-700' : w.collectionPct >= 70 ? 'text-amber-700' : 'text-rose-700'}`}>
                  {w.collectionPct}%
                </td>
                <td className="px-2 py-2 text-right">
                  {w.wowSalesPct === null ? (
                    <span className="text-slate-400">-</span>
                  ) : (
                    <span className={`inline-flex items-center gap-0.5 font-semibold ${w.wowSalesPct >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {w.wowSalesPct >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                      {w.wowSalesPct}%
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 text-right text-slate-600">{fmtPkr(w.purchaseAmount)}</td>
                <td className="px-3 py-2 text-right text-slate-600">{fmtPkr(w.expenseAmount)}</td>
              </tr>
            ))}
            {report.weeks.length === 0 && <ExtEmpty cols={12} text="Selected period mein koi weekly data nahi." />}
          </tbody>
        </table>
      </ExtTableCard>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Salesman-wise Summary Panel                                                */
/* -------------------------------------------------------------------------- */
export function SalesmanSummaryPanel({
  data,
  fromIso,
  toIso,
  search,
  filterBar,
}: {
  data: DevotechReportsInput;
  fromIso: string;
  toIso: string;
  search: string;
  filterBar: React.ReactNode;
}) {
  const [ratingFilter, setRatingFilter] = useState<SalesmanRating | 'all'>('all');
  const report = useMemo(() => buildSalesmanSummaryReport(data, fromIso, toIso), [data, fromIso, toIso]);
  const q = search.trim().toLowerCase();
  const filtered = report.rows.filter(
    (r) =>
      (ratingFilter === 'all' || r.rating === ratingFilter) &&
      (!q || r.salesman.toLowerCase().includes(q) || r.topArea.toLowerCase().includes(q))
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex-1">{filterBar}</div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <ExtKpi label="Active Salesmen" value={`${report.kpis.salesmanCount}`} sub={`Top: ${report.kpis.topSalesman}`} />
        <ExtKpi label="Total Net Sales" value={fmtPkr(report.kpis.totalNetSales)} sub="After sales returns" tone="dark" />
        <ExtKpi label="Total Recovery" value={fmtPkr(report.kpis.totalRecovery)} sub={`Top: ${report.kpis.topRecoverySalesman}`} tone="emerald" />
        <ExtKpi label="Collection %" value={`${report.kpis.overallRecoveryPct}%`} sub="Recovery vs Net Sales" tone="blue" />
        <ExtKpi label="Total Shortfall" value={fmtPkr(report.kpis.totalShortfall)} sub="Sales > Recovery gap" tone="rose" />
        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col justify-center print:hidden">
          <label className="text-[11px] font-semibold text-slate-600 mb-1">Rating Filter</label>
          <select
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value as SalesmanRating | 'all')}
            className="px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Ratings</option>
            <option value="Excellent">Excellent (&ge;90%)</option>
            <option value="Good">Good (70–89%)</option>
            <option value="Needs Recovery">Needs Recovery</option>
            <option value="Low Activity">Low Activity</option>
          </select>
        </div>
      </div>

      <ExtTableCard title={`Salesman-wise Sales & Recovery Summary (${filtered.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 sticky top-0">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">Salesman</th>
              <th className="text-left px-2 py-2 font-semibold">Top Area</th>
              <th className="text-right px-2 py-2 font-semibold">Inv</th>
              <th className="text-right px-2 py-2 font-semibold">Parties</th>
              <th className="text-right px-2 py-2 font-semibold">Gross Sales</th>
              <th className="text-right px-2 py-2 font-semibold">Returns</th>
              <th className="text-right px-2 py-2 font-semibold">Net Sales</th>
              <th className="text-right px-2 py-2 font-semibold">Recovery</th>
              <th className="text-right px-2 py-2 font-semibold">Rec %</th>
              <th className="text-right px-2 py-2 font-semibold">Shortfall</th>
              <th className="text-right px-2 py-2 font-semibold">Share</th>
              <th className="text-left px-3 py-2 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {filtered.map((s) => (
              <tr key={s.salesman} className="hover:bg-slate-50">
                <td className="px-3 py-1.5 font-semibold text-slate-900">{s.salesman}</td>
                <td className="px-2 py-1.5 text-[11px] text-slate-500 truncate max-w-[160px]">{s.topArea}</td>
                <td className="px-2 py-1.5 text-right">{s.invoices}</td>
                <td className="px-2 py-1.5 text-right text-slate-600">{s.activeParties}</td>
                <td className="px-2 py-1.5 text-right">{fmtPkr(s.grossSales)}</td>
                <td className="px-2 py-1.5 text-right text-rose-700">{fmtPkr(s.returnsAmount)}</td>
                <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(s.netSales)}</td>
                <td className="px-2 py-1.5 text-right font-semibold text-emerald-700">{fmtPkr(s.recoveryAmount)}</td>
                <td className={`px-2 py-1.5 text-right font-semibold ${s.recoveryPct >= 90 ? 'text-emerald-700' : s.recoveryPct >= 70 ? 'text-amber-700' : 'text-rose-700'}`}>
                  {s.recoveryPct}%
                </td>
                <td className="px-2 py-1.5 text-right font-semibold text-rose-700">{s.shortfall > 0 ? fmtPkr(s.shortfall) : '-'}</td>
                <td className="px-2 py-1.5 text-right text-slate-500">{s.sharePct}%</td>
                <td className="px-3 py-1.5">
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded whitespace-nowrap ${
                      s.rating === 'Excellent'
                        ? 'bg-emerald-100 text-emerald-800'
                        : s.rating === 'Good'
                        ? 'bg-blue-50 text-blue-800'
                        : s.rating === 'Needs Recovery'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {s.rating}
                  </span>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <ExtEmpty cols={12} text="Is filter mein koi salesman nahi mila." />}
          </tbody>
        </table>
      </ExtTableCard>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Area-wise / City-wise Summary Panel                                        */
/* -------------------------------------------------------------------------- */
export function AreaSummaryPanel({
  data,
  fromIso,
  toIso,
  granularity,
  search,
  filterBar,
  showAllRows,
  onShowAll,
}: {
  data: DevotechReportsInput;
  fromIso: string;
  toIso: string;
  granularity: 'area' | 'city';
  search: string;
  filterBar: React.ReactNode;
  showAllRows: boolean;
  onShowAll: () => void;
}) {
  const report = useMemo(() => buildAreaSummaryReport(data, fromIso, toIso, granularity), [data, fromIso, toIso, granularity]);
  const q = search.trim().toLowerCase();
  const filtered = report.rows.filter(
    (r) => !q || r.area.toLowerCase().includes(q) || r.city.toLowerCase().includes(q) || r.topSalesman.toLowerCase().includes(q)
  );
  const shown = showAllRows ? filtered : filtered.slice(0, 150);

  return (
    <div className="space-y-4">
      {filterBar}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <ExtKpi label={granularity === 'city' ? 'Cities Covered' : 'Areas Covered'} value={`${report.kpis.areaCount}`} sub={`Top: ${report.kpis.topAreaName}`} />
        <ExtKpi label="Total Net Sales" value={fmtPkr(report.kpis.totalNetSales)} sub="After sales returns" tone="dark" />
        <ExtKpi label="Period Recovery" value={fmtPkr(report.kpis.totalRecovery)} sub={`Collection: ${report.kpis.overallRecoveryPct}%`} tone="emerald" />
        <ExtKpi label="Total Receivable" value={fmtPkr(report.kpis.totalReceivable)} sub="Current party dues" tone="blue" />
        <ExtKpi label="Stuck (0 Recovery)" value={fmtPkr(report.kpis.totalStuckBalance)} sub={`Top Pending: ${report.kpis.topPendingAreaName}`} tone="rose" />
      </div>

      <ExtTableCard title={`${granularity === 'city' ? 'City-wise' : 'Area-wise'} Sales, Recovery & Stuck Dues (${filtered.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 sticky top-0">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">{granularity === 'city' ? 'City' : 'Area / Route'}</th>
              <th className="text-left px-2 py-2 font-semibold">Top Salesman</th>
              <th className="text-right px-2 py-2 font-semibold">Parties</th>
              <th className="text-right px-2 py-2 font-semibold">Inv</th>
              <th className="text-right px-2 py-2 font-semibold">Net Sales</th>
              <th className="text-right px-2 py-2 font-semibold">Returns</th>
              <th className="text-right px-2 py-2 font-semibold">Recovery</th>
              <th className="text-right px-2 py-2 font-semibold">Rec %</th>
              <th className="text-right px-2 py-2 font-semibold">Receivable</th>
              <th className="text-right px-3 py-2 font-semibold">Stuck Bal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {shown.map((a) => (
              <tr key={a.area} className="hover:bg-slate-50">
                <td className="px-3 py-1.5">
                  <div className="font-semibold text-slate-900">{a.area}</div>
                  {granularity === 'area' && <div className="text-[10px] text-slate-400">{a.sharePct}% share</div>}
                </td>
                <td className="px-2 py-1.5 text-[11px] text-slate-600 truncate max-w-[150px]">{a.topSalesman}</td>
                <td className="px-2 py-1.5 text-right text-slate-600">{a.activeParties}/{a.partyCount}</td>
                <td className="px-2 py-1.5 text-right">{a.invoices}</td>
                <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(a.netSales)}</td>
                <td className="px-2 py-1.5 text-right text-rose-700">{fmtPkr(a.returnsAmount)}</td>
                <td className="px-2 py-1.5 text-right font-semibold text-emerald-700">{fmtPkr(a.recoveryAmount)}</td>
                <td className={`px-2 py-1.5 text-right font-semibold ${a.recoveryPct >= 90 ? 'text-emerald-700' : a.recoveryPct >= 70 ? 'text-amber-700' : 'text-rose-700'}`}>
                  {a.recoveryPct}%
                </td>
                <td className="px-2 py-1.5 text-right font-medium text-blue-800">{fmtPkr(a.receivableBalance)}</td>
                <td className="px-3 py-1.5 text-right font-bold text-rose-700">{a.stuckBalance > 0 ? fmtPkr(a.stuckBalance) : '-'}</td>
              </tr>
            ))}
            {filtered.length === 0 && <ExtEmpty cols={10} text="Is filter mein koi area nahi mila." />}
          </tbody>
        </table>
        {filtered.length > 150 && !showAllRows && <ExtShowAll total={filtered.length} onClick={onShowAll} />}
      </ExtTableCard>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Company-wise Full Summary Panel                                            */
/* -------------------------------------------------------------------------- */
export function CompanySummaryPanel({
  data,
  fromIso,
  toIso,
  latestDate,
  search,
  filterBar,
  showAllRows,
  onShowAll,
  onOpenExpiryForCompany,
}: {
  data: DevotechReportsInput;
  fromIso: string;
  toIso: string;
  latestDate: string;
  search: string;
  filterBar: React.ReactNode;
  showAllRows: boolean;
  onShowAll: () => void;
  onOpenExpiryForCompany: (company: string) => void;
}) {
  const report = useMemo(() => buildCompanySummaryReport(data, fromIso, toIso, latestDate), [data, fromIso, toIso, latestDate]);
  const q = search.trim().toLowerCase();
  const filtered = report.rows.filter((r) => !q || r.company.toLowerCase().includes(q) || r.topProduct.toLowerCase().includes(q));
  const shown = showAllRows ? filtered : filtered.slice(0, 150);

  return (
    <div className="space-y-4">
      {filterBar}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <ExtKpi label="Companies" value={`${report.kpis.companyCount}`} sub="With sales/returns/risk" />
        <ExtKpi label="Net Sales" value={fmtPkr(report.kpis.totalNetSales)} sub="Line-level total" tone="dark" />
        <ExtKpi label="Discounts Given" value={fmtPkr(report.kpis.totalDiscount)} sub="Trade discounts" tone="amber" />
        <ExtKpi label="Bonus Units" value={fmtNum(report.kpis.totalBonus)} sub="Free scheme qty" tone="blue" />
        <ExtKpi label="Returns" value={fmtPkr(report.kpis.totalReturns)} sub="Customer returns" tone="rose" />
        <ExtKpi label="Expiry Risk (<=180d)" value={fmtPkr(report.kpis.totalExpiryRisk)} sub="Click company to view" tone="rose" />
      </div>

      <ExtTableCard title={`Company-wise Complete Summary (${filtered.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 sticky top-0">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">Company</th>
              <th className="text-left px-2 py-2 font-semibold">Top Product</th>
              <th className="text-right px-2 py-2 font-semibold">Parties</th>
              <th className="text-right px-2 py-2 font-semibold">Units+B</th>
              <th className="text-right px-2 py-2 font-semibold">Disc %</th>
              <th className="text-right px-2 py-2 font-semibold">Net Sales</th>
              <th className="text-right px-2 py-2 font-semibold">Returns</th>
              <th className="text-right px-2 py-2 font-semibold">After Return</th>
              <th className="text-right px-2 py-2 font-semibold">Share</th>
              <th className="text-right px-3 py-2 font-semibold">Expiry Risk</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {shown.map((c) => (
              <tr key={c.company} className="hover:bg-slate-50">
                <td className="px-3 py-1.5 font-semibold text-slate-900">{c.company}</td>
                <td className="px-2 py-1.5 text-[11px] text-slate-500 truncate max-w-[180px]">{c.topProduct}</td>
                <td className="px-2 py-1.5 text-right text-slate-600">{c.partiesCovered}</td>
                <td className="px-2 py-1.5 text-right">
                  {fmtNum(c.units)}
                  {c.bonus > 0 && <span className="text-[10px] text-blue-700">+{c.bonus}</span>}
                </td>
                <td className="px-2 py-1.5 text-right text-slate-600">{c.discountPct}%</td>
                <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(c.netSales)}</td>
                <td className="px-2 py-1.5 text-right text-rose-700">{c.returnsAmount > 0 ? fmtPkr(c.returnsAmount) : '-'}</td>
                <td className="px-2 py-1.5 text-right font-semibold text-emerald-800">{fmtPkr(c.afterReturnNet)}</td>
                <td className="px-2 py-1.5 text-right text-slate-500">{c.sharePct}%</td>
                <td className="px-3 py-1.5 text-right">
                  {c.expiryRiskValue > 0 ? (
                    <button
                      type="button"
                      onClick={() => onOpenExpiryForCompany(c.company)}
                      className="font-bold text-rose-700 hover:underline"
                      title="Open Expiry Intimation for this company"
                    >
                      {fmtPkr(c.expiryRiskValue)}
                    </button>
                  ) : (
                    <span className="text-slate-400">-</span>
                  )}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <ExtEmpty cols={10} text="Is filter mein koi company nahi mili." />}
          </tbody>
        </table>
        {filtered.length > 150 && !showAllRows && <ExtShowAll total={filtered.length} onClick={onShowAll} />}
      </ExtTableCard>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Recovery Action & Follow-Up Hub                                            */
/* -------------------------------------------------------------------------- */
export function RecoveryActionPanel({
  companyName,
  data,
  fromIso,
  toIso,
  search,
  filterBar,
  minBalance,
  onMinBalanceChange,
  priorityFilter,
  onPriorityFilterChange,
  showAllRows,
  onShowAll,
  onOpenLedger,
}: {
  companyName: string;
  data: DevotechReportsInput;
  fromIso: string;
  toIso: string;
  search: string;
  filterBar: React.ReactNode;
  minBalance: number;
  onMinBalanceChange: (v: number) => void;
  priorityFilter: RecoveryPriority | 'all';
  onPriorityFilterChange: (p: RecoveryPriority | 'all') => void;
  showAllRows: boolean;
  onShowAll: () => void;
  onOpenLedger: (custCode: string) => void;
}) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const report = useMemo(() => buildRecoveryActionReport(data, fromIso, toIso, minBalance), [data, fromIso, toIso, minBalance]);
  const q = search.trim().toLowerCase();
  const filtered = report.rows.filter(
    (r) =>
      (priorityFilter === 'all' || r.priority === priorityFilter) &&
      (!q ||
        r.custName.toLowerCase().includes(q) ||
        r.custCode.toLowerCase().includes(q) ||
        r.salesmanName.toLowerCase().includes(q) ||
        r.area.toLowerCase().includes(q))
  );
  const shown = showAllRows ? filtered : filtered.slice(0, 150);

  const handleCopyReminder = async (row: (typeof report.rows)[number]) => {
    const text = formatRecoveryReminderText(companyName, row);
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedCode(row.custCode);
    setTimeout(() => setCopiedCode(null), 1800);
  };

  return (
    <div className="space-y-4">
      {filterBar}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 print:hidden">
        <select
          value={priorityFilter}
          onChange={(e) => onPriorityFilterChange(e.target.value as RecoveryPriority | 'all')}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Priorities</option>
          <option value="Critical">Critical (Immediate Visit)</option>
          <option value="High">High (Call / Reminder)</option>
          <option value="Medium">Medium (Partial &lt;40%)</option>
          <option value="Watch">Watch (Routine)</option>
        </select>
        <label className="text-xs text-slate-700 flex items-center gap-1.5">
          Min Pending Balance:
          <input
            type="number"
            value={minBalance}
            onChange={(e) => onMinBalanceChange(Math.max(0, Number(e.target.value) || 0))}
            className="w-24 px-2 py-1 text-xs border border-slate-300 rounded-lg font-mono"
          />
        </label>
        <span className="text-[11px] text-slate-500">
          WhatsApp reminder copy kar ke party ko seedha bhein ya party code par click kar ke Ledger kholein.
        </span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <ExtKpi label="Total Pending Dues" value={fmtPkr(report.kpis.totalPending)} sub={`${report.kpis.partyCount} parties >= ${fmtPkr(minBalance)}`} tone="dark" />
        <ExtKpi label="Critical Priority" value={fmtPkr(report.kpis.criticalAmount)} sub={`${report.kpis.criticalCount} urgent parties`} tone="rose" />
        <ExtKpi label="Zero Recovery Parties" value={fmtPkr(report.kpis.zeroRecoveryAmount)} sub={`${report.kpis.zeroRecoveryCount} parties paid Rs. 0`} tone="amber" />
        <ExtKpi label="Recovered (Period)" value={fmtPkr(report.kpis.periodRecoveredTotal)} sub={`As of ${report.refDate}`} tone="emerald" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ExtTableCard title={`Salesman-wise Pending Recovery (${report.bySalesmanShortfall.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Salesman</th>
                <th className="text-right px-2 py-2 font-semibold">Parties</th>
                <th className="text-right px-2 py-2 font-semibold">0-Rec</th>
                <th className="text-right px-2 py-2 font-semibold">Recovered</th>
                <th className="text-right px-3 py-2 font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {report.bySalesmanShortfall.slice(0, 15).map((s) => (
                <tr key={s.salesman} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 font-medium text-slate-900">{s.salesman}</td>
                  <td className="px-2 py-1.5 text-right">{s.partyCount}</td>
                  <td className="px-2 py-1.5 text-right text-amber-700 font-semibold">{s.zeroRecParties}</td>
                  <td className="px-2 py-1.5 text-right text-emerald-700">{fmtPkr(s.periodRecovery)}</td>
                  <td className="px-3 py-1.5 text-right font-bold text-rose-700">{fmtPkr(s.pendingBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ExtTableCard>

        <ExtTableCard title={`Area-wise Pending Recovery (${report.byAreaPending.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Area / Route</th>
                <th className="text-right px-2 py-2 font-semibold">Parties</th>
                <th className="text-right px-2 py-2 font-semibold">0-Rec</th>
                <th className="text-right px-2 py-2 font-semibold">Recovered</th>
                <th className="text-right px-3 py-2 font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {report.byAreaPending.slice(0, 15).map((a) => (
                <tr key={a.area} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 font-medium text-slate-900">{a.area}</td>
                  <td className="px-2 py-1.5 text-right">{a.partyCount}</td>
                  <td className="px-2 py-1.5 text-right text-amber-700 font-semibold">{a.zeroRecParties}</td>
                  <td className="px-2 py-1.5 text-right text-emerald-700">{fmtPkr(a.periodRecovery)}</td>
                  <td className="px-3 py-1.5 text-right font-bold text-rose-700">{fmtPkr(a.pendingBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ExtTableCard>
      </div>

      <ExtTableCard title={`Priority Recovery Follow-Up Queue (${filtered.length} parties)`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 sticky top-0">
            <tr>
              <th className="text-left px-3 py-2 font-semibold">Priority</th>
              <th className="text-left px-2 py-2 font-semibold">Party</th>
              <th className="text-left px-2 py-2 font-semibold">Area / Salesman</th>
              <th className="text-right px-2 py-2 font-semibold">Pending</th>
              <th className="text-right px-2 py-2 font-semibold">Recovered</th>
              <th className="text-left px-2 py-2 font-semibold">Last Pay</th>
              <th className="text-left px-2 py-2 font-semibold">Suggested Action</th>
              <th className="text-right px-3 py-2 font-semibold print:hidden">Remind</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {shown.map((r) => (
              <tr key={r.custCode} className="hover:bg-slate-50">
                <td className="px-3 py-1.5">
                  <span
                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                      r.priority === 'Critical'
                        ? 'bg-rose-600 text-white'
                        : r.priority === 'High'
                        ? 'bg-amber-100 text-amber-900'
                        : r.priority === 'Medium'
                        ? 'bg-blue-50 text-blue-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {r.priority}
                  </span>
                </td>
                <td className="px-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenLedger(r.custCode)}
                    className="font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left"
                  >
                    {r.custName}
                  </button>
                  <div className="text-[10px] text-slate-500 font-mono">
                    {r.custCode} {r.phone ? `· ${r.phone}` : ''}
                  </div>
                </td>
                <td className="px-2 py-1.5 text-[11px] text-slate-600">
                  <div className="truncate max-w-[160px]">{r.area}</div>
                  <div className="text-[10px] text-slate-400 truncate max-w-[160px]">{r.salesmanName}</div>
                </td>
                <td className="px-2 py-1.5 text-right font-bold text-rose-700">{fmtPkr(r.balance)}</td>
                <td className="px-2 py-1.5 text-right text-emerald-700">
                  {r.periodRecovery > 0 ? fmtPkr(r.periodRecovery) : <span className="text-slate-400">Rs. 0</span>}
                </td>
                <td className="px-2 py-1.5 font-mono text-[11px] text-slate-600">
                  {r.lastRecoveryDate ? `${r.lastRecoveryDate} (${r.daysSinceRecovery ?? 0}d)` : 'None'}
                </td>
                <td className="px-2 py-1.5 text-[11px] text-slate-600 max-w-[200px]">{r.actionNote}</td>
                <td className="px-3 py-1.5 text-right print:hidden">
                  <button
                    type="button"
                    onClick={() => void handleCopyReminder(r)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-[10px] font-semibold"
                  >
                    {copiedCode === r.custCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedCode === r.custCode ? 'Copied' : 'Copy'}</span>
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <ExtEmpty cols={8} text="Is filter mein koi pending recovery party nahi." />}
          </tbody>
        </table>
        {filtered.length > 150 && !showAllRows && <ExtShowAll total={filtered.length} onClick={onShowAll} />}
      </ExtTableCard>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* All Sales Register Panel                                                   */
/* -------------------------------------------------------------------------- */
export function AllSalesRegisterPanel({
  data,
  mode,
  onModeChange,
  fromIso,
  toIso,
  company,
  onCompanyChange,
  salesman,
  onSalesmanChange,
  area,
  onAreaChange,
  search,
  filterBar,
  showAllRows,
  onShowAll,
}: {
  data: DevotechReportsInput;
  mode: 'items' | 'invoices';
  onModeChange: (m: 'items' | 'invoices') => void;
  fromIso: string;
  toIso: string;
  company: string;
  onCompanyChange: (v: string) => void;
  salesman: string;
  onSalesmanChange: (v: string) => void;
  area: string;
  onAreaChange: (v: string) => void;
  search: string;
  filterBar: React.ReactNode;
  showAllRows: boolean;
  onShowAll: () => void;
}) {
  const report = useMemo(
    () => buildAllSalesRegister(data, { mode, fromIso, toIso, company, salesman, area, search }),
    [data, mode, fromIso, toIso, company, salesman, area, search]
  );

  return (
    <div className="space-y-4">
      {filterBar}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5 print:hidden">
        <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
          <button
            type="button"
            onClick={() => onModeChange('invoices')}
            className={`px-3 py-1.5 ${mode === 'invoices' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
          >
            Invoice-wise
          </button>
          <button
            type="button"
            onClick={() => onModeChange('items')}
            className={`px-3 py-1.5 ${mode === 'items' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
          >
            Item-wise (All Lines)
          </button>
        </div>
        {mode === 'items' && (
          <select value={company} onChange={(e) => onCompanyChange(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[190px]">
            <option value="ALL">All Companies</option>
            {report.filterOptions.companies.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        )}
        <select value={salesman} onChange={(e) => onSalesmanChange(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[190px]">
          <option value="ALL">All Salesmen</option>
          {report.filterOptions.salesmen.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select value={area} onChange={(e) => onAreaChange(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[190px]">
          <option value="ALL">All Areas</option>
          {report.filterOptions.areas.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <ExtKpi label={mode === 'items' ? 'Matching Lines' : 'Matching Invoices'} value={report.totals.count.toLocaleString()} sub={`${report.totals.uniqueParties} unique parties`} tone="dark" />
        <ExtKpi label="Total Units" value={fmtNum(report.totals.totalUnits)} sub="Sold qty" />
        <ExtKpi label="Bonus Qty" value={fmtNum(report.totals.totalBonus)} sub="Free scheme units" tone="blue" />
        <ExtKpi label="Total Discount" value={fmtPkr(report.totals.totalDiscount)} sub="Trade discount" tone="amber" />
        <ExtKpi label="Net Sales Value" value={fmtPkr(report.totals.totalNet)} sub="Filtered total" tone="emerald" />
      </div>

      {mode === 'invoices' ? (
        <ExtTableCard title={`All Sales Invoices (${report.invoiceRows.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Date</th>
                <th className="text-left px-2 py-2 font-semibold">Inv #</th>
                <th className="text-left px-2 py-2 font-semibold">Party</th>
                <th className="text-left px-2 py-2 font-semibold">Area</th>
                <th className="text-left px-2 py-2 font-semibold">Salesman</th>
                <th className="text-right px-2 py-2 font-semibold">Items</th>
                <th className="text-right px-2 py-2 font-semibold">Units+B</th>
                <th className="text-right px-3 py-2 font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {(showAllRows ? report.invoiceRows : report.invoiceRows.slice(0, 150)).map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 font-mono text-[11px]">{inv.date}</td>
                  <td className="px-2 py-1.5 font-mono font-semibold">#{inv.invoiceNumber}</td>
                  <td className="px-2 py-1.5 font-medium text-slate-900">{inv.customerName}</td>
                  <td className="px-2 py-1.5 text-[11px] text-slate-500 truncate max-w-[140px]">{inv.area}</td>
                  <td className="px-2 py-1.5 text-[11px] text-slate-600 truncate max-w-[130px]">{inv.salesman}</td>
                  <td className="px-2 py-1.5 text-right">{inv.itemCount}</td>
                  <td className="px-2 py-1.5 text-right">{inv.units}{inv.bonus > 0 ? `+${inv.bonus}` : ''}</td>
                  <td className="px-3 py-1.5 text-right font-semibold">{fmtPkr(inv.totalAmount)}</td>
                </tr>
              ))}
              {report.invoiceRows.length === 0 && <ExtEmpty cols={8} text="Is filter mein koi invoice nahi." />}
            </tbody>
          </table>
          {report.invoiceRows.length > 150 && !showAllRows && <ExtShowAll total={report.invoiceRows.length} onClick={onShowAll} />}
        </ExtTableCard>
      ) : (
        <ExtTableCard title={`All Sales Line Items (${report.itemRows.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Date</th>
                <th className="text-left px-2 py-2 font-semibold">Inv #</th>
                <th className="text-left px-2 py-2 font-semibold">Company</th>
                <th className="text-left px-2 py-2 font-semibold">Product</th>
                <th className="text-left px-2 py-2 font-semibold">Party</th>
                <th className="text-left px-2 py-2 font-semibold">Salesman</th>
                <th className="text-right px-2 py-2 font-semibold">Qty+B</th>
                <th className="text-right px-2 py-2 font-semibold">Rate</th>
                <th className="text-right px-2 py-2 font-semibold">Disc</th>
                <th className="text-right px-3 py-2 font-semibold">Net Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {(showAllRows ? report.itemRows : report.itemRows.slice(0, 150)).map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 font-mono text-[11px]">{r.date}</td>
                  <td className="px-2 py-1.5 font-mono text-slate-600">#{r.invoiceNo}</td>
                  <td className="px-2 py-1.5 text-[11px] text-slate-500 truncate max-w-[120px]">{r.company}</td>
                  <td className="px-2 py-1.5 font-medium text-slate-900 truncate max-w-[180px]">{r.prodName}</td>
                  <td className="px-2 py-1.5 text-[11px] text-slate-700 truncate max-w-[140px]">{r.custName}</td>
                  <td className="px-2 py-1.5 text-[11px] text-slate-500 truncate max-w-[120px]">{r.salesman}</td>
                  <td className="px-2 py-1.5 text-right">{r.units}{r.bonus > 0 ? `+${r.bonus}` : ''}</td>
                  <td className="px-2 py-1.5 text-right text-slate-500">{fmtNum(r.rate)}</td>
                  <td className="px-2 py-1.5 text-right text-amber-700">{r.discount > 0 ? fmtPkr(r.discount) : '-'}</td>
                  <td className="px-3 py-1.5 text-right font-semibold">{fmtPkr(r.netValue)}</td>
                </tr>
              ))}
              {report.itemRows.length === 0 && <ExtEmpty cols={10} text="Is filter mein koi sales line nahi." />}
            </tbody>
          </table>
          {report.itemRows.length > 150 && !showAllRows && <ExtShowAll total={report.itemRows.length} onClick={onShowAll} />}
        </ExtTableCard>
      )}
    </div>
  );
}
