import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  FileSpreadsheet,
  MessageCircle,
  RefreshCw,
  TrendingDown,
  X,
} from 'lucide-react';
import {
  CashBookEntry,
  CurrencyCode,
  Customer,
  CustomerTarget,
  DistributionSale,
  Expense,
  Investment,
  Invoice,
  ItemNetRate,
  ModuleId,
  Product,
  PurchaseOrder,
  RecoveryVoucher,
  StockBatch,
  UserRole,
  Vendor,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import { getLocalDateKey } from '../../lib/erpService';
import type { ExpiryAlertSummary } from '../../lib/expiryAlerts';
import {
  buildDailyExecutiveSummary,
  buildOwnerSummaryWhatsAppMessage,
} from '../../lib/accountingControlsEngine';
import { createReportPdfFile } from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';

interface DashboardViewProps {
  role: UserRole;
  erpName?: string;
  companyName?: string;
  currency: CurrencyCode;
  loading: boolean;
  seeding: boolean;
  loadingDistribution: boolean;
  customers: Customer[];
  vendors: Vendor[];
  products: Product[];
  invoices: Invoice[];
  purchaseOrders: PurchaseOrder[];
  expenses: Expense[];
  distributionSales: DistributionSale[];
  stockBatches: StockBatch[];
  customerTargets: CustomerTarget[];
  itemRates: ItemNetRate[];
  investments: Investment[];
  cashBookEntries: CashBookEntry[];
  recoveryVouchers?: RecoveryVoucher[];
  onNavigate: (module: ModuleId) => void;
  onSeedData: () => Promise<void>;
  onLoadDistributionSample: () => Promise<void>;
  onRefresh: () => Promise<void>;
  expiryAlertSummary?: ExpiryAlertSummary;
  expiryBannerSnoozed?: boolean;
  onSnoozeExpiryBanner?: () => void;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function DashboardView({
  role,
  erpName = 'Atlas ERP',
  companyName,
  currency,
  loading,
  seeding,
  loadingDistribution,
  customers,
  vendors,
  products,
  invoices,
  purchaseOrders,
  expenses,
  distributionSales,
  stockBatches,
  customerTargets,
  itemRates,
  investments,
  cashBookEntries,
  recoveryVouchers = [],
  onNavigate,
  onSeedData,
  onLoadDistributionSample,
  onRefresh,
  expiryAlertSummary,
  expiryBannerSnoozed = false,
  onSnoozeExpiryBanner,
}: DashboardViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const todayStr = getLocalDateKey();
  const currentMonthKey = todayStr.slice(0, 7);
  const currentYearStr = todayStr.slice(0, 4);

  const [salesSubView, setSalesSubView] = useState<'current_month' | 'yearly'>('current_month');
  const [selectedYear, setSelectedYear] = useState(currentYearStr);
  const [summaryDate, setSummaryDate] = useState(todayStr);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const ownerSummary = useMemo(
    () =>
      buildDailyExecutiveSummary({
        dateStr: summaryDate,
        invoices,
        distributionSales,
        cashBookEntries,
        recoveryVouchers,
        expenses,
        products,
      }),
    [summaryDate, invoices, distributionSales, cashBookEntries, recoveryVouchers, expenses, products]
  );

  const handleCopyOwnerSummary = async () => {
    const msg = buildOwnerSummaryWhatsAppMessage({
      companyName: companyName || erpName,
      currency,
      summary: ownerSummary,
    });
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Fallback ignored in restricted frames
    }
  };

  const handleShareOwnerSummary = () => {
    const labelName = companyName || erpName;
    const msg = buildOwnerSummaryWhatsAppMessage({
      companyName: labelName,
      currency,
      summary: ownerSummary,
    });
    const title = `Daily Executive Summary (${ownerSummary.date})`;
    const subtitle = `Total Sale: ${formatMoney(ownerSummary.totalSales, currency)} · Net Cash: ${formatMoney(ownerSummary.netCashInHand, currency)}`;
    const headers = ['Metric', `Amount / Count (${currency})`];
    const rows: (string | number)[][] = [
      ['Total Bills', ownerSummary.invoiceCount],
      ['Total Sale', Math.round(ownerSummary.totalSales)],
      ['Cash Sale', Math.round(ownerSummary.cashSales)],
      ['Credit Sale', Math.round(ownerSummary.creditSales)],
      ['Recovery Received', Math.round(ownerSummary.recoveryTotal)],
      ['Expenses', Math.round(ownerSummary.expensesTotal)],
      ['Returns', Math.round(ownerSummary.returnsTotal)],
      ['Cash In (Today)', Math.round(ownerSummary.cashIn)],
      ['Cash Out (Today)', Math.round(ownerSummary.cashOut)],
      ['Net Cash in Hand', Math.round(ownerSummary.netCashInHand)],
      ['Low Stock Items', ownerSummary.lowStockCount],
    ];
    openWhatsAppPdf({
      title,
      subtitle,
      defaultMessage: msg,
      buildFile: () =>
        createReportPdfFile(
          `owner_daily_summary_${ownerSummary.date}`,
          labelName,
          title,
          subtitle,
          headers,
          rows
        ),
    });
  };
  const paidRevenue = invoices
    .filter((i) => i.status === 'paid')
    .reduce((sum, i) => sum + i.totalAmount, 0);
  const openReceivables = invoices
    .filter((i) => i.status === 'issued' || i.status === 'overdue')
    .reduce((sum, i) => sum + i.totalAmount, 0);
  const inventoryValue = products.reduce((sum, p) => sum + p.stockQty * p.costPrice, 0);
  const lowStockProducts = products.filter((p) => p.status === 'active' && p.stockQty <= p.reorderLevel);

  const pendingPOs = purchaseOrders.filter((p) => p.status === 'pending_approval');
  const pendingExpenses = expenses.filter((e) => e.status === 'pending');

  // Distribution Sales Metrics (PKR)
  const distSummary = useMemo(() => {
    let netSales = 0;
    let totalUnits = 0;
    let totalBonus = 0;
    const customerTotals = new Map<string, { custCode: string; custName: string; area: string; netValue: number }>();
    const rateMap = new Map<string, number>();
    itemRates.forEach((r) => rateMap.set(r.prodCode, r.netCostRate));

    let ratedSales = 0;
    let ratedCogs = 0;

    distributionSales.forEach((s) => {
      netSales += s.netValue;
      totalUnits += s.unit;
      totalBonus += s.bonus;
      const prev = customerTotals.get(s.custCode) || {
        custCode: s.custCode,
        custName: s.custName,
        area: s.custAdd1,
        netValue: 0,
      };
      prev.netValue += s.netValue;
      customerTotals.set(s.custCode, prev);

      const rate = rateMap.get(s.prodCode);
      if (rate && rate > 0) {
        ratedSales += s.netValue;
        ratedCogs += (s.unit + s.bonus) * rate;
      }
    });

    const topCustomers = Array.from(customerTotals.values())
      .sort((a, b) => b.netValue - a.netValue)
      .slice(0, 6);

    const stockValuation = stockBatches.reduce((sum, b) => sum + b.closingUnits * b.batchPrice, 0);

    // Month-over-month customer drops
    const months = Array.from(new Set(distributionSales.map((s) => s.monthKey).filter(Boolean))).sort();
    const latestMonth = months[months.length - 1] || '';
    const prevMonth = months[months.length - 2] || '';
    const dropAlerts: Array<{ custCode: string; custName: string; prev: number; curr: number; delta: number; dropPct: number }> = [];

    if (latestMonth && prevMonth) {
      const mMap = new Map<string, { custCode: string; custName: string; prev: number; curr: number }>();
      distributionSales.forEach((s) => {
        const entry = mMap.get(s.custCode) || { custCode: s.custCode, custName: s.custName, prev: 0, curr: 0 };
        if (s.monthKey === prevMonth) entry.prev += s.netValue;
        if (s.monthKey === latestMonth) entry.curr += s.netValue;
        mMap.set(s.custCode, entry);
      });
      mMap.forEach((v) => {
        if (v.prev > 0 && v.curr < v.prev) {
          const delta = v.curr - v.prev;
          const dropPct = (delta / v.prev) * 100;
          dropAlerts.push({ ...v, delta, dropPct });
        }
      });
      dropAlerts.sort((a, b) => a.delta - b.delta);
    }

    return {
      netSales,
      totalUnits,
      totalBonus,
      topCustomers,
      stockValuation,
      ratedProfit: ratedSales - ratedCogs,
      hasRatedItems: ratedSales > 0,
      latestMonth,
      prevMonth,
      dropAlerts,
      customerTotals,
    };
  }, [distributionSales, stockBatches, itemRates]);

  // Customer PKR Target Highlights (filtered by target companies when configured)
  const targetHighlights = useMemo(() => {
    return customerTargets
      .map((t) => {
        const comps = (t.companies || []).map((c) => c.toUpperCase());
        const actual = distributionSales
          .filter((s) => {
            if (s.custCode !== t.custCode) return false;
            if (comps.length === 0) return true;
            return comps.includes((s.company || 'LISKO').toUpperCase());
          })
          .reduce((sum, s) => sum + s.netValue, 0);
        const pct = t.targetAmount > 0 ? (actual / t.targetAmount) * 100 : 0;
        return { ...t, actual, pct };
      })
      .sort((a, b) => b.targetAmount - a.targetAmount)
      .slice(0, 4);
  }, [customerTargets, distributionSales]);

  // Current Month Sales & Yearly Sales Breakdown
  const salesPeriods = useMemo(() => {
    const yearsSet = new Set<string>([currentYearStr]);
    distributionSales.forEach((s) => {
      const y = (s.monthKey || s.isoDate || '').slice(0, 4);
      if (/^\d{4}$/.test(y)) yearsSet.add(y);
    });
    invoices.forEach((inv) => {
      const y = (inv.issueDate || '').slice(0, 4);
      if (/^\d{4}$/.test(y)) yearsSet.add(y);
    });
    const years = Array.from(yearsSet).sort().reverse();
    const activeYear = yearsSet.has(selectedYear) ? selectedYear : years[0] || currentYearStr;

    const curMonthDist = distributionSales.filter((s) => s.monthKey === currentMonthKey);
    const curMonthSales = curMonthDist.reduce((sum, s) => sum + s.netValue, 0);
    const curMonthUnits = curMonthDist.reduce((sum, s) => sum + s.unit, 0);
    const curMonthBonus = curMonthDist.reduce((sum, s) => sum + s.bonus, 0);
    const curMonthInvoices = invoices
      .filter((i) => i.status !== 'void' && (i.issueDate || '').startsWith(currentMonthKey))
      .reduce((sum, i) => sum + i.totalAmount, 0);

    const monthlyRows = MONTH_NAMES.map((label, idx) => {
      const mm = String(idx + 1).padStart(2, '0');
      const mKey = `${activeYear}-${mm}`;
      const rows = distributionSales.filter((s) => s.monthKey === mKey);
      const distVal = rows.reduce((sum, s) => sum + s.netValue, 0);
      const units = rows.reduce((sum, s) => sum + s.unit, 0);
      const bonus = rows.reduce((sum, s) => sum + s.bonus, 0);
      const invVal = invoices
        .filter((i) => i.status !== 'void' && (i.issueDate || '').startsWith(mKey))
        .reduce((sum, i) => sum + i.totalAmount, 0);
      return {
        monthKey: mKey,
        label,
        distVal,
        invVal,
        combinedVal: distVal > 0 ? distVal : invVal,
        units,
        bonus,
      };
    });

    const yearlyDistSales = monthlyRows.reduce((s, r) => s + r.distVal, 0);
    const yearlyInvSales = monthlyRows.reduce((s, r) => s + r.invVal, 0);
    const yearlyUnits = monthlyRows.reduce((s, r) => s + r.units, 0);
    const yearlyBonus = monthlyRows.reduce((s, r) => s + r.bonus, 0);
    const maxMonthlyVal = Math.max(...monthlyRows.map((r) => r.combinedVal), 1);

    return {
      years,
      activeYear,
      curMonthSales,
      curMonthUnits,
      curMonthBonus,
      curMonthInvoices,
      monthlyRows,
      yearlyDistSales,
      yearlyInvSales,
      yearlyUnits,
      yearlyBonus,
      maxMonthlyVal,
    };
  }, [distributionSales, invoices, currentMonthKey, currentYearStr, selectedYear]);

  // Cash Book & Doctor Investments summary
  const cashBookBalance = useMemo(() => {
    return cashBookEntries.reduce((bal, e) => bal + (e.type === 'in' ? e.amount : -e.amount), 0);
  }, [cashBookEntries]);

  const totalDoctorInvested = useMemo(() => {
    return investments.reduce((sum, inv) => sum + inv.investedAmount, 0);
  }, [investments]);

  const isEmptyDistribution = !loading && distributionSales.length === 0;
  const isEmptyWorkspace =
    !loading &&
    customers.length === 0 &&
    vendors.length === 0 &&
    products.length === 0 &&
    invoices.length === 0 &&
    distributionSales.length === 0;

  const maxCustVal = Math.max(...distSummary.topCustomers.map((c) => c.netValue), 1);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="bg-white border border-slate-200 rounded-xl p-5 h-28 animate-pulse">
              <div className="h-3 w-24 bg-slate-200 rounded mb-4" />
              <div className="h-6 w-32 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 h-72 animate-pulse" />
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 h-72 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Owner Daily Executive Summary (#7) */}
      {rbac.canViewProfit(role) && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Owner Daily Executive Summary
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Single-glance daily snapshot: Sales, Cash vs Credit, Recovery, Expenses, Net Cash in Hand, Returns &amp; Low Stock.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={summaryDate}
                onChange={(e) => setSummaryDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
              <button
                type="button"
                onClick={handleCopyOwnerSummary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedSummary ? 'Copied!' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleShareOwnerSummary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp Owner Report</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-slate-500">Total Sale</div>
              <div className="mt-1 font-mono font-bold text-slate-900">{formatMoney(ownerSummary.totalSales, currency)}</div>
              <div className="text-[10px] text-slate-500">{ownerSummary.invoiceCount} bill(s)</div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
              <div className="text-emerald-800">Cash Sale</div>
              <div className="mt-1 font-mono font-bold text-emerald-900">{formatMoney(ownerSummary.cashSales, currency)}</div>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2.5">
              <div className="text-blue-800">Credit Sale</div>
              <div className="mt-1 font-mono font-bold text-blue-900">{formatMoney(ownerSummary.creditSales, currency)}</div>
            </div>
            <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-2.5">
              <div className="text-teal-800">Recovery</div>
              <div className="mt-1 font-mono font-bold text-teal-900">{formatMoney(ownerSummary.recoveryTotal, currency)}</div>
            </div>
            <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-2.5">
              <div className="text-rose-800">Expenses</div>
              <div className="mt-1 font-mono font-bold text-rose-900">{formatMoney(ownerSummary.expensesTotal, currency)}</div>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
              <div className="text-amber-800">Returns</div>
              <div className="mt-1 font-mono font-bold text-amber-900">{formatMoney(ownerSummary.returnsTotal, currency)}</div>
            </div>
            <div className="rounded-lg border border-slate-300 bg-slate-900 text-white p-2.5">
              <div className="text-slate-300">Net Cash in Hand</div>
              <div className="mt-1 font-mono font-bold">{formatMoney(ownerSummary.netCashInHand, currency)}</div>
              <div className="text-[10px] text-slate-300">Low Stock: {ownerSummary.lowStockCount}</div>
            </div>
          </div>
        </section>
      )}

      {/* Onboarding / Quick Distribution Sample Loader */}
      {(isEmptyWorkspace || isEmptyDistribution) && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {isEmptyWorkspace
                ? `Your ${erpName} ledger is ready`
                : 'Load Distribution Sales & Stock Files'}
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Import your Excel, CSV, or PDF Sales & Stock sheets to auto-fill customers, monthly graphs, drop alerts, and PKR targets—or load the attached sample CSVs in one click.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {rbac.canImportData(role) && (
              <button
                type="button"
                onClick={onLoadDistributionSample}
                disabled={loadingDistribution || seeding}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>{loadingDistribution ? 'Importing CSVs...' : 'Load Sample Sales & Stock CSVs'}</span>
              </button>
            )}
            {isEmptyWorkspace && rbac.isManagerOrAdmin(role) && (
              <button
                type="button"
                onClick={onSeedData}
                disabled={seeding || loadingDistribution}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Database className="w-4 h-4" />
                <span>{seeding ? 'Loading...' : 'Seed General ERP'}</span>
              </button>
            )}
            {!rbac.isManagerOrAdmin(role) && (
              <button
                type="button"
                onClick={() => onNavigate('distribution')}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>Open Distribution Reports</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>
      )}

      {expiryAlertSummary && expiryAlertSummary.attentionCount > 0 && !expiryBannerSnoozed && (
        <section
          className={`rounded-xl border p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
            expiryAlertSummary.expired.length > 0
              ? 'bg-rose-50 border-rose-200 text-rose-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                expiryAlertSummary.expired.length > 0 ? 'text-rose-600' : 'text-amber-600'
              }`}
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold">
                Expiry Reminder:{' '}
                {expiryAlertSummary.expired.length > 0 && (
                  <span className="text-rose-700">{expiryAlertSummary.expired.length} Expired</span>
                )}
                {expiryAlertSummary.expired.length > 0 &&
                  expiryAlertSummary.critical.length + expiryAlertSummary.short.length > 0 &&
                  ' · '}
                {expiryAlertSummary.critical.length > 0 && (
                  <span className="text-orange-700">{expiryAlertSummary.critical.length} Critical (≤30d)</span>
                )}
                {expiryAlertSummary.critical.length > 0 && expiryAlertSummary.short.length > 0 && ' · '}
                {expiryAlertSummary.short.length > 0 && (
                  <span className="text-amber-800">
                    {expiryAlertSummary.short.length} Short Expiry (≤{expiryAlertSummary.alertDays}d)
                  </span>
                )}
              </div>
              <div className="text-[11px] opacity-85 mt-0.5">
                Stock value at risk:{' '}
                <strong className="font-mono">{formatMoney(expiryAlertSummary.valueAtRisk, currency)}</strong>
                {expiryAlertSummary.expired[0] && (
                  <span>
                    {' '}· Urgent: <strong>{expiryAlertSummary.expired[0].prodName}</strong> ({expiryAlertSummary.expired[0].expiryMonth})
                  </span>
                )}
                {!expiryAlertSummary.expired[0] && (expiryAlertSummary.critical[0] || expiryAlertSummary.short[0]) && (
                  <span>
                    {' '}· Next:{' '}
                    <strong>{(expiryAlertSummary.critical[0] || expiryAlertSummary.short[0]).prodName}</strong> (
                    {(expiryAlertSummary.critical[0] || expiryAlertSummary.short[0]).expiryMonth})
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('short_expiry')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg text-white ${
                expiryAlertSummary.expired.length > 0
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              Open Alerts →
            </button>
            <button
              type="button"
              onClick={() => onNavigate('expiry_offers')}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 text-slate-800 hover:bg-slate-50"
            >
              Expiry Offers
            </button>
            {onSnoozeExpiryBanner && (
              <button
                type="button"
                onClick={onSnoozeExpiryBanner}
                title="Hide banner for today"
                className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-black/5"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Current Month Sales ({currentMonthKey})
            </span>
            <button
              type="button"
              onClick={() =>
                setSalesSubView((v) => (v === 'current_month' ? 'yearly' : 'current_month'))
              }
              className="text-[11px] font-medium text-blue-700 hover:underline"
            >
              {salesSubView === 'yearly' ? 'Current Month' : 'Yearly Sales →'}
            </button>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(
              salesPeriods.curMonthSales > 0
                ? salesPeriods.curMonthSales
                : salesPeriods.curMonthInvoices > 0
                  ? salesPeriods.curMonthInvoices
                  : distSummary.netSales > 0
                    ? distSummary.netSales
                    : paidRevenue,
              'PKR'
            )}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {salesPeriods.curMonthSales > 0
              ? `${salesPeriods.curMonthUnits.toLocaleString()} units + ${salesPeriods.curMonthBonus.toLocaleString()} bonus this month`
              : distributionSales.length > 0
                ? `All uploaded (${distSummary.latestMonth || '—'}): ${formatMoney(distSummary.netSales, 'PKR')}`
                : `${invoices.filter((i) => i.status === 'paid').length} paid invoices`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            {rbac.canViewProfit(role) && distSummary.hasRatedItems
              ? 'Bonus-Adjusted Net Profit'
              : 'Open Receivables'}
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {rbac.canViewProfit(role) && distSummary.hasRatedItems
              ? formatMoney(distSummary.ratedProfit, 'PKR')
              : formatMoney(openReceivables, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {rbac.canViewProfit(role) && distSummary.hasRatedItems
              ? 'Includes cost of bonus packs issued'
              : `${invoices.filter((i) => i.status === 'issued' || i.status === 'overdue').length} awaiting settlement`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Closing Stock Valuation</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(
              distSummary.stockValuation > 0 ? distSummary.stockValuation : inventoryValue,
              stockBatches.length > 0 ? 'PKR' : currency
            )}
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5">
            {stockBatches.length > 0 ? (
              <span>{stockBatches.length} active batches · {products.length} catalog SKUs</span>
            ) : lowStockProducts.length > 0 ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="text-amber-700 font-medium">{lowStockProducts.length} low-stock SKUs</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-green-600 shrink-0" />
                <span>{products.length} active SKUs nominal</span>
              </>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Cash Book Net Balance</div>
          <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${cashBookBalance >= 0 ? 'text-slate-900' : 'text-red-700'}`}>
            {formatMoney(cashBookBalance, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center justify-between gap-2">
            <span>Doctors Invested: {formatMoney(totalDoctorInvested, 'PKR')}</span>
            <button
              type="button"
              onClick={() => onNavigate('cashbook')}
              className="text-blue-700 hover:underline font-medium shrink-0"
            >
              Cash Book →
            </button>
          </div>
        </div>
      </section>

      {/* Sales Overview Sub-Menu: Current Month Sales vs Yearly Sales */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-slate-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Sales Analytics Sub-Menu ({salesSubView === 'current_month' ? `Current Month · ${currentMonthKey}` : `Yearly Sales · ${salesPeriods.activeYear}`})
              </h2>
              <p className="text-xs text-slate-500">
                Switch between Current Month Sales and full 12-month Yearly Sales performance.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSalesSubView('current_month')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                salesSubView === 'current_month'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Current Month Sales
            </button>
            <button
              type="button"
              onClick={() => setSalesSubView('yearly')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                salesSubView === 'yearly'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Yearly Sales
            </button>

            {salesSubView === 'yearly' && (
              <select
                value={salesPeriods.activeYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                aria-label="Select year"
                className="px-3 py-1.5 text-xs font-mono font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                {salesPeriods.years.map((yr) => (
                  <option key={yr} value={yr}>
                    Year {yr}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {salesSubView === 'current_month' ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-xs text-slate-500">Current Month Distribution ({currentMonthKey})</div>
              <div className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {formatMoney(salesPeriods.curMonthSales, 'PKR')}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {salesPeriods.curMonthUnits.toLocaleString()} units + {salesPeriods.curMonthBonus.toLocaleString()} bonus
              </div>
            </div>
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-xs text-slate-500">Current Month Invoices ({currentMonthKey})</div>
              <div className="font-mono text-xl font-semibold text-blue-700 tabular-nums mt-1">
                {formatMoney(salesPeriods.curMonthInvoices, 'PKR')}
              </div>
              <div className="text-xs text-slate-500 mt-1">Issued &amp; paid ERP invoices</div>
            </div>
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col justify-between">
              <div className="text-xs text-slate-500">Quick Reports</div>
              <div className="flex flex-wrap gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('ssr')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                >
                  SSR &amp; Today Sales
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('sales_drops')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                >
                  Sales Drop &amp; Up
                </button>
                {rbac.canViewProfit(role) && (
                  <button
                    type="button"
                    onClick={() => onNavigate('items')}
                    className="px-2.5 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                  >
                    Item List (%)
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-500">{salesPeriods.activeYear} Distribution Sales</div>
                <div className="font-mono text-xl font-semibold text-slate-900 tabular-nums mt-1">
                  {formatMoney(salesPeriods.yearlyDistSales, 'PKR')}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {salesPeriods.yearlyUnits.toLocaleString()} units + {salesPeriods.yearlyBonus.toLocaleString()} bonus
                </div>
              </div>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-500">{salesPeriods.activeYear} ERP Invoices</div>
                <div className="font-mono text-xl font-semibold text-blue-700 tabular-nums mt-1">
                  {formatMoney(salesPeriods.yearlyInvSales, 'PKR')}
                </div>
                <div className="text-xs text-slate-500 mt-1">Total issued invoice value</div>
              </div>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-500">Avg Monthly Sales ({salesPeriods.activeYear})</div>
                <div className="font-mono text-xl font-semibold text-green-700 tabular-nums mt-1">
                  {formatMoney(
                    (salesPeriods.yearlyDistSales > 0 ? salesPeriods.yearlyDistSales : salesPeriods.yearlyInvSales) /
                      Math.max(1, salesPeriods.monthlyRows.filter((r) => r.combinedVal > 0).length),
                    'PKR'
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-1">Across active months</div>
              </div>
            </div>

            {/* 12-Month Bar Chart */}
            <div>
              <div className="text-xs font-medium text-slate-600 mb-2">
                {salesPeriods.activeYear} Month-by-Month Sales Graph (PKR)
              </div>
              <div className="grid grid-cols-6 sm:grid-cols-12 gap-2 items-end h-40 pt-4 px-2 bg-slate-50 border border-slate-200 rounded-lg">
                {salesPeriods.monthlyRows.map((m) => {
                  const pct =
                    m.combinedVal > 0
                      ? Math.max(8, Math.round((m.combinedVal / salesPeriods.maxMonthlyVal) * 100))
                      : 0;
                  return (
                    <div key={m.monthKey} className="flex flex-col items-center justify-end h-full pb-2">
                      <div className="w-full flex-1 flex items-end justify-center">
                        <div
                          title={`${m.label} ${salesPeriods.activeYear}: ${formatMoney(m.combinedVal, 'PKR')}`}
                          className={`w-full max-w-[28px] rounded-t-sm transition-all ${
                            m.monthKey === currentMonthKey ? 'bg-blue-600' : 'bg-slate-900'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 mt-1.5">{m.label}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Jan - Dec Yearly Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Month</th>
                    <th className="py-2.5 px-3 font-medium text-right">Units</th>
                    <th className="py-2.5 px-3 font-medium text-right">Bonus</th>
                    <th className="py-2.5 px-3 font-medium text-right">Distribution Sales</th>
                    <th className="py-2.5 px-3 font-medium text-right">ERP Invoices</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {salesPeriods.monthlyRows.map((m) => (
                    <tr key={m.monthKey} className={m.monthKey === currentMonthKey ? 'bg-blue-50/40' : ''}>
                      <td className="py-2 px-3 font-mono font-medium text-slate-900">
                        {m.label} ({m.monthKey})
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{m.units.toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{m.bonus.toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatMoney(m.distVal, 'PKR')}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-blue-700 tabular-nums">
                        {formatMoney(m.invVal, 'PKR')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Customer-Wise Graph & Drop Alerts */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Customer-Wise Sales Graph */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {distSummary.topCustomers.length > 0
                  ? 'Customer-Wise Sales Graph (PKR)'
                  : 'Financial Position Summary'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {distSummary.topCustomers.length > 0
                  ? 'Top performing distribution customers auto-populated from uploaded sales'
                  : 'Live balance across receivables, stock cost, and operating spend'}
              </p>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="py-6 space-y-4">
            {distSummary.topCustomers.length > 0 ? (
              distSummary.topCustomers.map((cust) => {
                const pct = Math.max(3, Math.round((Math.max(0, cust.netValue) / maxCustVal) * 100));
                return (
                  <div key={cust.custCode}>
                    <div className="flex items-baseline justify-between gap-4 mb-1.5">
                      <span className="text-xs font-medium text-slate-700 truncate">
                        {cust.custName} <span className="text-slate-400">· {cust.area}</span>
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                        {formatMoney(cust.netValue, 'PKR')}
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                      <div
                        className="h-full bg-slate-900 rounded-sm transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            ) : (
              [
                { label: 'Collected Revenue', value: paidRevenue, color: '#0f172a' },
                { label: 'Open Receivables', value: openReceivables, color: '#1d4ed8' },
                { label: 'Inventory Cost Value', value: inventoryValue, color: '#475569' },
              ].map((bar) => {
                const maxVal = Math.max(paidRevenue, openReceivables, inventoryValue, 1);
                const pct = Math.max(2, Math.round((bar.value / maxVal) * 100));
                return (
                  <div key={bar.label}>
                    <div className="flex items-baseline justify-between gap-4 mb-1.5">
                      <span className="text-sm font-medium text-slate-700">{bar.label}</span>
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {formatMoney(bar.value, currency)}
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                      <div
                        className="h-full rounded-sm transition-all duration-300"
                        style={{ width: `${pct}%`, backgroundColor: bar.color }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
            <span>Customers: <strong className="font-mono text-slate-800">{customers.length}</strong></span>
            <span>Companies: <strong className="font-mono text-slate-800">{vendors.length}</strong></span>
            <button
              type="button"
              onClick={() => onNavigate('distribution')}
              className="font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Open Full Multi-Angle Reports →
            </button>
          </div>
        </div>

        {/* Right: Sales Drop Alerts & Target Progress */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {distSummary.dropAlerts.length > 0 ? 'Where Sales Dropped' : 'Action Queue & Targets'}
              </h2>
              <span className="text-xs text-slate-500">
                {distSummary.dropAlerts.length > 0
                  ? `${distSummary.prevMonth} → ${distSummary.latestMonth}`
                  : rbac.isManagerOrAdmin(role)
                  ? 'Requires review'
                  : 'My queue'}
              </span>
            </div>

            <div className="divide-y divide-slate-200 mt-2">
              {distSummary.dropAlerts.slice(0, 4).map((drop) => (
                <div key={drop.custCode} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{drop.custName}</div>
                    <div className="text-xs text-red-700 flex items-center gap-1.5 mt-0.5">
                      <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-mono tabular-nums">
                        {formatMoney(drop.delta, 'PKR')} ({drop.dropPct.toFixed(0)}%)
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('sales_drops')}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0"
                  >
                    Focus
                  </button>
                </div>
              ))}

              {targetHighlights.slice(0, 2).map((t) => (
                <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      Target: {t.custName}
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                      {formatMoney(t.actual, 'PKR')} / {formatMoney(t.targetAmount, 'PKR')} ({t.pct.toFixed(0)}%)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('targets')}
                    className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap shrink-0"
                  >
                    Targets
                  </button>
                </div>
              ))}

              {distSummary.dropAlerts.length === 0 &&
                pendingPOs.slice(0, 2).map((po) => (
                  <div key={po.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {po.poNumber} · {po.vendorName}
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>Pending PO · <span className="font-mono tabular-nums">{formatMoney(po.totalAmount, currency)}</span></span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('procurement')}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0"
                    >
                      Inspect
                    </button>
                  </div>
                ))}

              {distSummary.dropAlerts.length === 0 &&
                targetHighlights.length === 0 &&
                pendingPOs.length === 0 &&
                pendingExpenses.length === 0 && (
                  <div className="py-10 text-center text-sm text-slate-500">
                    All stock levels, customer targets, and approval queues are clear.
                  </div>
                )}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onNavigate('investments')}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Doctor Investments →
            </button>
            <button
              type="button"
              onClick={() => onNavigate('profit')}
              className="text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
            >
              10+1 Net Profit →
            </button>
            <button
              type="button"
              onClick={() => onNavigate('cashbook')}
              className="text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
            >
              Cash Book →
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
