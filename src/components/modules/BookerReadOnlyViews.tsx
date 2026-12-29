import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  XCircle,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  PartyLedgerNote,
  PharmaReturn,
  RecoveryVoucher,
  UserRole,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  type BookerRecoveryPaymentMethod,
  type BookerRecoveryRequest,
  fetchBookerRecoveryRequests,
  reviewBookerRecoveryRequest,
  submitBookerRecoveryRequest,
} from '../../lib/serverAuthClient';
import {
  BOOKER_RECOVERY_CACHE_PREFIX,
  buildFieldScopeKey,
  enqueueFieldOutbox,
  flushFieldOutbox,
  isLikelyOfflineError,
  listFieldOutboxForScope,
  loadCachedSnapshot,
  saveCachedSnapshot,
} from '../../lib/offlineFieldCache';

interface CombinedReturnCreditRow {
  id: string;
  source: 'credit_note' | 'sales_return_note' | 'warehouse_srn';
  sourceLabel: string;
  voucherNo: string;
  date: string;
  partyName: string;
  partyCode: string;
  areaOrCompany: string;
  salesmanOrCollector: string;
  linkedInvoiceNo: string;
  itemSummary: string;
  amount: number;
  status: string;
  remarks: string;
}

interface BookerReturnsCreditNotesTabProps {
  currency: CurrencyCode;
  partyLedgerNotes: PartyLedgerNote[];
  pharmaReturns: PharmaReturn[];
}

function getStatusBadgeClass(status: string): string {
  const s = status.toLowerCase();
  if (s === 'posted' || s === 'approved' || s === 'adjusted' || s === 'verified') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (s === 'cancelled' || s === 'rejected') {
    return 'bg-rose-50 text-rose-800 border-rose-200';
  }
  return 'bg-amber-50 text-amber-900 border-amber-200';
}

export function BookerReturnsCreditNotesTab({
  currency,
  partyLedgerNotes,
  pharmaReturns,
}: BookerReturnsCreditNotesTabProps) {
  const [filterType, setFilterType] = useState<'all' | 'credit_note' | 'sales_return' | 'warehouse_srn'>('all');
  const [search, setSearch] = useState('');

  const allRows = useMemo<CombinedReturnCreditRow[]>(() => {
    const rows: CombinedReturnCreditRow[] = [];

    for (const note of partyLedgerNotes) {
      const isCreditOrReturn =
        note.noteType === 'sales_return' ||
        note.noteType === 'credit_note' ||
        note.direction === 'credit';
      if (!isCreditOrReturn) continue;

      const isSalesReturn = note.noteType === 'sales_return';
      rows.push({
        id: `pln:${note.id}`,
        source: isSalesReturn ? 'sales_return_note' : 'credit_note',
        sourceLabel: isSalesReturn ? 'Sales Return' : 'Credit Note',
        voucherNo: note.voucherNo || note.id,
        date: note.noteDate || '',
        partyName: note.custName || 'Party',
        partyCode: note.custCode || '',
        areaOrCompany: note.area || note.city || '',
        salesmanOrCollector: note.salesmanName || note.createdByName || '',
        linkedInvoiceNo: note.linkedInvoiceNo || '',
        itemSummary: '',
        amount: Number(note.amount) || 0,
        status: note.status || 'posted',
        remarks: note.remarks || '',
      });
    }

    for (const ret of pharmaReturns) {
      if (ret.returnType !== 'sales_return') continue;
      rows.push({
        id: `srn:${ret.id}`,
        source: 'warehouse_srn',
        sourceLabel: 'Warehouse SRN',
        voucherNo: ret.returnNumber || ret.id,
        date: ret.returnDate || '',
        partyName: ret.partyName || 'Party',
        partyCode: ret.partyCode || '',
        areaOrCompany: ret.company || '',
        salesmanOrCollector: ret.collectedByName || '',
        linkedInvoiceNo: ret.refNo || '',
        itemSummary: `${ret.prodName || ret.prodCode} × ${ret.qty}${ret.batchCode ? ` (B:${ret.batchCode})` : ''}`,
        amount: Number(ret.totalAmount) || 0,
        status: ret.status || 'pending',
        remarks: ret.remarks || '',
      });
    }

    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [partyLedgerNotes, pharmaReturns]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (filterType === 'credit_note' && row.source !== 'credit_note') return false;
      if (filterType === 'sales_return' && row.source !== 'sales_return_note') return false;
      if (filterType === 'warehouse_srn' && row.source !== 'warehouse_srn') return false;
      if (!q) return true;
      return [
        row.voucherNo,
        row.partyName,
        row.partyCode,
        row.areaOrCompany,
        row.linkedInvoiceNo,
        row.itemSummary,
        row.remarks,
        row.salesmanOrCollector,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [allRows, filterType, search]);

  const summary = useMemo(() => {
    let activeTotal = 0;
    let activeCount = 0;
    let pendingCount = 0;
    for (const r of filteredRows) {
      const s = r.status.toLowerCase();
      if (s !== 'cancelled' && s !== 'rejected') {
        activeTotal += r.amount;
        activeCount += 1;
      }
      if (s === 'pending' || s === 'draft') {
        pendingCount += 1;
      }
    }
    return { activeTotal, activeCount, pendingCount };
  }, [filteredRows]);

  return (
    <section className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Sales Return / Credit Note
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Posted credit notes, sales returns, aur warehouse SRN records.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            <Eye className="w-3.5 h-3.5" />
            <span>View Only (Sirf Dekhne Ke Liye)</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-medium text-slate-500">Total Records</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">
              {filteredRows.length}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-emerald-50/60 border border-emerald-200">
            <div className="text-[11px] font-medium text-emerald-800">Active Value</div>
            <div className="text-xl font-bold text-emerald-900 tabular-nums mt-0.5">
              {formatMoney(summary.activeTotal, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-amber-50/60 border border-amber-200">
            <div className="text-[11px] font-medium text-amber-800">Pending Verification</div>
            <div className="text-xl font-bold text-amber-900 tabular-nums mt-0.5">
              {summary.pendingCount}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All'],
                ['sales_return', 'Sales Returns'],
                ['credit_note', 'Credit Notes'],
                ['warehouse_srn', 'Warehouse SRN'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterType(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  filterType === key
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search voucher, party, inv #..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
            Koi Sales Return ya Credit Note record nahi mila.
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Date</th>
                    <th className="px-3 py-2.5 font-semibold">Voucher #</th>
                    <th className="px-3 py-2.5 font-semibold">Type</th>
                    <th className="px-3 py-2.5 font-semibold">Party</th>
                    <th className="px-3 py-2.5 font-semibold">Ref Inv #</th>
                    <th className="px-3 py-2.5 font-semibold">Details / Remarks</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {row.date || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.voucherNo}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-blue-50 text-blue-800 border border-blue-200">
                          {row.sourceLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{row.partyName}</div>
                        {(row.partyCode || row.areaOrCompany) && (
                          <div className="text-[11px] text-slate-500">
                            {[row.partyCode ? `#${row.partyCode}` : '', row.areaOrCompany]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {row.linkedInvoiceNo || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 max-w-xs">
                        {row.itemSummary && (
                          <div className="font-medium text-slate-800">{row.itemSummary}</div>
                        )}
                        {row.remarks ? (
                          <div className="text-[11px] text-slate-500 truncate" title={row.remarks}>
                            {row.remarks}
                          </div>
                        ) : !row.itemSummary ? (
                          '—'
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border capitalize ${getStatusBadgeClass(
                            row.status
                          )}`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatMoney(row.amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="md:hidden space-y-2.5">
              {filteredRows.map((row) => (
                <div
                  key={row.id}
                  className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {row.partyName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {row.voucherNo} · {row.date || '—'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold font-mono text-slate-900 tabular-nums">
                        {formatMoney(row.amount, currency)}
                      </div>
                      <span
                        className={`inline-flex mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold border capitalize ${getStatusBadgeClass(
                          row.status
                        )}`}
                      >
                        {row.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-medium">
                      {row.sourceLabel}
                    </span>
                    {row.linkedInvoiceNo && (
                      <span className="font-mono text-slate-600">
                        Inv #{row.linkedInvoiceNo}
                      </span>
                    )}
                    {row.areaOrCompany && (
                      <span className="text-slate-500">{row.areaOrCompany}</span>
                    )}
                  </div>
                  {(row.itemSummary || row.remarks) && (
                    <div className="text-[11px] text-slate-600 pt-1.5 border-t border-slate-100">
                      {row.itemSummary && (
                        <div className="font-medium text-slate-800">{row.itemSummary}</div>
                      )}
                      {row.remarks && <div>{row.remarks}</div>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

const RECOVERY_METHODS: BookerRecoveryPaymentMethod[] = [
  'Cash',
  'Cheque',
  'Online Transfer',
  'Bank Deposit',
  'JazzCash / EasyPaisa',
];

function getRecoveryReqBadge(status: BookerRecoveryRequest['status']): {
  label: string;
  className: string;
} {
  if (status === 'approved') {
    return {
      label: 'Approved (Done)',
      className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (status === 'rejected') {
    return {
      label: 'Rejected',
      className: 'bg-rose-50 text-rose-800 border-rose-200',
    };
  }
  return {
    label: 'Pending Operator Approval',
    className: 'bg-amber-50 text-amber-900 border-amber-200',
  };
}

interface BookerMultipleReceiptsTabProps {
  currency: CurrencyCode;
  recoveryVouchers: RecoveryVoucher[];
  customers?: Customer[];
  role?: UserRole;
}

export function BookerMultipleReceiptsTab({
  currency,
  recoveryVouchers,
  customers = [],
  role = 'employee',
}: BookerMultipleReceiptsTabProps) {
  const [scope, setScope] = useState<'multi' | 'all'>('multi');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const isOperator = role === 'admin' || role === 'manager';

  // Recovery requests state (Booker submits -> Operator approves/DONE)
  const [requests, setRequests] = useState<BookerRecoveryRequest[]>([]);
  const [loadingReqs, setLoadingReqs] = useState(false);
  const [reqError, setReqError] = useState<string | null>(null);
  const [reqSuccess, setReqSuccess] = useState<string | null>(null);

  // Submit form state
  const [selectedCustCode, setSelectedCustCode] = useState('');
  const [manualPartyName, setManualPartyName] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<BookerRecoveryPaymentMethod>('Cash');
  const [linkedInvoiceNo, setLinkedInvoiceNo] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline operator review state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewVoucherNo, setReviewVoucherNo] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);

  const scopeKey = useMemo(
    () => buildFieldScopeKey({ role, actorName: isOperator ? 'operator' : 'booker' }),
    [role, isOperator]
  );
  const cacheKey = `${BOOKER_RECOVERY_CACHE_PREFIX}${scopeKey}`;
  const [queuedCount, setQueuedCount] = useState(0);

  const syncQueuedRequests = useCallback(async (): Promise<number> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
    const queued = listFieldOutboxForScope(scopeKey, ['booker_recovery_request']);
    if (queued.length === 0) return 0;
    const summary = await flushFieldOutbox(
      async (entry) => {
        try {
          await submitBookerRecoveryRequest(
            entry.payload as Parameters<typeof submitBookerRecoveryRequest>[0]
          );
          return { status: 'synced' };
        } catch (err) {
          if (isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
            return { status: 'retry', error: 'Offline' };
          }
          return {
            status: 'drop',
            error: err instanceof Error ? err.message : 'Rejected',
          };
        }
      },
      { scopeKey, kinds: ['booker_recovery_request'] }
    );
    setQueuedCount(listFieldOutboxForScope(scopeKey, ['booker_recovery_request']).length);
    return summary.syncedCount;
  }, [scopeKey]);

  const buildQueuedLocalRequests = useCallback((): BookerRecoveryRequest[] => {
    return listFieldOutboxForScope(scopeKey, ['booker_recovery_request']).map((entry) => {
      const p = entry.payload as Partial<BookerRecoveryRequest>;
      return {
        id: entry.id,
        requestNo: 'QUEUED-OFFLINE',
        requestDate: entry.createdAt.slice(0, 10),
        bookerUid: 'offline',
        bookerName: 'Offline Queue',
        custCode: String(p.custCode || ''),
        custName: String(p.custName || 'Party'),
        area: typeof p.area === 'string' ? p.area : undefined,
        linkedInvoiceNo: typeof p.linkedInvoiceNo === 'string' ? p.linkedInvoiceNo : undefined,
        amount: Number(p.amount) || 0,
        paymentMethod: (p.paymentMethod as BookerRecoveryPaymentMethod) || 'Cash',
        referenceNo: typeof p.referenceNo === 'string' ? p.referenceNo : undefined,
        remarks: typeof p.remarks === 'string' ? p.remarks : undefined,
        status: 'pending',
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
      };
    });
  }, [scopeKey]);

  const loadRequests = useCallback(async () => {
    setLoadingReqs(true);
    setReqError(null);
    const localQueuedBefore = buildQueuedLocalRequests();
    setQueuedCount(localQueuedBefore.length);
    try {
      await syncQueuedRequests();
      const list = await fetchBookerRecoveryRequests();
      const remainingLocal = buildQueuedLocalRequests();
      setRequests([...remainingLocal, ...list]);
      saveCachedSnapshot(cacheKey, list);
      setQueuedCount(remainingLocal.length);
    } catch (err) {
      const cached = loadCachedSnapshot<BookerRecoveryRequest[]>(cacheKey);
      const remainingLocal = buildQueuedLocalRequests();
      setQueuedCount(remainingLocal.length);
      if (cached && isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        setRequests([...remainingLocal, ...cached.data]);
        setReqError('Offline mode: cached recovery requests dikhai ja rahi hain.');
      } else if (remainingLocal.length > 0 && isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        setRequests(remainingLocal);
        setReqError('Offline mode: queued recovery requests dikhai ja rahi hain.');
      } else {
        setReqError(err instanceof Error ? err.message : 'Recovery requests load nahi ho saken.');
      }
    } finally {
      setLoadingReqs(false);
    }
  }, [cacheKey, syncQueuedRequests, buildQueuedLocalRequests]);

  useEffect(() => {
    void loadRequests();
    const handleOnline = () => {
      void loadRequests();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [loadRequests]);

  const sortedCustomers = useMemo(
    () =>
      [...customers].sort((a, b) =>
        (a.name || '').localeCompare(b.name || '')
      ),
    [customers]
  );

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqError(null);
    setReqSuccess(null);

    const matchedCustomer = selectedCustCode
      ? sortedCustomers.find((c) => (c.custCode || c.id) === selectedCustCode)
      : undefined;
    const custName = (matchedCustomer?.name || manualPartyName).trim();
    const numericAmount = Number(amountInput);

    if (!custName) {
      setReqError('Barah-e-karam Party select karein ya naam likhein.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setReqError('Valid positive recovery amount likhein.');
      return;
    }

    const payload = {
      custCode: matchedCustomer?.custCode || '',
      custName,
      area: matchedCustomer?.address || '',
      linkedInvoiceNo: linkedInvoiceNo.trim() || undefined,
      amount: numericAmount,
      paymentMethod,
      referenceNo: referenceNo.trim() || undefined,
      remarks: remarks.trim() || undefined,
    };
    const clearForm = () => {
      setSelectedCustCode('');
      setManualPartyName('');
      setAmountInput('');
      setLinkedInvoiceNo('');
      setReferenceNo('');
      setRemarks('');
    };
    const queueOffline = () => {
      const entry = enqueueFieldOutbox({
        clientRef: `brq_${Date.now()}_${matchedCustomer?.custCode || 'm'}`,
        kind: 'booker_recovery_request',
        scopeKey,
        label: `Recovery Req ${custName}`,
        payload,
      });
      setQueuedCount(listFieldOutboxForScope(scopeKey, ['booker_recovery_request']).length);
      const localReq: BookerRecoveryRequest = {
        id: entry.id,
        requestNo: 'QUEUED-OFFLINE',
        requestDate: new Date().toISOString().slice(0, 10),
        bookerUid: 'offline',
        bookerName: 'Offline Queue',
        custCode: payload.custCode,
        custName: payload.custName,
        area: payload.area,
        linkedInvoiceNo: payload.linkedInvoiceNo,
        amount: payload.amount,
        paymentMethod: payload.paymentMethod,
        referenceNo: payload.referenceNo,
        remarks: payload.remarks,
        status: 'pending',
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
      };
      setRequests((prev) => [localReq, ...prev]);
      clearForm();
      setReqSuccess(
        `Recovery Request (${formatMoney(numericAmount, currency)}) offline queue mein save ho gayi. Internet aane par auto-send hogi.`
      );
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOffline();
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitBookerRecoveryRequest(payload);
      setRequests((prev) => {
        const next = [created, ...prev];
        saveCachedSnapshot(cacheKey, next);
        return next;
      });
      setReqSuccess(
        `Recovery Request ${created.requestNo} (${formatMoney(created.amount, currency)}) bhej di gayi. Computer Operator approve karke DONE karega.`
      );
      clearForm();
    } catch (err) {
      if (isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        queueOffline();
      } else {
        setReqError(err instanceof Error ? err.message : 'Recovery request submit nahi ho saki.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (id: string, action: 'approve' | 'reject') => {
    setReqError(null);
    setReqSuccess(null);
    setReviewBusyId(id);
    try {
      const updated = await reviewBookerRecoveryRequest(id, {
        action,
        reviewNote: reviewNote.trim() || undefined,
        postedVoucherNo: action === 'approve' ? reviewVoucherNo.trim() || undefined : undefined,
      });
      setRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setReviewingId(null);
      setReviewVoucherNo('');
      setReviewNote('');
      setReqSuccess(
        action === 'approve'
          ? `Recovery ${updated.requestNo} approve karke DONE kar di gayi.`
          : `Recovery ${updated.requestNo} reject kar di gayi.`
      );
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Review save nahi ho saka.');
    } finally {
      setReviewBusyId(null);
    }
  };

  const pendingReqCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...recoveryVouchers]
      .sort((a, b) => (b.voucherDate || '').localeCompare(a.voucherDate || ''))
      .filter((v) => {
        if (scope === 'multi' && v.voucherType !== 'combined_multi' && (v.partyCount || 0) <= 1) {
          return false;
        }
        if (!q) return true;
        const partiesText = (v.partyBreakdowns || [])
          .map((p) => `${p.custName} ${p.area} ${p.custCode}`)
          .join(' ');
        const invText = (v.allocations || [])
          .map((a) => `${a.invoiceNo} ${a.custName}`)
          .join(' ');
        return [
          v.voucherNo,
          v.salesmanName,
          v.paymentMethod,
          v.referenceNo || '',
          v.remarks || '',
          partiesText,
          invText,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      });
  }, [recoveryVouchers, scope, search]);

  const summary = useMemo(() => {
    let totalAmount = 0;
    let totalParties = 0;
    let activeCount = 0;
    for (const v of filtered) {
      if (v.status !== 'cancelled') {
        totalAmount += Number(v.totalAmount) || 0;
        totalParties += Number(v.partyCount) || (v.partyBreakdowns || []).length;
        activeCount += 1;
      }
    }
    return { totalAmount, totalParties, activeCount };
  }, [filtered]);

  return (
    <section className="space-y-4">
      {/* Cash Recovery Request Submission (Booker submits -> Computer Operator marks DONE) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 flex items-center justify-center shrink-0">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Submit Cash Recovery (Operator Approval Required)
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Cash recovery directly post nahi hogi — Computer Operator approve karke <strong>DONE</strong> karega.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-200">
            <Clock className="w-3.5 h-3.5" />
            <span>
              Pending: {pendingReqCount}
              {queuedCount > 0 ? ` · ${queuedCount} Queued Offline` : ''}
            </span>
          </span>
        </div>

        {reqError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {reqError}
          </div>
        )}
        {reqSuccess && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{reqSuccess}</span>
          </div>
        )}

        <form onSubmit={handleSubmitRequest} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Select Party
            </label>
            <select
              value={selectedCustCode}
              onChange={(e) => {
                setSelectedCustCode(e.target.value);
                if (e.target.value) setManualPartyName('');
              }}
              className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">— Select Party or Type Below —</option>
              {sortedCustomers.map((c) => (
                <option key={c.custCode || c.id} value={c.custCode || c.id}>
                  {c.name}
                  {c.address ? ` (${c.address})` : ''}
                </option>
              ))}
            </select>
          </div>

          {!selectedCustCode && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Party Name (Manual)
              </label>
              <input
                type="text"
                value={manualPartyName}
                onChange={(e) => setManualPartyName(e.target.value)}
                placeholder="e.g. Al-Shifa Medical Store"
                className="w-full min-h-[40px] px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Recovery Amount ({currency}) *
            </label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="0.00"
              className="w-full min-h-[40px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Payment Method
            </label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as BookerRecoveryPaymentMethod)}
              className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {RECOVERY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Invoice # (Optional)
            </label>
            <input
              type="text"
              value={linkedInvoiceNo}
              onChange={(e) => setLinkedInvoiceNo(e.target.value)}
              placeholder="e.g. INV-1024"
              className="w-full min-h-[40px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Cheque / Ref # (Optional)
            </label>
            <input
              type="text"
              value={referenceNo}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder="Slip / TID / Cheque #"
              className="w-full min-h-[40px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-3 flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Remarks (Optional)
              </label>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Cash collected by hand / note for computer operator..."
                className="w-full min-h-[40px] px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Sending...' : 'Send Recovery for Operator Approval'}</span>
            </button>
          </div>
        </form>

        {/* Recovery Requests Status List */}
        <div className="pt-3 border-t border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900">
              {isOperator
                ? `Booker Recovery Requests (${requests.length})`
                : `My Recovery Requests — Approval Status (${requests.length})`}
            </h3>
            <button
              type="button"
              onClick={() => void loadRequests()}
              disabled={loadingReqs}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingReqs ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {requests.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
              Abhi koi cash recovery request submitted nahi hai.
            </div>
          ) : (
            <div className="space-y-2">
              {requests.map((req) => {
                const badge = getRecoveryReqBadge(req.status);
                const isReviewOpen = reviewingId === req.id;
                return (
                  <div
                    key={req.id}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50/60 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono font-bold text-slate-900">
                            {req.requestNo}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {req.requestDate}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900">
                          {req.custName}
                          {req.area ? <span className="font-normal text-slate-500"> · {req.area}</span> : null}
                        </div>
                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2.5 gap-y-0.5">
                          <span>Method: <strong>{req.paymentMethod}</strong></span>
                          {isOperator && <span>Booker: <strong>{req.bookerName}</strong></span>}
                          {req.linkedInvoiceNo && <span className="font-mono">Inv: {req.linkedInvoiceNo}</span>}
                          {req.referenceNo && <span className="font-mono">Ref: {req.referenceNo}</span>}
                          {req.postedVoucherNo && (
                            <span className="font-mono text-emerald-800 font-semibold">
                              Voucher: {req.postedVoucherNo}
                            </span>
                          )}
                        </div>
                        {req.remarks && (
                          <div className="text-[11px] text-slate-600">Note: {req.remarks}</div>
                        )}
                        {req.reviewNote && (
                          <div className="text-[11px] text-slate-700">
                            Operator Note: <strong>{req.reviewNote}</strong>
                            {req.reviewedByName ? ` (${req.reviewedByName})` : ''}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0 space-y-1.5">
                        <div className="text-sm font-bold font-mono text-slate-900 tabular-nums">
                          {formatMoney(req.amount, currency)}
                        </div>
                        {isOperator && req.status === 'pending' && !isReviewOpen && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewingId(req.id);
                              setReviewVoucherNo('');
                              setReviewNote('');
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                          >
                            Review / Done
                          </button>
                        )}
                      </div>
                    </div>

                    {isOperator && req.status === 'pending' && isReviewOpen && (
                      <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                        <input
                          type="text"
                          value={reviewVoucherNo}
                          onChange={(e) => setReviewVoucherNo(e.target.value)}
                          placeholder="Posted Voucher # (optional)"
                          className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md sm:w-44"
                        />
                        <input
                          type="text"
                          value={reviewNote}
                          onChange={(e) => setReviewNote(e.target.value)}
                          placeholder="Operator note / reason (optional)"
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md flex-1"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={reviewBusyId === req.id}
                            onClick={() => void handleReview(req.id, 'approve')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve &amp; Done</span>
                          </button>
                          <button
                            type="button"
                            disabled={reviewBusyId === req.id}
                            onClick={() => void handleReview(req.id, 'reject')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-md disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setReviewingId(null)}
                            className="px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Existing Posted Payment Receipt (Multiple) — View Only */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Payment Receipt (Multiple)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Combined multi-party recovery receipts aur party-wise breakdown.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            <Eye className="w-3.5 h-3.5" />
            <span>View Only (Sirf Dekhne Ke Liye)</span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-medium text-slate-500">Active Receipts</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">
              {summary.activeCount}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-emerald-50/60 border border-emerald-200">
            <div className="text-[11px] font-medium text-emerald-800">Total Recovered</div>
            <div className="text-xl font-bold text-emerald-900 tabular-nums mt-0.5">
              {formatMoney(summary.totalAmount, currency)}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-blue-50/60 border border-blue-200">
            <div className="text-[11px] font-medium text-blue-800">Parties Covered</div>
            <div className="text-xl font-bold text-blue-900 tabular-nums mt-0.5">
              {summary.totalParties}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setScope('multi')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                scope === 'multi'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Multiple Only
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                scope === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Receipts ({recoveryVouchers.length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search voucher, salesman, party..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
            {scope === 'multi'
              ? 'Koi multiple payment receipt nahi mila. "All Receipts" try karein.'
              : 'Koi payment receipt record nahi mila.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((v) => {
              const isOpen = expandedId === v.id;
              const isMulti = v.voucherType === 'combined_multi' || (v.partyCount || 0) > 1;
              const breakdowns = Array.isArray(v.partyBreakdowns) ? v.partyBreakdowns : [];
              const allocations = Array.isArray(v.allocations) ? v.allocations : [];

              return (
                <div
                  key={v.id}
                  className="border border-slate-200 rounded-xl overflow-hidden bg-white"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : v.id)}
                    className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="mt-0.5 text-slate-500 shrink-0">
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono font-bold text-slate-900">
                            {v.voucherNo}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              isMulti
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {isMulti ? 'Multiple' : 'Single'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border capitalize ${getStatusBadgeClass(
                              v.status
                            )}`}
                          >
                            {v.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="font-mono">{v.voucherDate}</span>
                          <span>Salesman: <strong>{v.salesmanName || '—'}</strong></span>
                          <span>{v.paymentMethod}</span>
                          <span>
                            {v.partyCount || breakdowns.length} Parties · {v.invoiceCount || allocations.length} Inv
                          </span>
                          {v.referenceNo && (
                            <span className="font-mono">Ref: {v.referenceNo}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 ml-auto">
                      <div className="text-sm font-bold font-mono text-slate-900 tabular-nums">
                        {formatMoney(v.totalAmount, currency)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {isOpen ? 'Hide details' : 'View breakdown'}
                      </div>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                      {v.remarks && (
                        <div className="text-[11px] text-slate-600">
                          <span className="font-semibold text-slate-800">Remarks:</span> {v.remarks}
                        </div>
                      )}

                      {breakdowns.length > 0 && (
                        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                              <tr>
                                <th className="px-3 py-2 font-semibold">Party</th>
                                <th className="px-3 py-2 font-semibold">Area</th>
                                <th className="px-3 py-2 font-semibold text-right">Invoices</th>
                                <th className="px-3 py-2 font-semibold text-right">Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {breakdowns.map((p, idx) => (
                                <tr key={`${v.id}_p_${idx}`}>
                                  <td className="px-3 py-2">
                                    <div className="font-semibold text-slate-900">{p.custName}</div>
                                    {p.custCode && (
                                      <div className="text-[10px] font-mono text-slate-500">
                                        #{p.custCode}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-slate-600">
                                    {p.area || p.city || '—'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                    {p.invoiceCount}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                                    {formatMoney(p.amount, currency)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {allocations.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-700">
                            Invoice Allocations ({allocations.length})
                          </div>
                          <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                            <table className="w-full text-[11px] text-left">
                              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                <tr>
                                  <th className="px-3 py-1.5 font-semibold">Inv #</th>
                                  <th className="px-3 py-1.5 font-semibold">Date</th>
                                  <th className="px-3 py-1.5 font-semibold">Party</th>
                                  <th className="px-3 py-1.5 font-semibold text-right">Received</th>
                                  <th className="px-3 py-1.5 font-semibold text-right">Balance After</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {allocations.map((a, idx) => (
                                  <tr key={`${v.id}_a_${idx}`}>
                                    <td className="px-3 py-1.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                      {a.invoiceNo}
                                    </td>
                                    <td className="px-3 py-1.5 font-mono text-slate-600 whitespace-nowrap">
                                      {a.invoiceDate}
                                    </td>
                                    <td className="px-3 py-1.5 text-slate-800">{a.custName}</td>
                                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-emerald-800 whitespace-nowrap">
                                      {formatMoney(a.allocatedAmount, currency)}
                                    </td>
                                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                      {formatMoney(a.remainingAfter, currency)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
