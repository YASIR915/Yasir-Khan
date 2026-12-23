import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Lock, Unlock } from 'lucide-react';
import type { SalesmanDocument } from '../types/erp';
import { SalesmanSelect } from './SalesmanSelect';
import {
  countActiveInvoiceLocks,
  INVOICE_LOCK_BACKDATE_PRESETS,
  INVOICE_LOCK_EXPIRY_PRESETS,
  INVOICE_LOCK_OVERDUE_PRESETS,
  type InvoiceLockConfig,
  type InvoiceLockFieldKey,
} from '../lib/invoiceLocksEngine';

interface InvoiceLocksBarProps {
  locks: InvoiceLockConfig;
  areaOptions: string[];
  cityOptions: string[];
  custTypeOptions?: string[];
  companyOptions: string[];
  groupOptions: string[];
  salesmen: SalesmanDocument[];
  salesmanOptions: Array<{ label: string; value: string }>;
  matchingCustomerCount: number;
  totalCustomerCount: number;
  matchingProductCount: number;
  totalProductCount: number;
  defaultExpanded?: boolean;
  compact?: boolean;
  onUpdateLock: (patch: Partial<InvoiceLockConfig>) => void;
  onUnlockField: (field: InvoiceLockFieldKey) => void;
  onUnlockAll: () => void;
}

export function InvoiceLocksBar({
  locks,
  areaOptions,
  cityOptions,
  custTypeOptions = ['Pharmacy', 'Hospital', 'Doctor', 'Wholesale', 'Clinic'],
  companyOptions,
  groupOptions,
  salesmen,
  salesmanOptions,
  matchingCustomerCount,
  totalCustomerCount,
  matchingProductCount,
  totalProductCount,
  defaultExpanded = false,
  compact = false,
  onUpdateLock,
  onUnlockField,
  onUnlockAll,
}: InvoiceLocksBarProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  // Local draft selections before pressing Lock
  const [areaDraft, setAreaDraft] = useState(locks.area || '');
  const [cityDraft, setCityDraft] = useState(locks.city || '');
  const [custTypeDraft, setCustTypeDraft] = useState(locks.custType || '');
  const [companyDraft, setCompanyDraft] = useState(locks.company || '');
  const [groupDraft, setGroupDraft] = useState(locks.group || '');
  const [expiryDraft, setExpiryDraft] = useState(
    locks.minExpiryDays ? String(locks.minExpiryDays) : '120'
  );
  const [overdueDraft, setOverdueDraft] = useState(
    locks.maxOverdueDays ? String(locks.maxOverdueDays) : '30'
  );
  const [discountDraft, setDiscountDraft] = useState(
    typeof locks.maxDiscountPct === 'number' ? String(locks.maxDiscountPct) : '5'
  );
  const [bonusDraft, setBonusDraft] = useState(
    typeof locks.maxBonusPct === 'number' ? String(locks.maxBonusPct) : '10'
  );
  const [backdateDraft, setBackdateDraft] = useState(
    typeof locks.maxBackdateDays === 'number' ? String(locks.maxBackdateDays) : '0'
  );
  const [salesmanDraftId, setSalesmanDraftId] = useState(locks.salesmanId || '');
  const [salesmanDraftName, setSalesmanDraftName] = useState(locks.salesmanName || '');
  const [bookerDraftId, setBookerDraftId] = useState(locks.bookerId || '');
  const [bookerDraftName, setBookerDraftName] = useState(locks.bookerName || '');

  useEffect(() => {
    setAreaDraft(locks.area || '');
  }, [locks.area]);

  useEffect(() => {
    setCityDraft(locks.city || '');
  }, [locks.city]);

  useEffect(() => {
    setCustTypeDraft(locks.custType || '');
  }, [locks.custType]);

  useEffect(() => {
    setCompanyDraft(locks.company || '');
  }, [locks.company]);

  useEffect(() => {
    setGroupDraft(locks.group || '');
  }, [locks.group]);

  useEffect(() => {
    if (locks.minExpiryDays) setExpiryDraft(String(locks.minExpiryDays));
  }, [locks.minExpiryDays]);

  useEffect(() => {
    if (locks.maxOverdueDays) setOverdueDraft(String(locks.maxOverdueDays));
  }, [locks.maxOverdueDays]);

  useEffect(() => {
    if (typeof locks.maxDiscountPct === 'number') setDiscountDraft(String(locks.maxDiscountPct));
  }, [locks.maxDiscountPct]);

  useEffect(() => {
    if (typeof locks.maxBonusPct === 'number') setBonusDraft(String(locks.maxBonusPct));
  }, [locks.maxBonusPct]);

  useEffect(() => {
    if (typeof locks.maxBackdateDays === 'number') setBackdateDraft(String(locks.maxBackdateDays));
  }, [locks.maxBackdateDays]);

  useEffect(() => {
    setSalesmanDraftId(locks.salesmanId || '');
    setSalesmanDraftName(locks.salesmanName || '');
  }, [locks.salesmanId, locks.salesmanName]);

  useEffect(() => {
    setBookerDraftId(locks.bookerId || '');
    setBookerDraftName(locks.bookerName || '');
  }, [locks.bookerId, locks.bookerName]);

  const activeCount = countActiveInvoiceLocks(locks);

  const activeChips: Array<{ key: InvoiceLockFieldKey; label: string; value: string }> = [];
  if (locks.area) activeChips.push({ key: 'area', label: 'Area', value: locks.area });
  if (locks.city) activeChips.push({ key: 'city', label: 'City', value: locks.city });
  if (locks.custType) activeChips.push({ key: 'custType', label: 'Party Type', value: locks.custType });
  if (locks.salesmanName || locks.salesmanId) {
    activeChips.push({
      key: 'salesman',
      label: 'Salesman',
      value: locks.salesmanName || locks.salesmanId || '',
    });
  }
  if (locks.bookerName || locks.bookerId) {
    activeChips.push({
      key: 'booker',
      label: 'Booker',
      value: locks.bookerName || locks.bookerId || '',
    });
  }
  if (locks.company) activeChips.push({ key: 'company', label: 'Company', value: locks.company });
  if (locks.group) activeChips.push({ key: 'group', label: 'Group', value: locks.group });
  if (locks.minExpiryDays && locks.minExpiryDays > 0) {
    activeChips.push({
      key: 'minExpiryDays',
      label: 'Expiry',
      value: `> ${locks.minExpiryDays} days`,
    });
  }
  if (locks.creditLimitLock) {
    activeChips.push({ key: 'creditLimitLock', label: 'Credit', value: 'Limit Enforced' });
  }
  if (locks.maxOverdueDays && locks.maxOverdueDays > 0) {
    activeChips.push({ key: 'maxOverdueDays', label: 'Overdue', value: `<= ${locks.maxOverdueDays}d` });
  }
  if (typeof locks.maxDiscountPct === 'number' && locks.maxDiscountPct >= 0) {
    activeChips.push({ key: 'maxDiscountPct', label: 'Max Disc', value: `${locks.maxDiscountPct}%` });
  }
  if (typeof locks.maxBonusPct === 'number' && locks.maxBonusPct >= 0) {
    activeChips.push({ key: 'maxBonusPct', label: 'Max Bonus', value: `${locks.maxBonusPct}%` });
  }
  if (typeof locks.maxBackdateDays === 'number' && locks.maxBackdateDays >= 0) {
    activeChips.push({
      key: 'maxBackdateDays',
      label: 'Date',
      value: locks.maxBackdateDays === 0 ? 'Today Only' : `<= ${locks.maxBackdateDays}d back`,
    });
  }
  if (locks.preventNegativeStock) {
    activeChips.push({ key: 'preventNegativeStock', label: 'Stock', value: 'No Negative' });
  }
  if (locks.blockDuplicateSameDay) {
    activeChips.push({ key: 'blockDuplicateSameDay', label: 'Duplicate', value: 'Same-Day Blocked' });
  }

  return (
    <div
      className={`rounded-xl border transition-colors ${
        activeCount > 0
          ? 'bg-amber-50/60 border-amber-300'
          : 'bg-white border-slate-200'
      }`}
    >
      {/* Header Row */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${
          compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 hover:text-amber-900"
          >
            {activeCount > 0 ? (
              <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            ) : (
              <Unlock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span>Invoicing Locks</span>
            <span
              className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                activeCount > 0
                  ? 'bg-amber-200 text-amber-950'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {activeCount > 0 ? `${activeCount} ACTIVE` : 'OFF'}
            </span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>

          {activeChips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 text-[11px] font-medium bg-white border border-amber-300 text-amber-950 rounded"
            >
              <strong className="text-amber-800">{chip.label}:</strong>
              <span className="truncate max-w-[130px]">{chip.value}</span>
              <button
                type="button"
                onClick={() => onUnlockField(chip.key)}
                title={`Unlock ${chip.label}`}
                className="ml-0.5 px-1 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-50 rounded inline-flex items-center gap-0.5"
              >
                <Unlock className="w-2.5 h-2.5" />
                <span>Unlock</span>
              </button>
            </span>
          ))}

          {activeCount === 0 && !expanded && (
            <span className="text-[11px] text-slate-500">
              Area, City, Party Type, Salesman, Booker, Company, Group, Expiry, Credit, Overdue, Disc/Bonus, Date, Stock &amp; Duplicate Locks
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(locks.area || locks.city || locks.custType) && (
            <span className="text-[10px] font-mono text-amber-900">
              Parties: {matchingCustomerCount}/{totalCustomerCount}
            </span>
          )}
          {(locks.company || locks.group) && (
            <span className="text-[10px] font-mono text-amber-900">
              Items: {matchingProductCount}/{totalProductCount}
            </span>
          )}
          {activeCount > 0 && (
            <button
              type="button"
              onClick={onUnlockAll}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 rounded-md"
            >
              <Unlock className="w-3 h-3" />
              <span>Unlock All</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="px-2.5 py-1 text-[11px] font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md"
          >
            {expanded ? 'Hide Locks' : 'Set Locks'}
          </button>
        </div>
      </div>

      {/* Expandable Controls */}
      {expanded && (
        <div className="border-t border-slate-200/80 bg-white/80 px-3.5 py-3 space-y-3 rounded-b-xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {/* Area Lock */}
            <div className={`p-2.5 rounded-lg border ${locks.area ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Area Lock</label>
                {locks.area ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('area')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={areaDraft}
                  onChange={(e) => setAreaDraft(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="">-- Select Area --</option>
                  {areaOptions.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!areaDraft}
                  onClick={() => onUpdateLock({ area: areaDraft })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            {/* City Lock */}
            <div className={`p-2.5 rounded-lg border ${locks.city ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">City Lock</label>
                {locks.city ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('city')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={cityDraft}
                  onChange={(e) => setCityDraft(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="">-- Select City --</option>
                  {cityOptions.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!cityDraft}
                  onClick={() => onUpdateLock({ city: cityDraft })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            {/* Salesman Lock */}
            <div className={`p-2.5 rounded-lg border ${(locks.salesmanName || locks.salesmanId) ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Salesman Lock</label>
                {(locks.salesmanName || locks.salesmanId) ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('salesman')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  {salesmen.length > 0 ? (
                    <SalesmanSelect
                      salesmen={salesmen}
                      valueId={salesmanDraftId}
                      roleFilter="Salesman"
                      allowClear
                      placeholder="Select Salesman..."
                      onChange={(s) => {
                        setSalesmanDraftId(s ? s.id : '');
                        setSalesmanDraftName(s ? s.name : '');
                      }}
                    />
                  ) : (
                    <select
                      value={salesmanDraftName}
                      onChange={(e) => {
                        setSalesmanDraftId('');
                        setSalesmanDraftName(e.target.value);
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">-- Select Salesman --</option>
                      {salesmanOptions.map((rep) => (
                        <option key={rep.value} value={rep.value}>{rep.label}</option>
                      ))}
                    </select>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!salesmanDraftName && !salesmanDraftId}
                  onClick={() =>
                    onUpdateLock({
                      salesmanId: salesmanDraftId || undefined,
                      salesmanName: salesmanDraftName || undefined,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            {/* Booker Lock */}
            <div className={`p-2.5 rounded-lg border ${(locks.bookerName || locks.bookerId) ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Booker Lock</label>
                {(locks.bookerName || locks.bookerId) ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('booker')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  {salesmen.length > 0 ? (
                    <SalesmanSelect
                      salesmen={salesmen}
                      valueId={bookerDraftId}
                      roleFilter="Booker"
                      allowClear
                      placeholder="Select Booker..."
                      onChange={(s) => {
                        setBookerDraftId(s ? s.id : '');
                        setBookerDraftName(s ? s.name : '');
                      }}
                    />
                  ) : (
                    <select
                      value={bookerDraftName}
                      onChange={(e) => {
                        setBookerDraftId('');
                        setBookerDraftName(e.target.value);
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">-- Select Booker --</option>
                      {salesmanOptions.map((rep) => (
                        <option key={rep.value} value={rep.value}>{rep.label}</option>
                      ))}
                    </select>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!bookerDraftName && !bookerDraftId}
                  onClick={() =>
                    onUpdateLock({
                      bookerId: bookerDraftId || undefined,
                      bookerName: bookerDraftName || undefined,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            {/* Company Lock */}
            <div className={`p-2.5 rounded-lg border ${locks.company ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Company Lock</label>
                {locks.company ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('company')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={companyDraft}
                  onChange={(e) => setCompanyDraft(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="">-- Select Company --</option>
                  {companyOptions.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!companyDraft}
                  onClick={() => onUpdateLock({ company: companyDraft })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            {/* Group Lock */}
            <div className={`p-2.5 rounded-lg border ${locks.group ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Item Group Lock</label>
                {locks.group ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('group')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={groupDraft}
                  onChange={(e) => setGroupDraft(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="">-- Select Group --</option>
                  {groupOptions.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!groupDraft}
                  onClick={() => onUpdateLock({ group: groupDraft })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>
          </div>

          {/* Short Expiry Lock Row */}
          <div className={`p-2.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${locks.minExpiryDays ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-semibold text-slate-800">
                  Short Expiry Lock (Min Days Remaining)
                </label>
                {locks.minExpiryDays ? (
                  <span className="text-[10px] font-mono font-bold text-amber-900">
                    Active: &gt; {locks.minExpiryDays} days
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-600">
                Only batches with expiry strictly greater than the locked days can be invoiced.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {INVOICE_LOCK_EXPIRY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setExpiryDraft(String(preset));
                    onUpdateLock({ minExpiryDays: preset });
                  }}
                  className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                    locks.minExpiryDays === preset
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {preset}d
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={1825}
                value={expiryDraft}
                onChange={(e) => setExpiryDraft(e.target.value)}
                placeholder="120"
                className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded-md"
              />
              <button
                type="button"
                disabled={!expiryDraft || Number(expiryDraft) <= 0}
                onClick={() =>
                  onUpdateLock({ minExpiryDays: Math.max(1, Math.floor(Number(expiryDraft) || 0)) })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md"
              >
                <Lock className="w-3 h-3" />
                Lock
              </button>
              {locks.minExpiryDays ? (
                <button
                  type="button"
                  onClick={() => onUnlockField('minExpiryDays')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 rounded-md"
                >
                  <Unlock className="w-3 h-3" />
                  Unlock
                </button>
              ) : null}
            </div>
          </div>

          {/* Party Type + Credit / Stock / Duplicate Quick Locks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* #5 Party Type Lock */}
            <div className={`p-2.5 rounded-lg border ${locks.custType ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Party Type Lock</label>
                {locks.custType ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('custType')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={custTypeDraft}
                  onChange={(e) => setCustTypeDraft(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="">-- Select Type --</option>
                  {custTypeOptions.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!custTypeDraft}
                  onClick={() => onUpdateLock({ custType: custTypeDraft })}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            {/* #2a Credit Limit Lock */}
            <div className={`p-2.5 rounded-lg border flex flex-col justify-between gap-2 ${locks.creditLimitLock ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div>
                <div className="text-[11px] font-semibold text-slate-800">Credit Limit Lock</div>
                <p className="text-[10px] text-slate-600 mt-0.5">Block if balance + bill exceeds credit limit.</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  locks.creditLimitLock
                    ? onUnlockField('creditLimitLock')
                    : onUpdateLock({ creditLimitLock: true })
                }
                className={`w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors ${
                  locks.creditLimitLock
                    ? 'bg-amber-600 hover:bg-amber-700 border-amber-700 text-white'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                {locks.creditLimitLock ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                {locks.creditLimitLock ? 'Locked (Click to Unlock)' : 'Enable Lock'}
              </button>
            </div>

            {/* #6 Available Stock Lock */}
            <div className={`p-2.5 rounded-lg border flex flex-col justify-between gap-2 ${locks.preventNegativeStock ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div>
                <div className="text-[11px] font-semibold text-slate-800">Available Stock Lock</div>
                <p className="text-[10px] text-slate-600 mt-0.5">Block zero/negative stock billing per batch.</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  locks.preventNegativeStock
                    ? onUnlockField('preventNegativeStock')
                    : onUpdateLock({ preventNegativeStock: true })
                }
                className={`w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors ${
                  locks.preventNegativeStock
                    ? 'bg-amber-600 hover:bg-amber-700 border-amber-700 text-white'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                {locks.preventNegativeStock ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                {locks.preventNegativeStock ? 'Locked (Click to Unlock)' : 'Enable Lock'}
              </button>
            </div>

            {/* #8 Same-Day Duplicate Invoice Lock */}
            <div className={`p-2.5 rounded-lg border flex flex-col justify-between gap-2 ${locks.blockDuplicateSameDay ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div>
                <div className="text-[11px] font-semibold text-slate-800">Same-Day Duplicate Lock</div>
                <p className="text-[10px] text-slate-600 mt-0.5">Block repeat bill for same party on same day.</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  locks.blockDuplicateSameDay
                    ? onUnlockField('blockDuplicateSameDay')
                    : onUpdateLock({ blockDuplicateSameDay: true })
                }
                className={`w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors ${
                  locks.blockDuplicateSameDay
                    ? 'bg-amber-600 hover:bg-amber-700 border-amber-700 text-white'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                {locks.blockDuplicateSameDay ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                {locks.blockDuplicateSameDay ? 'Locked (Click to Unlock)' : 'Enable Lock'}
              </button>
            </div>
          </div>

          {/* #3 Max Discount % & Max Bonus % Caps */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className={`p-2.5 rounded-lg border ${typeof locks.maxDiscountPct === 'number' ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Max Discount % Lock</label>
                {typeof locks.maxDiscountPct === 'number' ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('maxDiscountPct')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[0, 3, 5, 10, 15].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setDiscountDraft(String(pct));
                      onUpdateLock({ maxDiscountPct: pct });
                    }}
                    className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                      locks.maxDiscountPct === pct
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={discountDraft}
                  onChange={(e) => setDiscountDraft(e.target.value)}
                  placeholder="5"
                  className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  disabled={discountDraft === '' || Number(discountDraft) < 0}
                  onClick={() =>
                    onUpdateLock({ maxDiscountPct: Math.max(0, Math.min(100, Number(discountDraft) || 0)) })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>

            <div className={`p-2.5 rounded-lg border ${typeof locks.maxBonusPct === 'number' ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-800">Max Bonus % Lock</label>
                {typeof locks.maxBonusPct === 'number' ? (
                  <button
                    type="button"
                    onClick={() => onUnlockField('maxBonusPct')}
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Unlock className="w-3 h-3" /> Unlock
                  </button>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[0, 5, 10, 15, 20].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setBonusDraft(String(pct));
                      onUpdateLock({ maxBonusPct: pct });
                    }}
                    className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                      locks.maxBonusPct === pct
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
                <input
                  type="number"
                  min={0}
                  max={500}
                  step="1"
                  value={bonusDraft}
                  onChange={(e) => setBonusDraft(e.target.value)}
                  placeholder="10"
                  className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  disabled={bonusDraft === '' || Number(bonusDraft) < 0}
                  onClick={() =>
                    onUpdateLock({ maxBonusPct: Math.max(0, Math.min(500, Number(bonusDraft) || 0)) })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md"
                >
                  <Lock className="w-3 h-3" />
                  Lock
                </button>
              </div>
            </div>
          </div>

          {/* #2b Overdue Bills Lock Row */}
          <div className={`p-2.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${locks.maxOverdueDays ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-semibold text-slate-800">
                  Overdue Bill Lock (Max Days Past Due)
                </label>
                {locks.maxOverdueDays ? (
                  <span className="text-[10px] font-mono font-bold text-amber-900">
                    Active: max {locks.maxOverdueDays}d overdue
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-600">
                Block new invoices if customer has unpaid bills overdue beyond this many days.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {INVOICE_LOCK_OVERDUE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setOverdueDraft(String(preset));
                    onUpdateLock({ maxOverdueDays: preset });
                  }}
                  className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                    locks.maxOverdueDays === preset
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {preset}d
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={1825}
                value={overdueDraft}
                onChange={(e) => setOverdueDraft(e.target.value)}
                placeholder="30"
                className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded-md"
              />
              <button
                type="button"
                disabled={!overdueDraft || Number(overdueDraft) <= 0}
                onClick={() =>
                  onUpdateLock({ maxOverdueDays: Math.max(1, Math.floor(Number(overdueDraft) || 0)) })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md"
              >
                <Lock className="w-3 h-3" />
                Lock
              </button>
              {locks.maxOverdueDays ? (
                <button
                  type="button"
                  onClick={() => onUnlockField('maxOverdueDays')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 rounded-md"
                >
                  <Unlock className="w-3 h-3" />
                  Unlock
                </button>
              ) : null}
            </div>
          </div>

          {/* #4 Invoice Date / Backdate Lock Row */}
          <div className={`p-2.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${typeof locks.maxBackdateDays === 'number' ? 'bg-amber-50/70 border-amber-300' : 'bg-slate-50/60 border-slate-200'}`}>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-semibold text-slate-800">
                  Invoice Date / Backdate Lock
                </label>
                {typeof locks.maxBackdateDays === 'number' ? (
                  <span className="text-[10px] font-mono font-bold text-amber-900">
                    Active: {locks.maxBackdateDays === 0 ? 'Today Only' : `<= ${locks.maxBackdateDays}d back`} (No Future)
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-600">
                Restrict invoice date to Today Only or maximum backdate days (blocks future dates too).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {INVOICE_LOCK_BACKDATE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setBackdateDraft(String(preset));
                    onUpdateLock({ maxBackdateDays: preset });
                  }}
                  className={`px-2 py-1 text-[11px] font-mono font-semibold rounded border transition-colors ${
                    locks.maxBackdateDays === preset
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {preset === 0 ? 'Today' : `${preset}d`}
                </button>
              ))}
              <input
                type="number"
                min={0}
                max={365}
                value={backdateDraft}
                onChange={(e) => setBackdateDraft(e.target.value)}
                placeholder="0"
                className="w-16 px-2 py-1 text-xs font-mono text-right bg-white border border-slate-300 rounded-md"
              />
              <button
                type="button"
                disabled={backdateDraft === '' || Number(backdateDraft) < 0}
                onClick={() =>
                  onUpdateLock({ maxBackdateDays: Math.max(0, Math.floor(Number(backdateDraft) || 0)) })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white rounded-md"
              >
                <Lock className="w-3 h-3" />
                Lock
              </button>
              {typeof locks.maxBackdateDays === 'number' ? (
                <button
                  type="button"
                  onClick={() => onUnlockField('maxBackdateDays')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white hover:bg-rose-50 border border-rose-300 text-rose-700 rounded-md"
                >
                  <Unlock className="w-3 h-3" />
                  Unlock
                </button>
              ) : null}
            </div>
          </div>

          <p className="text-[10px] text-slate-500">
            Locks stay active for your user ID across new invoices and page reloads until you click <strong>Unlock</strong> or <strong>Unlock All</strong>.
          </p>
        </div>
      )}
    </div>
  );
}
