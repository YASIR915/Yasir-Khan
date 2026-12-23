import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Search, ShieldCheck, X } from 'lucide-react';
import { AccountOnMode, ORG_ID } from '../types/erp';
import { UnifiedParty } from '../lib/dualAccount';
import { ActorContext, saveCustomer } from '../lib/erpService';

interface Props {
  open: boolean;
  party: UnifiedParty | null;
  allParties: UnifiedParty[];
  actor: ActorContext;
  onClose: () => void;
  onSaved: () => void;
}

export const DualAccountConfigModal: React.FC<Props> = ({
  open,
  party,
  allParties,
  actor,
  onClose,
  onSaved,
}) => {
  const [accountOn, setAccountOn] = useState<AccountOnMode>('normal');
  const [settlementPartyId, setSettlementPartyId] = useState('');
  const [partySearch, setPartySearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !party) return;
    setAccountOn(party.accountOn === 'fake' ? 'fake' : 'normal');
    setSettlementPartyId(party.settlementPartyId || '');
    setPartySearch('');
    setErr(null);
  }, [open, party]);

  const filteredSettlementOptions = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    return allParties.filter((p) => {
      if (!q) return true;
      return `${p.custCode} ${p.company} ${p.name} ${p.address || ''}`.toLowerCase().includes(q);
    });
  }, [allParties, partySearch]);

  const selectedSettlementParty = useMemo(
    () => allParties.find((p) => p.id === settlementPartyId) || null,
    [allParties, settlementPartyId]
  );

  if (!open || !party) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);

    if (accountOn === 'fake' && !selectedSettlementParty) {
      setErr('Please select a Payment / Settlement Account party when Account On = Fake.');
      return;
    }

    setSaving(true);
    try {
      const existing = party.customerDoc;
      await saveCustomer(actor, {
        id: existing?.id,
        presetId: existing ? undefined : party.id,
        custCode: existing?.custCode ?? party.custCode,
        name: existing?.name || party.name || party.company,
        company: existing?.company || party.company,
        email: existing?.email || party.email || `${party.id}@customer.local`,
        phone: existing?.phone || party.phone,
        address: existing?.address || party.address,
        ntn: existing?.ntn || party.ntn,
        custType: existing?.custType || party.custType || 'Pharmacy',
        licenseNo: existing?.licenseNo || party.licenseNo,
        licenseExpiry: existing?.licenseExpiry || party.licenseExpiry,
        form9No: existing?.form9No || party.form9No,
        form9Expiry: existing?.form9Expiry || party.form9Expiry,
        creditLimit: existing?.creditLimit ?? 100000,
        balance: existing?.balance ?? 0,
        status: existing?.status || 'active',
        accountOn,
        settlementPartyId: accountOn === 'fake' ? selectedSettlementParty?.id : undefined,
        settlementPartyCode: accountOn === 'fake' ? selectedSettlementParty?.custCode : undefined,
        settlementPartyName: accountOn === 'fake' ? selectedSettlementParty?.company : undefined,
        cashOnly: existing?.cashOnly,
        cashOnlyReason: existing?.cashOnlyReason,
      });
      onSaved();
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not save Dual Account configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-lg w-full shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700" />
              Dual Account Configuration
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Applies across Sales, Invoicing, Payments, Ledgers & Reports
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-4">
          {err && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
              {err}
            </div>
          )}

          {/* Original Party Card */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Original Party (Sales + Approval)
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                {party.custCode || ORG_ID}
              </span>
            </div>
            <p className="text-sm font-bold text-slate-900 mt-1">{party.company}</p>
            {party.address && <p className="text-xs text-slate-500 mt-0.5">{party.address}</p>}
          </div>

          {/* Account On Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Account On
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setAccountOn('normal')}
                className={`px-3.5 py-2.5 rounded-lg border text-left transition-colors ${
                  accountOn === 'normal'
                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <p className="text-xs font-bold">Normal Account</p>
                <p className="text-[11px] opacity-75 mt-0.5">
                  All sales, payments & printed invoices stay on this party.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setAccountOn('fake')}
                className={`px-3.5 py-2.5 rounded-lg border text-left transition-colors ${
                  accountOn === 'fake'
                    ? 'border-amber-600 bg-amber-50 text-amber-950'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <p className="text-xs font-bold">Fake (Dual Account)</p>
                <p className="text-[11px] opacity-75 mt-0.5">
                  Sales/Approval on original; Payment & Invoice Print on settlement party.
                </p>
              </button>
            </div>
          </div>

          {/* Dynamic Payment / Settlement Account Dropdown */}
          {accountOn === 'fake' && (
            <div className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50/40 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-amber-950">
                  Payment / Settlement Account *
                </label>
                <span className="text-[11px] text-amber-700">
                  {allParties.length} parties available
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={partySearch}
                  onChange={(e) => setPartySearch(e.target.value)}
                  placeholder="Search any existing party by code or name..."
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-amber-200 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
              </div>

              <select
                required
                value={settlementPartyId}
                onChange={(e) => setSettlementPartyId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-amber-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
              >
                <option value="">-- Select Settlement / Printed Party --</option>
                {filteredSettlementOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.custCode ? `[${p.custCode}] ` : ''}
                    {p.company}
                    {p.id === party.id ? ' (Self)' : ''}
                  </option>
                ))}
              </select>

              {selectedSettlementParty && (
                <div className="flex items-center gap-2 text-[11px] text-slate-700 bg-white border border-amber-200 rounded px-2.5 py-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <div className="min-w-0">
                    <span className="font-semibold">Sales & Approval:</span> {party.company}
                    <ArrowRight className="w-3 h-3 inline mx-1.5 text-slate-400" />
                    <span className="font-semibold text-amber-800">Payment & Printed Name:</span>{' '}
                    {selectedSettlementParty.company}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-md disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Dual Account Setting'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
