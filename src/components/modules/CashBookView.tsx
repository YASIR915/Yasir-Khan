import { useMemo, useState } from 'react';
import {
  Calculator,
  Banknote,
  BookOpen,
  Building2,
  Download,
  FileText,
  Lock,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  Unlock,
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
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { useEffect } from 'react';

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

  // Filters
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

  // Daily Cash Closing & Note Denomination Counter (#1)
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
    return {
      totalIn,
      totalOut,
      doctorLess,
      netBalance: totalIn - totalOut,
    };
  }, [entries]);

  // Compute running balance chronologically across all entries, then apply view filter
  const ledgerRows = useMemo(() => {
    const sorted = [...entries].sort((a, b) => (a.entryDate || '').localeCompare(b.entryDate || ''));
    let running = 0;
    const withBalance = sorted.map((e) => {
      running += e.type === 'in' ? e.amount : -e.amount;
      return {
        ...e,
        runningBalance: running,
        resolvedParties: resolveCashBookParties(e, unifiedParties),
      };
    });

    const q = searchTerm.trim().toLowerCase();
    return withBalance
      .filter((r) => {
        if (typeFilter === 'in' && r.type !== 'in') return false;
        if (typeFilter === 'out' && r.type !== 'out') return false;
        if (typeFilter === 'doctor' && r.category !== 'Doctor Investment' && !r.linkedInvestmentId) {
          return false;
        }
        if (companyFilter !== 'ALL') {
          const rowComp = (r.company || 'General').toUpperCase();
          if (!rowComp.includes(companyFilter)) return false;
        }
        if (
          !matchesPartyFilter(
            {
              originalCode: r.resolvedParties.originalPartyCode,
              originalName: r.resolvedParties.originalPartyName,
              settlementCode: r.resolvedParties.settlementPartyCode,
              settlementName: r.resolvedParties.settlementPartyName,
              accountOn: r.resolvedParties.accountOn,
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
          const hay = `${r.partyName} ${r.resolvedParties.originalPartyName} ${r.resolvedParties.settlementPartyName} ${r.category} ${r.bankName || ''} ${r.chequeOrRefNo || ''} ${r.company || ''} ${r.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .reverse();
  }, [entries, unifiedParties, typeFilter, companyFilter, accountOnFilter, originalPartyFilter, settlementPartyFilter, searchTerm]);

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
        text: activeBanks.length === 0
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

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Date',
      'Type',
      'Category',
      'Settlement / Payment Party',
      'Original Party (Sales)',
      'Account On',
      'Mode / Bank',
      'Company',
      'Cash In (PKR)',
      'Cash Out (PKR)',
      'Balance (PKR)',
      'Notes',
    ];
    const rows = [...ledgerRows].reverse().map((r) => [
      r.entryDate,
      r.type === 'in' ? 'Cash In' : 'Cash Out',
      r.category,
      r.resolvedParties.settlementPartyName,
      r.resolvedParties.originalPartyName,
      r.resolvedParties.isFake ? 'Fake' : 'Normal',
      r.paymentMethod === 'bank'
        ? `Bank${r.bankName ? `: ${r.bankName}` : ''}${r.chequeOrRefNo ? ` (Ref: ${r.chequeOrRefNo})` : ''}`
        : 'Cash',
      r.company || 'General',
      r.type === 'in' ? Math.round(r.amount) : 0,
      r.type === 'out' ? Math.round(r.amount) : 0,
      Math.round(r.runningBalance),
      r.notes || '—',
    ]);
    const file = `atlas_erp_cash_book_${new Date().toISOString().slice(0, 10)}`;
    const reportTitle = 'Cash Book Ledger & Dual Account Settlements (PKR)';
    const subtitle = `Net Balance: ${formatMoney(summary.netBalance, 'PKR')}`;
    if (kind === 'excel') exportReportToExcel(file, 'Cash Book', headers, rows);
    else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, reportTitle, subtitle, headers, rows);
    } else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, rows),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Cash In (PKR)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-green-700 tabular-nums">
            {formatMoney(summary.totalIn, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">Opening cash &amp; customer receipts</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Cash Out (PKR)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {formatMoney(summary.totalOut, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">Payments, expenses &amp; investments</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Doctor Investments Less</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatMoney(summary.doctorLess, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">Deducted via Investments &amp; Doctors</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Net Cash In Hand (Balance)</div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              summary.netBalance >= 0 ? 'text-slate-900' : 'text-red-700'
            }`}
          >
            {formatMoney(summary.netBalance, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">{entries.length} ledger transactions</div>
        </div>
      </section>

      {/* Period Lock Notice + Daily Cash Closing Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
        <button
          type="button"
          onClick={() => setShowClosingPanel((v) => !v)}
          className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
            showClosingPanel
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
          }`}
        >
          <Calculator className="w-4 h-4" />
          <span>{showClosingPanel ? 'Hide Daily Cash Closing' : 'Daily Cash Closing & Note Counter'}</span>
        </button>
      </div>

      {showClosingPanel && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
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

          {closings.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500 mb-1.5">Recent Closings</div>
              <div className="flex flex-wrap gap-2">
                {closings.slice(0, 7).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setClosingDate(c.closingDate)}
                    className={`px-2 py-1 text-[11px] font-mono rounded border ${
                      c.status === 'closed'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    {c.closingDate} · {c.status.toUpperCase()} ({Math.round(c.variance)})
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canManage && (
          <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="pb-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-slate-700" />
                <span>Post Cash Book Entry</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Record Cash In (opening / recovery) or Cash Out (expenses / payments).
              </p>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEntryType('in');
                    setCategory('Customer Receipt');
                  }}
                  className={`py-2 text-xs font-medium rounded-lg border transition-colors ${
                    entryType === 'in'
                      ? 'bg-green-700 text-white border-green-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Cash In (+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryType('out');
                    setCategory('Operating Expense');
                  }}
                  className={`py-2 text-xs font-medium rounded-lg border transition-colors ${
                    entryType === 'out'
                      ? 'bg-red-700 text-white border-red-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Cash Out (-)
                </button>
              </div>

              {/* Payment Mode: Cash vs Bank */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mode (Cash / Bank)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('cash');
                      setSelectedBankId('');
                      setChequeOrRefNo('');
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      paymentMethod === 'cash'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>Cash</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('bank')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      paymentMethod === 'bank'
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Bank</span>
                  </button>
                </div>
              </div>

              {paymentMethod === 'bank' && (
                <div className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-blue-900">
                      Select Bank Account *
                    </label>
                    {onOpenBanks && (
                      <button
                        type="button"
                        onClick={onOpenBanks}
                        className="text-[11px] font-semibold text-blue-700 hover:underline"
                      >
                        + Manage Banks
                      </button>
                    )}
                  </div>
                  {activeBanks.length > 0 ? (
                    <select
                      required
                      value={selectedBankId}
                      onChange={(e) => setSelectedBankId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-blue-300 rounded-lg text-slate-900"
                    >
                      <option value="">-- Choose Bank Account --</option>
                      {activeBanks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {formatBankLabel(b)} · Bal: {formatMoney(bankBalanceMap.get(b.id) ?? b.openingBalance, 'PKR')}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                      No active bank account yet. Click <strong>+ Manage Banks</strong> to add one.
                    </div>
                  )}
                  <input
                    type="text"
                    value={chequeOrRefNo}
                    onChange={(e) => setChequeOrRefNo(e.target.value)}
                    placeholder="Cheque / Deposit Slip / Ref # (optional)"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-blue-200 rounded-lg"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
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
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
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

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Select Company / ERP Party (Optional — Auto-fills Dual Account)
                </label>
                <select
                  value={selectedOriginalPartyId}
                  onChange={(e) => handleSelectErpParty(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">-- Manual / Free-Text Party Below --</option>
                  {vendors.length > 0 && (
                    <optgroup label={`Companies / Suppliers (${vendors.length})`}>
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          [COMPANY] {v.company}
                          {v.name && v.name !== v.company ? ` — ${v.name}` : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={`Customers / Parties (${unifiedParties.length})`}>
                    {unifiedParties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.custCode ? `[${p.custCode}] ` : ''}
                        {p.company}
                        {p.accountOn === 'fake' && p.settlementPartyName ? ` (Fake -> ${p.settlementPartyName})` : ''}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Original Party / Reference Description
                </label>
                <input
                  type="text"
                  required
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                  placeholder="e.g. Opening Cash or Party Recovery"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Account On</label>
                  <select
                    value={entryAccountOn}
                    disabled={!canOverrideSettlement}
                    onChange={(e) => {
                      const mode = e.target.value as AccountOnMode;
                      setEntryAccountOn(mode);
                      if (mode === 'normal') setSettlementPartyId('');
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                  >
                    <option value="normal">Normal (Post to Original Party)</option>
                    <option value="fake">Fake (Post Payment to Settlement Account)</option>
                  </select>
                </div>

                {entryAccountOn === 'fake' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-900 mb-1">
                      Payment / Settlement Account *
                    </label>
                    <select
                      required
                      value={settlementPartyId}
                      disabled={!canOverrideSettlement}
                      onChange={(e) => setSettlementPartyId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg disabled:bg-slate-100"
                    >
                      <option value="">-- Select Settlement Party --</option>
                      {unifiedParties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.custCode ? `[${p.custCode}] ` : ''}
                          {p.company}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount (PKR)</label>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Voucher / receipt reference"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Recording...' : 'Add to Cash Book'}</span>
              </button>
            </form>
          </section>
        )}

        <section
          className={`${
            canManage ? 'lg:col-span-8' : 'lg:col-span-12'
          } bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col`}
        >
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[200px] flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search party, category, notes..."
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
                <option value="in">Cash In Only</option>
                <option value="out">Cash Out Only</option>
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

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleExport('excel')}
                disabled={ledgerRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={ledgerRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('whatsapp')}
                disabled={ledgerRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>

          {ledgerRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No Cash Book transactions recorded yet. Add an Opening Balance or record a Doctor Investment to see automatic cash flow.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Settlement Party (Payment)</th>
                    <th className="py-3 px-4 font-medium">Original Party (Sales)</th>
                    <th className="py-3 px-4 font-medium">Company</th>
                    <th className="py-3 px-4 font-medium text-right">Cash In</th>
                    <th className="py-3 px-4 font-medium text-right">Cash Out</th>
                    <th className="py-3 px-4 font-medium text-right">Balance (PKR)</th>
                    {canManage && <th className="py-3 px-4 font-medium text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {ledgerRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {row.entryDate}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          {row.resolvedParties.settlementPartyName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                              row.paymentMethod === 'bank'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            {row.paymentMethod === 'bank' ? 'Bank' : 'Cash'}
                          </span>
                          {row.paymentMethod === 'bank' && row.bankName && (
                            <span className="font-medium text-blue-700">
                              {row.bankName}
                              {row.chequeOrRefNo ? ` · #${row.chequeOrRefNo}` : ''}
                            </span>
                          )}
                          <span>
                            {row.category}
                            {row.notes ? ` · ${row.notes}` : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {row.resolvedParties.isFake ? (
                          <div>
                            <div className="font-semibold text-amber-800">
                              {row.resolvedParties.originalPartyName}
                            </div>
                            <div className="text-[11px] text-slate-500">Account On: Fake</div>
                          </div>
                        ) : (
                          <span className="text-slate-600">{row.resolvedParties.originalPartyName}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">
                        {row.company || 'General'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-green-700 tabular-nums">
                        {row.type === 'in' ? formatMoney(row.amount, 'PKR') : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-red-700 tabular-nums">
                        {row.type === 'out' ? formatMoney(row.amount, 'PKR') : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {formatMoney(row.runningBalance, 'PKR')}
                      </td>
                      {canManage && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {row.linkedInvestmentId ? (
                            <span className="text-[11px] text-slate-400">Linked Inv.</span>
                          ) : confirmDeleteId === row.id ? (
                            <button
                              type="button"
                              onClick={() => handleDelete(row)}
                              className="px-2 py-0.5 text-xs font-medium bg-red-600 text-white rounded"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(row.id)}
                              aria-label={`Delete cash entry for ${row.partyName}`}
                              className="p-1 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
