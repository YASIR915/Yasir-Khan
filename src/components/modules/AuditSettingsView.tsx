import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Keyboard,
  RefreshCw,
  Save,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { AuditLog, CCVMenuLabel, CurrencyCode, OrgSettings } from '../../types/erp';
import { formatShortDate } from '../../lib/rbac';
import { ActorContext, fetchAuditLogs, saveOrgSettings } from '../../lib/erpService';
import { buildDomainOrigin, isValidDomain, normalizeDomainInput } from '../../lib/domainUtils';
import { getFirebaseAuthorizedDomainsUrl } from '../../lib/firebase';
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
  const [domainInput, setDomainInput] = useState(settings.customDomain || '');
  const [saving, setSaving] = useState(false);
  const [savingDomain, setSavingDomain] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [domainNotice, setDomainNotice] = useState<string | null>(null);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'origin' | 'host' | 'custom' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canSaveCloudSettings = isOnline && !isOfflineSession && authMode === 'google';
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const authorizedDomainsUrl = getFirebaseAuthorizedDomainsUrl();
  const normalizedDomainPreview = normalizeDomainInput(domainInput);
  const isDomainPreviewValid = !normalizedDomainPreview || isValidDomain(normalizedDomainPreview);
  const savedDomain = normalizeDomainInput(settings.customDomain);
  const savedDomainUrl = buildDomainOrigin(savedDomain);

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
    setDomainInput(settings.customDomain || '');
  }, [settings]);

  const handleCopy = async (value: string, key: 'origin' | 'host' | 'custom') => {
    if (!value) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleSaveDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveCloudSettings) {
      setDomainError('Custom domain save karne ke liye online Google Admin session zaroori hai.');
      return;
    }
    const clean = normalizeDomainInput(domainInput);
    if (clean && !isValidDomain(clean)) {
      setDomainError('Valid domain likhein (misal: erp.alharram.com ya alharramenterprises.com).');
      return;
    }
    setSavingDomain(true);
    setDomainNotice(null);
    setDomainError(null);
    try {
      await saveOrgSettings(actor, { ...form, customDomain: clean });
      await onSaved();
      setDomainInput(clean);
      setDomainNotice(clean ? `Custom domain saved: https://${clean}` : 'Custom domain removed.');
    } catch (err) {
      setDomainError(err instanceof Error ? err.message : 'Failed to save custom domain.');
    } finally {
      setSavingDomain(false);
    }
  };

  const handleClearDomain = async () => {
    if (!canSaveCloudSettings) {
      setDomainError('Custom domain remove karne ke liye online Google Admin session zaroori hai.');
      return;
    }
    setSavingDomain(true);
    setDomainNotice(null);
    setDomainError(null);
    try {
      await saveOrgSettings(actor, { ...form, customDomain: '' });
      await onSaved();
      setDomainInput('');
      setDomainNotice('Custom domain removed.');
    } catch (err) {
      setDomainError(err instanceof Error ? err.message : 'Failed to remove custom domain.');
    } finally {
      setSavingDomain(false);
    }
  };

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

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="pb-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
              <Globe className="w-4 h-4 text-slate-700" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Custom Domain &amp; App URL</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure your organization domain (e.g. <span className="font-mono">erp.alharram.com</span>). Saved domains are automatically added to server API CORS allowlist and branding config.
              </p>
            </div>
          </div>
          {savedDomain && (
            <span className="px-2 py-0.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md whitespace-nowrap">
              Configured
            </span>
          )}
        </div>

        {domainError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2 text-xs text-red-800">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{domainError}</span>
          </div>
        )}

        {domainNotice && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{domainNotice}</span>
          </div>
        )}

        <form onSubmit={handleSaveDomain} className="space-y-3">
          <div>
            <label htmlFor="org-custom-domain-input" className="block text-xs font-medium text-slate-700 mb-1">
              Custom Domain Name
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white focus-within:ring-2 focus-within:ring-slate-900/10 focus-within:border-slate-500">
                <span className="px-3 py-2 text-xs font-mono text-slate-500 bg-slate-50 border-r border-slate-200 select-none">
                  https://
                </span>
                <input
                  id="org-custom-domain-input"
                  type="text"
                  maxLength={120}
                  value={domainInput}
                  onChange={(e) => {
                    setDomainInput(e.target.value);
                    setDomainError(null);
                    setDomainNotice(null);
                  }}
                  placeholder="erp.alharram.com"
                  className="w-full px-3 py-2 text-sm font-mono text-slate-900 outline-none bg-transparent"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={savingDomain || !canSaveCloudSettings || !isDomainPreviewValid}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingDomain ? 'Saving...' : 'Save Domain'}</span>
                </button>
                {savedDomain && (
                  <button
                    type="button"
                    disabled={savingDomain || !canSaveCloudSettings}
                    onClick={handleClearDomain}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-red-50 border border-slate-300 hover:border-red-300 text-slate-700 hover:text-red-700 disabled:opacity-60 text-xs font-medium rounded-lg"
                    title="Remove custom domain"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
            {normalizedDomainPreview && !isDomainPreviewValid && (
              <p className="mt-1 text-xs text-red-600">
                Enter a valid domain without spaces or special paths (example: <span className="font-mono">erp.alharram.com</span>).
              </p>
            )}
            {normalizedDomainPreview && isDomainPreviewValid && (
              <p className="mt-1 text-xs text-slate-500">
                Normalized URL: <span className="font-mono text-slate-700">https://{normalizedDomainPreview}</span>
              </p>
            )}
          </div>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Current Hostname</div>
              <div className="text-xs font-mono text-slate-800 truncate">{currentHost || '—'}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(currentHost, 'host')}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/70 shrink-0"
              aria-label="Copy current hostname for Firebase Authorized Domains"
            >
              {copiedKey === 'host' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Current App Origin</div>
              <div className="text-xs font-mono text-slate-800 truncate">{currentOrigin || '—'}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(currentOrigin, 'origin')}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/70 shrink-0"
              aria-label="Copy current app URL"
            >
              {copiedKey === 'origin' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Saved Custom URL</div>
              <div className="text-xs font-mono text-slate-800 truncate">{savedDomainUrl || 'Not configured yet'}</div>
            </div>
            {savedDomainUrl && (
              <button
                type="button"
                onClick={() => void handleCopy(savedDomainUrl, 'custom')}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/70 shrink-0"
                aria-label="Copy saved custom domain URL"
              >
                {copiedKey === 'custom' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">DNS &amp; Authorized Domain Checklist</span>
            <a
              href={authorizedDomainsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800 underline"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open Firebase Authorized Domains</span>
            </a>
          </div>
          <ol className="list-decimal list-inside space-y-1 text-slate-600">
            <li>
              In your domain registrar DNS (Cloudflare / Namecheap / GoDaddy), point a{' '}
              <span className="font-mono text-slate-800">CNAME</span> record for{' '}
              <span className="font-mono text-slate-800">{savedDomain || 'erp.yourdomain.com'}</span> to{' '}
              <span className="font-mono text-slate-800">{currentHost || 'your-published-app-host'}</span>.
            </li>
            <li>
              Connect the same domain in your hosting / Publish panel so SSL (HTTPS) is issued automatically.
            </li>
            <li>
              Add <span className="font-mono text-slate-800">{currentHost || 'current-app-host'}</span>
              {savedDomain ? (
                <>
                  {' '}and <span className="font-mono text-slate-800">{savedDomain}</span>
                </>
              ) : null}{' '}
              under{' '}
              <span className="font-medium text-slate-800">Firebase Console → Authentication → Settings → Authorized domains</span>{' '}
              so Google Admin Sign-In works without <span className="font-mono">auth/unauthorized-domain</span>.
            </li>
          </ol>
        </div>
      </div>

      <PWAInstallButton
        erpName={resolvedBrand.softwareName}
        onCacheOfflineNow={onCacheOfflineNow}
        variant="card"
      />
    </div>
  );
}
