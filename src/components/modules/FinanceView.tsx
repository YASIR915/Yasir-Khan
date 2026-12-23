import React, { useMemo, useState } from 'react';
import { Plus, Search, CheckCircle2, XCircle, Trash2, X, AlertTriangle, Wallet, Save } from 'lucide-react';
import {
  CurrencyCode,
  Customer,
  DistributionSale,
  Expense,
  ExpenseCategory,
  ExpenseStatus,
  Invoice,
  PurchaseOrder,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveInvoiceParties,
} from '../../lib/dualAccount';
import { ActorContext, createExpense, deleteExpense, updateExpenseStatus } from '../../lib/erpService';
import {
  checkExpenseBudgetImpact,
  computeExpenseBudgetStatuses,
  loadExpenseBudgets,
  saveExpenseBudgets,
  type ExpenseBudgetMap,
} from '../../lib/opsEnhancementsEngine';

interface FinanceViewProps {
  role: UserRole;
  actor: ActorContext;
  currency: CurrencyCode;
  customers?: Customer[];
  distributionSales?: DistributionSale[];
  expenses: Expense[];
  invoices: Invoice[];
  purchaseOrders: PurchaseOrder[];
  onReload: () => Promise<void>;
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Operations',
  'Payroll',
  'Logistics',
  'Utilities',
  'Marketing',
  'Software',
  'Other',
];

const EXP_STATUS_STYLE: Record<ExpenseStatus, { label: string; colorClass: string }> = {
  pending: { label: 'Pending Review', colorClass: 'text-amber-700 font-medium' },
  approved: { label: 'Approved', colorClass: 'text-blue-700 font-medium' },
  reimbursed: { label: 'Reimbursed', colorClass: 'text-green-700 font-medium' },
  rejected: { label: 'Rejected', colorClass: 'text-red-700' },
};

export function FinanceView({
  role,
  actor,
  currency,
  customers = [],
  distributionSales = [],
  expenses,
  invoices,
  purchaseOrders,
  onReload,
}: FinanceViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ExpenseStatus>('all');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [budgetMonth, setBudgetMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [budgets, setBudgets] = useState<ExpenseBudgetMap>(() => loadExpenseBudgets());
  const [showBudgetEditor, setShowBudgetEditor] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState<ExpenseBudgetMap>(() => loadExpenseBudgets());

  const [form, setForm] = useState({
    title: '',
    category: 'Operations' as ExpenseCategory,
    amount: 0,
    vendorName: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    notes: '',
  });

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, distributionSales),
    [customers, distributionSales]
  );

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices
      .map((inv) => ({ inv, resolved: resolveInvoiceParties(inv, unifiedParties) }))
      .filter(({ inv, resolved }) => {
        if (
          !matchesPartyFilter(
            {
              originalCode: resolved.originalCode,
              originalName: resolved.originalName,
              settlementCode: resolved.settlementCode,
              settlementName: resolved.settlementName,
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
        if (!q) return true;
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          resolved.originalName.toLowerCase().includes(q) ||
          resolved.settlementName.toLowerCase().includes(q)
        );
      });
  }, [invoices, unifiedParties, search, accountOnFilter, originalPartyFilter, settlementPartyFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.vendorName.toLowerCase().includes(q) ||
        e.submittedByName.toLowerCase().includes(q)
      );
    });
  }, [expenses, search, statusFilter]);

  const paidInflow = invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.totalAmount, 0);
  const procurementOutflow = purchaseOrders
    .filter((p) => p.status === 'approved' || p.status === 'received')
    .reduce((s, p) => s + p.totalAmount, 0);
  const approvedExpenses = expenses
    .filter((e) => e.status === 'approved' || e.status === 'reimbursed')
    .reduce((s, e) => s + e.amount, 0);

  const budgetStatuses = useMemo(
    () => computeExpenseBudgetStatuses(EXPENSE_CATEGORIES, expenses, budgets, budgetMonth),
    [expenses, budgets, budgetMonth]
  );

  const modalBudgetImpact = useMemo(
    () =>
      checkExpenseBudgetImpact({
        category: form.category,
        newAmount: form.amount,
        expenseDate: form.expenseDate,
        expenses,
        budgets,
      }),
    [form.category, form.amount, form.expenseDate, expenses, budgets]
  );

  const handleSaveBudgets = () => {
    const cleaned: ExpenseBudgetMap = {};
    EXPENSE_CATEGORIES.forEach((cat) => {
      const val = Number(budgetDraft[cat]) || 0;
      if (val > 0) cleaned[cat] = Math.round(val * 100) / 100;
    });
    setBudgets(cleaned);
    saveExpenseBudgets(cleaned);
    setShowBudgetEditor(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await createExpense(actor, form);
      setShowModal(false);
      setForm({
        title: '',
        category: 'Operations',
        amount: 0,
        vendorName: '',
        expenseDate: new Date().toISOString().slice(0, 10),
        notes: '',
      });
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit expense.');
    } finally {
      setBusy(false);
    }
  };

  const handleStatus = async (exp: Expense, next: ExpenseStatus) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateExpenseStatus(actor, exp, next);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Permission denied updating expense.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* P&L Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Realized Sales Inflow</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-green-700 tabular-nums">
            {formatMoney(paidInflow, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Committed Procurement Spend</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(procurementOutflow, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Approved Operating Expenses</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(approvedExpenses, currency)}
          </div>
        </div>
      </section>

      {/* Monthly Expense Budgets & Alerts (#10) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-slate-700" />
              <span>Monthly Expense Budgets &amp; Limit Alerts</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Amber warning at 80% used · Red alert at 100% exceeded (non-rejected claims).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={budgetMonth}
              onChange={(e) => setBudgetMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
            {rbac.canApproveExpense(role) && (
              showBudgetEditor ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setBudgetDraft(budgets);
                      setShowBudgetEditor(false);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveBudgets}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Budgets</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setBudgetDraft(budgets);
                    setShowBudgetEditor(true);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Edit Budgets
                </button>
              )
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {budgetStatuses.map((st) => {
            const barWidth = Math.min(100, st.pctUsed);
            const barClass =
              st.status === 'exceeded'
                ? 'bg-rose-600'
                : st.status === 'warning'
                ? 'bg-amber-500'
                : st.status === 'ok'
                ? 'bg-emerald-600'
                : 'bg-slate-200';
            const cardBorder =
              st.status === 'exceeded'
                ? 'border-rose-300 bg-rose-50/50'
                : st.status === 'warning'
                ? 'border-amber-300 bg-amber-50/50'
                : 'border-slate-200 bg-slate-50/40';
            return (
              <div key={st.category} className={`border rounded-lg p-3 space-y-2 ${cardBorder}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">{st.category}</span>
                  {st.status === 'exceeded' && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-rose-700">
                      <AlertTriangle className="w-3 h-3" /> Exceeded
                    </span>
                  )}
                  {st.status === 'warning' && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-800">
                      <AlertTriangle className="w-3 h-3" /> {st.pctUsed}%
                    </span>
                  )}
                  {st.status === 'ok' && (
                    <span className="text-[10px] font-semibold text-emerald-700">{st.pctUsed}%</span>
                  )}
                </div>

                {showBudgetEditor ? (
                  <input
                    type="number"
                    min={0}
                    step="100"
                    placeholder="Monthly limit"
                    value={budgetDraft[st.category] ?? ''}
                    onChange={(e) =>
                      setBudgetDraft((prev) => ({
                        ...prev,
                        [st.category]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                ) : (
                  <>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full transition-all ${barClass}`} style={{ width: `${barWidth}%` }} />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-slate-700">{formatMoney(st.spent, currency)}</span>
                      <span className="text-slate-500">
                        {st.budget > 0 ? `/ ${formatMoney(st.budget, currency)}` : 'No limit'}
                      </span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'pending', 'approved', 'reimbursed', 'rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'All Claims' : EXP_STATUS_STYLE[st].label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search expense or payee..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setShowModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Submit Expense</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Invoice Settlement & Dual Account Ledger */}
      {invoices.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Invoice Settlements &amp; Dual Account Routing
              </h3>
              <p className="text-xs text-slate-500">
                Original Party holds Sales &amp; Approval; Settlement Party receives Payment entries when Account On = Fake.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={accountOnFilter}
                onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="ALL">Account On: All</option>
                <option value="normal">Normal Only</option>
                <option value="fake">Fake (Dual Account)</option>
              </select>
              <input
                type="text"
                value={originalPartyFilter}
                onChange={(e) => setOriginalPartyFilter(e.target.value)}
                placeholder="Filter Original Party..."
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-40"
              />
              <input
                type="text"
                value={settlementPartyFilter}
                onChange={(e) => setSettlementPartyFilter(e.target.value)}
                placeholder="Filter Settlement Party..."
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-40"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2.5 px-4">INV#</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Original Party (Sales &amp; Approval)</th>
                  <th className="py-2.5 px-4">Account On</th>
                  <th className="py-2.5 px-4">Settlement / Payment Party</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredInvoices.slice(0, 50).map(({ inv, resolved }) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4 font-mono font-semibold text-slate-900">{inv.invoiceNumber}</td>
                    <td className="py-2 px-4 font-mono text-slate-500">{inv.issueDate}</td>
                    <td className="py-2 px-4 font-medium text-slate-900">{resolved.originalName}</td>
                    <td className="py-2 px-4 font-semibold">
                      {resolved.isFake ? (
                        <span className="text-amber-700">Fake</span>
                      ) : (
                        <span className="text-teal-700">Normal</span>
                      )}
                    </td>
                    <td className="py-2 px-4">
                      {resolved.isFake ? (
                        <span className="font-semibold text-amber-800">{resolved.settlementName}</span>
                      ) : (
                        <span className="text-slate-500">Same as Original</span>
                      )}
                    </td>
                    <td className="py-2 px-4 uppercase font-medium text-slate-700">{inv.status}</td>
                    <td className="py-2 px-4 text-right font-mono font-semibold text-slate-900">
                      {formatMoney(inv.totalAmount, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Expense Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Title / Payee</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Submitted By</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filtered.map((exp) => {
                const meta = EXP_STATUS_STYLE[exp.status];
                const canReview = rbac.canApproveExpense(role) && exp.status === 'pending';
                const canReimburse = rbac.canApproveExpense(role) && exp.status === 'approved';
                return (
                  <tr key={exp.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900">{exp.title}</div>
                      <div className="text-xs text-slate-500">{exp.vendorName}</div>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">{exp.category}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-700">{exp.submittedByName}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums">{exp.expenseDate}</td>
                    <td className={`py-2.5 px-4 text-xs ${meta.colorClass}`}>{meta.label}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900 tabular-nums">
                      {formatMoney(exp.amount, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {canReview && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleStatus(exp, 'approved')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-green-700 hover:bg-green-50 rounded-md"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleStatus(exp, 'rejected')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </>
                        )}
                        {canReimburse && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStatus(exp, 'reimbursed')}
                            className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md"
                          >
                            Mark Reimbursed
                          </button>
                        )}
                        {rbac.canDeleteRecord(role) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              await deleteExpense(actor, exp);
                              await onReload();
                              setBusy(false);
                            }}
                            aria-label={`Delete ${exp.title}`}
                            className="p-1 text-slate-400 hover:text-red-700 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-slate-500">
                    {role === 'employee'
                      ? 'You have not submitted any expense claims yet.'
                      : 'No expense claims match your filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Submit Expense Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Submit Expense Claim</h3>
              <button type="button" onClick={() => setShowModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expense Title</label>
                <input required maxLength={140} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Regional Courier Freight" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount ({currency})</label>
                  <input type="number" min="0.01" step="0.01" required value={form.amount || ''} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company / Payee</label>
                  <input required maxLength={120} value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input type="date" required value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Justification / Notes</label>
                <input maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              {modalBudgetImpact.level !== 'none' && (
                <div
                  className={`p-2.5 rounded-lg border text-xs font-medium flex items-start gap-2 ${
                    modalBudgetImpact.level === 'exceeded'
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>
                      {modalBudgetImpact.level === 'exceeded' ? 'Budget Limit Exceeded!' : 'Approaching Monthly Limit:'}
                    </strong>{' '}
                    Submitting this will bring <strong>{form.category}</strong> to{' '}
                    <span className="font-mono font-semibold">{formatMoney(modalBudgetImpact.projectedSpent, currency)}</span>{' '}
                    ({modalBudgetImpact.pct}%) of its{' '}
                    <span className="font-mono font-semibold">{formatMoney(modalBudgetImpact.budget, currency)}</span> budget.
                  </span>
                </div>
              )}
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Submitting...' : 'Submit Claim'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
