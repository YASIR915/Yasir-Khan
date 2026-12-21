import React, { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  ArrowUpRight,
  Banknote,
  Building2,
  FileDown,
  FileSpreadsheet,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AccountOnMode,
  BankAccount,
  CashBookCategory,
  CashBookEntry,
  Customer,
  DistributionSale,
  OrgSettings,
  PaymentMethod,
  PurchaseOrder,
  UserRole,
  Vendor,
} from '../../types/erp';
import { PRINCIPAL_COMPANIES } from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import { buildUnifiedPartyList } from '../../lib/dualAccount';
import { buildBankBalanceMap, formatBankLabel } from '../../lib/bankLedgerEngine';
import { buildVendorLedger } from '../../lib/vendorLedgerEngine';
import {
  type ActorContext,
  createCashBookEntry,
  deleteCashBookEntry,
} from '../../lib/erpService';

interface PaymentOutViewProps {
  role: UserRole;
  actor: ActorContext;
  settings: OrgSettings;
  companies?: string[];
  vendors: Vendor[];
  purchaseOrders: PurchaseOrder[];
  banks: BankAccount[];
  customers?: Customer[];
  distributionSales?: DistributionSale[];
  entries: CashBookEntry[];
  onReload: () => Promise<void>;
  onOpenBanks: () => void;
}

const OUT_CATEGORIES: CashBookCategory[] = [
  'Supplier Payment',
  'Operating Expense',
  'Doctor Investment',
  'Staff Advance',
  'Other',
];

export function PaymentOutView({
  role,
  actor,
  settings,
  companies,
  vendors,
  purchaseOrders,
  banks,
  customers = [],
  distributionSales = [],
  entries,
  onReload,
  onOpenBanks,
}: PaymentOutViewProps) {
  const canManage = rbac.canManageCashBook(role);
  const currency = settings.currency || 'PKR';

  // Form state (STRICTLY outgoing: type === 'out')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [selectedBankId, setSelectedBankId] = useState('');
  const [chequeOrRefNo, setChequeOrRefNo] = useState('');
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<CashBookCategory>('Supplier Payment');
  const [company, setCompany] = useState('General');
  const [partySearch, setPartySearch] = useState('');
  const [showPartyDropdown, setShowPartyDropdown] = useState(false);
  const [selectedPayeeKind, setSelectedPayeeKind] = useState<'vendor' | 'party' | 'manual'>('vendor');
  const [selectedPayeeId, setSelectedPayeeId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [entryAccountOn, setEntryAccountOn] = useState<AccountOnMode>('normal');
  const [settlementPartyId, setSettlementPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'cash' | 'bank'>('all');
  const [bankFilter, setBankFilter] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | CashBookCategory>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

  const activeBanks = useMemo(
    () => banks.filter((b) => b.status === 'active'),
    [banks]
  );

  const bankBalanceMap = useMemo(
    () => buildBankBalanceMap(banks, entries),
    [banks, entries]
  );

  const vendorPayableMap = useMemo(() => {
    const res = buildVendorLedger({
      vendors,
      purchaseOrders,
      cashBookEntries: entries,
    });
    const map = new Map<string, number>();
    for (const s of res.vendorSummaries) {
      map.set(s.vendorId, s.closingBalance);
    }
    return map;
  }, [vendors, purchaseOrders, entries]);

  // STRICTLY cash/bank OUT entries only
  const outEntries = useMemo(
    () => entries.filter((e) => e.type === 'out'),
    [entries]
  );

  const summary = useMemo(() => {
    let totalOut = 0;
    let cashOut = 0;
    let bankOut = 0;
    let supplierOut = 0;
    for (const e of outEntries) {
      totalOut += e.amount;
      if (e.paymentMethod === 'bank') bankOut += e.amount;
      else cashOut += e.amount;
      if (e.category === 'Supplier Payment') supplierOut += e.amount;
    }
    return { totalOut, cashOut, bankOut, supplierOut };
  }, [outEntries]);

  const filteredOutEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...outEntries]
      .sort((a, b) => (b.entryDate || '').localeCompare(a.entryDate || '') || b.id.localeCompare(a.id))
      .filter((e) => {
        if (modeFilter === 'cash' && e.paymentMethod === 'bank') return false;
        if (modeFilter === 'bank' && e.paymentMethod !== 'bank') return false;
        if (bankFilter && e.bankId !== bankFilter) return false;
        if (catFilter !== 'all' && e.category !== catFilter) return false;
        if (fromDate && e.entryDate < fromDate) return false;
        if (toDate && e.entryDate > toDate) return false;
        if (q) {
          const hay = `${e.partyName} ${e.originalPartyName || ''} ${e.category} ${e.bankName || ''} ${e.chequeOrRefNo || ''} ${e.company || ''} ${e.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [outEntries, modeFilter, bankFilter, catFilter, fromDate, toDate, search]);

  const payeeMatches = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    const matchedVendors = vendors
      .filter((v) => {
        if (!q) return true;
        return `${v.company} ${v.name || ''} ${v.phone || ''} ${v.category || ''}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 12);

    const matchedParties = unifiedParties
      .filter((p) => {
        if (!q) return false; // keep list vendor-first unless typing
        return `${p.custCode || ''} ${p.company} ${p.address || ''}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 8);

    return { matchedVendors, matchedParties };
  }, [vendors, unifiedParties, partySearch]);

  const selectedVendor =
    selectedPayeeKind === 'vendor' ? vendors.find((v) => v.id === selectedPayeeId) : undefined;
  const selectedParty =
    selectedPayeeKind === 'party' ? unifiedParties.find((p) => p.id === selectedPayeeId) : undefined;
  const selectedBank = banks.find((b) => b.id === selectedBankId);

  const handleSelectVendor = (v: Vendor) => {
    setSelectedPayeeKind('vendor');
    setSelectedPayeeId(v.id);
    setPartyName(v.company);
    setPartySearch(v.company);
    setCategory('Supplier Payment');
    if (v.accountOn === 'fake' && v.settlementPartyName) {
      setEntryAccountOn('fake');
      setSettlementPartyId(v.settlementPartyId || '');
    } else {
      setEntryAccountOn('normal');
      setSettlementPartyId('');
    }
    setShowPartyDropdown(false);
  };

  const handleSelectParty = (p: (typeof unifiedParties)[number]) => {
    setSelectedPayeeKind('party');
    setSelectedPayeeId(p.id);
    setPartyName(p.company);
    setPartySearch(p.company);
    if (p.accountOn === 'fake' && p.settlementPartyName) {
      setEntryAccountOn('fake');
      setSettlementPartyId(p.settlementPartyId || '');
    } else {
      setEntryAccountOn('normal');
      setSettlementPartyId('');
    }
    setShowPartyDropdown(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setFeedback({ kind: 'error', text: 'Enter a valid positive payment amount.' });
      return;
    }
    if (paymentMethod === 'bank' && !selectedBank) {
      setFeedback({
        kind: 'error',
        text: activeBanks.length === 0
          ? 'No active bank account found. Add a bank account from the Banks menu first.'
          : 'Please select a bank account for bank payment.',
      });
      return;
    }

    const effectiveOrigName = (partyName.trim() || partySearch.trim() || selectedVendor?.company || selectedParty?.company || '').trim();
    if (!effectiveOrigName) {
      setFeedback({ kind: 'error', text: 'Select a vendor / party or enter payee name.' });
      return;
    }

    const settleTarget =
      entryAccountOn === 'fake'
        ? unifiedParties.find((p) => p.id === settlementPartyId) ||
          vendors.find((v) => v.id === settlementPartyId)
        : undefined;
    if (entryAccountOn === 'fake' && !settleTarget) {
      setFeedback({ kind: 'error', text: 'Select a Settlement Account for Dual Account mode.' });
      return;
    }

    const effectiveSettlementName =
      entryAccountOn === 'fake' && settleTarget ? settleTarget.company : effectiveOrigName;

    setSaving(true);
    try {
      await createCashBookEntry(actor, {
        entryDate,
        type: 'out',
        category,
        partyName: effectiveSettlementName,
        company,
        amount: num,
        paymentMethod,
        bankId: paymentMethod === 'bank' ? selectedBank?.id : undefined,
        bankName: paymentMethod === 'bank' && selectedBank ? formatBankLabel(selectedBank) : undefined,
        chequeOrRefNo: paymentMethod === 'bank' ? chequeOrRefNo.trim() || undefined : undefined,
        accountOn: selectedPayeeId || entryAccountOn === 'fake' ? entryAccountOn : undefined,
        originalPartyId: selectedVendor?.id || selectedParty?.id,
        originalPartyCode: selectedVendor ? 'VENDOR' : selectedParty?.custCode,
        originalPartyName: effectiveOrigName,
        settlementPartyId: entryAccountOn === 'fake' ? settleTarget?.id : selectedVendor?.id || selectedParty?.id,
        settlementPartyCode:
          entryAccountOn === 'fake'
            ? settleTarget && 'custCode' in settleTarget
              ? settleTarget.custCode
              : 'VENDOR'
            : selectedVendor
            ? 'VENDOR'
            : selectedParty?.custCode,
        settlementPartyName: effectiveSettlementName,
        notes: notes.trim(),
      });

      setFeedback({
        kind: 'success',
        text: `Payment Out of ${formatMoney(num, currency)} recorded to ${effectiveSettlementName} via ${
          paymentMethod === 'bank' && selectedBank ? selectedBank.bankName : 'Cash'
        }.`,
      });
      setAmount('');
      setChequeOrRefNo('');
      setNotes('');
      setPartySearch('');
      setPartyName('');
      setSelectedPayeeId('');
      setSelectedPayeeKind('vendor');
      setEntryAccountOn('normal');
      setSettlementPartyId('');
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save Payment Out entry.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: CashBookEntry) => {
    setFeedback(null);
    try {
      await deleteCashBookEntry(actor, entry);
      setConfirmDeleteId(null);
      setFeedback({ kind: 'success', text: `Deleted payment to ${entry.partyName}.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to delete payment.' });
    }
  };

  const handleExportExcel = () => {
    const rows = filteredOutEntries.map((r) => ({
      Date: r.entryDate,
      Category: r.category,
      'Payee / Company': r.originalPartyName || r.partyName,
      'Paid Via': r.paymentMethod === 'bank' ? 'Bank' : 'Cash',
      Bank: r.bankName || '',
      'Cheque / Ref #': r.chequeOrRefNo || '',
      Company: r.company || 'General',
      'Amount Out': r.amount,
      Notes: r.notes || '',
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Payment Out');
    XLSX.writeFile(wb, `Payment_Out_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(15);
    doc.text(`${settings.companyName || 'ERP'} — Payment Out Report`, 14, 15);
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    const totalFiltered = filteredOutEntries.reduce((s, r) => s + r.amount, 0);
    doc.text(
      `Entries: ${filteredOutEntries.length}  |  Total Out: ${formatMoney(totalFiltered, currency)}  |  Mode: ${modeFilter.toUpperCase()}`,
      14,
      21
    );
    autoTable(doc, {
      startY: 26,
      head: [['Date', 'Category', 'Payee / Company', 'Mode', 'Bank', 'Cheque/Ref #', 'Amount Out', 'Notes']],
      body: filteredOutEntries.map((r) => [
        r.entryDate,
        r.category,
        r.originalPartyName || r.partyName,
        r.paymentMethod === 'bank' ? 'Bank' : 'Cash',
        r.bankName || '—',
        r.chequeOrRefNo || '—',
        r.amount.toFixed(2),
        (r.notes || '').slice(0, 32),
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [15, 23, 42] },
      columnStyles: { 6: { halign: 'right' } },
    });
    doc.save(`Payment_Out_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Payment Out</div>
          <div className="mt-1 text-xl font-bold font-mono text-red-700 tabular-nums">
            {formatMoney(summary.totalOut, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{outEntries.length} outgoing vouchers</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Paid via Cash</div>
          <div className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatMoney(summary.cashOut, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Cash in hand deductions</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Paid via Bank</div>
          <div className="mt-1 text-xl font-bold font-mono text-blue-700 tabular-nums">
            {formatMoney(summary.bankOut, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {activeBanks.length} active bank{activeBanks.length === 1 ? '' : 's'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Supplier Payments</div>
          <div className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatMoney(summary.supplierOut, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Auto-reflected in Company Ledger</div>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Payment Out Entry Form */}
        {canManage && (
          <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <div className="pb-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <ArrowUpRight className="w-4 h-4 text-red-600" />
                  <span>New Payment Out</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Sirf Cash / Bank Outgoing payments (Cash In hidden)
                </p>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide bg-red-50 text-red-700 border border-red-200 rounded">
                OUT ONLY
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {/* Payment Mode: Cash vs Bank */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Payment Mode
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
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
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
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Bank Transfer</span>
                  </button>
                </div>
              </div>

              {/* Bank Selector (shown when paymentMethod === 'bank') */}
              {paymentMethod === 'bank' && (
                <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-blue-900">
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
                      value={selectedBankId}
                      onChange={(e) => setSelectedBankId(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-blue-300 rounded-lg text-slate-900"
                    >
                      <option value="">-- Choose Bank Account --</option>
                      {activeBanks.map((b) => {
                        const bal = bankBalanceMap.get(b.id) ?? b.openingBalance;
                        return (
                          <option key={b.id} value={b.id}>
                            {formatBankLabel(b)} · Bal: {formatMoney(bal, currency)}
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                      No active bank accounts yet. Click <strong>+ Manage Banks</strong> above to add one.
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-medium text-blue-900 mb-1">
                      Cheque / Slip / Transfer Ref # (Optional)
                    </label>
                    <input
                      type="text"
                      value={chequeOrRefNo}
                      onChange={(e) => setChequeOrRefNo(e.target.value)}
                      placeholder="e.g. CHQ-44821 / IBFT-902"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-blue-200 rounded-lg"
                    />
                  </div>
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
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
                  <select
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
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
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {OUT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {/* Searchable Company / Party Picker */}
              <div className="relative">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Search Company / Payee *
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={partySearch}
                    onFocus={() => setShowPartyDropdown(true)}
                    onBlur={() => window.setTimeout(() => setShowPartyDropdown(false), 180)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPartySearch(val);
                      setPartyName(val);
                      setSelectedPayeeId('');
                      setSelectedPayeeKind('manual');
                      setShowPartyDropdown(true);
                    }}
                    placeholder="Type company name, contact, or payee..."
                    className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                {selectedVendor && (
                  <div className="mt-1 text-[11px] text-emerald-700 flex items-center justify-between">
                    <span>Selected Company: <strong>{selectedVendor.company}</strong></span>
                    <span className="font-mono font-semibold">
                      Bal: {formatMoney(vendorPayableMap.get(selectedVendor.id) ?? 0, currency)}
                    </span>
                  </div>
                )}

                {showPartyDropdown &&
                  (payeeMatches.matchedVendors.length > 0 || payeeMatches.matchedParties.length > 0) && (
                    <div className="absolute z-30 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-lg divide-y divide-slate-100">
                      {payeeMatches.matchedVendors.length > 0 && (
                        <div>
                          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide bg-slate-50 text-slate-500">
                            Companies / Suppliers ({payeeMatches.matchedVendors.length})
                          </div>
                          {payeeMatches.matchedVendors.map((v) => {
                            const bal = vendorPayableMap.get(v.id) ?? 0;
                            return (
                              <button
                                key={v.id}
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handleSelectVendor(v)}
                                className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 truncate">{v.company}</div>
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {v.name}{v.phone ? ` · ${v.phone}` : ''}
                                  </div>
                                </div>
                                <span
                                  className={`font-mono text-[10px] font-semibold shrink-0 ${
                                    bal > 0 ? 'text-red-700' : 'text-slate-500'
                                  }`}
                                >
                                  {bal > 0 ? formatMoney(bal, currency) : 'VENDOR'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {payeeMatches.matchedParties.length > 0 && (
                        <div>
                          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide bg-slate-50 text-slate-500">
                            Customers / Parties ({payeeMatches.matchedParties.length})
                          </div>
                          {payeeMatches.matchedParties.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleSelectParty(p)}
                              className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-medium text-slate-800 truncate">
                                {p.custCode ? `[${p.custCode}] ` : ''}{p.company}
                              </span>
                              <span className="text-[10px] text-slate-400 shrink-0">Party</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount ({currency}) *
                </label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="25000"
                  className="w-full px-3 py-2 text-sm font-mono font-semibold border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Remarks / Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="GRN / invoice ref / payment note"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {saving
                    ? 'Saving Payment...'
                    : `Record ${paymentMethod === 'bank' ? 'Bank' : 'Cash'} Payment Out`}
                </span>
              </button>
            </form>
          </section>
        )}

        {/* Payment Out Ledger Table */}
        <section className={`${canManage ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col`}>
          <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search vendor, bank, ref #..."
                  className="pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-52 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <select
                value={modeFilter}
                onChange={(e) => setModeFilter(e.target.value as 'all' | 'cash' | 'bank')}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="all">Mode: All</option>
                <option value="cash">Cash Only</option>
                <option value="bank">Bank Only</option>
              </select>
              <select
                value={bankFilter}
                onChange={(e) => setBankFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="">All Banks</option>
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName} — {b.accountTitle}
                  </option>
                ))}
              </select>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value as 'all' | CashBookCategory)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="all">All Categories</option>
                {OUT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredOutEntries.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={filteredOutEntries.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Payee / Company</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Mode / Bank</th>
                  <th className="py-2.5 px-3">Ref #</th>
                  <th className="py-2.5 px-3 text-right">Amount Out</th>
                  <th className="py-2.5 px-3">Notes</th>
                  {canManage && <th className="py-2.5 px-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredOutEntries.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {r.entryDate}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">
                        {r.originalPartyName || r.partyName}
                      </div>
                      {r.accountOn === 'fake' && r.settlementPartyName && (
                        <div className="text-[10px] text-amber-700">
                          Settled via: {r.settlementPartyName}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{r.category}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {r.paymentMethod === 'bank' ? (
                        <div>
                          <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded">
                            Bank
                          </span>
                          <div className="text-[11px] text-slate-600 mt-0.5 max-w-[170px] truncate" title={r.bankName}>
                            {r.bankName || 'Bank Account'}
                          </div>
                        </div>
                      ) : (
                        <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 rounded">
                          Cash
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {r.chequeOrRefNo || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-red-700 tabular-nums whitespace-nowrap">
                      {formatMoney(r.amount, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 max-w-[180px] truncate" title={r.notes}>
                      {r.notes || '—'}
                    </td>
                    {canManage && (
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {confirmDeleteId === r.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDelete(r)}
                              className="px-2 py-1 text-[10px] font-semibold bg-red-600 text-white rounded"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[10px] font-medium bg-slate-100 text-slate-700 rounded"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(r.id)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                            title="Delete payment"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {filteredOutEntries.length === 0 && (
                  <tr>
                    <td colSpan={canManage ? 8 : 7} className="py-12 text-center text-slate-500">
                      No outgoing payments found. Use the form on the left to record Cash or Bank Payment Out.
                    </td>
                  </tr>
                )}
              </tbody>
              {filteredOutEntries.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-300 font-semibold text-slate-900">
                    <td className="py-2.5 px-3" colSpan={5}>
                      Filtered Total ({filteredOutEntries.length} payments)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-red-700 tabular-nums">
                      {formatMoney(filteredOutEntries.reduce((s, r) => s + r.amount, 0), currency)}
                    </td>
                    <td colSpan={canManage ? 2 : 1} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
