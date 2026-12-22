import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Landmark,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BankAccount,
  CurrencyCode,
  Customer,
  PdcCheque,
  PdcDirection,
  PdcStatus,
  UserRole,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  createPdcCheque,
  deletePdcCheque,
  updatePdcChequeStatus,
} from '../../lib/pharmaOpsService';
import type { ActorContext } from '../../lib/erpService';
import { daysBetweenIso } from '../../lib/salesOffersEngine';

interface PdcTrackerViewProps {
  role: UserRole;
  actor: ActorContext;
  currency: CurrencyCode;
  companies: string[];
  banks: BankAccount[];
  customers: Customer[];
  cheques: PdcCheque[];
  onReload: () => Promise<void>;
}

const STATUS_STYLE: Record<PdcStatus, string> = {
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  deposited: 'bg-blue-100 text-blue-800 border-blue-200',
  cleared: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  bounced: 'bg-rose-100 text-rose-800 border-rose-200',
};

export function PdcTrackerView({
  role,
  actor,
  currency,
  companies,
  banks,
  customers,
  cheques,
  onReload,
}: PdcTrackerViewProps) {
  const canManage = role === 'admin' || role === 'manager';
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [dirTab, setDirTab] = useState<'all' | PdcDirection>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [direction, setDirection] = useState<PdcDirection>('received');
  const [chequeNo, setChequeNo] = useState('');
  const [bankName, setBankName] = useState(banks[0]?.bankName || '');
  const [partyName, setPartyName] = useState('');
  const [company, setCompany] = useState(companies[0] || '');
  const [issueDate, setIssueDate] = useState(todayIso);
  const [clearingDate, setClearingDate] = useState(todayIso);
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');

  const summary = useMemo(() => {
    let pendingRecv = 0;
    let pendingIssued = 0;
    let dueSoon = 0;
    let bounced = 0;
    for (const c of cheques) {
      if (c.status === 'pending' || c.status === 'deposited') {
        if (c.direction === 'received') pendingRecv += c.amount;
        else pendingIssued += c.amount;
        const d = daysBetweenIso(todayIso, c.clearingDate);
        if (d <= 7) dueSoon += 1;
      }
      if (c.status === 'bounced') bounced += 1;
    }
    return { pendingRecv, pendingIssued, dueSoon, bounced };
  }, [cheques, todayIso]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cheques.filter((c) => {
      if (dirTab !== 'all' && c.direction !== dirTab) return false;
      if (!q) return true;
      return `${c.chequeNo} ${c.bankName} ${c.partyName} ${c.company || ''}`.toLowerCase().includes(q);
    });
  }, [cheques, dirTab, searchQuery]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      await createPdcCheque(actor, {
        direction,
        chequeNo,
        bankName,
        partyName,
        company,
        issueDate,
        clearingDate,
        amount: Number(amount) || 0,
        remarks,
      });
      await onReload();
      setModalOpen(false);
      setChequeNo('');
      setPartyName('');
      setAmount('');
      setRemarks('');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save cheque.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5 text-emerald-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              PDC / Post-Dated Cheque Tracker
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitor received party cheques and issued company cheques with 7-day clearing reminders, deposit status, and bounce alerts.
            </p>
          </div>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setErrMsg(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add PDC Cheque</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-emerald-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-emerald-700">Pending Receivable</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-emerald-700">{formatMoney(summary.pendingRecv, currency)}</div>
        </div>
        <div className="bg-white border border-blue-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-blue-700">Pending Payable (Issued)</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-blue-800">{formatMoney(summary.pendingIssued, currency)}</div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-amber-700">Due Within 7 Days / Overdue</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-700">{summary.dueSoon}</div>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-rose-700">Bounced Cheques</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-700">{summary.bounced}</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(['all', 'received', 'issued'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirTab(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  dirTab === d ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {d === 'all' ? 'All Cheques' : d === 'received' ? 'Received' : 'Issued'}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search cheque, bank, party..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-56"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No post-dated cheques tracked yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left">Clearing Date</th>
                  <th className="px-3 py-2.5 text-left">Cheque # / Bank</th>
                  <th className="px-3 py-2.5 text-left">Direction</th>
                  <th className="px-3 py-2.5 text-left">Party / Company</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-3 py-2.5 text-left">Status</th>
                  {canManage && <th className="px-3 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c) => {
                  const days = daysBetweenIso(todayIso, c.clearingDate);
                  const isDue = (c.status === 'pending' || c.status === 'deposited') && days <= 7;
                  return (
                    <tr key={c.id} className={c.status === 'bounced' ? 'bg-rose-50/40' : isDue ? 'bg-amber-50/40' : 'hover:bg-slate-50'}>
                      <td className="px-4 py-2.5 whitespace-nowrap font-mono">
                        <div className="font-bold text-slate-900">{c.clearingDate}</div>
                        {isDue && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                            <AlertTriangle className="w-3 h-3" />
                            {days < 0 ? `Overdue ${Math.abs(days)}d` : days === 0 ? 'Due today' : `In ${days}d`}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-mono font-bold text-slate-900">{c.chequeNo}</div>
                        <div className="text-[10px] text-slate-500">{c.bankName}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${c.direction === 'received' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-blue-50 text-blue-700 border-blue-200'}`}>
                          {c.direction === 'received' ? 'Received' : 'Issued'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{c.partyName}</div>
                        {c.company && <div className="text-[10px] text-slate-500">{c.company}</div>}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {formatMoney(c.amount, currency)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${STATUS_STYLE[c.status]}`}>
                          {c.status}
                        </span>
                      </td>
                      {canManage && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {c.status === 'pending' && (
                              <button
                                type="button"
                                onClick={() => void updatePdcChequeStatus(actor, c, 'deposited').then(onReload)}
                                className="px-2 py-1 text-[10px] font-semibold bg-blue-600 text-white rounded hover:bg-blue-700"
                              >
                                Deposit
                              </button>
                            )}
                            {(c.status === 'pending' || c.status === 'deposited') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void updatePdcChequeStatus(actor, c, 'cleared').then(onReload)}
                                  className="px-2 py-1 text-[10px] font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-700"
                                >
                                  Clear
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void updatePdcChequeStatus(actor, c, 'bounced').then(onReload)}
                                  className="px-2 py-1 text-[10px] font-semibold bg-rose-600 text-white rounded hover:bg-rose-700"
                                >
                                  Bounce
                                </button>
                              </>
                            )}
                            {role === 'admin' && (
                              <button
                                type="button"
                                onClick={() => void deletePdcCheque(actor, c).then(onReload)}
                                className="p-1 text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Add Post-Dated Cheque</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3 text-xs">
              {errMsg && <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{errMsg}</div>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Type</label>
                  <select value={direction} onChange={(e) => setDirection(e.target.value as PdcDirection)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="received">Received (Party)</option>
                    <option value="issued">Issued (Company)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Cheque No</label>
                  <input required value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Bank Name</label>
                  <input list="pdc-bank-list" required value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="HBL / Meezan..." className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                  <datalist id="pdc-bank-list">
                    {banks.map((b) => <option key={b.id} value={b.bankName} />)}
                  </datalist>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Amount</label>
                  <input type="number" min={1} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Party / Company Name</label>
                <input list="pdc-party-list" required value={partyName} onChange={(e) => setPartyName(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                <datalist id="pdc-party-list">
                  {customers.map((c) => <option key={c.id} value={c.company || c.name} />)}
                </datalist>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Issue Date</label>
                  <input type="date" required value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Clearing Date</label>
                  <input type="date" required value={clearingDate} onChange={(e) => setClearingDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold disabled:opacity-60">
                  {saving ? 'Saving...' : 'Save Cheque'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
