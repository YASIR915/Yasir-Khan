import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Box,
  CheckCircle2,
  Clock,
  Eye,
  Lock,
  PackageCheck,
  Printer,
  Truck,
  X,
} from 'lucide-react';
import {
  CCVDocument,
  CCVMenuLabel,
  CCVNotification,
  CCVPermissionKey,
  CCVStatus,
  CurrencyCode,
  ModuleId,
  Product,
  SalesmanDocument,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { ActorContext } from '../../lib/erpService';
import { buildConsolidatedStockSummary, CCV_PENDING_HANDOVER_STATUSES, getCcvPrintStats } from '../../lib/ccvEngine';
import { getLocalCcvPrintMeta, markCCVNotificationSeen, updateCCVWarehouseStatus } from '../../lib/ccvService';
import { canAccessModule, formatMoney, hasCcvPermission } from '../../lib/rbac';
import { CCVPrintPreviewModal } from './ccv/CCVPrintPreviewModal';
import { CCVHandoverModal } from './ccv/CCVHandoverModal';
import { ReceivingProofModal, ReceivingProofViewerData } from '../ReceivingProofCapture';

interface WarehouseQueueViewProps {
  role: UserRole;
  actor: ActorContext;
  ccvPermissions?: CCVPermissionKey[];
  ccvLabel?: CCVMenuLabel;
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  products?: Product[];
  stockBatches?: StockBatch[];
  salesReps: SalesRep[];
  salesmen?: SalesmanDocument[];
  ccvs: CCVDocument[];
  notifications: CCVNotification[];
  allowedModules?: ModuleId[];
  onNavigate?: (mod: ModuleId) => void;
  onReload: () => Promise<void>;
}

const STATUS_BADGE: Record<CCVStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700',
  Generated: 'bg-blue-100 text-blue-800',
  'Sent to Warehouse': 'bg-indigo-100 text-indigo-800',
  Received: 'bg-cyan-100 text-cyan-800',
  Picking: 'bg-amber-100 text-amber-800',
  Ready: 'bg-emerald-100 text-emerald-800',
  'Handed Over': 'bg-emerald-700 text-white',
  Cancelled: 'bg-red-100 text-red-700',
};

function fmtTime(iso?: string): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: n % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function WarehouseQueueView({
  role,
  actor,
  ccvPermissions,
  ccvLabel = 'CCV',
  companyName,
  currency,
  companies,
  products = [],
  stockBatches = [],
  salesReps,
  salesmen = [],
  ccvs,
  notifications,
  allowedModules,
  onNavigate,
  onReload,
}: WarehouseQueueViewProps) {
  const canWarehouse = hasCcvPermission(role, 'ccv_warehouse', ccvPermissions);
  const canHandover = hasCcvPermission(role, 'ccv_handover', ccvPermissions);
  const canPrint = hasCcvPermission(role, 'ccv_print', ccvPermissions);

  const [selectedCcvId, setSelectedCcvId] = useState<string>('');
  const [showCompleted, setShowCompleted] = useState(false);
  const [includeBreakup, setIncludeBreakup] = useState(true);
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [previewCcv, setPreviewCcv] = useState<CCVDocument | null>(null);
  const [handoverTarget, setHandoverTarget] = useState<CCVDocument | null>(null);
  const [proofViewer, setProofViewer] = useState<ReceivingProofViewerData | null>(null);

  const queueCcvs = useMemo(
    () =>
      ccvs.filter((c) => {
        if (c.status === 'Cancelled' || c.status === 'Draft') return false;
        if (!showCompleted && !CCV_PENDING_HANDOVER_STATUSES.has(c.status)) return false;
        return true;
      }),
    [ccvs, showCompleted]
  );

  const selectedCcv = useMemo(() => {
    if (selectedCcvId) {
      const exact = ccvs.find((c) => c.id === selectedCcvId);
      if (exact) return exact;
    }
    return queueCcvs[0] || null;
  }, [ccvs, queueCcvs, selectedCcvId]);

  const selectedNotif = useMemo(
    () => (selectedCcv ? notifications.find((n) => n.ccvId === selectedCcv.id) : undefined),
    [notifications, selectedCcv]
  );

  const stockSummary = useMemo(
    () => (selectedCcv ? buildConsolidatedStockSummary(selectedCcv.invoices || [], companies) : null),
    [selectedCcv, companies]
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => n.status !== 'seen').length,
    [notifications]
  );

  const handleOpenNotification = async (notif: CCVNotification) => {
    setSelectedCcvId(notif.ccvId);
    setErrorMsg(null);
    if (notif.status !== 'seen') {
      await markCCVNotificationSeen(actor, notif).catch(() => null);
      await onReload();
    }
  };

  const handleStatusChange = async (nextStatus: 'Received' | 'Picking' | 'Ready') => {
    if (!selectedCcv) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyStatus(nextStatus);
    try {
      await updateCCVWarehouseStatus(actor, selectedCcv, nextStatus, selectedNotif, ccvPermissions);
      setSuccessMsg(`${selectedCcv.ccvNumber} marked as "${nextStatus}".`);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update warehouse status.');
    } finally {
      setBusyStatus(null);
    }
  };

  return (
    <div>
      <div className="space-y-5 print:hidden">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Truck className="w-5 h-5 text-slate-800" />
            <span>Warehouse Picking &amp; Notification Queue ({ccvLabel})</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Receive incoming dispatch vouchers, pick items separated by Company (A–Z), track picking progress, and hand over goods.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded-lg">
            <Bell className="w-3.5 h-3.5 text-amber-700" />
            <span>{unreadCount} Unread Alert(s)</span>
          </span>
          <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
            />
            <span>Include Handed Over</span>
          </label>
        </div>
      </div>

      {onNavigate && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-2">Warehouse &amp; {ccvLabel} Views:</span>
          {([
            { id: 'warehouse_receipts' as ModuleId, label: 'GRN Stock Receipts & Expiry' },
            { id: 'ccv_pending' as ModuleId, label: 'Pending Handover' },
            { id: 'ccv_handed_over' as ModuleId, label: 'Handed Over' },
            { id: 'ccv_list' as ModuleId, label: `${ccvLabel} List` },
            { id: 'ccv_reports' as ModuleId, label: `${ccvLabel} Reports` },
            { id: 'short_expiry' as ModuleId, label: 'Expiry Intimation' },
          ] as Array<{ id: ModuleId; label: string }>)
            .filter((item) => canAccessModule(role, item.id, allowedModules))
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  item.id === 'warehouse_receipts'
                    ? 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{errorMsg}</span>
          </span>
          <button type="button" onClick={() => setErrorMsg(null)} aria-label="Dismiss error" className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{successMsg}</span>
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} aria-label="Dismiss success" className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Notifications & Active Queue */}
        <div className="lg:col-span-4 space-y-4">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Warehouse Notifications ({notifications.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {notifications.map((n) => {
                const isSelected = selectedCcv?.id === n.ccvId;
                const unseen = n.status !== 'seen';
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => void handleOpenNotification(n)}
                    className={`w-full text-left p-3 transition-colors ${
                      isSelected ? 'bg-blue-50' : unseen ? 'bg-amber-50/50 hover:bg-amber-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">{n.ccvNumber}</span>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                          unseen ? 'bg-amber-200 text-amber-950' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {unseen ? 'NEW' : 'SEEN'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 mt-1">{n.message}</p>
                    <div className="text-[10px] font-mono text-slate-500 mt-1.5 space-y-0.5">
                      <div>Sent: {fmtTime(n.sentAt)} · Delivered: {fmtTime(n.deliveredAt)}</div>
                      {n.seenAt && (
                        <div>
                          Seen: {fmtTime(n.seenAt)} {n.seenByName ? `(${n.seenByName})` : ''}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
              {notifications.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  No warehouse notifications yet. Generate or send a {ccvLabel} to notify warehouse staff.
                </div>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Active Picking Queue ({queueCcvs.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {queueCcvs.map((c) => {
                const isSelected = selectedCcv?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedCcvId(c.id)}
                    className={`w-full text-left p-3 flex items-center justify-between gap-2 transition-colors ${
                      isSelected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold flex items-center gap-1.5">
                        <span>{c.ccvNumber}</span>
                        {c.isLocked && <Lock className="w-3 h-3" />}
                      </div>
                      <div className={`text-[11px] truncate ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                        {c.area} · {c.salesmanName} · {c.invoiceCount} inv
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-semibold rounded shrink-0 ${
                        isSelected ? 'bg-slate-700 text-white' : STATUS_BADGE[c.status]
                      }`}
                    >
                      {c.status}
                    </span>
                  </button>
                );
              })}
              {queueCcvs.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  No pending warehouse vouchers in queue.
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Right Column: Selected CCV Stock Picking Sheet & Actions */}
        <div className="lg:col-span-8">
          {!selectedCcv || !stockSummary ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-xs text-slate-500">
              Select a notification or {ccvLabel} from the queue to inspect the company-grouped picking list.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              {/* Selected Header & Status Controls */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-base font-bold font-mono text-slate-900">{selectedCcv.ccvNumber}</h3>
                    <span className={`px-2 py-0.5 text-xs font-semibold rounded ${STATUS_BADGE[selectedCcv.status]}`}>
                      {selectedCcv.status}
                    </span>
                    {selectedCcv.isLocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                        <Lock className="w-3 h-3" />
                        <span>Locked</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Date: <strong>{selectedCcv.ccvDate}</strong> · Area: <strong>{selectedCcv.area}</strong> ·
                    Salesman: <strong>{selectedCcv.salesmanName}</strong> · {selectedCcv.invoiceCount} Invoices ·{' '}
                    {formatMoney(selectedCcv.totalAmount, currency)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canPrint && (() => {
                    const ps = getCcvPrintStats(selectedCcv.auditTrail, getLocalCcvPrintMeta(selectedCcv.id));
                    return (
                      <button
                        type="button"
                        onClick={() => setPreviewCcv(selectedCcv)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg"
                        title={ps.printCount > 0 ? `Printed ${ps.printCount} time(s)` : 'First print (ORIGINAL)'}
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{ps.printCount > 0 ? `Print / PDF (${ps.printCount})` : 'Print / PDF'}</span>
                      </button>
                    );
                  })()}

                  {canWarehouse && !selectedCcv.isLocked && selectedCcv.status !== 'Cancelled' && (
                    <>
                      <button
                        type="button"
                        disabled={Boolean(busyStatus) || selectedCcv.status === 'Received'}
                        onClick={() => void handleStatusChange('Received')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-cyan-700 hover:bg-cyan-800 disabled:opacity-50 text-white rounded-lg"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{busyStatus === 'Received' ? 'Saving...' : 'Mark Received'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyStatus) || selectedCcv.status === 'Picking'}
                        onClick={() => void handleStatusChange('Picking')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg"
                      >
                        <Box className="w-3.5 h-3.5" />
                        <span>{busyStatus === 'Picking' ? 'Saving...' : 'Picking Started'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyStatus) || selectedCcv.status === 'Ready'}
                        onClick={() => void handleStatusChange('Ready')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{busyStatus === 'Ready' ? 'Saving...' : 'Mark Ready'}</span>
                      </button>
                    </>
                  )}

                  {canHandover && !selectedCcv.isLocked && selectedCcv.status !== 'Cancelled' && (
                    <button
                      type="button"
                      onClick={() => setHandoverTarget(selectedCcv)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg"
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      <span>Handover Goods</span>
                    </button>
                  )}

                  {selectedCcv.handover && (
                    <button
                      type="button"
                      onClick={() =>
                        setProofViewer({
                          title: `${ccvLabel} Receiving Proof`,
                          refNumber: selectedCcv.ccvNumber,
                          receiverName: selectedCcv.handover!.receiverName,
                          receiverMobile: selectedCcv.handover!.receiverMobile,
                          receivedAt: selectedCcv.handover!.handoverAt,
                          handedOverBy: selectedCcv.handover!.handedOverByName,
                          otpCode: selectedCcv.handover!.otpCode,
                          remarks: selectedCcv.handover!.remarks,
                          proofType: selectedCcv.handover!.receivingProofType,
                          signatureDataUrl: selectedCcv.handover!.signatureDataUrl,
                          receivingPhotoDataUrl: selectedCcv.handover!.receivingPhotoDataUrl,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-lg"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View Receiving Proof</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Warehouse Timestamp Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px]">
                <div>
                  <span className="text-slate-500 block">Sent</span>
                  <strong className="font-mono text-slate-900">{fmtTime(selectedCcv.sentToWarehouseAt)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Delivered / Seen</span>
                  <strong className="font-mono text-slate-900">
                    {fmtTime(selectedCcv.seenByWarehouseAt || selectedCcv.deliveredToWarehouseAt)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Received</span>
                  <strong className="font-mono text-slate-900">{fmtTime(selectedCcv.receivedAt)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Picking Started</span>
                  <strong className="font-mono text-slate-900">{fmtTime(selectedCcv.pickingStartedAt)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Ready / Handed Over</span>
                  <strong className="font-mono text-slate-900">
                    {fmtTime(selectedCcv.handover?.handoverAt || selectedCcv.readyAt)}
                  </strong>
                </div>
              </div>

              {/* Company-Separated Picking Stock List */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-600" />
                    <span>Consolidated Stock Picking List (By Company, Items A–Z)</span>
                  </h4>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeBreakup}
                      onChange={(e) => setIncludeBreakup(e.target.checked)}
                    />
                    <span>Show Invoice-wise Breakup</span>
                  </label>
                </div>

                {stockSummary.companies.map((section) => (
                  <div key={section.company} className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="bg-slate-200 px-3.5 py-2 flex items-center justify-between text-xs font-bold text-slate-900">
                      <span>COMPANY: {section.company}</span>
                      <span className="font-mono">
                        {section.items.length} Items · Qty: {fmtNum(section.subtotalQty)} · Bonus:{' '}
                        {fmtNum(section.subtotalBonus)} · Units: {fmtNum(section.subtotalUnits)}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-800 text-white">
                            <th className="py-1.5 px-3 w-10 text-center">#</th>
                            <th className="py-1.5 px-3">Item Name (A–Z)</th>
                            <th className="py-1.5 px-3 text-right">Qty</th>
                            <th className="py-1.5 px-3 text-right">Bonus</th>
                            <th className="py-1.5 px-3 text-right">Total Units</th>
                            {includeBreakup && <th className="py-1.5 px-3">Invoice-wise Breakup</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {section.items.map((item, idx) => (
                            <tr key={`${section.company}-${item.prodName}-${idx}`}>
                              <td className="py-1.5 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                              <td className="py-1.5 px-3 font-medium text-slate-900">{item.prodName}</td>
                              <td className="py-1.5 px-3 text-right font-mono">{fmtNum(item.totalQty)}</td>
                              <td className="py-1.5 px-3 text-right font-mono text-slate-500">
                                {fmtNum(item.totalBonus)}
                              </td>
                              <td className="py-1.5 px-3 text-right font-mono font-bold text-slate-900">
                                {fmtNum(item.totalUnits)}
                              </td>
                              {includeBreakup && (
                                <td className="py-1.5 px-3 text-[11px] font-mono text-slate-600">
                                  {item.breakup
                                    .map(
                                      (b) =>
                                        `#${b.invoiceNo}: ${fmtNum(b.qty)}${b.bonus > 0 ? `+${fmtNum(b.bonus)}` : ''}`
                                    )
                                    .join(', ')}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      </div>

      <CCVPrintPreviewModal
        ccv={previewCcv}
        companyName={companyName}
        currency={currency}
        ccvLabel={ccvLabel}
        companyOrder={companies}
        products={products}
        stockBatches={stockBatches}
        actor={actor}
        canPrint={canPrint}
        onCcvUpdated={(updated) => {
          setPreviewCcv(updated);
          void onReload();
        }}
        onClose={() => setPreviewCcv(null)}
      />

      <CCVHandoverModal
        ccv={handoverTarget}
        actor={actor}
        salesReps={salesReps}
        salesmen={salesmen}
        ccvLabel={ccvLabel}
        ccvPermissions={ccvPermissions}
        onClose={() => setHandoverTarget(null)}
        onCompleted={async (updated) => {
          setSuccessMsg(
            `${updated.ccvNumber} handed over to ${updated.handover?.receiverName || 'Receiver'} and locked.`
          );
          await onReload();
        }}
      />

      <ReceivingProofModal proof={proofViewer} onClose={() => setProofViewer(null)} />
    </div>
  );
}
