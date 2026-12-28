import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import type {
  BookerOrder,
  CurrencyCode,
  Customer,
  DistributionSale,
  ModuleId,
  PendingFieldRecovery,
  PharmaReturn,
  UserRole,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import { getActiveBearerToken, resolveApiUrl } from '../../lib/serverAuthClient';
import { emitLiveSyncEvent } from '../../lib/liveSyncClient';
import { updateBookerOrderStatus, type ActorContext } from '../../lib/erpService';
import { auth } from '../../lib/firebase';

interface FieldRecoveryApprovalsViewProps {
  role: UserRole;
  actor: ActorContext;
  currency: CurrencyCode;
  customers: Customer[];
  distributionSales: DistributionSale[];
  bookerOrders: BookerOrder[];
  pharmaReturns: PharmaReturn[];
  onNavigateModule?: (mod: ModuleId) => void;
  onReloadWorkspace: () => Promise<void>;
}

type OpTab = 'recoveries' | 'orders' | 'returns';

const METHOD_LABELS: Record<'cash' | 'bank_transfer' | 'cheque', string> = {
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
};

export function FieldRecoveryApprovalsView({
  role,
  actor,
  currency,
  customers,
  distributionSales,
  bookerOrders,
  pharmaReturns,
  onNavigateModule,
  onReloadWorkspace,
}: FieldRecoveryApprovalsViewProps) {
  const isOperator = role === 'admin' || role === 'manager';

  const [activeTab, setActiveTab] = useState<OpTab>('recoveries');
  const [records, setRecords] = useState<PendingFieldRecovery[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>(
    isOperator ? 'pending' : 'all'
  );

  // Salesman cash recovery submission form
  const [collectionDate, setCollectionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [custName, setCustName] = useState('');
  const [custCode, setCustCode] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank_transfer' | 'cheque'>('cash');
  const [referenceNo, setReferenceNo] = useState('');
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Review note input for operator reject/approve
  const [reviewNoteMap, setReviewNoteMap] = useState<Record<string, string>>({});

  const partySuggestions = useMemo(() => {
    const map = new Map<string, { name: string; code: string }>();
    for (const c of customers) {
      const name = (c.company || c.name || '').trim();
      if (name) map.set(name.toLowerCase(), { name, code: c.custCode || '' });
    }
    for (const s of distributionSales) {
      const name = (s.custName || '').trim();
      if (name && !map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), { name, code: s.custCode || '' });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [customers, distributionSales]);

  const loadRecoveries = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl('/api/erp/field-recoveries'), {
        headers: { Authorization: `Bearer ${token || ''}` },
      });
      if (!res.ok) {
        const p = await res.json().catch(() => ({}));
        throw new Error(p?.error || `Failed to load field recoveries (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as { records?: PendingFieldRecovery[] };
      setRecords(Array.isArray(data.records) ? data.records : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load field recoveries.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecoveries();
  }, [loadRecoveries]);

  const handleSubmitRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Math.round((Number(amount) || 0) * 100) / 100;
    if (!custName.trim()) {
      setErrorMsg('Party / Pharmacy name likhein.');
      return;
    }
    if (numAmt <= 0) {
      setErrorMsg('Amount 0 se zyada honi chahiye.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl('/api/erp/field-recoveries'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          collectionDate,
          custName: custName.trim(),
          custCode: custCode.trim() || undefined,
          invoiceNo: invoiceNo.trim() || undefined,
          paymentMethod,
          referenceNo: referenceNo.trim() || undefined,
          amount: numAmt,
          remarks: remarks.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Failed to submit recovery (HTTP ${res.status}).`);
      }
      setCustName('');
      setCustCode('');
      setInvoiceNo('');
      setReferenceNo('');
      setAmount('');
      setRemarks('');
      setNotice(
        `Recovery ${data?.record?.receiptRef || ''} (${formatMoney(numAmt, currency)}) PENDING bhej di gayi hai — Computer Operator approve karenge.`
      );
      void emitLiveSyncEvent({
        module: 'recovery',
        action: 'field_recovery.submit',
        targetId: data?.record?.id,
      });
      await loadRecoveries();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit cash recovery.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (rec: PendingFieldRecovery, decision: 'approved' | 'rejected') => {
    const note = (reviewNoteMap[rec.id] || '').trim();
    if (decision === 'rejected' && note.length < 3) {
      setErrorMsg('Reject karne se pehle kam az kam 3 harf ka reason likhein.');
      return;
    }
    setBusyId(rec.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl(`/api/erp/field-recoveries/${encodeURIComponent(rec.id)}/decision`), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ decision, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Failed to update recovery (HTTP ${res.status}).`);
      }
      setNotice(
        decision === 'approved'
          ? `${rec.receiptRef} (${formatMoney(rec.amount, currency)} — ${rec.custName}) APPROVED! Ab oficjal Cash Receipt / Recovery Ledger mein adjust kar sakte hain.`
          : `${rec.receiptRef} rejected.`
      );
      void emitLiveSyncEvent({
        module: 'recovery',
        action: `field_recovery.${decision}`,
        targetId: rec.id,
      });
      await loadRecoveries();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Decision save failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleOrderDecision = async (order: BookerOrder, nextStatus: 'converted' | 'cancelled') => {
    setBusyId(order.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      if (auth.currentUser) {
        await updateBookerOrderStatus(actor, order, nextStatus);
      } else {
        const token = await getActiveBearerToken();
        const res = await fetch(resolveApiUrl('/api/erp/workspace/mutate'), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token || ''}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            collection: 'bookerOrders',
            docId: order.id,
            op: 'update',
            data: { status: nextStatus, updatedAt: new Date().toISOString() },
          }),
        });
        if (!res.ok) {
          throw new Error('Could not update order status.');
        }
      }
      await onReloadWorkspace();
      setNotice(
        nextStatus === 'converted'
          ? `Order ${order.orderNumber} (${order.custName}) approved by Computer Operator.`
          : `Order ${order.orderNumber} rejected.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update order.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingRecoveries = useMemo(
    () => records.filter((r) => r.status === 'pending'),
    [records]
  );
  const filteredRecoveries = useMemo(
    () => (statusFilter === 'all' ? records : records.filter((r) => r.status === statusFilter)),
    [records, statusFilter]
  );
  const pendingOrders = useMemo(
    () => bookerOrders.filter((o) => o.status === 'submitted'),
    [bookerOrders]
  );
  const pendingReturns = useMemo(
    () => pharmaReturns.filter((r) => r.returnType === 'sales_return' && r.status === 'pending'),
    [pharmaReturns]
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
            <Banknote className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {isOperator
                ? 'Computer Operator Approvals (Orders, Returns & Recovery)'
                : 'Salesman Field Recovery (Pending Submission)'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isOperator
                ? 'Salesman ke bheje hue Cash Recovery, Booked Orders aur Sales Returns yahan verify aur approve karein. Official Invoicing Admin-only rehti hai.'
                : 'Mobile se Cash / Bank / Cheque recovery submit karein (Invoicing allowed nahi). Computer Operator approve karenge.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadRecoveries()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700">✕</button>
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-700">✕</button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setActiveTab('recoveries')}
          className={`text-left bg-white border rounded-xl p-3.5 ${
            activeTab === 'recoveries' ? 'border-emerald-500 ring-1 ring-emerald-200' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>Pending Cash Recoveries</span>
            <Banknote className="w-4 h-4" />
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="font-mono text-xl font-bold text-slate-900">{pendingRecoveries.length}</span>
            <span className="font-mono text-xs font-semibold text-emerald-700">
              {formatMoney(pendingRecoveries.reduce((s, r) => s + r.amount, 0), currency)}
            </span>
          </div>
        </button>

        {isOperator && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`text-left bg-white border rounded-xl p-3.5 ${
                activeTab === 'orders' ? 'border-indigo-500 ring-1 ring-indigo-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-indigo-800">
                <span>Pending Booked Orders</span>
                <ShoppingBag className="w-4 h-4" />
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-xl font-bold text-slate-900">{pendingOrders.length}</span>
                <span className="font-mono text-xs font-semibold text-indigo-700">
                  {formatMoney(pendingOrders.reduce((s, o) => s + (Number(o.totalTpValue) || 0), 0), currency)}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('returns')}
              className={`text-left bg-white border rounded-xl p-3.5 ${
                activeTab === 'returns' ? 'border-amber-500 ring-1 ring-amber-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-amber-800">
                <span>Pending Sales Returns</span>
                <RotateCcw className="w-4 h-4" />
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-xl font-bold text-slate-900">{pendingReturns.length}</span>
                <span className="font-mono text-xs font-semibold text-amber-700">
                  {formatMoney(pendingReturns.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0), currency)}
                </span>
              </div>
            </button>
          </>
        )}
      </div>

      {/* SALESMAN SUBMIT FORM (Always shown to employees; collapsible/available to operators too) */}
      {(!isOperator || activeTab === 'recoveries') && (
        <form onSubmit={handleSubmitRecovery} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <Clock className="w-4 h-4 text-amber-600" />
            <span>Submit New Cash Recovery (Saves as PENDING)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Party / Pharmacy *</label>
              <input
                list="fr-party-list"
                required
                value={custName}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustName(val);
                  const m = partySuggestions.find((p) => p.name.toLowerCase() === val.trim().toLowerCase());
                  setCustCode(m?.code || '');
                }}
                placeholder="Type or select pharmacy"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
              <datalist id="fr-party-list">
                {partySuggestions.map((p) => (
                  <option key={`${p.code}-${p.name}`} value={p.name} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Amount (PKR) *</label>
              <input
                type="number"
                min={1}
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 15000"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Payment Mode</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'bank_transfer' | 'cheque')}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="cheque">Cheque</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={collectionDate}
                onChange={(e) => setCollectionDate(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Invoice # (Optional)</label>
              <input
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder="e.g. 40872"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Slip / Cheque / Ref #</label>
              <input
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
              <div className="flex gap-2">
                <input
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Collection note..."
                  className="flex-1 px-2.5 py-2 border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg whitespace-nowrap disabled:opacity-50"
                >
                  {submitting ? 'Sending...' : 'Submit Pending'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 1: CASH RECOVERIES LIST */}
      {activeTab === 'recoveries' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              {isOperator ? 'Salesman Cash Recovery Submissions' : 'My Submitted Cash Recoveries'}
            </span>
            <div className="flex items-center gap-1">
              {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md capitalize ${
                    statusFilter === st ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                <tr>
                  <th className="py-2 px-3">Ref #</th>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Salesman</th>
                  <th className="py-2 px-3">Party</th>
                  <th className="py-2 px-3">Mode / Inv</th>
                  <th className="py-2 px-3 text-right">Amount</th>
                  <th className="py-2 px-3">Status</th>
                  {isOperator && <th className="py-2 px-3 text-right">Operator Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecoveries.length === 0 ? (
                  <tr>
                    <td colSpan={isOperator ? 8 : 7} className="py-8 text-center text-slate-500">
                      Koi {statusFilter !== 'all' ? statusFilter : ''} recovery submission nahi hai.
                    </td>
                  </tr>
                ) : (
                  filteredRecoveries.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-800">{rec.receiptRef}</td>
                      <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{rec.collectionDate}</td>
                      <td className="py-2 px-3 text-slate-700">{rec.salesmanName}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        {rec.custName}
                        {rec.remarks && <div className="text-[10px] text-slate-500">{rec.remarks}</div>}
                      </td>
                      <td className="py-2 px-3 text-slate-600">
                        {METHOD_LABELS[rec.paymentMethod]}
                        {rec.invoiceNo ? ` · #${rec.invoiceNo}` : ''}
                        {rec.referenceNo ? ` · ${rec.referenceNo}` : ''}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                        {formatMoney(rec.amount, currency)}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold capitalize ${
                            rec.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : rec.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {rec.status}
                        </span>
                        {rec.reviewedByName && (
                          <div className="text-[10px] text-slate-500 mt-0.5">{rec.reviewedByName}</div>
                        )}
                      </td>
                      {isOperator && (
                        <td className="py-2 px-3 text-right">
                          {rec.status === 'pending' ? (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <input
                                value={reviewNoteMap[rec.id] || ''}
                                onChange={(e) =>
                                  setReviewNoteMap((p) => ({ ...p, [rec.id]: e.target.value }))
                                }
                                placeholder="Note / reason"
                                className="w-28 px-2 py-1 text-[11px] border border-slate-300 rounded"
                              />
                              <button
                                type="button"
                                disabled={busyId === rec.id}
                                onClick={() => void handleDecision(rec, 'approved')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === rec.id}
                                onClick={() => void handleDecision(rec, 'rejected')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-rose-50 border border-rose-300 text-rose-700 rounded hover:bg-rose-100 disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>Reject</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400">{rec.reviewNote || 'Reviewed'}</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: OPERATOR APPROVAL FOR BOOKED ORDERS */}
      {isOperator && activeTab === 'orders' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th className="py-2 px-3">Order #</th>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Salesman / Booker</th>
                <th className="py-2 px-3">Party</th>
                <th className="py-2 px-3 text-right">Packs</th>
                <th className="py-2 px-3 text-right">TP Value</th>
                <th className="py-2 px-3 text-right">Operator Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pendingOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Koi pending booked order approval ke liye nahi hai.
                  </td>
                </tr>
              ) : (
                pendingOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono font-bold text-slate-900">{o.orderNumber}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{o.orderDate}</td>
                    <td className="py-2 px-3 text-slate-700">{o.bookerName}</td>
                    <td className="py-2 px-3 font-medium text-slate-900">{o.custName}</td>
                    <td className="py-2 px-3 text-right font-mono">{o.totalPacks}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold">
                      {formatMoney(o.totalTpValue, currency)}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void handleOrderDecision(o, 'converted')}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 mr-1.5 disabled:opacity-50"
                      >
                        Approve Order
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void handleOrderDecision(o, 'cancelled')}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-rose-50 border border-rose-300 text-rose-700 rounded hover:bg-rose-100 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: PENDING SALES RETURNS SUMMARY */}
      {isOperator && activeTab === 'returns' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-amber-600" />
              <span>Pending Sales Returns ({pendingReturns.length})</span>
            </div>
            {onNavigateModule && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateModule('returns_hub')}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                >
                  Open Returns Hub (Verify/Approve)
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule('warehouse_receipts')}
                  className="px-3 py-1.5 text-xs font-semibold bg-indigo-50 border border-indigo-300 text-indigo-900 rounded-lg hover:bg-indigo-100"
                >
                  Open Warehouse Return Summary
                </button>
              </div>
            )}
          </div>
          {pendingReturns.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                  <tr>
                    <th className="py-1.5 px-3">SRN #</th>
                    <th className="py-1.5 px-3">Date</th>
                    <th className="py-1.5 px-3">Salesman</th>
                    <th className="py-1.5 px-3">Party</th>
                    <th className="py-1.5 px-3">Item</th>
                    <th className="py-1.5 px-3 text-right">Qty</th>
                    <th className="py-1.5 px-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingReturns.slice(0, 40).map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5 px-3 font-mono font-semibold">{r.returnNumber}</td>
                      <td className="py-1.5 px-3 font-mono text-slate-600">{r.returnDate}</td>
                      <td className="py-1.5 px-3">{r.collectedByName || '-'}</td>
                      <td className="py-1.5 px-3">{r.partyName}</td>
                      <td className="py-1.5 px-3">{r.prodName}</td>
                      <td className="py-1.5 px-3 text-right font-mono">{r.qty}</td>
                      <td className="py-1.5 px-3 text-right font-mono font-semibold">
                        {formatMoney(r.totalAmount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
