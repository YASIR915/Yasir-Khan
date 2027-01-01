import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Search,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  AccountingAccountCategory,
  AccountingSnapshot,
  UnifiedAccountType,
} from '../../lib/accountingEngine';
import { exportRowsToExcel, exportRowsToPdf, formatPkr } from '../../lib/erpExtensionsStore';

export type AccountingReportMode =
  | 'capital_heads'
  | 'trial_balance'
  | 'business_status'
  | 'account_summary';

interface AccountingReportsPanelProps {
  mode: AccountingReportMode;
  companyName: string;
  snapshot: AccountingSnapshot;
  dateFrom: string;
  dateTo: string;
  onDateFromChange: (v: string) => void;
  onDateToChange: (v: string) => void;
  onOpenInvestorPortal?: () => void;
}

const ACCOUNT_TYPE_LABELS: Record<'ALL' | UnifiedAccountType, string> = {
  ALL: 'All Accounts',
  capital: 'Capital Head',
  party: 'Party (Customer)',
  company: 'Company / Vendor',
  cash_bank: 'Cash & Bank',
  expense: 'Expense / Salary',
  revenue: 'Sales / Revenue',
  jv: 'JV / CoA',
};

export function AccountingReportsPanel({
  mode,
  companyName,
  snapshot,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  onOpenInvestorPortal,
}: AccountingReportsPanelProps) {
  const [tbCategoryFilter, setTbCategoryFilter] = useState<'ALL' | AccountingAccountCategory>('ALL');
  const [tbSearch, setTbSearch] = useState('');
  const [accTypeFilter, setAccTypeFilter] = useState<'ALL' | UnifiedAccountType>('ALL');
  const [accSearch, setAccSearch] = useState('');
  const [drillAccountKey, setDrillAccountKey] = useState<string | null>(null);

  const filteredTbRows = useMemo(() => {
    const q = tbSearch.trim().toLowerCase();
    return snapshot.trialBalanceRows.filter((r) => {
      if (tbCategoryFilter !== 'ALL' && r.category !== tbCategoryFilter) return false;
      if (!q) return true;
      return `${r.code} ${r.accountName} ${r.accountType} ${r.category}`.toLowerCase().includes(q);
    });
  }, [snapshot.trialBalanceRows, tbCategoryFilter, tbSearch]);

  const filteredAccountSummaries = useMemo(() => {
    const q = accSearch.trim().toLowerCase();
    return snapshot.accountSummaries.filter((r) => {
      if (accTypeFilter !== 'ALL' && r.accountType !== accTypeFilter) return false;
      if (!q) return true;
      return `${r.accountName} ${r.headLabel} ${r.accountType} ${r.accountKey}`
        .toLowerCase()
        .includes(q);
    });
  }, [snapshot.accountSummaries, accTypeFilter, accSearch]);

  const drillAccount = useMemo(
    () =>
      drillAccountKey
        ? snapshot.accountSummaries.find((a) => a.accountKey === drillAccountKey) || null
        : null,
    [snapshot.accountSummaries, drillAccountKey]
  );

  const drillTransactions = useMemo(() => {
    if (!drillAccountKey) return [];
    const list = snapshot.transactions
      .filter((t) => t.accountKey === drillAccountKey)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNo.localeCompare(b.voucherNo));
    let running = 0;
    return list.map((t) => {
      running = Math.round((running + t.debit - t.credit) * 100) / 100;
      return { ...t, runningBalance: running };
    });
  }, [snapshot.transactions, drillAccountKey]);

  const bs = snapshot.businessStatus;

  const dateFilterBar = (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="text-slate-500">From:</label>
      <input
        type="date"
        value={dateFrom}
        onChange={(e) => onDateFromChange(e.target.value)}
        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
      />
      <label className="text-slate-500">To:</label>
      <input
        type="date"
        value={dateTo}
        onChange={(e) => onDateToChange(e.target.value)}
        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
      />
      {(dateFrom || dateTo) && (
        <button
          type="button"
          onClick={() => {
            onDateFromChange('');
            onDateToChange('');
          }}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 hover:bg-slate-100"
        >
          Clear
        </button>
      )}
    </div>
  );

  // ---------------- CAPITAL (3 EXISTING HEADS) ----------------
  if (mode === 'capital_heads') {
    const total = snapshot.capitalHeads.reduce(
      (acc, h) => ({
        investors: acc.investors + h.investorCount,
        opening: acc.opening + h.totalOpening,
        receipts: acc.receipts + h.totalReceipts,
        withdrawals: acc.withdrawals + h.totalWithdrawals,
        reinvested: acc.reinvested + h.totalProfitReinvested,
        paidProfit: acc.paidProfit + h.totalProfitPaidOut,
        pending: acc.pending + h.pendingIntimationAmount,
        net: acc.net + h.netCapitalHeld,
      }),
      {
        investors: 0,
        opening: 0,
        receipts: 0,
        withdrawals: 0,
        reinvested: 0,
        paidProfit: 0,
        pending: 0,
        net: 0,
      }
    );

    const exportCapitalExcel = () => {
      exportRowsToExcel(
        `${companyName}_Capital_3_Heads.xlsx`,
        'Capital_3_Heads',
        ['Head', 'Investors', 'Opening', 'Receipts', 'Withdrawals', 'Profit Reinvested', 'Profit Paid', 'Pending Notice', 'Net Capital'],
        snapshot.capitalHeads.map((h) => [
          h.label,
          h.investorCount,
          h.totalOpening,
          h.totalReceipts,
          h.totalWithdrawals,
          h.totalProfitReinvested,
          h.totalProfitPaidOut,
          h.pendingIntimationAmount,
          h.netCapitalHeld,
        ])
      );
    };

    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-700" />
              <span>Capital — Existing 3 Heads (Tahir Gul · Gul Rehman · Yasir Office)</span>
            </h3>
            <p className="text-xs text-slate-500">
              Live capital balances aggregated directly from Investor Profiles &amp; Capital Ledger.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportCapitalExcel}
              className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            {onOpenInvestorPortal && (
              <button
                type="button"
                onClick={onOpenInvestorPortal}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                Manage Investors &amp; Entries
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {snapshot.capitalHeads.map((h) => (
            <div
              key={h.id}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">{h.label}</span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                  {h.investorCount} investor{h.investorCount === 1 ? '' : 's'}
                </span>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Net Capital Held</div>
                <div className="font-mono text-2xl font-bold text-blue-700 tabular-nums">
                  {formatPkr(h.netCapitalHeld)}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100">
                <div>
                  <div className="text-slate-400">Opening</div>
                  <div className="font-mono font-semibold text-slate-800">{formatPkr(h.totalOpening)}</div>
                </div>
                <div>
                  <div className="text-slate-400">Receipts</div>
                  <div className="font-mono font-semibold text-emerald-700">{formatPkr(h.totalReceipts)}</div>
                </div>
                <div>
                  <div className="text-slate-400">Withdrawals</div>
                  <div className="font-mono font-semibold text-red-700">{formatPkr(h.totalWithdrawals)}</div>
                </div>
                <div>
                  <div className="text-slate-400">Profit Reinv.</div>
                  <div className="font-mono font-semibold text-indigo-700">{formatPkr(h.totalProfitReinvested)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Capital Head</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Investors</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Opening</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Receipts</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Withdrawals</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Profit Paid</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Reinvested</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Pending Notice</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Net Capital</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshot.capitalHeads.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-bold text-slate-900">{h.label}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{h.investorCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatPkr(h.totalOpening)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-emerald-700">{formatPkr(h.totalReceipts)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-red-700">{formatPkr(h.totalWithdrawals)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatPkr(h.totalProfitPaidOut)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-indigo-700">{formatPkr(h.totalProfitReinvested)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-amber-700">{formatPkr(h.pendingIntimationAmount)}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-blue-700">{formatPkr(h.netCapitalHeld)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-900 text-white font-semibold">
                <tr>
                  <td className="px-4 py-2.5">GRAND TOTAL (3 HEADS)</td>
                  <td className="px-3 py-2.5 text-right font-mono">{total.investors}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatPkr(total.opening)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatPkr(total.receipts)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatPkr(total.withdrawals)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatPkr(total.paidProfit)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatPkr(total.reinvested)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatPkr(total.pending)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-amber-300">{formatPkr(total.net)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ---------------- LIVE TRIAL BALANCE ----------------
  if (mode === 'trial_balance') {
    const exportTbExcel = () => {
      exportRowsToExcel(
        `${companyName}_Trial_Balance.xlsx`,
        'Trial_Balance',
        ['Code', 'Account', 'Type', 'Category', 'Period Debit', 'Period Credit', 'Closing Debit', 'Closing Credit'],
        filteredTbRows.map((r) => [
          r.code,
          r.accountName,
          r.accountType,
          r.category,
          r.debit,
          r.credit,
          r.closingDebit,
          r.closingCredit,
        ])
      );
    };
    const exportTbPdf = () => {
      exportRowsToPdf(
        `${companyName}_Trial_Balance.pdf`,
        `${companyName} — Live Trial Balance`,
        `Period: ${dateFrom || 'All'} to ${dateTo || 'Latest'} | Closing Dr: ${formatPkr(snapshot.trialBalanceTotals.closingDebit)} | Closing Cr: ${formatPkr(snapshot.trialBalanceTotals.closingCredit)}`,
        ['Code', 'Account', 'Category', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr'],
        filteredTbRows.map((r) => [
          r.code,
          r.accountName,
          r.category.toUpperCase(),
          formatPkr(r.debit),
          formatPkr(r.credit),
          r.closingDebit > 0 ? formatPkr(r.closingDebit) : '—',
          r.closingCredit > 0 ? formatPkr(r.closingCredit) : '—',
        ])
      );
    };

    return (
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Live Trial Balance (Capital + JV + Parties + Companies + Cash/Bank + Expenses)
            </h3>
            <div className="flex items-center gap-2 mt-1 text-xs">
              {snapshot.trialBalanceTotals.isBalanced ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Balanced (Dr = Cr)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Unreconciled Variance: {formatPkr(snapshot.trialBalanceTotals.difference)}
                </span>
              )}
              <span className="text-slate-400">
                · Single-entry historical imports / opening stock can cause variance until offset via JV.
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dateFilterBar}
            <button
              type="button"
              onClick={exportTbExcel}
              className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={exportTbPdf}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={tbSearch}
              onChange={(e) => setTbSearch(e.target.value)}
              placeholder="Search account code or name..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <select
            value={tbCategoryFilter}
            onChange={(e) => setTbCategoryFilter(e.target.value as 'ALL' | AccountingAccountCategory)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Categories</option>
            <option value="asset">Assets</option>
            <option value="liability">Liabilities</option>
            <option value="equity">Capital / Equity</option>
            <option value="revenue">Revenue</option>
            <option value="expense">Expense / Purchase</option>
          </select>
        </div>

        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2 font-semibold">Code</th>
                <th className="px-3 py-2 font-semibold">Account Name</th>
                <th className="px-3 py-2 font-semibold">Category</th>
                <th className="px-3 py-2 font-semibold text-right">Debit</th>
                <th className="px-3 py-2 font-semibold text-right">Credit</th>
                <th className="px-3 py-2 font-semibold text-right">Closing Dr</th>
                <th className="px-3 py-2 font-semibold text-right">Closing Cr</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTbRows.map((r) => (
                <tr key={r.accountKey} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-slate-500">{r.code}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{r.accountName}</td>
                  <td className="px-3 py-2 uppercase text-[10px] font-semibold text-slate-600">
                    {r.category}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{r.debit > 0 ? formatPkr(r.debit) : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono">{r.credit > 0 ? formatPkr(r.credit) : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-blue-700">
                    {r.closingDebit > 0 ? formatPkr(r.closingDebit) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                    {r.closingCredit > 0 ? formatPkr(r.closingCredit) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-900 text-white font-semibold sticky bottom-0">
              <tr>
                <td colSpan={3} className="px-3 py-2.5">TOTAL</td>
                <td className="px-3 py-2.5 text-right font-mono">{formatPkr(snapshot.trialBalanceTotals.debit)}</td>
                <td className="px-3 py-2.5 text-right font-mono">{formatPkr(snapshot.trialBalanceTotals.credit)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-amber-300">
                  {formatPkr(snapshot.trialBalanceTotals.closingDebit)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-emerald-300">
                  {formatPkr(snapshot.trialBalanceTotals.closingCredit)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    );
  }

  // ---------------- BUSINESS STATUS REPORT ----------------
  if (mode === 'business_status') {
    const exportStatusPdf = () => {
      exportRowsToPdf(
        `${companyName}_Business_Status_${bs.asOfDate}.pdf`,
        `${companyName} — Business Status Report`,
        `As of ${bs.asOfDate} | Net Worth: ${formatPkr(bs.netWorth)}`,
        ['Section', 'Particulars', 'Amount (PKR)'],
        [
          ['ASSET', 'Cash in Hand', formatPkr(bs.assets.cashBalance)],
          ['ASSET', 'Bank Balances', formatPkr(bs.assets.bankBalance)],
          ['ASSET', 'Inventory / Stock Value', formatPkr(bs.assets.stockValue)],
          ['ASSET', 'Party Receivables (Market Udhaar)', formatPkr(bs.assets.partyReceivables)],
          ['ASSET', 'Fixed Assets (Net)', formatPkr(bs.assets.fixedAssetsValue)],
          ['TOTAL ASSETS', 'All Business Assets', formatPkr(bs.assets.totalAssets)],
          ['LIABILITY', 'Vendor / Company Payables', formatPkr(bs.liabilities.vendorPayables)],
          ['LIABILITY', 'Pending Salaries', formatPkr(bs.liabilities.pendingSalaries)],
          ['LIABILITY', 'Pending Capital Notices', formatPkr(bs.liabilities.pendingCapitalIntimations)],
          ['TOTAL LIABILITIES', 'All Payables', formatPkr(bs.liabilities.totalLiabilities)],
          ...bs.capital.heads.map((h) => ['CAPITAL HEAD', h.label, formatPkr(h.netCapitalHeld)]),
          ['NET WORTH', 'Total Assets − Total Liabilities', formatPkr(bs.netWorth)],
          ['P&L', 'Estimated Net Profit / (Loss)', formatPkr(bs.pnl.estimatedProfit)],
        ]
      );
    };

    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-700" />
              <span>Business Status Report (As of {bs.asOfDate})</span>
            </h3>
            <p className="text-xs text-slate-500">
              Complete live snapshot of Assets, Liabilities, 3-Head Capital Equity, Net Worth &amp; P&amp;L.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dateFilterBar}
            <button
              type="button"
              onClick={exportStatusPdf}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">Total Assets</div>
            <div className="font-mono text-xl font-bold text-blue-700 mt-1">
              {formatPkr(bs.assets.totalAssets)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">Total Liabilities</div>
            <div className="font-mono text-xl font-bold text-red-700 mt-1">
              {formatPkr(bs.liabilities.totalLiabilities)}
            </div>
          </div>
          <div className="bg-slate-900 text-white rounded-2xl p-4">
            <div className="text-xs text-slate-300">Net Business Worth</div>
            <div className="font-mono text-xl font-bold text-amber-300 mt-1">
              {formatPkr(bs.netWorth)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">3-Head Capital Total</div>
            <div className="font-mono text-xl font-bold text-emerald-700 mt-1">
              {formatPkr(bs.capital.totalThreeHeadsCapital)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-blue-50 border-b border-blue-100 text-xs font-bold text-blue-900">
              Assets (What Business Owns)
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {[
                ['Cash in Hand', bs.assets.cashBalance],
                ['Bank Balances', bs.assets.bankBalance],
                ['Inventory / Stock Value', bs.assets.stockValue],
                ['Party Receivables (Market Udhaar)', bs.assets.partyReceivables],
                ['Fixed Assets (Net of Salvage)', bs.assets.fixedAssetsValue],
              ].map(([label, val]) => (
                <div key={String(label)} className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">{label}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatPkr(Number(val))}
                  </span>
                </div>
              ))}
              <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between font-bold">
                <span>Total Assets</span>
                <span className="font-mono text-amber-300">{formatPkr(bs.assets.totalAssets)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-emerald-50 border-b border-emerald-100 text-xs font-bold text-emerald-900">
              Liabilities &amp; Capital (3 Heads)
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="text-slate-700">Vendor / Company Payables</span>
                <span className="font-mono font-semibold text-red-700">{formatPkr(bs.liabilities.vendorPayables)}</span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="text-slate-700">Pending Salaries</span>
                <span className="font-mono font-semibold text-red-700">{formatPkr(bs.liabilities.pendingSalaries)}</span>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between">
                <span className="text-slate-700">Pending Capital Withdrawals (Notice)</span>
                <span className="font-mono font-semibold text-amber-700">
                  {formatPkr(bs.liabilities.pendingCapitalIntimations)}
                </span>
              </div>
              {bs.capital.heads.map((h) => (
                <div key={h.id} className="px-4 py-2.5 flex items-center justify-between bg-blue-50/30">
                  <span className="text-slate-800 font-medium">Capital — {h.label}</span>
                  <span className="font-mono font-bold text-blue-800">{formatPkr(h.netCapitalHeld)}</span>
                </div>
              ))}
              {bs.capital.otherPartnersCapital !== 0 && (
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-700">Other Partners Equity</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatPkr(bs.capital.otherPartnersCapital)}
                  </span>
                </div>
              )}
              <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between font-bold">
                <span>Total Liabilities + Capital</span>
                <span className="font-mono text-emerald-300">
                  {formatPkr(bs.liabilities.totalLiabilities + bs.capital.totalCapitalEquity)}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs font-bold text-slate-900 mb-3">
            Trading / Profit &amp; Loss Overview
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">Net Sales</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{formatPkr(bs.pnl.netSales)}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">Net Purchases</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{formatPkr(bs.pnl.netPurchases)}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">Expenses</div>
              <div className="font-mono font-bold text-red-700 mt-0.5">{formatPkr(bs.pnl.expenses)}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50">
              <div className="text-slate-500">Salaries Paid</div>
              <div className="font-mono font-bold text-red-700 mt-0.5">{formatPkr(bs.pnl.salariesPaid)}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-900 text-white">
              <div className="text-slate-300">Est. Cash Profit</div>
              <div
                className={`font-mono font-bold mt-0.5 ${
                  bs.pnl.estimatedProfit >= 0 ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {formatPkr(bs.pnl.estimatedProfit)}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------- ACCOUNT-WISE TRANSACTION SUMMARY ----------------
  if (drillAccount) {
    const exportDrillExcel = () => {
      exportRowsToExcel(
        `${companyName}_${drillAccount.accountName.replace(/[^a-zA-Z0-9]+/g, '_')}_Ledger.xlsx`,
        'Account_Ledger',
        ['Date', 'Voucher', 'Source', 'Description', 'Debit', 'Credit', 'Running Balance'],
        drillTransactions.map((t) => [
          t.date,
          t.voucherNo,
          t.source,
          t.description,
          t.debit,
          t.credit,
          t.runningBalance,
        ])
      );
    };

    return (
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDrillAccountKey(null)}
              className="p-2 rounded-lg border border-slate-300 hover:bg-slate-100"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{drillAccount.accountName}</h3>
              <p className="text-xs text-slate-500">
                {drillAccount.headLabel} · {drillTransactions.length} transactions · Net Balance:{' '}
                <strong className="font-mono">{formatPkr(drillAccount.netBalance)}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={exportDrillExcel}
            className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Excel
          </button>
        </div>

        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-xs text-left">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-3 py-2 font-semibold">Date</th>
                <th className="px-3 py-2 font-semibold">Voucher</th>
                <th className="px-3 py-2 font-semibold">Source</th>
                <th className="px-3 py-2 font-semibold">Description</th>
                <th className="px-3 py-2 font-semibold text-right">Debit</th>
                <th className="px-3 py-2 font-semibold text-right">Credit</th>
                <th className="px-3 py-2 font-semibold text-right">Running Bal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {drillTransactions.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono">{t.date}</td>
                  <td className="px-3 py-2 font-mono text-slate-600">{t.voucherNo}</td>
                  <td className="px-3 py-2 text-[11px] text-slate-500">{t.source}</td>
                  <td className="px-3 py-2 text-slate-800">{t.description}</td>
                  <td className="px-3 py-2 text-right font-mono text-blue-700">
                    {t.debit > 0 ? formatPkr(t.debit) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-emerald-700">
                    {t.credit > 0 ? formatPkr(t.credit) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                    {formatPkr(t.runningBalance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const exportSummaryExcel = () => {
    exportRowsToExcel(
      `${companyName}_Account_Wise_Summary.xlsx`,
      'Account_Summary',
      ['Account Type', 'Account Name', 'Head', 'Tx Count', 'Total Debit', 'Total Credit', 'Net Balance', 'Last Date'],
      filteredAccountSummaries.map((r) => [
        ACCOUNT_TYPE_LABELS[r.accountType],
        r.accountName,
        r.headLabel,
        r.txCount,
        r.totalDebit,
        r.totalCredit,
        r.netBalance,
        r.lastDate,
      ])
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Account-Wise Transaction Summary (Party · Company Head · Capital · Bank · Cash · JV)
          </h3>
          <p className="text-xs text-slate-500">
            Har qism ke account ki mukammal transaction summary — kisi bhi row par click karke pura ledger dekhein.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dateFilterBar}
          <button
            type="button"
            onClick={exportSummaryExcel}
            className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={accSearch}
            onChange={(e) => setAccSearch(e.target.value)}
            placeholder="Search party, company, capital head, bank, expense..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(ACCOUNT_TYPE_LABELS) as Array<'ALL' | UnifiedAccountType>).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setAccTypeFilter(k)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                accTypeFilter === k
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {ACCOUNT_TYPE_LABELS[k]}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto max-h-[540px]">
        <table className="w-full text-xs text-left">
          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-semibold">Account Name</th>
              <th className="px-3 py-2 font-semibold">Head / Type</th>
              <th className="px-3 py-2 font-semibold text-right">Txns</th>
              <th className="px-3 py-2 font-semibold text-right">Total Debit</th>
              <th className="px-3 py-2 font-semibold text-right">Total Credit</th>
              <th className="px-3 py-2 font-semibold text-right">Net Balance</th>
              <th className="px-3 py-2 font-semibold">Last Date</th>
              <th className="px-3 py-2 font-semibold text-right">Ledger</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredAccountSummaries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  No matching accounts found for selected filter / date range.
                </td>
              </tr>
            ) : (
              filteredAccountSummaries.map((r) => (
                <tr key={r.accountKey} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-semibold text-slate-900">{r.accountName}</td>
                  <td className="px-3 py-2 text-[11px] text-slate-600">{r.headLabel}</td>
                  <td className="px-3 py-2 text-right font-mono">{r.txCount}</td>
                  <td className="px-3 py-2 text-right font-mono text-blue-700">{formatPkr(r.totalDebit)}</td>
                  <td className="px-3 py-2 text-right font-mono text-emerald-700">{formatPkr(r.totalCredit)}</td>
                  <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">
                    {formatPkr(r.netBalance)}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-500">{r.lastDate}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => setDrillAccountKey(r.accountKey)}
                      className="px-2.5 py-1 rounded-md bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 font-semibold text-[11px]"
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
