import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  CurrencyCode,
  Customer,
  Invoice,
  SalesmanDocument,
  SalesRep,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  DEFAULT_CREDIT_POLICY,
  computeOutstandingMaps,
  isClosingDayReached,
  normalizePolicyKey,
  type CreditLimitRule,
  type CreditPolicyConfig,
} from '../../lib/creditPolicyEngine';
import {
  clearCreditPolicyLedger,
  fetchCreditPolicy,
  saveCreditPolicy,
} from '../../lib/serverAuthClient';

interface CreditLimitsPolicyViewProps {
  role: UserRole;
  companyName: string;
  currency: CurrencyCode;
  customers: Customer[];
  salesmen: SalesmanDocument[];
  salesReps: SalesRep[];
  invoices: Invoice[];
  onOpenReminders?: () => void;
}

type PolicyTab = 'med_rep' | 'salesman' | 'party';

interface EntityRow {
  key: string;
  name: string;
  code?: string;
  used: number;
  baseLimit: number;
  rule?: CreditLimitRule;
}

export function CreditLimitsPolicyView({
  role,
  companyName,
  currency,
  customers,
  salesmen,
  salesReps,
  invoices,
  onOpenReminders,
}: CreditLimitsPolicyViewProps) {
  const canEdit = rbac.isManagerOrAdmin(role);
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonthKey = todayIso.slice(0, 7);

  const [policy, setPolicy] = useState<CreditPolicyConfig>(DEFAULT_CREDIT_POLICY);
  const [activeTab, setActiveTab] = useState<PolicyTab>('med_rep');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearingKey, setClearingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [customName, setCustomName] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [customLimit, setCustomLimit] = useState('');
  const [customClosingDay, setCustomClosingDay] = useState('');

  const loadPolicy = async () => {
    setLoading(true);
    try {
      const data = await fetchCreditPolicy();
      setPolicy(data);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load credit policy.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPolicy();
  }, []);

  const outstanding = useMemo(() => computeOutstandingMaps(invoices), [invoices]);

  const bucketKey: 'medRepLimits' | 'salesmanLimits' | 'partyLimits' =
    activeTab === 'med_rep'
      ? 'medRepLimits'
      : activeTab === 'salesman'
      ? 'salesmanLimits'
      : 'partyLimits';

  const findRuleInList = (
    rules: CreditLimitRule[],
    ...keys: Array<string | undefined | null>
  ): CreditLimitRule | undefined => {
    const norms = keys.map(normalizePolicyKey).filter(Boolean);
    return rules.find((r) => {
      const rk = normalizePolicyKey(r.key);
      const rn = normalizePolicyKey(r.name);
      const rc = normalizePolicyKey(r.code);
      return norms.some((k) => k === rk || k === rn || (rc && k === rc));
    });
  };

  const rows = useMemo<EntityRow[]>(() => {
    const map = new Map<string, EntityRow>();
    const addRow = (entry: EntityRow) => {
      const norm = normalizePolicyKey(entry.key || entry.name);
      if (!norm) return;
      if (!map.has(norm)) {
        map.set(norm, { ...entry, key: norm });
      }
    };

    if (activeTab === 'med_rep') {
      salesReps.forEach((rep) => {
        const name = rep.repName;
        const rule = findRuleInList(policy.medRepLimits, rep.repCode, name, rep.id);
        addRow({
          key: normalizePolicyKey(name),
          name,
          code: rep.repCode,
          used: outstanding.byMedRep.get(normalizePolicyKey(name)) || 0,
          baseLimit: 0,
          rule,
        });
      });
      policy.medRepLimits.forEach((r) => {
        addRow({
          key: r.key,
          name: r.name,
          code: r.code,
          used: outstanding.byMedRep.get(normalizePolicyKey(r.name)) || 0,
          baseLimit: 0,
          rule: r,
        });
      });
    } else if (activeTab === 'salesman') {
      salesmen.forEach((sm) => {
        const rule = findRuleInList(policy.salesmanLimits, sm.salesmanCode, sm.name, sm.id);
        const used = Math.max(
          outstanding.bySalesman.get(normalizePolicyKey(sm.name)) || 0,
          outstanding.bySalesman.get(normalizePolicyKey(sm.salesmanCode)) || 0
        );
        addRow({
          key: normalizePolicyKey(sm.salesmanCode || sm.name),
          name: sm.name,
          code: sm.salesmanCode,
          used,
          baseLimit: 0,
          rule,
        });
      });
      policy.salesmanLimits.forEach((r) => {
        addRow({
          key: r.key,
          name: r.name,
          code: r.code,
          used: Math.max(
            outstanding.bySalesman.get(normalizePolicyKey(r.name)) || 0,
            r.code ? outstanding.bySalesman.get(normalizePolicyKey(r.code)) || 0 : 0
          ),
          baseLimit: 0,
          rule: r,
        });
      });
    } else {
      customers.forEach((c) => {
        const displayName = c.company || c.name;
        const rule = findRuleInList(policy.partyLimits, c.id, c.custCode, displayName, c.name);
        const usedInv = Math.max(
          outstanding.byParty.get(normalizePolicyKey(c.id)) || 0,
          outstanding.byParty.get(normalizePolicyKey(displayName)) || 0
        );
        addRow({
          key: normalizePolicyKey(c.id || c.custCode || displayName),
          name: displayName,
          code: c.custCode,
          used: Math.max(Number(c.balance) || 0, usedInv),
          baseLimit: Number(c.creditLimit) || 0,
          rule,
        });
      });
      policy.partyLimits.forEach((r) => {
        addRow({
          key: r.key,
          name: r.name,
          code: r.code,
          used: outstanding.byParty.get(normalizePolicyKey(r.name)) || 0,
          baseLimit: 0,
          rule: r,
        });
      });
    }

    const q = search.trim().toLowerCase();
    return Array.from(map.values())
      .filter((r) => {
        if (!q) return true;
        return r.name.toLowerCase().includes(q) || (r.code || '').toLowerCase().includes(q);
      })
      .sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
  }, [activeTab, customers, salesmen, salesReps, policy, outstanding, search]);

  const updateRuleField = (
    row: EntityRow,
    patch: Partial<Pick<CreditLimitRule, 'creditLimit' | 'closingDay' | 'clearedMonthKey'>>
  ) => {
    setPolicy((prev) => {
      const list = [...prev[bucketKey]];
      const existingIdx = list.findIndex(
        (r) =>
          normalizePolicyKey(r.key) === normalizePolicyKey(row.key) ||
          normalizePolicyKey(r.name) === normalizePolicyKey(row.name) ||
          (row.code && normalizePolicyKey(r.code) === normalizePolicyKey(row.code))
      );
      if (existingIdx >= 0) {
        list[existingIdx] = {
          ...list[existingIdx],
          ...patch,
          updatedAt: new Date().toISOString(),
        };
      } else {
        list.push({
          key: row.key,
          name: row.name,
          code: row.code,
          creditLimit: patch.creditLimit ?? row.baseLimit ?? 0,
          closingDay: patch.closingDay,
          clearedMonthKey: patch.clearedMonthKey,
          updatedAt: new Date().toISOString(),
        });
      }
      return { ...prev, [bucketKey]: list };
    });
  };

  const removeCustomRule = (ruleKey: string) => {
    setPolicy((prev) => ({
      ...prev,
      [bucketKey]: prev[bucketKey].filter((r) => normalizePolicyKey(r.key) !== normalizePolicyKey(ruleKey)),
    }));
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const name = customName.trim();
    if (!name) return;
    const key = normalizePolicyKey(customCode.trim() || name);
    const limitVal = Math.max(0, Number(customLimit) || 0);
    const closingVal = Number(customClosingDay);
    const closingDay =
      Number.isFinite(closingVal) && closingVal >= 1 && closingVal <= 31
        ? Math.round(closingVal)
        : undefined;

    setPolicy((prev) => {
      const list = prev[bucketKey].filter((r) => normalizePolicyKey(r.key) !== key);
      list.push({
        key,
        name,
        code: customCode.trim() || undefined,
        creditLimit: limitVal,
        closingDay,
        updatedAt: new Date().toISOString(),
      });
      return { ...prev, [bucketKey]: list };
    });
    setCustomName('');
    setCustomCode('');
    setCustomLimit('');
    setCustomClosingDay('');
    setFeedback({ type: 'ok', text: `Added "${name}" — click Save Policy to persist.` });
  };

  const handleSave = async () => {
    if (!canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveCreditPolicy(policy);
      setPolicy(saved);
      setFeedback({
        type: 'ok',
        text: 'Credit limits & monthly closing day saved. Operators will be blocked on Normal Invoices automatically.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save credit policy.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClearMonth = async (row: EntityRow) => {
    if (!canEdit) return;
    setClearingKey(row.key);
    setFeedback(null);
    try {
      const updated = await clearCreditPolicyLedger({
        bucket: activeTab,
        key: row.rule?.key || row.key,
        name: row.name,
        monthKey: currentMonthKey,
      });
      setPolicy(updated);
      setFeedback({
        type: 'ok',
        text: `Marked "${row.name}" ledger cleared for ${currentMonthKey}. Normal Invoice unlocked for this month.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not mark ledger cleared.',
      });
    } finally {
      setClearingKey(null);
    }
  };

  const globalClosingReached = isClosingDayReached(todayIso, policy.globalClosingDay);

  if (!canEdit) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">Credit Policy Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Administrators and Managers can configure Med.Rep, Salesman, and Party credit limits or closing day rules.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Global Monthly Closing Day Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              <span>Credit Limits &amp; Monthly Closing Day Policy</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {companyName} — Set Med.Rep, Salesman &amp; Party credit limits and choose a Monthly Closing Day (ledger clear date).
              After the closing day, operators cannot make a <strong>Normal Invoice</strong> if unpaid balance remains.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadPolicy}
              disabled={loading || saving}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            {onOpenReminders && (
              <button
                type="button"
                onClick={onOpenReminders}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Closing Day Reminders</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Policy'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Monthly Closing Day (Ledger Clear Tareekh)
            </label>
            <select
              value={policy.globalClosingDay || ''}
              onChange={(e) =>
                setPolicy((prev) => ({
                  ...prev,
                  globalClosingDay: e.target.value ? Number(e.target.value) : null,
                }))
              }
              className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="">Disabled (No monthly closing block)</option>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  Day {d} of every month ({d} tareekh)
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <label className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={policy.blockOperatorAfterClosingDay}
                onChange={(e) =>
                  setPolicy((prev) => ({
                    ...prev,
                    blockOperatorAfterClosingDay: e.target.checked,
                  }))
                }
                className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
              />
              <span className="text-xs font-medium text-slate-800">
                Block Normal Invoice after Closing Day if unpaid
              </span>
            </label>
          </div>

          <div className="flex items-center">
            {policy.globalClosingDay ? (
              <div
                className={`w-full px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
                  globalClosingReached
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {globalClosingReached ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <CalendarClock className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {globalClosingReached
                    ? `Closing Day ${policy.globalClosingDay} active today (${todayIso}). Unpaid ledgers blocked on Normal Invoice.`
                    : `Closing Day ${policy.globalClosingDay} upcoming (today: ${todayIso}).`}
                </span>
              </div>
            ) : (
              <div className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                Select a day (1–31) to enforce monthly ledger clearing.
              </div>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </section>

      {/* Tabs + Entity Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'med_rep', label: 'Med.Rep Credit Limits' },
                { id: 'salesman', label: 'Salesman Credit Limits' },
                { id: 'party', label: 'Party Credit Limits' },
              ] as Array<{ id: PolicyTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or code..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {/* Add Custom Rule Form */}
        <form
          onSubmit={handleAddCustom}
          className="px-4 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end"
        >
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Add {activeTab === 'med_rep' ? 'Med.Rep' : activeTab === 'salesman' ? 'Salesman' : 'Party'} Name
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="e.g. AHMED KHAN"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Code (Optional)</label>
            <input
              type="text"
              value={customCode}
              onChange={(e) => setCustomCode(e.target.value)}
              placeholder="SM-0001 / MR-01"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Credit Limit ({currency})</label>
            <input
              type="number"
              min="0"
              step="100"
              value={customLimit}
              onChange={(e) => setCustomLimit(e.target.value)}
              placeholder="e.g. 250000"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Custom Closing Day (1–31)</label>
            <input
              type="number"
              min="1"
              max="31"
              value={customClosingDay}
              onChange={(e) => setCustomClosingDay(e.target.value)}
              placeholder="Global default"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Entry</span>
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700 uppercase">
                <th className="px-4 py-2.5">Name / Code</th>
                <th className="px-4 py-2.5 text-right">Unpaid Balance</th>
                <th className="px-4 py-2.5 text-right">Credit Limit ({currency})</th>
                <th className="px-4 py-2.5">Closing Day</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    <Users className="w-6 h-6 mx-auto mb-2 text-slate-300" />
                    No matching entries found. Add a custom entry above.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const limit =
                    row.rule && row.rule.creditLimit > 0
                      ? row.rule.creditLimit
                      : row.baseLimit;
                  const closingDay = row.rule?.closingDay || policy.globalClosingDay || null;
                  const overLimit = limit > 0 && row.used > limit;
                  const isCleared = row.rule?.clearedMonthKey === currentMonthKey;
                  const closingBlocked =
                    policy.blockOperatorAfterClosingDay &&
                    closingDay !== null &&
                    isClosingDayReached(todayIso, closingDay) &&
                    row.used > 0 &&
                    !isCleared;
                  const usagePct = limit > 0 ? Math.min(100, Math.round((row.used / limit) * 100)) : 0;

                  return (
                    <tr key={row.key} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{row.name}</div>
                        {row.code && (
                          <div className="text-[11px] font-mono text-slate-500">{row.code}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        <span className={row.used > 0 ? 'font-semibold text-slate-900' : 'text-slate-400'}>
                          {formatMoney(row.used, currency)}
                        </span>
                        {limit > 0 && (
                          <div className="w-24 ml-auto mt-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${
                                overLimit
                                  ? 'bg-rose-600'
                                  : usagePct >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                              }`}
                              style={{ width: `${usagePct}%` }}
                            />
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="100"
                          value={row.rule ? row.rule.creditLimit : row.baseLimit || ''}
                          placeholder="0 (No limit)"
                          onChange={(e) =>
                            updateRuleField(row, {
                              creditLimit: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          aria-label={`Credit limit for ${row.name}`}
                          className="w-32 px-2.5 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg bg-white"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <select
                          value={row.rule?.closingDay || ''}
                          onChange={(e) =>
                            updateRuleField(row, {
                              closingDay: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          aria-label={`Closing day for ${row.name}`}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">
                            {policy.globalClosingDay ? `Global (${policy.globalClosingDay})` : 'Off'}
                          </option>
                          {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                            <option key={d} value={d}>
                              Day {d}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2.5">
                        {isCleared ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                            <CheckCircle2 className="w-3 h-3" />
                            Cleared {currentMonthKey}
                          </span>
                        ) : closingBlocked ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-100 text-rose-800">
                            <Lock className="w-3 h-3" />
                            Closing Locked
                          </span>
                        ) : overLimit ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-900">
                            <AlertTriangle className="w-3 h-3" />
                            Over Limit
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-emerald-700">OK</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        {row.used > 0 && !isCleared && (
                          <button
                            type="button"
                            onClick={() => handleClearMonth(row)}
                            disabled={clearingKey === row.key}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{clearingKey === row.key ? '...' : 'Clear Month'}</span>
                          </button>
                        )}
                        {row.rule && (
                          <button
                            type="button"
                            onClick={() => removeCustomRule(row.rule!.key)}
                            title="Remove override"
                            className="inline-flex items-center p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
      </section>
    </div>
  );
}
