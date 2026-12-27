import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  DistributionSale,
  Invoice,
  InvoiceItem,
  PharmaReturn,
  PharmaReturnCondition,
  SalesmanDocument,
  SalesRep,
  StockBatch,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import type { ActorContext } from '../../lib/erpService';
import {
  buildInvoiceOptionsForReturn,
  submitInvoiceWiseSalesReturns,
  type InvoiceOptionForReturn,
} from '../../lib/invoiceReturnService';

interface InvoiceWiseReturnModalProps {
  open: boolean;
  onClose: () => void;
  actor: ActorContext;
  currency: CurrencyCode;
  distributionSales: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  stockBatches?: StockBatch[];
  existingReturns: PharmaReturn[];
  salesmen?: SalesmanDocument[];
  salesReps?: SalesRep[];
  initialInvoiceNo?: string;
  initialCollectorName?: string;
  onSaved: (message: string) => Promise<void> | void;
}

interface LineDraft {
  checked: boolean;
  qty: string;
  rate: string;
  batchCode: string;
  expiryDate: string;
  condition: PharmaReturnCondition;
}

export function InvoiceWiseReturnModal({
  open,
  onClose,
  actor,
  currency,
  distributionSales,
  invoices = [],
  invoiceItemsById = {},
  stockBatches = [],
  existingReturns,
  salesmen = [],
  salesReps = [],
  initialInvoiceNo = '',
  initialCollectorName = '',
  onSaved,
}: InvoiceWiseReturnModalProps) {
  const allInvoices = useMemo(
    () =>
      buildInvoiceOptionsForReturn({
        distributionSales,
        invoices,
        invoiceItemsById,
        stockBatches,
        existingReturns,
      }),
    [distributionSales, invoices, invoiceItemsById, stockBatches, existingReturns]
  );

  const collectorOptions = useMemo(() => {
    const names = new Set<string>();
    if (actor.displayName?.trim()) names.add(actor.displayName.trim());
    for (const s of salesmen) {
      if (s.status === 'active' && s.name?.trim()) names.add(s.name.trim());
    }
    for (const r of salesReps) {
      if (r.status === 'active' && r.repName?.trim()) names.add(r.repName.trim());
    }
    for (const inv of allInvoices) {
      if (inv.salesmanName?.trim()) names.add(inv.salesmanName.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [actor.displayName, salesmen, salesReps, allInvoices]);

  const [invoiceSearch, setInvoiceSearch] = useState(initialInvoiceNo);
  const [selectedInvoiceKey, setSelectedInvoiceKey] = useState<string>(() => {
    if (!initialInvoiceNo) return '';
    const match = allInvoices.find(
      (i) => i.invoiceNo.toLowerCase() === initialInvoiceNo.trim().toLowerCase()
    );
    return match?.invoiceKey || '';
  });
  const [returnDate, setReturnDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [collectedByName, setCollectedByName] = useState(initialCollectorName || actor.displayName || '');
  const [remarks, setRemarks] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedInvoice: InvoiceOptionForReturn | null = useMemo(
    () => allInvoices.find((i) => i.invoiceKey === selectedInvoiceKey) || null,
    [allInvoices, selectedInvoiceKey]
  );

  const initDraftsForInvoice = (inv: InvoiceOptionForReturn) => {
    const next: Record<string, LineDraft> = {};
    for (const line of inv.lines) {
      next[line.lineKey] = {
        checked: false,
        qty: line.maxReturnableQty > 0 ? String(line.maxReturnableQty) : '0',
        rate: String(line.unitRate || 0),
        batchCode: line.batchCode,
        expiryDate: line.expiryDate,
        condition: 'expired',
      };
    }
    setDrafts(next);
    setCollectedByName(initialCollectorName || inv.salesmanName || actor.displayName || '');
    setErrorMsg(null);
  };

  const handleSelectInvoice = (inv: InvoiceOptionForReturn) => {
    setSelectedInvoiceKey(inv.invoiceKey);
    initDraftsForInvoice(inv);
  };

  const filteredInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    const list = q
      ? allInvoices.filter((inv) =>
          `${inv.invoiceNo} ${inv.custName} ${inv.custCode} ${inv.salesmanName} ${inv.area} ${inv.invoiceDate} ${inv.company}`
            .toLowerCase()
            .includes(q)
        )
      : allInvoices;
    return list.slice(0, 60);
  }, [allInvoices, invoiceSearch]);

  const selectedLinesSummary = useMemo(() => {
    if (!selectedInvoice) return { rows: [], totalQty: 0, totalAmount: 0, hasExceed: false };
    const rows = selectedInvoice.lines
      .map((line) => {
        const d = drafts[line.lineKey];
        if (!d || !d.checked) return null;
        const qty = Math.max(0, Number(d.qty) || 0);
        if (qty <= 0) return null;
        const rate = Math.max(0, Number(d.rate) || 0);
        const exceedsSold = qty > line.maxReturnableQty;
        return {
          line,
          draft: d,
          qty,
          rate,
          lineTotal: Math.round(qty * rate * 100) / 100,
          exceedsSold,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      rows,
      totalQty: rows.reduce((s, r) => s + r.qty, 0),
      totalAmount: Math.round(rows.reduce((s, r) => s + r.lineTotal, 0) * 100) / 100,
      hasExceed: rows.some((r) => r.exceedsSold),
    };
  }, [selectedInvoice, drafts]);

  if (!open) return null;

  const updateDraft = (lineKey: string, patch: Partial<LineDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [lineKey]: {
        ...(prev[lineKey] || {
          checked: false,
          qty: '0',
          rate: '0',
          batchCode: '',
          expiryDate: '',
          condition: 'expired',
        }),
        ...patch,
      },
    }));
  };

  const toggleAllLines = (checked: boolean) => {
    if (!selectedInvoice) return;
    const next: Record<string, LineDraft> = { ...drafts };
    for (const line of selectedInvoice.lines) {
      const existing = next[line.lineKey] || {
        checked: false,
        qty: String(line.maxReturnableQty || 0),
        rate: String(line.unitRate || 0),
        batchCode: line.batchCode,
        expiryDate: line.expiryDate,
        condition: 'expired' as PharmaReturnCondition,
      };
      next[line.lineKey] = {
        ...existing,
        checked: checked && line.maxReturnableQty > 0,
      };
    }
    setDrafts(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) {
      setErrorMsg('Pehle koi invoice select karein.');
      return;
    }
    if (selectedLinesSummary.rows.length === 0) {
      setErrorMsg('Kam az kam 1 item select karein jiski Return Qty > 0 ho.');
      return;
    }
    if (selectedLinesSummary.hasExceed && exceptionReason.trim().length < 5) {
      setErrorMsg('Return Qty remaining invoice qty se zyada hai — Admin Approval ke liye reason likhein.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await submitInvoiceWiseSalesReturns({
        actor,
        invoice: selectedInvoice,
        returnDate,
        collectedByName,
        remarks,
        exceptionReason,
        lines: selectedLinesSummary.rows.map((r) => ({
          prodCode: r.line.prodCode,
          prodName: r.line.prodName,
          company: r.line.company,
          batchCode: r.draft.batchCode,
          expiryDate: r.draft.expiryDate,
          qty: r.qty,
          rate: r.rate,
          condition: r.draft.condition,
          soldQtyRef: r.line.soldQty,
          exceedsSold: r.exceedsSold,
        })),
      });
      await onSaved(
        `Invoice #${selectedInvoice.invoiceNo}: ${res.createdCount} item(s) (${formatMoney(res.totalAmount, currency)}) Warehouse Return Summary mein bhej diye gaye hain${
          res.requiresAdminApprovalCount > 0
            ? ` (${res.requiresAdminApprovalCount} Admin approval required).`
            : '.'
        }`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save invoice-wise sales return.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-5xl shadow-2xl max-h-[94vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Invoice-Wise Sales Return (Multi-Item)</h3>
              <p className="text-[11px] text-slate-500">
                Invoice select karein → items / qty / batch pick karein → seedha Warehouse Return Summary mein pending jayega.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-medium">
              {errorMsg}
            </div>
          )}

          {/* Step 1: Pick Invoice */}
          {!selectedInvoice ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    autoFocus
                    value={invoiceSearch}
                    onChange={(e) => setInvoiceSearch(e.target.value)}
                    placeholder="Invoice #, party name, booker/salesman, area, date search karein..."
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  {filteredInvoices.length} / {allInvoices.length} invoices
                </span>
              </div>

              {filteredInvoices.length === 0 ? (
                <div className="p-8 text-center text-slate-500 border border-dashed border-slate-300 rounded-xl">
                  Koi matching invoice nahi mili. Distribution Sales upload karein ya search change karein.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[55vh]">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-[11px] text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Invoice #</th>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Party / Pharmacy</th>
                        <th className="py-2 px-3">Salesman / Booker</th>
                        <th className="py-2 px-3">Area</th>
                        <th className="py-2 px-3 text-right">Items</th>
                        <th className="py-2 px-3 text-right">Net Value</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredInvoices.map((inv) => (
                        <tr
                          key={inv.invoiceKey}
                          onClick={() => handleSelectInvoice(inv)}
                          className="hover:bg-indigo-50/50 cursor-pointer"
                        >
                          <td className="py-2 px-3 font-mono font-bold text-slate-900">{inv.invoiceNo}</td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{inv.invoiceDate || '-'}</td>
                          <td className="py-2 px-3 font-medium text-slate-800">{inv.custName}</td>
                          <td className="py-2 px-3 text-slate-700">{inv.salesmanName || '-'}</td>
                          <td className="py-2 px-3 text-slate-500">{inv.area || '-'}</td>
                          <td className="py-2 px-3 text-right font-mono">{inv.lines.length}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">
                            {formatMoney(inv.totalNetValue, currency)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectInvoice(inv);
                              }}
                              className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800"
                            >
                              Select
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Selected Invoice Summary Header */}
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <FileText className="w-4 h-4 text-indigo-700 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-indigo-950">
                      Invoice #{selectedInvoice.invoiceNo} — {selectedInvoice.custName}
                    </div>
                    <div className="text-[11px] text-indigo-800">
                      Date: {selectedInvoice.invoiceDate || '-'} · Salesman/Booker: {selectedInvoice.salesmanName || 'Unassigned'} · Area: {selectedInvoice.area || 'General'} · Invoice Net: {formatMoney(selectedInvoice.totalNetValue, currency)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedInvoiceKey('')}
                  className="px-2.5 py-1 rounded-lg border border-indigo-300 bg-white text-indigo-900 text-[11px] font-semibold hover:bg-indigo-100"
                >
                  Change Invoice
                </button>
              </div>

              {/* Meta fields */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Return Date</label>
                  <input
                    type="date"
                    required
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Salesman / Booker (Collected By)</label>
                  <input
                    list="inv-ret-collectors"
                    value={collectedByName}
                    onChange={(e) => setCollectedByName(e.target.value)}
                    placeholder="Select or type name"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                  />
                  <datalist id="inv-ret-collectors">
                    {collectorOptions.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                  <input
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Optional return reason / carton note"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Line Items Table */}
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">
                    Invoice Items ({selectedInvoice.lines.length}) — Tick karein jo items wapas lene hain
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleAllLines(true)}
                      className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    >
                      Select Returnable All
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleAllLines(false)}
                      className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    >
                      Clear All
                    </button>
                  </div>
                </div>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-2 px-2 w-8 text-center">✓</th>
                      <th className="py-2 px-2">Item</th>
                      <th className="py-2 px-2">Batch</th>
                      <th className="py-2 px-2">Expiry</th>
                      <th className="py-2 px-2 text-right">Sold</th>
                      <th className="py-2 px-2 text-right">Ret'd</th>
                      <th className="py-2 px-2 text-right">Max</th>
                      <th className="py-2 px-2 w-20">Return Qty</th>
                      <th className="py-2 px-2 w-24">Rate</th>
                      <th className="py-2 px-2 w-28">Condition</th>
                      <th className="py-2 px-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedInvoice.lines.map((line) => {
                      const d = drafts[line.lineKey] || {
                        checked: false,
                        qty: String(line.maxReturnableQty || 0),
                        rate: String(line.unitRate || 0),
                        batchCode: line.batchCode,
                        expiryDate: line.expiryDate,
                        condition: 'expired' as PharmaReturnCondition,
                      };
                      const numQty = Math.max(0, Number(d.qty) || 0);
                      const numRate = Math.max(0, Number(d.rate) || 0);
                      const rowTotal = Math.round(numQty * numRate * 100) / 100;
                      const exceeds = d.checked && numQty > line.maxReturnableQty;

                      return (
                        <tr
                          key={line.lineKey}
                          className={d.checked ? (exceeds ? 'bg-rose-50/60' : 'bg-emerald-50/40') : 'hover:bg-slate-50'}
                        >
                          <td className="py-2 px-2 text-center">
                            <input
                              type="checkbox"
                              checked={d.checked}
                              onChange={(e) => updateDraft(line.lineKey, { checked: e.target.checked })}
                              className="rounded border-slate-300"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <div className="font-semibold text-slate-900">{line.prodName}</div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {line.prodCode} · {line.company}
                            </div>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              value={d.batchCode}
                              onChange={(e) => updateDraft(line.lineKey, { batchCode: e.target.value })}
                              className="w-24 px-1.5 py-1 border border-slate-300 rounded font-mono text-[11px]"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              value={d.expiryDate}
                              placeholder="MM-YYYY"
                              onChange={(e) => updateDraft(line.lineKey, { expiryDate: e.target.value })}
                              className="w-20 px-1.5 py-1 border border-slate-300 rounded font-mono text-[11px]"
                            />
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-slate-700">{line.soldQty}</td>
                          <td className="py-2 px-2 text-right font-mono text-amber-700">{line.alreadyReturnedQty}</td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-emerald-700">
                            {line.maxReturnableQty}
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              min={0}
                              value={d.qty}
                              onChange={(e) =>
                                updateDraft(line.lineKey, {
                                  qty: e.target.value,
                                  checked: Number(e.target.value) > 0,
                                })
                              }
                              className={`w-16 px-1.5 py-1 border rounded font-mono text-[11px] ${
                                exceeds ? 'border-rose-400 bg-rose-50 text-rose-900' : 'border-slate-300'
                              }`}
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={d.rate}
                              onChange={(e) => updateDraft(line.lineKey, { rate: e.target.value })}
                              className="w-20 px-1.5 py-1 border border-slate-300 rounded font-mono text-[11px]"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={d.condition}
                              onChange={(e) =>
                                updateDraft(line.lineKey, {
                                  condition: e.target.value as PharmaReturnCondition,
                                })
                              }
                              className="px-1.5 py-1 border border-slate-300 rounded bg-white text-[11px]"
                            >
                              <option value="expired">Expired</option>
                              <option value="short_expiry">Short Expiry</option>
                              <option value="damaged">Damaged</option>
                              <option value="resaleable">Resaleable</option>
                            </select>
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-semibold text-slate-900">
                            {d.checked ? formatMoney(rowTotal, currency) : '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {selectedLinesSummary.hasExceed && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-rose-900">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Qty remaining returnable amount se zyada hai — Admin Approval Reason required</span>
                  </div>
                  <input
                    value={exceptionReason}
                    onChange={(e) => setExceptionReason(e.target.value)}
                    placeholder="Reason likhein (e.g. bonus pack return / previous manual bill)..."
                    className="w-full px-2.5 py-1.5 border border-rose-300 rounded-lg bg-white text-slate-900"
                  />
                </div>
              )}
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-700">
            {selectedInvoice ? (
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  Selected: <strong>{selectedLinesSummary.rows.length}</strong> items ·{' '}
                  <strong className="font-mono">{selectedLinesSummary.totalQty}</strong> packs ·{' '}
                  <strong className="font-mono text-slate-900">
                    {formatMoney(selectedLinesSummary.totalAmount, currency)}
                  </strong>
                </span>
              </span>
            ) : (
              <span>Step 1 of 2: Invoice select karein</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!selectedInvoice || selectedLinesSummary.rows.length === 0 || saving}
              onClick={handleSubmit}
              className="px-4 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Send to Warehouse Return Summary'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
