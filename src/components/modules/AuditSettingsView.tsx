import React, { useEffect, useState } from 'react';
import { AlertCircle, Keyboard, RefreshCw, Save, WifiOff } from 'lucide-react';
import { AuditLog, CCVMenuLabel, CurrencyCode, OrgSettings } from '../../types/erp';
import { formatShortDate } from '../../lib/rbac';
import { ActorContext, fetchAuditLogs, saveOrgSettings } from '../../lib/erpService';
import { resolveBrandIdentity } from '../../lib/version';
import { useAuth } from '../../context/AuthContext';
import { PWAInstallButton } from '../PWAInstallButton';

export function AuditTrailView() {
  const { authMode, isOnline, isOfflineSession } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isCachedOnlyMode = !isOnline || isOfflineSession || authMode !== 'google';

  const load = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAuditLogs();
      setLogs(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load audit trail right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [authMode, isOnline, isOfflineSession]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Immutable Security &amp; Operations Audit Trail</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Append-only log of role updates, approvals, stock counts, and financial mutations.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {isCachedOnlyMode && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-950">
          <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Cached Audit Logs shown. Live audit history refreshes automatically when signed in online with Google Administrator account.
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Module</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                    Loading audit events...
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatShortDate(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{log.actorName}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 uppercase">{log.actorRole}</td>
                    <td className="py-2.5 px-4 text-slate-600">{log.module}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-800">{log.action}</td>
                    <td className="py-2.5 px-4 text-slate-700">{log.summary}</td>
                  </tr>
                ))
              )}
              {!loading && logs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    {isCachedOnlyMode
                      ? 'No cached audit events on this device yet.'
                      : 'No audit trail entries recorded yet.'}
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

interface OrgSettingsViewProps {
  actor: ActorContext;
  settings: OrgSettings;
  onSaved: () => Promise<void>;
  onOpenShortcuts?: () => void;
  onCacheOfflineNow?: () => Promise<number>;
}

export function OrgSettingsView({
  actor,
  settings,
  onSaved,
  onOpenShortcuts,
  onCacheOfflineNow,
}: OrgSettingsViewProps) {
  const { authMode, isOnline, isOfflineSession } = useAuth();
  const resolvedBrand = resolveBrandIdentity(settings);
  const [form, setForm] = useState({
    erpName: resolvedBrand.softwareName,
    companyName: resolvedBrand.companyName,
    currency: settings.currency,
    defaultTaxRate: settings.defaultTaxRate,
    invoicePrefix: settings.invoicePrefix,
    poPrefix: settings.poPrefix,
    ccvLabel: (settings.ccvLabel || 'CCV') as CCVMenuLabel,
    periodLockDate: settings.periodLockDate || '',
  });
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canSaveCloudSettings = isOnline && !isOfflineSession && authMode === 'google';

  useEffect(() => {
    const nextBrand = resolveBrandIdentity(settings);
    setForm({
      erpName: nextBrand.softwareName,
      companyName: nextBrand.companyName,
      currency: settings.currency,
      defaultTaxRate: settings.defaultTaxRate,
      invoicePrefix: settings.invoicePrefix,
      poPrefix: settings.poPrefix,
      ccvLabel: (settings.ccvLabel || 'CCV') as CCVMenuLabel,
      periodLockDate: settings.periodLockDate || '',
    });
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveCloudSettings) {
      setErrorMsg('Global Organization Settings update karne ke liye online Google Admin session zaroori hai.');
      return;
    }
    setSaving(true);
    setSavedNotice(false);
    setErrorMsg(null);
    try {
      await saveOrgSettings(actor, form);
      await onSaved();
      setSavedNotice(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save organization settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="pb-4 border-b border-slate-200">
        <h2 className="text-base font-semibold text-slate-900">Organization &amp; Fiscal Configuration</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Administrator-only defaults applied across Branding, Invoices, Purchase Orders, and Reporting.
        </p>
      </div>

      {!canSaveCloudSettings && (
        <div className="mt-4 p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-950">
          <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Offline mode mein global settings read-only hain. Settings update karne ke liye internet ke sath Google Admin session verify karein.
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              ERP Brand Name (Replaces Atlas ERP)
            </label>
            <input
              required
              maxLength={80}
              value={form.erpName}
              onChange={(e) => setForm({ ...form, erpName: e.target.value })}
              placeholder="e.g. Al-Harram ERP"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Company Legal / Display Name</label>
            <input
              required
              maxLength={120}
              value={form.companyName}
              onChange={(e) => setForm({ ...form, companyName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Base Currency</label>
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value as CurrencyCode })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="USD">USD — US Dollar</option>
              <option value="PKR">PKR — Pakistani Rupee</option>
              <option value="EUR">EUR — Euro</option>
              <option value="GBP">GBP — British Pound</option>
              <option value="AED">AED — UAE Dirham</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default Sales Tax Rate (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step="0.5"
              required
              value={form.defaultTaxRate}
              onChange={(e) => setForm({ ...form, defaultTaxRate: Number(e.target.value) || 0 })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Number Prefix</label>
            <input
              required
              minLength={2}
              maxLength={12}
              value={form.invoicePrefix}
              onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value.toUpperCase() })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">PO Number Prefix</label>
            <input
              required
              minLength={2}
              maxLength={12}
              value={form.poPrefix}
              onChange={(e) => setForm({ ...form, poPrefix: e.target.value.toUpperCase() })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="org-ccv-label-select" className="block text-xs font-medium text-slate-700 mb-1">
              CCV / Dispatch Menu Label
            </label>
            <select
              id="org-ccv-label-select"
              value={form.ccvLabel}
              onChange={(e) => setForm({ ...form, ccvLabel: e.target.value as CCVMenuLabel })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="CCV">CCV (Consolidated Challan Voucher)</option>
              <option value="Summary">Summary (Invoice Summary)</option>
              <option value="DC">DC (Delivery Challan)</option>
            </select>
          </div>
          <div>
            <label htmlFor="org-period-lock-date" className="block text-xs font-semibold text-slate-700 mb-1">
              Month-End / Period Lock Date
            </label>
            <div className="flex items-center gap-2">
              <input
                id="org-period-lock-date"
                type="date"
                value={form.periodLockDate}
                onChange={(e) => setForm({ ...form, periodLockDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              />
              {form.periodLockDate && (
                <button
                  type="button"
                  onClick={() => setForm({ ...form, periodLockDate: '' })}
                  className="px-2.5 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                >
                  Unlock
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {form.periodLockDate
                ? `Locked through ${form.periodLockDate} — older invoices & cash entries cannot be edited or deleted.`
                : 'Leave blank to keep all accounting periods unlocked.'}
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-green-700 font-medium">
            {savedNotice ? 'Configuration saved to Firestore.' : ''}
          </span>
          <div className="flex items-center gap-2">
            {onOpenShortcuts && (
              <button
                type="button"
                onClick={onOpenShortcuts}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-lg"
              >
                <Keyboard className="w-4 h-4" />
                <span>Manage Short Keys (A1, A2...)</span>
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !canSaveCloudSettings}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium rounded-lg"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>
        </div>
      </form>
      </div>

      <PWAInstallButton
        erpName={resolvedBrand.softwareName}
        onCacheOfflineNow={onCacheOfflineNow}
        variant="card"
      />
    </div>
  );
}
