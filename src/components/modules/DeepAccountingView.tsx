import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  Download,
  Plus,
  Scale,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  XCircle,
  ListChecks,
} from 'lucide-react';
import type {
  BankAccount,
  CashBookEntry,
  Customer,
  DistributionSale,
  Expense,
  MRSalarySlip,
  PartyLedgerNote,
  PharmaReturn,
  Product,
  PurchaseOrder,
  RecoveryVoucher,
  Vendor,
} from '../../types/erp';
import type {
  CoaAccount,
  CoaAccountType,
  ErpExtensionsState,
  FixedAssetRecord,
  JournalVoucher,
  JournalVoucherLine,
  PartnerAccount,
  PartnerLedgerTxn,
  PartnerTxnType,
} from '../../types/extensions';
import { daysBetweenIso, exportRowsToCsv, formatPkr, makeExtId } from '../../lib/erpExtensionsStore';
import { buildAccountingSnapshot } from '../../lib/accountingEngine';
import { AccountingReportsPanel } from './AccountingReportsPanel';

interface DeepAccountingViewProps {
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  expenses: Expense[];
  actorName: string;
  companyName?: string;
  customers?: Customer[];
  vendors?: Vendor[];
  products?: Product[];
  banks?: BankAccount[];
  cashBookEntries?: CashBookEntry[];
  distributionSales?: DistributionSale[];
  recoveryVouchers?: RecoveryVoucher[];
  partyLedgerNotes?: PartyLedgerNote[];
  purchaseOrders?: PurchaseOrder[];
  salarySlips?: MRSalarySlip[];
  pharmaReturns?: PharmaReturn[];
  onOpenInvestorPortal?: () => void;
}

type TabId =
  | 'capital_heads'
  | 'coa_jv'
  | 'trial_balance'
  | 'business_status'
  | 'account_summary'
  | 'fixed_assets'
  | 'partners'
  | 'expense_budgets';

export function DeepAccountingView({
  extensions,
  onUpdateExtensions,
  expenses,
  actorName,
  companyName = 'Al-Harram',
  customers = [],
  vendors = [],
  products = [],
  banks = [],
  cashBookEntries = [],
  distributionSales = [],
  recoveryVouchers = [],
  partyLedgerNotes = [],
  purchaseOrders = [],
  salarySlips = [],
  pharmaReturns = [],
  onOpenInvestorPortal,
}: DeepAccountingViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);
  const [tab, setTab] = useState<TabId>('capital_heads');
  const [reportDateFrom, setReportDateFrom] = useState('');
  const [reportDateTo, setReportDateTo] = useState('');

  const accountingSnapshot = useMemo(
    () =>
      buildAccountingSnapshot({
        extensions,
        customers,
        vendors,
        products,
        banks,
        cashBookEntries,
        distributionSales,
        recoveryVouchers,
        partyLedgerNotes,
        purchaseOrders,
        expenses,
        salarySlips,
        pharmaReturns,
        dateFrom: reportDateFrom || undefined,
        dateTo: reportDateTo || undefined,
      }),
    [
      extensions,
      customers,
      vendors,
      products,
      banks,
      cashBookEntries,
      distributionSales,
      recoveryVouchers,
      partyLedgerNotes,
      purchaseOrders,
      expenses,
      salarySlips,
      pharmaReturns,
      reportDateFrom,
      reportDateTo,
    ]
  );

  // --- Tab 1: CoA & JV ---
  const [newAcc, setNewAcc] = useState({ code: '', name: '', type: 'asset' as CoaAccountType, openingBalance: '0' });
  const [jvDate, setJvDate] = useState(today);
  const [jvNarration, setJvNarration] = useState('');
  const [jvLines, setJvLines] = useState<Array<{ accountId: string; debit: string; credit: string; memo: string }>>([
    { accountId: extensions.coaAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
    { accountId: extensions.coaAccounts[1]?.id || '', debit: '', credit: '', memo: '' },
  ]);
  const [jvError, setJvError] = useState<string | null>(null);

  const trialBalance = useMemo(() => {
    const totals = new Map<string, { debit: number; credit: number }>();
    for (const acc of extensions.coaAccounts) {
      totals.set(acc.id, {
        debit: acc.type === 'asset' || acc.type === 'expense' ? Math.max(0, acc.openingBalance) : 0,
        credit: acc.type === 'liability' || acc.type === 'equity' || acc.type === 'revenue' ? Math.max(0, acc.openingBalance) : 0,
      });
    }
    for (const jv of extensions.journalVouchers) {
      for (const l of jv.lines) {
        const cur = totals.get(l.accountId) || { debit: 0, credit: 0 };
        cur.debit += l.debit;
        cur.credit += l.credit;
        totals.set(l.accountId, cur);
      }
    }
    return extensions.coaAccounts.map((acc) => {
      const t = totals.get(acc.id) || { debit: 0, credit: 0 };
      const net = t.debit - t.credit;
      return { acc, debit: t.debit, credit: t.credit, net };
    });
  }, [extensions.coaAccounts, extensions.journalVouchers]);

  const tbTotals = useMemo(() => {
    return trialBalance.reduce((s, r) => ({ debit: s.debit + r.debit, credit: s.credit + r.credit }), { debit: 0, credit: 0 });
  }, [trialBalance]);

  const jvLiveSummary = useMemo(() => {
    let drCents = 0;
    let crCents = 0;
    let activeLines = 0;
    for (const row of jvLines) {
      const dr = Math.max(0, Number(row.debit) || 0);
      const cr = Math.max(0, Number(row.credit) || 0);
      if (dr <= 0 && cr <= 0) continue;
      if (!row.accountId) continue;
      drCents += Math.round(dr * 100);
      crCents += Math.round(cr * 100);
      activeLines += 1;
    }
    const totalDebit = drCents / 100;
    const totalCredit = crCents / 100;
    const diff = Math.abs(drCents - crCents) / 100;
    const isBalanced = activeLines >= 2 && drCents > 0 && crCents > 0 && drCents === crCents;
    return { activeLines, totalDebit, totalCredit, diff, isBalanced };
  }, [jvLines]);

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAcc.code.trim() || !newAcc.name.trim()) return;
    const created: CoaAccount = {
      id: makeExtId('coa'),
      code: newAcc.code.trim(),
      name: newAcc.name.trim(),
      type: newAcc.type,
      openingBalance: Number(newAcc.openingBalance) || 0,
      isActive: true,
    };
    await onUpdateExtensions({ ...extensions, coaAccounts: [...extensions.coaAccounts, created] });
    setNewAcc({ code: '', name: '', type: 'asset', openingBalance: '0' });
  };

  const handlePostJv = async (e: React.FormEvent) => {
    e.preventDefault();
    setJvError(null);
    const parsedLines: JournalVoucherLine[] = [];
    for (const row of jvLines) {
      const dr = Number(row.debit) || 0;
      const cr = Number(row.credit) || 0;
      if (dr <= 0 && cr <= 0) continue;
      const acc = extensions.coaAccounts.find((a) => a.id === row.accountId);
      if (!acc) continue;
      parsedLines.push({
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        debit: dr,
        credit: cr,
        memo: row.memo.trim() || undefined,
      });
    }
    if (parsedLines.length < 2) {
      setJvError('At least 2 lines (one Debit and one Credit) are required.');
      return;
    }
    const totalDebit = Number(parsedLines.reduce((s, l) => s + l.debit, 0).toFixed(2));
    const totalCredit = Number(parsedLines.reduce((s, l) => s + l.credit, 0).toFixed(2));
    const totalDebitCents = Math.round(totalDebit * 100);
    const totalCreditCents = Math.round(totalCredit * 100);
    if (totalDebitCents <= 0 || totalCreditCents <= 0) {
      setJvError('Debit aur Credit amount 0 se zyada hona chahiye.');
      return;
    }
    if (totalDebitCents !== totalCreditCents) {
      const diff = Number(Math.abs(totalDebit - totalCredit).toFixed(2));
      setJvError(
        `JV save nahi ho sakta — amount same nahi hai! Debit (${formatPkr(totalDebit)}) ≠ Credit (${formatPkr(totalCredit)}) · Difference: ${formatPkr(diff)}`
      );
      return;
    }
    const seq = String(extensions.journalVouchers.length + 1).padStart(4, '0');
    const jv: JournalVoucher = {
      id: makeExtId('jv'),
      voucherNumber: `JV-${new Date(jvDate).getFullYear()}-${seq}`,
      date: jvDate,
      narration: jvNarration.trim() || 'Manual Journal Entry',
      lines: parsedLines,
      totalDebit,
      totalCredit,
      createdBy: actorName,
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, journalVouchers: [jv, ...extensions.journalVouchers] });
    setJvNarration('');
    setJvLines([
      { accountId: extensions.coaAccounts[0]?.id || '', debit: '', credit: '', memo: '' },
      { accountId: extensions.coaAccounts[1]?.id || '', debit: '', credit: '', memo: '' },
    ]);
  };

  // --- Tab 2: Fixed Assets ---
  const [assetForm, setAssetForm] = useState({
    assetCode: '',
    name: '',
    category: 'Vehicle',
    purchaseDate: today,
    purchaseCost: '',
    salvageValue: '0',
    usefulLifeYears: '5',
    warrantyExpiry: '',
    location: 'Main Office / Godown',
  });

  const handleAddAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    const cost = Number(assetForm.purchaseCost) || 0;
    if (!assetForm.name.trim() || cost <= 0) return;
    const item: FixedAssetRecord = {
      id: makeExtId('ast'),
      assetCode: assetForm.assetCode.trim() || `FA-${String(extensions.fixedAssets.length + 1).padStart(3, '0')}`,
      name: assetForm.name.trim(),
      category: assetForm.category,
      purchaseDate: assetForm.purchaseDate,
      purchaseCost: cost,
      salvageValue: Math.max(0, Number(assetForm.salvageValue) || 0),
      usefulLifeYears: Math.max(1, Number(assetForm.usefulLifeYears) || 5),
      warrantyExpiry: assetForm.warrantyExpiry || undefined,
      location: assetForm.location.trim() || undefined,
      status: 'active',
    };
    await onUpdateExtensions({ ...extensions, fixedAssets: [item, ...extensions.fixedAssets] });
    setAssetForm({
      assetCode: '',
      name: '',
      category: 'Vehicle',
      purchaseDate: today,
      purchaseCost: '',
      salvageValue: '0',
      usefulLifeYears: '5',
      warrantyExpiry: '',
      location: 'Main Office / Godown',
    });
  };

  // --- Tab 3: Partner Capital & Drawings ---
  const [partnerForm, setPartnerForm] = useState({ name: '', roleTitle: 'Partner', profitSharePct: '50', phone: '' });
  const [pTxnForm, setPTxnForm] = useState({ partnerId: '', date: today, type: 'capital_in' as PartnerTxnType, amount: '', notes: '' });

  const partnerSummaries = useMemo(() => {
    return extensions.partners.map((p) => {
      const txns = extensions.partnerTxns.filter((t) => t.partnerId === p.id);
      const capitalIn = txns.filter((t) => t.type === 'capital_in').reduce((s, t) => s + t.amount, 0);
      const profitAdded = txns.filter((t) => t.type === 'profit_share').reduce((s, t) => s + t.amount, 0);
      const drawings = txns.filter((t) => t.type === 'drawing_out').reduce((s, t) => s + t.amount, 0);
      return { partner: p, capitalIn, profitAdded, drawings, netEquity: capitalIn + profitAdded - drawings };
    });
  }, [extensions.partners, extensions.partnerTxns]);

  const handleAddPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerForm.name.trim()) return;
    const p: PartnerAccount = {
      id: makeExtId('prt'),
      name: partnerForm.name.trim(),
      roleTitle: partnerForm.roleTitle.trim() || 'Partner',
      profitSharePct: Math.max(0, Math.min(100, Number(partnerForm.profitSharePct) || 0)),
      phone: partnerForm.phone.trim() || undefined,
    };
    await onUpdateExtensions({ ...extensions, partners: [...extensions.partners, p] });
    setPartnerForm({ name: '', roleTitle: 'Partner', profitSharePct: '50', phone: '' });
  };

  const handleAddPartnerTxn = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(pTxnForm.amount) || 0;
    const partner = extensions.partners.find((p) => p.id === pTxnForm.partnerId);
    if (!partner || amount <= 0) return;
    const txn: PartnerLedgerTxn = {
      id: makeExtId('ptx'),
      partnerId: partner.id,
      partnerName: partner.name,
      date: pTxnForm.date,
      type: pTxnForm.type,
      amount,
      notes: pTxnForm.notes.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, partnerTxns: [txn, ...extensions.partnerTxns] });
    setPTxnForm({ partnerId: partner.id, date: today, type: 'capital_in', amount: '', notes: '' });
  };

  // --- Tab 4: Expense Budgets & Approvals ---
  const [budgetForm, setBudgetForm] = useState({ category: 'Travel', monthlyLimit: '', requiresApprovalAbove: '5000' });
  const spentByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const ex of expenses) {
      if ((ex.expenseDate || '').slice(0, 7) !== currentMonth) continue;
      map.set(ex.category, (map.get(ex.category) || 0) + (Number(ex.amount) || 0));
    }
    return map;
  }, [expenses, currentMonth]);

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const monthlyLimit = Number(budgetForm.monthlyLimit) || 0;
    if (!budgetForm.category.trim() || monthlyLimit <= 0) return;
    const existingIdx = extensions.expenseBudgets.findIndex((b) => b.category.toLowerCase() === budgetForm.category.trim().toLowerCase());
    const entry = {
      id: existingIdx >= 0 ? extensions.expenseBudgets[existingIdx].id : makeExtId('bdg'),
      category: budgetForm.category.trim(),
      monthlyLimit,
      requiresApprovalAbove: Math.max(0, Number(budgetForm.requiresApprovalAbove) || 0),
    };
    const nextBudgets =
      existingIdx >= 0
        ? extensions.expenseBudgets.map((b, i) => (i === existingIdx ? entry : b))
        : [...extensions.expenseBudgets, entry];
    await onUpdateExtensions({ ...extensions, expenseBudgets: nextBudgets });
    setBudgetForm({ category: 'Travel', monthlyLimit: '', requiresApprovalAbove: '5000' });
  };

  const setExpenseApproval = async (expenseId: string, status: 'approved' | 'rejected') => {
    await onUpdateExtensions({
      ...extensions,
      expenseApprovals: {
        ...extensions.expenseApprovals,
        [expenseId]: { expenseId, status, reviewedBy: actorName, reviewedAt: new Date().toISOString() },
      },
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">
          Capital (3 Heads), JV, Trial Balance, Business Status &amp; Account Summary
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Tahir Gul · Gul Rehman · Yasir Office capital heads, Double-Entry Journal Vouchers, Live Trial Balance, Business Status Report, and Account-Wise Transaction Summary (Party, Company Head, Bank, Cash, Expense &amp; JV).
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'capital_heads', label: 'Capital (3 Heads)', icon: Users },
          { id: 'coa_jv', label: 'Journal Vouchers (JV)', icon: BookOpen },
          { id: 'trial_balance', label: 'Trial Balance', icon: Scale },
          { id: 'business_status', label: 'Business Status Report', icon: TrendingUp },
          { id: 'account_summary', label: 'Account-Wise Txn Summary', icon: ListChecks },
          { id: 'fixed_assets', label: 'Fixed Assets', icon: Building2 },
          { id: 'partners', label: 'Partner Equity', icon: Users },
          { id: 'expense_budgets', label: 'Expense Budgets', icon: Wallet },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as TabId)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors ${
                active ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {(tab === 'capital_heads' ||
        tab === 'trial_balance' ||
        tab === 'business_status' ||
        tab === 'account_summary') && (
        <AccountingReportsPanel
          mode={tab}
          companyName={companyName}
          snapshot={accountingSnapshot}
          dateFrom={reportDateFrom}
          dateTo={reportDateTo}
          onDateFromChange={setReportDateFrom}
          onDateToChange={setReportDateTo}
          onOpenInvestorPortal={onOpenInvestorPortal}
        />
      )}

      {tab === 'coa_jv' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <form onSubmit={handlePostJv} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">New Balanced Journal Voucher (JV)</div>
              {jvError && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">{jvError}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="date" value={jvDate} onChange={(e) => setJvDate(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input
                  value={jvNarration}
                  onChange={(e) => setJvNarration(e.target.value)}
                  placeholder="Narration / Description"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="space-y-2">
                {jvLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.accountId}
                      onChange={(e) => setJvLines(jvLines.map((l, i) => (i === idx ? { ...l, accountId: e.target.value } : l)))}
                      className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {extensions.coaAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      placeholder="Debit"
                      value={line.debit}
                      onChange={(e) => setJvLines(jvLines.map((l, i) => (i === idx ? { ...l, debit: e.target.value, credit: e.target.value ? '' : l.credit } : l)))}
                      className="col-span-3 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="number"
                      min="0"
                      placeholder="Credit"
                      value={line.credit}
                      onChange={(e) => setJvLines(jvLines.map((l, i) => (i === idx ? { ...l, credit: e.target.value, debit: e.target.value ? '' : l.debit } : l)))}
                      className="col-span-3 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => jvLines.length > 2 && setJvLines(jvLines.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div
                className={`p-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  jvLiveSummary.isBalanced
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : jvLiveSummary.totalDebit > 0 || jvLiveSummary.totalCredit > 0
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <span>Dr: <strong>{formatPkr(jvLiveSummary.totalDebit)}</strong></span>
                  <span>Cr: <strong>{formatPkr(jvLiveSummary.totalCredit)}</strong></span>
                  {jvLiveSummary.diff > 0 && (
                    <span className="font-semibold text-red-700">
                      Diff: {formatPkr(jvLiveSummary.diff)}
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 font-semibold">
                  {jvLiveSummary.isBalanced ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Balanced — Ready to Save</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                      <span>Debit = Credit required to Save</span>
                    </>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setJvLines([...jvLines, { accountId: extensions.coaAccounts[0]?.id || '', debit: '', credit: '', memo: '' }])}
                  className="text-xs font-medium text-slate-700 hover:text-slate-900 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Line
                </button>
                <button
                  type="submit"
                  disabled={!jvLiveSummary.isBalanced}
                  title={
                    jvLiveSummary.isBalanced
                      ? 'Post balanced Journal Voucher'
                      : 'Debit aur Credit amount barabar honay par hi save hoga'
                  }
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg transition-colors"
                >
                  Post Journal Voucher
                </button>
              </div>
            </form>

            <form onSubmit={handleAddAccount} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900">Add Chart of Account</div>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToCsv(
                      `trial-balance-${today}.csv`,
                      ['Code', 'Account', 'Type', 'Debit', 'Credit', 'Net'],
                      trialBalance.map((r) => [r.acc.code, r.acc.name, r.acc.type, r.debit, r.credit, r.net])
                    )
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <Download className="w-3.5 h-3.5" /> Export Trial Balance
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <input required placeholder="Code (e.g. 5400)" value={newAcc.code} onChange={(e) => setNewAcc({ ...newAcc, code: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input required placeholder="Account Name" value={newAcc.name} onChange={(e) => setNewAcc({ ...newAcc, name: e.target.value })} className="col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <select value={newAcc.type} onChange={(e) => setNewAcc({ ...newAcc, type: e.target.value as CoaAccountType })} className="px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                  <option value="equity">Equity</option>
                  <option value="revenue">Revenue</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <input type="number" placeholder="Opening Balance (PKR)" value={newAcc.openingBalance} onChange={(e) => setNewAcc({ ...newAcc, openingBalance: e.target.value })} className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Add Account</button>
              </div>
              <div className="text-xs text-slate-500 pt-1">
                Total Posted JVs: <span className="font-mono font-semibold text-slate-900">{extensions.journalVouchers.length}</span> ·
                Trial Balance Dr: <span className="font-mono font-semibold text-slate-900">{formatPkr(tbTotals.debit)}</span> ·
                Cr: <span className="font-mono font-semibold text-slate-900">{formatPkr(tbTotals.credit)}</span>
              </div>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">Trial Balance Summary</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Code</th>
                    <th className="py-2.5 px-4">Account Name</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4 text-right">Total Debit</th>
                    <th className="py-2.5 px-4 text-right">Total Credit</th>
                    <th className="py-2.5 px-4 text-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {trialBalance.map((r) => (
                    <tr key={r.acc.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-4 font-mono text-slate-700">{r.acc.code}</td>
                      <td className="py-2 px-4 font-medium text-slate-900">{r.acc.name}</td>
                      <td className="py-2 px-4 uppercase font-mono text-[11px] text-slate-500">{r.acc.type}</td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums">{formatPkr(r.debit)}</td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums">{formatPkr(r.credit)}</td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">{formatPkr(r.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {extensions.journalVouchers.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">Recent Journal Vouchers</div>
              <div className="divide-y divide-slate-200">
                {extensions.journalVouchers.slice(0, 15).map((jv) => (
                  <div key={jv.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-slate-900">{jv.voucherNumber}</span> ·{' '}
                      <span className="font-mono text-slate-500">{jv.date}</span> ·{' '}
                      <span className="text-slate-800">{jv.narration}</span>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {jv.lines.map((l) => `${l.accountCode} ${l.debit > 0 ? `Dr ${formatPkr(l.debit)}` : `Cr ${formatPkr(l.credit)}`}`).join(' | ')}
                      </div>
                    </div>
                    <div className="font-mono font-semibold text-slate-900">{formatPkr(jv.totalDebit)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'fixed_assets' && (
        <div className="space-y-5">
          <form onSubmit={handleAddAsset} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-semibold text-slate-900">Add Fixed Asset (Straight-Line Depreciation)</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input placeholder="Asset Code (auto)" value={assetForm.assetCode} onChange={(e) => setAssetForm({ ...assetForm, assetCode: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input required placeholder="Asset Name (e.g. Delivery Van)" value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <select value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option>Vehicle</option><option>Generator / Solar</option><option>Computer / IT</option><option>AC / Cooling</option><option>Racks / Furniture</option>
              </select>
              <input required type="date" value={assetForm.purchaseDate} onChange={(e) => setAssetForm({ ...assetForm, purchaseDate: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input required type="number" min="1" placeholder="Purchase Cost (PKR)" value={assetForm.purchaseCost} onChange={(e) => setAssetForm({ ...assetForm, purchaseCost: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input type="number" min="0" placeholder="Salvage Value" value={assetForm.salvageValue} onChange={(e) => setAssetForm({ ...assetForm, salvageValue: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input type="number" min="1" placeholder="Useful Life (Years)" value={assetForm.usefulLifeYears} onChange={(e) => setAssetForm({ ...assetForm, usefulLifeYears: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input type="date" placeholder="Warranty Expiry" value={assetForm.warrantyExpiry} onChange={(e) => setAssetForm({ ...assetForm, warrantyExpiry: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Save Asset</button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Code</th>
                    <th className="py-2.5 px-4">Asset</th>
                    <th className="py-2.5 px-4">Purchased</th>
                    <th className="py-2.5 px-4 text-right">Cost</th>
                    <th className="py-2.5 px-4 text-right">Annual Dep.</th>
                    <th className="py-2.5 px-4 text-right">Accum. Dep.</th>
                    <th className="py-2.5 px-4 text-right">Net Book Value</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extensions.fixedAssets.map((a) => {
                    const annualDep = Math.max(0, (a.purchaseCost - a.salvageValue) / Math.max(1, a.usefulLifeYears));
                    const yearsElapsed = Math.max(0, daysBetweenIso(a.purchaseDate, today) / 365.25);
                    const accumDep = Math.min(a.purchaseCost - a.salvageValue, annualDep * yearsElapsed);
                    const nbv = Math.max(a.salvageValue, a.purchaseCost - accumDep);
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono">{a.assetCode}</td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          {a.name}
                          <div className="text-[10px] text-slate-500">{a.category}{a.warrantyExpiry ? ` · Warranty: ${a.warrantyExpiry}` : ''}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{a.purchaseDate}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatPkr(a.purchaseCost)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700">{formatPkr(annualDep)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">{formatPkr(accumDep)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">{formatPkr(nbv)}</td>
                        <td className="py-2.5 px-4 text-right">
                          <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, fixedAssets: extensions.fixedAssets.filter((x) => x.id !== a.id) })} className="p-1 text-slate-400 hover:text-red-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {extensions.fixedAssets.length === 0 && (
                    <tr><td colSpan={8} className="py-10 text-center text-sm text-slate-500">No fixed assets recorded yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'partners' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleAddPartner} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Add Partner / Owner</div>
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Full Name" value={partnerForm.name} onChange={(e) => setPartnerForm({ ...partnerForm, name: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input placeholder="Role (e.g. Managing Partner)" value={partnerForm.roleTitle} onChange={(e) => setPartnerForm({ ...partnerForm, roleTitle: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input type="number" min="0" max="100" placeholder="Profit Share %" value={partnerForm.profitSharePct} onChange={(e) => setPartnerForm({ ...partnerForm, profitSharePct: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input placeholder="Phone" value={partnerForm.phone} onChange={(e) => setPartnerForm({ ...partnerForm, phone: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Add Partner</button>
            </form>

            <form onSubmit={handleAddPartnerTxn} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Record Capital / Drawing / Profit Share</div>
              <div className="grid grid-cols-2 gap-2">
                <select required value={pTxnForm.partnerId} onChange={(e) => setPTxnForm({ ...pTxnForm, partnerId: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="">Select Partner...</option>
                  {extensions.partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select value={pTxnForm.type} onChange={(e) => setPTxnForm({ ...pTxnForm, type: e.target.value as PartnerTxnType })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="capital_in">Capital Added (+)</option>
                  <option value="profit_share">Profit Share (+)</option>
                  <option value="drawing_out">Drawing / Withdrawal (-)</option>
                </select>
                <input required type="number" min="1" placeholder="Amount (PKR)" value={pTxnForm.amount} onChange={(e) => setPTxnForm({ ...pTxnForm, amount: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input required type="date" value={pTxnForm.date} onChange={(e) => setPTxnForm({ ...pTxnForm, date: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <input placeholder="Notes" value={pTxnForm.notes} onChange={(e) => setPTxnForm({ ...pTxnForm, notes: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <button type="submit" disabled={!extensions.partners.length} className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg">Post Entry</button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {partnerSummaries.map((s) => (
              <div key={s.partner.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{s.partner.name}</div>
                    <div className="text-[11px] text-slate-500">{s.partner.roleTitle} · {s.partner.profitSharePct}% share</div>
                  </div>
                  <div className="text-sm font-bold font-mono text-slate-900">{formatPkr(s.netEquity)}</div>
                </div>
                <div className="text-[11px] text-slate-600 flex justify-between pt-2 border-t border-slate-100">
                  <span>Capital: {formatPkr(s.capitalIn)}</span>
                  <span>Drawings: {formatPkr(s.drawings)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'expense_budgets' && (
        <div className="space-y-5">
          <form onSubmit={handleSaveBudget} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Expense Category</label>
              <select value={budgetForm.category} onChange={(e) => setBudgetForm({ ...budgetForm, category: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option>Travel</option><option>Utilities</option><option>Payroll</option><option>Software</option><option>Logistics</option><option>Operations</option><option>Marketing</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Monthly Limit (PKR)</label>
              <input required type="number" min="1" value={budgetForm.monthlyLimit} onChange={(e) => setBudgetForm({ ...budgetForm, monthlyLimit: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Approval Threshold (PKR)</label>
              <input required type="number" min="0" value={budgetForm.requiresApprovalAbove} onChange={(e) => setBudgetForm({ ...budgetForm, requiresApprovalAbove: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Save Budget Rule</button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {extensions.expenseBudgets.map((b) => {
              const spent = spentByCategory.get(b.category) || 0;
              const pct = b.monthlyLimit > 0 ? Math.min(100, (spent / b.monthlyLimit) * 100) : 0;
              const over = spent > b.monthlyLimit;
              return (
                <div key={b.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">{b.category} ({currentMonth})</span>
                    {over && <span className="text-red-700 font-semibold flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Over Budget</span>}
                  </div>
                  <div className="text-xs font-mono text-slate-600">{formatPkr(spent)} / {formatPkr(b.monthlyLimit)}</div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${over ? 'bg-red-600' : pct > 80 ? 'bg-amber-500' : 'bg-emerald-600'}`} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[11px] text-slate-500">Approval required above {formatPkr(b.requiresApprovalAbove)}</div>
                </div>
              );
            })}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">Expense Approval Queue (Live ERP Expenses)</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Title</th>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4">Approval</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {expenses.slice(0, 25).map((ex) => {
                    const appr = extensions.expenseApprovals[ex.id];
                    const statusLabel = appr?.status || ex.status;
                    return (
                      <tr key={ex.id}>
                        <td className="py-2 px-4 font-mono">{ex.expenseDate}</td>
                        <td className="py-2 px-4 font-medium text-slate-900">{ex.title}</td>
                        <td className="py-2 px-4 text-slate-600">{ex.category}</td>
                        <td className="py-2 px-4 text-right font-mono font-semibold">{formatPkr(ex.amount)}</td>
                        <td className="py-2 px-4 capitalize font-mono text-[11px]">{statusLabel}</td>
                        <td className="py-2 px-4 text-right space-x-1">
                          <button type="button" onClick={() => void setExpenseApproval(ex.id, 'approved')} className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                            <CheckCircle2 className="w-3 h-3" /> Approve
                          </button>
                          <button type="button" onClick={() => void setExpenseApproval(ex.id, 'rejected')} className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-red-50 text-red-800 border border-red-200 rounded">
                            <XCircle className="w-3 h-3" /> Reject
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {expenses.length === 0 && (
                    <tr><td colSpan={6} className="py-8 text-center text-slate-500">No expenses logged in Finance &amp; Expenses yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
