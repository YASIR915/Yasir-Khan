import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Plus,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { ErpExtensionsState, PdcChequeRecord, PdcDirection, PdcStatus } from '../../types/extensions';
import { daysBetweenIso, exportRowsToCsv, formatPkr, makeExtId } from '../../lib/erpExtensionsStore';

interface PdcRegisterViewProps {
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  companyName: string;
}

const STATUS_BADGE: Record<PdcStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  deposited: 'bg-blue-50 text-blue-800 border-blue-200',
  cleared: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  bounced: 'bg-red-50 text-red-800 border-red-200',
};

export function PdcRegisterView({ extensions, onUpdateExtensions, companyName }: PdcRegisterViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [filterDir, setFilterDir] = useState<'all' | PdcDirection>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | PdcStatus>('all');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [form, setForm] = useState({
    direction: 'received' as PdcDirection,
    chequeNumber: '',
    bankName: '',
    partyName: '',
    amount: '',
    chequeDate: today,
    receivedDate: today,
    referenceInvoice: '',
    notes: '',
  });
  const [bounceTarget, setBounceTarget] = useState<string | null>(null);
  const [bounceReason, setBounceReason] = useState('');
  const [bouncePenalty, setBouncePenalty] = useState('0');

  const pdcs = extensions.pdcs;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pdcs
      .filter((c) => (filterDir === 'all' ? true : c.direction === filterDir))
      .filter((c) => (filterStatus === 'all' ? true : c.status === filterStatus))
      .filter((c) =>
        !q
          ? true
          : `${c.chequeNumber} ${c.bankName} ${c.partyName} ${c.referenceInvoice || ''}`.toLowerCase().includes(q)
      )
      .sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
  }, [pdcs, filterDir, filterStatus, search]);

  const kpis = useMemo(() => {
    let pendingReceived = 0;
    let pendingIssued = 0;
    let dueSoonCount = 0;
    let bouncedTotal = 0;
    for (const c of pdcs) {
      if (c.status === 'pending' || c.status === 'deposited') {
        if (c.direction === 'received') pendingReceived += c.amount;
        else pendingIssued += c.amount;
        const diff = daysBetweenIso(today, c.chequeDate);
        if (diff <= 7) dueSoonCount += 1;
      }
      if (c.status === 'bounced') bouncedTotal += c.amount + (c.bouncePenalty || 0);
    }
    return { pendingReceived, pendingIssued, dueSoonCount, bouncedTotal };
  }, [pdcs, today]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(form.amount) || 0;
    if (!form.chequeNumber.trim() || !form.bankName.trim() || !form.partyName.trim() || amount <= 0) return;
    const record: PdcChequeRecord = {
      id: makeExtId('pdc'),
      direction: form.direction,
      chequeNumber: form.chequeNumber.trim(),
      bankName: form.bankName.trim(),
      partyName: form.partyName.trim(),
      amount,
      chequeDate: form.chequeDate,
      receivedDate: form.receivedDate,
      referenceInvoice: form.referenceInvoice.trim() || undefined,
      notes: form.notes.trim() || undefined,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, pdcs: [record, ...pdcs] });
    setForm({
      direction: 'received',
      chequeNumber: '',
      bankName: '',
      partyName: '',
      amount: '',
      chequeDate: today,
      receivedDate: today,
      referenceInvoice: '',
      notes: '',
    });
    setShowForm(false);
  };

  const updateStatus = async (id: string, status: PdcStatus, extra?: Partial<PdcChequeRecord>) => {
    const next = pdcs.map((c) => (c.id === id ? { ...c, status, ...extra } : c));
    await onUpdateExtensions({ ...extensions, pdcs: next });
  };

  const handleBounceConfirm = async (id: string) => {
    await updateStatus(id, 'bounced', {
      bounceReason: bounceReason.trim() || 'Insufficient funds / Returned by bank',
      bouncePenalty: Math.max(0, Number(bouncePenalty) || 0),
    });
    setBounceTarget(null);
    setBounceReason('');
    setBouncePenalty('0');
  };

  const handleDelete = async (id: string) => {
    await onUpdateExtensions({ ...extensions, pdcs: pdcs.filter((c) => c.id !== id) });
  };

  const handleExport = () => {
    exportRowsToCsv(
      `pdc-register-${today}.csv`,
      ['Direction', 'Cheque #', 'Bank', 'Party / Company', 'Amount (PKR)', 'Cheque Date', 'Status', 'Invoice Ref', 'Bounce Reason', 'Penalty'],
      filtered.map((c) => [
        c.direction,
        c.chequeNumber,
        c.bankName,
        c.partyName,
        c.amount,
        c.chequeDate,
        c.status,
        c.referenceInvoice || '',
        c.bounceReason || '',
        c.bouncePenalty || 0,
      ])
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">PDC (Post-Dated Cheques) Register</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track received &amp; issued cheques, maturity alerts, bank deposits, clearances, and bounced penalties — {companyName}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add PDC Cheque</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Receivable</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">{formatPkr(kpis.pendingReceived)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Issued</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">{formatPkr(kpis.pendingIssued)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Due / Overdue (≤7 Days)</div>
          <div className="text-lg font-bold text-amber-700 font-mono tabular-nums mt-1">{kpis.dueSoonCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Bounced + Penalties</div>
          <div className="text-lg font-bold text-red-700 font-mono tabular-nums mt-1">{formatPkr(kpis.bouncedTotal)}</div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleAdd} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="text-sm font-semibold text-slate-900">New Post-Dated Cheque</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={form.direction}
                onChange={(e) => setForm({ ...form, direction: e.target.value as PdcDirection })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="received">Received (From Party)</option>
                <option value="issued">Issued (To Company/Vendor)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cheque Number</label>
              <input
                required
                value={form.chequeNumber}
                onChange={(e) => setForm({ ...form, chequeNumber: e.target.value })}
                placeholder="e.g. 00482911"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name</label>
              <input
                required
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                placeholder="HBL / Meezan / MCB"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Party / Company</label>
              <input
                required
                value={form.partyName}
                onChange={(e) => setForm({ ...form, partyName: e.target.value })}
                placeholder="Party or Vendor name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount (PKR)</label>
              <input
                required
                type="number"
                min="1"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cheque / Due Date</label>
              <input
                required
                type="date"
                value={form.chequeDate}
                onChange={(e) => setForm({ ...form, chequeDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Received / Issued Date</label>
              <input
                required
                type="date"
                value={form.receivedDate}
                onChange={(e) => setForm({ ...form, receivedDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Ref (Optional)</label>
              <input
                value={form.referenceInvoice}
                onChange={(e) => setForm({ ...form, referenceInvoice: e.target.value })}
                placeholder="INV-..."
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              Save Cheque
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cheque #, bank, party, invoice..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>
        <select
          value={filterDir}
          onChange={(e) => setFilterDir(e.target.value as 'all' | PdcDirection)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Types</option>
          <option value="received">Received</option>
          <option value="issued">Issued</option>
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as 'all' | PdcStatus)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="deposited">Deposited</option>
          <option value="cleared">Cleared</option>
          <option value="bounced">Bounced</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Cheque #</th>
                <th className="py-3 px-4">Bank</th>
                <th className="py-3 px-4">Party / Company</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filtered.map((c) => {
                const daysLeft = daysBetweenIso(today, c.chequeDate);
                const isDueSoon = (c.status === 'pending' || c.status === 'deposited') && daysLeft <= 7;
                return (
                  <React.Fragment key={c.id}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        <div className="text-slate-900">{c.chequeDate}</div>
                        {isDueSoon && (
                          <div className={`text-[10px] flex items-center gap-1 ${daysLeft < 0 ? 'text-red-600' : 'text-amber-700'}`}>
                            <AlertTriangle className="w-3 h-3" />
                            <span>{daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `Due in ${daysLeft}d`}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 uppercase font-mono text-[11px] text-slate-600">{c.direction}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-900 font-medium">
                        {c.chequeNumber}
                        {c.referenceInvoice && <div className="text-[10px] text-slate-500">Ref: {c.referenceInvoice}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{c.bankName}</td>
                      <td className="py-2.5 px-4 text-slate-900 font-medium">
                        {c.partyName}
                        {c.status === 'bounced' && c.bounceReason && (
                          <div className="text-[10px] text-red-600">
                            {c.bounceReason} {c.bouncePenalty ? `(+${formatPkr(c.bouncePenalty)} penalty)` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatPkr(c.amount)}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className={`px-2 py-0.5 text-[11px] font-medium border rounded capitalize ${STATUS_BADGE[c.status]}`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1">
                        {c.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void updateStatus(c.id, 'deposited', { depositedDate: today })}
                            className="px-2 py-1 text-[11px] font-medium bg-blue-50 text-blue-800 hover:bg-blue-100 rounded border border-blue-200"
                          >
                            Deposit
                          </button>
                        )}
                        {(c.status === 'pending' || c.status === 'deposited') && (
                          <>
                            <button
                              type="button"
                              onClick={() => void updateStatus(c.id, 'cleared', { clearedDate: today })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-emerald-50 text-emerald-800 hover:bg-emerald-100 rounded border border-emerald-200"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Clear
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setBounceTarget(bounceTarget === c.id ? null : c.id);
                                setBounceReason('');
                                setBouncePenalty('0');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-red-50 text-red-800 hover:bg-red-100 rounded border border-red-200"
                            >
                              <XCircle className="w-3 h-3" />
                              Bounce
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDelete(c.id)}
                          aria-label="Delete cheque"
                          className="p-1 text-slate-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                    {bounceTarget === c.id && (
                      <tr className="bg-red-50/50">
                        <td colSpan={8} className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              value={bounceReason}
                              onChange={(e) => setBounceReason(e.target.value)}
                              placeholder="Bounce reason (e.g. Signature mismatch / Insufficient funds)"
                              className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-red-200 rounded-lg bg-white"
                            />
                            <input
                              type="number"
                              min="0"
                              value={bouncePenalty}
                              onChange={(e) => setBouncePenalty(e.target.value)}
                              placeholder="Penalty PKR"
                              className="w-32 px-3 py-1.5 text-xs font-mono border border-red-200 rounded-lg bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => void handleBounceConfirm(c.id)}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg"
                            >
                              Confirm Bounce
                            </button>
                            <button
                              type="button"
                              onClick={() => setBounceTarget(null)}
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                    No PDC cheques found. Click &quot;Add PDC Cheque&quot; to record received or issued cheques.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
