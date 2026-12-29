import React, { useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  CheckCircle2,
  Download,
  FileText,
  MessageCircle,
  Receipt,
  Search,
} from 'lucide-react';
import type {
  BankAccount,
  CashBookEntry,
  Customer,
  DistributionSale,
  Invoice,
  PaymentMethod,
  RecoveryPaymentMethod,
  RecoveryVoucher,
  SalesRep,
  UserRole,
} from '../../types/erp';
import { buildBankBalanceMap, formatBankLabel } from '../../lib/bankLedgerEngine';
import {
  type ActorContext,
  generateRecoveryVoucherNo,
  postRecoveryVoucher,
} from '../../lib/erpService';
import {
  buildUnifiedInvoices,
  roundMoney,
  type UnifiedRecoveryInvoice,
} from '../../lib/recoveryEngine';
import {
  createRecoveryVoucherPdfFile,
  exportRecoveryVoucherPdf,
} from '../../lib/recoveryExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { formatMoney, rbac } from '../../lib/rbac';

interface InvoiceCashReceiptViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: string;
  customers: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  recoveryVouchers: RecoveryVoucher[];
  cashBookEntries: CashBookEntry[];
  banks: BankAccount[];
  salesReps: SalesRep[];
  onReload: () => Promise<void>;
  onOpenBanks: () => void;
}

interface InvoicePaymentHistoryRow {
  id: string;
  date: string;
  refNo: string;
  source: 'Voucher' | 'Cash Book';
  mode: string;
  account: string;
  amount: number;
  notes: string;
  voucher?: RecoveryVoucher;
}

export function InvoiceCashReceiptView({
  role,
  actor,
  companyName,
  currency,
  customers,
  distributionSales,
  invoices,
  recoveryVouchers,
  cashBookEntries,
  banks,
  salesReps,
  onReload,
  onOpenBanks,
}: InvoiceCashReceiptViewProps) {
  const { openWhatsAppPdf, findCustomerPhone } = useWhatsAppShare();
  const canPost = rbac.canPostRecoveryReceipt(role);
  const currCode = (currency || 'PKR') as 'PKR' | 'USD' | 'EUR' | 'GBP' | 'AED';

  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [selectedInvoiceKey, setSelectedInvoiceKey] = useState<string>('');
  const [showDropdown, setShowDropdown] = useState(false);

  // Payment form
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMode, setPaymentMode] = useState<PaymentMethod>('cash');
  const [bankId, setBankId] = useState('');
  const [bankMethod, setBankMethod] = useState<RecoveryPaymentMethod>('Online Transfer');
  const [referenceNo, setReferenceNo] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [allowAdvance, setAllowAdvance] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [posting, setPosting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastPostedVoucher, setLastPostedVoucher] = useState<RecoveryVoucher | null>(null);

  const activeBanks = useMemo(() => banks.filter((b) => b.status === 'active'), [banks]);
  const bankBalanceMap = useMemo(
    () => buildBankBalanceMap(banks, cashBookEntries),
    [banks, cashBookEntries]
  );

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

  const selectedInvoice = useMemo<UnifiedRecoveryInvoice | null>(() => {
    if (!selectedInvoiceKey) return null;
    return unifiedInvoices.find((i) => i.invoiceKey === selectedInvoiceKey) || null;
  }, [unifiedInvoices, selectedInvoiceKey]);

  const erpInvoiceMeta = useMemo(() => {
    if (!selectedInvoice) return null;
    return (
      invoices.find(
        (inv) =>
          inv.id === selectedInvoice.invoiceKey ||
          inv.invoiceNumber.toLowerCase() === selectedInvoice.invoiceNo.toLowerCase()
      ) || null
    );
  }, [selectedInvoice, invoices]);

  const matchedInvoices = useMemo(() => {
    const q = invoiceQuery.trim().toLowerCase();
    const sorted = [...unifiedInvoices].sort((a, b) =>
      (b.issueDate || '').localeCompare(a.issueDate || '') || b.invoiceNo.localeCompare(a.invoiceNo)
    );
    if (!q) return sorted.slice(0, 12);
    return sorted
      .filter((inv) => {
        const hay = `${inv.invoiceNo} ${inv.custName} ${inv.custCode} ${inv.settlementPartyName || ''} ${inv.salesmanName}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 18);
  }, [unifiedInvoices, invoiceQuery]);

  // All payments received against the selected invoice
  const invoicePayments = useMemo<InvoicePaymentHistoryRow[]>(() => {
    if (!selectedInvoice) return [];
    const keyLow = selectedInvoice.invoiceKey.toLowerCase();
    const noLow = selectedInvoice.invoiceNo.toLowerCase();
    const voucherCbIds = new Set<string>();
    const rows: InvoicePaymentHistoryRow[] = [];

    for (const v of recoveryVouchers) {
      if (v.status === 'cancelled') continue;
      if (v.cashBookEntryId) voucherCbIds.add(v.cashBookEntryId);
      for (const a of v.allocations) {
        if (
          a.invoiceKey.toLowerCase() === keyLow ||
          a.invoiceNo.toLowerCase() === noLow
        ) {
          rows.push({
            id: `rv_${v.id}_${a.invoiceKey}`,
            date: v.voucherDate,
            refNo: v.voucherNo + (v.referenceNo ? ` / ${v.referenceNo}` : ''),
            source: 'Voucher',
            mode: v.paymentMethod || (v.accountType === 'bank' ? 'Bank' : 'Cash'),
            account: v.accountName || (v.accountType === 'bank' ? 'Bank' : 'Cash Drawer'),
            amount: roundMoney((Number(a.allocatedAmount) || 0) + (Number(a.advanceAmount) || 0)),
            notes: v.remarks || '',
            voucher: v,
          });
        }
      }
    }

    // Legacy / direct Cash Book entries linked to this invoice
    const linkedId = erpInvoiceMeta?.id || selectedInvoice.invoiceKey;
    for (const cb of cashBookEntries) {
      if (voucherCbIds.has(cb.id)) continue;
      if (cb.type !== 'in') continue;
      if (
        cb.linkedInvoiceId &&
        (cb.linkedInvoiceId === linkedId || cb.linkedInvoiceId.toLowerCase() === noLow)
      ) {
        rows.push({
          id: `cb_${cb.id}`,
          date: cb.entryDate,
          refNo: cb.chequeOrRefNo || `CB-${cb.id.slice(-5).toUpperCase()}`,
          source: 'Cash Book',
          mode: cb.paymentMethod === 'bank' ? 'Bank' : 'Cash',
          account: cb.bankName || 'Cash in Hand',
          amount: roundMoney(cb.amount),
          notes: cb.notes || '',
        });
      }
    }

    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [selectedInvoice, recoveryVouchers, cashBookEntries, erpInvoiceMeta]);

  const selectInvoice = (inv: UnifiedRecoveryInvoice) => {
    setSelectedInvoiceKey(inv.invoiceKey);
    setInvoiceQuery(inv.invoiceNo);
    setShowDropdown(false);
    setErrorMsg(null);
    setLastPostedVoucher(null);
    setAmountInput(inv.outstandingAmount > 0 ? String(roundMoney(inv.outstandingAmount)) : '');
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = invoiceQuery.trim().toLowerCase();
    if (!q) return;
    const exact = unifiedInvoices.find((i) => i.invoiceNo.toLowerCase() === q);
    if (exact) {
      selectInvoice(exact);
      return;
    }
    if (matchedInvoices.length > 0) {
      selectInvoice(matchedInvoices[0]);
    } else {
      setErrorMsg(`Invoice "${invoiceQuery.trim()}" not found.`);
      setSelectedInvoiceKey('');
    }
  };

  const handlePostPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canPost || posting || !selectedInvoice) return;
    setErrorMsg(null);

    const amt = roundMoney(Number(amountInput) || 0);
    if (amt <= 0) {
      setErrorMsg('Enter a positive payment amount.');
      return;
    }
    if (!allowAdvance && amt > selectedInvoice.outstandingAmount + 0.001) {
      setErrorMsg(
        `Amount ${formatMoney(amt, currCode)} exceeds remaining balance ${formatMoney(
          selectedInvoice.outstandingAmount,
          currCode
        )}. Check "Allow Advance" if collecting extra.`
      );
      return;
    }

    const chosenBank = paymentMode === 'bank' ? banks.find((b) => b.id === bankId) : undefined;
    if (paymentMode === 'bank' && !chosenBank) {
      setErrorMsg(
        activeBanks.length === 0
          ? 'No active bank account found. Add a bank account from Banks & Ledgers first.'
          : 'Please select a Bank Account.'
      );
      return;
    }

    const applied = Math.min(amt, selectedInvoice.outstandingAmount);
    const adv = amt > selectedInvoice.outstandingAmount ? roundMoney(amt - selectedInvoice.outstandingAmount) : 0;
    const repObj = salesReps.find(
      (r) => r.repName.toLowerCase() === (selectedInvoice.salesmanName || '').toLowerCase()
    );

    const voucherNo = generateRecoveryVoucherNo('CRV', recoveryVouchers.length + 1);
    setPosting(true);
    try {
      const posted = await postRecoveryVoucher(actor, {
        voucherNo,
        voucherType: 'single',
        voucherDate,
        salesmanId: repObj?.id,
        salesmanCode: repObj?.repCode || selectedInvoice.salesmanCode,
        salesmanName: selectedInvoice.salesmanName || 'Direct / Office',
        accountType: paymentMode === 'bank' ? 'bank' : 'cash',
        accountName:
          paymentMode === 'bank' && chosenBank
            ? formatBankLabel(chosenBank)
            : 'Main Cash Drawer',
        paymentMethod: paymentMode === 'bank' ? bankMethod : 'Cash',
        bankId: paymentMode === 'bank' ? chosenBank?.id : undefined,
        bankName: paymentMode === 'bank' && chosenBank ? formatBankLabel(chosenBank) : undefined,
        linkedInvoiceId: erpInvoiceMeta?.id,
        referenceNo: referenceNo.trim() || undefined,
        remarks:
          remarks.trim() || `Invoice-wise receipt for ${selectedInvoice.invoiceNo}`,
        allowAdvance,
        allocations: [
          {
            invoiceKey: selectedInvoice.invoiceKey,
            invoiceNo: selectedInvoice.invoiceNo,
            invoiceDate: selectedInvoice.issueDate,
            dueDate: selectedInvoice.dueDate,
            custCode: selectedInvoice.custCode,
            custName: selectedInvoice.custName,
            settlementPartyId: selectedInvoice.settlementPartyId,
            settlementPartyCode: selectedInvoice.settlementPartyCode,
            settlementPartyName: selectedInvoice.settlementPartyName,
            accountOn: selectedInvoice.accountOn,
            area: selectedInvoice.area,
            city: selectedInvoice.city,
            salesmanCode: selectedInvoice.salesmanCode,
            salesmanName: selectedInvoice.salesmanName,
            originalAmount: selectedInvoice.originalAmount,
            previousReceived: selectedInvoice.receivedAmount,
            allocatedAmount: applied,
            advanceAmount: adv,
            remainingAfter: Math.max(0, roundMoney(selectedInvoice.outstandingAmount - applied)),
          },
        ],
        idempotencyKey: `invrcpt_${selectedInvoice.invoiceKey}_${Date.now()}_${Math.random()
          .toString(36)
          .slice(2, 6)}`,
      });

      setLastPostedVoucher(posted);
      setReferenceNo('');
      setRemarks('');
      const nextRemaining = Math.max(0, roundMoney(selectedInvoice.outstandingAmount - applied));
      setAmountInput(nextRemaining > 0 ? String(nextRemaining) : '');
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to post invoice receipt.');
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Prominent Invoice Number Lookup Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Receipt className="w-5 h-5 text-blue-700" />
              <span>Invoice-Wise Cash Receipt</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Invoice number dalen — invoice details, previous payments, aur remaining balance foran show ho jayega.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-500">
            {unifiedInvoices.length} total invoices
          </div>
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={invoiceQuery}
              onFocus={() => setShowDropdown(true)}
              onBlur={() => window.setTimeout(() => setShowDropdown(false), 180)}
              onChange={(e) => {
                setInvoiceQuery(e.target.value);
                setShowDropdown(true);
              }}
              placeholder="Enter Invoice # (e.g. INV-2026-0001) or party name..."
              className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {showDropdown && matchedInvoices.length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-xl divide-y divide-slate-100">
                {matchedInvoices.map((inv) => {
                  const isPaid = inv.outstandingAmount <= 0.001;
                  return (
                    <button
                      key={inv.invoiceKey}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectInvoice(inv)}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-blue-50 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{inv.invoiceNo}</span>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                              isPaid
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : inv.receivedAmount > 0
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {isPaid ? 'PAID' : inv.receivedAmount > 0 ? 'PARTIAL' : 'UNPAID'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 truncate mt-0.5">
                          {inv.custName} · {inv.issueDate} · {inv.salesmanName || 'Direct'}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono">
                        <div className="text-[11px] text-slate-500">
                          Total: {formatMoney(inv.originalAmount, currCode)}
                        </div>
                        <div
                          className={`text-xs font-bold ${
                            isPaid ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          Bal: {formatMoney(inv.outstandingAmount, currCode)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            type="submit"
            className="px-4 py-2.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg whitespace-nowrap"
          >
            Find Invoice
          </button>
        </form>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
          {errorMsg}
        </div>
      )}

      {lastPostedVoucher && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Payment received! Voucher <strong>{lastPostedVoucher.voucherNo}</strong> (
              <strong>{formatMoney(lastPostedVoucher.totalAmount, currCode)}</strong>) posted to{' '}
              <strong>{lastPostedVoucher.accountName}</strong> &amp; Cash Book.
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
                  defaultMessage: `Assalam-o-Alaikum, Receipt Voucher ${lastPostedVoucher.voucherNo} (${formatMoney(lastPostedVoucher.totalAmount, currCode)}) attached hai.`,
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

      {selectedInvoice ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Invoice Details + Payment History */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-slate-700" />
                    <span className="font-mono text-lg font-bold text-slate-900">
                      {selectedInvoice.invoiceNo}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                        selectedInvoice.outstandingAmount <= 0.001
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : selectedInvoice.receivedAmount > 0
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      {selectedInvoice.outstandingAmount <= 0.001
                        ? 'PAID'
                        : selectedInvoice.receivedAmount > 0
                        ? 'PARTIAL'
                        : 'UNPAID'}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-800 mt-1">
                    {selectedInvoice.custName}{' '}
                    {selectedInvoice.custCode && (
                      <span className="text-xs font-mono text-slate-500">
                        ({selectedInvoice.custCode})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Salesman: <strong className="text-slate-700">{selectedInvoice.salesmanName || 'Direct'}</strong> ·
                    Issue: <span className="font-mono">{selectedInvoice.issueDate}</span> ·
                    Due: <span className="font-mono">{selectedInvoice.dueDate || '—'}</span>
                  </div>
                  {selectedInvoice.accountOn === 'fake' && selectedInvoice.settlementPartyName && (
                    <div
                      className={`text-[11px] font-medium mt-1 ${
                        selectedInvoice.settlementPartyType?.toLowerCase() === 'med.rep'
                          ? 'text-teal-800'
                          : 'text-amber-800'
                      }`}
                    >
                      {selectedInvoice.settlementPartyType?.toLowerCase() === 'med.rep'
                        ? 'Med.Rep Account: Payment charged to '
                        : 'Dual Account: Settled to '}
                      <strong>{selectedInvoice.settlementPartyName}</strong>
                    </div>
                  )}
                </div>
                {erpInvoiceMeta && (
                  <div className="text-right text-[11px] text-slate-600 font-mono space-y-0.5">
                    <div>Subtotal: {formatMoney(erpInvoiceMeta.subtotal, currCode)}</div>
                    {(erpInvoiceMeta.taxAmount || 0) > 0 && (
                      <div>Tax: {formatMoney(erpInvoiceMeta.taxAmount, currCode)}</div>
                    )}
                    {(erpInvoiceMeta.whtAmount || 0) > 0 && (
                      <div>
                        WHT ({erpInvoiceMeta.whtRate ?? 0}%):{' '}
                        {formatMoney(erpInvoiceMeta.whtAmount || 0, currCode)}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] font-medium text-slate-500">Invoice Total</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                    {formatMoney(selectedInvoice.originalAmount, currCode)}
                  </div>
                </div>
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
                  <div className="text-[11px] font-medium text-emerald-700">Total Paid / Received</div>
                  <div className="mt-1 font-mono text-base font-bold text-emerald-800 tabular-nums">
                    {formatMoney(selectedInvoice.receivedAmount, currCode)}
                  </div>
                </div>
                <div
                  className={`rounded-lg border p-3 ${
                    selectedInvoice.outstandingAmount > 0.001
                      ? 'bg-red-50 border-red-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div
                    className={`text-[11px] font-medium ${
                      selectedInvoice.outstandingAmount > 0.001 ? 'text-red-700' : 'text-slate-500'
                    }`}
                  >
                    Remaining Balance
                  </div>
                  <div
                    className={`mt-1 font-mono text-base font-bold tabular-nums ${
                      selectedInvoice.outstandingAmount > 0.001 ? 'text-red-800' : 'text-slate-700'
                    }`}
                  >
                    {formatMoney(selectedInvoice.outstandingAmount, currCode)}
                  </div>
                </div>
              </div>
            </div>

            {/* Payment History Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                  Payment History for {selectedInvoice.invoiceNo} ({invoicePayments.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Voucher / Ref #</th>
                      <th className="py-2 px-3">Mode</th>
                      <th className="py-2 px-3">Account</th>
                      <th className="py-2 px-3 text-right">Amount Paid</th>
                      <th className="py-2 px-3">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {invoicePayments.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {p.date}
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {p.refNo}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">{p.mode}</td>
                        <td className="py-2 px-3 text-slate-600 max-w-[160px] truncate">
                          {p.account}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                          {formatMoney(p.amount, currCode)}
                        </td>
                        <td className="py-2 px-3 text-slate-500 max-w-[160px] truncate">
                          {p.notes || '—'}
                        </td>
                      </tr>
                    ))}
                    {invoicePayments.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          Abhi tak is invoice par koi payment record nahi hui.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right: Record Payment Against This Invoice */}
          <div className="lg:col-span-5">
            {canPost ? (
              <form
                onSubmit={handlePostPayment}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
              >
                <div className="pb-3 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">
                    Receive Payment — {selectedInvoice.invoiceNo}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Auto-posts to Recovery Voucher, Cash Book, Party Ledger &amp; Bank Balance.
                  </p>
                </div>

                {/* Mode Toggle */}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Receive In (Cash / Bank)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMode('cash');
                        setBankId('');
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg border ${
                        paymentMode === 'cash'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>Cash</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMode('bank')}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg border ${
                        paymentMode === 'bank'
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Bank Deposit</span>
                    </button>
                  </div>
                </div>

                {paymentMode === 'bank' && (
                  <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold text-blue-900">
                        Select Bank Account *
                      </label>
                      <button
                        type="button"
                        onClick={onOpenBanks}
                        className="text-[11px] font-semibold text-blue-700 hover:underline"
                      >
                        + Manage Banks
                      </button>
                    </div>
                    {activeBanks.length > 0 ? (
                      <select
                        required
                        value={bankId}
                        onChange={(e) => setBankId(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-blue-300 rounded-lg"
                      >
                        <option value="">-- Choose Bank Account --</option>
                        {activeBanks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {formatBankLabel(b)} · Bal:{' '}
                            {formatMoney(bankBalanceMap.get(b.id) ?? b.openingBalance, currCode)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                        No active bank account yet. Click <strong>+ Manage Banks</strong> above to add one.
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={bankMethod}
                        onChange={(e) => setBankMethod(e.target.value as RecoveryPaymentMethod)}
                        className="px-2 py-1.5 text-xs bg-white border border-blue-200 rounded-lg"
                      >
                        <option value="Online Transfer">Online Transfer</option>
                        <option value="Bank Deposit">Bank Deposit</option>
                        <option value="Cheque">Cheque</option>
                        <option value="JazzCash / EasyPaisa">JazzCash / EasyPaisa</option>
                      </select>
                      <input
                        type="text"
                        value={referenceNo}
                        onChange={(e) => setReferenceNo(e.target.value)}
                        placeholder="Chq / Slip / TID #"
                        className="px-2 py-1.5 text-xs font-mono bg-white border border-blue-200 rounded-lg"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Receipt Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={voucherDate}
                      onChange={(e) => setVoucherDate(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-medium text-slate-700">Amount *</label>
                      {selectedInvoice.outstandingAmount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setAmountInput(String(roundMoney(selectedInvoice.outstandingAmount)))
                          }
                          className="text-[10px] font-semibold text-blue-700 hover:underline"
                        >
                          Full Bal.
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      required
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="0"
                      className="w-full px-2.5 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowAdvance}
                    onChange={(e) => setAllowAdvance(e.target.checked)}
                  />
                  <span>Allow advance payment above remaining balance</span>
                </label>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Cash collected by / slip note"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <button
                  type="submit"
                  disabled={posting || (selectedInvoice.outstandingAmount <= 0.001 && !allowAdvance)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {posting
                      ? 'Posting Receipt...'
                      : `Post ${paymentMode === 'bank' ? 'Bank' : 'Cash'} Receipt`}
                  </span>
                </button>
              </form>
            ) : (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 text-xs text-slate-600">
                Read-only access: only Admin or Manager can post invoice cash receipts.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Upar <strong>Invoice Number</strong> search box mein koi bhi invoice number (jaise{' '}
          <span className="font-mono font-semibold text-slate-700">INV-2026-0001</span>) dalen ya list se select karein.
        </div>
      )}
    </div>
  );
}
