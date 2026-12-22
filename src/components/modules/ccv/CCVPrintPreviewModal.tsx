import React, { useMemo, useState } from 'react';
import { Download, Printer, X, CheckCircle2, Lock } from 'lucide-react';
import { CCVDocument, CCVMenuLabel, CurrencyCode, PRINCIPAL_COMPANIES } from '../../../types/erp';
import { buildConsolidatedStockSummary } from '../../../lib/ccvEngine';
import { exportCcvPdf } from '../../../lib/ccvExport';
import { formatMoney } from '../../../lib/rbac';

interface CCVPrintPreviewModalProps {
  ccv: CCVDocument | null;
  companyName: string;
  currency?: CurrencyCode;
  ccvLabel?: CCVMenuLabel;
  companyOrder?: string[];
  canPrint?: boolean;
  onClose: () => void;
}

function fmtQty(n: number): string {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: n % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function CCVPrintPreviewModal({
  ccv,
  companyName,
  currency = 'PKR',
  ccvLabel = 'CCV',
  companyOrder = [...PRINCIPAL_COMPANIES],
  canPrint = true,
  onClose,
}: CCVPrintPreviewModalProps) {
  const [includeBreakup, setIncludeBreakup] = useState(false);

  const summary = useMemo(() => {
    if (!ccv) return null;
    return buildConsolidatedStockSummary(ccv.invoices || [], companyOrder);
  }, [ccv, companyOrder]);

  if (!ccv || !summary) return null;

  const handleDownloadPdf = () => {
    exportCcvPdf({
      ccv,
      companyName,
      ccvLabel,
      includeBreakup,
      companyOrder,
      mode: 'download',
    });
  };

  const handleBrowserPrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:block"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ccv-print-modal-title"
        className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden print:max-h-none print:shadow-none print:border-0 print:rounded-none print:overflow-visible"
      >
        {/* Action Toolbar (hidden when printing) */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-3">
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

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 cursor-pointer">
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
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

        {/* Printable Document Body */}
        <div className="overflow-y-auto flex-1 p-5 sm:p-7 space-y-6 bg-white text-slate-900 print:overflow-visible print:p-2">
          {/* Voucher Header Banner */}
          <div className="border border-slate-300 rounded-lg overflow-hidden">
            <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold tracking-wide uppercase">{companyName}</div>
                <div className="text-[11px] text-slate-300 font-medium">
                  CONSOLIDATED CHALLAN VOUCHER ({ccvLabel.toUpperCase()}) — COMPANY-WISE STOCK SUMMARY
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-base font-bold">{ccv.ccvNumber}</div>
                <div className="text-[11px] text-slate-300">Status: {ccv.status}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 p-3.5 bg-slate-50 text-xs border-t border-slate-200">
              <div>
                <span className="text-slate-500 font-medium">Date:</span>{' '}
                <strong className="font-mono text-slate-900">{ccv.ccvDate}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">Area:</span>{' '}
                <strong className="text-slate-900">{ccv.area || 'All Areas'}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">Salesman / Booker:</span>{' '}
                <strong className="text-slate-900">{ccv.salesmanName || 'Unassigned'}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">Created By:</span>{' '}
                <strong className="text-slate-900">{ccv.createdByName}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">Invoices / Units:</span>{' '}
                <strong className="font-mono text-slate-900">
                  {summary.invoiceList.length} Inv · {fmtQty(summary.grandTotalUnits)} Units
                </strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">Receiver / Handover:</span>{' '}
                <strong className="text-slate-900">
                  {ccv.handover
                    ? `${ccv.handover.receiverName}${ccv.handover.receiverMobile ? ` (${ccv.handover.receiverMobile})` : ''}`
                    : 'Pending Handover'}
                </strong>
              </div>
              {ccv.remarks && (
                <div className="col-span-2 sm:col-span-3 pt-1 border-t border-slate-200 text-slate-700">
                  <span className="text-slate-500 font-medium">Remarks:</span> {ccv.remarks}
                </div>
              )}
            </div>
          </div>

          {/* Company-Separated Stock Sections (LISKO heading -> items A-Z, then STERIES heading -> items A-Z, etc.) */}
          <div className="space-y-5">
            {summary.companies.length === 0 ? (
              <div className="p-6 text-center border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
                No item lines found inside the attached invoices. Verify invoice item rows exist before picking.
              </div>
            ) : (
              summary.companies.map((section) => (
                <section
                  key={section.company}
                  className="border border-slate-300 rounded-lg overflow-hidden break-inside-avoid"
                >
                  <div className="bg-slate-200 px-3.5 py-2 border-b border-slate-300 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs sm:text-sm font-bold tracking-wide text-slate-900 uppercase">
                      COMPANY: {section.company}
                    </h3>
                    <div className="text-xs font-mono font-semibold text-slate-800">
                      {section.items.length} Items · Qty: {fmtQty(section.subtotalQty)} · Bonus:{' '}
                      {fmtQty(section.subtotalBonus)} · Total Units: {fmtQty(section.subtotalUnits)}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-800 text-white font-semibold">
                          <th className="py-2 px-3 w-10 text-center">#</th>
                          <th className="py-2 px-3 w-28">Company</th>
                          <th className="py-2 px-3">Item Name (A–Z)</th>
                          {!includeBreakup && <th className="py-2 px-3 w-28">Code</th>}
                          <th className="py-2 px-3 w-20 text-right">Total Qty</th>
                          <th className="py-2 px-3 w-20 text-right">Bonus</th>
                          <th className="py-2 px-3 w-24 text-right">Total Units</th>
                          {includeBreakup && <th className="py-2 px-3">Invoice-wise Breakup</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {section.items.map((item, idx) => (
                          <tr key={`${section.company}-${item.prodName}-${item.prodCode}-${idx}`} className="hover:bg-slate-50">
                            <td className="py-1.5 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                            <td className="py-1.5 px-3 font-semibold text-slate-700">{section.company}</td>
                            <td className="py-1.5 px-3 font-medium text-slate-900">{item.prodName}</td>
                            {!includeBreakup && (
                              <td className="py-1.5 px-3 font-mono text-slate-600">{item.prodCode || '—'}</td>
                            )}
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums">{fmtQty(item.totalQty)}</td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {fmtQty(item.totalBonus)}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                              {fmtQty(item.totalUnits)}
                            </td>
                            {includeBreakup && (
                              <td className="py-1.5 px-3 text-[11px] font-mono text-slate-600">
                                {item.breakup
                                  .map(
                                    (b) =>
                                      `#${b.invoiceNo}: ${fmtQty(b.qty)}${b.bonus > 0 ? `+${fmtQty(b.bonus)}` : ''}`
                                  )
                                  .join(', ')}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                          <td className="py-2 px-3" />
                          <td className="py-2 px-3">{section.company}</td>
                          <td className="py-2 px-3" colSpan={includeBreakup ? 1 : 2}>
                            Subtotal ({section.company})
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {fmtQty(section.subtotalQty)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {fmtQty(section.subtotalBonus)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {fmtQty(section.subtotalUnits)}
                          </td>
                          {includeBreakup && <td className="py-2 px-3" />}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>
              ))
            )}
          </div>

          {/* Bottom Section: Included Invoices & Grand Total */}
          <section className="border border-slate-300 rounded-lg overflow-hidden break-inside-avoid">
            <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 flex items-center justify-between">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 uppercase">
                Included Invoices List ({summary.invoiceList.length} Invoices)
              </h3>
              <span className="text-xs font-mono font-bold text-slate-900">
                Grand Total: {formatMoney(summary.grandTotalAmount, currency)}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-800 text-white font-semibold">
                    <th className="py-2 px-3 w-10 text-center">#</th>
                    <th className="py-2 px-3">Invoice No</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Customer / Party</th>
                    <th className="py-2 px-3">Area</th>
                    <th className="py-2 px-3">Salesman</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {summary.invoiceList.map((inv, idx) => (
                    <tr key={inv.invoiceKey}>
                      <td className="py-1.5 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-1.5 px-3 font-mono font-semibold text-slate-900">{inv.invoiceNo}</td>
                      <td className="py-1.5 px-3 font-mono text-slate-600">{inv.invoiceDate}</td>
                      <td className="py-1.5 px-3 font-medium text-slate-900">{inv.custName}</td>
                      <td className="py-1.5 px-3 text-slate-600">{inv.area}</td>
                      <td className="py-1.5 px-3 text-slate-600">{inv.salesmanName}</td>
                      <td className="py-1.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatMoney(inv.amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-200 border-t border-slate-300 font-bold text-slate-900">
                    <td className="py-2 px-3" />
                    <td className="py-2 px-3 font-mono">GRAND TOTAL</td>
                    <td className="py-2 px-3 font-mono">{summary.invoiceList.length} Inv</td>
                    <td className="py-2 px-3" colSpan={3}>
                      Total Picked Qty: {fmtQty(summary.grandTotalQty)} + Bonus: {fmtQty(summary.grandTotalBonus)} ={' '}
                      {fmtQty(summary.grandTotalUnits)} Units
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {formatMoney(summary.grandTotalAmount, currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Signatures & Handover Footer */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 text-xs text-slate-700 break-inside-avoid">
            <div className="pt-8 border-t border-slate-400">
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
