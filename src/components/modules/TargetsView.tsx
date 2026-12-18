import { useMemo, useState } from 'react';
import { Download, FileText, MessageCircle, Plus, Target, Trash2 } from 'lucide-react';
import {
  Customer,
  CustomerTarget,
  DistributionSale,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveDistributionSaleParties,
} from '../../lib/dualAccount';
import {
  ActorContext,
  deleteCustomerTarget,
  saveCustomerTarget,
} from '../../lib/erpService';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from '../../lib/itemGroups';

interface TargetsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  itemRates?: ItemNetRate[];
  customers?: Customer[];
  sales: DistributionSale[];
  customerTargets: CustomerTarget[];
  onReload: () => Promise<void>;
}

export function TargetsView({
  role,
  actor,
  companyName,
  companies,
  settings,
  itemRates = [],
  customers = [],
  sales,
  customerTargets,
  onReload,
}: TargetsViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canManageTargets = rbac.canManageTargets(role);
  const [salesMonthScope, setSalesMonthScope] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );
  const isCustomDateRange = Boolean(fromDate || toDate);
  const activePeriodText = isCustomDateRange
    ? `${fromDate || 'Start'} to ${toDate || 'Latest'}`
    : salesMonthScope;

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, sales),
    [customers, sales]
  );

  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [selectedCustCode, setSelectedCustCode] = useState('');
  const [customCustCode, setCustomCustCode] = useState('');
  const [customCustName, setCustomCustName] = useState('');
  const [selectedCompanies, setSelectedCompanies] = useState<string[]>(['LISKO', 'STERIES']);
  const [investedAmount, setInvestedAmount] = useState('100000');
  const [targetAmount, setTargetAmount] = useState('300000');
  const [periodLabel, setPeriodLabel] = useState('2026');
  const [targetNotes, setTargetNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const months = useMemo(
    () => Array.from(new Set(sales.map((s) => s.monthKey).filter(Boolean))).sort(),
    [sales]
  );

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    sales.forEach((s) => {
      if (s.company) set.add(s.company.toUpperCase());
    });
    return Array.from(set);
  }, [companies, sales]);

  const scopedSales = useMemo(
    () =>
      sales.filter((s) => {
        if (isCustomDateRange) {
          const d = s.isoDate || s.date || '';
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
        } else if (salesMonthScope !== 'ALL' && s.monthKey !== salesMonthScope) {
          return false;
        }
        if (!doesSaleMatchGroupFilter(s, groupFilter, groupLookup)) return false;
        return true;
      }),
    [sales, salesMonthScope, isCustomDateRange, fromDate, toDate, groupFilter, groupLookup]
  );

  const customerDirectory = useMemo(() => {
    const map = new Map<string, { custCode: string; custName: string; area: string; actualSales: number }>();
    sales.forEach((s) => {
      if (!map.has(s.custCode)) {
        map.set(s.custCode, {
          custCode: s.custCode,
          custName: s.custName,
          area: `${s.custAdd1}, ${s.custAdd2}`,
          actualSales: 0,
        });
      }
    });
    scopedSales.forEach((s) => {
      const entry = map.get(s.custCode);
      if (entry) entry.actualSales += s.netValue;
    });
    return Array.from(map.values()).sort((a, b) => a.custName.localeCompare(b.custName));
  }, [sales, scopedSales]);

  // Compute actual sales per target filtering by target's selected companies!
  const targetRows = useMemo(() => {
    return customerTargets
      .map((t) => {
        const comps = (t.companies && t.companies.length > 0 ? t.companies : []).map((c) => c.toUpperCase());
        const matched = scopedSales.filter((s) => {
          if (s.custCode !== t.custCode) return false;
          if (comps.length === 0) return true;
          return comps.includes((s.company || 'LISKO').toUpperCase());
        });
        const actual = matched.reduce((sum, s) => sum + s.netValue, 0);
        const groupSet = new Set<string>();
        matched.forEach((s) => {
          const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
          if (resolvedGrp.itemGroup) groupSet.add(resolvedGrp.itemGroup);
        });
        const groupSummary = Array.from(groupSet).sort().join(', ') || '—';

        const remaining = Math.max(0, t.targetAmount - actual);
        const pct = t.targetAmount > 0 ? (actual / t.targetAmount) * 100 : 0;
        const resolved = resolveDistributionSaleParties(
          { custCode: t.custCode, custName: t.custName },
          unifiedParties
        );
        return {
          ...t,
          companyLabel: comps.length > 0 ? comps.join(' + ') : 'All Companies',
          groupSummary,
          actualSales: actual,
          remaining,
          pct,
          accountOn: resolved.accountOn,
          isFake: resolved.isFake,
          settlementName: resolved.settlementName,
          resolvedParties: resolved,
        };
      })
      .filter((row) =>
        matchesPartyFilter(row.resolvedParties, {
          accountOnFilter,
          originalQuery: originalPartyFilter,
          settlementQuery: settlementPartyFilter,
        })
      )
      .sort((a, b) => b.targetAmount - a.targetAmount);
  }, [
    customerTargets,
    scopedSales,
    groupLookup,
    unifiedParties,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
  ]);

  const summary = useMemo(() => {
    const totalInvested = targetRows.reduce((s, r) => s + r.investedAmount, 0);
    const totalTarget = targetRows.reduce((s, r) => s + r.targetAmount, 0);
    const totalAchieved = targetRows.reduce((s, r) => s + r.actualSales, 0);
    const overallPct = totalTarget > 0 ? (totalAchieved / totalTarget) * 100 : 0;
    return { totalInvested, totalTarget, totalAchieved, overallPct };
  }, [targetRows]);

  const toggleCompany = (comp: string) => {
    setSelectedCompanies((prev) =>
      prev.includes(comp) ? prev.filter((c) => c !== comp) : [...prev, comp]
    );
  };

  const resetForm = () => {
    setEditingId(undefined);
    setSelectedCustCode('');
    setCustomCustCode('');
    setCustomCustName('');
    setSelectedCompanies(['LISKO', 'STERIES']);
    setInvestedAmount('100000');
    setTargetAmount('300000');
    setPeriodLabel('2026');
    setTargetNotes('');
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const chosen = customerDirectory.find((c) => c.custCode === selectedCustCode);
    const custCode = (chosen ? chosen.custCode : customCustCode).trim();
    const custName = (chosen ? chosen.custName : customCustName).trim();

    if (!custCode || !custName) {
      setFeedback({ kind: 'error', text: 'Select a customer or enter customer code and name.' });
      return;
    }

    setSaving(true);
    try {
      await saveCustomerTarget(actor, {
        id: editingId,
        custCode,
        custName,
        companies: selectedCompanies,
        investedAmount: Math.max(0, Number(investedAmount) || 0),
        targetAmount: Math.max(0, Number(targetAmount) || 0),
        periodLabel: periodLabel.trim() || '2026',
        notes: targetNotes.trim(),
      });
      setFeedback({
        kind: 'success',
        text: `Saved PKR target for ${custName} (${selectedCompanies.join(' + ') || 'All Companies'}).`,
      });
      resetForm();
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save customer target.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (row: CustomerTarget) => {
    setEditingId(row.id);
    const exists = customerDirectory.some((c) => c.custCode === row.custCode);
    if (exists) {
      setSelectedCustCode(row.custCode);
    } else {
      setSelectedCustCode('');
      setCustomCustCode(row.custCode);
      setCustomCustName(row.custName);
    }
    setSelectedCompanies(row.companies && row.companies.length > 0 ? row.companies : availableCompanies);
    setInvestedAmount(String(row.investedAmount));
    setTargetAmount(String(row.targetAmount));
    setPeriodLabel(row.periodLabel || '2026');
    setTargetNotes(row.notes || '');
  };

  const handleDelete = async (row: CustomerTarget) => {
    setFeedback(null);
    try {
      await deleteCustomerTarget(actor, row.id, row.custName);
      setFeedback({ kind: 'success', text: `Removed target for ${row.custName}.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete target.' });
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Code',
      'Original Party (Sales/Approval)',
      'Account On',
      'Settlement Party',
      'Companies',
      'Item Groups',
      'Period',
      'Invested (PKR)',
      'Target (PKR)',
      'Actual Sales (PKR)',
      'Remaining (PKR)',
      'Achievement %',
    ];
    const rows = targetRows.map((r) => [
      r.custCode,
      r.custName,
      r.isFake ? 'Fake' : 'Normal',
      r.isFake ? r.settlementName : r.custName,
      r.companyLabel,
      r.groupSummary,
      r.periodLabel,
      Math.round(r.investedAmount),
      Math.round(r.targetAmount),
      Math.round(r.actualSales),
      Math.round(r.remaining),
      `${r.pct.toFixed(1)}%`,
    ]);
    const file = `atlas_erp_customer_targets_${new Date().toISOString().slice(0, 10)}`;
    const reportTitle = 'Multi-Company Customer Targets Report (PKR)';
    const grpNote = groupFilter === 'ALL' ? 'All Groups' : groupFilter.replace('::', ' / ');
    const subtitle = `Period: ${activePeriodText} · Group: ${grpNote}`;
    if (kind === 'excel') exportReportToExcel(file, 'Customer Targets', headers, rows);
    else if (kind === 'pdf') exportReportToPdf(file, companyName, reportTitle, subtitle, headers, rows);
    else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, rows),
      });
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Customer PKR Targets (Multi-Company Activity)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Select multiple companies (e.g. LISKO + STERIES) per customer target so sales auto-fill strictly from those companies, groups &amp; dates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            aria-label="Filter by item group"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Item Groups</option>
            {groupLookup.allGroupKeys.map((gk) => {
              const dec = decodeGroupKey(gk);
              return (
                <option key={gk} value={gk}>
                  {dec ? `${dec.company}: ${dec.groupName}` : gk}
                </option>
              );
            })}
            <option value="UNASSIGNED">Unassigned Group</option>
          </select>

          <select
            value={salesMonthScope}
            onChange={(e) => setSalesMonthScope(e.target.value)}
            disabled={isCustomDateRange}
            aria-label="Filter sales month scope"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-50"
          >
            <option value="ALL">All Uploaded Months</option>
            {months.map((m) => (
              <option key={m} value={m}>
                Month: {m}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
            title="Custom From Date"
            className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
            title="Custom To Date"
            className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          {isCustomDateRange && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
            >
              Clear Dates
            </button>
          )}
        </div>
      </section>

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

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Customer Activity / Commitment</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(summary.totalInvested, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">{targetRows.length} active customer targets</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Combined Sales Target</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {formatMoney(summary.totalTarget, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">Multi-company target commitment</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Achieved Sales (Auto-Filled)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-green-700 tabular-nums">
            {formatMoney(summary.totalAchieved, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">Matched by customer & selected companies</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Overall Achievement</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.overallPct.toFixed(1)}%
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Remaining: {formatMoney(Math.max(0, summary.totalTarget - summary.totalAchieved), 'PKR')}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canManageTargets && (
          <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Target className="w-4 h-4 text-slate-700" />
                <span>{editingId ? 'Edit Customer Target' : 'Assign Customer Target'}</span>
              </h3>
              {editingId && (
                <button type="button" onClick={resetForm} className="text-xs text-slate-500 hover:text-slate-800">
                  Cancel Edit
                </button>
              )}
            </div>

            <form onSubmit={handleSaveTarget} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Customer / Pharmacy
                </label>
                <select
                  value={selectedCustCode}
                  onChange={(e) => setSelectedCustCode(e.target.value)}
                  disabled={Boolean(editingId)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">-- Pick from uploaded customers or enter manually --</option>
                  {customerDirectory.map((c) => (
                    <option key={c.custCode} value={c.custCode}>
                      {c.custName} ({c.custCode})
                    </option>
                  ))}
                </select>
              </div>

              {!selectedCustCode && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Customer Code</label>
                    <input
                      type="text"
                      value={customCustCode}
                      onChange={(e) => setCustomCustCode(e.target.value)}
                      disabled={Boolean(editingId)}
                      placeholder="e.g. 5642"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name</label>
                    <input
                      type="text"
                      value={customCustName}
                      onChange={(e) => setCustomCustName(e.target.value)}
                      placeholder="Pharmacy name"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              {/* Multi-Company Selection */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Companies Included (Multi-Select)
                </label>
                <div className="flex flex-wrap gap-2">
                  {availableCompanies.map((comp) => {
                    const checked = selectedCompanies.includes(comp);
                    return (
                      <button
                        key={comp}
                        type="button"
                        onClick={() => toggleCompany(comp)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                          checked
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {comp}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Leave empty to count all companies; select 1 or multiple (e.g. LISKO + STERIES).
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Given / Activity (PKR)</label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={investedAmount}
                    onChange={(e) => setInvestedAmount(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Sales Target (PKR)</label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={targetAmount}
                    onChange={(e) => setTargetAmount(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Period Label</label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="2026"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={targetNotes}
                  onChange={(e) => setTargetNotes(e.target.value)}
                  placeholder="Activity terms"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : editingId ? 'Update Target' : 'Save Customer Target'}</span>
              </button>
            </form>
          </section>
        )}

        <section
          className={`${
            canManageTargets ? 'lg:col-span-8' : 'lg:col-span-12'
          } bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col`}
        >
          <div className="p-5 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Customer Target Achievement Ledger</h3>
                <p className="text-xs text-slate-500 mt-0.5">Actual sales filter automatically by customer and chosen companies.</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleExport('excel')}
                  disabled={targetRows.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('pdf')}
                  disabled={targetRows.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('whatsapp')}
                  disabled={targetRows.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp PDF</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={accountOnFilter}
                onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
                aria-label="Filter by Account On"
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">Account On: All Parties</option>
                <option value="normal">Normal Account Only</option>
                <option value="fake">Fake (Dual Account) Only</option>
              </select>
              <input
                type="text"
                value={originalPartyFilter}
                onChange={(e) => setOriginalPartyFilter(e.target.value)}
                placeholder="Filter Original Party..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={settlementPartyFilter}
                onChange={(e) => setSettlementPartyFilter(e.target.value)}
                placeholder="Filter Settlement Party..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {targetRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No customer targets configured yet. Pick a customer and companies on the left to start tracking.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Customer</th>
                    <th className="py-3 px-4 font-medium">Companies / Item Groups</th>
                    <th className="py-3 px-4 font-medium text-right">Given (PKR)</th>
                    <th className="py-3 px-4 font-medium text-right">Target (PKR)</th>
                    <th className="py-3 px-4 font-medium text-right">Actual Sales</th>
                    <th className="py-3 px-4 font-medium">Progress</th>
                    {canManageTargets && <th className="py-3 px-4 font-medium text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {targetRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{row.custName}</div>
                        <div className="font-mono text-xs text-slate-500">{row.custCode} · {row.periodLabel}</div>
                        {row.isFake && (
                          <div className="text-[11px] font-medium text-amber-800 mt-0.5">
                            [Fake] Settlement: {row.settlementName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        <div className="font-mono">{row.companyLabel}</div>
                        {row.groupSummary !== '—' && (
                          <div className="text-[11px] text-slate-500 mt-0.5">Groups: {row.groupSummary}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(row.investedAmount, 'PKR')}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">{formatMoney(row.targetAmount, 'PKR')}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-green-700 tabular-nums">{formatMoney(row.actualSales, 'PKR')}</td>
                      <td className="py-3 px-4 min-w-[130px]">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-mono font-semibold text-slate-800 tabular-nums">{row.pct.toFixed(1)}%</span>
                          <span className="font-mono text-slate-500 tabular-nums">Rem: {formatMoney(row.remaining, 'PKR')}</span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 rounded-sm overflow-hidden">
                          <div
                            className={`h-full rounded-sm ${row.pct >= 100 ? 'bg-green-600' : row.pct >= 50 ? 'bg-blue-600' : 'bg-amber-600'}`}
                            style={{ width: `${Math.min(100, Math.max(2, Math.round(row.pct)))}%` }}
                          />
                        </div>
                      </td>
                      {canManageTargets && (
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button type="button" onClick={() => handleEdit(row)} className="text-xs font-medium text-blue-700 hover:text-blue-900">Edit</button>
                            <button type="button" onClick={() => handleDelete(row)} aria-label={`Delete target for ${row.custName}`} className="p-1 text-slate-400 hover:text-red-600">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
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
