import React, { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  FileDown,
  FileSpreadsheet,
  Search,
  ArrowLeft,
  BookOpen,
} from 'lucide-react';
import type {
  CashBookEntry,
  OrgSettings,
  PurchaseOrder,
  Vendor,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import { buildVendorLedger, type VendorLedgerRow } from '../../lib/vendorLedgerEngine';

interface VendorLedgerViewProps {
  settings: OrgSettings;
  vendors: Vendor[];
  purchaseOrders: PurchaseOrder[];
  cashBookEntries: CashBookEntry[];
}

const ENTRY_TYPE_META: Record<
  VendorLedgerRow['type'],
  { label: string; badgeClass: string }
> = {
  purchase: {
    label: 'Purchase / GRN',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  payment: {
    label: 'Payment',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  refund: {
    label: 'Refund / Adj',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export function VendorLedgerView({
  settings,
  vendors,
  purchaseOrders,
  cashBookEntries,
}: VendorLedgerViewProps) {
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [receivedOnly, setReceivedOnly] = useState(false);
  const [search, setSearch] = useState('');

  const currency = settings.currency || 'PKR';

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === selectedVendorId) || null,
    [vendors, selectedVendorId]
  );

  const ledger = useMemo(
    () =>
      buildVendorLedger({
        vendors,
        purchaseOrders,
        cashBookEntries,
        vendorId: selectedVendorId || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        receivedOnly,
        search: search || undefined,
      }),
    [vendors, purchaseOrders, cashBookEntries, selectedVendorId, fromDate, toDate, receivedOnly, search]
  );

  // Compute summary totals across visible vendor summaries
  const summaryTotals = useMemo(() => {
    return ledger.vendorSummaries.reduce(
      (acc, v) => ({
        grnCount: acc.grnCount + v.grnCount,
        paymentCount: acc.paymentCount + v.paymentCount,
        openingBalance: acc.openingBalance + v.openingBalance,
        totalPurchases: acc.totalPurchases + v.totalPurchases,
        totalSalesTax: acc.totalSalesTax + v.totalSalesTax,
        totalWht236g: acc.totalWht236g + v.totalWht236g,
        totalPayments: acc.totalPayments + v.totalPayments,
        closingBalance: acc.closingBalance + v.closingBalance,
      }),
      {
        grnCount: 0,
        paymentCount: 0,
        openingBalance: 0,
        totalPurchases: 0,
        totalSalesTax: 0,
        totalWht236g: 0,
        totalPayments: 0,
        closingBalance: 0,
      }
    );
  }, [ledger.vendorSummaries]);

  const periodLabel =
    fromDate || toDate
      ? `${fromDate || 'Start'} to ${toDate || 'Today'}`
      : 'All Dates';

  const handleExportExcel = () => {
    const stmtRows = ledger.rows.map((r) => ({
      Date: r.date,
      Vendor: r.vendorName,
      Type: ENTRY_TYPE_META[r.type].label,
      'Ref #': r.refNo,
      'PO #': r.poNumber || '',
      'Company Inv #': r.companyInvoiceNo || '',
      Description: r.description,
      Status: r.status,
      'Sales Tax': r.salesTaxAmount,
      'WHT 236G': r.wht236gAmount,
      'Credit (Purchase)': r.purchaseCredit,
      'Debit (Payment)': r.paymentDebit,
      'Running Balance': r.runningBalance,
    }));

    const openingRow = {
      Date: fromDate || '',
      Vendor: selectedVendor ? selectedVendor.company : 'All Vendors',
      Type: 'Opening Balance',
      'Ref #': '',
      'PO #': '',
      'Company Inv #': '',
      Description: 'Balance brought forward',
      Status: '',
      'Sales Tax': 0,
      'WHT 236G': 0,
      'Credit (Purchase)': 0,
      'Debit (Payment)': 0,
      'Running Balance': ledger.openingBalance,
    };

    const closingRow = {
      Date: toDate || '',
      Vendor: selectedVendor ? selectedVendor.company : 'All Vendors',
      Type: 'Closing Balance',
      'Ref #': '',
      'PO #': '',
      'Company Inv #': '',
      Description: `Period totals (${periodLabel})`,
      Status: '',
      'Sales Tax': ledger.totalSalesTax,
      'WHT 236G': ledger.totalWht236g,
      'Credit (Purchase)': ledger.totalPurchases,
      'Debit (Payment)': ledger.totalPayments,
      'Running Balance': ledger.closingBalance,
    };

    const summaryRows = ledger.vendorSummaries.map((v) => ({
      Vendor: v.vendorName,
      'GRN Count': v.grnCount,
      'Payment Count': v.paymentCount,
      'Opening Balance': v.openingBalance,
      'Total Purchases': v.totalPurchases,
      'Sales Tax': v.totalSalesTax,
      'WHT 236G': v.totalWht236g,
      'Total Payments': v.totalPayments,
      'Closing Payable': v.closingBalance,
      'Last Activity': v.lastActivityDate,
    }));

    const wb = XLSX.utils.book_new();
    const wsStmt = XLSX.utils.json_to_sheet([openingRow, ...stmtRows, closingRow]);
    const wsSum = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsStmt, 'Ledger Statement');
    XLSX.utils.book_append_sheet(wb, wsSum, 'Company Summary');

    const safeName = (selectedVendor ? selectedVendor.company : 'All_Companies')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 32);
    XLSX.writeFile(wb, `Company_Ledger_${safeName}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(15);
    doc.setTextColor(15, 23, 42);
    doc.text(`${settings.companyName || 'ERP'} — Company Ledger Report`, 14, 15);
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Company: ${selectedVendor ? selectedVendor.company : 'All Companies'}  |  Period: ${periodLabel}  |  Filter: ${
        receivedOnly ? 'Approved / Received Only' : 'All Active POs / GRNs'
      }`,
      14,
      21
    );
    doc.text(
      `Opening: ${formatMoney(ledger.openingBalance, currency)}   Purchases (Cr): ${formatMoney(
        ledger.totalPurchases,
        currency
      )}   Payments (Dr): ${formatMoney(ledger.totalPayments, currency)}   Closing Payable: ${formatMoney(
        ledger.closingBalance,
        currency
      )}`,
      14,
      26.5
    );

    const bodyRows: Array<Array<string>> = [
      [
        fromDate || '—',
        'Opening',
        '—',
        '—',
        'Balance brought forward',
        '0.00',
        '0.00',
        '0.00',
        '0.00',
        ledger.openingBalance.toFixed(2),
      ],
      ...ledger.rows.map((r) => [
        r.date,
        ENTRY_TYPE_META[r.type].label,
        r.refNo,
        r.companyInvoiceNo || '—',
        selectedVendor ? r.description : `${r.vendorName} — ${r.description}`,
        r.salesTaxAmount.toFixed(2),
        r.wht236gAmount.toFixed(2),
        r.purchaseCredit.toFixed(2),
        r.paymentDebit.toFixed(2),
        r.runningBalance.toFixed(2),
      ]),
      [
        toDate || '—',
        'Closing',
        '—',
        '—',
        'Total / Closing Payable Balance',
        ledger.totalSalesTax.toFixed(2),
        ledger.totalWht236g.toFixed(2),
        ledger.totalPurchases.toFixed(2),
        ledger.totalPayments.toFixed(2),
        ledger.closingBalance.toFixed(2),
      ],
    ];

    autoTable(doc, {
      startY: 31,
      head: [
        [
          'Date',
          'Type',
          'Ref #',
          'Comp Inv #',
          'Description',
          'Sales Tax',
          'WHT 236G',
          'Credit (Purch.)',
          'Debit (Paymt.)',
          'Balance',
        ],
      ],
      body: bodyRows,
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42] },
      columnStyles: {
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && (data.row.index === 0 || data.row.index === bodyRows.length - 1)) {
          data.cell.styles.fillColor = [241, 245, 249];
          data.cell.styles.fontStyle = 'bold';
        }
      },
    });

    const safeName = (selectedVendor ? selectedVendor.company : 'All_Companies')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 32);
    doc.save(`Company_Ledger_${safeName}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-4">
      {/* Filter & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedVendorId}
            onChange={(e) => setSelectedVendorId(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 min-w-[210px]"
          >
            <option value="">All Companies (Payable Summary)</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.company}
              </option>
            ))}
          </select>

          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            From
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            />
          </label>
          <label className="text-xs text-slate-600 flex items-center gap-1.5">
            To
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            />
          </label>

          <label className="text-xs text-slate-600 inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={receivedOnly}
              onChange={(e) => setReceivedOnly(e.target.checked)}
            />
            Approved / Received Only
          </label>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search GRN, Inv #, note..."
              className="pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg w-48 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={ledger.rows.length === 0 && ledger.vendorSummaries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={ledger.rows.length === 0 && ledger.vendorSummaries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg transition-colors"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {/* Selected Vendor Banner */}
      {selectedVendor && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-xs text-slate-700">
            <BookOpen className="w-4 h-4 text-slate-600" />
            <span className="font-semibold text-slate-900 text-sm">{selectedVendor.company}</span>
            <span className="text-slate-400">·</span>
            <span>{selectedVendor.name}</span>
            {selectedVendor.phone && (
              <>
                <span className="text-slate-400">·</span>
                <span className="font-mono">{selectedVendor.phone}</span>
              </>
            )}
            <span className="text-slate-400">·</span>
            <span>Terms: {selectedVendor.paymentTerms || '—'}</span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedVendorId('')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Companies</span>
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Opening Balance</div>
          <div className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatMoney(ledger.openingBalance, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {fromDate ? `Before ${fromDate}` : 'Starting balance'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Purchases (Credit)</div>
          <div className="mt-1 text-xl font-bold font-mono text-blue-700 tabular-nums">
            {formatMoney(ledger.totalPurchases, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            GST {formatMoney(ledger.totalSalesTax, currency)} · 236G {formatMoney(ledger.totalWht236g, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Payments (Debit)</div>
          <div className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatMoney(ledger.totalPayments, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Posted in Cash Book (Supplier Payment)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Closing Payable Balance</div>
          <div
            className={`mt-1 text-xl font-bold font-mono tabular-nums ${
              ledger.closingBalance > 0
                ? 'text-red-700'
                : ledger.closingBalance < 0
                ? 'text-emerald-700'
                : 'text-slate-900'
            }`}
          >
            {formatMoney(ledger.closingBalance, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {ledger.closingBalance > 0
              ? 'Amount payable to company'
              : ledger.closingBalance < 0
              ? 'Advance / credit balance'
              : 'Settled'}
          </div>
        </div>
      </div>

      {/* Company-Wise Payable Summary Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
            Company-Wise Payable Summary ({ledger.vendorSummaries.length})
          </h3>
          {!selectedVendor && ledger.vendorSummaries.length > 0 && (
            <span className="text-[11px] text-slate-500">Click any company row to view full statement</span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                <th className="py-2.5 px-3">Company</th>
                <th className="py-2.5 px-3 text-right">GRNs</th>
                <th className="py-2.5 px-3 text-right">Payments</th>
                <th className="py-2.5 px-3 text-right">Opening</th>
                <th className="py-2.5 px-3 text-right">Purchases (Cr)</th>
                <th className="py-2.5 px-3 text-right">Sales Tax</th>
                <th className="py-2.5 px-3 text-right">WHT 236G</th>
                <th className="py-2.5 px-3 text-right">Payments (Dr)</th>
                <th className="py-2.5 px-3 text-right">Closing Payable</th>
                <th className="py-2.5 px-3">Last Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {ledger.vendorSummaries.map((v) => {
                const isSelected = selectedVendorId === v.vendorId;
                return (
                  <tr
                    key={v.vendorId}
                    onClick={() => setSelectedVendorId(isSelected ? '' : v.vendorId)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{v.vendorName}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{v.grnCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{v.paymentCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatMoney(v.openingBalance, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-blue-800 tabular-nums">
                      {formatMoney(v.totalPurchases, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                      {formatMoney(v.totalSalesTax, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-800 tabular-nums">
                      {formatMoney(v.totalWht236g, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 tabular-nums">
                      {formatMoney(v.totalPayments, currency)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                        v.closingBalance > 0
                          ? 'text-red-700'
                          : v.closingBalance < 0
                          ? 'text-emerald-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {formatMoney(v.closingBalance, currency)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">
                      {v.lastActivityDate || '—'}
                    </td>
                  </tr>
                );
              })}
              {ledger.vendorSummaries.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-500">
                    No company ledger activity found for the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
            {ledger.vendorSummaries.length > 1 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-300 font-semibold text-slate-900">
                  <td className="py-2.5 px-3">Total ({ledger.vendorSummaries.length} companies)</td>
                  <td className="py-2.5 px-3 text-right font-mono">{summaryTotals.grnCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono">{summaryTotals.paymentCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {formatMoney(summaryTotals.openingBalance, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-blue-800 tabular-nums">
                    {formatMoney(summaryTotals.totalPurchases, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {formatMoney(summaryTotals.totalSalesTax, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-800 tabular-nums">
                    {formatMoney(summaryTotals.totalWht236g, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700 tabular-nums">
                    {formatMoney(summaryTotals.totalPayments, currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-red-700 tabular-nums">
                    {formatMoney(summaryTotals.closingBalance, currency)}
                  </td>
                  <td className="py-2.5 px-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Detailed Running Ledger Statement */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
            {selectedVendor ? `${selectedVendor.company} — Ledger Statement` : 'Combined Vendor Ledger Statement'} ({ledger.rows.length} entries)
          </h3>
          {search.trim() && (
            <span className="text-[11px] text-amber-700 font-medium">
              Filtered by search &ldquo;{search.trim()}&rdquo; — running balance reflects full timeline
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                <th className="py-2.5 px-3">Date</th>
                {!selectedVendor && <th className="py-2.5 px-3">Vendor</th>}
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Ref #</th>
                <th className="py-2.5 px-3">Comp Inv #</th>
                <th className="py-2.5 px-3">Description</th>
                <th className="py-2.5 px-3 text-right">Sales Tax</th>
                <th className="py-2.5 px-3 text-right">WHT 236G</th>
                <th className="py-2.5 px-3 text-right">Credit (+)</th>
                <th className="py-2.5 px-3 text-right">Debit (−)</th>
                <th className="py-2.5 px-3 text-right">Running Bal.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {/* Opening Balance Row */}
              <tr className="bg-slate-50/60 font-medium text-slate-700">
                <td className="py-2 px-3 font-mono">{fromDate || '—'}</td>
                {!selectedVendor && <td className="py-2 px-3">All Vendors</td>}
                <td className="py-2 px-3">Opening</td>
                <td className="py-2 px-3">—</td>
                <td className="py-2 px-3">—</td>
                <td className="py-2 px-3 text-slate-500">Balance brought forward</td>
                <td className="py-2 px-3 text-right font-mono">—</td>
                <td className="py-2 px-3 text-right font-mono">—</td>
                <td className="py-2 px-3 text-right font-mono">—</td>
                <td className="py-2 px-3 text-right font-mono">—</td>
                <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                  {formatMoney(ledger.openingBalance, currency)}
                </td>
              </tr>

              {ledger.rows.map((r) => {
                const typeMeta = ENTRY_TYPE_META[r.type];
                return (
                  <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{r.date}</td>
                    {!selectedVendor && (
                      <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {r.vendorName}
                      </td>
                    )}
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded border ${typeMeta.badgeClass}`}
                      >
                        {typeMeta.label}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {r.refNo}
                    </td>
                    <td className="py-2 px-3 font-mono text-blue-800 whitespace-nowrap">
                      {r.companyInvoiceNo || '—'}
                    </td>
                    <td className="py-2 px-3 text-slate-600 max-w-[260px] truncate" title={r.description}>
                      {r.description}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {r.salesTaxAmount > 0 ? formatMoney(r.salesTaxAmount, currency) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-800 tabular-nums whitespace-nowrap">
                      {r.wht236gAmount > 0 ? formatMoney(r.wht236gAmount, currency) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-blue-800 font-medium tabular-nums whitespace-nowrap">
                      {r.purchaseCredit > 0 ? formatMoney(r.purchaseCredit, currency) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-700 font-medium tabular-nums whitespace-nowrap">
                      {r.paymentDebit > 0 ? formatMoney(r.paymentDebit, currency) : '—'}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        r.runningBalance > 0
                          ? 'text-red-700'
                          : r.runningBalance < 0
                          ? 'text-emerald-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {formatMoney(r.runningBalance, currency)}
                    </td>
                  </tr>
                );
              })}

              {ledger.rows.length === 0 && (
                <tr>
                  <td colSpan={selectedVendor ? 10 : 11} className="py-10 text-center text-slate-500">
                    No transactions in this period. Record purchases / GRNs or post &ldquo;Supplier Payment&rdquo; entries in Cash Book.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 border-t border-slate-300 font-semibold text-slate-900">
                <td className="py-2.5 px-3 font-mono">{toDate || '—'}</td>
                {!selectedVendor && <td className="py-2.5 px-3" />}
                <td className="py-2.5 px-3" colSpan={4}>
                  Closing Totals ({periodLabel})
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                  {formatMoney(ledger.totalSalesTax, currency)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-emerald-800 tabular-nums">
                  {formatMoney(ledger.totalWht236g, currency)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-blue-800 tabular-nums">
                  {formatMoney(ledger.totalPurchases, currency)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-emerald-700 tabular-nums">
                  {formatMoney(ledger.totalPayments, currency)}
                </td>
                <td
                  className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                    ledger.closingBalance > 0
                      ? 'text-red-700'
                      : ledger.closingBalance < 0
                      ? 'text-emerald-700'
                      : 'text-slate-900'
                  }`}
                >
                  {formatMoney(ledger.closingBalance, currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
