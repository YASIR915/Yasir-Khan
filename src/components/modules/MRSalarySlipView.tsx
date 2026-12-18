import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  MessageCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  DistributionSale,
  MRSalarySlip,
  RecoveryVoucher,
  SalesRep,
  UserRole,
} from '../../types/erp';
import {
  ActorContext,
  deleteSalarySlip,
  saveSalarySlip,
  updateSalarySlipStatus,
} from '../../lib/erpService';
import { getOfflineQueue, OFFLINE_QUEUE_EVENT } from '../../lib/offlineQueue';
import {
  createSalarySlipPdfFile,
  exportRecoveryTableExcel,
  exportSalarySlipPdf,
} from '../../lib/recoveryExport';
import { numberToWordsPKR, rbac } from '../../lib/rbac';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';

interface MRSalarySlipViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: string;
  salesReps: SalesRep[];
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  salarySlips: MRSalarySlip[];
  onReload: () => Promise<void>;
}

const fmtMoney = (n: number) =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

export function MRSalarySlipView({
  role,
  actor,
  companyName,
  currency,
  salesReps,
  distributionSales,
  recoveryVouchers,
  salarySlips,
  onReload,
}: MRSalarySlipViewProps) {
  const { openWhatsAppPdf, findRepPhone } = useWhatsAppShare();
  const canManage = rbac.canManageSalarySlips(role);
  const canApprovePay = rbac.canApproveOrPaySalary(role);

  const [editingId, setEditingId] = useState<string>('');
  const [monthKey, setMonthKey] = useState(() => new Date().toISOString().slice(0, 7));
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [repId, setRepId] = useState<string>(() => salesReps[0]?.id || '');
  const [designation, setDesignation] = useState('Medical Representative');
  const [department, setDepartment] = useState('Field Sales');

  const [basicSalary, setBasicSalary] = useState('35000');
  const [houseRentAllowance, setHouseRentAllowance] = useState('0');
  const [medicalAllowance, setMedicalAllowance] = useState('0');
  const [otherAllowance, setOtherAllowance] = useState('0');
  const [fuelAllowance, setFuelAllowance] = useState('8000');
  const [mobileAllowance, setMobileAllowance] = useState('1500');
  const [salesIncentive, setSalesIncentive] = useState('0');
  const [recoveryIncentive, setRecoveryIncentive] = useState('0');
  const [bonusAmount, setBonusAmount] = useState('0');

  const [advanceDeduction, setAdvanceDeduction] = useState('0');
  const [taxDeduction, setTaxDeduction] = useState('0');
  const [absentDeduction, setAbsentDeduction] = useState('0');
  const [otherDeduction, setOtherDeduction] = useState('0');

  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Bank Transfer' | 'Cheque'>('Cash');
  const [bankName, setBankName] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [notes, setNotes] = useState('');
  const [postPayoutToCashBook, setPostPayoutToCashBook] = useState(true);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingOfflineSlipIds, setPendingOfflineSlipIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const refreshPending = async () => {
      const q = await getOfflineQueue();
      const ids = new Set<string>();
      for (const item of q) {
        if (item.kind === 'save_salary_slip') ids.add(item.payload.clientDocId);
        if (item.kind === 'update_salary_slip_status') ids.add(item.payload.slip.id);
        if (item.kind === 'delete_salary_slip') ids.add(item.payload.slipId);
      }
      setPendingOfflineSlipIds(ids);
    };
    void refreshPending();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
    return () => window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
  }, []);

  const selectedRep = useMemo(
    () => salesReps.find((r) => r.id === repId) || salesReps[0] || null,
    [salesReps, repId]
  );

  // Live MR Sales & Recovery stats for the selected Month
  const mrMonthStats = useMemo(() => {
    if (!selectedRep) return { monthSales: 0, monthRecovery: 0 };
    const codeLower = selectedRep.repCode.trim().toLowerCase();
    const nameLower = selectedRep.repName.trim().toLowerCase();

    const monthSales = distributionSales
      .filter((s) => {
        if ((s.monthKey || s.isoDate.slice(0, 7)) !== monthKey) return false;
        return (
          s.bookerCode.trim().toLowerCase() === codeLower ||
          s.bookerName.trim().toLowerCase() === nameLower
        );
      })
      .reduce((sum, s) => sum + (Number(s.netValue) || 0), 0);

    const monthRecovery = recoveryVouchers
      .filter((v) => {
        if (v.status !== 'posted') return false;
        if ((v.voucherDate || '').slice(0, 7) !== monthKey) return false;
        return (
          v.salesmanId === selectedRep.id ||
          (v.salesmanCode || '').trim().toLowerCase() === codeLower ||
          v.salesmanName.trim().toLowerCase() === nameLower
        );
      })
      .reduce((sum, v) => sum + (Number(v.totalAmount) || 0), 0);

    return {
      monthSales: Math.round(monthSales * 100) / 100,
      monthRecovery: Math.round(monthRecovery * 100) / 100,
    };
  }, [selectedRep, monthKey, distributionSales, recoveryVouchers]);

  const num = (s: string) => Math.max(0, Number(s) || 0);
  const grossEarnings =
    num(basicSalary) +
    num(houseRentAllowance) +
    num(medicalAllowance) +
    num(otherAllowance) +
    num(fuelAllowance) +
    num(mobileAllowance) +
    num(salesIncentive) +
    num(recoveryIncentive) +
    num(bonusAmount);
  const totalDeductions =
    num(advanceDeduction) + num(taxDeduction) + num(absentDeduction) + num(otherDeduction);
  const netPayable = Math.round((grossEarnings - totalDeductions) * 100) / 100;

  const loadSlipIntoEditor = (slip: MRSalarySlip) => {
    setEditingId(slip.id);
    setMonthKey(slip.monthKey);
    setPayDate(slip.payDate);
    setRepId(slip.repId);
    setDesignation(slip.designation);
    setDepartment(slip.department);
    setBasicSalary(String(slip.basicSalary));
    setHouseRentAllowance(String(slip.houseRentAllowance));
    setMedicalAllowance(String(slip.medicalAllowance));
    setOtherAllowance(String(slip.otherAllowance));
    setFuelAllowance(String(slip.fuelAllowance));
    setMobileAllowance(String(slip.mobileAllowance));
    setSalesIncentive(String(slip.salesIncentive));
    setRecoveryIncentive(String(slip.recoveryIncentive));
    setBonusAmount(String(slip.bonusAmount));
    setAdvanceDeduction(String(slip.advanceDeduction));
    setTaxDeduction(String(slip.taxDeduction));
    setAbsentDeduction(String(slip.absentDeduction));
    setOtherDeduction(String(slip.otherDeduction));
    setPaymentMethod(slip.paymentMethod);
    setBankName(slip.bankName || '');
    setPaymentRef(slip.paymentRef || '');
    setNotes(slip.notes || '');
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const resetForm = () => {
    setEditingId('');
    setBasicSalary('35000');
    setHouseRentAllowance('0');
    setMedicalAllowance('0');
    setOtherAllowance('0');
    setFuelAllowance('8000');
    setMobileAllowance('1500');
    setSalesIncentive('0');
    setRecoveryIncentive('0');
    setBonusAmount('0');
    setAdvanceDeduction('0');
    setTaxDeduction('0');
    setAbsentDeduction('0');
    setOtherDeduction('0');
    setPaymentRef('');
    setNotes('');
  };

  const handleSaveSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !selectedRep) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const existing = salarySlips.find((s) => s.id === editingId);
      const slipNumber =
        existing?.slipNumber ||
        `SAL-${monthKey.replace('-', '')}-${selectedRep.repCode || selectedRep.repName.slice(0, 4).toUpperCase()}`;

      await saveSalarySlip(actor, {
        id: editingId || undefined,
        slipNumber,
        monthKey,
        payDate,
        repId: selectedRep.id,
        repCode: selectedRep.repCode,
        repName: selectedRep.repName,
        designation,
        department,
        areas: selectedRep.areas || [],
        companies: selectedRep.companies || [],
        basicSalary: num(basicSalary),
        houseRentAllowance: num(houseRentAllowance),
        medicalAllowance: num(medicalAllowance),
        otherAllowance: num(otherAllowance),
        fuelAllowance: num(fuelAllowance),
        mobileAllowance: num(mobileAllowance),
        salesIncentive: num(salesIncentive),
        recoveryIncentive: num(recoveryIncentive),
        bonusAmount: num(bonusAmount),
        advanceDeduction: num(advanceDeduction),
        taxDeduction: num(taxDeduction),
        absentDeduction: num(absentDeduction),
        otherDeduction: num(otherDeduction),
        grossEarnings,
        totalDeductions,
        netPayable,
        paymentMethod,
        bankName: bankName.trim() || undefined,
        paymentRef: paymentRef.trim() || undefined,
        notes: notes.trim() || undefined,
        status: existing?.status || 'draft',
      });
      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      setStatusMsg(
        isOfflineNow
          ? `Offline Mode: Saved salary slip for ${selectedRep.repName} (${monthKey}) locally — will auto-sync online.`
          : `Saved salary slip for ${selectedRep.repName} (${monthKey}).`
      );
      resetForm();
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save salary slip.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Salary Slip Builder */}
      <form
        onSubmit={handleSaveSlip}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-slate-800" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">MR Salary Slip Generator</h2>
              <p className="text-xs text-slate-500">
                Compute basic salary, allowances, fuel, mobile, incentives, deductions & advances into printable PDF / WhatsApp slips.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Slip</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                exportRecoveryTableExcel(
                  `MR-Salary-Register-${monthKey}`,
                  'Salary Slips',
                  salarySlips.map((s) => ({
                    SlipNo: s.slipNumber,
                    Month: s.monthKey,
                    MRCode: s.repCode,
                    MRName: s.repName,
                    Basic: s.basicSalary,
                    Fuel: s.fuelAllowance,
                    Mobile: s.mobileAllowance,
                    SalesIncentive: s.salesIncentive,
                    RecoveryIncentive: s.recoveryIncentive,
                    Gross: s.grossEarnings,
                    Advance: s.advanceDeduction,
                    Deductions: s.totalDeductions,
                    NetPayable: s.netPayable,
                    Status: s.status.toUpperCase(),
                  }))
                )
              }
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Export Register Excel
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* Employee & Month Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Medical Representative (MR)
            </label>
            <select
              value={selectedRep?.id || ''}
              onChange={(e) => setRepId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {salesReps.length === 0 ? (
                <option value="">No MRs configured in MR Targets</option>
              ) : (
                salesReps.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.repName} ({r.repCode}) — {r.companies.join('/')}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Salary Month
            </label>
            <input
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pay Date</label>
            <input
              type="date"
              value={payDate}
              onChange={(e) => setPayDate(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Designation
            </label>
            <input
              type="text"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {/* Performance Reference Bar */}
        {selectedRep && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                <strong>{monthKey}</strong> Net Sales:{' '}
                <strong className="font-mono text-slate-900">
                  {currency} {fmtMoney(mrMonthStats.monthSales)}
                </strong>
              </span>
              <span>
                Recovery Collected:{' '}
                <strong className="font-mono text-emerald-700">
                  {currency} {fmtMoney(mrMonthStats.monthRecovery)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSalesIncentive(String(Math.round(mrMonthStats.monthSales * 0.01)))
                }
                className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-100"
              >
                Auto 1% Sales Incentive
              </button>
              <button
                type="button"
                onClick={() =>
                  setRecoveryIncentive(String(Math.round(mrMonthStats.monthRecovery * 0.005)))
                }
                className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-100"
              >
                Auto 0.5% Recovery Incentive
              </button>
            </div>
          </div>
        )}

        {/* Earnings vs Deductions Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Earnings */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                Earnings & Incentives
              </h3>
              <span className="text-xs font-mono font-bold text-emerald-700">
                Gross: {currency} {fmtMoney(grossEarnings)}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              {[
                ['Basic Salary', basicSalary, setBasicSalary],
                ['HRA Allowance', houseRentAllowance, setHouseRentAllowance],
                ['Medical Allowance', medicalAllowance, setMedicalAllowance],
                ['Fuel Allowance', fuelAllowance, setFuelAllowance],
                ['Mobile Allowance', mobileAllowance, setMobileAllowance],
                ['Other Allowance', otherAllowance, setOtherAllowance],
                ['Sales Incentive', salesIncentive, setSalesIncentive],
                ['Recovery Incentive', recoveryIncentive, setRecoveryIncentive],
                ['Bonus', bonusAmount, setBonusAmount],
              ].map(([lbl, val, setter]) => (
                <div key={String(lbl)}>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {String(lbl)}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={String(val)}
                    onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Deductions & Settlement */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Deductions & Advances
                </h3>
                <span className="text-xs font-mono font-bold text-red-700">
                  Deductions: {currency} {fmtMoney(totalDeductions)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                {[
                  ['Advance Recovery', advanceDeduction, setAdvanceDeduction],
                  ['Income Tax', taxDeduction, setTaxDeduction],
                  ['Absent Deduction', absentDeduction, setAbsentDeduction],
                  ['Other Deduction', otherDeduction, setOtherDeduction],
                ].map(([lbl, val, setter]) => (
                  <div key={String(lbl)}>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {String(lbl)}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={String(val)}
                      onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                      className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as 'Cash' | 'Bank Transfer' | 'Cheque')
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bank Name
                  </label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Ref #</label>
                  <input
                    type="text"
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="Chq / Slip #"
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>

            <div className="bg-slate-900 text-white rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-slate-300">Net Payable Salary</div>
                <div className="text-[10px] text-slate-400">
                  {numberToWordsPKR(Math.max(0, netPayable))}
                </div>
              </div>
              <div className="text-xl font-bold font-mono tabular-nums">
                {currency} {fmtMoney(netPayable)}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Salary slip remarks / incentive notes..."
            className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          {canManage && selectedRep && (
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {busy ? 'Saving...' : editingId ? 'Update Salary Slip' : 'Save Salary Slip'}
            </button>
          )}
        </div>
      </form>

      {/* Saved Salary Slips Register */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            MR Salary Slips Register ({salarySlips.length})
          </h3>
          {canApprovePay && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={postPayoutToCashBook}
                onChange={(e) => setPostPayoutToCashBook(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Auto-post Cash Book payout when Marked Paid</span>
            </label>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Slip #</th>
                <th className="py-2.5 px-3">Month</th>
                <th className="py-2.5 px-3">MR Name</th>
                <th className="py-2.5 px-3 text-right">Basic</th>
                <th className="py-2.5 px-3 text-right">Fuel+Mob</th>
                <th className="py-2.5 px-3 text-right">Incentives</th>
                <th className="py-2.5 px-3 text-right">Deductions</th>
                <th className="py-2.5 px-3 text-right">Net Payable</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {salarySlips.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    No MR salary slips created yet.
                  </td>
                </tr>
              ) : (
                salarySlips.map((slip) => (
                  <tr key={slip.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                      <div>{slip.slipNumber}</div>
                      {pendingOfflineSlipIds.has(slip.id) && (
                        <div className="mt-0.5 text-[10px] font-sans font-semibold text-amber-700">
                          Offline · Pending Sync
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{slip.monthKey}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">
                      {slip.repName} <span className="text-[10px] font-mono text-slate-400">({slip.repCode})</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {fmtMoney(slip.basicSalary)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {fmtMoney(slip.fuelAllowance + slip.mobileAllowance)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                      {fmtMoney(slip.salesIncentive + slip.recoveryIncentive + slip.bonusAmount)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">
                      {fmtMoney(slip.totalDeductions)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                      {currency} {fmtMoney(slip.netPayable)}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] font-bold">
                      <span
                        className={
                          slip.status === 'paid'
                            ? 'text-emerald-700'
                            : slip.status === 'approved'
                            ? 'text-blue-700'
                            : slip.status === 'cancelled'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }
                      >
                        {slip.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => exportSalarySlipPdf(slip, companyName)}
                        title="Download Printable Salary Slip PDF"
                        className="p-1.5 text-slate-700 hover:bg-slate-100 rounded"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          openWhatsAppPdf({
                            title: `Salary Slip ${slip.repName} (${slip.monthKey})`,
                            suggestedRecipientName: slip.repName,
                            suggestedPhone: findRepPhone(slip.repCode || slip.repName),
                            defaultMessage: `Assalam-o-Alaikum ${slip.repName}, aapki ${slip.monthKey} ki Salary Slip (${currency} ${fmtMoney(slip.netPayable)}) PDF attached hai.`,
                            buildFile: () => createSalarySlipPdfFile(slip, companyName),
                          });
                        }}
                        title="Send Salary Slip via WhatsApp"
                        className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </button>
                      {canManage && slip.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => loadSlipIntoEditor(slip)}
                          className="px-2 py-1 text-[11px] font-medium border border-slate-300 rounded hover:bg-slate-100"
                        >
                          Edit
                        </button>
                      )}
                      {canApprovePay && slip.status === 'draft' && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              setErrorMsg(null);
                              await updateSalarySlipStatus(actor, slip, 'approved');
                              await onReload();
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Failed to approve slip.');
                            }
                          }}
                          className="px-2 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800"
                        >
                          Approve
                        </button>
                      )}
                      {canApprovePay && (slip.status === 'approved' || slip.status === 'draft') && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              setErrorMsg(null);
                              await updateSalarySlipStatus(actor, slip, 'paid', postPayoutToCashBook);
                              await onReload();
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Failed to mark slip paid.');
                            }
                          }}
                          className="px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                        >
                          Mark Paid
                        </button>
                      )}
                      {canApprovePay && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              setErrorMsg(null);
                              await deleteSalarySlip(actor, slip);
                              await onReload();
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Failed to delete slip.');
                            }
                          }}
                          title="Delete Slip"
                          className="p-1.5 text-red-700 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
