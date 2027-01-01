import { useMemo, useState } from 'react';
import {
  Ban,
  BookOpen,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  MessageCircle,
  Plus,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import {
  CashBookEntry,
  Customer,
  DistributionSale,
  Invoice,
  InvoiceItem,
  PartyLedgerNote,
  PartyLedgerNoteType,
  RecoveryVoucher,
  SalesRep,
  UserRole,
} from '../../types/erp';
import {
  ActorContext,
  cancelPartyLedgerNote,
  createPartyLedgerNote,
  fetchInvoiceItems,
} from '../../lib/erpService';
import {
  isDevotechInvoiceId,
  synthesizeInvoiceItemsFromDistributionSales,
} from '../../lib/devotechPersistence';
import { buildUnifiedPartyList } from '../../lib/dualAccount';
import {
  appendSettlementPartiesFromInvoices,
  buildPartyLedger,
  buildSalesmanPartySummary,
  buildUnifiedInvoices,
  PartyLedgerRow,
} from '../../lib/recoveryEngine';
import { buildPaymentReminderMessage } from '../../lib/accountingControlsEngine';
import {
  createRecoveryReportPdfFile,
  createRecoveryVoucherPdfFile,
  exportRecoveryReportPdf,
  exportRecoveryTableExcel,
  exportRecoveryVoucherPdf,
} from '../../lib/recoveryExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { rbac } from '../../lib/rbac';

interface PartyLedgerViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: string;
  customers: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  cashBookEntries: CashBookEntry[];
  salesReps: SalesRep[];
  onReload: () => Promise<void>;
}

type OriginalVoucherPreview =
  | { kind: 'manual_invoice'; invoice: Invoice; items: InvoiceItem[] }
  | { kind: 'dist_invoice'; invoiceNo: string; rows: DistributionSale[] }
  | { kind: 'recovery_voucher'; voucher: RecoveryVoucher }
  | { kind: 'ledger_note'; note: PartyLedgerNote }
  | { kind: 'cashbook'; entry: CashBookEntry };

const fmtMoney = (n: number) =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

export function PartyLedgerView({
  role,
  actor,
  companyName,
  currency,
  customers,
  distributionSales,
  invoices,
  recoveryVouchers,
  partyLedgerNotes,
  cashBookEntries,
  salesReps,
  onReload,
}: PartyLedgerViewProps) {
  const { openWhatsAppPdf, findCustomerPhone, findRepPhone } = useWhatsAppShare();
  const canWriteNotes = rbac.canManagePartyLedgerNotes(role);
  const canCancelVoucher = rbac.canCancelRecoveryVoucher(role);

  const [ledgerMode, setLedgerMode] = useState<'all' | 'under_salesman'>('all');
  const [selectedSalesman, setSelectedSalesman] = useState<string>('');
  const [selectedPartyKey, setSelectedPartyKey] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');
  const [showCancelled, setShowCancelled] = useState<boolean>(true);

  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteType, setNoteType] = useState<PartyLedgerNoteType>('opening_balance');
  const [noteDirection, setNoteDirection] = useState<'debit' | 'credit'>('debit');
  const [noteDate, setNoteDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [noteVoucherNo, setNoteVoucherNo] = useState<string>('');
  const [noteAmount, setNoteAmount] = useState<string>('');
  const [noteInvoiceNo, setNoteInvoiceNo] = useState<string>('');
  const [noteSalesman, setNoteSalesman] = useState<string>('');
  const [noteRemarks, setNoteRemarks] = useState<string>('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [ledgerNotice, setLedgerNotice] = useState<string | null>(null);

  const [voucherPreview, setVoucherPreview] = useState<OriginalVoucherPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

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
    const names = new Set<string>();
    salesReps.forEach((r) => names.add(r.repName));
    unifiedInvoices.forEach((i) => {
      if (i.salesmanName) names.add(i.salesmanName);
    });
    return Array.from(names).filter(Boolean).sort();
  }, [salesReps, unifiedInvoices]);

  const effectiveSalesmanFilter = ledgerMode === 'under_salesman' ? selectedSalesman : '';

  // When Under Salesman mode is active & a salesman is picked, show ONLY parties owned by that salesman
  const salesmanPartySummary = useMemo(() => {
    if (ledgerMode !== 'under_salesman' || !selectedSalesman) return [];
    return buildSalesmanPartySummary({
      unifiedInvoices,
      salesReps,
      customers,
      distributionSales,
      salesmanFilter: selectedSalesman,
      fromDate,
      toDate,
    });
  }, [ledgerMode, selectedSalesman, unifiedInvoices, salesReps, customers, distributionSales, fromDate, toDate]);

  const salesmanTotalOutstanding = useMemo(
    () => salesmanPartySummary.reduce((s, r) => s + r.totalOutstanding, 0),
    [salesmanPartySummary]
  );

  const visiblePartyOptions = useMemo(() => {
    if (ledgerMode === 'under_salesman' && selectedSalesman) {
      const allowedCodes = new Set(salesmanPartySummary.map((p) => p.custCode.trim().toLowerCase()));
      const allowedNames = new Set(salesmanPartySummary.map((p) => p.custName.trim().toLowerCase()));
      const matched = allParties.filter(
        (p) =>
          (p.custCode && allowedCodes.has(p.custCode.trim().toLowerCase())) ||
          allowedNames.has(p.company.trim().toLowerCase())
      );
      if (matched.length > 0) return matched;
      return salesmanPartySummary.map((p) => ({
        id: p.custCode,
        custCode: p.custCode,
        name: p.custName,
        company: p.custName,
        accountOn: p.accountOn,
        settlementPartyId: undefined as string | undefined,
        settlementPartyCode: undefined as string | undefined,
        settlementPartyName: p.settlementPartyName,
        source: 'distribution' as const,
      }));
    }
    return allParties;
  }, [ledgerMode, selectedSalesman, salesmanPartySummary, allParties]);

  const activePartyKey = useMemo(() => {
    if (
      selectedPartyKey &&
      visiblePartyOptions.some(
        (p) => (p.custCode || p.company) === selectedPartyKey || p.company === selectedPartyKey
      )
    ) {
      return selectedPartyKey;
    }
    const first = visiblePartyOptions[0];
    return first ? first.custCode || first.company : '';
  }, [selectedPartyKey, visiblePartyOptions]);

  const ledger = useMemo(() => {
    if (!activePartyKey) return null;
    return buildPartyLedger({
      partyCodeOrName: activePartyKey,
      unifiedInvoices,
      recoveryVouchers,
      partyLedgerNotes,
      cashBookEntries,
      customers,
      distributionSales,
      salesReps,
      salesmanFilter: effectiveSalesmanFilter,
      fromDate,
      toDate,
      includeCancelledVouchers: showCancelled,
    });
  }, [
    activePartyKey,
    unifiedInvoices,
    recoveryVouchers,
    partyLedgerNotes,
    cashBookEntries,
    customers,
    distributionSales,
    salesReps,
    effectiveSalesmanFilter,
    fromDate,
    toDate,
    showCancelled,
  ]);

  const filteredRows = useMemo(() => {
    if (!ledger) return [];
    const q = searchText.trim().toLowerCase();
    if (!q) return ledger.rows;
    return ledger.rows.filter(
      (r) =>
        r.voucherNo.toLowerCase().includes(q) ||
        r.txType.toLowerCase().includes(q) ||
        r.particulars.toLowerCase().includes(q) ||
        r.salesmanName.toLowerCase().includes(q)
    );
  }, [ledger, searchText]);

  const openOriginalVoucher = async (row: PartyLedgerRow) => {
    if (row.sourceKind === 'opening_bf') return;
    if (row.sourceKind === 'recovery_voucher') {
      const v = recoveryVouchers.find((rv) => rv.id === row.sourceId);
      if (v) setVoucherPreview({ kind: 'recovery_voucher', voucher: v });
      return;
    }
    if (row.sourceKind === 'ledger_note') {
      const n = partyLedgerNotes.find((ln) => ln.id === row.sourceId);
      if (n) setVoucherPreview({ kind: 'ledger_note', note: n });
      return;
    }
    if (row.sourceKind === 'cashbook') {
      const c = cashBookEntries.find((cb) => cb.id === row.sourceId);
      if (c) setVoucherPreview({ kind: 'cashbook', entry: c });
      return;
    }
    if (row.sourceKind === 'dist_invoice') {
      const inv = unifiedInvoices.find((u) => u.sourceId === row.sourceId && u.source === 'distribution');
      if (inv?.rawDistRows) {
        setVoucherPreview({ kind: 'dist_invoice', invoiceNo: inv.invoiceNo, rows: inv.rawDistRows });
      }
      return;
    }
    if (row.sourceKind === 'manual_invoice') {
      const inv = invoices.find((i) => i.id === row.sourceId);
      if (!inv) return;
      setLoadingPreview(true);
      try {
        const items = isDevotechInvoiceId(inv.id)
          ? synthesizeInvoiceItemsFromDistributionSales(inv, distributionSales)
          : await fetchInvoiceItems(inv.id);
        setVoucherPreview({
          kind: 'manual_invoice',
          invoice: inv,
          items:
            items.length > 0
              ? items
              : synthesizeInvoiceItemsFromDistributionSales(inv, distributionSales),
        });
      } finally {
        setLoadingPreview(false);
      }
    }
  };

  const handleOpenNoteModal = (presetType: PartyLedgerNoteType) => {
    setNoteType(presetType);
    const defaultDir: 'debit' | 'credit' =
      presetType === 'opening_balance' || presetType === 'debit_note' ? 'debit' : 'credit';
    setNoteDirection(defaultDir);
    const prefixMap: Record<PartyLedgerNoteType, string> = {
      opening_balance: 'OPB',
      sales_return: 'RET',
      debit_note: 'DN',
      credit_note: 'CN',
      adjustment: 'ADJ',
    };
    setNoteVoucherNo(`${prefixMap[presetType]}-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`);
    setNoteAmount('');
    setNoteInvoiceNo('');
    setNoteSalesman(effectiveSalesmanFilter || '');
    setNoteRemarks('');
    setNoteError(null);
    setNoteModalOpen(true);
  };

  const handleSubmitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledger) return;
    const amt = Number(noteAmount);
    if (!amt || amt <= 0) {
      setNoteError('Enter a valid amount greater than 0.');
      return;
    }
    setNoteBusy(true);
    setNoteError(null);
    try {
      const party = visiblePartyOptions.find((p) => (p.custCode || p.company) === activePartyKey);
      await createPartyLedgerNote(actor, {
        voucherNo: noteVoucherNo.trim(),
        noteDate,
        noteType,
        custCode: ledger.partyCode || party?.custCode || activePartyKey,
        custName: ledger.partyName,
        accountOn: ledger.accountOn,
        settlementPartyId: party?.settlementPartyId,
        settlementPartyCode: party?.settlementPartyCode,
        settlementPartyName:
          ledger.accountOn === 'fake' ? ledger.settlementPartyName : undefined,
        salesmanName: noteSalesman.trim() || undefined,
        area: ledger.area,
        city: ledger.city,
        amount: amt,
        direction: noteDirection,
        linkedInvoiceNo: noteInvoiceNo.trim() || undefined,
        remarks: noteRemarks.trim() || undefined,
      });
      setNoteModalOpen(false);
      setLedgerNotice(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? `Offline Mode: Ledger entry ${noteVoucherNo.trim()} saved locally — will auto-sync online.`
          : `Posted ledger entry ${noteVoucherNo.trim()} (${currency} ${fmtMoney(amt)}).`
      );
      await onReload();
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : 'Failed to post ledger note.');
    } finally {
      setNoteBusy(false);
    }
  };

  const handleExportExcel = () => {
    if (!ledger) return;
    exportRecoveryTableExcel(
      `Party-Ledger-${ledger.partyCode || ledger.partyName}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      'Party Ledger',
      filteredRows.map((r) => ({
        Date: r.date,
        VoucherNo: r.voucherNo,
        Type: r.txType,
        Particulars: r.particulars,
        Salesman: r.salesmanName,
        PrintedParty: r.settlementPartyName,
        Debit: r.debit,
        Credit: r.credit,
        Balance: r.runningBalance,
      }))
    );
  };

  const buildPdfParams = () => {
    if (!ledger) return null;
    return {
      fileName: `Party-Ledger-${ledger.partyCode || 'Account'}`,
      companyName,
      title: `PARTY BALANCE LEDGER${effectiveSalesmanFilter ? ` — UNDER SALESMAN: ${effectiveSalesmanFilter}` : ''}`,
      subtitle: `Party: ${ledger.partyName} (${ledger.partyCode})${ledger.accountOn === 'fake' ? ` · Printed Settlement: ${ledger.settlementPartyName}` : ''} | Area: ${ledger.area} | Closing: ${currency} ${fmtMoney(ledger.closingBalance)}`,
      headers: ['Date', 'Voucher #', 'Type', 'Salesman', 'Particulars', 'Debit', 'Credit', 'Balance'],
      rows: filteredRows.map((r) => [
        r.date,
        r.voucherNo,
        r.txType,
        r.salesmanName,
        r.particulars.slice(0, 65),
        r.debit > 0 ? fmtMoney(r.debit) : '—',
        r.credit > 0 ? fmtMoney(r.credit) : '—',
        fmtMoney(r.runningBalance),
      ]),
      landscape: true,
    };
  };

  const handleExportPdf = () => {
    const params = buildPdfParams();
    if (params) exportRecoveryReportPdf(params);
  };

  const handleWhatsAppShare = () => {
    const params = buildPdfParams();
    if (!params || !ledger) return;
    const defaultPhone =
      (effectiveSalesmanFilter ? findRepPhone(effectiveSalesmanFilter) : '') ||
      findCustomerPhone(ledger.partyCode || ledger.partyName);
    openWhatsAppPdf({
      title: `Party Balance Ledger — ${ledger.partyName}`,
      suggestedRecipientName: ledger.partyName,
      suggestedPhone: defaultPhone,
      defaultMessage: `Assalam-o-Alaikum, ${ledger.partyName} (${ledger.partyCode}) ka Party Balance Ledger PDF attached hai.\nClosing Outstanding: ${currency} ${fmtMoney(ledger.closingBalance)}`,
      buildFile: () => createRecoveryReportPdfFile(params),
    });
  };

  const handleWhatsAppReminder = () => {
    const params = buildPdfParams();
    if (!params || !ledger) return;
    const targetCode = (ledger.partyCode || '').trim().toLowerCase();
    const targetName = (ledger.partyName || '').trim().toLowerCase();
    const overdueBills = unifiedInvoices
      .filter((inv) => {
        if (inv.outstandingAmount <= 0.01) return false;
        const lCode = (inv.ledgerCustCode || inv.custCode || '').trim().toLowerCase();
        const lName = (inv.ledgerCustName || inv.custName || '').trim().toLowerCase();
        return (targetCode && lCode === targetCode) || (targetName && lName === targetName);
      })
      .map((inv) => ({
        invoiceNumber: inv.invoiceNo,
        issueDate: inv.issueDate,
        dueAmount: inv.outstandingAmount,
        daysOverdue: Math.max(0, inv.overdueDays || 0),
      }));

    const reminderMsg = buildPaymentReminderMessage({
      companyName,
      partyName: ledger.partyName,
      partyCode: ledger.partyCode,
      totalBalance: ledger.closingBalance,
      overdueBills,
      asOfDate: new Date().toISOString().slice(0, 10),
      currency,
    });
    const defaultPhone =
      findCustomerPhone(ledger.partyCode || ledger.partyName) ||
      (effectiveSalesmanFilter ? findRepPhone(effectiveSalesmanFilter) : '');

    openWhatsAppPdf({
      title: `Payment Reminder — ${ledger.partyName}`,
      suggestedRecipientName: ledger.partyName,
      suggestedPhone: defaultPhone,
      defaultMessage: reminderMsg,
      buildFile: () => createRecoveryReportPdfFile(params),
    });
  };

  return (
    <div className="space-y-5">
      {ledgerNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg flex items-center justify-between gap-2">
          <span>{ledgerNotice}</span>
          <button
            type="button"
            onClick={() => setLedgerNotice(null)}
            className="text-emerald-700 hover:underline font-medium"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Header Controls & Mode Switch */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-slate-700" />
              <h2 className="text-lg font-bold text-slate-900">
                {ledgerMode === 'under_salesman'
                  ? 'Party Balance Ledger Under Salesman'
                  : 'Party Balance Ledger'}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete chronological account history (Opening, Sales, Receipts, Returns, Debit/Credit Notes, Adjustments & Closing Balance). Click any row to inspect original voucher.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setLedgerMode('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  ledgerMode === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Party Accounts
              </button>
              <button
                type="button"
                onClick={() => {
                  setLedgerMode('under_salesman');
                  if (!selectedSalesman && salesmanOptions[0]) {
                    setSelectedSalesman(salesmanOptions[0]);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  ledgerMode === 'under_salesman'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Under Salesman</span>
              </button>
            </div>

            {canWriteNotes && ledger && (
              <button
                type="button"
                onClick={() => handleOpenNoteModal('opening_balance')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Post Note / Opening / Return</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 pt-4">
          {ledgerMode === 'under_salesman' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Salesman (Strict Invoice Ownership)
              </label>
              <select
                value={selectedSalesman}
                onChange={(e) => {
                  setSelectedSalesman(e.target.value);
                  setSelectedPartyKey('');
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="">-- Select Salesman --</option>
                {salesmanOptions.map((sm) => (
                  <option key={sm} value={sm}>
                    {sm}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={ledgerMode === 'under_salesman' ? '' : 'lg:col-span-2'}>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Customer / Party Account ({visiblePartyOptions.length})
            </label>
            <select
              value={activePartyKey}
              onChange={(e) => setSelectedPartyKey(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              {visiblePartyOptions.length === 0 ? (
                <option value="">No parties available</option>
              ) : (
                visiblePartyOptions.map((p) => {
                  const val = p.custCode || p.company;
                  const dualTag =
                    p.accountOn === 'fake' && p.settlementPartyName
                      ? ` [Settle: ${p.settlementPartyName}]`
                      : '';
                  return (
                    <option key={p.id} value={val}>
                      {p.company} ({p.custCode || 'NO-CODE'}){dualTag}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Search Voucher / Remarks
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Inv #, Receipt #, note..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Under-Salesman Portfolio Overview Strip */}
      {ledgerMode === 'under_salesman' && selectedSalesman && (
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Assigned Parties Under {selectedSalesman}
              </h3>
              <p className="text-xs text-slate-500">
                Only invoices and receipts owned by {selectedSalesman} are included. Click any party row to view its ledger below.
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-medium text-slate-500">
                Total Salesman Outstanding
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {currency} {fmtMoney(salesmanTotalOutstanding)}
              </div>
            </div>
          </div>

          {salesmanPartySummary.length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
              No invoices assigned to {selectedSalesman} in this date range.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-56">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-y border-slate-200 text-[11px] font-semibold text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Party Name</th>
                    <th className="py-2 px-3">Area / City</th>
                    <th className="py-2 px-3 text-right">Invoices</th>
                    <th className="py-2 px-3 text-right">Sales</th>
                    <th className="py-2 px-3 text-right">Received</th>
                    <th className="py-2 px-3 text-right">Outstanding</th>
                    <th className="py-2 px-3 text-right">Overdue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {salesmanPartySummary.map((row) => {
                    const isSelected =
                      (row.custCode || row.custName).toLowerCase() === activePartyKey.toLowerCase();
                    return (
                      <tr
                        key={`${row.custCode}_${row.custName}`}
                        onClick={() => setSelectedPartyKey(row.custCode || row.custName)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <td className="py-2 px-3 font-mono">{row.custCode}</td>
                        <td className="py-2 px-3 font-medium">
                          {row.custName}
                        </td>
                        <td className="py-2 px-3">{row.area} · {row.city}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {row.unpaidCount}/{row.invoiceCount}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtMoney(row.totalSales)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtMoney(row.totalReceived)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-bold">
                          {fmtMoney(row.totalOutstanding)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtMoney(row.overdueAmount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Selected Party Summary & Ledger Table */}
      {ledger && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="text-xs font-mono text-slate-500">
                  Party Code: {ledger.partyCode || '—'} · Area: {ledger.area} · City: {ledger.city}
                </div>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">{ledger.partyName}</h3>
                {ledger.accountOn === 'fake' && (
                  <div className="text-xs text-amber-800 mt-0.5">
                    Account On: Fake · All invoice balances &amp; receipts are posted in{' '}
                    <strong>{ledger.settlementPartyName}</strong>&apos;s ledger (sales remain under {ledger.partyName}).
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 mr-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCancelled}
                    onChange={(e) => setShowCancelled(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Show Cancelled</span>
                </label>

                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-slate-700" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleWhatsAppReminder}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Payment Reminder</span>
                </button>
                <button
                  type="button"
                  onClick={handleWhatsAppShare}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp PDF</span>
                </button>
              </div>
            </div>

            {/* 8 Key Ledger Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 pt-4">
              {[
                { label: 'Opening Bal', val: ledger.openingBalance },
                { label: 'Total Sales', val: ledger.totalSales },
                { label: 'Total Receipts', val: ledger.totalReceipts },
                { label: 'Returns', val: ledger.totalReturns },
                { label: 'Debit Notes', val: ledger.totalDebitNotes },
                { label: 'Credit Notes', val: ledger.totalCreditNotes },
                { label: 'Adjustments', val: ledger.totalAdjustments },
                { label: 'Closing Bal', val: ledger.closingBalance, bold: true },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className={`p-3 rounded-lg border ${
                    kpi.bold ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className={`text-[11px] font-medium ${kpi.bold ? 'text-slate-300' : 'text-slate-500'}`}>
                    {kpi.label}
                  </div>
                  <div className={`text-sm font-bold font-mono tabular-nums mt-1 ${kpi.bold ? 'text-white' : 'text-slate-900'}`}>
                    {currency} {fmtMoney(kpi.val)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Chronological Ledger Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                <span>Chronological Account Statement ({filteredRows.length} entries)</span>
              </div>
              {loadingPreview && (
                <span className="text-xs text-slate-500">Opening original voucher...</span>
              )}
            </div>

            {filteredRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No ledger transactions found for this party and filter selection.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Voucher #</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Type</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Salesman</th>
                      <th className="py-2.5 px-3">Particulars & Printed Account</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Debit ({currency})</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Credit ({currency})</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Balance ({currency})</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Voucher</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredRows.map((row) => {
                      const isCancelled = row.status === 'cancelled';
                      return (
                        <tr
                          key={row.id}
                          onClick={() => void openOriginalVoucher(row)}
                          className={`transition-colors ${
                            row.sourceKind !== 'opening_bf' ? 'cursor-pointer hover:bg-slate-50' : ''
                          } ${isCancelled ? 'opacity-60 bg-red-50/40 line-through' : ''}`}
                        >
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-600">
                            {row.date}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap text-slate-900">
                            {row.voucherNo}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-slate-700 font-medium">
                            {row.txType}
                            {isCancelled && (
                              <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-semibold bg-red-100 text-red-800 rounded">
                                CANCELLED
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                            {row.salesmanName}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 max-w-md">
                            <div>{row.particulars}</div>
                            {row.accountOn === 'fake' && (
                              <div className="text-[11px] text-amber-800">
                                Settlement Account: {row.settlementPartyName}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                            {row.debit > 0 ? fmtMoney(row.debit) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                            {row.credit > 0 ? fmtMoney(row.credit) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            {fmtMoney(row.runningBalance)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {row.sourceKind !== 'opening_bf' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void openOriginalVoucher(row);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 rounded"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Open</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Post Opening Balance / Sales Return / Debit Note / Credit Note / Adjustment Modal */}
      {noteModalOpen && ledger && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Post Party Ledger Entry</h3>
                <p className="text-xs text-slate-500">
                  {ledger.partyName} ({ledger.partyCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNoteModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitNote} className="p-5 space-y-4">
              {noteError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {noteError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Entry Type</label>
                  <select
                    value={noteType}
                    onChange={(e) => {
                      const next = e.target.value as PartyLedgerNoteType;
                      setNoteType(next);
                      setNoteDirection(
                        next === 'opening_balance' || next === 'debit_note' ? 'debit' : 'credit'
                      );
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="opening_balance">Opening Balance</option>
                    <option value="sales_return">Sales Return</option>
                    <option value="debit_note">Debit Note</option>
                    <option value="credit_note">Credit Note</option>
                    <option value="adjustment">Adjustment</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Accounting Effect
                  </label>
                  <select
                    value={noteDirection}
                    onChange={(e) => setNoteDirection(e.target.value as 'debit' | 'credit')}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="debit">Debit (Increases Receivable)</option>
                    <option value="credit">Credit (Reduces Receivable)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={noteDate}
                    onChange={(e) => setNoteDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Voucher No</label>
                  <input
                    type="text"
                    required
                    value={noteVoucherNo}
                    onChange={(e) => setNoteVoucherNo(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Amount ({currency})
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={noteAmount}
                    onChange={(e) => setNoteAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Linked Invoice # (Optional)
                  </label>
                  <input
                    type="text"
                    value={noteInvoiceNo}
                    onChange={(e) => setNoteInvoiceNo(e.target.value)}
                    placeholder="e.g. 1001"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Salesman Ownership (Optional)
                </label>
                <select
                  value={noteSalesman}
                  onChange={(e) => setNoteSalesman(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                >
                  <option value="">-- Direct / Party Level --</option>
                  {salesmanOptions.map((sm) => (
                    <option key={sm} value={sm}>
                      {sm}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={noteRemarks}
                  onChange={(e) => setNoteRemarks(e.target.value)}
                  placeholder="Reason / batch return / adjustment detail"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setNoteModalOpen(false)}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={noteBusy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                >
                  {noteBusy ? 'Posting...' : 'Post Ledger Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Original Voucher Inspection Modal */}
      {voucherPreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-slate-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  {voucherPreview.kind === 'recovery_voucher' && `Recovery Voucher ${voucherPreview.voucher.voucherNo}`}
                  {voucherPreview.kind === 'dist_invoice' && `Distribution Invoice #${voucherPreview.invoiceNo}`}
                  {voucherPreview.kind === 'manual_invoice' && `ERP Invoice ${voucherPreview.invoice.invoiceNumber}`}
                  {voucherPreview.kind === 'ledger_note' && `Ledger Note ${voucherPreview.note.voucherNo}`}
                  {voucherPreview.kind === 'cashbook' && `Cash Book Entry`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setVoucherPreview(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {voucherPreview.kind === 'recovery_voucher' && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div>
                      <div className="text-slate-500">Voucher Date</div>
                      <div className="font-mono font-semibold">{voucherPreview.voucher.voucherDate}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Salesman</div>
                      <div className="font-semibold">{voucherPreview.voucher.salesmanName}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Account</div>
                      <div className="font-semibold">
                        {voucherPreview.voucher.accountType.toUpperCase()} — {voucherPreview.voucher.accountName}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Total Amount</div>
                      <div className="font-mono font-bold text-slate-900">
                        {currency} {fmtMoney(voucherPreview.voucher.totalAmount)}
                      </div>
                    </div>
                  </div>

                  <table className="w-full text-left border-collapse border border-slate-200">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Invoice #</th>
                        <th className="py-2 px-3">Party (Printed)</th>
                        <th className="py-2 px-3 text-right">Allocated</th>
                        <th className="py-2 px-3 text-right">Remaining</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {voucherPreview.voucher.allocations.map((a, i) => (
                        <tr key={`${a.invoiceKey}_${i}`}>
                          <td className="py-2 px-3 font-mono">{a.invoiceNo}</td>
                          <td className="py-2 px-3">
                            {a.accountOn === 'fake' ? a.settlementPartyName : a.custName}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            {fmtMoney(a.allocatedAmount)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{fmtMoney(a.remainingAfter)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="flex flex-wrap justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => exportRecoveryVoucherPdf(voucherPreview.voucher, companyName)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Voucher PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        openWhatsAppPdf({
                          title: `Voucher ${voucherPreview.voucher.voucherNo}`,
                          defaultMessage: `Receipt Voucher ${voucherPreview.voucher.voucherNo} (${currency} ${fmtMoney(voucherPreview.voucher.totalAmount)}) attached.`,
                          buildFile: () => createRecoveryVoucherPdfFile(voucherPreview.voucher, companyName),
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>WhatsApp PDF</span>
                    </button>
                  </div>
                </>
              )}

              {voucherPreview.kind === 'dist_invoice' && (
                <table className="w-full text-left border-collapse border border-slate-200">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Code</th>
                      <th className="py-2 px-3">Item Name</th>
                      <th className="py-2 px-3">Company</th>
                      <th className="py-2 px-3 text-right">Qty</th>
                      <th className="py-2 px-3 text-right">Bonus</th>
                      <th className="py-2 px-3 text-right">TP</th>
                      <th className="py-2 px-3 text-right">Net Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {voucherPreview.rows.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 px-3 font-mono">{r.prodCode}</td>
                        <td className="py-2 px-3">{r.prodName}</td>
                        <td className="py-2 px-3">{r.company || '—'}</td>
                        <td className="py-2 px-3 text-right font-mono">{r.unit}</td>
                        <td className="py-2 px-3 text-right font-mono">{r.bonus}</td>
                        <td className="py-2 px-3 text-right font-mono">{fmtMoney(r.tradePrice)}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">{fmtMoney(r.netValue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {voucherPreview.kind === 'manual_invoice' && (
                <table className="w-full text-left border-collapse border border-slate-200">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                    <tr>
                      <th className="py-2 px-3">SKU</th>
                      <th className="py-2 px-3">Item</th>
                      <th className="py-2 px-3 text-right">Qty</th>
                      <th className="py-2 px-3 text-right">Bonus</th>
                      <th className="py-2 px-3 text-right">Rate</th>
                      <th className="py-2 px-3 text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {voucherPreview.items.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2 px-3 font-mono">{it.sku}</td>
                        <td className="py-2 px-3">{it.productName}</td>
                        <td className="py-2 px-3 text-right font-mono">{it.quantity}</td>
                        <td className="py-2 px-3 text-right font-mono">{it.bonus || 0}</td>
                        <td className="py-2 px-3 text-right font-mono">{fmtMoney(it.unitPrice)}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">{fmtMoney(it.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {voucherPreview.kind === 'ledger_note' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
                    <div>
                      <div className="text-slate-500">Voucher #</div>
                      <div className="font-mono font-bold">{voucherPreview.note.voucherNo}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Date & Type</div>
                      <div className="font-semibold">
                        {voucherPreview.note.noteDate} · {voucherPreview.note.noteType.toUpperCase()}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Amount ({voucherPreview.note.direction.toUpperCase()})</div>
                      <div className="font-mono font-bold">
                        {currency} {fmtMoney(voucherPreview.note.amount)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Status</div>
                      <div className="font-semibold">{voucherPreview.note.status.toUpperCase()}</div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-slate-500">Remarks</div>
                      <div>{voucherPreview.note.remarks || '—'}</div>
                    </div>
                  </div>
                  {canCancelVoucher && voucherPreview.note.status === 'posted' && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={async () => {
                          await cancelPartyLedgerNote(actor, voucherPreview.note);
                          setVoucherPreview(null);
                          await onReload();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>Cancel Note (Admin)</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {voucherPreview.kind === 'cashbook' && (
                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
                  <div>
                    <div className="text-slate-500">Entry Date</div>
                    <div className="font-mono font-semibold">{voucherPreview.entry.entryDate}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Amount</div>
                    <div className="font-mono font-bold">
                      {currency} {fmtMoney(voucherPreview.entry.amount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Party</div>
                    <div className="font-semibold">{voucherPreview.entry.partyName}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Notes</div>
                    <div>{voucherPreview.entry.notes || '—'}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
