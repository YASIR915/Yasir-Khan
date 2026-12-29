import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Download,
  Edit3,
  MessageCircle,
  Receipt,
  Search,
  X,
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
  editRecoveryVoucherMetadata,
  generateRecoveryVoucherNo,
  postRecoveryVoucher,
} from '../../lib/erpService';
import { getOfflineQueue, OFFLINE_QUEUE_EVENT } from '../../lib/offlineQueue';
import { buildUnifiedPartyList } from '../../lib/dualAccount';
import {
  appendSettlementPartiesFromInvoices,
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

interface CashReceiptSingleViewProps {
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

export function CashReceiptSingleView({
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
}: CashReceiptSingleViewProps) {
  const { openWhatsAppPdf, findCustomerPhone } = useWhatsAppShare();
  const canPost = rbac.canPostRecoveryReceipt(role);
  const canEdit = rbac.canEditRecoveryVoucher(role);
  const canCancel = rbac.canCancelRecoveryVoucher(role);
  const canAdvance = rbac.canAllowAdvanceReceipt(role);

  const [voucherNo, setVoucherNo] = useState(() =>
    generateRecoveryVoucherNo('CRV', recoveryVouchers.length)
  );
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedSalesman, setSelectedSalesman] = useState<string>('ALL');
  const [selectedPartyKey, setSelectedPartyKey] = useState<string>('');
  const [accountType, setAccountType] = useState<RecoveryAccountType>('cash');
  const [accountName, setAccountName] = useState<string>('Main Cash Drawer');
  const [paymentMethod, setPaymentMethod] = useState<RecoveryPaymentMethod>('Cash');
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [allowAdvance, setAllowAdvance] = useState<boolean>(false);
  const [allocInputs, setAllocInputs] = useState<Record<string, string>>({});
  const [quickTotalInput, setQuickTotalInput] = useState<string>('');
  const [idempotencySeed, setIdempotencySeed] = useState<string>(() => `s_${Date.now()}`);

  const [posting, setPosting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastPostedVoucher, setLastPostedVoucher] = useState<RecoveryVoucher | null>(null);
  const [historySearch, setHistorySearch] = useState('');

  const [editingVoucher, setEditingVoucher] = useState<RecoveryVoucher | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editAccType, setEditAccType] = useState<RecoveryAccountType>('cash');
  const [editAccName, setEditAccName] = useState('');
  const [editPayMethod, setEditPayMethod] = useState<RecoveryPaymentMethod>('Cash');
  const [editRefNo, setEditRefNo] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [editBusy, setEditBusy] = useState(false);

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

  const allParties = useMemo(
    () =>
      appendSettlementPartiesFromInvoices(
        buildUnifiedPartyList(customers, distributionSales),
        unifiedInvoices
      ),
    [customers, distributionSales, unifiedInvoices]
  );

  const salesmanOptions = useMemo(() => {
    const set = new Set<string>();
    salesReps.forEach((r) => set.add(r.repName));
    unifiedInvoices.forEach((i) => set.add(i.salesmanName));
    return Array.from(set).filter(Boolean).sort();
  }, [salesReps, unifiedInvoices]);

  const activeParty = useMemo(() => {
    if (selectedPartyKey) {
      return allParties.find(
        (p) => (p.custCode || p.company) === selectedPartyKey || p.company === selectedPartyKey
      );
    }
    return allParties[0];
  }, [allParties, selectedPartyKey]);

  const effectivePartyKey = activeParty ? activeParty.custCode || activeParty.company : '';

  // Party's unpaid invoices (routed to Settlement Party when accountOn === 'fake', respecting selectedSalesman strictly)
  const partyOpenInvoices = useMemo(() => {
    if (!activeParty) return [];
    return unifiedInvoices
      .filter((inv) => {
        const partyMatch =
          (activeParty.custCode &&
            inv.ledgerCustCode.trim().toLowerCase() === activeParty.custCode.trim().toLowerCase()) ||
          inv.ledgerCustName.trim().toLowerCase() === activeParty.company.trim().toLowerCase();
        if (!partyMatch) return false;
        if (inv.outstandingAmount <= 0) return false;
        if (
          selectedSalesman !== 'ALL' &&
          !invoiceMatchesSalesman(inv, selectedSalesman, salesReps)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.issueDate.localeCompare(b.issueDate));
  }, [activeParty, unifiedInvoices, selectedSalesman, salesReps]);

  const totalPartyOutstanding = useMemo(
    () => roundMoney(partyOpenInvoices.reduce((s, inv) => s + inv.outstandingAmount, 0)),
    [partyOpenInvoices]
  );

  const totalAllocated = useMemo(
    () =>
      roundMoney(
        partyOpenInvoices.reduce(
          (sum, inv) => sum + Math.max(0, Number(allocInputs[inv.invoiceKey]) || 0),
          0
        )
      ),
    [partyOpenInvoices, allocInputs]
  );

  const handleAutoAllocateFifo = () => {
    const targetAmt = roundMoney(Number(quickTotalInput) || 0);
    if (targetAmt <= 0 || partyOpenInvoices.length === 0) return;
    let remaining = targetAmt;
    const next: Record<string, string> = {};
    for (let i = 0; i < partyOpenInvoices.length; i++) {
      const inv = partyOpenInvoices[i];
      if (remaining <= 0) break;
      const isLast = i === partyOpenInvoices.length - 1;
      const give =
        isLast && allowAdvance ? remaining : Math.min(inv.outstandingAmount, remaining);
      if (give > 0) {
        next[inv.invoiceKey] = String(roundMoney(give));
        remaining = roundMoney(remaining - give);
      }
    }
    setAllocInputs(next);
  };

  const handlePostReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPost || posting || !activeParty) return;
    setErrorMsg(null);

    const allocations: RecoveryAllocation[] = [];
    for (const inv of partyOpenInvoices) {
      const entered = roundMoney(Number(allocInputs[inv.invoiceKey]) || 0);
      if (entered <= 0) continue;

      if (!allowAdvance && entered > inv.outstandingAmount + 0.001) {
        setErrorMsg(
          `Invoice ${inv.invoiceNo}: Entered ${fmtMoney(entered)} exceeds outstanding ${fmtMoney(inv.outstandingAmount)}. Enable "Allow Advance" to collect excess.`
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
      setErrorMsg('Enter a collection amount on at least one invoice.');
      return;
    }

    const repObj =
      selectedSalesman !== 'ALL'
        ? salesReps.find((r) => r.repName.toLowerCase() === selectedSalesman.toLowerCase())
        : undefined;
    const effectiveSalesmanName =
      selectedSalesman !== 'ALL'
        ? selectedSalesman
        : allocations[0]?.salesmanName || 'Direct / Office';

    setPosting(true);
    try {
      const posted = await postRecoveryVoucher(actor, {
        voucherNo,
        voucherType: 'single',
        voucherDate,
        salesmanId: repObj?.id,
        salesmanCode: repObj?.repCode || allocations[0]?.salesmanCode,
        salesmanName: effectiveSalesmanName,
        accountType,
        accountName,
        paymentMethod,
        referenceNo: referenceNo.trim() || undefined,
        remarks: remarks.trim() || undefined,
        allowAdvance,
        allocations,
        idempotencyKey: idempotencySeed,
      });

      setLastPostedVoucher(posted);
      setAllocInputs({});
      setQuickTotalInput('');
      setReferenceNo('');
      setRemarks('');
      setVoucherNo(generateRecoveryVoucherNo('CRV', recoveryVouchers.length + 1));
      setIdempotencySeed(`s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to post cash receipt.');
    } finally {
      setPosting(false);
    }
  };

  const singleVouchers = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return recoveryVouchers
      .filter((v) => v.voucherType === 'single')
      .filter((v) => {
        if (!q) return true;
        return (
          v.voucherNo.toLowerCase().includes(q) ||
          v.salesmanName.toLowerCase().includes(q) ||
          v.partyBreakdowns.some(
            (p) =>
              p.custName.toLowerCase().includes(q) ||
              p.settlementPartyName.toLowerCase().includes(q)
          )
        );
      });
  }, [recoveryVouchers, historySearch]);

  return (
    <div className="space-y-5">
      {/* Receipt Entry Form */}
      <form
        onSubmit={handlePostReceipt}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Receipt className="w-5 h-5 text-slate-700" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">Cash Receipt — Single Party</h2>
              <p className="text-xs text-slate-500">
                Single-party receipt voucher with invoice-wise partial/full allocation & automatic Cash Book debit posting.
              </p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-500">Party Filtered Outstanding</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {currency} {fmtMoney(totalPartyOutstanding)}
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
            {errorMsg}
          </div>
        )}

        {lastPostedVoucher && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                {pendingOfflineVoucherIds.has(lastPostedVoucher.id) ||
                (typeof navigator !== 'undefined' && !navigator.onLine) ? (
                  <>
                    Offline Mode: Voucher <strong>{lastPostedVoucher.voucherNo}</strong> (
                    <strong>
                      {currency} {fmtMoney(lastPostedVoucher.totalAmount)}
                    </strong>
                    ) saved locally on this device — will auto-sync online.
                  </>
                ) : (
                  <>
                    Posted Voucher <strong>{lastPostedVoucher.voucherNo}</strong> for{' '}
                    <strong>
                      {currency} {fmtMoney(lastPostedVoucher.totalAmount)}
                    </strong>{' '}
                    &amp; Cash Book entry created atomically.
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => exportRecoveryVoucherPdf(lastPostedVoucher, companyName)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-emerald-300 text-emerald-900 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Print / PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const party = lastPostedVoucher.partyBreakdowns[0];
                  openWhatsAppPdf({
                    title: `Receipt ${lastPostedVoucher.voucherNo}`,
                    suggestedRecipientName: party?.custName,
                    suggestedPhone: party ? findCustomerPhone(party.custCode || party.custName) : '',
                    defaultMessage: `Assalam-o-Alaikum, Receipt Voucher ${lastPostedVoucher.voucherNo} (${currency} ${fmtMoney(lastPostedVoucher.totalAmount)}) attached hai.`,
                    buildFile: () => createRecoveryVoucherPdfFile(lastPostedVoucher, companyName),
                  });
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-md"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Auto Receipt #
            </label>
            <input
              type="text"
              required
              value={voucherNo}
              onChange={(e) => setVoucherNo(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Date</label>
            <input
              type="date"
              required
              value={voucherDate}
              onChange={(e) => setVoucherDate(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Salesman Filter (Invoice Owner)
            </label>
            <select
              value={selectedSalesman}
              onChange={(e) => {
                setSelectedSalesman(e.target.value);
                setAllocInputs({});
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Salesmen</option>
              {salesmanOptions.map((sm) => (
                <option key={sm} value={sm}>
                  {sm}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Party Account
            </label>
            <select
              value={effectivePartyKey}
              onChange={(e) => {
                setSelectedPartyKey(e.target.value);
                setAllocInputs({});
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {allParties.map((p) => {
                const k = p.custCode || p.company;
                return (
                  <option key={p.id} value={k}>
                    {p.company} ({p.custCode || 'NO-CODE'})
                    {p.accountOn === 'fake' ? ` -> Settle: ${p.settlementPartyName}` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Cash / Bank Account Type
            </label>
            <select
              value={accountType}
              onChange={(e) => {
                const t = e.target.value as RecoveryAccountType;
                setAccountType(t);
                setAccountName(t === 'cash' ? 'Main Cash Drawer' : 'HBL Kohat Business Account');
                if (t === 'cash') setPaymentMethod('Cash');
                else if (paymentMethod === 'Cash') setPaymentMethod('Online Transfer');
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="cash">Cash Account</option>
              <option value="bank">Bank Account</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Account Name
            </label>
            <input
              type="text"
              required
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="Cash in Hand / HBL Kohat"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Payment Method
            </label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as RecoveryPaymentMethod)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {PAYMENT_METHODS.map((pm) => (
                <option key={pm} value={pm}>
                  {pm}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Reference / Cheque #
            </label>
            <input
              type="text"
              value={referenceNo}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder="Chq # / Slip # / TID"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {/* Dual Account Notice */}
        {activeParty?.accountOn === 'fake' && (
          <div className="px-3.5 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
            Account On: Fake — Receivable balance &amp; receipts for this party are routed to Settlement Party{' '}
            <strong>{activeParty.settlementPartyName}</strong>. Select <strong>{activeParty.settlementPartyName}</strong> above to collect payment.
          </div>
        )}

        {/* Quick FIFO Allocator Bar */}
        <div className="flex flex-wrap items-end justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Received Lump-Sum ({currency}) — Auto-Allocate FIFO
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={quickTotalInput}
                onChange={(e) => setQuickTotalInput(e.target.value)}
                placeholder="Enter total received..."
                className="w-48 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <button
              type="button"
              onClick={handleAutoAllocateFifo}
              className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-lg"
            >
              Auto-Allocate Invoices
            </button>
            <button
              type="button"
              onClick={() => {
                const full: Record<string, string> = {};
                partyOpenInvoices.forEach((inv) => {
                  full[inv.invoiceKey] = String(inv.outstandingAmount);
                });
                setAllocInputs(full);
                setQuickTotalInput(String(totalPartyOutstanding));
              }}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              Pay Full Outstanding
            </button>
            <button
              type="button"
              onClick={() => {
                setAllocInputs({});
                setQuickTotalInput('');
              }}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg"
            >
              Clear
            </button>
          </div>

          <div className="flex items-center gap-4">
            {canAdvance && (
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowAdvance}
                  onChange={(e) => setAllowAdvance(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Allow Advance Payment (&gt; Outstanding)</span>
              </label>
            )}
            <div className="text-right">
              <div className="text-[11px] text-slate-500">Voucher Total</div>
              <div className="text-base font-bold font-mono tabular-nums text-emerald-700">
                {currency} {fmtMoney(totalAllocated)}
              </div>
            </div>
          </div>
        </div>

        {/* Invoice-wise Allocation Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Invoice #</th>
                <th className="py-2.5 px-3">Inv Date</th>
                <th className="py-2.5 px-3">Due Date</th>
                <th className="py-2.5 px-3">Salesman</th>
                <th className="py-2.5 px-3 text-right">Original Amt</th>
                <th className="py-2.5 px-3 text-right">Prev Received</th>
                <th className="py-2.5 px-3 text-right">Outstanding</th>
                <th className="py-2.5 px-3 text-right">Collection ({currency})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {partyOpenInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No unpaid invoices found for this party and salesman filter.
                  </td>
                </tr>
              ) : (
                partyOpenInvoices.map((inv) => {
                  const valStr = allocInputs[inv.invoiceKey] || '';
                  const entered = Number(valStr) || 0;
                  const exceeds = !allowAdvance && entered > inv.outstandingAmount + 0.001;
                  return (
                    <tr key={inv.invoiceKey} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                        {inv.invoiceNo}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-600">{inv.issueDate}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">
                        {inv.dueDate}
                        {inv.overdueDays > 0 && (
                          <span className="ml-1.5 text-[10px] font-semibold text-red-700">
                            ({inv.overdueDays}d overdue)
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-700">{inv.salesmanName}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {fmtMoney(inv.originalAmount)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                        {fmtMoney(inv.receivedAmount)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {fmtMoney(inv.outstandingAmount)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={valStr}
                          onChange={(e) =>
                            setAllocInputs((prev) => ({
                              ...prev,
                              [inv.invoiceKey]: e.target.value,
                            }))
                          }
                          placeholder="0"
                          className={`w-32 px-2.5 py-1 text-right text-xs font-mono border rounded-md ${
                            exceeds ? 'border-red-500 bg-red-50 text-red-900' : 'border-slate-300'
                          }`}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Receipt remarks (optional)..."
            className="flex-1 min-w-[240px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          {canPost && (
            <button
              type="submit"
              disabled={posting || totalAllocated <= 0}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {posting ? 'Posting Receipt...' : `Post Receipt Voucher (${currency} ${fmtMoney(totalAllocated)})`}
            </button>
          )}
        </div>
      </form>

      {/* Single Receipt Voucher History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            Single Receipt Voucher Register ({singleVouchers.length})
          </h3>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search voucher # or party..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-60"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Voucher #</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Party (Printed)</th>
                <th className="py-2.5 px-3">Salesman</th>
                <th className="py-2.5 px-3">Account & Method</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {singleVouchers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No single receipt vouchers posted yet.
                  </td>
                </tr>
              ) : (
                singleVouchers.map((v) => {
                  const p = v.partyBreakdowns[0];
                  const printedName = p?.settlementPartyName || p?.custName || '—';
                  return (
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
                      <td className="py-2.5 px-3 text-slate-800">{printedName}</td>
                      <td className="py-2.5 px-3 text-slate-600">{v.salesmanName}</td>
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
                          title="Download PDF"
                          className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            openWhatsAppPdf({
                              title: `Receipt ${v.voucherNo}`,
                              suggestedRecipientName: p?.custName,
                              suggestedPhone: p ? findCustomerPhone(p.custCode || p.custName) : '',
                              defaultMessage: `Receipt Voucher ${v.voucherNo} (${currency} ${fmtMoney(v.totalAmount)}) attached.`,
                              buildFile: () => createRecoveryVoucherPdfFile(v, companyName),
                            });
                          }}
                          title="Share on WhatsApp"
                          className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                        {canEdit && v.status === 'posted' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVoucher(v);
                              setEditDate(v.voucherDate);
                              setEditAccType(v.accountType);
                              setEditAccName(v.accountName);
                              setEditPayMethod(v.paymentMethod);
                              setEditRefNo(v.referenceNo || '');
                              setEditRemarks(v.remarks || '');
                            }}
                            title="Edit Metadata (Admin)"
                            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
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
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Edit Voucher Metadata Modal */}
      {editingVoucher && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Edit Voucher {editingVoucher.voucherNo}
              </h3>
              <button type="button" onClick={() => setEditingVoucher(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Voucher Date</label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Account Type</label>
                  <select
                    value={editAccType}
                    onChange={(e) => setEditAccType(e.target.value as RecoveryAccountType)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="cash">Cash</option>
                    <option value="bank">Bank</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Method</label>
                  <select
                    value={editPayMethod}
                    onChange={(e) => setEditPayMethod(e.target.value as RecoveryPaymentMethod)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Account Name</label>
                <input
                  type="text"
                  value={editAccName}
                  onChange={(e) => setEditAccName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reference #</label>
                <input
                  type="text"
                  value={editRefNo}
                  onChange={(e) => setEditRefNo(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingVoucher(null)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={editBusy}
                onClick={async () => {
                  setEditBusy(true);
                  setErrorMsg(null);
                  try {
                    await editRecoveryVoucherMetadata(actor, editingVoucher, {
                      voucherDate: editDate,
                      accountType: editAccType,
                      accountName: editAccName,
                      paymentMethod: editPayMethod,
                      referenceNo: editRefNo,
                      remarks: editRemarks,
                    });
                    setEditingVoucher(null);
                    await onReload();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Failed to update voucher.');
                  } finally {
                    setEditBusy(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg disabled:opacity-50"
              >
                {editBusy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Authorized Voucher Cancellation Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
            <h3 className="text-sm font-bold text-red-800">
              Authorize Cancellation: {cancelTarget.voucherNo}
            </h3>
            <p className="text-xs text-slate-600">
              Cancelling preserves this voucher in historical audit logs, posts a reversing{' '}
              <strong>
                {currency} {fmtMoney(cancelTarget.totalAmount)}
              </strong>{' '}
              Cash Book entry, and restores invoice balances automatically.
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Enter mandatory cancellation reason..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              >
                Keep Voucher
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
