import { useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  FileSpreadsheet,
  MapPin,
  Search,
  Wallet,
} from 'lucide-react';
import type {
  BookerOrder,
  CurrencyCode,
  DistributionSale,
  PartyLedgerNote,
  PharmaReturn,
  RecoveryVoucher,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  buildAreaTotalStatementLines,
  buildPartyStatementLines,
  type SalesmanAreaSnapshot,
  type SalesmanPartyBalanceRow,
} from '../../lib/salesmanPortalEngine';
import { exportRowsToExcel, exportRowsToPdf } from '../../lib/erpExtensionsStore';

interface BookerLedgerBalanceTabProps {
  companyName: string;
  currency: CurrencyCode;
  actorName: string;
  assignedAreas: string[];
  isBookerRestricted: boolean;
  snapshot: SalesmanAreaSnapshot;
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  bookerOrders: BookerOrder[];
  pharmaReturns: PharmaReturn[];
  initialSubTab?: 'balances' | 'party_ledger' | 'total_ledger';
}

export function BookerLedgerBalanceTab({
  companyName,
  currency,
  actorName,
  assignedAreas,
  isBookerRestricted,
  snapshot,
  distributionSales,
  recoveryVouchers,
  partyLedgerNotes,
  bookerOrders,
  pharmaReturns,
  initialSubTab = 'balances',
}: BookerLedgerBalanceTabProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [subTab, setSubTab] = useState<'balances' | 'party_ledger' | 'total_ledger'>(initialSubTab);
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedPartyKey, setSelectedPartyKey] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showPending, setShowPending] = useState(true);

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.partyBalances.filter((p) => {
      if (areaFilter !== 'ALL' && p.area !== areaFilter) return false;
      if (!q) return true;
      return `${p.custCode} ${p.custName} ${p.area} ${p.phone} ${p.address}`
        .toLowerCase()
        .includes(q);
    });
  }, [snapshot.partyBalances, areaFilter, search]);

  const filteredBalanceTotals = useMemo(() => {
    return filteredParties.reduce(
      (acc, p) => {
        acc.thisMonthSales += p.thisMonthSales;
        acc.lastMonthSales += p.lastMonthSales;
        acc.thisMonthRecovery += p.thisMonthRecovery;
        acc.outstanding += p.outstandingBalance;
        return acc;
      },
      { thisMonthSales: 0, lastMonthSales: 0, thisMonthRecovery: 0, outstanding: 0 }
    );
  }, [filteredParties]);

  const selectedParty = useMemo(
    () =>
      snapshot.partyBalances.find((p) => p.custKey === selectedPartyKey) ||
      snapshot.partyBalances[0] ||
      null,
    [snapshot.partyBalances, selectedPartyKey]
  );

  const statementLines = useMemo(() => {
    if (subTab === 'total_ledger') {
      return buildAreaTotalStatementLines({
        parties: snapshot.partyBalances,
        distributionSales,
        recoveryVouchers,
        partyLedgerNotes,
        bookerOrders,
        pharmaReturns,
        includePending: showPending,
        areaFilter,
        searchQuery: search,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
    }
    if (subTab === 'party_ledger' && selectedParty) {
      return buildPartyStatementLines({
        custCode: selectedParty.custCode,
        custName: selectedParty.custName,
        distributionSales,
        recoveryVouchers,
        partyLedgerNotes,
        bookerOrders,
        pharmaReturns,
        includePending: showPending,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
    }
    return [];
  }, [
    subTab,
    selectedParty,
    snapshot.partyBalances,
    distributionSales,
    recoveryVouchers,
    partyLedgerNotes,
    bookerOrders,
    pharmaReturns,
    showPending,
    areaFilter,
    search,
    dateFrom,
    dateTo,
  ]);

  const ledgerSummary = useMemo(() => {
    const posted = statementLines.filter((l) => !l.isPendingPreview);
    const pending = statementLines.filter((l) => l.isPendingPreview);
    return {
      debit: posted.reduce((s, l) => s + l.debit, 0),
      credit: posted.reduce((s, l) => s + l.credit, 0),
      pendingCount: pending.length,
      pendingValue: pending.reduce((s, l) => s + (l.previewAmount || 0), 0),
      closing: posted.length > 0 ? posted[posted.length - 1].runningBalance : 0,
    };
  }, [statementLines]);

  const openPartyLedger = (p: SalesmanPartyBalanceRow) => {
    setSelectedPartyKey(p.custKey);
    setSubTab('party_ledger');
  };

  const handleExportBalancesExcel = () => {
    const headers = [
      'Area',
      'Code',
      'Party Name',
      `Sales (${snapshot.currentMonthKey})`,
      `Sales (${snapshot.lastMonthKey})`,
      `Recovery (${snapshot.currentMonthKey})`,
      'Outstanding Balance',
      'Phone',
    ];
    const rows = filteredParties.map((p) => [
      p.area,
      p.custCode,
      p.custName,
      p.thisMonthSales,
      p.lastMonthSales,
      p.thisMonthRecovery,
      p.outstandingBalance,
      p.phone,
    ]);
    exportRowsToExcel(`Booker_Party_Balances_${today}.xlsx`, 'Party Balances', headers, rows);
  };

  const handleExportBalancesPdf = () => {
    const headers = ['Area', 'Party', 'This Mo Sales', 'This Mo Recovery', 'Outstanding'];
    const rows = filteredParties.map((p) => [
      p.area,
      p.custName,
      p.thisMonthSales.toLocaleString('en-US'),
      p.thisMonthRecovery.toLocaleString('en-US'),
      p.outstandingBalance.toLocaleString('en-US'),
    ]);
    exportRowsToPdf(
      `Booker_Party_Balances_${today}.pdf`,
      `${companyName} — Party-Wise Balance Report`,
      `${actorName} · Areas: ${assignedAreas.join(', ') || 'All'} · Total Outstanding: ${formatMoney(filteredBalanceTotals.outstanding, currency)}`,
      headers,
      rows
    );
  };

  const handleExportLedgerExcel = () => {
    const headers = ['Date', 'Party', 'Area', 'Ref #', 'Type', 'Details', 'Debit', 'Credit', 'Pending Val', 'Balance'];
    const rows = statementLines.map((l) => [
      l.date,
      l.partyName || selectedParty?.custName || '',
      l.area || selectedParty?.area || '',
      l.refNo,
      l.statusLabel || l.type,
      l.description,
      l.debit,
      l.credit,
      l.isPendingPreview ? l.previewAmount || 0 : 0,
      l.isPendingPreview ? '' : l.runningBalance,
    ]);
    const name =
      subTab === 'total_ledger'
        ? `Total_Area_Ledger_${today}.xlsx`
        : `Party_Ledger_${(selectedParty?.custName || 'party').replace(/[^a-zA-Z0-9]+/g, '_')}_${today}.xlsx`;
    exportRowsToExcel(name, 'Ledger', headers, rows);
  };

  const handleExportLedgerPdf = () => {
    const isTotal = subTab === 'total_ledger';
    const headers = isTotal
      ? ['Date', 'Party', 'Area', 'Ref #', 'Details', 'Debit', 'Credit', 'Balance']
      : ['Date', 'Ref #', 'Details', 'Debit', 'Credit', 'Balance'];
    const rows = statementLines.map((l) => {
      const desc = l.isPendingPreview
        ? `[${l.statusLabel}] ${l.description} (${formatMoney(l.previewAmount || 0, currency)})`
        : l.description;
      const dr = l.debit > 0 ? l.debit.toLocaleString('en-US') : '';
      const cr = l.credit > 0 ? l.credit.toLocaleString('en-US') : '';
      const bal = l.isPendingPreview ? '(Pending)' : l.runningBalance.toLocaleString('en-US');
      return isTotal ? [l.date, l.partyName || '', l.area || '', l.refNo, desc, dr, cr, bal] : [l.date, l.refNo, desc, dr, cr, bal];
    });
    const title = isTotal ? `${companyName} — Total Area Ledger` : `${companyName} — Party Ledger`;
    const sub = isTotal
      ? `${actorName} · Closing: ${formatMoney(ledgerSummary.closing, currency)}`
      : `${selectedParty?.custName || ''} (${selectedParty?.area || ''}) · Closing: ${formatMoney(ledgerSummary.closing, currency)}`;
    exportRowsToPdf(
      `${isTotal ? 'Total_Area_Ledger' : 'Party_Ledger'}_${today}.pdf`,
      title,
      sub,
      headers,
      rows
    );
  };

  if (isBookerRestricted && assignedAreas.length === 0) {
    return (
      <section className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
        <MapPin className="w-8 h-8 text-amber-600 mx-auto" />
        <h3 className="text-sm font-bold text-amber-950">Abhi Aapka Koi Area Assign Nahi Hai</h3>
        <p className="text-xs text-amber-800 max-w-md mx-auto">
          Admin / Manager se rabta karein taake aapke areas assign kar diye jayein. Area assign hone ke baad sirf aapke area ke customers, party-wise balance report, aur party ledger yahan show honge.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {/* Header KPI Summary */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-amber-600" />
              <span>Party-Wise Balance Report &amp; Party Ledger</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
              <span>Assigned Areas:</span>
              {assignedAreas.length > 0 ? (
                assignedAreas.slice(0, 8).map((a) => (
                  <span
                    key={a}
                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-700"
                  >
                    {a}
                  </span>
                ))
              ) : (
                <span className="font-semibold text-slate-700">All Areas (Admin View)</span>
              )}
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
            {(
              [
                ['balances', 'Party Balance Report'],
                ['party_ledger', 'Party Ledger'],
                ['total_ledger', 'Total Area Ledger'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubTab(k)}
                className={`px-3 py-1.5 rounded-md transition whitespace-nowrap ${
                  subTab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
            <div className="text-[11px] font-medium text-amber-800">Total Area Outstanding</div>
            <div className="mt-1 font-mono text-lg font-bold text-amber-950 tabular-nums">
              {formatMoney(snapshot.summary.totalOutstandingBalance, currency)}
            </div>
            <div className="text-[10.5px] text-amber-700 mt-0.5">
              {snapshot.summary.partyCount} parties · {snapshot.summary.areaCount} areas
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="text-[11px] font-medium text-slate-600">This Month Sales</div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatMoney(snapshot.summary.thisMonthSales, currency)}
            </div>
            <div className="text-[10.5px] text-slate-500 mt-0.5">{snapshot.currentMonthKey}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
            <div className="text-[11px] font-medium text-emerald-800">This Month Recovery</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-950 tabular-nums">
              {formatMoney(snapshot.summary.thisMonthRecovery, currency)}
            </div>
            <div className="text-[10.5px] text-emerald-700 mt-0.5">{snapshot.currentMonthKey}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-[11px] font-medium text-slate-600">Last Month Sales</div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-800 tabular-nums">
              {formatMoney(snapshot.summary.lastMonthSales, currency)}
            </div>
            <div className="text-[10.5px] text-slate-500 mt-0.5">{snapshot.lastMonthKey}</div>
          </div>
        </div>
      </div>

      {/* SUB-TAB 1: PARTY-WISE BALANCE REPORT */}
      {subTab === 'balances' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3.5 border-b border-slate-200">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search party, code, phone..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Assigned Areas</option>
                {snapshot.assignedAreas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleExportBalancesExcel}
                disabled={filteredParties.length === 0}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportBalancesPdf}
                disabled={filteredParties.length === 0}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                PDF
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5">Party &amp; Area</th>
                  <th className="px-3.5 py-2.5 text-right">This Mo Sales</th>
                  <th className="px-3.5 py-2.5 text-right">Last Mo Sales</th>
                  <th className="px-3.5 py-2.5 text-right">This Mo Recovery</th>
                  <th className="px-3.5 py-2.5 text-right">Outstanding</th>
                  <th className="px-3.5 py-2.5 text-right">Ledger</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredParties.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Is assigned area filter mein koi party nahi mili.
                    </td>
                  </tr>
                ) : (
                  filteredParties.map((p) => (
                    <tr key={p.custKey} className="hover:bg-slate-50">
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-slate-900">{p.custName}</div>
                        <div className="text-[10.5px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">{p.area}</span>
                          {p.custCode && <span className="font-mono">{p.custCode}</span>}
                          {p.phone && <span>· {p.phone}</span>}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                        {formatMoney(p.thisMonthSales, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {formatMoney(p.lastMonthSales, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {formatMoney(p.thisMonthRecovery, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-amber-900">
                        {formatMoney(p.outstandingBalance, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => openPartyLedger(p)}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          <BookOpen className="w-3 h-3" />
                          View Ledger
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredParties.length > 0 && (
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs">
                  <tr>
                    <td className="px-3.5 py-2.5 text-slate-800">Total ({filteredParties.length} parties)</td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(filteredBalanceTotals.thisMonthSales, currency)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {formatMoney(filteredBalanceTotals.lastMonthSales, currency)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-emerald-800">
                      {formatMoney(filteredBalanceTotals.thisMonthRecovery, currency)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-amber-950">
                      {formatMoney(filteredBalanceTotals.outstanding, currency)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2 & 3: PARTY LEDGER & TOTAL AREA LEDGER */}
      {(subTab === 'party_ledger' || subTab === 'total_ledger') && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
              {subTab === 'party_ledger' ? (
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Select Customer (Assigned Area Only)
                  </label>
                  <select
                    value={selectedParty?.custKey || ''}
                    onChange={(e) => setSelectedPartyKey(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-medium"
                  >
                    {snapshot.partyBalances.map((p) => (
                      <option key={p.custKey} value={p.custKey}>
                        {p.custName} — {p.area} (Bal: {formatMoney(p.outstandingBalance, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="sm:w-44">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Area</label>
                    <select
                      value={areaFilter}
                      onChange={(e) => setAreaFilter(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="ALL">All Assigned Areas</option>
                      {snapshot.assignedAreas.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search</label>
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Party, ref #, invoice #..."
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">From</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">To</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportLedgerExcel}
                  disabled={statementLines.length === 0}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={handleExportLedgerPdf}
                  disabled={statementLines.length === 0}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
              </div>
            </div>
            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showPending}
                onChange={(e) => setShowPending(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Show pending Bookings &amp; Sales Returns (approval ke baad balance update hoga)</span>
            </label>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] text-slate-500">Total Debit (Sales)</div>
              <div className="font-mono text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                {formatMoney(ledgerSummary.debit, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="text-[11px] text-emerald-800">Total Credit (Posted)</div>
              <div className="font-mono text-base font-bold text-emerald-950 mt-0.5 tabular-nums">
                {formatMoney(ledgerSummary.credit, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3">
              <div className="text-[11px] text-blue-800">Pending ({ledgerSummary.pendingCount})</div>
              <div className="font-mono text-base font-bold text-blue-950 mt-0.5 tabular-nums">
                {formatMoney(ledgerSummary.pendingValue, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <div className="text-[11px] text-amber-800">Closing Balance</div>
              <div className="font-mono text-base font-bold text-amber-950 mt-0.5 tabular-nums">
                {formatMoney(ledgerSummary.closing, currency)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5">Date</th>
                  {subTab === 'total_ledger' && <th className="px-3.5 py-2.5">Party / Area</th>}
                  <th className="px-3.5 py-2.5">Ref #</th>
                  <th className="px-3.5 py-2.5">Details</th>
                  <th className="px-3.5 py-2.5 text-right">Debit</th>
                  <th className="px-3.5 py-2.5 text-right">Credit</th>
                  <th className="px-3.5 py-2.5 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statementLines.length === 0 ? (
                  <tr>
                    <td colSpan={subTab === 'total_ledger' ? 7 : 6} className="px-4 py-10 text-center text-slate-500">
                      Is filter / dates mein koi ledger entry nahi mili.
                    </td>
                  </tr>
                ) : (
                  statementLines.map((l) => (
                    <tr
                      key={l.id}
                      className={l.isPendingPreview ? 'bg-amber-50/40' : 'hover:bg-slate-50'}
                    >
                      <td className="px-3.5 py-2.5 font-mono whitespace-nowrap">{l.date}</td>
                      {subTab === 'total_ledger' && (
                        <td className="px-3.5 py-2.5">
                          <div className="font-semibold text-slate-900">{l.partyName || '—'}</div>
                          {l.area && <div className="text-[10px] text-slate-500">{l.area}</div>}
                        </td>
                      )}
                      <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">{l.refNo}</td>
                      <td className="px-3.5 py-2.5 text-slate-700">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {l.isPendingPreview && l.statusLabel && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-amber-900">
                              {l.statusLabel}
                            </span>
                          )}
                          <span>{l.description}</span>
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                        {l.isPendingPreview
                          ? l.type === 'pending_booking'
                            ? `(${formatMoney(l.previewAmount || 0, currency)})`
                            : '—'
                          : l.debit > 0
                          ? formatMoney(l.debit, currency)
                          : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {l.isPendingPreview
                          ? l.type !== 'pending_booking'
                            ? `(${formatMoney(l.previewAmount || 0, currency)})`
                            : '—'
                          : l.credit > 0
                          ? formatMoney(l.credit, currency)
                          : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold">
                        {l.isPendingPreview ? (
                          <span className="text-[10.5px] text-amber-700">Pending</span>
                        ) : (
                          formatMoney(l.runningBalance, currency)
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
