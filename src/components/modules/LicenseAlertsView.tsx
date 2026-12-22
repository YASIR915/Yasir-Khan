import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileBadge2,
  Printer,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { Customer } from '../../types/erp';
import {
  LICENSE_ALERT_PRESETS,
  LicenseAlertStatus,
  CustomerLicenseCheck,
  evaluateCustomerLicenseAlerts,
  saveLicenseAlertDays,
} from '../../lib/licenseAlerts';
import { formatDaysLeftLabel } from '../../lib/expiryAlerts';

type LicenseTab = 'attention' | 'expired' | 'critical' | 'expiring' | 'valid' | 'missing' | 'all';

interface LicenseAlertsViewProps {
  customers: Customer[];
  alertDays: number;
  onChangeAlertDays: (days: number) => void;
}

function csvCell(v: string | number | null | undefined): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function statusPill(status: LicenseAlertStatus): string {
  switch (status) {
    case 'expired':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'critical':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'expiring':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'valid':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function LicenseAlertsView({
  customers,
  alertDays,
  onChangeAlertDays,
}: LicenseAlertsViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [tab, setTab] = useState<LicenseTab>('attention');
  const [searchQuery, setSearchQuery] = useState('');

  const summary = useMemo(
    () => evaluateCustomerLicenseAlerts(customers, todayIso, alertDays),
    [customers, todayIso, alertDays]
  );

  const filteredRows = useMemo(() => {
    let base: CustomerLicenseCheck[];
    switch (tab) {
      case 'expired':
        base = summary.expired;
        break;
      case 'critical':
        base = summary.critical;
        break;
      case 'expiring':
        base = summary.expiring;
        break;
      case 'valid':
        base = summary.valid;
        break;
      case 'missing':
        base = summary.missing;
        break;
      case 'all':
        base = summary.rows;
        break;
      case 'attention':
      default:
        base = [...summary.expired, ...summary.critical, ...summary.expiring];
        break;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((r) =>
      `${r.custCode} ${r.partyName} ${r.custType} ${r.licenseNo} ${r.form9No}`
        .toLowerCase()
        .includes(q)
    );
  }, [summary, tab, searchQuery]);

  const handleExportCsv = () => {
    const headers = [
      'Status',
      'Code',
      'Customer',
      'Type',
      'Drug License No',
      'License Expiry',
      'License Days Left',
      'Form-9 No',
      'Form-9 Expiry',
      'Form-9 Days Left',
    ];
    const lines = [headers.join(',')];
    for (const r of filteredRows) {
      lines.push(
        [
          csvCell(r.overallStatus.toUpperCase()),
          csvCell(r.custCode),
          csvCell(r.partyName),
          csvCell(r.custType),
          csvCell(r.licenseNo),
          csvCell(r.licenseExpiryRaw || '-'),
          csvCell(r.licenseDaysLeft ?? ''),
          csvCell(r.form9No),
          csvCell(r.form9ExpiryRaw || '-'),
          csvCell(r.form9DaysLeft ?? ''),
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drug-license-form9-alerts-${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: LicenseTab; label: string; count: number; tone: string }> = [
    { id: 'attention', label: 'All Alerts', count: summary.attentionCount, tone: 'text-rose-700' },
    { id: 'expired', label: 'Expired', count: summary.expired.length, tone: 'text-rose-700' },
    { id: 'critical', label: 'Critical (≤30d)', count: summary.critical.length, tone: 'text-orange-700' },
    { id: 'expiring', label: `Expiring (≤${alertDays}d)`, count: summary.expiring.length, tone: 'text-amber-700' },
    { id: 'valid', label: 'Valid', count: summary.valid.length, tone: 'text-emerald-700' },
    { id: 'missing', label: 'Missing Dates', count: summary.missing.length, tone: 'text-slate-600' },
    { id: 'all', label: 'All Parties', count: summary.rows.length, tone: 'text-slate-700' },
  ];

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
            <FileBadge2 className="w-5 h-5 text-amber-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Drug License &amp; Form-9 Expiry Alerts
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracks active customer Drug License &amp; Form-9 validity and flags expired/expiring parties automatically during invoice billing.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {LICENSE_ALERT_PRESETS.map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => onChangeAlertDays(saveLicenseAlertDays(days))}
              className={`px-2.5 py-1.5 text-xs font-mono font-semibold rounded-lg border transition-colors ${
                alertDays === days
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {days}d
            </button>
          ))}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setTab('expired')}
          className="text-left bg-white border border-rose-200 rounded-xl p-4 hover:bg-rose-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700">
            <span>Expired License / Form-9</span>
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-rose-700">{summary.expired.length}</div>
          <div className="mt-1 text-[11px] text-rose-600">Hold billing until renewed</div>
        </button>

        <button
          type="button"
          onClick={() => setTab('critical')}
          className="text-left bg-white border border-orange-200 rounded-xl p-4 hover:bg-orange-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-orange-700">
            <span>Critical (≤30 days)</span>
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-orange-700">{summary.critical.length}</div>
          <div className="mt-1 text-[11px] text-orange-600">Request renewal copy immediately</div>
        </button>

        <button
          type="button"
          onClick={() => setTab('expiring')}
          className="text-left bg-white border border-amber-200 rounded-xl p-4 hover:bg-amber-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-amber-700">
            <span>Expiring Soon (≤{alertDays}d)</span>
            <FileBadge2 className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-amber-700">{summary.expiring.length}</div>
          <div className="mt-1 text-[11px] text-amber-700">Follow up with party / salesman</div>
        </button>

        <button
          type="button"
          onClick={() => setTab('valid')}
          className="text-left bg-white border border-emerald-200 rounded-xl p-4 hover:bg-emerald-50/40"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>Valid Compliance</span>
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-700">{summary.valid.length}</div>
          <div className="mt-1 text-[11px] text-emerald-700">{summary.missing.length} missing expiry date</div>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                    active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                      active ? 'bg-slate-700 text-white' : `bg-white ${t.tone}`
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="relative print:hidden">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search party, license, Form-9..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-60"
            />
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              {tab === 'attention'
                ? 'All clear — no expired or expiring Drug Licenses / Form-9s'
                : 'No parties match this filter'}
            </div>
            <p className="text-xs text-slate-500">
              Add Drug License and Form-9 expiry dates in Customer records to enable automated billing warnings.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left">Party / Customer</th>
                  <th className="px-3 py-2.5 text-left">Type</th>
                  <th className="px-3 py-2.5 text-left">Drug License No.</th>
                  <th className="px-3 py-2.5 text-left">License Expiry</th>
                  <th className="px-3 py-2.5 text-left">Form-9 No.</th>
                  <th className="px-3 py-2.5 text-left">Form-9 Expiry</th>
                  <th className="px-3 py-2.5 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((r) => (
                  <tr
                    key={r.customer.id}
                    className={
                      r.overallStatus === 'expired'
                        ? 'bg-rose-50/40'
                        : r.overallStatus === 'critical'
                          ? 'bg-orange-50/30'
                          : 'hover:bg-slate-50'
                    }
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{r.partyName}</div>
                      {r.custCode && <div className="font-mono text-[10px] text-slate-500">{r.custCode}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.custType}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                      {r.licenseNo || '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-800">{r.licenseExpiryRaw || '—'}</div>
                      {r.licenseDaysLeft !== null && (
                        <span className={`inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold border rounded ${statusPill(r.licenseStatus)}`}>
                          {formatDaysLeftLabel(r.licenseDaysLeft)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                      {r.form9No || '—'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-800">{r.form9ExpiryRaw || '—'}</div>
                      {r.form9DaysLeft !== null && (
                        <span className={`inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold border rounded ${statusPill(r.form9Status)}`}>
                          {formatDaysLeftLabel(r.form9DaysLeft)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 text-[10px] font-semibold uppercase border rounded ${statusPill(r.overallStatus)}`}>
                        {r.overallStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
