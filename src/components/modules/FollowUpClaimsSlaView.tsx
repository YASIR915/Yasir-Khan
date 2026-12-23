import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, MessageSquare, PhoneCall, Trash2 } from 'lucide-react';
import type { CustomerClaim } from '../../types/erp';
import type { ClaimSlaTrackingNote, ErpExtensionsState, PaymentFollowUpRecord } from '../../types/extensions';
import { daysBetweenIso, formatPkr, makeExtId } from '../../lib/erpExtensionsStore';
import { normalizeWhatsAppPhone } from '../../lib/whatsappShare';

interface FollowUpClaimsSlaViewProps {
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  claims: CustomerClaim[];
  companyName: string;
}

export function FollowUpClaimsSlaView({
  extensions,
  onUpdateExtensions,
  claims,
  companyName,
}: FollowUpClaimsSlaViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<'followups' | 'claim_sla'>('followups');

  const [fuForm, setFuForm] = useState({
    partyName: '',
    phone: '',
    salesmanName: '',
    promisedDate: today,
    promisedAmount: '',
    notes: '',
  });

  const [noteClaimId, setNoteClaimId] = useState<string | null>(null);
  const [noteContact, setNoteContact] = useState('');
  const [noteLevel, setNoteLevel] = useState<ClaimSlaTrackingNote['escalationLevel']>('normal');
  const [noteText, setNoteText] = useState('');

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fuForm.partyName.trim()) return;
    const rec: PaymentFollowUpRecord = {
      id: makeExtId('fu'),
      partyName: fuForm.partyName.trim(),
      phone: fuForm.phone.trim() || undefined,
      salesmanName: fuForm.salesmanName.trim() || undefined,
      callDate: today,
      promisedDate: fuForm.promisedDate,
      promisedAmount: Math.max(0, Number(fuForm.promisedAmount) || 0),
      outcome: 'promised',
      notes: fuForm.notes.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, followUps: [rec, ...extensions.followUps] });
    setFuForm({ partyName: '', phone: '', salesmanName: '', promisedDate: today, promisedAmount: '', notes: '' });
  };

  const handleAddSlaNote = async (claimId: string) => {
    if (!noteText.trim()) return;
    const rec: ClaimSlaTrackingNote = {
      id: makeExtId('csla'),
      claimId,
      date: today,
      contactPerson: noteContact.trim() || 'Company Rep',
      escalationLevel: noteLevel,
      note: noteText.trim(),
    };
    await onUpdateExtensions({ ...extensions, claimSlaNotes: [rec, ...extensions.claimSlaNotes] });
    setNoteClaimId(null);
    setNoteContact('');
    setNoteLevel('normal');
    setNoteText('');
  };

  const claimAging = useMemo(() => {
    return claims
      .filter((c) => c.status !== 'settled' && c.status !== 'rejected')
      .map((c) => {
        const ageDays = Math.max(0, daysBetweenIso(c.claimDate, today));
        const bucket = ageDays >= 90 ? '90+d Critical' : ageDays >= 60 ? '60-89d Escalated' : ageDays >= 30 ? '30-59d Overdue' : '<30d Active';
        const notes = extensions.claimSlaNotes.filter((n) => n.claimId === c.id);
        return { claim: c, ageDays, bucket, notes };
      })
      .sort((a, b) => b.ageDays - a.ageDays);
  }, [claims, extensions.claimSlaNotes, today]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Payment Follow-Ups, Reminders &amp; Company Claim SLA</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Track promised payment dates, detect broken promises with 1-click WhatsApp reminders, and escalate aging company claims
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setTab('followups')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ${
            tab === 'followups' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <PhoneCall className="w-3.5 h-3.5" />
          <span>Follow-Ups &amp; Promises</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('claim_sla')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ${
            tab === 'claim_sla' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Company Claim SLA ({claimAging.length})</span>
        </button>
      </div>

      {tab === 'followups' && (
        <div className="space-y-5">
          <form onSubmit={handleAddFollowUp} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-semibold text-slate-900">Log Recovery Call / Payment Promise</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input required placeholder="Party / Pharmacy Name" value={fuForm.partyName} onChange={(e) => setFuForm({ ...fuForm, partyName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input placeholder="Phone / WhatsApp #" value={fuForm.phone} onChange={(e) => setFuForm({ ...fuForm, phone: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input placeholder="Salesman" value={fuForm.salesmanName} onChange={(e) => setFuForm({ ...fuForm, salesmanName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input required type="date" value={fuForm.promisedDate} onChange={(e) => setFuForm({ ...fuForm, promisedDate: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input type="number" min="0" placeholder="Promised Amount (PKR)" value={fuForm.promisedAmount} onChange={(e) => setFuForm({ ...fuForm, promisedAmount: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input placeholder="Call Remarks" value={fuForm.notes} onChange={(e) => setFuForm({ ...fuForm, notes: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Save Follow-Up</button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Party</th>
                    <th className="py-2.5 px-4">Salesman</th>
                    <th className="py-2.5 px-4">Promised Date</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extensions.followUps.map((f) => {
                    const overdue = f.outcome === 'promised' && daysBetweenIso(f.promisedDate, today) > 0;
                    const msg = `Assalam-o-Alaikum ${f.partyName},\nGentle payment reminder from ${companyName}. Promised amount: ${formatPkr(f.promisedAmount)} (Due date: ${f.promisedDate}). Please confirm once deposited. JazakAllah!`;
                    return (
                      <tr key={f.id} className={overdue ? 'bg-red-50/40' : ''}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          {f.partyName}
                          {f.notes && <div className="text-[10px] text-slate-500">{f.notes}</div>}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{f.salesmanName || '—'}</td>
                        <td className="py-2.5 px-4 font-mono">
                          {f.promisedDate}
                          {overdue && <div className="text-[10px] text-red-700 font-semibold">Broken / Overdue</div>}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">{formatPkr(f.promisedAmount)}</td>
                        <td className="py-2.5 px-4 capitalize font-mono text-[11px]">{overdue ? 'broken' : f.outcome}</td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1">
                          <a
                            href={`https://wa.me/${normalizeWhatsAppPhone(f.phone || '')}?text=${encodeURIComponent(msg)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100"
                          >
                            <MessageSquare className="w-3 h-3" /> WhatsApp
                          </a>
                          {f.outcome !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => void onUpdateExtensions({ ...extensions, followUps: extensions.followUps.map((x) => (x.id === f.id ? { ...x, outcome: 'paid' } : x)) })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-100 text-slate-800 rounded"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Paid
                            </button>
                          )}
                          <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, followUps: extensions.followUps.filter((x) => x.id !== f.id) })} className="p-1 text-slate-400 hover:text-red-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {extensions.followUps.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No payment follow-ups recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'claim_sla' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4">Claim #</th>
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4">Party</th>
                  <th className="py-2.5 px-4 text-right">Remaining</th>
                  <th className="py-2.5 px-4">Age / SLA Bucket</th>
                  <th className="py-2.5 px-4 text-right">Follow-Up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {claimAging.map(({ claim, ageDays, bucket, notes }) => (
                  <React.Fragment key={claim.id}>
                    <tr>
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">{claim.claimNumber}</td>
                      <td className="py-2.5 px-4 text-slate-800">{claim.company}</td>
                      <td className="py-2.5 px-4 text-slate-700">{claim.customerName}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold">{formatPkr(claim.remainingAmount)}</td>
                      <td className="py-2.5 px-4">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded ${
                          ageDays >= 60 ? 'bg-red-50 text-red-800 border-red-200' : ageDays >= 30 ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}>
                          {ageDays >= 30 && <AlertTriangle className="w-3 h-3" />}
                          {ageDays}d · {bucket}
                        </span>
                        {notes[0] && <div className="text-[10px] text-slate-500 mt-0.5">Last: {notes[0].date} — {notes[0].note}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button type="button" onClick={() => setNoteClaimId(noteClaimId === claim.id ? null : claim.id)} className="px-2.5 py-1 text-[11px] font-medium bg-slate-900 text-white rounded">
                          Log Call
                        </button>
                      </td>
                    </tr>
                    {noteClaimId === claim.id && (
                      <tr className="bg-slate-50">
                        <td colSpan={6} className="p-3">
                          <div className="flex flex-wrap gap-2 items-center">
                            <input placeholder="Company Rep Name" value={noteContact} onChange={(e) => setNoteContact(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white" />
                            <select value={noteLevel} onChange={(e) => setNoteLevel(e.target.value as ClaimSlaTrackingNote['escalationLevel'])} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                              <option value="normal">Normal</option><option value="escalated">Escalated</option><option value="critical">Critical</option>
                            </select>
                            <input placeholder="Follow-up note / email ref" value={noteText} onChange={(e) => setNoteText(e.target.value)} className="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white" />
                            <button type="button" onClick={() => void handleAddSlaNote(claim.id)} className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg">Save</button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
                {claimAging.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No pending customer claims found.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
