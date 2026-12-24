import React, { useMemo, useState } from 'react';
import { Download, Printer, X, CheckCircle2, Lock, AlertTriangle } from 'lucide-react';
import {
  CCVDocument,
  CCVMenuLabel,
  CurrencyCode,
  PRINCIPAL_COMPANIES,
  Product,
  StockBatch,
} from '../../../types/erp';
import { buildConsolidatedStockSummary, formatCcvTimestamp } from '../../../lib/ccvEngine';
import { exportCcvPdf } from '../../../lib/ccvExport';
import { formatMoney } from '../../../lib/rbac';

interface CCVPrintPreviewModalProps {
  ccv: CCVDocument | null;
  companyName: string;
  currency?: CurrencyCode;
  ccvLabel?: CCVMenuLabel;
  companyOrder?: string[];
  products?: Product[];
  stockBatches?: StockBatch[];
  canPrint?: boolean;
  onClose: () => void;
}

function fmtQty(n: number): string {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: n % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function fmtVal(n: number): string {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function CCVPrintPreviewModal({
  ccv,
  companyName,
  currency = 'PKR',
  ccvLabel = 'CCV',
  companyOrder = [...PRINCIPAL_COMPANIES],
  products = [],
  stockBatches = [],
  canPrint = true,
  onClose,
}: CCVPrintPreviewModalProps) {
  const [includeBreakup, setIncludeBreakup] = useState(false);
  const [printedAt, setPrintedAt] = useState<Date>(() => new Date());

  const summary = useMemo(() => {
    if (!ccv) return null;
    return buildConsolidatedStockSummary(ccv.invoices || [], companyOrder, {
      stockBatches,
      products,
    });
  }, [ccv, companyOrder, stockBatches, products]);

  if (!ccv || !summary) return null;

  const createdLabel = formatCcvTimestamp(ccv.createdAt || ccv.ccvDate);
  const printedLabel = formatCcvTimestamp(printedAt);

  const handleDownloadPdf = () => {
    const now = new Date();
    setPrintedAt(now);
    exportCcvPdf({
      ccv,
      companyName,
      ccvLabel,
      includeBreakup,
      companyOrder,
      stockBatches,
      products,
      printedAt: now,
      mode: 'download',
    });
  };

  const handleBrowserPrint = () => {
    const now = new Date();
    setPrintedAt(now);
    setTimeout(() => {
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }
    }, 30);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4 print:static print:inset-auto print:bg-white print:p-0 print:block"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ccv-print-modal-title"
        className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden print:max-h-none print:max-w-none print:shadow-none print:border-0 print:rounded-none print:overflow-visible"
      >
        {/* Action Toolbar (hidden when printing) */}
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex items-center gap-2.5">
            <h2 id="ccv-print-modal-title" className="text-sm font-bold text-slate-900">
              {ccvLabel} Stock &amp; Invoice Summary — <span className="font-mono">{ccv.ccvNumber}</span>
            </h2>
            {ccv.isLocked && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                <Lock className="w-3 h-3" />
                <span>Handed Over &amp; Locked</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeBreakup}
                onChange={(e) => setIncludeBreakup(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Invoice-wise Breakup</span>
            </label>

            {canPrint && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleBrowserPrint}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Sheet</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Body (compact spacing to fit maximum items per page) */}
        <div className="overflow-y-auto flex-1 p-3 sm:p-5 space-y-3 bg-white text-slate-900 print:overflow-visible print:p-1 print:space-y-2">
          {/* Missing Batch/Expiry Warning (screen only) */}
          {summary.missingBatchCount > 0 && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 print:hidden">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span>
                <strong>{summary.missingBatchCount}</strong> item line(s) are missing Batch No. or Expiry. Highlighted below in amber.
              </span>
            </div>
          )}

          {/* Compact Voucher Header Banner */}
          <div className="border border-slate-300 rounded-md overflow-hidden">
            <div className="bg-slate-900 text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2 print:py-1.5 print:px-2.5">
              <div>
                <div className="text-xs sm:text-sm font-bold tracking-wide uppercase leading-tight">
                  {companyName}
                </div>
                <div className="text-[10px] text-slate-300 font-medium leading-tight">
                  CONSOLIDATED CHALLAN VOUCHER ({ccvLabel.toUpperCase()}) — BATCH, EXPIRY &amp; LIVE REMAINING STOCK
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-bold leading-tight">{ccv.ccvNumber}</div>
                <div className="text-[10px] text-slate-300 leading-tight">Status: {ccv.status}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1 px-3 py-1.5 bg-slate-50 text-[11px] border-t border-slate-200 print:text-[9.5px] print:py-1 print:px-2">
              <div>
                <span className="text-slate-500">Date:</span>{' '}
                <strong className="font-mono text-slate-900">{ccv.ccvDate}</strong>
              </div>
              <div>
                <span className="text-slate-500">Area:</span>{' '}
                <strong className="text-slate-900">{ccv.area || 'All Areas'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Salesman:</span>{' '}
                <strong className="text-slate-900">{ccv.salesmanName || 'Unassigned'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Receiver:</span>{' '}
                <strong className="text-slate-900">
                  {ccv.handover ? ccv.handover.receiverName : 'Pending'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Created:</span>{' '}
                <strong className="font-mono text-slate-900">{createdLabel}</strong>
              </div>
              <div>
                <span className="text-slate-500">By:</span>{' '}
                <strong className="text-slate-900">{ccv.createdByName}</strong>
              </div>
              <div>
                <span className="text-slate-500">Inv / Units:</span>{' '}
                <strong className="font-mono text-slate-900">
                  {summary.invoiceList.length} / {fmtQty(summary.grandTotalUnits)}
                </strong>
              </div>
              <div className="text-[10px] text-slate-600 print:text-[8.5px]">
                <span className="font-medium">Print:</span>{' '}
                <span className="font-mono">{printedLabel}</span>
              </div>
              {ccv.remarks && (
                <div className="col-span-2 sm:col-span-4 pt-0.5 border-t border-slate-200 text-slate-700 text-[10px]">
                  <span className="text-slate-500 font-medium">Remarks:</span> {ccv.remarks}
                </div>
              )}
            </div>
          </div>

          {/* Company-Separated Compact Stock Tables */}
          <div className="space-y-3 print:space-y-2">
            {summary.companies.length === 0 ? (
              <div className="p-6 text-center border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
                No item lines found inside the attached invoices. Verify invoice item rows exist before picking.
              </div>
            ) : (
              summary.companies.map((section) => (
                <section
                  key={section.company}
                  className="border border-slate-300 rounded-md overflow-hidden"
                >
                  <div className="bg-slate-200 px-2.5 py-1 border-b border-slate-300 flex flex-wrap items-center justify-between gap-2 print:py-0.5 print:px-2">
                    <h3 className="text-[11px] font-bold tracking-wide text-slate-900 uppercase">
                      COMPANY: {section.company}
                    </h3>
                    <div className="text-[10px] font-mono font-semibold text-slate-800">
                      {section.items.length} Items · Qty: {fmtQty(section.subtotalQty)} · Bon:{' '}
                      {fmtQty(section.subtotalBonus)} · Total: {fmtQty(section.subtotalUnits)} · Val:{' '}
                      {fmtVal(section.subtotalAmount)}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[11px] print:text-[9px]">
                      <thead>
                        <tr className="bg-slate-800 text-white font-semibold">
                          <th className="py-1 px-2 w-24 print:py-0.5 print:px-1">Item Code</th>
                          <th className="py-1 px-2 print:py-0.5 print:px-1">Item Name</th>
                          <th className="py-1 px-2 w-24 print:py-0.5 print:px-1">Batch</th>
                          <th className="py-1 px-2 w-20 text-center print:py-0.5 print:px-1">Expiry</th>
                          <th className="py-1 px-2 w-14 text-right print:py-0.5 print:px-1">Qty</th>
                          <th className="py-1 px-2 w-14 text-right print:py-0.5 print:px-1">Bonus</th>
                          <th className="py-1 px-2 w-14 text-right print:py-0.5 print:px-1">Total</th>
                          <th className="py-1 px-2 w-20 text-right print:py-0.5 print:px-1">Rem. Stock</th>
                          <th className="py-1 px-2 w-20 text-right print:py-0.5 print:px-1">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {section.items.map((item, idx) => (
                          <tr
                            key={`${section.company}-${item.prodName}-${item.prodCode}-${item.batch}-${idx}`}
                            className="hover:bg-slate-50"
                          >
                            <td className="py-0.5 px-2 font-mono text-slate-600 print:py-[1px] print:px-1">
                              {item.prodCode || '—'}
                            </td>
                            <td className="py-0.5 px-2 text-slate-900 print:py-[1px] print:px-1">
                              <div className="font-medium leading-tight">{item.prodName}</div>
                              {includeBreakup && item.breakup.length > 0 && (
                                <div className="text-[9.5px] font-mono text-slate-500 leading-tight">
                                  {item.breakup
                                    .map(
                                      (b) =>
                                        `#${b.invoiceNo}:${fmtQty(b.qty)}${b.bonus > 0 ? `+${fmtQty(b.bonus)}` : ''}`
                                    )
                                    .join(', ')}
                                </div>
                              )}
                            </td>
                            <td
                              className={`py-0.5 px-2 font-mono print:py-[1px] print:px-1 ${
                                item.batch ? 'text-slate-800' : 'text-amber-700 font-bold'
                              }`}
                            >
                              {item.batch || '—'}
                            </td>
                            <td
                              className={`py-0.5 px-2 font-mono text-center print:py-[1px] print:px-1 ${
                                item.expiry ? 'text-slate-700' : 'text-amber-700 font-bold'
                              }`}
                            >
                              {item.expiry || '—'}
                            </td>
                            <td className="py-0.5 px-2 text-right font-mono tabular-nums print:py-[1px] print:px-1">
                              {fmtQty(item.totalQty)}
                            </td>
                            <td className="py-0.5 px-2 text-right font-mono tabular-nums text-slate-600 print:py-[1px] print:px-1">
                              {fmtQty(item.totalBonus)}
                            </td>
                            <td className="py-0.5 px-2 text-right font-mono font-bold tabular-nums text-slate-900 print:py-[1px] print:px-1">
                              {fmtQty(item.totalUnits)}
                            </td>
                            <td className="py-0.5 px-2 text-right font-mono tabular-nums text-teal-800 font-semibold print:py-[1px] print:px-1">
                              {item.remainingStock !== null ? fmtQty(item.remainingStock) : '—'}
                            </td>
                            <td className="py-0.5 px-2 text-right font-mono tabular-nums text-slate-900 print:py-[1px] print:px-1">
                              {fmtVal(item.totalAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                          <td className="py-1 px-2 print:py-0.5 print:px-1" />
                          <td className="py-1 px-2 print:py-0.5 print:px-1" colSpan={3}>
                            Subtotal ({section.company})
                          </td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums print:py-0.5 print:px-1">
                            {fmtQty(section.subtotalQty)}
                          </td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums print:py-0.5 print:px-1">
                            {fmtQty(section.subtotalBonus)}
                          </td>
                          <td className="py-1 px-2 text-right font-mono tabular-nums print:py-0.5 print:px-1">
                            {fmtQty(section.subtotalUnits)}
                          </td>
                          <td className="py-1 px-2 print:py-0.5 print:px-1" />
                          <td className="py-1 px-2 text-right font-mono tabular-nums print:py-0.5 print:px-1">
                            {fmtVal(section.subtotalAmount)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>
              ))
            )}
          </div>

          {/* Bottom Section: Compact Included Invoices & Grand Total */}
          <section className="border border-slate-300 rounded-md overflow-hidden break-inside-avoid">
            <div className="bg-slate-100 px-2.5 py-1 border-b border-slate-300 flex items-center justify-between">
              <h3 className="text-[11px] font-bold text-slate-900 uppercase">
                Included Invoices ({summary.invoiceList.length})
              </h3>
              <span className="text-xs font-mono font-bold text-slate-900">
                Grand Total: {formatMoney(summary.grandTotalAmount, currency)}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] print:text-[9px]">
                <thead>
                  <tr className="bg-slate-800 text-white font-semibold">
                    <th className="py-1 px-2 w-8 text-center print:py-0.5 print:px-1">#</th>
                    <th className="py-1 px-2 print:py-0.5 print:px-1">Invoice No</th>
                    <th className="py-1 px-2 print:py-0.5 print:px-1">Date</th>
                    <th className="py-1 px-2 print:py-0.5 print:px-1">Customer / Party</th>
                    <th className="py-1 px-2 print:py-0.5 print:px-1">Area</th>
                    <th className="py-1 px-2 print:py-0.5 print:px-1">Salesman</th>
                    <th className="py-1 px-2 text-right print:py-0.5 print:px-1">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {summary.invoiceList.map((inv, idx) => (
                    <tr key={inv.invoiceKey}>
                      <td className="py-0.5 px-2 text-center font-mono text-slate-500 print:py-[1px] print:px-1">{idx + 1}</td>
                      <td className="py-0.5 px-2 font-mono font-semibold text-slate-900 print:py-[1px] print:px-1">{inv.invoiceNo}</td>
                      <td className="py-0.5 px-2 font-mono text-slate-600 print:py-[1px] print:px-1">{inv.invoiceDate}</td>
                      <td className="py-0.5 px-2 font-medium text-slate-900 print:py-[1px] print:px-1">{inv.custName}</td>
                      <td className="py-0.5 px-2 text-slate-600 print:py-[1px] print:px-1">{inv.area}</td>
                      <td className="py-0.5 px-2 text-slate-600 print:py-[1px] print:px-1">{inv.salesmanName}</td>
                      <td className="py-0.5 px-2 text-right font-mono font-semibold tabular-nums text-slate-900 print:py-[1px] print:px-1">
                        {formatMoney(inv.amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-200 border-t border-slate-300 font-bold text-slate-900">
                    <td className="py-1 px-2 print:py-0.5 print:px-1" />
                    <td className="py-1 px-2 font-mono print:py-0.5 print:px-1">GRAND TOTAL</td>
                    <td className="py-1 px-2 font-mono print:py-0.5 print:px-1">{summary.invoiceList.length} Inv</td>
                    <td className="py-1 px-2 print:py-0.5 print:px-1" colSpan={3}>
                      Qty: {fmtQty(summary.grandTotalQty)} + Bon: {fmtQty(summary.grandTotalBonus)} ={' '}
                      {fmtQty(summary.grandTotalUnits)} Units
                    </td>
                    <td className="py-1 px-2 text-right font-mono tabular-nums print:py-0.5 print:px-1">
                      {formatMoney(summary.grandTotalAmount, currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Signatures & Handover Footer */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 text-[11px] text-slate-700 break-inside-avoid print:pt-3 print:text-[9px]">
            <div className="pt-6 border-t border-slate-400">
              <div className="font-semibold text-slate-900">Prepared By</div>
              <div>{ccv.createdByName || 'Staff'}</div>
            </div>
            <div className="pt-8 border-t border-slate-400">
              <div className="font-semibold text-slate-900">Warehouse Checked By</div>
              <div>{ccv.seenByWarehouseAt ? `Seen: ${ccv.seenByWarehouseAt.slice(0, 16).replace('T', ' ')}` : 'Pending Warehouse Verification'}</div>
            </div>
            <div className="pt-2 border-t border-slate-400">
              {ccv.handover?.signatureDataUrl ? (
                <img
                  src={ccv.handover.signatureDataUrl}
                  alt={`Signature of ${ccv.handover.receiverName}`}
                  className="h-10 object-contain mb-1"
                />
              ) : (
                <div className="h-6" />
              )}
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                {ccv.handover && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />}
                <span>
                  {ccv.handover ? `Received By: ${ccv.handover.receiverName}` : 'Receiver Signature & Date'}
                </span>
              </div>
              {ccv.handover && (
                <div className="text-[11px] text-slate-500">
                  {ccv.handover.handoverAt.slice(0, 16).replace('T', ' ')}
                  {ccv.handover.otpCode ? ` · OTP: ${ccv.handover.otpCode}` : ''}
                </div>
              )}
            </div>
          </div>

          {ccv.handover?.receivingPhotoDataUrl && (
            <div className="pt-4 border-t border-slate-200 break-inside-avoid">
              <div className="text-xs font-bold text-slate-800 mb-2">
                Attached Signed Receiving Page Proof ({ccv.handover.receiverName})
              </div>
              <img
                src={ccv.handover.receivingPhotoDataUrl}
                alt={`Signed receiving slip for ${ccv.ccvNumber}`}
                className="max-h-72 object-contain border border-slate-300 rounded bg-white p-1"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
