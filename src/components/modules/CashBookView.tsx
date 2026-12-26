import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Banknote,
  BookOpen,
  Building2,
  Calculator,
  Clock,
  Download,
  FileText,
  Lock,
  MessageCircle,
  Plus,
  Printer,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  AccountOnMode,
  BankAccount,
  CashBookCategory,
  CashBookEntry,
  Customer,
  DailyCashClosing,
  DistributionSale,
  PaymentMethod,
  PRINCIPAL_COMPANIES,
  UserRole,
  Vendor,
} from '../../types/erp';
import { buildBankBalanceMap, formatBankLabel } from '../../lib/bankLedgerEngine';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveCashBookParties,
} from '../../lib/dualAccount';
import {
  ActorContext,
  createCashBookEntry,
  deleteCashBookEntry,
  fetchDailyCashClosings,
  reopenDailyCashClosing,
  saveDailyCashClosing,
} from '../../lib/erpService';
import {
  checkPeriodLock,
  computeCashVariance,
  computeDailyCashSummary,
  computeDenominationTotal,
  isDateClosedByDailyClosing,
  parseDenominationJson,
  PKR_DENOMINATIONS,
  serializeDenominationCounts,
  type DenominationCounts,
} from '../../lib/accountingControlsEngine';
import {
  buildCashBookDetailLines,
  buildCashBookLedger,
  formatCashBookDisplayDate,
} from '../../lib/cashBookLedgerEngine';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';

interface CashBookViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  customers?: Customer[];
  vendors?: Vendor[];
  banks?: BankAccount[];
  distributionSales?: DistributionSale[];
  entries: CashBookEntry[];
  periodLockDate?: string;
  onReload: () => Promise<void>;
  onOpenBanks?: () => void;
}

const CATEGORIES: CashBookCategory[] = [
  'Opening Balance',
  'Customer Receipt',
  'Doctor Investment',
  'Supplier Payment',
  'Operating Expense',
  'Staff Advance',
  'Other',
];

function fmtWhole(n: number): string {
  return Math.round(n || 0).toLocaleString('en-US');
}

export function CashBookView({
  role,
  actor,
  companyName,
  companies,
  customers = [],
  vendors = [],
  banks = [],
  distributionSales = [],
  entries,
  periodLockDate,
  onReload,
  onOpenBanks,
}: CashBookViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canManage = rbac.canManageCashBook(role);
  const canOverrideSettlement = rbac.canChangeInvoiceSettlementAccount(role);
  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, distributionSales),
    [customers, distributionSales]
  );

  const companyOptions = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    entries.forEach((e) => {
      if (e.company && e.company.toUpperCase() !== 'GENERAL') set.add(e.company.toUpperCase());
    });
    return Array.from(set);
  }, [companies, entries]);

  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [showEntryForm, setShowEntryForm] = useState(false);

  // Filters & Date Range
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [typeFilter, setTypeFilter] = useState<'all' | 'in' | 'out' | 'doctor'>('all');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add Entry Form
  const [entryType, setEntryType] = useState<'in' | 'out'>('in');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [selectedBankId, setSelectedBankId] = useState('');
  const [chequeOrRefNo, setChequeOrRefNo] = useState('');
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<CashBookCategory>('Customer Receipt');
  const [selectedOriginalPartyId, setSelectedOriginalPartyId] = useState('');
  const [entryAccountOn, setEntryAccountOn] = useState<AccountOnMode>('normal');
  const [settlementPartyId, setSettlementPartyId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [company, setCompany] = useState('General');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Daily Cash Closing & Note Denomination Counter
  const [showClosingPanel, setShowClosingPanel] = useState(false);
  const [closingDate, setClosingDate] = useState(new Date().toISOString().slice(0, 10));
  const [closings, setClosings] = useState<DailyCashClosing[]>([]);
  const [denomCounts, setDenomCounts] = useState<DenominationCounts>({});
  const [closingNotes, setClosingNotes] = useState('');
  const [closingBusy, setClosingBusy] = useState(false);

  const loadClosings = async () => {
    try {
      const list = await fetchDailyCashClosings();
      setClosings(list);
    } catch {
      // Offline / permission fallback keeps existing local list
    }
  };

  useEffect(() => {
    loadClosings();
  }, []);

  const closedDateSet = useMemo(
    () => new Set(closings.filter((c) => c.status === 'closed').map((c) => c.closingDate)),
    [closings]
  );

  const selectedClosingRecord = useMemo(
    () => closings.find((c) => c.closingDate === closingDate) || null,
    [closings, closingDate]
  );

  useEffect(() => {
    if (selectedClosingRecord) {
      setDenomCounts(parseDenominationJson(selectedClosingRecord.denominations));
      setClosingNotes(selectedClosingRecord.notes || '');
    } else {
      setDenomCounts({});
      setClosingNotes('');
    }
  }, [selectedClosingRecord]);

  const dailySummary = useMemo(
    () => computeDailyCashSummary(entries, closingDate),
    [entries, closingDate]
  );
  const countedCashTotal = useMemo(() => computeDenominationTotal(denomCounts), [denomCounts]);
  const cashVariance = useMemo(
    () => computeCashVariance(countedCashTotal, dailySummary.expectedClosingCash),
    [countedCashTotal, dailySummary.expectedClosingCash]
  );

  const activeBanks = useMemo(() => banks.filter((b) => b.status === 'active'), [banks]);
  const bankBalanceMap = useMemo(() => buildBankBalanceMap(banks, entries), [banks, entries]);

  useUnsavedWorkGuard(
    'cashbook_view',
    'Cash Book Entry Form',
    Boolean(partyName.trim() || amount.trim() || notes.trim())
  );

  const summary = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    let doctorLess = 0;
    entries.forEach((e) => {
      if (e.type === 'in') {
        totalIn += e.amount;
      } else {
        totalOut += e.amount;
        if (e.category === 'Doctor Investment' || e.linkedInvestmentId) {
          doctorLess += e.amount;
        }
      }
    });
    return { totalIn, totalOut, doctorLess, netBalance: totalIn - totalOut };
  }, [entries]);

  // Build chronological time-ordered ledger with exact Opening Balance roll-forward
  const ledger = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const resolvedMap = new Map<string, ReturnType<typeof resolveCashBookParties>>();
    const getResolved = (e: CashBookEntry) => {
      let r = resolvedMap.get(e.id);
      if (!r) {
        r = resolveCashBookParties(e, unifiedParties);
        resolvedMap.set(e.id, r);
      }
      return r;
    };

    const result = buildCashBookLedger(
      entries,
      { dateFrom, dateTo, sortOrder },
      (e) => {
        if (typeFilter === 'in' && e.type !== 'in') return false;
        if (typeFilter === 'out' && e.type !== 'out') return false;
        if (typeFilter === 'doctor' && e.category !== 'Doctor Investment' && !e.linkedInvestmentId) {
          return false;
        }
        if (companyFilter !== 'ALL') {
          const rowComp = (e.company || 'General').toUpperCase();
          if (!rowComp.includes(companyFilter)) return false;
        }
        const resolved = getResolved(e);
        if (
          !matchesPartyFilter(
            {
              originalCode: resolved.originalPartyCode,
              originalName: resolved.originalPartyName,
              settlementCode: resolved.settlementPartyCode,
              settlementName: resolved.settlementPartyName,
              accountOn: resolved.accountOn,
            },
            {
              accountOnFilter,
              originalQuery: originalPartyFilter,
              settlementQuery: settlementPartyFilter,
            }
          )
        ) {
          return false;
        }
        if (q) {
          const hay = `${e.partyName} ${resolved.originalPartyName} ${resolved.settlementPartyName} ${e.category} ${e.bankName || ''} ${e.chequeOrRefNo || ''} ${e.company || ''} ${e.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }
    );

    return {
      ...result,
      rows: result.rows.map((row) => {
        const resolved = getResolved(row.entry);
        const detail = buildCashBookDetailLines(
          row.entry,
          resolved.settlementPartyName,
          resolved.originalPartyName,
          resolved.isFake
        );
        return { ...row, resolvedParties: resolved, detail };
      }),
    };
  }, [
    entries,
    unifiedParties,
    dateFrom,
    dateTo,
    sortOrder,
    typeFilter,
    companyFilter,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    searchTerm,
  ]);

  const handleSelectErpParty = (partyId: string) => {
    setSelectedOriginalPartyId(partyId);
    const chosenVendor = vendors.find((v) => v.id === partyId);
    if (chosenVendor) {
      setPartyName(chosenVendor.company);
      if (chosenVendor.accountOn === 'fake' && chosenVendor.settlementPartyName) {
        setEntryAccountOn('fake');
        setSettlementPartyId(chosenVendor.settlementPartyId || '');
      } else {
        setEntryAccountOn('normal');
        setSettlementPartyId('');
      }
      return;
    }
    const chosen = unifiedParties.find((p) => p.id === partyId);
    if (!chosen) return;
    setPartyName(chosen.company);
    if (chosen.accountOn === 'fake' && chosen.settlementPartyName) {
      setEntryAccountOn('fake');
      setSettlementPartyId(chosen.settlementPartyId || '');
    } else {
      setEntryAccountOn('normal');
      setSettlementPartyId('');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const periodCheck = checkPeriodLock(entryDate, periodLockDate);
    if (!periodCheck.allowed) {
      setFeedback({ kind: 'error', text: periodCheck.reason || 'Accounting period is locked.' });
      return;
    }
    if (paymentMethod !== 'bank' && isDateClosedByDailyClosing(entryDate, closedDateSet)) {
      setFeedback({
        kind: 'error',
        text: `Daily Cash for ${entryDate} is closed & locked. Reopen Daily Cash Closing for ${entryDate} first to add cash entries.`,
      });
      return;
    }
    const num = Number(amount);
    const originalVendor = vendors.find((v) => v.id === selectedOriginalPartyId);
    const originalParty = unifiedParties.find((p) => p.id === selectedOriginalPartyId);
    const settlementParty =
      entryAccountOn === 'fake'
        ? unifiedParties.find((p) => p.id === settlementPartyId) ||
          vendors.find((v) => v.id === settlementPartyId)
        : undefined;

    if (entryAccountOn === 'fake' && !settlementParty) {
      setFeedback({
        kind: 'error',
        text: 'Select a Payment / Settlement Account when Account On = Fake.',
      });
      return;
    }

    const effectiveOriginalName = (
      partyName.trim() ||
      originalVendor?.company ||
      originalParty?.company ||
      ''
    ).trim();
    const effectiveSettlementName =
      entryAccountOn === 'fake' && settlementParty ? settlementParty.company : effectiveOriginalName;

    if (!effectiveSettlementName || !Number.isFinite(num) || num <= 0) {
      setFeedback({ kind: 'error', text: 'Enter a valid party/reference name and positive PKR amount.' });
      return;
    }

    const selectedBank = paymentMethod === 'bank' ? banks.find((b) => b.id === selectedBankId) : undefined;
    if (paymentMethod === 'bank' && !selectedBank) {
      setFeedback({
        kind: 'error',
        text:
          activeBanks.length === 0
            ? 'No active bank account found. Add a bank from Banks & Ledgers first.'
            : 'Please select a Bank Account for Bank Transfer / Deposit.',
      });
      return;
    }

    setSaving(true);
    try {
      const origId = originalVendor?.id || originalParty?.id;
      const origCode = originalVendor ? 'VENDOR' : originalParty?.custCode;
      const settleCode =
        settlementParty && 'custCode' in settlementParty
          ? settlementParty.custCode
          : settlementParty
          ? 'VENDOR'
          : undefined;
      await createCashBookEntry(actor, {
        entryDate,
        type: entryType,
        category,
        partyName: effectiveSettlementName,
        company,
        amount: num,
        paymentMethod,
        bankId: selectedBank?.id,
        bankName: selectedBank ? formatBankLabel(selectedBank) : undefined,
        chequeOrRefNo: paymentMethod === 'bank' ? chequeOrRefNo.trim() || undefined : undefined,
        accountOn: selectedOriginalPartyId || entryAccountOn === 'fake' ? entryAccountOn : undefined,
        originalPartyId: origId,
        originalPartyCode: origCode,
        originalPartyName: effectiveOriginalName,
        settlementPartyId: entryAccountOn === 'fake' ? settlementParty?.id : origId,
        settlementPartyCode: entryAccountOn === 'fake' ? settleCode : origCode,
        settlementPartyName: effectiveSettlementName,
        notes: notes.trim(),
      });
      setFeedback({
        kind: 'success',
        text:
          entryAccountOn === 'fake'
            ? `Recorded ${entryType === 'in' ? 'Cash In' : 'Cash Out'} of ${formatMoney(num, 'PKR')} settled to ${effectiveSettlementName} (Original: ${effectiveOriginalName}).`
            : `Recorded ${entryType === 'in' ? 'Cash In' : 'Cash Out'} of ${formatMoney(num, 'PKR')} for ${effectiveSettlementName}${selectedBank ? ` via ${selectedBank.bankName}` : ' via Cash'}.`,
      });
      setSelectedOriginalPartyId('');
      setEntryAccountOn('normal');
      setSettlementPartyId('');
      setPartyName('');
      setAmount('');
      setChequeOrRefNo('');
      setNotes('');
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to record Cash Book entry.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (row: CashBookEntry) => {
    setFeedback(null);
    const periodCheck = checkPeriodLock(row.entryDate, periodLockDate);
    if (!periodCheck.allowed) {
      setFeedback({ kind: 'error', text: periodCheck.reason || 'Accounting period is locked.' });
      setConfirmDeleteId(null);
      return;
    }
    if (row.paymentMethod !== 'bank' && isDateClosedByDailyClosing(row.entryDate, closedDateSet)) {
      setFeedback({
        kind: 'error',
        text: `Daily Cash for ${row.entryDate} is closed & locked. Reopen it before deleting entries.`,
      });
      setConfirmDeleteId(null);
      return;
    }
    try {
      await deleteCashBookEntry(actor, row);
      setConfirmDeleteId(null);
      setFeedback({ kind: 'success', text: `Deleted Cash Book entry for ${row.partyName}.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete entry.' });
    }
  };

  const handleCloseDailyCash = async () => {
    if (!canManage) return;
    setFeedback(null);
    const periodCheck = checkPeriodLock(closingDate, periodLockDate);
    if (!periodCheck.allowed) {
      setFeedback({ kind: 'error', text: periodCheck.reason || 'Accounting period is locked.' });
      return;
    }
    setClosingBusy(true);
    try {
      await saveDailyCashClosing(actor, {
        closingDate,
        openingCash: dailySummary.openingCash,
        cashIn: dailySummary.cashIn,
        cashOut: dailySummary.cashOut,
        expectedClosingCash: dailySummary.expectedClosingCash,
        countedCash: countedCashTotal,
        variance: cashVariance.variance,
        denominations: serializeDenominationCounts(denomCounts),
        notes: closingNotes,
      });
      await loadClosings();
      setFeedback({
        kind: 'success',
        text: `Daily Cash closed & locked for ${closingDate} (Counted: ${formatMoney(countedCashTotal, 'PKR')}, Diff: ${formatMoney(cashVariance.variance, 'PKR')}).`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to close daily cash.' });
    } finally {
      setClosingBusy(false);
    }
  };

  const handleReopenDailyCash = async (closing: DailyCashClosing) => {
    if (!canManage) return;
    setFeedback(null);
    const periodCheck = checkPeriodLock(closing.closingDate, periodLockDate);
    if (!periodCheck.allowed) {
      setFeedback({ kind: 'error', text: periodCheck.reason || 'Accounting period is locked.' });
      return;
    }
    setClosingBusy(true);
    try {
      await reopenDailyCashClosing(actor, closing, closingNotes || 'Reopened by manager');
      await loadClosings();
      setFeedback({ kind: 'success', text: `Daily Cash for ${closing.closingDate} reopened for editing.` });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to reopen daily cash.' });
    } finally {
      setClosingBusy(false);
    }
  };

  const printedOnStr = formatCashBookDisplayDate(new Date().toISOString().slice(0, 10));
  const fromLabel = formatCashBookDisplayDate(ledger.effectiveFrom || dateFrom || '');
  const toLabel = formatCashBookDisplayDate(ledger.effectiveTo || dateTo || '');

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = ['S#', 'Date', 'Time', 'Detail', 'Mode', 'Receipts', 'Payments', 'Balance'];
    const exportRows: (string | number)[][] = [
      ['', fromLabel, '', 'Opening Balance', '', '', '', Math.round(ledger.openingBalance)],
    ];
    for (const r of ledger.rows) {
      exportRows.push([
        r.serialNo,
        r.displayDate,
        r.timeLabel,
        `${r.detail.title} — ${r.detail.subtitle}`,
        r.entry.paymentMethod === 'bank' ? 'Bank' : 'Cash',
        r.entry.type === 'in' ? Math.round(r.entry.amount) : 0,
        r.entry.type === 'out' ? Math.round(r.entry.amount) : 0,
        Math.round(r.runningBalance),
      ]);
    }
    exportRows.push([
      '',
      '',
      '',
      'TOTAL / CLOSING BALANCE',
      '',
      Math.round(ledger.totalReceipts),
      Math.round(ledger.totalPayments),
      Math.round(ledger.closingBalance),
    ]);

    const file = `cash_book_${ledger.effectiveFrom || 'all'}_${ledger.effectiveTo || 'all'}`;
    const reportTitle = 'CASH BOOK';
    const subtitle = `From: ${fromLabel} To: ${toLabel} · Printed On: ${printedOnStr} · Closing Balance: ${formatMoney(ledger.closingBalance, 'PKR')}`;
    if (kind === 'excel') exportReportToExcel(file, 'Cash Book', headers, exportRows);
    else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, reportTitle, subtitle, headers, exportRows);
    } else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, exportRows),
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip (hidden on print) */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 print:hidden">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Opening Balance</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(ledger.openingBalance, 'PKR')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Brought forward before {fromLabel}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Receipts (Cash In)</div>
          <div className="mt-1 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
            {formatMoney(ledger.totalReceipts, 'PKR')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">All-time In: {formatMoney(summary.totalIn, 'PKR')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Payments (Cash Out)</div>
          <div className="mt-1 font-mono text-xl font-semibold text-rose-700 tabular-nums">
            {formatMoney(ledger.totalPayments, 'PKR')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Dr. Inv. Less: {formatMoney(summary.doctorLess, 'PKR')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Closing Balance</div>
          <div
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              ledger.closingBalance >= 0 ? 'text-slate-900' : 'text-rose-700'
            }`}
          >
            {formatMoney(ledger.closingBalance, 'PKR')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{ledger.rows.length} entries in range</div>
        </div>
      </section>

      {/* Action Bar (hidden on print) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {periodLockDate && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900">
              <Lock className="w-3.5 h-3.5" />
              Period Locked through {periodLockDate}
            </span>
          )}
          {closedDateSet.has(entryDate) && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-300 text-xs font-semibold text-rose-800">
              <Lock className="w-3.5 h-3.5" />
              Cash Closed for {entryDate}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <button
              type="button"
              onClick={() => setShowEntryForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
            >
              {showEntryForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showEntryForm ? 'Hide Entry Form' : 'New Cash / Bank Entry'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowClosingPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              showClosingPanel
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>{showClosingPanel ? 'Hide Daily Closing' : 'Daily Cash Closing'}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm print:hidden ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Collapsible New Entry Form */}
      {canManage && showEntryForm && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 print:hidden">
          <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-slate-700" />
              <span>Post Cash Book Entry (Timestamp Recorded Automatically)</span>
            </h3>
            <button
              type="button"
              onClick={() => setShowEntryForm(false)}
              className="p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600">Type</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEntryType('in');
                    setCategory('Customer Receipt');
                  }}
                  className={`py-2 text-xs font-semibold rounded-lg border ${
                    entryType === 'in'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Receipt (+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryType('out');
                    setCategory('Operating Expense');
                  }}
                  className={`py-2 text-xs font-semibold rounded-lg border ${
                    entryType === 'out'
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Payment (-)
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600">Mode</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentMethod('cash');
                    setSelectedBankId('');
                    setChequeOrRefNo('');
                  }}
                  className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-semibold rounded-lg border ${
                    paymentMethod === 'cash'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  <Banknote className="w-3.5 h-3.5" />
                  Cash
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('bank')}
                  className={`inline-flex items-center justify-center gap-1 py-2 text-xs font-semibold rounded-lg border ${
                    paymentMethod === 'bank'
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  Bank
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Entry Date</label>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CashBookCategory)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {paymentMethod === 'bank' && (
              <>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-blue-900">Bank Account *</label>
                    {onOpenBanks && (
                      <button type="button" onClick={onOpenBanks} className="text-[11px] font-semibold text-blue-700 hover:underline">
                        + Manage
                      </button>
                    )}
                  </div>
                  <select
                    required
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-blue-300 rounded-lg"
                  >
                    <option value="">-- Choose Bank --</option>
                    {activeBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {formatBankLabel(b)} ({formatMoney(bankBalanceMap.get(b.id) ?? b.openingBalance, 'PKR')})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-blue-900 mb-1">Ref / Cheque / MCP #</label>
                  <input
                    type="text"
                    value={chequeOrRefNo}
                    onChange={(e) => setChequeOrRefNo(e.target.value)}
                    placeholder="e.g. MCP# 50079"
                    className="w-full px-3 py-2 text-xs font-mono border border-blue-200 rounded-lg"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Company</label>
              <select
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="General">General</option>
                {companyOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pick Party / Vendor</label>
              <select
                value={selectedOriginalPartyId}
                onChange={(e) => handleSelectErpParty(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="">-- Manual / Free-Text --</option>
                {vendors.length > 0 && (
                  <optgroup label={`Suppliers (${vendors.length})`}>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        [VENDOR] {v.company}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label={`Customers (${unifiedParties.length})`}>
                  {unifiedParties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.custCode ? `[${p.custCode}] ` : ''}
                      {p.company}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Party / Title *</label>
              <input
                type="text"
                required
                value={partyName}
                onChange={(e) => setPartyName(e.target.value)}
                placeholder="e.g. REHMAN MEDICOSE"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Amount (PKR) *</label>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="50000"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Account On</label>
              <select
                value={entryAccountOn}
                disabled={!canOverrideSettlement}
                onChange={(e) => {
                  const mode = e.target.value as AccountOnMode;
                  setEntryAccountOn(mode);
                  if (mode === 'normal') setSettlementPartyId('');
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
              >
                <option value="normal">Normal</option>
                <option value="fake">Fake (Dual Account)</option>
              </select>
            </div>

            {entryAccountOn === 'fake' && (
              <div>
                <label className="block text-[11px] font-semibold text-amber-900 mb-1">Settlement Party *</label>
                <select
                  required
                  value={settlementPartyId}
                  disabled={!canOverrideSettlement}
                  onChange={(e) => setSettlementPartyId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg"
                >
                  <option value="">-- Select Settlement --</option>
                  {unifiedParties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.custCode ? `[${p.custCode}] ` : ''}
                      {p.company}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={entryAccountOn === 'fake' ? 'lg:col-span-2' : 'md:col-span-2'}>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Detail / Voucher Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Cash received from sale invoice# 41832"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Entry'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Daily Cash Closing Panel */}
      {showClosingPanel && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Calculator className="w-4 h-4 text-emerald-700" />
                Daily Cash Closing / Roznamcha Note Counter
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Physical drawer cash count (Bank entries excluded). Closing locks cash entries for the selected date.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={closingDate}
                onChange={(e) => setClosingDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
              />
              {selectedClosingRecord?.status === 'closed' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">
                  <Lock className="w-3 h-3" /> CLOSED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                  <Unlock className="w-3 h-3" /> OPEN
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">Opening Cash</div>
              <div className="mt-1 font-mono text-sm font-bold text-slate-900">
                {formatMoney(dailySummary.openingCash, 'PKR')}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">+ Today Cash In</div>
              <div className="mt-1 font-mono text-sm font-bold text-green-700">
                {formatMoney(dailySummary.cashIn, 'PKR')}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-slate-500">− Today Cash Out</div>
              <div className="mt-1 font-mono text-sm font-bold text-red-700">
                {formatMoney(dailySummary.cashOut, 'PKR')}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
              <div className="text-emerald-800 font-medium">Expected Drawer Cash</div>
              <div className="mt-1 font-mono text-sm font-bold text-emerald-950">
                {formatMoney(dailySummary.expectedClosingCash, 'PKR')}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {PKR_DENOMINATIONS.map((denom) => {
              const qty = Number(denomCounts[denom]) || 0;
              const locked = selectedClosingRecord?.status === 'closed';
              return (
                <div key={denom} className="rounded-lg border border-slate-200 p-2 bg-slate-50/60">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 mb-1">
                    <span>PKR {denom.toLocaleString()}</span>
                    <span className="font-mono text-slate-500">{(denom * qty).toLocaleString()}</span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    disabled={locked || !canManage}
                    value={qty === 0 ? '' : qty}
                    placeholder="0"
                    onChange={(e) => {
                      const nextVal = Math.max(0, Math.floor(Number(e.target.value) || 0));
                      setDenomCounts((prev) => ({ ...prev, [denom]: nextVal }));
                    }}
                    className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white disabled:bg-slate-100"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                Counted Total:{' '}
                <strong className="font-mono text-sm text-slate-900">
                  {formatMoney(countedCashTotal, 'PKR')}
                </strong>
              </div>
              <div
                className={`px-2.5 py-1 rounded border font-semibold ${
                  cashVariance.status === 'balanced'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : cashVariance.status === 'short'
                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                {cashVariance.status === 'balanced'
                  ? 'BALANCED (0)'
                  : cashVariance.status === 'short'
                  ? `SHORT: ${formatMoney(cashVariance.variance, 'PKR')}`
                  : `EXCESS: +${formatMoney(cashVariance.variance, 'PKR')}`}
              </div>
            </div>

            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  maxLength={200}
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Closing note / short reason (optional)"
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-56"
                />
                {selectedClosingRecord?.status === 'closed' ? (
                  <button
                    type="button"
                    disabled={closingBusy}
                    onClick={() => handleReopenDailyCash(selectedClosingRecord)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Reopen Day
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={closingBusy}
                    onClick={handleCloseDailyCash}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {closingBusy ? 'Closing...' : 'Close & Lock Day'}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Classic Full-Width Cash Book Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden print:border-0 print:rounded-none">
        {/* Filter Bar (hidden on print) */}
        <div className="p-4 border-b border-slate-200 space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-500 font-medium">From:</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-500 font-medium">To:</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const t = new Date().toISOString().slice(0, 10);
                  setDateFrom(t);
                  setDateTo(t);
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
              >
                Today
              </button>
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900"
                >
                  All Dates
                </button>
              )}
              <button
                type="button"
                onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-slate-800"
                title="Toggle chronological entry-time sorting"
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
                <span>{sortOrder === 'asc' ? 'Time: Oldest → Newest' : 'Time: Newest → Oldest'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                disabled={ledger.rows.length === 0 && ledger.openingBalance === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('excel')}
                disabled={ledger.rows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={ledger.rows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('whatsapp')}
                disabled={ledger.rows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search party, invoice#, bank, ref..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | 'in' | 'out' | 'doctor')}
              aria-label="Filter cash entry type"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="all">All Entries</option>
              <option value="in">Receipts Only</option>
              <option value="out">Payments Only</option>
              <option value="doctor">Doctor Investments Less</option>
            </select>
            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              aria-label="Filter cash book company"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Companies</option>
              {companyOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={accountOnFilter}
              onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
              aria-label="Filter dual account mode"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">Account On: All</option>
              <option value="normal">Normal Only</option>
              <option value="fake">Fake (Dual Account)</option>
            </select>
            <input
              type="text"
              value={originalPartyFilter}
              onChange={(e) => setOriginalPartyFilter(e.target.value)}
              placeholder="Original Party..."
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-36"
            />
            <input
              type="text"
              value={settlementPartyFilter}
              onChange={(e) => setSettlementPartyFilter(e.target.value)}
              placeholder="Settlement Party..."
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-36"
            />
          </div>
        </div>

        {/* Classic Printed Sheet Header */}
        <div className="px-4 pt-3 pb-2 bg-white text-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span>
              From: {fromLabel} &nbsp;&nbsp; To: {toLabel}
            </span>
            <span className="text-sm uppercase tracking-wider font-extrabold underline">
              CASH BOOK {companyName ? `— ${companyName}` : ''}
            </span>
            <span>
              Page No 1 of 1 &nbsp;&nbsp; Printed On: {printedOnStr}
            </span>
          </div>
        </div>

        {/* Classic Bordered Cash Book Table */}
        <div className="overflow-x-auto px-3 pb-4 print:px-0 print:pb-0">
          <table className="w-full border-collapse border border-slate-500 text-xs print:text-[10px]">
            <thead>
              <tr className="bg-slate-100 text-slate-900 font-bold uppercase text-[11px] print:text-[9.5px]">
                <th className="border border-slate-500 px-2 py-1.5 text-right w-12">S#</th>
                <th className="border border-slate-500 px-2 py-1.5 text-center w-32">DATE &amp; TIME</th>
                <th className="border border-slate-500 px-3 py-1.5 text-left">DETAIL</th>
                <th className="border border-slate-500 px-2.5 py-1.5 text-right w-28">RECEIPTS</th>
                <th className="border border-slate-500 px-2.5 py-1.5 text-right w-28">PAYMENTS</th>
                <th className="border border-slate-500 px-2.5 py-1.5 text-right w-32">BALANCE</th>
                {canManage && (
                  <th className="border border-slate-500 px-2 py-1.5 text-center w-16 print:hidden">DEL</th>
                )}
              </tr>
            </thead>
            <tbody>
              {/* Opening Balance Row */}
              <tr className="bg-slate-50/70 font-semibold text-slate-900">
                <td className="border border-slate-500 px-2 py-1.5 text-right" />
                <td className="border border-slate-500 px-2 py-1.5 text-center font-mono whitespace-nowrap">
                  {fromLabel}
                </td>
                <td className="border border-slate-500 px-3 py-1.5">Opening Balance</td>
                <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono" />
                <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono" />
                <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums font-bold">
                  {fmtWhole(ledger.openingBalance)}
                </td>
                {canManage && <td className="border border-slate-500 px-2 py-1.5 print:hidden" />}
              </tr>

              {ledger.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManage ? 7 : 6}
                    className="border border-slate-500 py-10 text-center text-sm text-slate-500"
                  >
                    No Cash Book transactions recorded for this filter.
                  </td>
                </tr>
              ) : (
                ledger.rows.map((row) => {
                  const e = row.entry;
                  return (
                    <tr key={e.id} className="hover:bg-slate-50/80 text-slate-900 align-top">
                      <td className="border border-slate-500 px-2 py-1.5 text-right font-mono tabular-nums font-medium">
                        {row.serialNo}
                      </td>
                      <td className="border border-slate-500 px-2 py-1.5 text-center font-mono whitespace-nowrap">
                        <div>{row.displayDate}</div>
                        <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-blue-800">
                          <Clock className="w-2.5 h-2.5 shrink-0 print:hidden" />
                          <span>{row.timeLabel}</span>
                        </div>
                      </td>
                      <td className="border border-slate-500 px-3 py-1.5">
                        <div className="font-bold underline text-slate-950 leading-snug">
                          {row.detail.title}
                        </div>
                        <div className="text-[11px] text-slate-700 leading-snug mt-0.5">
                          {row.detail.subtitle}
                        </div>
                      </td>
                      <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums font-medium text-emerald-900">
                        {e.type === 'in' ? fmtWhole(e.amount) : 0}
                      </td>
                      <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums font-medium text-rose-900">
                        {e.type === 'out' ? fmtWhole(e.amount) : 0}
                      </td>
                      <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums font-bold text-slate-950">
                        {fmtWhole(row.runningBalance)}
                      </td>
                      {canManage && (
                        <td className="border border-slate-500 px-2 py-1.5 text-center whitespace-nowrap print:hidden">
                          {e.linkedInvestmentId ? (
                            <span className="text-[10px] text-slate-400">Inv</span>
                          ) : confirmDeleteId === e.id ? (
                            <button
                              type="button"
                              onClick={() => handleDelete(e)}
                              className="px-1.5 py-0.5 text-[10px] font-semibold bg-red-600 text-white rounded"
                            >
                              OK
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(e.id)}
                              aria-label={`Delete cash entry for ${e.partyName}`}
                              className="p-1 text-slate-400 hover:text-red-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-bold text-slate-950">
                <td colSpan={3} className="border border-slate-500 px-3 py-1.5 text-right uppercase text-[11px]">
                  TOTAL / CLOSING BALANCE
                </td>
                <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums text-emerald-900">
                  {fmtWhole(ledger.totalReceipts)}
                </td>
                <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums text-rose-900">
                  {fmtWhole(ledger.totalPayments)}
                </td>
                <td className="border border-slate-500 px-2.5 py-1.5 text-right font-mono tabular-nums">
                  {fmtWhole(ledger.closingBalance)}
                </td>
                {canManage && <td className="border border-slate-500 px-2 py-1.5 print:hidden" />}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
