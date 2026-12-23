import React, { useMemo, useState } from 'react';
import { Award, Calendar, CheckCircle2, Plus, Trash2, Wallet, XCircle } from 'lucide-react';
import type { DistributionSale, RecoveryVoucher, SalesRep } from '../../types/erp';
import type {
  ErpExtensionsState,
  HolidayRecord,
  IncentiveRule,
  LeaveRecord,
  OvertimeRecord,
  StaffLoanRecord,
} from '../../types/extensions';
import { daysBetweenIso, formatPkr, makeExtId } from '../../lib/erpExtensionsStore';

interface HrPayrollSuiteViewProps {
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  salesReps: SalesRep[];
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  principalCompanies: string[];
}

type TabId = 'loans' | 'leave_ot' | 'incentives';

export function HrPayrollSuiteView({
  extensions,
  onUpdateExtensions,
  salesReps,
  distributionSales,
  recoveryVouchers,
  principalCompanies,
}: HrPayrollSuiteViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);
  const [tab, setTab] = useState<TabId>('loans');

  // --- Loans / Advances ---
  const [loanForm, setLoanForm] = useState({
    staffName: '',
    roleTitle: 'MR / Salesman',
    type: 'advance' as 'advance' | 'loan',
    principalAmount: '',
    monthlyInstallment: '',
    issuedDate: today,
    notes: '',
  });

  const handleAddLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const principal = Number(loanForm.principalAmount) || 0;
    const installment = Math.max(1, Number(loanForm.monthlyInstallment) || principal);
    if (!loanForm.staffName.trim() || principal <= 0) return;
    const rec: StaffLoanRecord = {
      id: makeExtId('loan'),
      staffName: loanForm.staffName.trim(),
      roleTitle: loanForm.roleTitle.trim() || 'Staff',
      type: loanForm.type,
      principalAmount: principal,
      monthlyInstallment: installment,
      issuedDate: loanForm.issuedDate,
      repaidAmount: 0,
      status: 'active',
      installments: [],
      notes: loanForm.notes.trim() || undefined,
    };
    await onUpdateExtensions({ ...extensions, staffLoans: [rec, ...extensions.staffLoans] });
    setLoanForm({ staffName: '', roleTitle: 'MR / Salesman', type: 'advance', principalAmount: '', monthlyInstallment: '', issuedDate: today, notes: '' });
  };

  const deductInstallment = async (loan: StaffLoanRecord) => {
    const remaining = Math.max(0, loan.principalAmount - loan.repaidAmount);
    if (remaining <= 0) return;
    const pay = Math.min(remaining, loan.monthlyInstallment);
    const nextRepaid = loan.repaidAmount + pay;
    const updated: StaffLoanRecord = {
      ...loan,
      repaidAmount: nextRepaid,
      status: nextRepaid >= loan.principalAmount ? 'settled' : 'active',
      installments: [{ id: makeExtId('inst'), date: today, amount: pay, note: 'Monthly salary auto-deduction' }, ...loan.installments],
    };
    await onUpdateExtensions({
      ...extensions,
      staffLoans: extensions.staffLoans.map((l) => (l.id === loan.id ? updated : l)),
    });
  };

  // --- Leave, Overtime & Holidays ---
  const [leaveForm, setLeaveForm] = useState({
    staffName: '',
    leaveType: 'casual' as LeaveRecord['leaveType'],
    startDate: today,
    endDate: today,
    reason: '',
  });
  const [otForm, setOtForm] = useState({ staffName: '', date: today, hours: '', ratePerHour: '300', note: '' });
  const [holidayForm, setHolidayForm] = useState({ title: '', date: today, category: 'national' as HolidayRecord['category'] });

  const handleAddLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm.staffName.trim()) return;
    const days = Math.max(1, daysBetweenIso(leaveForm.startDate, leaveForm.endDate) + 1);
    const rec: LeaveRecord = {
      id: makeExtId('lv'),
      staffName: leaveForm.staffName.trim(),
      leaveType: leaveForm.leaveType,
      startDate: leaveForm.startDate,
      endDate: leaveForm.endDate,
      days,
      reason: leaveForm.reason.trim() || undefined,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, leaves: [rec, ...extensions.leaves] });
    setLeaveForm({ staffName: '', leaveType: 'casual', startDate: today, endDate: today, reason: '' });
  };

  const handleAddOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    const hours = Number(otForm.hours) || 0;
    const rate = Number(otForm.ratePerHour) || 0;
    if (!otForm.staffName.trim() || hours <= 0) return;
    const rec: OvertimeRecord = {
      id: makeExtId('ot'),
      staffName: otForm.staffName.trim(),
      date: otForm.date,
      hours,
      ratePerHour: rate,
      totalAmount: hours * rate,
      note: otForm.note.trim() || undefined,
      status: 'pending',
    };
    await onUpdateExtensions({ ...extensions, overtimeLogs: [rec, ...extensions.overtimeLogs] });
    setOtForm({ staffName: '', date: today, hours: '', ratePerHour: '300', note: '' });
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holidayForm.title.trim()) return;
    const rec: HolidayRecord = {
      id: makeExtId('hol'),
      title: holidayForm.title.trim(),
      date: holidayForm.date,
      category: holidayForm.category,
    };
    await onUpdateExtensions({ ...extensions, holidays: [...extensions.holidays, rec].sort((a, b) => a.date.localeCompare(b.date)) });
    setHolidayForm({ title: '', date: today, category: 'national' });
  };

  // --- Incentive & Commission Engine ---
  const [ruleForm, setRuleForm] = useState({
    name: '',
    metric: 'sales_value' as IncentiveRule['metric'],
    companyFilter: '',
    minThreshold: '100000',
    ratePct: '2',
    flatBonus: '0',
  });
  const [monthFilter, setMonthFilter] = useState(currentMonth);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleForm.name.trim()) return;
    const rec: IncentiveRule = {
      id: makeExtId('inc'),
      name: ruleForm.name.trim(),
      metric: ruleForm.metric,
      companyFilter: ruleForm.companyFilter || undefined,
      minThreshold: Math.max(0, Number(ruleForm.minThreshold) || 0),
      ratePct: Math.max(0, Number(ruleForm.ratePct) || 0),
      flatBonus: Math.max(0, Number(ruleForm.flatBonus) || 0),
      isActive: true,
    };
    await onUpdateExtensions({ ...extensions, incentiveRules: [...extensions.incentiveRules, rec] });
    setRuleForm({ name: '', metric: 'sales_value', companyFilter: '', minThreshold: '100000', ratePct: '2', flatBonus: '0' });
  };

  const commissionResults = useMemo(() => {
    const activeRules = extensions.incentiveRules.filter((r) => r.isActive);
    const salesByBooker = new Map<string, Map<string, number>>();
    for (const s of distributionSales) {
      if (monthFilter && (s.monthKey || s.isoDate.slice(0, 7)) !== monthFilter) continue;
      const key = (s.bookerName || 'Unassigned').trim().toLowerCase();
      const comp = (s.company || 'ALL').toUpperCase();
      if (!salesByBooker.has(key)) salesByBooker.set(key, new Map());
      const cmap = salesByBooker.get(key)!;
      cmap.set('ALL', (cmap.get('ALL') || 0) + (Number(s.netValue) || 0));
      cmap.set(comp, (cmap.get(comp) || 0) + (Number(s.netValue) || 0));
    }
    const recoveryByRep = new Map<string, number>();
    for (const rv of recoveryVouchers) {
      if (rv.status === 'cancelled') continue;
      if (monthFilter && (rv.voucherDate || '').slice(0, 7) !== monthFilter) continue;
      const key = (rv.salesmanName || 'Unassigned').trim().toLowerCase();
      recoveryByRep.set(key, (recoveryByRep.get(key) || 0) + (Number(rv.totalAmount) || 0));
    }
    const allRepNames = Array.from(
      new Set([
        ...salesReps.map((r) => r.repName),
        ...Array.from(salesByBooker.keys()).map((k) => k),
        ...Array.from(recoveryByRep.keys()).map((k) => k),
      ])
    ).filter(Boolean);

    return allRepNames
      .map((name) => {
        const key = name.toLowerCase();
        const totalSales = salesByBooker.get(key)?.get('ALL') || 0;
        const totalRecovery = recoveryByRep.get(key) || 0;
        let earned = 0;
        const matchedRules: string[] = [];
        for (const r of activeRules) {
          const basis =
            r.metric === 'sales_value'
              ? salesByBooker.get(key)?.get((r.companyFilter || 'ALL').toUpperCase()) || 0
              : totalRecovery;
          if (basis >= r.minThreshold) {
            earned += (basis * r.ratePct) / 100 + r.flatBonus;
            matchedRules.push(r.name);
          }
        }
        return { name, totalSales, totalRecovery, earned, matchedRules };
      })
      .filter((r) => r.totalSales > 0 || r.totalRecovery > 0)
      .sort((a, b) => b.earned - a.earned || b.totalSales - a.totalSales);
  }, [extensions.incentiveRules, distributionSales, recoveryVouchers, salesReps, monthFilter]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">HR, Advance Loans, Leave/OT &amp; Commission Engine</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage staff loans with auto-installments, leave/overtime/holidays, and tiered incentive rules calculated live from sales &amp; recovery
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'loans', label: 'Advance Salary & Loans', icon: Wallet },
          { id: 'leave_ot', label: 'Leave, Overtime & Holidays', icon: Calendar },
          { id: 'incentives', label: 'Incentive & Commission Rules', icon: Award },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as TabId)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ${
                tab === t.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'loans' && (
        <div className="space-y-5">
          <form onSubmit={handleAddLoan} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-semibold text-slate-900">Issue Salary Advance / Staff Loan</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input required placeholder="Staff Name" value={loanForm.staffName} onChange={(e) => setLoanForm({ ...loanForm, staffName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input placeholder="Role / Department" value={loanForm.roleTitle} onChange={(e) => setLoanForm({ ...loanForm, roleTitle: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <select value={loanForm.type} onChange={(e) => setLoanForm({ ...loanForm, type: e.target.value as 'advance' | 'loan' })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="advance">Salary Advance</option>
                <option value="loan">Staff Loan</option>
              </select>
              <input required type="number" min="1" placeholder="Principal Amount (PKR)" value={loanForm.principalAmount} onChange={(e) => setLoanForm({ ...loanForm, principalAmount: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input required type="number" min="1" placeholder="Monthly Installment (PKR)" value={loanForm.monthlyInstallment} onChange={(e) => setLoanForm({ ...loanForm, monthlyInstallment: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input required type="date" value={loanForm.issuedDate} onChange={(e) => setLoanForm({ ...loanForm, issuedDate: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">
                <Plus className="w-3.5 h-3.5" /> Save Advance / Loan
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Staff</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4 text-right">Principal</th>
                    <th className="py-2.5 px-4 text-right">Installment</th>
                    <th className="py-2.5 px-4 text-right">Repaid</th>
                    <th className="py-2.5 px-4 text-right">Remaining</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extensions.staffLoans.map((l) => {
                    const remaining = Math.max(0, l.principalAmount - l.repaidAmount);
                    return (
                      <tr key={l.id}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          {l.staffName}
                          <div className="text-[10px] text-slate-500">{l.roleTitle} · {l.issuedDate}</div>
                        </td>
                        <td className="py-2.5 px-4 capitalize font-mono text-[11px]">{l.type}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{formatPkr(l.principalAmount)}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{formatPkr(l.monthlyInstallment)}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-emerald-700">{formatPkr(l.repaidAmount)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">{formatPkr(remaining)}</td>
                        <td className="py-2.5 px-4 capitalize font-mono text-[11px]">{l.status}</td>
                        <td className="py-2.5 px-4 text-right space-x-1 whitespace-nowrap">
                          {l.status === 'active' && (
                            <button type="button" onClick={() => void deductInstallment(l)} className="px-2 py-1 text-[11px] bg-slate-900 text-white rounded hover:bg-slate-800">
                              Deduct Installment
                            </button>
                          )}
                          <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, staffLoans: extensions.staffLoans.filter((x) => x.id !== l.id) })} className="p-1 text-slate-400 hover:text-red-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {extensions.staffLoans.length === 0 && (
                    <tr><td colSpan={8} className="py-8 text-center text-slate-500">No active advances or loans recorded.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'leave_ot' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="space-y-4">
            <form onSubmit={handleAddLeave} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Leave Request</div>
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Staff Name" value={leaveForm.staffName} onChange={(e) => setLeaveForm({ ...leaveForm, staffName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value as LeaveRecord['leaveType'] })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="casual">Casual</option><option value="sick">Sick</option><option value="annual">Annual</option><option value="unpaid">Unpaid</option>
                </select>
                <input type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input type="date" value={leaveForm.endDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <input placeholder="Reason" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Submit Leave</button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {extensions.leaves.map((lv) => (
                <div key={lv.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{lv.staffName} <span className="font-mono text-[11px] uppercase text-slate-500">({lv.leaveType} · {lv.days}d)</span></div>
                    <div className="text-[11px] text-slate-500">{lv.startDate} → {lv.endDate} {lv.reason ? `· ${lv.reason}` : ''}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    {lv.status === 'pending' ? (
                      <>
                        <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, leaves: extensions.leaves.map((x) => (x.id === lv.id ? { ...x, status: 'approved' } : x)) })} className="p-1 text-emerald-700 hover:bg-emerald-50 rounded"><CheckCircle2 className="w-4 h-4" /></button>
                        <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, leaves: extensions.leaves.map((x) => (x.id === lv.id ? { ...x, status: 'rejected' } : x)) })} className="p-1 text-red-700 hover:bg-red-50 rounded"><XCircle className="w-4 h-4" /></button>
                      </>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-slate-100 text-slate-700">{lv.status}</span>
                    )}
                  </div>
                </div>
              ))}
              {extensions.leaves.length === 0 && <div className="p-6 text-center text-xs text-slate-500">No leave requests logged yet.</div>}
            </div>
          </div>

          <div className="space-y-4">
            <form onSubmit={handleAddOvertime} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Overtime Entry</div>
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Staff Name" value={otForm.staffName} onChange={(e) => setOtForm({ ...otForm, staffName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input type="date" value={otForm.date} onChange={(e) => setOtForm({ ...otForm, date: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input required type="number" min="0.5" step="0.5" placeholder="Hours" value={otForm.hours} onChange={(e) => setOtForm({ ...otForm, hours: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input required type="number" min="1" placeholder="Rate / Hour (PKR)" value={otForm.ratePerHour} onChange={(e) => setOtForm({ ...otForm, ratePerHour: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Log Overtime</button>
            </form>

            <form onSubmit={handleAddHoliday} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Holiday Calendar</div>
              <div className="grid grid-cols-3 gap-2">
                <input required placeholder="Holiday Title" value={holidayForm.title} onChange={(e) => setHolidayForm({ ...holidayForm, title: e.target.value })} className="col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input required type="date" value={holidayForm.date} onChange={(e) => setHolidayForm({ ...holidayForm, date: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Add Holiday</button>
              <div className="divide-y divide-slate-100 pt-2">
                {extensions.holidays.map((h) => (
                  <div key={h.id} className="py-1.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{h.title}</span>
                    <span className="font-mono text-slate-500">{h.date}</span>
                  </div>
                ))}
              </div>
            </form>

            {extensions.overtimeLogs.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {extensions.overtimeLogs.map((ot) => (
                  <div key={ot.id} className="p-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">{ot.staffName}</span> · <span className="font-mono text-slate-500">{ot.date} ({ot.hours}h × {ot.ratePerHour})</span>
                    </div>
                    <span className="font-mono font-bold text-slate-900">{formatPkr(ot.totalAmount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'incentives' && (
        <div className="space-y-5">
          <form onSubmit={handleAddRule} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-semibold text-slate-900">Create Tiered Incentive / Commission Rule</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input required placeholder="Rule Name (e.g. Monthly Sales Bonus)" value={ruleForm.name} onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <select value={ruleForm.metric} onChange={(e) => setRuleForm({ ...ruleForm, metric: e.target.value as IncentiveRule['metric'] })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="sales_value">Sales Value (Distribution)</option>
                <option value="recovery_value">Recovery Collected</option>
              </select>
              <select value={ruleForm.companyFilter} onChange={(e) => setRuleForm({ ...ruleForm, companyFilter: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="">All Companies</option>
                {principalCompanies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input type="number" min="0" placeholder="Min Threshold (PKR)" value={ruleForm.minThreshold} onChange={(e) => setRuleForm({ ...ruleForm, minThreshold: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input type="number" min="0" step="0.1" placeholder="Commission Rate (%)" value={ruleForm.ratePct} onChange={(e) => setRuleForm({ ...ruleForm, ratePct: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input type="number" min="0" placeholder="Flat Slab Bonus (PKR)" value={ruleForm.flatBonus} onChange={(e) => setRuleForm({ ...ruleForm, flatBonus: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Add Rule</button>
            </div>
          </form>

          {extensions.incentiveRules.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {extensions.incentiveRules.map((r) => (
                <div key={r.id} className="px-3 py-2 bg-white border border-slate-200 rounded-lg flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-900">{r.name}</span>
                  <span className="font-mono text-slate-500">≥{formatPkr(r.minThreshold)} → {r.ratePct}%{r.flatBonus > 0 ? ` + ${formatPkr(r.flatBonus)}` : ''}</span>
                  <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, incentiveRules: extensions.incentiveRules.filter((x) => x.id !== r.id) })} className="text-slate-400 hover:text-red-600"><Trash2 className="w-3 h-3" /></button>
                </div>
              ))}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">Live Calculated Rep Commissions</span>
              <input type="month" value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded-lg" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Salesman / MR</th>
                    <th className="py-2.5 px-4 text-right">Sales Value</th>
                    <th className="py-2.5 px-4 text-right">Recovery</th>
                    <th className="py-2.5 px-4">Matched Rules</th>
                    <th className="py-2.5 px-4 text-right">Earned Commission</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {commissionResults.map((row) => (
                    <tr key={row.name}>
                      <td className="py-2.5 px-4 font-medium text-slate-900 capitalize">{row.name}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{formatPkr(row.totalSales)}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{formatPkr(row.totalRecovery)}</td>
                      <td className="py-2.5 px-4 text-slate-600">{row.matchedRules.join(', ') || '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700">{formatPkr(row.earned)}</td>
                    </tr>
                  ))}
                  {commissionResults.length === 0 && (
                    <tr><td colSpan={5} className="py-8 text-center text-slate-500">No sales or recovery activity in {monthFilter}.</td></tr>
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
