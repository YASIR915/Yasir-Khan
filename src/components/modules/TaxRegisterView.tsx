import { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  FileSpreadsheet,
  FileDown,
  Filter,
  Landmark,
  ShieldCheck,
  AlertTriangle,
  Receipt,
  X,
} from 'lucide-react';
import type {
  Customer,
  Invoice,
  OrgSettings,
  SalesmanDocument,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  buildTaxRegisterRows,
  summarizeTaxRegister,
  type TaxFilerFilter,
} from '../../lib/taxEngine';
import { SalesmanSelect } from '../SalesmanSelect';

interface TaxRegisterViewProps {
  settings: OrgSettings;
  invoices: Invoice[];
  customers: Customer[];
  salesmen: SalesmanDocument[];
}

export function TaxRegisterView({
  settings,
  invoices,
  customers,
  salesmen,
}: TaxRegisterViewProps) {
  const currency = settings.currency || 'PKR';
  const [tab, setTab] = useState<'ledger' | 'party_summary'>('ledger');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filerFilter, setFilerFilter] = useState<TaxFilerFilter>('all');
  const [partyQuery, setPartyQuery] = useState('');
  const [selectedSalesman, setSelectedSalesman] = useState<SalesmanDocument | null>(null);
  const [includeVoid, setIncludeVoid] = useState(false);

  const filteredRows = useMemo(
    () =>
      buildTaxRegisterRows(invoices, customers, {
        dateFrom,
        dateTo,
        filerFilter,
        partyQuery,
        salesmanId: selectedSalesman?.id,
        salesmanName: selectedSalesman?.name,
        includeVoid,
      }),
    [invoices, customers, dateFrom, dateTo, filerFilter, partyQuery, selectedSalesman, includeVoid]
  );

  const summary = useMemo(() => summarizeTaxRegister(filteredRows), [filteredRows]);

  const hasFilters = Boolean(dateFrom || dateTo || filerFilter !== 'all' || partyQuery.trim() || selectedSalesman || includeVoid);

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setFilerFilter('all');
    setPartyQuery('');
    setSelectedSalesman(null);
    setIncludeVoid(false);
  };

  const buildFilterLabel = () => {
    const parts: string[] = [];
    if (dateFrom || dateTo) parts.push(`Dates: ${dateFrom || 'Start'} to ${dateTo || 'Today'}`);
    if (filerFilter === 'filer') parts.push('NTN Saved (0.55%)');
    if (filerFilter === 'non_filer') parts.push('No NTN (2.5%)');
    if (selectedSalesman) parts.push(`Salesman: ${selectedSalesman.salesmanCode} - ${selectedSalesman.name}`);
    if (partyQuery.trim()) parts.push(`Search: ${partyQuery.trim()}`);
    if (includeVoid) parts.push('Includes Void');
    return parts.length > 0 ? parts.join(' | ') : 'All Active Invoices';
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const ledgerData = filteredRows.map((r) => ({
      'Invoice #': r.invoiceNumber,
      Date: r.issueDate,
      'Party Code': r.partyCode || '-',
      'Party Name': r.partyName,
      'Account Mode': r.accountOn === 'fake' ? 'Dual (Settlement)' : 'Normal',
      'NTN Number': r.ntn || 'Not Saved',
      'Tax Status': r.filerLabel,
      Salesman: r.salesmanCode ? `${r.salesmanCode} - ${r.salesmanName}` : r.salesmanName || '-',
      'Taxable Subtotal': r.taxableSubtotal,
      'WHT Rate (%)': r.whtRate,
      'Tax Deducted (WHT)': r.whtAmount,
      'Invoice Total': r.totalAmount,
      Status: r.status.toUpperCase(),
    }));
    const partyData = summary.partySummary.map((p) => ({
      'Party Code': p.partyCode || '-',
      'Party Name': p.partyName,
      'NTN Number': p.ntn || 'Not Saved',
      'Tax Status': p.filerLabel,
      'Invoices Count': p.invoiceCount,
      'Total Taxable Subtotal': p.taxableSubtotal,
      'Total Tax Deducted (WHT)': p.totalWhtAmount,
      'Total Invoice Value': p.totalInvoiceAmount,
    }));
    const wsLedger = XLSX.utils.json_to_sheet(
      ledgerData.length > 0 ? ledgerData : [{ Info: 'No tax entries match the selected filters.' }]
    );
    const wsParty = XLSX.utils.json_to_sheet(
      partyData.length > 0 ? partyData : [{ Info: 'No party tax summaries match the selected filters.' }]
    );
    XLSX.utils.book_append_sheet(wb, wsLedger, 'Tax Ledger');
    XLSX.utils.book_append_sheet(wb, wsParty, 'Party Summary');
    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `tax_register_wht_${stamp}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(14);
    doc.text(`${settings.companyName || 'AL-HARRAM ENTERPRISES'} — WHT Tax Register`, 14, 14);
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`Filters: ${buildFilterLabel()}`, 14, 20);
    doc.text(
      `Total Tax: ${formatMoney(summary.totalWhtAmount, currency)}  |  NTN Saved (0.55%): ${formatMoney(summary.filerWhtAmount, currency)} (${summary.filerCount})  |  No NTN (2.5%): ${formatMoney(summary.nonFilerWhtAmount, currency)} (${summary.nonFilerCount})  |  Generated: ${new Date().toLocaleString()}`,
      14,
      25
    );
    doc.setTextColor(15, 23, 42);

    if (tab === 'ledger') {
      autoTable(doc, {
        startY: 30,
        head: [['Invoice #', 'Date', 'Party', 'NTN', 'Tax Type', 'Salesman', 'Taxable Amt', 'Rate %', 'Tax Deducted', 'INV Total']],
        body: filteredRows.map((r) => [
          r.invoiceNumber,
          r.issueDate,
          `${r.partyCode ? `[${r.partyCode}] ` : ''}${r.partyName}`,
          r.ntn || 'No NTN',
          r.hasNtn ? '0.55%' : '2.5%',
          r.salesmanName || '-',
          r.taxableSubtotal.toFixed(2),
          `${r.whtRate.toFixed(2)}%`,
          r.whtAmount.toFixed(2),
          r.totalAmount.toFixed(2),
        ]),
        styles: { fontSize: 7.5, cellPadding: 2 },
        headStyles: { fillColor: [15, 23, 42] },
        columnStyles: {
          6: { halign: 'right' },
          7: { halign: 'right' },
          8: { halign: 'right' },
          9: { halign: 'right' },
        },
        foot: [[
          'TOTAL',
          `${summary.invoiceCount} inv`,
          '',
          '',
          '',
          '',
          summary.totalTaxableSubtotal.toFixed(2),
          '',
          summary.totalWhtAmount.toFixed(2),
          summary.totalInvoiceValue.toFixed(2),
        ]],
        footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      });
    } else {
      autoTable(doc, {
        startY: 30,
        head: [['Party Code', 'Party Name', 'NTN Number', 'Tax Status', 'Invoices', 'Taxable Subtotal', 'Total WHT Tax', 'Total Invoice Value']],
        body: summary.partySummary.map((p) => [
          p.partyCode || '-',
          p.partyName,
          p.ntn || 'Not Saved',
          p.filerLabel,
          String(p.invoiceCount),
          p.taxableSubtotal.toFixed(2),
          p.totalWhtAmount.toFixed(2),
          p.totalInvoiceAmount.toFixed(2),
        ]),
        styles: { fontSize: 8, cellPadding: 2.2 },
        headStyles: { fillColor: [15, 23, 42] },
        columnStyles: {
          4: { halign: 'right' },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right' },
        },
        foot: [[
          '',
          'TOTAL',
          '',
          '',
          String(summary.invoiceCount),
          summary.totalTaxableSubtotal.toFixed(2),
          summary.totalWhtAmount.toFixed(2),
          summary.totalInvoiceValue.toFixed(2),
        ]],
        footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      });
    }

    const stamp = new Date().toISOString().slice(0, 10);
    doc.save(`tax_register_${tab}_${stamp}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* Header banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Tax Register (WHT u/s 236H)</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Har invoice ka tax auto jama hota hai: <strong>NTN saved party → 0.55%</strong> ·{' '}
              <strong>No NTN party → 2.50%</strong>. Date, NTN status, ya salesman ke mutabiq report nikalyn.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
          >
            <FileDown className="w-4 h-4" />
            Export PDF Report
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Tax Collected</span>
            <Receipt className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatMoney(summary.totalWhtAmount, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            From {summary.invoiceCount} invoice{summary.invoiceCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>NTN Saved Tax (0.55%)</span>
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono text-emerald-900 tabular-nums">
            {formatMoney(summary.filerWhtAmount, currency)}
          </div>
          <div className="text-[11px] text-emerald-700 mt-1">
            {summary.filerCount} filer invoice{summary.filerCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-amber-800">
            <span>No NTN Tax (2.50%)</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-xl font-bold font-mono text-amber-900 tabular-nums">
            {formatMoney(summary.nonFilerWhtAmount, currency)}
          </div>
          <div className="text-[11px] text-amber-700 mt-1">
            {summary.nonFilerCount} non-NTN invoice{summary.nonFilerCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Taxable Sales (Subtotal)</div>
          <div className="mt-1.5 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatMoney(summary.totalTaxableSubtotal, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            INV Total: {formatMoney(summary.totalInvoiceValue, currency)}
          </div>
        </div>
      </div>

      {/* Filters & Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                tab === 'ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Invoice Tax Ledger ({filteredRows.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('party_summary')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                tab === 'party_summary' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Party-Wise Summary ({summary.partySummary.length})
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Filter className="w-3.5 h-3.5" />
            <span>{buildFilterLabel()}</span>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-red-700 hover:underline font-medium ml-1"
              >
                <X className="w-3 h-3" /> Clear
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">NTN Tax Category</label>
            <select
              value={filerFilter}
              onChange={(e) => setFilerFilter(e.target.value as TaxFilerFilter)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Invoices</option>
              <option value="filer">NTN Saved (0.55%)</option>
              <option value="non_filer">No NTN (2.50%)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Party / NTN / INV#</label>
            <input
              type="text"
              value={partyQuery}
              onChange={(e) => setPartyQuery(e.target.value)}
              placeholder="Search party, code, NTN..."
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Salesman</label>
            <SalesmanSelect
              salesmen={salesmen}
              valueId={selectedSalesman?.id}
              includeAllInactive
              allowClear
              placeholder="All Salesmen"
              onChange={(s) => setSelectedSalesman(s)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 pb-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeVoid}
              onChange={(e) => setIncludeVoid(e.target.checked)}
              className="rounded border-slate-300"
            />
            Include Void Invoices
          </label>
        </div>

        {/* Tables */}
        {tab === 'ledger' ? (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">Invoice #</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Party (Code &amp; Name)</th>
                  <th className="px-3 py-2.5 text-left font-semibold">NTN Number</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Tax Rule</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Salesman</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Taxable Subtotal</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Rate</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Tax Deducted</th>
                  <th className="px-3 py-2.5 text-right font-semibold">INV Total</th>
                  <th className="px-3 py-2.5 text-center font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-slate-500">
                      No tax records found for the current filters. Create an invoice to see auto-deducted 0.55% / 2.5% tax here.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => (
                    <tr key={row.invoiceId} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.invoiceNumber}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">{row.issueDate}</td>
                      <td className="px-3 py-2 text-slate-800">
                        <div className="font-medium">
                          {row.partyCode ? <span className="font-mono text-slate-500 mr-1">[{row.partyCode}]</span> : null}
                          {row.partyName}
                        </div>
                        {row.accountOn === 'fake' && (
                          <div className="text-[10px] text-amber-700">Dual Account · Original: {row.originalPartyName}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                        {row.ntn || <span className="text-amber-700 font-sans italic">Not Saved</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded-full ${
                            row.hasNtn
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {row.hasNtn ? 'NTN Saved · 0.55%' : 'No NTN · 2.5%'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                        {row.salesmanCode ? `${row.salesmanCode} - ${row.salesmanName}` : row.salesmanName || '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                        {formatMoney(row.taxableSubtotal, currency)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.whtRate.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                        {formatMoney(row.whtAmount, currency)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                        {formatMoney(row.totalAmount, currency)}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <span className="uppercase text-[10px] font-semibold text-slate-600">{row.status}</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredRows.length > 0 && (
                <tfoot className="bg-slate-100 border-t border-slate-300 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={6} className="px-3 py-2.5 text-right">
                      Total ({summary.invoiceCount} invoices)
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(summary.totalTaxableSubtotal, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">—</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(summary.totalWhtAmount, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(summary.totalInvoiceValue, currency)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">Party Code</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Party Name</th>
                  <th className="px-3 py-2.5 text-left font-semibold">NTN Number</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Tax Rule</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Invoices</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Taxable Subtotal</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Total WHT Tax</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Total INV Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.partySummary.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      No party tax summaries found for the current filters.
                    </td>
                  </tr>
                ) : (
                  summary.partySummary.map((p) => (
                    <tr key={p.partyKey} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono text-slate-600">{p.partyCode || '—'}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{p.partyName}</td>
                      <td className="px-3 py-2 font-mono text-slate-700">
                        {p.ntn || <span className="text-amber-700 font-sans italic">Not Saved</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded-full ${
                            p.hasNtn
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {p.filerLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{p.invoiceCount}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {formatMoney(p.taxableSubtotal, currency)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                        {formatMoney(p.totalWhtAmount, currency)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                        {formatMoney(p.totalInvoiceAmount, currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {summary.partySummary.length > 0 && (
                <tfoot className="bg-slate-100 border-t border-slate-300 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={4} className="px-3 py-2.5 text-right">
                      Total ({summary.partySummary.length} parties)
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{summary.invoiceCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(summary.totalTaxableSubtotal, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(summary.totalWhtAmount, currency)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatMoney(summary.totalInvoiceValue, currency)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
