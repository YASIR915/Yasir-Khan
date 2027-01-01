import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Calendar,
  CalendarDays,
  CalendarRange,
  Check,
  Copy,
  Download,
  FileBarChart2,
  MapPin,
  PhoneCall,
  Printer,
  Search,
  ShieldAlert,
  ShoppingCart,
  TrendingDown,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  buildAllSalesRegister,
  buildAreaSummaryReport,
  buildBlockInvestmentReport,
  buildCompanySummaryReport,
  buildCustomerStatement,
  buildDailyReport,
  buildDropUpDownReport,
  buildExpiryIntimationReport,
  buildMonthlyReport,
  buildPartyMonthlyClosing,
  buildRecoveryActionReport,
  buildSalesmanSummaryReport,
  buildWeeklySummaryReport,
  computeSalesBreakdown,
  filterReportsInputBySaleScope,
  formatCompanyExpiryClaimText,
  formatExpiryIntimationText,
  getAvailableReportDates,
  getExpiryProductSummary,
  resolveComparisonPeriods,
  SALE_SCOPE_LABELS,
  type BlockReason,
  type ComparisonPreset,
  type DevotechReportsInput,
  type ExpiryBucket,
  type RecoveryPriority,
  type SaleScope,
  type TrendStatus,
} from '../../lib/devotechReportsEngine';
import {
  AllSalesRegisterPanel,
  AreaSummaryPanel,
  CompanySummaryPanel,
  PeriodFilterBar,
  RecoveryActionPanel,
  SalesmanSummaryPanel,
  WeeklySummaryPanel,
  resolvePeriodRange,
  type PeriodPreset,
} from './DevotechExtendedReports';
import type { ModuleId } from '../../types/erp';

type ReportTab =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'recovery_action'
  | 'salesman'
  | 'area'
  | 'company'
  | 'all_sales'
  | 'customer_ledger'
  | 'block_investment'
  | 'expiry_intimation'
  | 'monthly_closing'
  | 'drop_up_down';

interface DevotechReportsViewProps {
  companyName: string;
  data: DevotechReportsInput;
  lastSyncedAt?: string | null;
  onNavigateModule: (mod: ModuleId) => void;
}

const fmtPkr = (n: number) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const fmtNum = (n: number) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const TABS: Array<{ id: ReportTab; label: string; icon: typeof FileBarChart2 }> = [
  { id: 'daily', label: 'Daily Report', icon: Calendar },
  { id: 'weekly', label: 'Weekly Summary', icon: CalendarDays },
  { id: 'monthly', label: 'Monthly Report', icon: CalendarRange },
  { id: 'recovery_action', label: 'Recovery Follow-Up', icon: PhoneCall },
  { id: 'salesman', label: 'Salesman-wise', icon: UserCheck },
  { id: 'area', label: 'Area / City-wise', icon: MapPin },
  { id: 'company', label: 'Company-wise', icon: Building2 },
  { id: 'all_sales', label: 'All Sales', icon: ShoppingCart },
  { id: 'customer_ledger', label: 'Customer Ledger', icon: Users },
  { id: 'block_investment', label: 'Block Investment', icon: ShieldAlert },
  { id: 'expiry_intimation', label: 'Expiry Intimation', icon: AlertTriangle },
  { id: 'monthly_closing', label: 'Party Closing', icon: FileBarChart2 },
  { id: 'drop_up_down', label: 'Drop Up Down', icon: TrendingDown },
];

export function DevotechReportsView({
  companyName,
  data,
  lastSyncedAt,
  onNavigateModule,
}: DevotechReportsViewProps) {
  const avail = useMemo(() => getAvailableReportDates(data), [data]);
  const [tab, setTab] = useState<ReportTab>('daily');

  // Shared filters
  const [saleScope, setSaleScope] = useState<SaleScope>('all');
  const [dailyDate, setDailyDate] = useState<string>(avail.latestDate);
  const [monthlyKey, setMonthlyKey] = useState<string>(avail.latestMonth);
  const [search, setSearch] = useState('');
  const [showAllRows, setShowAllRows] = useState(false);

  // Customer Ledger
  const [ledgerPartySearch, setLedgerPartySearch] = useState('');
  const [selectedPartyCode, setSelectedPartyCode] = useState<string>(() => {
    const withBal = data.customers.find((c) => (Number(c.balance) || 0) > 0);
    return withBal?.custCode || data.customers[0]?.custCode || '';
  });
  const [ledgerFrom, setLedgerFrom] = useState('');
  const [ledgerTo, setLedgerTo] = useState('');

  // Block Investment
  const [blockReason, setBlockReason] = useState<BlockReason | 'all'>('all');
  const [blockMinBal, setBlockMinBal] = useState(1000);

  // Extended report shared period & filters
  const [extPreset, setExtPreset] = useState<PeriodPreset>('this_month');
  const [extFrom, setExtFrom] = useState<string>(`${avail.latestMonth}-01`);
  const [extTo, setExtTo] = useState<string>(avail.latestDate);
  const [areaGranularity, setAreaGranularity] = useState<'area' | 'city'>('area');
  const [recMinBal, setRecMinBal] = useState<number>(1000);
  const [recPriority, setRecPriority] = useState<RecoveryPriority | 'all'>('all');
  const [salesMode, setSalesMode] = useState<'items' | 'invoices'>('invoices');
  const [salesComp, setSalesComp] = useState('ALL');
  const [salesSm, setSalesSm] = useState('ALL');
  const [salesArea, setSalesArea] = useState('ALL');

  // Expiry Intimation
  const [expWindow, setExpWindow] = useState<ExpiryBucket | 'all_risk'>('all_risk');
  const [expCompany, setExpCompany] = useState('ALL');
  const [expOnlyPos, setExpOnlyPos] = useState(true);
  const [expViewMode, setExpViewMode] = useState<'batches' | 'products'>('batches');
  const [copiedExp, setCopiedExp] = useState(false);
  const [copiedClaimComp, setCopiedClaimComp] = useState<string | null>(null);

  // Party Monthly Closing
  const [closingStatus, setClosingStatus] = useState<'all' | 'Due' | 'Over Limit' | 'Advance' | 'Clear'>('all');
  const [closingOnlyActive, setClosingOnlyActive] = useState(true);

  const [extActiveFrom, extActiveTo] = useMemo(
    () => resolvePeriodRange(extPreset, avail.latestDate, extFrom, extTo),
    [extPreset, avail.latestDate, extFrom, extTo]
  );

  // Drop Up Down
  const [dropMode, setDropMode] = useState<'company' | 'party'>('company');
  const [dropPreset, setDropPreset] = useState<ComparisonPreset>(
    avail.months.length >= 2 ? 'auto_month' : 'half_month'
  );
  const [dropFilter, setDropFilter] = useState<TrendStatus | 'all'>('all');
  const resolvedDefaultPeriods = useMemo(
    () => resolveComparisonPeriods(avail.dates, avail.months, dropPreset),
    [avail.dates, avail.months, dropPreset]
  );
  const [customA, setCustomA] = useState<[string, string]>(resolvedDefaultPeriods.periodA);
  const [customB, setCustomB] = useState<[string, string]>(resolvedDefaultPeriods.periodB);
  const activePeriodA = dropPreset === 'custom' ? customA : resolvedDefaultPeriods.periodA;
  const activePeriodB = dropPreset === 'custom' ? customB : resolvedDefaultPeriods.periodB;

  const effectiveDailyDate = dailyDate || avail.latestDate;
  const effectiveMonthlyKey = monthlyKey || avail.latestMonth;

  const scopedData = useMemo(
    () => filterReportsInputBySaleScope(data, saleScope),
    [data, saleScope]
  );

  const [bdFrom, bdTo, bdLabel] = useMemo((): [string, string, string] => {
    if (tab === 'daily') return [effectiveDailyDate, effectiveDailyDate, effectiveDailyDate];
    if (tab === 'monthly' || tab === 'monthly_closing') {
      return [`${effectiveMonthlyKey}-01`, `${effectiveMonthlyKey}-31`, effectiveMonthlyKey];
    }
    if (tab === 'weekly' || tab === 'salesman' || tab === 'area' || tab === 'company' || tab === 'all_sales' || tab === 'recovery_action') {
      return [extActiveFrom, extActiveTo, `${extActiveFrom} → ${extActiveTo}`];
    }
    if (tab === 'drop_up_down') {
      return [activePeriodB[0], activePeriodB[1], `${activePeriodB[0]} → ${activePeriodB[1]}`];
    }
    return [`${effectiveMonthlyKey}-01`, `${effectiveMonthlyKey}-31`, effectiveMonthlyKey];
  }, [tab, effectiveDailyDate, effectiveMonthlyKey, extActiveFrom, extActiveTo, activePeriodB]);

  const salesBreakdown = useMemo(
    () => computeSalesBreakdown(data, bdFrom, bdTo),
    [data, bdFrom, bdTo]
  );

  // Report computations (memoized per active tab so switching is instant even on 58k records)
  const dailyReport = useMemo(
    () => (tab === 'daily' ? buildDailyReport(scopedData, effectiveDailyDate) : null),
    [tab, scopedData, effectiveDailyDate]
  );
  const monthlyReport = useMemo(
    () => (tab === 'monthly' ? buildMonthlyReport(scopedData, effectiveMonthlyKey) : null),
    [tab, scopedData, effectiveMonthlyKey]
  );
  const customerStmt = useMemo(
    () =>
      tab === 'customer_ledger'
        ? buildCustomerStatement(scopedData, selectedPartyCode, ledgerFrom, ledgerTo)
        : null,
    [tab, scopedData, selectedPartyCode, ledgerFrom, ledgerTo]
  );
  const blockReport = useMemo(
    () => (tab === 'block_investment' ? buildBlockInvestmentReport(scopedData, blockMinBal) : null),
    [tab, scopedData, blockMinBal]
  );
  const expiryReport = useMemo(
    () =>
      tab === 'expiry_intimation'
        ? buildExpiryIntimationReport(data.stockBatches, avail.latestDate, {
            windowFilter: expWindow,
            companyFilter: expCompany,
            onlyPositiveStock: expOnlyPos,
          })
        : null,
    [tab, data.stockBatches, avail.latestDate, expWindow, expCompany, expOnlyPos]
  );
  const closingReport = useMemo(
    () => (tab === 'monthly_closing' ? buildPartyMonthlyClosing(scopedData, effectiveMonthlyKey) : null),
    [tab, scopedData, effectiveMonthlyKey]
  );
  const dropReport = useMemo(
    () =>
      tab === 'drop_up_down'
        ? buildDropUpDownReport(scopedData.distributionSales, dropMode, activePeriodA, activePeriodB)
        : null,
    [tab, scopedData.distributionSales, dropMode, activePeriodA, activePeriodB]
  );

  const uniqueCompanies = useMemo(() => {
    const s = new Set<string>();
    data.stockBatches.forEach((b) => {
      if (b.company) s.add(b.company.trim());
    });
    return Array.from(s).sort();
  }, [data.stockBatches]);

  const matchingParties = useMemo(() => {
    const q = ledgerPartySearch.trim().toLowerCase();
    const sorted = [...data.customers].sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0));
    if (!q) return sorted.slice(0, 100);
    return sorted
      .filter(
        (c) =>
          String(c.custCode || '').toLowerCase().includes(q) ||
          String(c.name || '').toLowerCase().includes(q) ||
          String(c.address || '').toLowerCase().includes(q)
      )
      .slice(0, 100);
  }, [data.customers, ledgerPartySearch]);

  const qLower = search.trim().toLowerCase();
  const limitRows = <T,>(arr: T[]): T[] => (showAllRows ? arr : arr.slice(0, 150));

  const handleExportActiveCsv = () => {
    if (tab === 'daily' && dailyReport) {
      downloadCsv(
        `daily-report-${dailyReport.dateIso}.csv`,
        ['Invoice #', 'Code', 'Customer', 'Salesman', 'Items', 'Units', 'Bonus', 'Amount'],
        dailyReport.invoices.map((i) => [i.invoiceNumber, i.partyCode, i.customerName, i.salesmanName, i.itemCount, i.units, i.bonus, i.totalAmount])
      );
    } else if (tab === 'monthly' && monthlyReport) {
      downloadCsv(
        `monthly-report-${monthlyReport.monthKey}.csv`,
        ['Date', 'Invoices', 'Sales', 'Returns', 'Recovery', 'Cash In', 'Cash Out', 'Purchases'],
        monthlyReport.dailyTrend.map((d) => [d.date, d.invoices, d.salesAmount, d.returnsAmount, d.recoveryAmount, d.cashIn, d.cashOut, d.purchaseAmount])
      );
    } else if (tab === 'customer_ledger' && customerStmt?.customer) {
      downloadCsv(
        `customer-ledger-${customerStmt.customer.custCode || customerStmt.customer.id}.csv`,
        ['Date', 'Ref #', 'Type', 'Description', 'Debit', 'Credit', 'Balance'],
        customerStmt.lines.map((l) => [l.date, l.refNo, l.kind, l.description, l.debit, l.credit, l.runningBalance])
      );
    } else if (tab === 'block_investment' && blockReport) {
      downloadCsv(
        `block-investment-${avail.latestDate}.csv`,
        ['Code', 'Party Name', 'Address', 'Balance', 'Credit Limit', 'Period Sales', 'Recovery', 'Recovery %', 'Reason'],
        blockReport.rows.map((r) => [r.custCode, r.custName, r.address, r.balance, r.creditLimit, r.periodSales, r.periodRecovery, r.recoveryPct, r.reasonLabel])
      );
    } else if (tab === 'expiry_intimation' && expiryReport) {
      downloadCsv(
        `expiry-intimation-${expiryReport.refDate}.csv`,
        ['Company', 'Code', 'Product', 'Batch', 'Expiry', 'Days Left', 'Units', 'Bonus', 'TP', 'Value At Risk'],
        expiryReport.rows.map((r) => [r.company, r.prodCode, r.prodName, r.batchCode, r.expiryDate, r.daysLeft, r.closingUnits, r.closingBonus, r.rate, r.valueAtRisk])
      );
    } else if (tab === 'monthly_closing' && closingReport) {
      downloadCsv(
        `party-monthly-closing-${closingReport.monthKey}.csv`,
        ['Code', 'Party Name', 'Area', 'Salesman', 'Opening', 'Sales (Dr)', 'Debit Notes', 'Returns (Cr)', 'Credit Notes', 'Recovery (Cr)', 'Closing', 'Limit', 'Status'],
        closingReport.rows.map((r) => [r.custCode, r.custName, r.area, r.salesmanName, r.opening, r.salesDr, r.debitNotesDr, r.returnsCr, r.creditNotesCr, r.recoveryCr, r.closing, r.creditLimit, r.status])
      );
    } else if (tab === 'drop_up_down' && dropReport) {
      downloadCsv(
        `drop-up-down-${dropReport.mode}-${activePeriodB[0]}.csv`,
        ['Name', 'Info', `Prev (${activePeriodA[0]}..${activePeriodA[1]})`, `Curr (${activePeriodB[0]}..${activePeriodB[1]})`, 'Diff', '% Change', 'Unit Diff', 'Status'],
        dropReport.rows.map((r) => [r.label, r.subLabel, r.prevValue, r.currValue, r.diffValue, r.pctChange ?? '', r.unitDiff, r.status])
      );
    } else if (tab === 'weekly') {
      const r = buildWeeklySummaryReport(scopedData, extActiveFrom, extActiveTo);
      downloadCsv(
        `weekly-summary-${avail.latestDate}.csv`,
        ['Week', 'Dates', 'Invoices', 'Active Parties', 'Invoiced Sales', 'Returns', 'After Return', 'Recovery', 'Col %', 'WoW %', 'Purchases', 'Expenses'],
        r.weeks.map((w) => [w.label, w.rangeLabel, w.invoices, w.activeParties, w.grossSales, w.returnsAmount, w.afterReturnSales, w.recoveryAmount, w.collectionPct, w.wowSalesPct ?? '', w.purchaseAmount, w.expenseAmount])
      );
    } else if (tab === 'salesman') {
      const r = buildSalesmanSummaryReport(scopedData, extActiveFrom, extActiveTo);
      downloadCsv(
        `salesman-summary-${avail.latestDate}.csv`,
        ['Salesman', 'Top Area', 'Invoices', 'Parties', 'Gross Sales', 'Returns', 'Net Sales', 'Recovery', 'Rec %', 'Shortfall', 'Share %', 'Rating'],
        r.rows.map((s) => [s.salesman, s.topArea, s.invoices, s.activeParties, s.grossSales, s.returnsAmount, s.netSales, s.recoveryAmount, s.recoveryPct, s.shortfall, s.sharePct, s.rating])
      );
    } else if (tab === 'area') {
      const r = buildAreaSummaryReport(scopedData, extActiveFrom, extActiveTo, areaGranularity);
      downloadCsv(
        `${areaGranularity}-summary-${avail.latestDate}.csv`,
        ['Area', 'City', 'Top Salesman', 'Parties', 'Active Parties', 'Invoices', 'Net Sales', 'Returns', 'Recovery', 'Rec %', 'Receivable', 'Stuck Bal'],
        r.rows.map((a) => [a.area, a.city, a.topSalesman, a.partyCount, a.activeParties, a.invoices, a.netSales, a.returnsAmount, a.recoveryAmount, a.recoveryPct, a.receivableBalance, a.stuckBalance])
      );
    } else if (tab === 'company') {
      const r = buildCompanySummaryReport(scopedData, extActiveFrom, extActiveTo, avail.latestDate);
      downloadCsv(
        `company-summary-${avail.latestDate}.csv`,
        ['Company', 'Top Product', 'Parties', 'Units', 'Bonus', 'Discount', 'Disc %', 'Net Sales', 'Returns', 'After Return', 'Share %', 'Expiry Risk'],
        r.rows.map((c) => [c.company, c.topProduct, c.partiesCovered, c.units, c.bonus, c.discount, c.discountPct, c.netSales, c.returnsAmount, c.afterReturnNet, c.sharePct, c.expiryRiskValue])
      );
    } else if (tab === 'recovery_action') {
      const r = buildRecoveryActionReport(scopedData, extActiveFrom, extActiveTo, recMinBal);
      downloadCsv(
        `recovery-followup-${avail.latestDate}.csv`,
        ['Priority', 'Code', 'Party Name', 'Phone', 'Area', 'Salesman', 'Pending', 'Credit Limit', 'Period Recovery', 'Last Recovery', 'Action Note'],
        r.rows.map((x) => [x.priority, x.custCode, x.custName, x.phone, x.area, x.salesmanName, x.balance, x.creditLimit, x.periodRecovery, x.lastRecoveryDate, x.actionNote])
      );
    } else if (tab === 'all_sales') {
      const r = buildAllSalesRegister(scopedData, {
        mode: salesMode,
        fromIso: extActiveFrom,
        toIso: extActiveTo,
        company: salesComp,
        salesman: salesSm,
        area: salesArea,
        search,
      });
      if (salesMode === 'invoices') {
        downloadCsv(
          `all-sales-invoices-${avail.latestDate}.csv`,
          ['Date', 'Invoice #', 'Code', 'Party', 'Area', 'Salesman', 'Items', 'Units', 'Bonus', 'Amount'],
          r.invoiceRows.map((i) => [i.date, i.invoiceNumber, i.partyCode, i.customerName, i.area, i.salesman, i.itemCount, i.units, i.bonus, i.totalAmount])
        );
      } else {
        downloadCsv(
          `all-sales-items-${avail.latestDate}.csv`,
          ['Date', 'Invoice #', 'Company', 'Code', 'Party', 'Area', 'Salesman', 'Product', 'Batch', 'Units', 'Bonus', 'Rate', 'Discount', 'Net Value'],
          r.itemRows.map((i) => [i.date, i.invoiceNo, i.company, i.custCode, i.custName, i.area, i.salesman, i.prodName, i.batch, i.units, i.bonus, i.rate, i.discount, i.netValue])
        );
      }
    }
  };

  const handleCopyExpiry = async () => {
    if (!expiryReport) return;
    const text =
      expCompany !== 'ALL'
        ? formatCompanyExpiryClaimText(companyName, expCompany, expiryReport, 80)
        : formatExpiryIntimationText(companyName, expiryReport, 60);
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedExp(true);
    setTimeout(() => setCopiedExp(false), 2000);
  };

  const handleCopyCompanyClaim = async (targetComp: string) => {
    if (!expiryReport) return;
    const text = formatCompanyExpiryClaimText(companyName, targetComp, expiryReport, 80);
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedClaimComp(targetComp);
    setTimeout(() => setCopiedClaimComp(null), 1800);
  };

  return (
    <div className="space-y-4 max-w-[1400px] mx-auto pb-10">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 print:border-0 print:px-0">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-slate-900">Devotech Reports Portal</h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
              Latest Data: {avail.latestDate}
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-0.5">
            {companyName} · {data.customers.length.toLocaleString()} parties · {data.invoices.length.toLocaleString()} invoices · {data.distributionSales.length.toLocaleString()} sales lines
            {lastSyncedAt ? ` · Synced ${lastSyncedAt.slice(0, 16).replace('T', ' ')}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => onNavigateModule('devotech_import')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Daily SQL</span>
          </button>
          <button
            type="button"
            onClick={handleExportActiveCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 text-slate-800 bg-white hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 text-slate-800 bg-white hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </section>

      {/* Tab Strip */}
      <nav className="bg-white border border-slate-200 rounded-xl px-2 pt-1.5 flex overflow-x-auto gap-1 print:hidden">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setShowAllRows(false);
                setSearch('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Devotech AccountOn Filter & Reconciliation Strip */}
      <section className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5 print:hidden">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mr-1">Sale Type:</span>
          {(['excl_fake', 'party_only', 'all'] as SaleScope[]).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => setSaleScope(sc)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                saleScope === sc
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {SALE_SCOPE_LABELS[sc]}
            </button>
          ))}
          <select
            aria-label="Specific AccountOn filter"
            value={(['med_rep', 'fake', 'saleman'] as SaleScope[]).includes(saleScope) ? saleScope : ''}
            onChange={(e) => {
              const v = e.target.value as SaleScope | '';
              if (v) setSaleScope(v);
            }}
            className={`px-2 py-1 text-xs rounded-md border font-semibold ${
              (['med_rep', 'fake', 'saleman'] as SaleScope[]).includes(saleScope)
                ? 'bg-amber-50 border-amber-400 text-amber-900'
                : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            <option value="">More filters...</option>
            <option value="med_rep">Med.Rep. Only</option>
            <option value="fake">Fake Only</option>
            <option value="saleman">Saleman Only</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-slate-600">
          <span className="font-mono text-slate-400">{bdLabel}:</span>
          <span>Party: <strong className="text-slate-900">{fmtPkr(salesBreakdown.party)}</strong></span>
          <span>Med.Rep: <strong className="text-slate-900">{fmtPkr(salesBreakdown.medRep)}</strong></span>
          {salesBreakdown.saleman > 0 && (
            <span>Saleman: <strong className="text-slate-900">{fmtPkr(salesBreakdown.saleman)}</strong></span>
          )}
          <span className={saleScope === 'excl_fake' || saleScope === 'party_only' ? 'text-rose-700 line-through' : 'text-rose-700'}>
            Fake: <strong>{fmtPkr(salesBreakdown.fake)}</strong>
          </span>
          <span className="text-rose-700">Returns: <strong>{fmtPkr(salesBreakdown.returnsTotal)}</strong></span>
          <span className="text-emerald-700 font-semibold">
            After Ret ({SALE_SCOPE_LABELS[saleScope]}):{' '}
            {fmtPkr(
              (saleScope === 'party_only'
                ? salesBreakdown.party
                : saleScope === 'excl_fake'
                  ? salesBreakdown.exclFake
                  : saleScope === 'med_rep'
                    ? salesBreakdown.medRep
                    : saleScope === 'fake'
                      ? salesBreakdown.fake
                      : saleScope === 'saleman'
                        ? salesBreakdown.saleman
                        : salesBreakdown.allTotal) - salesBreakdown.returnsTotal
            )}
          </span>
        </div>
      </section>

      {/* TAB 1: DAILY REPORT */}
      {tab === 'daily' && dailyReport && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-700">Report Date:</label>
              <input
                type="date"
                value={effectiveDailyDate}
                onChange={(e) => setDailyDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
              />
              {avail.dates.length > 0 && (
                <select
                  value={effectiveDailyDate}
                  onChange={(e) => setDailyDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {[...avail.dates].reverse().map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="text-[11px] text-slate-500">
              Rozana `.sql.gz` upload ke baad yahan fresh Daily Sales, Recovery, Cash, Returns &amp; Purchase nazar aayega.
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
            <KpiCard label={`Invoiced Sales (${SALE_SCOPE_LABELS[saleScope]})`} value={fmtPkr(dailyReport.kpis.netSales)} sub={`${dailyReport.kpis.invoiceCount} invoices · ${dailyReport.kpis.activeParties} parties`} tone="dark" />
            <KpiCard label="Sales Returns" value={fmtPkr(dailyReport.kpis.returnsAmount)} sub={`${dailyReport.kpis.returnsCount} returns`} tone="rose" />
            <KpiCard label="After Return" value={fmtPkr(dailyReport.kpis.afterReturnSales)} sub={`${dailyReport.kpis.totalUnits} u + ${dailyReport.kpis.totalBonus} b`} tone="emerald" />
            <KpiCard label="Recoveries" value={fmtPkr(dailyReport.kpis.recoveryAmount)} sub={`${dailyReport.kpis.recoveryVoucherCount} CRVs`} tone="blue" />
            <KpiCard label="Cash In / Out" value={fmtPkr(dailyReport.kpis.cashIn)} sub={`Out: ${fmtPkr(dailyReport.kpis.cashOut)} · Exp: ${fmtPkr(dailyReport.kpis.expenseAmount)}`} />
            <KpiCard label="Purchases (GRN)" value={fmtPkr(dailyReport.kpis.purchaseAmount)} sub={`${dailyReport.kpis.purchaseCount} POs`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TableCard title={`Company-wise Daily Sales (${dailyReport.byCompany.length})`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Company</th>
                    <th className="text-right px-2 py-2 font-semibold">Units</th>
                    <th className="text-right px-2 py-2 font-semibold">Bonus</th>
                    <th className="text-right px-3 py-2 font-semibold">Net Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {dailyReport.byCompany.map((c) => (
                    <tr key={c.company} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-medium text-slate-800">{c.company}</td>
                      <td className="px-2 py-1.5 text-right">{fmtNum(c.units)}</td>
                      <td className="px-2 py-1.5 text-right text-slate-500">{fmtNum(c.bonus)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{fmtPkr(c.netValue)}</td>
                    </tr>
                  ))}
                  {dailyReport.byCompany.length === 0 && <EmptyRow cols={4} text="Is date par koi company sales nahi." />}
                </tbody>
              </table>
            </TableCard>

            <TableCard title={`Salesman-wise Daily Sales & Recovery (${dailyReport.bySalesman.length})`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Salesman</th>
                    <th className="text-right px-2 py-2 font-semibold">Inv</th>
                    <th className="text-right px-2 py-2 font-semibold">Sales</th>
                    <th className="text-right px-3 py-2 font-semibold">Recovery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {dailyReport.bySalesman.map((s) => (
                    <tr key={s.salesman} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-medium text-slate-800">{s.salesman}</td>
                      <td className="px-2 py-1.5 text-right">{s.invoices}</td>
                      <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(s.salesAmount)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold text-emerald-700">{fmtPkr(s.recoveryAmount)}</td>
                    </tr>
                  ))}
                  {dailyReport.bySalesman.length === 0 && <EmptyRow cols={4} text="Is date par koi salesman activity nahi." />}
                </tbody>
              </table>
            </TableCard>
          </div>

          <TableCard title={`Daily Invoices (${dailyReport.invoices.length})`}>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Inv #</th>
                  <th className="text-left px-2 py-2 font-semibold">Code</th>
                  <th className="text-left px-2 py-2 font-semibold">Party Name</th>
                  <th className="text-left px-2 py-2 font-semibold">Salesman</th>
                  <th className="text-right px-2 py-2 font-semibold">Items</th>
                  <th className="text-right px-2 py-2 font-semibold">Units</th>
                  <th className="text-right px-3 py-2 font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {dailyReport.invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">#{inv.invoiceNumber}</td>
                    <td className="px-2 py-1.5 font-mono text-slate-500">{inv.partyCode}</td>
                    <td className="px-2 py-1.5 font-medium text-slate-800">{inv.customerName}</td>
                    <td className="px-2 py-1.5 text-slate-600">{inv.salesmanName}</td>
                    <td className="px-2 py-1.5 text-right">{inv.itemCount}</td>
                    <td className="px-2 py-1.5 text-right">{inv.units}{inv.bonus > 0 ? `+${inv.bonus}` : ''}</td>
                    <td className="px-3 py-1.5 text-right font-semibold">{fmtPkr(inv.totalAmount)}</td>
                  </tr>
                ))}
                {dailyReport.invoices.length === 0 && <EmptyRow cols={7} text="Is date par koi invoice nahi." />}
              </tbody>
            </table>
          </TableCard>
        </div>
      )}

      {/* TAB 2: MONTHLY REPORT */}
      {tab === 'monthly' && monthlyReport && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3 print:hidden">
            <label className="text-xs font-semibold text-slate-700">Month:</label>
            <select
              value={effectiveMonthlyKey}
              onChange={(e) => setMonthlyKey(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono"
            >
              {avail.months.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
            <KpiCard label={`Invoiced Sales (${SALE_SCOPE_LABELS[saleScope]})`} value={fmtPkr(monthlyReport.kpis.netSales)} sub={`${monthlyReport.kpis.invoiceCount} invoices · Avg ${fmtPkr(monthlyReport.kpis.avgInvoiceValue)}`} tone="dark" />
            <KpiCard label="Returns" value={fmtPkr(monthlyReport.kpis.returnsAmount)} sub={`After: ${fmtPkr(monthlyReport.kpis.afterReturnSales)}`} tone="rose" />
            <KpiCard label="Recoveries" value={fmtPkr(monthlyReport.kpis.recoveryAmount)} sub={`Collection: ${monthlyReport.kpis.collectionPct}%`} tone="emerald" />
            <KpiCard label="Purchases" value={fmtPkr(monthlyReport.kpis.purchaseAmount)} sub="Company GRNs" />
            <KpiCard label="Expenses" value={fmtPkr(monthlyReport.kpis.expenseAmount)} sub="Operating Cash Out" tone="amber" />
            <KpiCard label="Total Receivable" value={fmtPkr(monthlyReport.kpis.totalReceivable)} sub={`${monthlyReport.kpis.activeParties} active parties`} tone="blue" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TableCard title={`Company Monthly Performance (${monthlyReport.byCompany.length})`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Company</th>
                    <th className="text-right px-2 py-2 font-semibold">Units</th>
                    <th className="text-right px-2 py-2 font-semibold">Net Value</th>
                    <th className="text-right px-3 py-2 font-semibold">Share %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {monthlyReport.byCompany.map((c) => (
                    <tr key={c.company} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-medium text-slate-800">{c.company}</td>
                      <td className="px-2 py-1.5 text-right">{fmtNum(c.units)}</td>
                      <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(c.netValue)}</td>
                      <td className="px-3 py-1.5 text-right text-slate-600">{c.sharePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>

            <TableCard title={`Salesman Monthly Performance (${monthlyReport.bySalesman.length})`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Salesman</th>
                    <th className="text-right px-2 py-2 font-semibold">Inv</th>
                    <th className="text-right px-2 py-2 font-semibold">Sales</th>
                    <th className="text-right px-2 py-2 font-semibold">Recovery</th>
                    <th className="text-right px-3 py-2 font-semibold">%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {monthlyReport.bySalesman.map((s) => (
                    <tr key={s.salesman} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-medium text-slate-800">{s.salesman}</td>
                      <td className="px-2 py-1.5 text-right">{s.invoices}</td>
                      <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(s.salesAmount)}</td>
                      <td className="px-2 py-1.5 text-right text-emerald-700 font-semibold">{fmtPkr(s.recoveryAmount)}</td>
                      <td className="px-3 py-1.5 text-right">{s.recoveryPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>
          </div>

          <TableCard title="Day-by-Day Trend">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Date</th>
                  <th className="text-right px-2 py-2 font-semibold">Inv</th>
                  <th className="text-right px-2 py-2 font-semibold">Sales</th>
                  <th className="text-right px-2 py-2 font-semibold">Returns</th>
                  <th className="text-right px-2 py-2 font-semibold">Recovery</th>
                  <th className="text-right px-2 py-2 font-semibold">Cash In</th>
                  <th className="text-right px-2 py-2 font-semibold">Cash Out</th>
                  <th className="text-right px-3 py-2 font-semibold">Purchases</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {monthlyReport.dailyTrend.map((d) => (
                  <tr key={d.date} className="hover:bg-slate-50">
                    <td className="px-3 py-1.5 font-mono font-medium">{d.date}</td>
                    <td className="px-2 py-1.5 text-right">{d.invoices}</td>
                    <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(d.salesAmount)}</td>
                    <td className="px-2 py-1.5 text-right text-rose-700">{fmtPkr(d.returnsAmount)}</td>
                    <td className="px-2 py-1.5 text-right text-emerald-700 font-semibold">{fmtPkr(d.recoveryAmount)}</td>
                    <td className="px-2 py-1.5 text-right">{fmtPkr(d.cashIn)}</td>
                    <td className="px-2 py-1.5 text-right">{fmtPkr(d.cashOut)}</td>
                    <td className="px-3 py-1.5 text-right">{fmtPkr(d.purchaseAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        </div>
      )}

      {/* TAB 3: CUSTOMER LEDGER */}
      {tab === 'customer_ledger' && customerStmt && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 print:hidden">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={ledgerPartySearch}
                onChange={(e) => setLedgerPartySearch(e.target.value)}
                placeholder="Party search (code, name, area)..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={selectedPartyCode}
              onChange={(e) => setSelectedPartyCode(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white min-w-[260px] max-w-full"
            >
              {matchingParties.map((c) => (
                <option key={c.id} value={c.custCode || c.id}>
                  [{c.custCode || c.id}] {c.name || c.company} ({fmtPkr(c.balance)})
                </option>
              ))}
            </select>
            <input type="date" value={ledgerFrom} onChange={(e) => setLedgerFrom(e.target.value)} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono" />
            <input type="date" value={ledgerTo} onChange={(e) => setLedgerTo(e.target.value)} className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono" />
          </div>

          {customerStmt.customer && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <KpiCard label="Opening Balance" value={fmtPkr(customerStmt.openingBalance)} sub={customerStmt.customer.name} />
                <KpiCard label="Total Debit (+)" value={fmtPkr(customerStmt.totalDebit)} sub="Invoices + Debit Notes" tone="amber" />
                <KpiCard label="Total Credit (-)" value={fmtPkr(customerStmt.totalCredit)} sub="Recovery + Returns + CN" tone="emerald" />
                <KpiCard label="Closing Balance" value={fmtPkr(customerStmt.closingBalance)} sub={`Limit: ${fmtPkr(customerStmt.customer.creditLimit || 0)}`} tone="dark" />
              </div>

              <TableCard title={`Customer Statement — [${customerStmt.customer.custCode}] ${customerStmt.customer.name} (${customerStmt.lines.length} entries)`}>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Date</th>
                      <th className="text-left px-2 py-2 font-semibold">Ref #</th>
                      <th className="text-left px-2 py-2 font-semibold">Type</th>
                      <th className="text-left px-2 py-2 font-semibold">Particulars</th>
                      <th className="text-right px-2 py-2 font-semibold">Debit (+)</th>
                      <th className="text-right px-2 py-2 font-semibold">Credit (-)</th>
                      <th className="text-right px-3 py-2 font-semibold">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {customerStmt.lines.map((l, idx) => (
                      <tr key={`${l.refNo}-${idx}`} className={l.kind === 'opening' ? 'bg-slate-50 font-semibold' : 'hover:bg-slate-50'}>
                        <td className="px-3 py-1.5 font-mono">{l.date || '-'}</td>
                        <td className="px-2 py-1.5 font-mono text-slate-600">{l.refNo}</td>
                        <td className="px-2 py-1.5 uppercase text-[10px] font-semibold text-slate-500">{l.kind.replace('_', ' ')}</td>
                        <td className="px-2 py-1.5 text-slate-800">{l.description}</td>
                        <td className="px-2 py-1.5 text-right">{l.debit > 0 ? fmtPkr(l.debit) : '-'}</td>
                        <td className="px-2 py-1.5 text-right text-emerald-700">{l.credit > 0 ? fmtPkr(l.credit) : '-'}</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{fmtPkr(l.runningBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableCard>
            </>
          )}
        </div>
      )}

      {/* TAB 4: BLOCK INVESTMENT */}
      {tab === 'block_investment' && blockReport && (() => {
        const filtered = blockReport.rows.filter(
          (r) =>
            (blockReason === 'all' || r.reason === blockReason) &&
            (!qLower || r.custName.toLowerCase().includes(qLower) || r.custCode.toLowerCase().includes(qLower) || r.address.toLowerCase().includes(qLower))
        );
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <KpiCard label="Total Blocked Capital" value={fmtPkr(blockReport.kpis.totalBlockedAmount)} sub={`${blockReport.kpis.blockedPartyCount} parties`} tone="rose" />
              <KpiCard label="Inactive / Cash-Only" value={fmtPkr(blockReport.kpis.inactiveAmount)} sub="Frozen parties" tone="dark" />
              <KpiCard label="Over Credit Limit" value={fmtPkr(blockReport.kpis.overLimitAmount)} sub="Exceeds assigned limit" tone="amber" />
              <KpiCard label="No Sales (Stuck)" value={fmtPkr(blockReport.kpis.noSaleAmount)} sub="0 billing in period" tone="blue" />
              <KpiCard label="Low Recovery (<25%)" value={fmtPkr(blockReport.kpis.lowRecoveryAmount)} sub="Slow collection" />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 print:hidden">
              <SearchInput value={search} onChange={setSearch} placeholder="Party name / code / area..." />
              <select
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value as BlockReason | 'all')}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Block Reasons</option>
                <option value="inactive_cash_only">Blocked / Inactive / Cash-Only</option>
                <option value="over_limit">Over Credit Limit</option>
                <option value="no_sale">No Sales in Period (Stuck)</option>
                <option value="low_recovery">Low Recovery (&lt;25%)</option>
              </select>
              <label className="text-xs text-slate-600 flex items-center gap-1.5">
                Min Bal:
                <input
                  type="number"
                  value={blockMinBal}
                  onChange={(e) => setBlockMinBal(Math.max(0, Number(e.target.value) || 0))}
                  className="w-24 px-2 py-1 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </label>
            </div>

            <TableCard title={`Blocked / Stuck Investment Parties (${filtered.length})`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Code</th>
                    <th className="text-left px-2 py-2 font-semibold">Party Name</th>
                    <th className="text-left px-2 py-2 font-semibold">Reason</th>
                    <th className="text-right px-2 py-2 font-semibold">Blocked Bal</th>
                    <th className="text-right px-2 py-2 font-semibold">Limit</th>
                    <th className="text-right px-2 py-2 font-semibold">Sales</th>
                    <th className="text-right px-2 py-2 font-semibold">Recovery</th>
                    <th className="text-right px-3 py-2 font-semibold">Rec %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {limitRows(filtered).map((r) => (
                    <tr key={r.custCode} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-mono text-slate-500">{r.custCode}</td>
                      <td className="px-2 py-1.5">
                        <div className="font-medium text-slate-900">{r.custName}</div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[260px]">{r.address}</div>
                      </td>
                      <td className="px-2 py-1.5">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                          r.reason === 'inactive_cash_only' ? 'bg-slate-900 text-white' :
                          r.reason === 'over_limit' ? 'bg-rose-100 text-rose-800' :
                          r.reason === 'no_sale' ? 'bg-amber-100 text-amber-900' :
                          'bg-blue-50 text-blue-800'
                        }`}>
                          {r.reasonLabel}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right font-bold text-rose-700">{fmtPkr(r.balance)}</td>
                      <td className="px-2 py-1.5 text-right text-slate-500">{fmtPkr(r.creditLimit)}</td>
                      <td className="px-2 py-1.5 text-right">{fmtPkr(r.periodSales)}</td>
                      <td className="px-2 py-1.5 text-right text-emerald-700">{fmtPkr(r.periodRecovery)}</td>
                      <td className="px-3 py-1.5 text-right">{r.recoveryPct}%</td>
                    </tr>
                  ))}
                  {filtered.length === 0 && <EmptyRow cols={8} text="Is filter mein koi blocked party nahi mili." />}
                </tbody>
              </table>
              {filtered.length > 150 && !showAllRows && <ShowAllButton total={filtered.length} onClick={() => setShowAllRows(true)} />}
            </TableCard>
          </div>
        );
      })()}

      {/* TAB 5: EXPIRY INTIMATION */}
      {tab === 'expiry_intimation' && expiryReport && (() => {
        const filtered = expiryReport.rows.filter(
          (r) =>
            !qLower ||
            r.prodName.toLowerCase().includes(qLower) ||
            r.batchCode.toLowerCase().includes(qLower) ||
            r.company.toLowerCase().includes(qLower) ||
            r.prodCode.toLowerCase().includes(qLower)
        );
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <KpiCard label="Already Expired" value={fmtPkr(expiryReport.kpis.expiredValue)} sub={`${expiryReport.kpis.expiredBatches} batches`} tone="rose" />
              <KpiCard label="Expiring 0–90 Days" value={fmtPkr(expiryReport.kpis.days90Value)} sub={`${expiryReport.kpis.days90Batches} batches`} tone="amber" />
              <KpiCard label="Watch 91–180 Days" value={fmtPkr(expiryReport.kpis.days180Value)} sub={`${expiryReport.kpis.days180Batches} batches`} tone="blue" />
              <KpiCard label="Total Units at Risk" value={fmtNum(expiryReport.kpis.totalUnitsAtRisk)} sub={`As of ${expiryReport.refDate}`} tone="dark" />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-2.5">
                <SearchInput value={search} onChange={setSearch} placeholder="Product / batch / company..." />
                <select value={expWindow} onChange={(e) => setExpWindow(e.target.value as ExpiryBucket | 'all_risk')} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="all_risk">All At Risk (&lt;=180d &amp; Expired)</option>
                  <option value="expired">Already Expired</option>
                  <option value="0_30">0–30 Days</option>
                  <option value="31_60">31–60 Days</option>
                  <option value="61_90">61–90 Days</option>
                  <option value="91_180">91–180 Days</option>
                </select>
                <select value={expCompany} onChange={(e) => setExpCompany(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[200px]">
                  <option value="ALL">All Companies</option>
                  {uniqueCompanies.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <label className="text-xs text-slate-700 flex items-center gap-1.5">
                  <input type="checkbox" checked={expOnlyPos} onChange={(e) => setExpOnlyPos(e.target.checked)} />
                  Sirf Stock &gt; 0
                </label>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyExpiry()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800"
              >
                {copiedExp ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedExp ? 'Copied!' : expCompany !== 'ALL' ? 'Copy Claim Letter' : 'Copy Intimation Text'}</span>
              </button>
            </div>

            <TableCard title={`Company Expiry Risk Summary (${expiryReport.byCompany.length}) — click company to filter or copy claim`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Company</th>
                    <th className="text-right px-2 py-2 font-semibold">Batches</th>
                    <th className="text-right px-2 py-2 font-semibold">Expired</th>
                    <th className="text-right px-2 py-2 font-semibold">0–90 Days</th>
                    <th className="text-right px-2 py-2 font-semibold">91–180 Days</th>
                    <th className="text-right px-2 py-2 font-semibold">Total Risk</th>
                    <th className="text-right px-3 py-2 font-semibold print:hidden">Claim</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {expiryReport.byCompany.slice(0, 25).map((c) => (
                    <tr key={c.company} className="hover:bg-slate-50">
                      <td
                        className="px-3 py-1.5 font-medium text-slate-800 cursor-pointer hover:text-blue-700"
                        onClick={() => setExpCompany(c.company)}
                      >
                        {c.company}
                      </td>
                      <td className="px-2 py-1.5 text-right">{c.batches}</td>
                      <td className="px-2 py-1.5 text-right text-rose-700">{fmtPkr(c.expiredValue)}</td>
                      <td className="px-2 py-1.5 text-right text-amber-700">{fmtPkr(c.days90Value)}</td>
                      <td className="px-2 py-1.5 text-right text-blue-700">{fmtPkr(c.days180Value)}</td>
                      <td className="px-2 py-1.5 text-right font-bold">{fmtPkr(c.totalRiskValue)}</td>
                      <td className="px-3 py-1.5 text-right print:hidden">
                        <button
                          type="button"
                          onClick={() => void handleCopyCompanyClaim(c.company)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-[10px] font-semibold"
                        >
                          {copiedClaimComp === c.company ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedClaimComp === c.company ? 'Copied' : 'Copy'}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableCard>

            <div className="flex items-center gap-2 print:hidden">
              <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setExpViewMode('batches')}
                  className={`px-3 py-1.5 ${expViewMode === 'batches' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                >
                  Batch-wise ({filtered.length})
                </button>
                <button
                  type="button"
                  onClick={() => setExpViewMode('products')}
                  className={`px-3 py-1.5 ${expViewMode === 'products' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                >
                  Product-wise Summary
                </button>
              </div>
            </div>

            {expViewMode === 'products' ? (() => {
              const prodRows = getExpiryProductSummary({ ...expiryReport, rows: filtered });
              return (
                <TableCard title={`Product-wise Expiry Risk Summary (${prodRows.length} products)`}>
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Company</th>
                        <th className="text-left px-2 py-2 font-semibold">Product</th>
                        <th className="text-right px-2 py-2 font-semibold">Batches</th>
                        <th className="text-left px-2 py-2 font-semibold">Earliest Exp</th>
                        <th className="text-right px-2 py-2 font-semibold">Total Units</th>
                        <th className="text-right px-3 py-2 font-semibold">Total Risk Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {limitRows(prodRows).map((p) => (
                        <tr key={`${p.company}-${p.prodCode}-${p.prodName}`} className="hover:bg-slate-50">
                          <td className="px-3 py-1.5 text-slate-600 truncate max-w-[160px]">{p.company}</td>
                          <td className="px-2 py-1.5 font-medium text-slate-900">{p.prodName}</td>
                          <td className="px-2 py-1.5 text-right">{p.batchCount}</td>
                          <td className="px-2 py-1.5 font-mono">{p.earliestExpiry}</td>
                          <td className="px-2 py-1.5 text-right">{fmtNum(p.totalUnits)}</td>
                          <td className="px-3 py-1.5 text-right font-semibold text-rose-700">{fmtPkr(p.totalRiskValue)}</td>
                        </tr>
                      ))}
                      {prodRows.length === 0 && <EmptyRow cols={6} text="Is filter mein koi expiring product nahi." />}
                    </tbody>
                  </table>
                  {prodRows.length > 150 && !showAllRows && <ShowAllButton total={prodRows.length} onClick={() => setShowAllRows(true)} />}
                </TableCard>
              );
            })() : (
              <TableCard title={`Expiry Intimation Batches (${filtered.length})`}>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Company</th>
                      <th className="text-left px-2 py-2 font-semibold">Product</th>
                      <th className="text-left px-2 py-2 font-semibold">Batch</th>
                      <th className="text-left px-2 py-2 font-semibold">Expiry</th>
                      <th className="text-right px-2 py-2 font-semibold">Days</th>
                      <th className="text-right px-2 py-2 font-semibold">Units+B</th>
                      <th className="text-right px-2 py-2 font-semibold">TP</th>
                      <th className="text-right px-3 py-2 font-semibold">Risk Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {limitRows(filtered).map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 text-slate-600 truncate max-w-[160px]">{r.company}</td>
                        <td className="px-2 py-1.5 font-medium text-slate-900">{r.prodName}</td>
                        <td className="px-2 py-1.5 font-mono text-slate-600">{r.batchCode}</td>
                        <td className="px-2 py-1.5 font-mono">{r.expiryDate}</td>
                        <td className={`px-2 py-1.5 text-right font-semibold ${r.daysLeft < 0 ? 'text-rose-700' : r.daysLeft <= 90 ? 'text-amber-700' : 'text-blue-700'}`}>
                          {`${r.daysLeft}d`}
                        </td>
                        <td className="px-2 py-1.5 text-right">{r.closingUnits}{r.closingBonus > 0 ? `+${r.closingBonus}` : ''}</td>
                        <td className="px-2 py-1.5 text-right text-slate-500">{fmtNum(r.rate)}</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{fmtPkr(r.valueAtRisk)}</td>
                      </tr>
                    ))}
                    {filtered.length === 0 && <EmptyRow cols={8} text="Is filter mein koi expiring batch nahi." />}
                  </tbody>
                </table>
                {filtered.length > 150 && !showAllRows && <ShowAllButton total={filtered.length} onClick={() => setShowAllRows(true)} />}
              </TableCard>
            )}
          </div>
        );
      })()}

      {/* TAB 6: PARTY MONTHLY CLOSING */}
      {tab === 'monthly_closing' && closingReport && (() => {
        const filtered = closingReport.rows.filter((r) => {
          if (closingOnlyActive && r.opening === 0 && r.salesDr === 0 && r.recoveryCr === 0 && r.returnsCr === 0 && r.closing === 0) {
            return false;
          }
          if (closingStatus !== 'all' && r.status !== closingStatus) return false;
          if (!qLower) return true;
          return (
            r.custName.toLowerCase().includes(qLower) ||
            r.custCode.toLowerCase().includes(qLower) ||
            r.salesmanName.toLowerCase().includes(qLower) ||
            r.area.toLowerCase().includes(qLower)
          );
        });
        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 print:hidden">
              <select value={effectiveMonthlyKey} onChange={(e) => setMonthlyKey(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-mono">
                {avail.months.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <SearchInput value={search} onChange={setSearch} placeholder="Party / code / salesman / area..." />
              <select value={closingStatus} onChange={(e) => setClosingStatus(e.target.value as typeof closingStatus)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="all">All Status</option>
                <option value="Due">Due</option>
                <option value="Over Limit">Over Limit</option>
                <option value="Advance">Advance</option>
                <option value="Clear">Clear</option>
              </select>
              <label className="text-xs text-slate-700 flex items-center gap-1.5">
                <input type="checkbox" checked={closingOnlyActive} onChange={(e) => setClosingOnlyActive(e.target.checked)} />
                Hide Zero/Idle Parties
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <KpiCard label="Total Opening" value={fmtPkr(closingReport.totals.opening)} sub={`Month ${closingReport.monthKey}`} />
              <KpiCard label="Sales (+Dr)" value={fmtPkr(closingReport.totals.salesDr)} sub={`DN: ${fmtPkr(closingReport.totals.debitNotesDr)}`} tone="amber" />
              <KpiCard label="Returns (-Cr)" value={fmtPkr(closingReport.totals.returnsCr)} sub={`CN: ${fmtPkr(closingReport.totals.creditNotesCr)}`} tone="rose" />
              <KpiCard label="Recovery (-Cr)" value={fmtPkr(closingReport.totals.recoveryCr)} sub="Cash / Bank CRVs" tone="emerald" />
              <KpiCard label="Month-End Closing" value={fmtPkr(closingReport.totals.closing)} sub={`${filtered.length} parties`} tone="dark" />
            </div>

            <TableCard title={`Party Monthly Closing Sheet (${filtered.length} parties)`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Code</th>
                    <th className="text-left px-2 py-2 font-semibold">Party Name</th>
                    <th className="text-left px-2 py-2 font-semibold">Salesman</th>
                    <th className="text-right px-2 py-2 font-semibold">Opening</th>
                    <th className="text-right px-2 py-2 font-semibold">Sales (+)</th>
                    <th className="text-right px-2 py-2 font-semibold">Returns (-)</th>
                    <th className="text-right px-2 py-2 font-semibold">Recovery (-)</th>
                    <th className="text-right px-2 py-2 font-semibold">Closing</th>
                    <th className="text-left px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {limitRows(filtered).map((r) => (
                    <tr key={r.custCode} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5 font-mono text-slate-500">{r.custCode}</td>
                      <td className="px-2 py-1.5 font-medium text-slate-900">{r.custName}</td>
                      <td className="px-2 py-1.5 text-slate-600 truncate max-w-[140px]">{r.salesmanName || '-'}</td>
                      <td className="px-2 py-1.5 text-right">{fmtPkr(r.opening)}</td>
                      <td className="px-2 py-1.5 text-right">{fmtPkr(r.salesDr + r.debitNotesDr)}</td>
                      <td className="px-2 py-1.5 text-right text-rose-700">{fmtPkr(r.returnsCr + r.creditNotesCr)}</td>
                      <td className="px-2 py-1.5 text-right text-emerald-700">{fmtPkr(r.recoveryCr)}</td>
                      <td className="px-2 py-1.5 text-right font-bold">{fmtPkr(r.closing)}</td>
                      <td className="px-3 py-1.5">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                          r.status === 'Over Limit' ? 'bg-rose-100 text-rose-800' :
                          r.status === 'Due' ? 'bg-amber-50 text-amber-800' :
                          r.status === 'Advance' ? 'bg-blue-50 text-blue-800' :
                          'bg-emerald-50 text-emerald-800'
                        }`}>
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filtered.length > 150 && !showAllRows && <ShowAllButton total={filtered.length} onClick={() => setShowAllRows(true)} />}
            </TableCard>
          </div>
        );
      })()}

      {/* TAB 7: PARTY / COMP DROP UP DOWN */}
      {tab === 'drop_up_down' && dropReport && (() => {
        const filtered = dropReport.rows.filter(
          (r) =>
            (dropFilter === 'all' || r.status === dropFilter) &&
            (!qLower || r.label.toLowerCase().includes(qLower) || r.subLabel.toLowerCase().includes(qLower))
        );
        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 print:hidden">
              <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setDropMode('company')}
                  className={`px-3 py-1.5 ${dropMode === 'company' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                >
                  Company-wise
                </button>
                <button
                  type="button"
                  onClick={() => setDropMode('party')}
                  className={`px-3 py-1.5 ${dropMode === 'party' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                >
                  Party-wise
                </button>
              </div>
              <select value={dropPreset} onChange={(e) => setDropPreset(e.target.value as ComparisonPreset)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="half_month">1st Half vs 2nd Half (Current Month)</option>
                <option value="last_7_days">Last 7 Days vs Prev 7 Days</option>
                {avail.months.length >= 2 && <option value="auto_month">Current Month vs Prev Month</option>}
                <option value="custom">Custom Dates</option>
              </select>
              {dropPreset === 'custom' && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                  <input type="date" value={customA[0]} onChange={(e) => setCustomA([e.target.value, customA[1]])} className="px-1.5 py-1 border border-slate-300 rounded" />
                  <span>to</span>
                  <input type="date" value={customA[1]} onChange={(e) => setCustomA([customA[0], e.target.value])} className="px-1.5 py-1 border border-slate-300 rounded" />
                  <span className="font-sans font-bold px-1">vs</span>
                  <input type="date" value={customB[0]} onChange={(e) => setCustomB([e.target.value, customB[1]])} className="px-1.5 py-1 border border-slate-300 rounded" />
                  <span>to</span>
                  <input type="date" value={customB[1]} onChange={(e) => setCustomB([customB[0], e.target.value])} className="px-1.5 py-1 border border-slate-300 rounded" />
                </div>
              )}
              <SearchInput value={search} onChange={setSearch} placeholder={dropMode === 'company' ? 'Company...' : 'Party / code...'} />
              <select value={dropFilter} onChange={(e) => setDropFilter(e.target.value as TrendStatus | 'all')} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="all">All Status</option>
                <option value="dropped">Dropped (0 Sale)</option>
                <option value="down">Down (&le;-5%)</option>
                <option value="up">Up (&ge;+5%)</option>
                <option value="new">New Buyers</option>
                <option value="stable">Stable</option>
              </select>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <KpiCard label="Period A (Prev)" value={fmtPkr(dropReport.kpis.prevTotal)} sub={`${activePeriodA[0]} → ${activePeriodA[1]}`} />
              <KpiCard label="Period B (Curr)" value={fmtPkr(dropReport.kpis.currTotal)} sub={`${activePeriodB[0]} → ${activePeriodB[1]}`} tone="dark" />
              <KpiCard label="Net Variance" value={fmtPkr(dropReport.kpis.netDiff)} sub={dropReport.kpis.netPct !== null ? `${dropReport.kpis.netPct}%` : '-'} tone={dropReport.kpis.netDiff >= 0 ? 'emerald' : 'rose'} />
              <KpiCard label="Rising / New" value={`${dropReport.kpis.upCount} / ${dropReport.kpis.newCount}`} sub="Growing vs New" tone="emerald" />
              <KpiCard label="Down / Dropped" value={`${dropReport.kpis.downCount} / ${dropReport.kpis.droppedCount}`} sub="Action needed" tone="rose" />
            </div>

            <TableCard title={`${dropMode === 'company' ? 'Company' : 'Party'} Drop / Up / Down Comparison (${filtered.length})`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">{dropMode === 'company' ? 'Company' : 'Party'}</th>
                    <th className="text-right px-2 py-2 font-semibold">Period A</th>
                    <th className="text-right px-2 py-2 font-semibold">Period B</th>
                    <th className="text-right px-2 py-2 font-semibold">Diff (Rs.)</th>
                    <th className="text-right px-2 py-2 font-semibold">%</th>
                    <th className="text-right px-2 py-2 font-semibold">Unit Diff</th>
                    <th className="text-left px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {limitRows(filtered).map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50">
                      <td className="px-3 py-1.5">
                        <div className="font-medium text-slate-900">{r.label}</div>
                        {r.subLabel && <div className="text-[10px] text-slate-500">{r.subLabel}</div>}
                      </td>
                      <td className="px-2 py-1.5 text-right text-slate-600">{fmtPkr(r.prevValue)}</td>
                      <td className="px-2 py-1.5 text-right font-semibold">{fmtPkr(r.currValue)}</td>
                      <td className={`px-2 py-1.5 text-right font-bold ${r.diffValue < 0 ? 'text-rose-700' : r.diffValue > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>
                        <span className="inline-flex items-center gap-0.5 justify-end">
                          {r.diffValue > 0 && <ArrowUpRight className="w-3 h-3" />}
                          {r.diffValue < 0 && <ArrowDownRight className="w-3 h-3" />}
                          {fmtPkr(r.diffValue)}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right">{r.pctChange !== null ? `${r.pctChange}%` : 'NEW'}</td>
                      <td className="px-2 py-1.5 text-right text-slate-600">{r.unitDiff > 0 ? `+${r.unitDiff}` : r.unitDiff}</td>
                      <td className="px-3 py-1.5">
                        <span className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded ${
                          r.status === 'dropped' ? 'bg-rose-600 text-white' :
                          r.status === 'down' ? 'bg-rose-100 text-rose-800' :
                          r.status === 'up' ? 'bg-emerald-100 text-emerald-800' :
                          r.status === 'new' ? 'bg-blue-100 text-blue-800' :
                          'bg-slate-100 text-slate-600'
                        }`}>
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filtered.length > 150 && !showAllRows && <ShowAllButton total={filtered.length} onClick={() => setShowAllRows(true)} />}
            </TableCard>
          </div>
        );
      })()}

      {/* EXTENDED REPORTS: WEEKLY, SALESMAN, AREA/CITY, COMPANY, RECOVERY FOLLOW-UP, ALL SALES */}
      {tab === 'weekly' && (
        <WeeklySummaryPanel
          data={scopedData}
          fromIso={extActiveFrom}
          toIso={extActiveTo}
          filterBar={
            <PeriodFilterBar
              preset={extPreset}
              onPresetChange={setExtPreset}
              fromDate={extFrom}
              toDate={extTo}
              onFromChange={setExtFrom}
              onToChange={setExtTo}
            />
          }
        />
      )}

      {tab === 'salesman' && (
        <SalesmanSummaryPanel
          data={scopedData}
          fromIso={extActiveFrom}
          toIso={extActiveTo}
          search={search}
          filterBar={
            <PeriodFilterBar
              preset={extPreset}
              onPresetChange={setExtPreset}
              fromDate={extFrom}
              toDate={extTo}
              onFromChange={setExtFrom}
              onToChange={setExtTo}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Salesman / top area..."
            />
          }
        />
      )}

      {tab === 'area' && (
        <AreaSummaryPanel
          data={scopedData}
          fromIso={extActiveFrom}
          toIso={extActiveTo}
          granularity={areaGranularity}
          search={search}
          showAllRows={showAllRows}
          onShowAll={() => setShowAllRows(true)}
          filterBar={
            <PeriodFilterBar
              preset={extPreset}
              onPresetChange={setExtPreset}
              fromDate={extFrom}
              toDate={extTo}
              onFromChange={setExtFrom}
              onToChange={setExtTo}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Area / city / salesman..."
              extra={
                <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setAreaGranularity('area')}
                    className={`px-2.5 py-1.5 ${areaGranularity === 'area' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                  >
                    Area / Route
                  </button>
                  <button
                    type="button"
                    onClick={() => setAreaGranularity('city')}
                    className={`px-2.5 py-1.5 ${areaGranularity === 'city' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
                  >
                    City-wise
                  </button>
                </div>
              }
            />
          }
        />
      )}

      {tab === 'company' && (
        <CompanySummaryPanel
          data={scopedData}
          fromIso={extActiveFrom}
          toIso={extActiveTo}
          latestDate={avail.latestDate}
          search={search}
          showAllRows={showAllRows}
          onShowAll={() => setShowAllRows(true)}
          onOpenExpiryForCompany={(comp) => {
            setExpCompany(comp);
            setTab('expiry_intimation');
            setShowAllRows(false);
            setSearch('');
          }}
          filterBar={
            <PeriodFilterBar
              preset={extPreset}
              onPresetChange={setExtPreset}
              fromDate={extFrom}
              toDate={extTo}
              onFromChange={setExtFrom}
              onToChange={setExtTo}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Company / top product..."
            />
          }
        />
      )}

      {tab === 'recovery_action' && (
        <RecoveryActionPanel
          companyName={companyName}
          data={scopedData}
          fromIso={extActiveFrom}
          toIso={extActiveTo}
          search={search}
          minBalance={recMinBal}
          onMinBalanceChange={setRecMinBal}
          priorityFilter={recPriority}
          onPriorityFilterChange={setRecPriority}
          showAllRows={showAllRows}
          onShowAll={() => setShowAllRows(true)}
          onOpenLedger={(code) => {
            setSelectedPartyCode(code);
            setTab('customer_ledger');
            setShowAllRows(false);
          }}
          filterBar={
            <PeriodFilterBar
              preset={extPreset}
              onPresetChange={setExtPreset}
              fromDate={extFrom}
              toDate={extTo}
              onFromChange={setExtFrom}
              onToChange={setExtTo}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Party / code / area / salesman..."
            />
          }
        />
      )}

      {tab === 'all_sales' && (
        <AllSalesRegisterPanel
          data={scopedData}
          mode={salesMode}
          onModeChange={(m) => {
            setSalesMode(m);
            setShowAllRows(false);
          }}
          fromIso={extActiveFrom}
          toIso={extActiveTo}
          company={salesComp}
          onCompanyChange={setSalesComp}
          salesman={salesSm}
          onSalesmanChange={setSalesSm}
          area={salesArea}
          onAreaChange={setSalesArea}
          search={search}
          showAllRows={showAllRows}
          onShowAll={() => setShowAllRows(true)}
          filterBar={
            <PeriodFilterBar
              preset={extPreset}
              onPresetChange={setExtPreset}
              fromDate={extFrom}
              toDate={extTo}
              onFromChange={setExtFrom}
              onToChange={setExtTo}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Invoice / party / product / batch..."
            />
          }
        />
      )}
    </div>
  );
}

function KpiCard({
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

function TableCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50/70 text-xs font-bold text-slate-800">
        {title}
      </div>
      <div className="overflow-x-auto max-h-[520px]">{children}</div>
    </section>
  );
}

function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative">
      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
      />
    </div>
  );
}

function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className="px-3 py-6 text-center text-xs text-slate-500">
        {text}
      </td>
    </tr>
  );
}

function ShowAllButton({ total, onClick }: { total: number; onClick: () => void }) {
  return (
    <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 text-center print:hidden">
      <button type="button" onClick={onClick} className="text-xs font-semibold text-slate-800 hover:underline">
        Show all {total.toLocaleString()} rows
      </button>
    </div>
  );
}
