import { useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Search,
} from 'lucide-react';
import {
  CashBookEntry,
  Customer,
  DistributionSale,
  Invoice,
  PartyLedgerNote,
  RecoveryVoucher,
  SalesRep,
} from '../../types/erp';
import {
  buildPartyWiseBalanceReport,
  buildRecoveryAnalytics,
  buildSalesmanPartySummary,
  buildUnifiedInvoices,
  InvoiceBalanceFilter,
  invoiceMatchesSalesman,
} from '../../lib/recoveryEngine';
import {
  createRecoveryReportPdfFile,
  exportRecoveryReportPdf,
  exportRecoveryTableExcel,
} from '../../lib/recoveryExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';

interface RecoveryReportsViewProps {
  companyName: string;
  currency: string;
  customers: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  cashBookEntries: CashBookEntry[];
  salesReps: SalesRep[];
}

type ReportTab = 'party_balance' | 'invoice_balance' | 'salesman_summary' | 'analytics_10';
type AnalyticsKey =
  | 'daily_salesman_recovery'
  | 'monthly_salesman_recovery'
  | 'party_collection'
  | 'area_collection'
  | 'city_collection'
  | 'overdue_recovery'
  | 'invoice_outstanding'
  | 'salesman_outstanding'
  | 'collection_vs_sales'
  | 'cash_collection_summary';

const ANALYTICS_META: Array<{ key: AnalyticsKey; label: string }> = [
  { key: 'daily_salesman_recovery', label: '1. Daily Salesman Recovery' },
  { key: 'monthly_salesman_recovery', label: '2. Monthly Salesman Recovery' },
  { key: 'party_collection', label: '3. Party-wise Collection' },
  { key: 'area_collection', label: '4. Area-wise Collection' },
  { key: 'city_collection', label: '5. City-wise Collection' },
  { key: 'overdue_recovery', label: '6. Overdue Recovery' },
  { key: 'invoice_outstanding', label: '7. Invoice-wise Outstanding' },
  { key: 'salesman_outstanding', label: '8. Salesman-wise Outstanding' },
  { key: 'collection_vs_sales', label: '9. Collection vs Sales Performance' },
  { key: 'cash_collection_summary', label: '10. Cash Collection Summary' },
];

const fmtMoney = (n: number) =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

function CompactMultiFilter({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const filtered = options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="relative">
      <div className="flex items-center justify-between mb-1">
        <label className="text-[11px] font-semibold text-slate-600">{label}</label>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[10px] font-semibold text-blue-700 hover:underline"
          >
            Clear
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="w-full px-2.5 py-1.5 text-left text-xs bg-white border border-slate-300 rounded-lg flex items-center justify-between"
      >
        <span className="truncate">
          {selected.length === 0 ? `All ${label}` : `${selected.length} selected`}
        </span>
        <span className="text-[10px] text-slate-400">▼</span>
      </button>
      {open && (
        <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-300 rounded-lg shadow-lg z-30 p-2 space-y-1.5">
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter..."
            className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
          />
          <div className="max-h-40 overflow-y-auto space-y-0.5">
            {filtered.map((opt) => (
              <label
                key={opt}
                className="flex items-center gap-2 px-1.5 py-1 text-xs hover:bg-slate-50 rounded cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(opt)}
                  onChange={() =>
                    onChange(
                      selected.includes(opt)
                        ? selected.filter((x) => x !== opt)
                        : [...selected, opt]
                    )
                  }
                  className="rounded border-slate-300"
                />
                <span className="truncate">{opt}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="w-full py-1 text-[11px] font-semibold bg-slate-900 text-white rounded"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}

export function RecoveryReportsView({
  companyName,
  currency,
  customers,
  distributionSales,
  invoices,
  recoveryVouchers,
  partyLedgerNotes,
  cashBookEntries,
  salesReps,
}: RecoveryReportsViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const [activeTab, setActiveTab] = useState<ReportTab>('party_balance');

  // Shared Date Range
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Module 2 Multi-Select Filters
  const [selAreas, setSelAreas] = useState<string[]>([]);
  const [selCities, setSelCities] = useState<string[]>([]);
  const [selRegions, setSelRegions] = useState<string[]>([]);
  const [selParties, setSelParties] = useState<string[]>([]);
  const [selSalesmen, setSelSalesmen] = useState<string[]>([]);

  // Module 3 Filters (EXACTLY 3 Status Filters: ALL | UNPAID | PAID)
  const [invoiceStatus, setInvoiceStatus] = useState<InvoiceBalanceFilter>('ALL');
  const [invSalesman, setInvSalesman] = useState<string>('ALL');
  const [invParty, setInvParty] = useState<string>('ALL');
  const [invCity, setInvCity] = useState<string>('ALL');
  const [invArea, setInvArea] = useState<string>('ALL');
  const [invSearch, setInvSearch] = useState<string>('');

  // Module 6 Summary Filters & Grouping
  const [sumGroupBy, setSumGroupBy] = useState<'salesman' | 'area' | 'city'>('salesman');
  const [sumSalesman, setSumSalesman] = useState<string>('ALL');
  const [sumArea, setSumArea] = useState<string>('ALL');
  const [sumCity, setSumCity] = useState<string>('ALL');

  // Module 10 Selector
  const [analyticsKey, setAnalyticsKey] = useState<AnalyticsKey>('daily_salesman_recovery');
  const [analyticsSalesman, setAnalyticsSalesman] = useState<string>('ALL');

  const unifiedInvoices = useMemo(
    () =>
      buildUnifiedInvoices({
        distributionSales,
        invoices,
        customers,
        recoveryVouchers,
        cashBookEntries,
        salesReps,
      }),
    [distributionSales, invoices, customers, recoveryVouchers, cashBookEntries, salesReps]
  );

  const filterCatalog = useMemo(() => {
    const areas = new Set<string>();
    const cities = new Set<string>();
    const regions = new Set<string>();
    const parties = new Set<string>();
    const salesmen = new Set<string>();
    salesReps.forEach((r) => salesmen.add(r.repName));
    unifiedInvoices.forEach((i) => {
      areas.add(i.area);
      cities.add(i.city);
      regions.add(i.region);
      parties.add(i.ledgerCustName);
      salesmen.add(i.salesmanName);
    });
    return {
      areas: Array.from(areas).filter(Boolean).sort(),
      cities: Array.from(cities).filter(Boolean).sort(),
      regions: Array.from(regions).filter(Boolean).sort(),
      parties: Array.from(parties).filter(Boolean).sort(),
      salesmen: Array.from(salesmen).filter(Boolean).sort(),
    };
  }, [unifiedInvoices, salesReps]);

  // Module 2 Dataset
  const partyBalanceRows = useMemo(
    () =>
      buildPartyWiseBalanceReport({
        unifiedInvoices,
        partyLedgerNotes,
        recoveryVouchers,
        customers,
        distributionSales,
        salesReps,
        filters: {
          areas: selAreas,
          cities: selCities,
          regions: selRegions,
          parties: selParties,
          salesmen: selSalesmen,
          fromDate,
          toDate,
        },
      }),
    [
      unifiedInvoices,
      partyLedgerNotes,
      recoveryVouchers,
      customers,
      distributionSales,
      salesReps,
      selAreas,
      selCities,
      selRegions,
      selParties,
      selSalesmen,
      fromDate,
      toDate,
    ]
  );

  // Module 3 Dataset (ALL | UNPAID | PAID)
  const invoiceBalanceRows = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return unifiedInvoices.filter((inv) => {
      if (fromDate && inv.issueDate < fromDate) return false;
      if (toDate && inv.issueDate > toDate) return false;
      if (invoiceStatus !== 'ALL' && inv.balanceStatus !== invoiceStatus) return false;
      if (invSalesman !== 'ALL' && !invoiceMatchesSalesman(inv, invSalesman, salesReps)) return false;
      if (invParty !== 'ALL' && inv.ledgerCustName !== invParty) return false;
      if (invCity !== 'ALL' && inv.city !== invCity) return false;
      if (invArea !== 'ALL' && inv.area !== invArea) return false;
      if (
        q &&
        !inv.invoiceNo.toLowerCase().includes(q) &&
        !inv.ledgerCustName.toLowerCase().includes(q) &&
        !inv.ledgerCustCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    unifiedInvoices,
    fromDate,
    toDate,
    invoiceStatus,
    invSalesman,
    invParty,
    invCity,
    invArea,
    invSearch,
    salesReps,
  ]);

  // Module 6 Dataset & Grouping
  const salesmanSummaryRows = useMemo(
    () =>
      buildSalesmanPartySummary({
        unifiedInvoices,
        salesReps,
        customers,
        distributionSales,
        salesmanFilter: sumSalesman,
        areaFilter: sumArea,
        cityFilter: sumCity,
        fromDate,
        toDate,
      }),
    [unifiedInvoices, salesReps, customers, distributionSales, sumSalesman, sumArea, sumCity, fromDate, toDate]
  );

  const groupedSummary = useMemo(() => {
    const groups = new Map<
      string,
      {
        groupLabel: string;
        rows: typeof salesmanSummaryRows;
        totalSales: number;
        totalReceived: number;
        totalOutstanding: number;
        overdueAmount: number;
      }
    >();
    for (const r of salesmanSummaryRows) {
      const key =
        sumGroupBy === 'salesman' ? r.salesmanName : sumGroupBy === 'area' ? r.area : r.city;
      const g = groups.get(key) || {
        groupLabel: key,
        rows: [],
        totalSales: 0,
        totalReceived: 0,
        totalOutstanding: 0,
        overdueAmount: 0,
      };
      g.rows.push(r);
      g.totalSales += r.totalSales;
      g.totalReceived += r.totalReceived;
      g.totalOutstanding += r.totalOutstanding;
      g.overdueAmount += r.overdueAmount;
      groups.set(key, g);
    }
    return Array.from(groups.values()).sort((a, b) => b.totalOutstanding - a.totalOutstanding);
  }, [salesmanSummaryRows, sumGroupBy]);

  // Module 10 Analytics Bundle
  const analytics = useMemo(
    () =>
      buildRecoveryAnalytics({
        unifiedInvoices,
        recoveryVouchers,
        salesReps,
        fromDate,
        toDate,
        salesmanFilter: analyticsSalesman,
      }),
    [unifiedInvoices, recoveryVouchers, salesReps, fromDate, toDate, analyticsSalesman]
  );

  // Unified Export Payload for Active Tab
  const activeExportData = useMemo((): {
    fileName: string;
    title: string;
    subtitle: string;
    headers: string[];
    rows: (string | number)[][];
    excelRows: Record<string, string | number>[];
  } => {
    const dateSub = `${fromDate || 'Start'} to ${toDate || 'Today'}`;
    if (activeTab === 'party_balance') {
      return {
        fileName: 'Party-Wise-Balance-Report',
        title: 'PARTY WISE BALANCE REPORT',
        subtitle: `Period: ${dateSub} · Parties: ${partyBalanceRows.length}`,
        headers: ['Code', 'Party Name', 'Area', 'City', 'Region', 'Salesmen', 'Sales', 'Received', 'Outstanding', 'Overdue'],
        rows: partyBalanceRows.map((r) => [
          r.custCode,
          r.accountOn === 'fake' ? `${r.custName} (${r.settlementPartyName})` : r.custName,
          r.area,
          r.city,
          r.region,
          r.salesmen.join(', '),
          fmtMoney(r.totalSales),
          fmtMoney(r.totalReceived),
          fmtMoney(r.outstandingAmount),
          fmtMoney(r.overdueAmount),
        ]),
        excelRows: partyBalanceRows.map((r) => ({
          Code: r.custCode,
          PartyName: r.custName,
          SettlementParty: r.settlementPartyName,
          Area: r.area,
          City: r.city,
          Region: r.region,
          Salesmen: r.salesmen.join(', '),
          OpeningDebits: r.openingAndDebits,
          TotalSales: r.totalSales,
          TotalReceived: r.totalReceived,
          ReturnsCredits: r.returnsAndCredits,
          Outstanding: r.outstandingAmount,
          Overdue: r.overdueAmount,
        })),
      };
    }

    if (activeTab === 'invoice_balance') {
      return {
        fileName: `Invoice-Balance-${invoiceStatus}`,
        title: `INVOICE WISE BALANCE REPORT (${invoiceStatus})`,
        subtitle: `Period: ${dateSub} · Invoices: ${invoiceBalanceRows.length}`,
        headers: ['Invoice #', 'Inv Date', 'Due Date', 'Rem Days', 'Overdue Days', 'Party', 'Salesman', 'Area', 'Inv Amt', 'Received', 'Outstanding', 'Status'],
        rows: invoiceBalanceRows.map((i) => [
          i.invoiceNo,
          i.issueDate,
          i.dueDate,
          i.remainingDays,
          i.overdueDays,
          i.ledgerCustName,
          i.salesmanName,
          i.area,
          fmtMoney(i.originalAmount),
          fmtMoney(i.receivedAmount),
          fmtMoney(i.outstandingAmount),
          i.balanceStatus,
        ]),
        excelRows: invoiceBalanceRows.map((i) => ({
          InvoiceNo: i.invoiceNo,
          InvoiceDate: i.issueDate,
          DueDate: i.dueDate,
          RemainingDays: i.remainingDays,
          OverdueDays: i.overdueDays,
          PartyCode: i.ledgerCustCode,
          PartyName: i.ledgerCustName,
          Salesman: i.salesmanName,
          Area: i.area,
          City: i.city,
          InvoiceAmount: i.originalAmount,
          ReceivedAmount: i.receivedAmount,
          OutstandingAmount: i.outstandingAmount,
          Status: i.balanceStatus,
        })),
      };
    }

    if (activeTab === 'salesman_summary') {
      return {
        fileName: `Salesman-Party-Balance-Summary`,
        title: `PARTY WISE BALANCE SUMMARY UNDER SALESMAN (Grouped by ${sumGroupBy.toUpperCase()})`,
        subtitle: `Period: ${dateSub} · Rows: ${salesmanSummaryRows.length}`,
        headers: ['Salesman', 'Party', 'Area', 'City', 'Invoices', 'Total Sales', 'Total Received', 'Total Outstanding', 'Overdue Amount'],
        rows: salesmanSummaryRows.map((r) => [
          r.salesmanName,
          r.custName,
          r.area,
          r.city,
          `${r.unpaidCount}/${r.invoiceCount}`,
          fmtMoney(r.totalSales),
          fmtMoney(r.totalReceived),
          fmtMoney(r.totalOutstanding),
          fmtMoney(r.overdueAmount),
        ]),
        excelRows: salesmanSummaryRows.map((r) => ({
          Salesman: r.salesmanName,
          PartyCode: r.custCode,
          PartyName: r.custName,
          Area: r.area,
          City: r.city,
          TotalInvoices: r.invoiceCount,
          UnpaidInvoices: r.unpaidCount,
          TotalSales: r.totalSales,
          TotalReceived: r.totalReceived,
          TotalOutstanding: r.totalOutstanding,
          OverdueAmount: r.overdueAmount,
        })),
      };
    }

    // Module 10 Reports
    const label = ANALYTICS_META.find((m) => m.key === analyticsKey)?.label || analyticsKey;
    switch (analyticsKey) {
      case 'daily_salesman_recovery':
        return {
          fileName: 'Daily-Salesman-Recovery',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Date', 'Salesman', 'Vouchers', 'Parties', 'Invoices', 'Collected Amount'],
          rows: analytics.dailySalesmanRecovery.map((r) => [r.date, r.salesmanName, r.vouchers, r.parties, r.invoices, fmtMoney(r.collectedAmount)]),
          excelRows: analytics.dailySalesmanRecovery.map((r) => ({ Date: r.date, Salesman: r.salesmanName, Vouchers: r.vouchers, Parties: r.parties, Invoices: r.invoices, Collected: r.collectedAmount })),
        };
      case 'monthly_salesman_recovery':
        return {
          fileName: 'Monthly-Salesman-Recovery',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Month', 'Salesman', 'Vouchers', 'Total Sales', 'Collected', 'Recovery %'],
          rows: analytics.monthlySalesmanRecovery.map((r) => [r.monthKey, r.salesmanName, r.vouchers, fmtMoney(r.totalSales), fmtMoney(r.collectedAmount), `${r.recoveryPct}%`]),
          excelRows: analytics.monthlySalesmanRecovery.map((r) => ({ Month: r.monthKey, Salesman: r.salesmanName, Vouchers: r.vouchers, TotalSales: r.totalSales, Collected: r.collectedAmount, RecoveryPct: r.recoveryPct })),
        };
      case 'party_collection':
        return {
          fileName: 'Party-Wise-Collection',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Code', 'Party Name', 'Settlement Party', 'Area', 'City', 'Vouchers', 'Collected Amount'],
          rows: analytics.partyWiseCollection.map((r) => [r.custCode, r.custName, r.settlementPartyName, r.area, r.city, r.vouchers, fmtMoney(r.collectedAmount)]),
          excelRows: analytics.partyWiseCollection.map((r) => ({ Code: r.custCode, Party: r.custName, Settlement: r.settlementPartyName, Area: r.area, City: r.city, Vouchers: r.vouchers, Collected: r.collectedAmount })),
        };
      case 'area_collection':
        return {
          fileName: 'Area-Wise-Collection',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Area', 'City', 'Parties', 'Vouchers', 'Collected Amount'],
          rows: analytics.areaWiseCollection.map((r) => [r.area, r.city, r.parties, r.vouchers, fmtMoney(r.collectedAmount)]),
          excelRows: analytics.areaWiseCollection.map((r) => ({ Area: r.area, City: r.city, Parties: r.parties, Vouchers: r.vouchers, Collected: r.collectedAmount })),
        };
      case 'city_collection':
        return {
          fileName: 'City-Wise-Collection',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['City', 'Parties', 'Vouchers', 'Collected Amount'],
          rows: analytics.cityWiseCollection.map((r) => [r.city, r.parties, r.vouchers, fmtMoney(r.collectedAmount)]),
          excelRows: analytics.cityWiseCollection.map((r) => ({ City: r.city, Parties: r.parties, Vouchers: r.vouchers, Collected: r.collectedAmount })),
        };
      case 'overdue_recovery':
        return {
          fileName: 'Overdue-Recovery-Report',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Invoice #', 'Due Date', 'Overdue Days', 'Party', 'Salesman', 'Area', 'Orig Amt', 'Received', 'Outstanding'],
          rows: analytics.overdueRecovery.map((r) => [r.invoiceNo, r.dueDate, r.overdueDays, r.custName, r.salesmanName, r.area, fmtMoney(r.originalAmount), fmtMoney(r.receivedAmount), fmtMoney(r.outstandingAmount)]),
          excelRows: analytics.overdueRecovery.map((r) => ({ InvoiceNo: r.invoiceNo, DueDate: r.dueDate, OverdueDays: r.overdueDays, Party: r.custName, Salesman: r.salesmanName, Area: r.area, Original: r.originalAmount, Received: r.receivedAmount, Outstanding: r.outstandingAmount })),
        };
      case 'invoice_outstanding':
        return {
          fileName: 'Invoice-Wise-Outstanding',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Invoice #', 'Date', 'Due Date', 'Party', 'Salesman', 'Inv Amt', 'Received', 'Outstanding'],
          rows: analytics.invoiceWiseOutstanding.map((r) => [r.invoiceNo, r.issueDate, r.dueDate, r.ledgerCustName, r.salesmanName, fmtMoney(r.originalAmount), fmtMoney(r.receivedAmount), fmtMoney(r.outstandingAmount)]),
          excelRows: analytics.invoiceWiseOutstanding.map((r) => ({ InvoiceNo: r.invoiceNo, Date: r.issueDate, DueDate: r.dueDate, Party: r.ledgerCustName, Salesman: r.salesmanName, Original: r.originalAmount, Received: r.receivedAmount, Outstanding: r.outstandingAmount })),
        };
      case 'salesman_outstanding':
        return {
          fileName: 'Salesman-Wise-Outstanding',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Salesman', 'Parties', 'Invoices', 'Unpaid', 'Total Sales', 'Total Received', 'Total Outstanding', 'Overdue'],
          rows: analytics.salesmanWiseOutstanding.map((r) => [r.salesmanName, r.parties, r.invoiceCount, r.unpaidCount, fmtMoney(r.totalSales), fmtMoney(r.totalReceived), fmtMoney(r.totalOutstanding), fmtMoney(r.overdueAmount)]),
          excelRows: analytics.salesmanWiseOutstanding.map((r) => ({ Salesman: r.salesmanName, Parties: r.parties, Invoices: r.invoiceCount, Unpaid: r.unpaidCount, Sales: r.totalSales, Received: r.totalReceived, Outstanding: r.totalOutstanding, Overdue: r.overdueAmount })),
        };
      case 'collection_vs_sales':
        return {
          fileName: 'Collection-vs-Sales-Performance',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Salesman', 'Total Sales', 'Total Collected', 'Total Outstanding', 'Recovery Ratio %'],
          rows: analytics.collectionVsSalesPerformance.map((r) => [r.salesmanName, fmtMoney(r.totalSales), fmtMoney(r.totalCollected), fmtMoney(r.totalOutstanding), `${r.recoveryRatioPct}%`]),
          excelRows: analytics.collectionVsSalesPerformance.map((r) => ({ Salesman: r.salesmanName, TotalSales: r.totalSales, TotalCollected: r.totalCollected, TotalOutstanding: r.totalOutstanding, RecoveryRatioPct: r.recoveryRatioPct })),
        };
      case 'cash_collection_summary':
        return {
          fileName: 'Cash-Collection-Summary',
          title: label.toUpperCase(),
          subtitle: `Period: ${dateSub}`,
          headers: ['Voucher #', 'Date', 'Type', 'Salesman', 'Account', 'Method', 'Parties', 'Invoices', 'Amount', 'Status'],
          rows: analytics.cashCollectionSummary.map((r) => [r.voucherNo, r.voucherDate, r.voucherType, r.salesmanName, `${r.accountType} · ${r.accountName}`, r.paymentMethod, r.partyCount, r.invoiceCount, fmtMoney(r.totalAmount), r.status]),
          excelRows: analytics.cashCollectionSummary.map((r) => ({ VoucherNo: r.voucherNo, Date: r.voucherDate, Type: r.voucherType, Salesman: r.salesmanName, AccountType: r.accountType, AccountName: r.accountName, Method: r.paymentMethod, Parties: r.partyCount, Invoices: r.invoiceCount, Amount: r.totalAmount, Status: r.status })),
        };
    }
  }, [
    activeTab,
    fromDate,
    toDate,
    partyBalanceRows,
    invoiceStatus,
    invoiceBalanceRows,
    sumGroupBy,
    salesmanSummaryRows,
    analyticsKey,
    analytics,
  ]);

  return (
    <div className="space-y-5">
      {/* Top Bar: Sub-Navigation & Global Exports */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-slate-800" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Recovery, Balance & Collection Reports
              </h2>
              <p className="text-xs text-slate-500">
                Party Balance, Invoice Balance (ALL / UNPAID / PAID), Salesman Summary, and 10 Recovery Performance Reports.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportRecoveryTableExcel(
                  activeExportData.fileName,
                  activeExportData.title,
                  activeExportData.excelRows
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportRecoveryReportPdf({
                  fileName: activeExportData.fileName,
                  companyName,
                  title: activeExportData.title,
                  subtitle: activeExportData.subtitle,
                  headers: activeExportData.headers,
                  rows: activeExportData.rows,
                  landscape: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5 text-slate-700" />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              onClick={() => {
                openWhatsAppPdf({
                  title: activeExportData.title,
                  defaultMessage: `${activeExportData.title}\n${activeExportData.subtitle}`,
                  buildFile: () =>
                    createRecoveryReportPdfFile({
                      fileName: activeExportData.fileName,
                      companyName,
                      title: activeExportData.title,
                      subtitle: activeExportData.subtitle,
                      headers: activeExportData.headers,
                      rows: activeExportData.rows,
                      landscape: true,
                    }),
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
            </button>
          </div>
        </div>

        {/* Report Section Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-lg">
            {[
              { id: 'party_balance' as const, label: 'Party Wise Balance' },
              { id: 'invoice_balance' as const, label: 'Invoice Wise Balance' },
              { id: 'salesman_summary' as const, label: 'Party Summary Under Salesman' },
              { id: 'analytics_10' as const, label: '10 Recovery Analytics' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === t.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">From:</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1 border border-slate-300 rounded-md"
            />
            <span className="text-slate-500 font-medium">To:</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1 border border-slate-300 rounded-md"
            />
          </div>
        </div>

        {/* Module-Specific Filters */}
        {activeTab === 'party_balance' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
            <CompactMultiFilter label="Areas" options={filterCatalog.areas} selected={selAreas} onChange={setSelAreas} />
            <CompactMultiFilter label="Parties" options={filterCatalog.parties} selected={selParties} onChange={setSelParties} />
            <CompactMultiFilter label="Cities" options={filterCatalog.cities} selected={selCities} onChange={setSelCities} />
            <CompactMultiFilter label="Regions" options={filterCatalog.regions} selected={selRegions} onChange={setSelRegions} />
            <CompactMultiFilter label="Salesmen" options={filterCatalog.salesmen} selected={selSalesmen} onChange={setSelSalesmen} />
          </div>
        )}

        {activeTab === 'invoice_balance' && (
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* EXACTLY THREE STATUS FILTERS: ALL | UNPAID | PAID */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Status Filter:</span>
                <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                  {(['ALL', 'UNPAID', 'PAID'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setInvoiceStatus(status)}
                      className={`px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors ${
                        invoiceStatus === status
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {status}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-slate-500">
                  (Even Rs. 1 outstanding = UNPAID · 0 outstanding = PAID)
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={invSearch}
                  onChange={(e) => setInvSearch(e.target.value)}
                  placeholder="Search invoice # or party..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Salesman</label>
                <select value={invSalesman} onChange={(e) => setInvSalesman(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="ALL">All Salesmen</option>
                  {filterCatalog.salesmen.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Party</label>
                <select value={invParty} onChange={(e) => setInvParty(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="ALL">All Parties</option>
                  {filterCatalog.parties.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">City</label>
                <select value={invCity} onChange={(e) => setInvCity(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="ALL">All Cities</option>
                  {filterCatalog.cities.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Area</label>
                <select value={invArea} onChange={(e) => setInvArea(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="ALL">All Areas</option>
                  {filterCatalog.areas.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'salesman_summary' && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Group By</label>
              <select value={sumGroupBy} onChange={(e) => setSumGroupBy(e.target.value as 'salesman' | 'area' | 'city')} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-semibold">
                <option value="salesman">Salesman</option>
                <option value="area">Area</option>
                <option value="city">City</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Salesman</label>
              <select value={sumSalesman} onChange={(e) => setSumSalesman(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="ALL">All Salesmen</option>
                {filterCatalog.salesmen.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Area</label>
              <select value={sumArea} onChange={(e) => setSumArea(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="ALL">All Areas</option>
                {filterCatalog.areas.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">City</label>
              <select value={sumCity} onChange={(e) => setSumCity(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="ALL">All Cities</option>
                {filterCatalog.cities.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
        )}

        {activeTab === 'analytics_10' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Select Report (1–10)
              </label>
              <select
                value={analyticsKey}
                onChange={(e) => setAnalyticsKey(e.target.value as AnalyticsKey)}
                className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                {ANALYTICS_META.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Salesman Filter
              </label>
              <select
                value={analyticsSalesman}
                onChange={(e) => setAnalyticsSalesman(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Salesmen</option>
                {filterCatalog.salesmen.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Report Data Tables */}
      {activeTab === 'party_balance' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-700">
            <span>Party Wise Balance Report ({partyBalanceRows.length} parties)</span>
            <span className="font-mono tabular-nums">
              Total Outstanding: {currency}{' '}
              {fmtMoney(partyBalanceRows.reduce((s, r) => s + r.outstandingAmount, 0))} · Overdue:{' '}
              {currency} {fmtMoney(partyBalanceRows.reduce((s, r) => s + r.overdueAmount, 0))}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">Code</th>
                  <th className="py-2.5 px-3">Party Name</th>
                  <th className="py-2.5 px-3">Area / City / Region</th>
                  <th className="py-2.5 px-3">Salesmen</th>
                  <th className="py-2.5 px-3 text-right">Sales</th>
                  <th className="py-2.5 px-3 text-right">Received</th>
                  <th className="py-2.5 px-3 text-right">Outstanding</th>
                  <th className="py-2.5 px-3 text-right">Overdue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {partyBalanceRows.map((r) => (
                  <tr key={`${r.custCode}_${r.custName}`} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono text-slate-600">{r.custCode}</td>
                    <td className="py-2 px-3 font-medium text-slate-900">
                      {r.custName}
                      {r.accountOn === 'fake' && (
                        <div className="text-[10px] text-amber-800">
                          Settlement: {r.settlementPartyName}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {r.area} · {r.city} · {r.region}
                    </td>
                    <td className="py-2 px-3 text-slate-600 max-w-[180px] truncate">
                      {r.salesmen.join(', ') || '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtMoney(r.totalSales)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                      {fmtMoney(r.totalReceived)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                      {fmtMoney(r.outstandingAmount)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-red-700">
                      {fmtMoney(r.overdueAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'invoice_balance' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap justify-between gap-2 text-xs font-semibold text-slate-700">
            <span>
              Invoice Wise Balance Report — Filter: {invoiceStatus} ({invoiceBalanceRows.length} invoices)
            </span>
            <span className="font-mono tabular-nums">
              Invoiced: {currency} {fmtMoney(invoiceBalanceRows.reduce((s, r) => s + r.originalAmount, 0))} · Received:{' '}
              {currency} {fmtMoney(invoiceBalanceRows.reduce((s, r) => s + r.receivedAmount, 0))} · Outstanding:{' '}
              {currency} {fmtMoney(invoiceBalanceRows.reduce((s, r) => s + r.outstandingAmount, 0))}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">Invoice #</th>
                  <th className="py-2.5 px-3">Inv Date</th>
                  <th className="py-2.5 px-3">Due Date</th>
                  <th className="py-2.5 px-3 text-right">Rem Days</th>
                  <th className="py-2.5 px-3 text-right">Overdue Days</th>
                  <th className="py-2.5 px-3">Party</th>
                  <th className="py-2.5 px-3">Salesman</th>
                  <th className="py-2.5 px-3">Area / City</th>
                  <th className="py-2.5 px-3 text-right">Inv Amount</th>
                  <th className="py-2.5 px-3 text-right">Received</th>
                  <th className="py-2.5 px-3 text-right">Outstanding</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {invoiceBalanceRows.map((i) => (
                  <tr key={i.invoiceKey} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono font-semibold text-slate-900">{i.invoiceNo}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{i.issueDate}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{i.dueDate}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                      {i.remainingDays}
                    </td>
                    <td className={`py-2 px-3 text-right font-mono tabular-nums ${i.overdueDays > 0 ? 'text-red-700 font-bold' : 'text-slate-500'}`}>
                      {i.overdueDays}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900">
                      {i.ledgerCustName}
                    </td>
                    <td className="py-2 px-3 text-slate-700">{i.salesmanName}</td>
                    <td className="py-2 px-3 text-slate-600">{i.area} · {i.city}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtMoney(i.originalAmount)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">{fmtMoney(i.receivedAmount)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                      {fmtMoney(i.outstandingAmount)}
                    </td>
                    <td className="py-2 px-3 font-bold text-[11px]">
                      <span className={i.balanceStatus === 'PAID' ? 'text-emerald-700' : 'text-red-700'}>
                        {i.balanceStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'salesman_summary' && (
        <div className="space-y-4">
          {groupedSummary.map((grp) => (
            <div key={grp.groupLabel} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold">
                  {sumGroupBy.toUpperCase()}: {grp.groupLabel} ({grp.rows.length} party rows)
                </span>
                <span className="font-mono tabular-nums">
                  Sales: {fmtMoney(grp.totalSales)} | Received: {fmtMoney(grp.totalReceived)} | Outstanding:{' '}
                  <strong>{fmtMoney(grp.totalOutstanding)}</strong> | Overdue: {fmtMoney(grp.overdueAmount)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Salesman</th>
                      <th className="py-2 px-3">Party</th>
                      <th className="py-2 px-3">Area</th>
                      <th className="py-2 px-3">City</th>
                      <th className="py-2 px-3 text-right">Invoices</th>
                      <th className="py-2 px-3 text-right">Total Sales</th>
                      <th className="py-2 px-3 text-right">Total Received</th>
                      <th className="py-2 px-3 text-right">Total Outstanding</th>
                      <th className="py-2 px-3 text-right">Overdue Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {grp.rows.map((r) => (
                      <tr key={`${r.salesmanName}_${r.custCode}`} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-medium text-slate-900">{r.salesmanName}</td>
                        <td className="py-2 px-3 text-slate-800">
                          {r.custName} <span className="font-mono text-[10px] text-slate-400">({r.custCode})</span>
                        </td>
                        <td className="py-2 px-3 text-slate-600">{r.area}</td>
                        <td className="py-2 px-3 text-slate-600">{r.city}</td>
                        <td className="py-2 px-3 text-right font-mono">{r.unpaidCount}/{r.invoiceCount}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{fmtMoney(r.totalSales)}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">{fmtMoney(r.totalReceived)}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">{fmtMoney(r.totalOutstanding)}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-red-700">{fmtMoney(r.overdueAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'analytics_10' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>{activeExportData.title}</span>
            <span>{activeExportData.rows.length} rows</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  {activeExportData.headers.map((h) => (
                    <th key={h} className="py-2.5 px-3 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {activeExportData.rows.length === 0 ? (
                  <tr>
                    <td colSpan={activeExportData.headers.length} className="py-8 text-center text-slate-500">
                      No matching records for this report and date range.
                    </td>
                  </tr>
                ) : (
                  activeExportData.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="py-2 px-3 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
