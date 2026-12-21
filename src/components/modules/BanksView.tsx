import React, { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Edit3,
  FileDown,
  FileSpreadsheet,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { BankAccount, CashBookCategory, CashBookEntry, OrgSettings, UserRole } from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import { buildBankLedger, formatBankLabel } from '../../lib/bankLedgerEngine';
import { type ActorContext, createCashBookEntry, deleteBank, saveBank } from '../../lib/erpService';

interface BanksViewProps {
  role: UserRole;
  actor: ActorContext;
  settings: OrgSettings;
  banks: BankAccount[];
  cashBookEntries: CashBookEntry[];
  onReload: () => Promise<void>;
}

const EMPTY_FORM = {
  bankName: '',
  accountTitle: '',
  accountNumber: '',
  branchName: '',
  iban: '',
  openingBalance: 0,
  status: 'active' as 'active' | 'inactive',
  notes: '',
};

export function BanksView({
  role,
  actor,
  settings,
  banks,
  cashBookEntries,
  onReload,
}: BanksViewProps) {
  const canManage = rbac.canManageCashBook(role);
  const canDelete = rbac.canDeleteRecord(role);
  const currency = settings.currency || 'PKR';

  const [selectedBankId, setSelectedBankId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [editingBank, setEditingBank] = useState<BankAccount | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Deposit / Withdraw modal
  const [txModalMode, setTxModalMode] = useState<'in' | 'out' | null>(null);
  const [txBankId, setTxBankId] = useState('');
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txCategory, setTxCategory] = useState<CashBookCategory>('Other');
  const [txParty, setTxParty] = useState('');
  const [txRef, setTxRef] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txNotes, setTxNotes] = useState('');
  const [txSaving, setTxSaving] = useState(false);

  const activeBanks = useMemo(() => banks.filter((b) => b.status === 'active'), [banks]);

  const ledger = useMemo(
    () =>
      buildBankLedger({
        banks,
        cashBookEntries,
        bankId: selectedBankId || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        search: search || undefined,
      }),
    [banks, cashBookEntries, selectedBankId, fromDate, toDate, search]
  );

  const totals = useMemo(
    () =>
      ledger.summaries.reduce(
        (acc, b) => ({
          opening: acc.opening + b.openingBalance,
          inflow: acc.inflow + b.totalIn,
          outflow: acc.outflow + b.totalOut,
          closing: acc.closing + b.closingBalance,
        }),
        { opening: 0, inflow: 0, outflow: 0, closing: 0 }
      ),
    [ledger.summaries]
  );

  const openAddModal = () => {
    setEditingBank(null);
    setForm(EMPTY_FORM);
    setFeedback(null);
    setShowModal(true);
  };

  const openEditModal = (bank: BankAccount) => {
    setEditingBank(bank);
    setForm({
      bankName: bank.bankName,
      accountTitle: bank.accountTitle,
      accountNumber: bank.accountNumber,
      branchName: bank.branchName || '',
      iban: bank.iban || '',
      openingBalance: bank.openingBalance,
      status: bank.status,
      notes: bank.notes || '',
    });
    setFeedback(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await saveBank(actor, {
        id: editingBank?.id,
        bankName: form.bankName,
        accountTitle: form.accountTitle,
        accountNumber: form.accountNumber,
        branchName: form.branchName,
        iban: form.iban,
        openingBalance: Number(form.openingBalance) || 0,
        status: form.status,
        notes: form.notes,
      });
      setShowModal(false);
      setFeedback({
        kind: 'success',
        text: editingBank
          ? `Updated bank account "${form.bankName} — ${form.accountTitle}".`
          : `Added bank account "${form.bankName} — ${form.accountTitle}".`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save bank account.',
      });
    } finally {
      setSaving(false);
    }
  };

  const openTxModal = (mode: 'in' | 'out') => {
    setFeedback(null);
    setTxModalMode(mode);
    setTxBankId(selectedBankId || activeBanks[0]?.id || banks[0]?.id || '');
    setTxDate(new Date().toISOString().slice(0, 10));
    setTxCategory(mode === 'in' ? 'Opening Balance' : 'Operating Expense');
    setTxParty(mode === 'in' ? 'Cash Deposit to Bank' : 'Bank Withdrawal');
    setTxRef('');
    setTxAmount('');
    setTxNotes('');
  };

  const handleSaveBankTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txModalMode) return;
    const bank = banks.find((b) => b.id === txBankId);
    const amt = Number(txAmount);
    if (!bank) {
      setFeedback({ kind: 'error', text: 'Please select a bank account.' });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ kind: 'error', text: 'Enter a valid positive amount.' });
      return;
    }
    if (!txParty.trim()) {
      setFeedback({ kind: 'error', text: 'Enter a description / depositor / payee name.' });
      return;
    }
    setTxSaving(true);
    setFeedback(null);
    try {
      await createCashBookEntry(actor, {
        entryDate: txDate,
        type: txModalMode,
        category: txCategory,
        partyName: txParty.trim(),
        amount: amt,
        paymentMethod: 'bank',
        bankId: bank.id,
        bankName: formatBankLabel(bank),
        chequeOrRefNo: txRef.trim() || undefined,
        notes: txNotes.trim() || (txModalMode === 'in' ? 'Bank Deposit' : 'Bank Withdrawal'),
      });
      setTxModalMode(null);
      setFeedback({
        kind: 'success',
        text: `${txModalMode === 'in' ? 'Deposited' : 'Withdrew'} ${formatMoney(amt, currency)} ${
          txModalMode === 'in' ? 'into' : 'from'
        } ${bank.bankName} — ${bank.accountTitle}.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to post bank transaction.',
      });
    } finally {
      setTxSaving(false);
    }
  };

  const handleDelete = async (bank: BankAccount) => {
    setFeedback(null);
    try {
      await deleteBank(actor, bank);
      if (selectedBankId === bank.id) setSelectedBankId('');
      setConfirmDeleteId(null);
      setFeedback({ kind: 'success', text: `Deleted bank "${bank.bankName}".` });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete bank account.',
      });
    }
  };

  const handleExportExcel = () => {
    const sumSheet = ledger.summaries.map((b) => ({
      Bank: b.bankName,
      'Account Title': b.accountTitle,
      'Account #': b.accountNumber,
      Status: b.status,
      'Opening Balance': b.openingBalance,
      'Total In': b.totalIn,
      'Total Out (Payments)': b.totalOut,
      'Closing Balance': b.closingBalance,
      'Last Activity': b.lastActivityDate,
    }));
    const stmtSheet = ledger.rows.map((r) => ({
      Date: r.date,
      Bank: r.bankLabel,
      Category: r.category,
      Party: r.partyName,
      'Cheque / Ref #': r.chequeOrRefNo,
      'In (+)': r.creditIn,
      'Out (−)': r.debitOut,
      'Running Balance': r.runningBalance,
      Notes: r.notes,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sumSheet), 'Bank Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stmtSheet), 'Bank Statement');
    XLSX.writeFile(wb, `Bank_Ledger_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(15);
    doc.text(`${settings.companyName || 'ERP'} — Bank Statement & Balances`, 14, 15);
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    const chosen = banks.find((b) => b.id === selectedBankId);
    doc.text(
      `Bank: ${chosen ? `${chosen.bankName} — ${chosen.accountTitle}` : 'All Banks'}  |  Opening: ${formatMoney(
        ledger.openingBalance,
        currency
      )}  |  Out: ${formatMoney(ledger.totalOut, currency)}  |  Closing: ${formatMoney(
        ledger.closingBalance,
        currency
      )}`,
      14,
      21
    );
    autoTable(doc, {
      startY: 26,
      head: [['Date', 'Bank', 'Category', 'Party / Payee', 'Ref #', 'In (+)', 'Out (−)', 'Balance']],
      body: ledger.rows.map((r) => [
        r.date,
        r.bankLabel,
        r.category,
        r.partyName,
        r.chequeOrRefNo || '—',
        r.creditIn.toFixed(2),
        r.debitOut.toFixed(2),
        r.runningBalance.toFixed(2),
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [15, 23, 42] },
      columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
    });
    doc.save(`Bank_Statement_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Active Bank Accounts</div>
          <div className="mt-1 text-xl font-bold font-mono text-slate-900">
            {banks.filter((b) => b.status === 'active').length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{banks.length} total registered</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Opening Balance</div>
          <div className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatMoney(totals.opening, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Combined bank opening</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Deposits / Inflow</div>
          <div className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatMoney(totals.inflow, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Out: <span className="text-red-700 font-semibold">{formatMoney(totals.outflow, currency)}</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Current Bank Balance</div>
          <div
            className={`mt-1 text-xl font-bold font-mono tabular-nums ${
              totals.closing >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatMoney(totals.closing, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Available funds across banks</div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedBankId}
            onChange={(e) => setSelectedBankId(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg min-w-[210px]"
          >
            <option value="">All Banks</option>
            {banks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.bankName} — {b.accountTitle}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
          />
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search party, ref #..."
              className="pl-8 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg w-44"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={ledger.summaries.length === 0 && ledger.rows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={ledger.rows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white rounded-lg"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => openTxModal('in')}
                disabled={banks.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg"
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span>Deposit to Bank</span>
              </button>
              <button
                type="button"
                onClick={() => openTxModal('out')}
                disabled={banks.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>Withdraw / Out</span>
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Bank Account</span>
              </button>
            </>
          )}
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

      {/* Bank Accounts Master Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide flex items-center gap-2">
            <Building2 className="w-3.5 h-3.5" />
            <span>Bank Accounts ({ledger.summaries.length})</span>
          </h3>
          <span className="text-[11px] text-slate-500">Click any row to filter its statement below</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                <th className="py-2.5 px-3">Bank Name</th>
                <th className="py-2.5 px-3">Account Title</th>
                <th className="py-2.5 px-3">Account #</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Opening</th>
                <th className="py-2.5 px-3 text-right">Payments Out</th>
                <th className="py-2.5 px-3 text-right">Current Balance</th>
                <th className="py-2.5 px-3">Last Activity</th>
                {canManage && <th className="py-2.5 px-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {ledger.summaries.map((s) => {
                const rawBank = banks.find((b) => b.id === s.bankId);
                const selected = selectedBankId === s.bankId;
                return (
                  <tr
                    key={s.bankId}
                    onClick={() => setSelectedBankId(selected ? '' : s.bankId)}
                    className={`cursor-pointer transition-colors ${selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                  >
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{s.bankName}</td>
                    <td className="py-2.5 px-3 text-slate-700">{s.accountTitle}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{s.accountNumber || '—'}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                          s.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatMoney(s.openingBalance, currency)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-red-700 tabular-nums">
                      {formatMoney(s.totalOut, currency)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                        s.closingBalance >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatMoney(s.closingBalance, currency)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">
                      {s.lastActivityDate || '—'}
                    </td>
                    {canManage && (
                      <td
                        className="py-2.5 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {rawBank && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(rawBank)}
                              className="p-1 text-slate-500 hover:text-blue-700 rounded"
                              title="Edit bank"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {canDelete && (
                              confirmDeleteId === rawBank.id ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(rawBank)}
                                    className="px-1.5 py-0.5 text-[10px] bg-red-600 text-white rounded font-semibold"
                                  >
                                    Del
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-1.5 py-0.5 text-[10px] bg-slate-100 text-slate-600 rounded"
                                  >
                                    No
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(rawBank.id)}
                                  className="p-1 text-slate-400 hover:text-red-600 rounded"
                                  title="Delete bank"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {ledger.summaries.length === 0 && (
                <tr>
                  <td colSpan={canManage ? 9 : 8} className="py-10 text-center text-slate-500">
                    No bank accounts added yet. Click <strong>Add Bank Account</strong> to add HBL, Meezan, MCB, UBL, etc.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bank Statement Ledger */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
          <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
            Bank Transaction Statement ({ledger.rows.length} entries)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Bank</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Party / Payee</th>
                <th className="py-2.5 px-3">Cheque / Ref #</th>
                <th className="py-2.5 px-3 text-right">In (+)</th>
                <th className="py-2.5 px-3 text-right">Out (−)</th>
                <th className="py-2.5 px-3 text-right">Running Bal.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr className="bg-slate-50/60 font-medium text-slate-700">
                <td className="py-2 px-3 font-mono">{fromDate || '—'}</td>
                <td className="py-2 px-3" colSpan={4}>Opening Balance</td>
                <td className="py-2 px-3 text-right font-mono">—</td>
                <td className="py-2 px-3 text-right font-mono">—</td>
                <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                  {formatMoney(ledger.openingBalance, currency)}
                </td>
              </tr>
              {ledger.rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{r.date}</td>
                  <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{r.bankLabel}</td>
                  <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{r.category}</td>
                  <td className="py-2 px-3 font-medium text-slate-900">{r.partyName}</td>
                  <td className="py-2 px-3 font-mono text-slate-600">{r.chequeOrRefNo || '—'}</td>
                  <td className="py-2 px-3 text-right font-mono text-emerald-700 tabular-nums">
                    {r.creditIn > 0 ? formatMoney(r.creditIn, currency) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono text-red-700 font-medium tabular-nums">
                    {r.debitOut > 0 ? formatMoney(r.debitOut, currency) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                    {formatMoney(r.runningBalance, currency)}
                  </td>
                </tr>
              ))}
              {ledger.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No bank transactions recorded yet. Select &ldquo;Bank Transfer&rdquo; inside <strong>Payment Out</strong> to post bank payments.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 border-t border-slate-300 font-semibold text-slate-900">
                <td className="py-2.5 px-3" colSpan={5}>Closing Balance</td>
                <td className="py-2.5 px-3 text-right font-mono text-emerald-700 tabular-nums">
                  {formatMoney(ledger.totalIn, currency)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono text-red-700 tabular-nums">
                  {formatMoney(ledger.totalOut, currency)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                  {formatMoney(ledger.closingBalance, currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Add / Edit Bank Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingBank ? 'Edit Bank Account' : 'Add New Bank Account'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name *</label>
                  <input
                    type="text"
                    required
                    value={form.bankName}
                    onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                    placeholder="e.g. HBL / Meezan"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'inactive' })}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Account Title *</label>
                <input
                  type="text"
                  required
                  value={form.accountTitle}
                  onChange={(e) => setForm({ ...form, accountTitle: e.target.value })}
                  placeholder="e.g. Al-Harram Enterprises"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Account Number *</label>
                  <input
                    type="text"
                    required
                    value={form.accountNumber}
                    onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                    placeholder="0123-4567890-01"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Opening Balance</label>
                  <input
                    type="number"
                    step="any"
                    value={form.openingBalance}
                    onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Branch (Optional)</label>
                  <input
                    type="text"
                    value={form.branchName}
                    onChange={(e) => setForm({ ...form, branchName: e.target.value })}
                    placeholder="Main Branch Kohat"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">IBAN (Optional)</label>
                  <input
                    type="text"
                    value={form.iban}
                    onChange={(e) => setForm({ ...form, iban: e.target.value })}
                    placeholder="PK00..."
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Account purpose / cheque book info"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : editingBank ? 'Update Bank' : 'Save Bank Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bank Deposit / Withdraw Modal */}
      {txModalMode && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className={`px-5 py-3.5 border-b border-slate-200 flex items-center justify-between ${txModalMode === 'in' ? 'bg-emerald-50' : 'bg-red-50'}`}>
              <h3 className={`text-sm font-semibold flex items-center gap-2 ${txModalMode === 'in' ? 'text-emerald-900' : 'text-red-900'}`}>
                {txModalMode === 'in' ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                <span>{txModalMode === 'in' ? 'Bank Deposit (Cash / Transfer In)' : 'Bank Withdraw / Payment Out'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setTxModalMode(null)}
                className="p-1 text-slate-500 hover:text-slate-800 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBankTx} className="p-5 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bank Account *</label>
                <select
                  required
                  value={txBankId}
                  onChange={(e) => setTxBankId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">-- Choose Bank Account --</option>
                  {banks.map((b) => {
                    const bal = ledger.summaries.find((s) => s.bankId === b.id)?.closingBalance ?? b.openingBalance;
                    return (
                      <option key={b.id} value={b.id}>
                        {formatBankLabel(b)} · Bal: {formatMoney(bal, currency)}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount ({currency}) *</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={txAmount}
                    onChange={(e) => setTxAmount(e.target.value)}
                    placeholder="50000"
                    className="w-full px-3 py-2 text-xs font-mono font-semibold border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={txCategory}
                  onChange={(e) => setTxCategory(e.target.value as CashBookCategory)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {txModalMode === 'in' ? (
                    <>
                      <option value="Opening Balance">Cash Deposit / Opening Balance</option>
                      <option value="Customer Receipt">Customer Bank Deposit</option>
                      <option value="Other">Other Bank Inflow / Transfer</option>
                    </>
                  ) : (
                    <>
                      <option value="Operating Expense">Cash Withdrawal / Expense</option>
                      <option value="Supplier Payment">Supplier Payment</option>
                      <option value="Staff Advance">Staff Advance</option>
                      <option value="Other">Other Bank Outflow</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {txModalMode === 'in' ? 'Depositor / Source Description *' : 'Payee / Description *'}
                </label>
                <input
                  type="text"
                  required
                  value={txParty}
                  onChange={(e) => setTxParty(e.target.value)}
                  placeholder={txModalMode === 'in' ? 'e.g. Cash deposited by Imran' : 'e.g. Cheque withdrawal for office'}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Deposit Slip / Cheque / Transfer Ref # (Optional)
                </label>
                <input
                  type="text"
                  value={txRef}
                  onChange={(e) => setTxRef(e.target.value)}
                  placeholder="e.g. SLIP-8821 / IBFT-903"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={txNotes}
                  onChange={(e) => setTxNotes(e.target.value)}
                  placeholder="Branch / remarks"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTxModalMode(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={txSaving}
                  className={`px-4 py-2 text-xs font-semibold text-white disabled:opacity-60 rounded-lg ${
                    txModalMode === 'in' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {txSaving
                    ? 'Posting...'
                    : txModalMode === 'in'
                    ? 'Confirm Bank Deposit'
                    : 'Confirm Withdrawal / Out'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
