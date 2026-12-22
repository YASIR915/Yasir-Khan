import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Plus,
  ShieldCheck,
  ThermometerSnowflake,
  Trash2,
  X,
} from 'lucide-react';
import type { ComplianceLog, ComplianceLogType, UserRole } from '../../types/erp';
import {
  createComplianceLog,
  deleteComplianceLog,
} from '../../lib/pharmaOpsService';
import type { ActorContext } from '../../lib/erpService';

interface ComplianceLogViewProps {
  role: UserRole;
  actor: ActorContext;
  logs: ComplianceLog[];
  onReload: () => Promise<void>;
}

export function ComplianceLogView({
  role,
  actor,
  logs,
  onReload,
}: ComplianceLogViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [tab, setTab] = useState<'all' | ComplianceLogType>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [logType, setLogType] = useState<ComplianceLogType>('cold_chain');
  const [logDate, setLogDate] = useState(todayIso);
  const [logTime, setLogTime] = useState(() => new Date().toTimeString().slice(0, 5));
  const [unitOrItem, setUnitOrItem] = useState('');
  const [tempC, setTempC] = useState('4.5');
  const [batchCode, setBatchCode] = useState('');
  const [qty, setQty] = useState('');
  const [partyOrRef, setPartyOrRef] = useState('');
  const [remarks, setRemarks] = useState('');

  const filtered = useMemo(
    () => logs.filter((l) => tab === 'all' || l.logType === tab),
    [logs, tab]
  );

  const alertsCount = useMemo(
    () => logs.filter((l) => l.logType === 'cold_chain' && l.inRange === false).length,
    [logs]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSaving(true);
    try {
      await createComplianceLog(actor, {
        logType,
        logDate,
        logTime,
        unitOrItem,
        tempC: logType === 'cold_chain' ? Number(tempC) : undefined,
        batchCode: logType === 'narcotics' ? batchCode : undefined,
        qty: logType === 'narcotics' && qty ? Number(qty) : undefined,
        partyOrRef: logType === 'narcotics' ? partyOrRef : undefined,
        remarks,
      });
      await onReload();
      setModalOpen(false);
      setUnitOrItem('');
      setBatchCode('');
      setQty('');
      setPartyOrRef('');
      setRemarks('');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save compliance entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
            <ThermometerSnowflake className="w-5 h-5 text-sky-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Cold-Chain Temperature &amp; Narcotics Compliance Register
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Daily fridge temperature logs (automatic alert outside 2°C–8°C) and controlled/narcotic item issue &amp; receipt register.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setErrMsg(null);
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add Entry</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Cold-Chain Readings</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-sky-700">
            {logs.filter((l) => l.logType === 'cold_chain').length}
          </div>
        </div>
        <div className="bg-white border border-rose-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-rose-700">Out-of-Range Temp Alerts</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-700">{alertsCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Narcotics Register Entries</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {logs.filter((l) => l.logType === 'narcotics').length}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-1.5">
          {(['all', 'cold_chain', 'narcotics'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t === 'all' ? 'All Entries' : t === 'cold_chain' ? 'Cold-Chain (2–8°C)' : 'Narcotics Register'}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            No compliance entries logged yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left">Date / Time</th>
                  <th className="px-3 py-2.5 text-left">Register</th>
                  <th className="px-3 py-2.5 text-left">Fridge / Item</th>
                  <th className="px-3 py-2.5 text-left">Temp / Qty</th>
                  <th className="px-3 py-2.5 text-left">Party / Ref</th>
                  <th className="px-3 py-2.5 text-left">Checked By</th>
                  {role === 'admin' && <th className="px-3 py-2.5 text-right">Del</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((l) => (
                  <tr key={l.id} className={l.logType === 'cold_chain' && l.inRange === false ? 'bg-rose-50/40' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{l.logDate}</div>
                      <div className="text-[10px] text-slate-500">{l.logTime || '—'}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${l.logType === 'cold_chain' ? 'bg-sky-50 text-sky-800 border-sky-200' : 'bg-purple-50 text-purple-800 border-purple-200'}`}>
                        {l.logType === 'cold_chain' ? 'Cold-Chain' : 'Narcotics'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{l.unitOrItem}</div>
                      {l.batchCode && <div className="font-mono text-[10px] text-slate-500">Batch {l.batchCode}</div>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono">
                      {l.logType === 'cold_chain' && l.tempC !== undefined ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded border ${l.inRange ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-100 text-rose-800 border-rose-200'}`}>
                          {!l.inRange && <AlertTriangle className="w-3 h-3" />}
                          {l.tempC.toFixed(1)}°C {l.inRange ? 'OK' : 'ALERT'}
                        </span>
                      ) : l.qty !== undefined ? (
                        <span className="font-semibold text-slate-900">Qty {l.qty}</span>
                      ) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{l.partyOrRef || l.remarks || '—'}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{l.checkedBy}</td>
                    {role === 'admin' && (
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" onClick={() => void deleteComplianceLog(actor, l).then(onReload)} className="p-1 text-slate-400 hover:text-rose-600">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Add Compliance Log Entry</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3 text-xs">
              {errMsg && <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{errMsg}</div>}
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-3">
                  <label className="block font-semibold text-slate-700 mb-1">Register Type</label>
                  <select value={logType} onChange={(e) => setLogType(e.target.value as ComplianceLogType)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="cold_chain">Cold-Chain Temperature (2°C–8°C)</option>
                    <option value="narcotics">Narcotics / Controlled Drug</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Date</label>
                  <input type="date" required value={logDate} onChange={(e) => setLogDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Time</label>
                  <input type="time" value={logTime} onChange={(e) => setLogTime(e.target.value)} className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {logType === 'cold_chain' ? 'Fridge / Cold Room Unit' : 'Controlled Drug / Item Name'}
                </label>
                <input required value={unitOrItem} onChange={(e) => setUnitOrItem(e.target.value)} placeholder={logType === 'cold_chain' ? 'Main Vaccine Fridge #1' : 'Item name'} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
              </div>
              {logType === 'cold_chain' ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Temperature (°C) — Safe range: 2°C to 8°C</label>
                  <input type="number" step="0.1" required value={tempC} onChange={(e) => setTempC(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Batch Code</label>
                    <input value={batchCode} onChange={(e) => setBatchCode(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Quantity</label>
                    <input type="number" min={0} value={qty} onChange={(e) => setQty(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div className="col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Party / Prescription Ref</label>
                    <input value={partyOrRef} onChange={(e) => setPartyOrRef(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                  </div>
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold disabled:opacity-60">
                  {saving ? 'Saving...' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
