import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  Download,
  Layers,
  MessageCircle,
  RefreshCw,
  Search,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  CashBookEntry,
  Customer,
  DistributionSale,
  Invoice,
  RecoveryAccountType,
  RecoveryAllocation,
  RecoveryPaymentMethod,
  RecoveryVoucher,
  SalesRep,
  UserRole,
} from '../../types/erp';
import {
  ActorContext,
  cancelRecoveryVoucher,
  generateRecoveryVoucherNo,
  postRecoveryVoucher,
} from '../../lib/erpService';
import { getOfflineQueue, OFFLINE_QUEUE_EVENT } from '../../lib/offlineQueue';
import {
  buildUnifiedInvoices,
  invoiceMatchesSalesman,
  roundMoney,
} from '../../lib/recoveryEngine';
import {
  createRecoveryVoucherPdfFile,
  exportRecoveryVoucherPdf,
} from '../../lib/recoveryExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { rbac } from '../../lib/rbac';
import {
  type BookerRecoveryRequest,
  fetchBookerRecoveryRequests,
  reviewBookerRecoveryRequest,
} from '../../lib/serverAuthClient';

interface CashSummaryMultipleViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: string;
  customers: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  recoveryVouchers: RecoveryVoucher[];
  cashBookEntries: CashBookEntry[];
  salesReps: SalesRep[];
  onReload: () => Promise<void>;
}

const fmtMoney = (n: number) =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

const PAYMENT_METHODS: RecoveryPaymentMethod[] = [
  'Cash',
  'Cheque',
  'Online Transfer',
  'Bank Deposit',
  'JazzCash / EasyPaisa',
];

function MultiCheckDropdown({
  label,
  options,
  selected,
  onToggle,
  onClear,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  selected: string[];
  onToggle: (val: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');

  const filtered = options.filter((o) =>
    o.label.toLowerCase().includes(q.trim().toLowerCase())
  );

  return (
    <div className="relative">
      <div className="flex items-center justify-between mb-1">
        <label className="text-[11px] font-semibold text-slate-600">{label}</label>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-[10px] font-semibold text-blue-700 hover:underline"
          >
            Clear ({selected.length})
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="w-full px-3 py-2 text-left text-xs bg-white border border-slate-300 rounded-lg flex items-center justify-between"
      >
        <span className="truncate text-slate-800">
          {selected.length === 0 ? `All ${label}` : `${selected.length} selected`}
        </span>
        <span className="text-[10px] text-slate-400">▼</span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-300 rounded-lg shadow-lg z-30 p-2 space-y-2">
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`Search ${label.toLowerCase()}...`}
            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded"
          />
          <div className="max-h-44 overflow-y-auto space-y-1">
            {filtered.length === 0 ? (
              <div className="text-[11px] text-slate-400 p-2 text-center">No matches</div>
            ) : (
              filtered.map((opt) => (
                <label
                  key={opt.value}
                  className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-slate-50 rounded cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(opt.value)}
                    onChange={() => onToggle(opt.value)}
                    className="rounded border-slate-300"
                  />
                  <span className="truncate">{opt.label}</span>
                </label>
              ))
            )}
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="w-full py-1 text-[11px] font-semibold bg-slate-900 text-white rounded"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}

export function CashSummaryMultipleView({
  role,
  actor,
  companyName,
  currency,
  customers,
  distributionSales,
  invoices,
  recoveryVouchers,
  cashBookEntries,
  salesReps,
  onReload,
}: CashSummaryMultipleViewProps) {
  const { openWhatsAppPdf, findRepPhone } = useWhatsAppShare();
  const canPost = rbac.canPostRecoveryReceipt(role);
  const canCancel = rbac.canCancelRecoveryVoucher(role);
  const canAdvance = rbac.canAllowAdvanceReceipt(role);

  // Step 1 Filters
  const [selectedSalesman, setSelectedSalesman] = useState<string>('');
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [selectedParties, setSelectedParties] = useState<string[]>([]);

  // Voucher Metadata
  const [voucherNo, setVoucherNo] = useState(() =>
    generateRecoveryVoucherNo('CSMV', recoveryVouchers.length)
  );
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [accountType, setAccountType] = useState<RecoveryAccountType>('cash');
  const [accountName, setAccountName] = useState<string>('Main Cash Drawer');
  const [paymentMethod, setPaymentMethod] = useState<RecoveryPaymentMethod>('Cash');
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [allowAdvance, setAllowAdvance] = useState<boolean>(false);

  // Step 3 Collection Amounts per invoiceKey
  const [collectionInputs, setCollectionInputs] = useState<Record<string, string>>({});
  const [gridSearch, setGridSearch] = useState('');
  const [idempotencySeed, setIdempotencySeed] = useState<string>(() => `m_${Date.now()}`);

  const [posting, setPosting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastPosted, setLastPosted] = useState<RecoveryVoucher | null>(null);

  const [cancelTarget, setCancelTarget] = useState<RecoveryVoucher | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [pendingOfflineVoucherIds, setPendingOfflineVoucherIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const refreshPending = async () => {
      const q = await getOfflineQueue();
      const ids = new Set<string>();
      for (const item of q) {
        if (item.kind === 'post_recovery_voucher') ids.add(item.payload.clientDocId);
        if (item.kind === 'edit_recovery_voucher') ids.add(item.payload.voucherId);
        if (item.kind === 'cancel_recovery_voucher') ids.add(item.payload.voucherId);
      }
      setPendingOfflineVoucherIds(ids);
    };
    void refreshPending();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
    return () => window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
  }, []);

  const unifiedInvoices = useMemo(
    () =>
      buildUnifiedInvoices({
        distributionSales,
        invoices,
        customers,
        recoveryVouchers,
        cashBookEntries,
        salesReps,
      }),
    [distributionSales, invoices, customers, recoveryVouchers, cashBookEntries, salesReps]
  );

  const salesmanOptions = useMemo(() => {
    const names = new Set<string>();
    salesReps.forEach((r) => names.add(r.repName));
    unifiedInvoices.forEach((i) => {
      if (i.outstandingAmount > 0 && i.salesmanName) names.add(i.salesmanName);
    });
    return Array.from(names).filter(Boolean).sort();
  }, [salesReps, unifiedInvoices]);

  const effectiveSalesman = selectedSalesman || salesmanOptions[0] || '';

  // Step 4 Rule: Strict Invoice-Level Salesman Ownership!
  // Only invoices actually belonging to effectiveSalesman are eligible.
  const salesmanUnpaidInvoices = useMemo(() => {
    if (!effectiveSalesman) return [];
    return unifiedInvoices.filter(
      (inv) =>
        inv.outstandingAmount > 0 &&
        invoiceMatchesSalesman(inv, effectiveSalesman, salesReps)
    );
  }, [unifiedInvoices, effectiveSalesman, salesReps]);

  const areaOptions = useMemo(
    () =>
      Array.from(new Set(salesmanUnpaidInvoices.map((i) => i.area)))
        .sort()
        .map((a) => ({ value: a, label: a })),
    [salesmanUnpaidInvoices]
  );

  const cityOptions = useMemo(
    () =>
      Array.from(new Set(salesmanUnpaidInvoices.map((i) => i.city)))
        .sort()
        .map((c) => ({ value: c, label: c })),
    [salesmanUnpaidInvoices]
  );

  const partyOptions = useMemo(() => {
    const map = new Map<string, string>();
    salesmanUnpaidInvoices.forEach((i) => {
      const code = i.ledgerCustCode || i.ledgerCustName;
      if (!map.has(code)) {
        map.set(code, `${i.ledgerCustName} (${code})`);
      }
    });
    return Array.from(map.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([value, label]) => ({ value, label }));
  }, [salesmanUnpaidInvoices]);

  // Step 2: Automatically fetched eligible invoices matching multi-select Area / City / Party filters
  const eligibleInvoices = useMemo(() => {
    const q = gridSearch.trim().toLowerCase();
    return salesmanUnpaidInvoices
      .filter((inv) => {
        if (selectedAreas.length > 0 && !selectedAreas.includes(inv.area)) return false;
        if (selectedCities.length > 0 && !selectedCities.includes(inv.city)) return false;
        const ledgerCode = inv.ledgerCustCode || inv.ledgerCustName;
        if (selectedParties.length > 0 && !selectedParties.includes(ledgerCode)) return false;
        if (
          q &&
          !inv.invoiceNo.toLowerCase().includes(q) &&
          !inv.ledgerCustName.toLowerCase().includes(q) &&
          !ledgerCode.toLowerCase().includes(q) &&
          !inv.area.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.ledgerCustName.localeCompare(b.ledgerCustName) || a.issueDate.localeCompare(b.issueDate));
  }, [salesmanUnpaidInvoices, selectedAreas, selectedCities, selectedParties, gridSearch]);

  // Live Party-Wise Breakdown & Consolidated Total (grouped by Settlement / Ledger Party)
  const liveSummary = useMemo(() => {
    const byParty = new Map<
      string,
      { custCode: string; custName: string; settlementPartyName: string; invoices: number; amount: number }
    >();
    let grandTotal = 0;
    let selectedInvoiceCount = 0;

    for (const inv of eligibleInvoices) {
      const amt = roundMoney(Number(collectionInputs[inv.invoiceKey]) || 0);
      if (amt <= 0) continue;
      selectedInvoiceCount += 1;
      grandTotal = roundMoney(grandTotal + amt);
      const ledgerCode = inv.ledgerCustCode || inv.ledgerCustName;
      const cur = byParty.get(ledgerCode) || {
        custCode: ledgerCode,
        custName: inv.ledgerCustName,
        settlementPartyName: inv.ledgerCustName,
        invoices: 0,
        amount: 0,
      };
      cur.invoices += 1;
      cur.amount = roundMoney(cur.amount + amt);
      byParty.set(ledgerCode, cur);
    }

    return {
      partyList: Array.from(byParty.values()),
      grandTotal,
      selectedInvoiceCount,
    };
  }, [eligibleInvoices, collectionInputs]);

  const toggleItem = (list: string[], setList: (v: string[]) => void, val: string) => {
    setList(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  // Step 5: Save ONE Combined Voucher + ONE Consolidated Cash Book Debit Entry
  const handlePostCombinedVoucher = async () => {
    if (!canPost || posting || !effectiveSalesman) return;
    setErrorMsg(null);

    const allocations: RecoveryAllocation[] = [];
    for (const inv of eligibleInvoices) {
      const entered = roundMoney(Number(collectionInputs[inv.invoiceKey]) || 0);
      if (entered <= 0) continue;

      if (!allowAdvance && entered > inv.outstandingAmount + 0.001) {
        setErrorMsg(
          `Invoice ${inv.invoiceNo} (${inv.custName}): Entered ${fmtMoney(entered)} exceeds outstanding ${fmtMoney(inv.outstandingAmount)}.`
        );
        return;
      }

      const applied = Math.min(entered, inv.outstandingAmount);
      const adv = entered > inv.outstandingAmount ? roundMoney(entered - inv.outstandingAmount) : 0;

      allocations.push({
        invoiceKey: inv.invoiceKey,
        invoiceNo: inv.invoiceNo,
        invoiceDate: inv.issueDate,
        dueDate: inv.dueDate,
        custCode: inv.custCode,
        custName: inv.custName,
        settlementPartyId: inv.settlementPartyId,
        settlementPartyCode: inv.settlementPartyCode,
        settlementPartyName: inv.settlementPartyName,
        accountOn: inv.accountOn,
        area: inv.area,
        city: inv.city,
        salesmanCode: inv.salesmanCode,
        salesmanName: inv.salesmanName,
        originalAmount: inv.originalAmount,
        previousReceived: inv.receivedAmount,
        allocatedAmount: applied,
        advanceAmount: adv,
        remainingAfter: Math.max(0, roundMoney(inv.outstandingAmount - applied)),
      });
    }

    if (allocations.length === 0) {
      setErrorMsg('Enter collection amounts against one or more party invoices before saving.');
      return;
    }

    const repObj = salesReps.find(
      (r) => r.repName.trim().toLowerCase() === effectiveSalesman.trim().toLowerCase()
    );

    setPosting(true);
    try {
      const posted = await postRecoveryVoucher(actor, {
        voucherNo,
        voucherType: 'combined_multi',
        voucherDate,
        salesmanId: repObj?.id,
        salesmanCode: repObj?.repCode || allocations[0]?.salesmanCode,
        salesmanName: effectiveSalesman,
        accountType,
        accountName,
        paymentMethod,
        referenceNo: referenceNo.trim() || undefined,
        remarks: remarks.trim() || undefined,
        allowAdvance,
        allocations,
        idempotencyKey: idempotencySeed,
      });

      setLastPosted(posted);
      setCollectionInputs({});
      setReferenceNo('');
      setRemarks('');
      setVoucherNo(generateRecoveryVoucherNo('CSMV', recoveryVouchers.length + 1));
      setIdempotencySeed(`m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to post combined summary voucher.');
    } finally {
      setPosting(false);
    }
  };

  const canReviewRecoveries = role === 'admin' || role === 'manager';
  const [pendingRecoveries, setPendingRecoveries] = useState<BookerRecoveryRequest[]>([]);
  const [loadingPendingRec, setLoadingPendingRec] = useState(false);
  const [recFeedback, setRecFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [reviewVoucherNo, setReviewVoucherNo] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);

  const loadPendingRecoveries = useCallback(async () => {
    if (!canReviewRecoveries) return;
    setLoadingPendingRec(true);
    try {
      const all = await fetchBookerRecoveryRequests();
      setPendingRecoveries(all.filter((r) => r.status === 'pending'));
    } catch {
      // Non-blocking: operator can click Refresh to retry
    } finally {
      setLoadingPendingRec(false);
    }
  }, [canReviewRecoveries]);

  useEffect(() => {
    void loadPendingRecoveries();
  }, [loadPendingRecoveries]);

  const handleReviewBookerRecovery = async (id: string, action: 'approve' | 'reject') => {
    setRecFeedback(null);
    setReviewBusyId(id);
    try {
      const updated = await reviewBookerRecoveryRequest(id, {
        action,
        reviewNote: reviewNote.trim() || undefined,
        postedVoucherNo: action === 'approve' ? reviewVoucherNo.trim() || undefined : undefined,
      });
      setPendingRecoveries((prev) => prev.filter((r) => r.id !== updated.id));
      setActiveReviewId(null);
      setReviewVoucherNo('');
      setReviewNote('');
      setRecFeedback({
        type: 'ok',
        text:
          action === 'approve'
            ? `Booker recovery ${updated.requestNo} (${currency} ${fmtMoney(updated.amount)}) approved & marked DONE.`
            : `Booker recovery ${updated.requestNo} rejected.`,
      });
    } catch (err) {
      setRecFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update recovery request.',
      });
    } finally {
      setReviewBusyId(null);
    }
  };

  const combinedHistory = useMemo(
    () => recoveryVouchers.filter((v) => v.voucherType === 'combined_multi'),
    [recoveryVouchers]
  );

  return (
    <div className="space-y-5">
      {/* Pending Booker Cash Recovery Approvals (Computer Operator / Admin) */}
      {canReviewRecoveries && (
        <div className="bg-white border border-amber-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Pending Booker Recoveries — Operator Approval ({pendingRecoveries.length})
                </h3>
                <p className="text-xs text-slate-600">
                  Bookers submit cash recovery requests here. Verify &amp; post voucher below if needed, then mark <strong>Approve &amp; Done</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadPendingRecoveries()}
              disabled={loadingPendingRec}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPendingRec ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {recFeedback && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                recFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {recFeedback.text}
            </div>
          )}

          {pendingRecoveries.length === 0 ? (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500 text-center">
              No pending booker cash recovery requests waiting for approval.
            </div>
          ) : (
            <div className="space-y-2.5">
              {pendingRecoveries.map((req) => {
                const isOpen = activeReviewId === req.id;
                return (
                  <div
                    key={req.id}
                    className="p-3.5 rounded-lg border border-slate-200 bg-amber-50/30 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-slate-900">
                            {req.requestNo}
                          </span>
                          <span className="font-mono text-slate-500">{req.requestDate}</span>
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold border border-amber-200">
                            Pending
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900">
                          {req.custName}
                          {req.area ? (
                            <span className="font-normal text-slate-500"> · {req.area}</span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>
                            Booker: <strong>{req.bookerName}</strong>
                          </span>
                          <span>
                            Method: <strong>{req.paymentMethod}</strong>
                          </span>
                          {req.linkedInvoiceNo && (
                            <span className="font-mono">Inv: {req.linkedInvoiceNo}</span>
                          )}
                          {req.referenceNo && (
                            <span className="font-mono">Ref: {req.referenceNo}</span>
                          )}
                        </div>
                        {req.remarks && (
                          <div className="text-[11px] text-slate-600">Note: {req.remarks}</div>
                        )}
                      </div>

                      <div className="text-right shrink-0 space-y-1.5">
                        <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                          {currency} {fmtMoney(req.amount)}
                        </div>
                        {!isOpen && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveReviewId(req.id);
                              setReviewVoucherNo(lastPosted?.voucherNo || '');
                              setReviewNote('');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                          >
                            Approve / Reject
                          </button>
                        )}
                      </div>
                    </div>

                    {isOpen && (
                      <div className="pt-2.5 border-t border-slate-200 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                        <input
                          type="text"
                          value={reviewVoucherNo}
                          onChange={(e) => setReviewVoucherNo(e.target.value)}
                          placeholder="Posted Voucher # (optional)"
                          className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md sm:w-48"
                        />
                        <input
                          type="text"
                          value={reviewNote}
                          onChange={(e) => setReviewNote(e.target.value)}
                          placeholder="Operator note / rejection reason (optional)"
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md flex-1"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={reviewBusyId === req.id}
                            onClick={() => void handleReviewBookerRecovery(req.id, 'approve')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve &amp; Done</span>
                          </button>
                          <button
                            type="button"
                            disabled={reviewBusyId === req.id}
                            onClick={() => void handleReviewBookerRecovery(req.id, 'reject')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-md disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveReviewId(null)}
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
      )}

      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-slate-800" />
            <div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                CASH SUMMARY MULTIPLE
              </h2>
              <p className="text-xs text-slate-500">
                Multi-party salesman recovery collection &rarr; generates ONE combined voucher, ONE Cash Book debit entry, and separate party ledger credits.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-5 text-right">
            <div>
              <div className="text-[11px] text-slate-500">Eligible Salesman Balance</div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-800">
                {currency}{' '}
                {fmtMoney(eligibleInvoices.reduce((s, i) => s + i.outstandingAmount, 0))}
              </div>
            </div>
            <div className="pl-4 border-l border-slate-200">
              <div className="text-[11px] text-slate-500">
                Combined Collection ({liveSummary.partyList.length} Parties)
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                {currency} {fmtMoney(liveSummary.grandTotal)}
              </div>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
            {errorMsg}
          </div>
        )}

        {lastPosted && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                {pendingOfflineVoucherIds.has(lastPosted.id) ||
                (typeof navigator !== 'undefined' && !navigator.onLine) ? (
                  <>
                    Offline Mode: Combined Voucher <strong>{lastPosted.voucherNo}</strong> (
                    <strong>
                      {currency} {fmtMoney(lastPosted.totalAmount)}
                    </strong>
                    ) across {lastPosted.partyCount} parties saved locally — will auto-sync online.
                  </>
                ) : (
                  <>
                    Posted ONE Combined Voucher <strong>{lastPosted.voucherNo}</strong> (
                    <strong>
                      {currency} {fmtMoney(lastPosted.totalAmount)}
                    </strong>
                    ) across {lastPosted.partyCount} parties &amp; {lastPosted.invoiceCount} invoices &rarr; ONE Cash Book debit created.
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => exportRecoveryVoucherPdf(lastPosted, companyName)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-emerald-300 text-emerald-900 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Print Consolidated Voucher</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  openWhatsAppPdf({
                    title: `Cash Summary ${lastPosted.voucherNo}`,
                    suggestedRecipientName: lastPosted.salesmanName,
                    suggestedPhone: findRepPhone(lastPosted.salesmanName),
                    defaultMessage: `Cash Summary Multiple Voucher ${lastPosted.voucherNo} (${lastPosted.salesmanName}) · ${lastPosted.partyCount} Parties · Total ${currency} ${fmtMoney(lastPosted.totalAmount)} attached.`,
                    buildFile: () => createRecoveryVoucherPdfFile(lastPosted, companyName),
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-md"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 1: Filters & Salesman Ownership Selector */}
        <div>
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-2.5">
            <UserCheck className="w-3.5 h-3.5 text-blue-700" />
            <span>STEP 1 — Salesman Ownership & Multi-Select Filters</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Salesman (Strict Invoice Owner)
              </label>
              <select
                value={effectiveSalesman}
                onChange={(e) => {
                  setSelectedSalesman(e.target.value);
                  setSelectedAreas([]);
                  setSelectedCities([]);
                  setSelectedParties([]);
                  setCollectionInputs({});
                }}
                className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                {salesmanOptions.length === 0 ? (
                  <option value="">No salesmen with unpaid invoices</option>
                ) : (
                  salesmanOptions.map((sm) => (
                    <option key={sm} value={sm}>
                      {sm}
                    </option>
                  ))
                )}
              </select>
            </div>

            <MultiCheckDropdown
              label="Multiple Areas"
              options={areaOptions}
              selected={selectedAreas}
              onToggle={(val) => toggleItem(selectedAreas, setSelectedAreas, val)}
              onClear={() => setSelectedAreas([])}
            />

            <MultiCheckDropdown
              label="Multiple Cities"
              options={cityOptions}
              selected={selectedCities}
              onToggle={(val) => toggleItem(selectedCities, setSelectedCities, val)}
              onClear={() => setSelectedCities([])}
            />

            <MultiCheckDropdown
              label="Multiple Parties"
              options={partyOptions}
              selected={selectedParties}
              onToggle={(val) => toggleItem(selectedParties, setSelectedParties, val)}
              onClear={() => setSelectedParties([])}
            />
          </div>
        </div>

        {/* Voucher Cash/Bank Settings */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Combined Voucher #
            </label>
            <input
              type="text"
              value={voucherNo}
              onChange={(e) => setVoucherNo(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Date</label>
            <input
              type="date"
              value={voucherDate}
              onChange={(e) => setVoucherDate(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Account Type
            </label>
            <select
              value={accountType}
              onChange={(e) => {
                const t = e.target.value as RecoveryAccountType;
                setAccountType(t);
                setAccountName(t === 'cash' ? 'Main Cash Drawer' : 'HBL Kohat Business Account');
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="cash">Cash Account</option>
              <option value="bank">Bank Account</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Cash / Bank Name
            </label>
            <input
              type="text"
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as RecoveryPaymentMethod)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Ref # / Slip #
            </label>
            <input
              type="text"
              value={referenceNo}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder="Optional ref..."
              className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </div>

      {/* STEP 2 & 3: Collection Grid + Step 5 Live Breakdown Sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900">
                STEP 2 & 3 — {effectiveSalesman || 'Salesman'}&apos;s Unpaid Invoices ({eligibleInvoices.length})
              </div>
              <div className="text-[11px] text-slate-500">
                Only invoices assigned to {effectiveSalesman} appear here. Invoices of other salesmen on the same party are excluded automatically.
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-2" />
                <input
                  type="text"
                  value={gridSearch}
                  onChange={(e) => setGridSearch(e.target.value)}
                  placeholder="Filter grid..."
                  className="pl-7 pr-2.5 py-1 text-xs border border-slate-300 rounded-md w-36 bg-white"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const next: Record<string, string> = {};
                  eligibleInvoices.forEach((inv) => {
                    next[inv.invoiceKey] = String(inv.outstandingAmount);
                  });
                  setCollectionInputs(next);
                }}
                className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
              >
                Fill All
              </button>
              <button
                type="button"
                onClick={() => setCollectionInputs({})}
                className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
              >
                Clear All
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 sticky top-0 z-10">
                <tr>
                  <th className="py-2 px-3">Party Name</th>
                  <th className="py-2 px-3">Invoice #</th>
                  <th className="py-2 px-3">Inv Date</th>
                  <th className="py-2 px-3">Due Date</th>
                  <th className="py-2 px-3 text-right">Original</th>
                  <th className="py-2 px-3 text-right">Received</th>
                  <th className="py-2 px-3 text-right">Outstanding</th>
                  <th className="py-2 px-3 text-right">Collection</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {eligibleInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No unpaid invoices match this salesman & filter criteria.
                    </td>
                  </tr>
                ) : (
                  eligibleInvoices.map((inv) => {
                    const valStr = collectionInputs[inv.invoiceKey] || '';
                    const entered = Number(valStr) || 0;
                    const exceeds = !allowAdvance && entered > inv.outstandingAmount + 0.001;
                    return (
                      <tr
                        key={inv.invoiceKey}
                        className={entered > 0 ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}
                      >
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">
                            {inv.ledgerCustName}
                            <span className="ml-1 text-[10px] font-mono text-slate-400">
                              ({inv.ledgerCustCode})
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {inv.area} · {inv.city}
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                          {inv.invoiceNo}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600">{inv.issueDate}</td>
                        <td className="py-2 px-3 font-mono text-slate-600">
                          {inv.dueDate}
                          {inv.overdueDays > 0 && (
                            <div className="text-[10px] text-red-700 font-sans">
                              {inv.overdueDays}d overdue
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtMoney(inv.originalAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                          {fmtMoney(inv.receivedAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                          {fmtMoney(inv.outstandingAmount)}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={valStr}
                              onChange={(e) =>
                                setCollectionInputs((prev) => ({
                                  ...prev,
                                  [inv.invoiceKey]: e.target.value,
                                }))
                              }
                              placeholder="0"
                              className={`w-28 px-2 py-1 text-right text-xs font-mono border rounded ${
                                exceeds ? 'border-red-500 bg-red-50 text-red-900' : 'border-slate-300 bg-white'
                              }`}
                            />
                            <button
                              type="button"
                              title="Fill Full Outstanding"
                              onClick={() =>
                                setCollectionInputs((prev) => ({
                                  ...prev,
                                  [inv.invoiceKey]: String(inv.outstandingAmount),
                                }))
                              }
                              className="px-1.5 py-1 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
                            >
                              Full
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* STEP 5: Live Party Breakdown & Save One Combined Voucher */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                STEP 5 — Combined Voucher Breakdown
              </h3>
              <p className="text-[11px] text-slate-500">
                Posts ONE voucher + ONE Cash Book debit ({currency} {fmtMoney(liveSummary.grandTotal)}) with separate party credits.
              </p>
            </div>

            {liveSummary.partyList.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                Enter collection amounts in the grid to build the party breakdown.
              </div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {liveSummary.partyList.map((p) => (
                  <div
                    key={p.custCode}
                    className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{p.custName}</div>
                      <div className="text-[10px] text-slate-500">
                        {p.custCode} · {p.invoices} invoice(s)
                        {p.settlementPartyName !== p.custName
                          ? ` · Print: ${p.settlementPartyName}`
                          : ''}
                      </div>
                    </div>
                    <div className="font-mono font-bold tabular-nums text-slate-900 shrink-0">
                      {currency} {fmtMoney(p.amount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-3 border-t border-slate-200">
            <div className="flex items-center justify-between bg-slate-900 text-white px-3.5 py-2.5 rounded-lg">
              <div className="text-xs">
                <div className="text-slate-300">Single Cash Book Debit</div>
                <div className="font-semibold">
                  {liveSummary.partyList.length} Parties · {liveSummary.selectedInvoiceCount} Invoices
                </div>
              </div>
              <div className="text-base font-bold font-mono tabular-nums">
                {currency} {fmtMoney(liveSummary.grandTotal)}
              </div>
            </div>

            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Summary sheet remarks (optional)..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />

            {canAdvance && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowAdvance}
                  onChange={(e) => setAllowAdvance(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Allow Advance Collection (&gt; Invoice Outstanding)</span>
              </label>
            )}

            {canPost && (
              <button
                type="button"
                disabled={posting || liveSummary.grandTotal <= 0}
                onClick={() => void handlePostCombinedVoucher()}
                className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
              >
                {posting
                  ? 'Posting Consolidated Voucher...'
                  : `Post ONE Combined Voucher (${currency} ${fmtMoney(liveSummary.grandTotal)})`}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Combined Summary Voucher Register */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Combined Cash Summary Voucher Register ({combinedHistory.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Voucher #</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Salesman</th>
                <th className="py-2.5 px-3">Party Breakdown</th>
                <th className="py-2.5 px-3">Account</th>
                <th className="py-2.5 px-3 text-right">Consolidated Total</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {combinedHistory.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No combined cash summary vouchers posted yet.
                  </td>
                </tr>
              ) : (
                combinedHistory.map((v) => (
                  <tr key={v.id} className={v.status === 'cancelled' ? 'bg-red-50/40 opacity-75' : 'hover:bg-slate-50'}>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                      <div>{v.voucherNo}</div>
                      {pendingOfflineVoucherIds.has(v.id) && (
                        <div className="mt-0.5 text-[10px] font-sans font-semibold text-amber-700">
                          Offline · Pending Sync
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{v.voucherDate}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-800">{v.salesmanName}</td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-md">
                      {v.partyBreakdowns
                        .map((p) => `${p.settlementPartyName || p.custName}: ${fmtMoney(p.amount)}`)
                        .join(' | ')}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {v.paymentMethod} · {v.accountName}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                      {currency} {fmtMoney(v.totalAmount)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[11px] font-semibold ${
                          v.status === 'cancelled' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {v.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => exportRecoveryVoucherPdf(v, companyName)}
                        title="Print Consolidated Voucher"
                        className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          openWhatsAppPdf({
                            title: `Cash Summary ${v.voucherNo}`,
                            suggestedRecipientName: v.salesmanName,
                            suggestedPhone: findRepPhone(v.salesmanName),
                            defaultMessage: `Cash Summary Multiple ${v.voucherNo} (${v.salesmanName}) · Total ${currency} ${fmtMoney(v.totalAmount)} attached.`,
                            buildFile: () => createRecoveryVoucherPdfFile(v, companyName),
                          });
                        }}
                        title="WhatsApp PDF"
                        className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </button>
                      {canCancel && v.status === 'posted' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCancelTarget(v);
                            setCancelReason('');
                          }}
                          title="Cancel & Reverse (Admin)"
                          className="p-1.5 text-red-700 hover:bg-red-50 rounded"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Cancel Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-red-800">
                Cancel Combined Voucher {cancelTarget.voucherNo}
              </h3>
              <button type="button" onClick={() => setCancelTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              This posts a single Cash Book reversal of{' '}
              <strong>
                {currency} {fmtMoney(cancelTarget.totalAmount)}
              </strong>
              , preserves this voucher for audit history, and restores outstanding balances on all{' '}
              {cancelTarget.invoiceCount} invoices.
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Mandatory cancellation reason..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              >
                Keep
              </button>
              <button
                type="button"
                disabled={cancelBusy || !cancelReason.trim()}
                onClick={async () => {
                  setCancelBusy(true);
                  setErrorMsg(null);
                  try {
                    await cancelRecoveryVoucher(actor, cancelTarget, cancelReason);
                    setCancelTarget(null);
                    await onReload();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Failed to cancel voucher.');
                  } finally {
                    setCancelBusy(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg disabled:opacity-50"
              >
                {cancelBusy ? 'Reversing...' : 'Confirm Cancel & Reverse'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
