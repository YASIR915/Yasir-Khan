import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Copy,
  Download,
  FileDown,
  Lock,
  MessageCircle,
  PackageX,
  Printer,
  Search,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DistributionSale,
  Invoice,
  ItemNetRate,
  SalesmanDocument,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import { getLocalDateKey } from '../../lib/erpService';
import { DEFAULT_CREDIT_POLICY, type CreditPolicyConfig } from '../../lib/creditPolicyEngine';
import { fetchCreditPolicy } from '../../lib/serverAuthClient';
import { buildEmlDraftContent } from '../../lib/autoMailEngine';
import { buildWhatsAppDirectWebUrl } from '../../lib/whatsappShare';
import {
  analyzeDeadAndSlowStock,
  buildCompanyExpiryClaims,
  buildRecoveryReminders,
  type CompanyExpiryClaimGroup,
  type StockVelocityStatus,
} from '../../lib/lossPreventionEngine';

interface LossPreventionHubViewProps {
  role: UserRole;
  companyName: string;
  companies?: string[];
  currency: CurrencyCode;
  customers: Customer[];
  salesmen: SalesmanDocument[];
  salesReps: SalesRep[];
  invoices: Invoice[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  itemRates: ItemNetRate[];
  initialTab?: 'recovery' | 'expiry_claims' | 'dead_stock';
}

type HubTab = 'recovery' | 'expiry_claims' | 'dead_stock';

function downloadTextFile(fileName: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function csvCell(v: string | number): string {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function LossPreventionHubView({
  role,
  companyName,
  companies,
  currency,
  customers,
  salesmen,
  salesReps,
  invoices,
  stockBatches,
  distributionSales,
  itemRates,
  initialTab = 'recovery',
}: LossPreventionHubViewProps) {
  const canView = rbac.isManagerOrAdmin(role);
  const todayStr = getLocalDateKey();

  const [tab, setTab] = useState<HubTab>(initialTab);
  const [policy, setPolicy] = useState<CreditPolicyConfig>(DEFAULT_CREDIT_POLICY);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Tab 1 controls
  const [remindWindow, setRemindWindow] = useState<number>(3);
  const [includeAllUnpaid, setIncludeAllUnpaid] = useState(false);
  const [recoverySearch, setRecoverySearch] = useState('');

  // Tab 2 controls
  const [expiryDays, setExpiryDays] = useState<number>(180);
  const [expiryCompany, setExpiryCompany] = useState<string>('ALL');
  const [printClaim, setPrintClaim] = useState<CompanyExpiryClaimGroup | null>(null);

  // Tab 3 controls
  const [deadDays, setDeadDays] = useState<number>(90);
  const [deadCompany, setDeadCompany] = useState<string>('ALL');
  const [deadStatusFilter, setDeadStatusFilter] = useState<'all' | StockVelocityStatus>('all');
  const [deadSearch, setDeadSearch] = useState('');

  useEffect(() => {
    let active = true;
    fetchCreditPolicy()
      .then((pol) => {
        if (active) setPolicy(pol);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const availableCompanies = useMemo(() => {
    const set = new Set<string>((companies || []).map((c) => c.toUpperCase()));
    stockBatches.forEach((b) => b.company && set.add(b.company.toUpperCase()));
    distributionSales.forEach((s) => s.company && set.add(s.company.toUpperCase()));
    return Array.from(set).sort();
  }, [companies, stockBatches, distributionSales]);

  // #1 Closing Day Recovery Reminders
  const reminders = useMemo(
    () =>
      buildRecoveryReminders({
        companyName,
        refDateIso: todayStr,
        policy,
        customers,
        salesmen,
        salesReps,
        invoices,
        remindWindowDays: remindWindow,
        includeAllUnpaid,
      }),
    [companyName, todayStr, policy, customers, salesmen, salesReps, invoices, remindWindow, includeAllUnpaid]
  );

  const visibleReminders = useMemo(() => {
    const q = recoverySearch.trim().toLowerCase();
    if (!q) return reminders;
    return reminders.filter(
      (r) => r.name.toLowerCase().includes(q) || (r.code || '').toLowerCase().includes(q)
    );
  }, [reminders, recoverySearch]);

  // #3 Near-Expiry Company Claim Letters
  const expiryGroups = useMemo(
    () =>
      buildCompanyExpiryClaims({
        companyName,
        refDateIso: todayStr,
        thresholdDays: expiryDays,
        stockBatches,
        itemRates,
        companyFilter: expiryCompany,
      }),
    [companyName, todayStr, expiryDays, stockBatches, itemRates, expiryCompany]
  );

  // #4 Dead & Slow-Moving Stock
  const deadStockRows = useMemo(
    () =>
      analyzeDeadAndSlowStock({
        refDateIso: todayStr,
        noSaleDaysThreshold: deadDays,
        stockBatches,
        distributionSales,
        itemRates,
        companyFilter: deadCompany,
      }),
    [todayStr, deadDays, stockBatches, distributionSales, itemRates, deadCompany]
  );

  const visibleDeadRows = useMemo(() => {
    const q = deadSearch.trim().toLowerCase();
    return deadStockRows.filter((r) => {
      if (deadStatusFilter !== 'all' && r.status !== deadStatusFilter) return false;
      if (q && !`${r.prodName} ${r.prodCode} ${r.company}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [deadStockRows, deadStatusFilter, deadSearch]);

  const totalDueRecovery = reminders.reduce((s, r) => s + r.unpaidAmount, 0);
  const totalClaimValue = expiryGroups.reduce((s, g) => s + g.totalClaimValue, 0);
  const totalTiedCapital = deadStockRows.reduce((s, r) => s + r.capitalTiedUp, 0);

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ type: 'ok', text: `${label} copied.` });
    } catch {
      setFeedback({ type: 'err', text: 'Clipboard permission denied.' });
    }
  };

  const downloadRecoveryCsv = () => {
    const lines = [
      ['Type', 'Code', 'Name', 'Phone', 'Email', 'Unpaid Amount', 'Closing Day', 'Days Until Closing', 'Urgency']
        .map(csvCell)
        .join(','),
      ...visibleReminders.map((r) =>
        [
          r.entityType,
          r.code || '',
          r.name,
          r.phone || '',
          r.email || '',
          Math.round(r.unpaidAmount),
          r.closingDay,
          r.daysUntilClosing,
          r.urgency,
        ]
          .map(csvCell)
          .join(',')
      ),
    ];
    downloadTextFile(`ClosingDayReminders_${todayStr}.csv`, lines.join('\n'), 'text/csv;charset=utf-8;');
  };

  const downloadDeadStockCsv = () => {
    const lines = [
      ['Company', 'Code', 'Product', 'Closing Qty', 'Bonus', 'Unit Value', 'Capital Tied Up', 'Sold In Window', 'Days Since Last Sale', 'Days Cover', 'Status', 'Suggested Action']
        .map(csvCell)
        .join(','),
      ...visibleDeadRows.map((r) =>
        [
          r.company,
          r.prodCode,
          r.prodName,
          r.closingQty,
          r.closingBonus,
          r.unitValue,
          r.capitalTiedUp,
          r.unitsSoldInWindow,
          r.daysSinceLastSale ?? 'No sale',
          r.estimatedDaysCover ?? '-',
          r.status,
          r.suggestedAction,
        ]
          .map(csvCell)
          .join(',')
      ),
    ];
    downloadTextFile(`DeadSlowStock_${todayStr}.csv`, lines.join('\n'), 'text/csv;charset=utf-8;');
  };

  if (!canView) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">Loss-Prevention Hub Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Administrators and Managers can view recovery reminders, company expiry claims, and dead stock alerts.
        </p>
      </section>
    );
  }

  if (printClaim) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between print:hidden bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-sm font-semibold text-slate-900">
            Print Preview — {printClaim.company} Return Claim Letter
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setPrintClaim(null)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Back
            </button>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-6 print:border-0">
          <div className="border-b border-slate-300 pb-3 mb-4 flex items-start justify-between">
            <div>
              <h1 className="text-lg font-bold text-slate-900">{companyName}</h1>
              <p className="text-xs text-slate-600">Near-Expiry / Expired Stock Return Claim Letter</p>
            </div>
            <div className="text-right text-xs text-slate-600">
              <div>Date: <strong className="font-mono">{todayStr}</strong></div>
              <div>To: <strong>{printClaim.company}</strong></div>
            </div>
          </div>
          <p className="text-xs text-slate-700 mb-3">
            Assalam-o-Alaikum / Dear Claims Manager, please arrange return pickup or credit note for the{' '}
            <strong>{printClaim.batchCount}</strong> batch(es) listed below expiring within{' '}
            <strong>{expiryDays} days</strong> (Total Claim Value:{' '}
            <strong>{formatMoney(printClaim.totalClaimValue, currency)}</strong>).
          </p>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 border border-slate-300">
                <th className="p-2 border border-slate-300">Code</th>
                <th className="p-2 border border-slate-300">Product</th>
                <th className="p-2 border border-slate-300">Batch</th>
                <th className="p-2 border border-slate-300">Expiry</th>
                <th className="p-2 border border-slate-300">Status</th>
                <th className="p-2 border border-slate-300 text-right">Qty</th>
                <th className="p-2 border border-slate-300 text-right">Bonus</th>
                <th className="p-2 border border-slate-300 text-right">Claim Value</th>
              </tr>
            </thead>
            <tbody>
              {printClaim.rows.map((r) => (
                <tr key={r.batchId}>
                  <td className="p-2 border border-slate-300 font-mono">{r.prodCode}</td>
                  <td className="p-2 border border-slate-300">{r.prodName}</td>
                  <td className="p-2 border border-slate-300 font-mono">{r.batchCode}</td>
                  <td className="p-2 border border-slate-300 font-mono">{r.expiryDate}</td>
                  <td className={`p-2 border border-slate-300 font-semibold ${r.isExpired ? 'text-rose-700' : 'text-amber-800'}`}>
                    {r.isExpired ? `EXPIRED (${Math.abs(r.daysLeft)}d)` : `${r.daysLeft} days`}
                  </td>
                  <td className="p-2 border border-slate-300 text-right font-mono">{r.qty}</td>
                  <td className="p-2 border border-slate-300 text-right font-mono">{r.bonus}</td>
                  <td className="p-2 border border-slate-300 text-right font-mono">
                    {Math.round(r.claimValue).toLocaleString('en-PK')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-8 pt-4 border-t border-slate-200 flex justify-between text-xs text-slate-600">
            <div>Prepared By: _____________________</div>
            <div>Authorized Sign &amp; Stamp: _____________________</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* KPI Summary Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          onClick={() => setTab('recovery')}
          className={`cursor-pointer bg-white border rounded-xl p-4 transition-colors ${
            tab === 'recovery' ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">#1 Closing Day Reminders</span>
            <CalendarClock className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {formatMoney(totalDueRecovery, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {reminders.length} account(s) due{policy.globalClosingDay ? ` (Closing Day: ${policy.globalClosingDay})` : ' (Global Day Off)'}
          </div>
        </div>

        <div
          onClick={() => setTab('expiry_claims')}
          className={`cursor-pointer bg-white border rounded-xl p-4 transition-colors ${
            tab === 'expiry_claims' ? 'border-amber-600 ring-1 ring-amber-600' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">#3 Near-Expiry Claim Value</span>
            <ShieldAlert className="w-4 h-4 text-amber-700" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-amber-900">
            {formatMoney(totalClaimValue, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {expiryGroups.length} company claim letter(s) ready (&le;{expiryDays}d)
          </div>
        </div>

        <div
          onClick={() => setTab('dead_stock')}
          className={`cursor-pointer bg-white border rounded-xl p-4 transition-colors ${
            tab === 'dead_stock' ? 'border-rose-600 ring-1 ring-rose-600' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">#4 Dead / Slow-Moving Stock</span>
            <TrendingDown className="w-4 h-4 text-rose-700" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-rose-900">
            {formatMoney(totalTiedCapital, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {deadStockRows.length} SKU(s) tied up ({deadDays}d window)
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: CLOSING DAY RECOVERY REMINDERS */}
      {tab === 'recovery' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={remindWindow}
                onChange={(e) => setRemindWindow(Number(e.target.value))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value={3}>Due within 3 days (or overdue)</option>
                <option value={7}>Due within 7 days (or overdue)</option>
                <option value={15}>Due within 15 days</option>
              </select>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAllUnpaid}
                  onChange={(e) => setIncludeAllUnpaid(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-emerald-700"
                />
                <span>Show all unpaid</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={recoverySearch}
                  onChange={(e) => setRecoverySearch(e.target.value)}
                  placeholder="Search party, salesman, Med.Rep..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={downloadRecoveryCsv}
                disabled={visibleReminders.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700 uppercase">
                  <th className="px-4 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Unpaid Balance</th>
                  <th className="px-4 py-2.5">Closing Day Status</th>
                  <th className="px-4 py-2.5 text-right">1-Click Reminder</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleReminders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                      Koi account is window mein due nahi hai. (Credit Limits &amp; Closing Day set karein ya &ldquo;Show all unpaid&rdquo; tick karein.)
                    </td>
                  </tr>
                ) : (
                  visibleReminders.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{r.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {r.code || '-'} {r.phone ? `· ${r.phone}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 uppercase text-[11px] font-semibold text-slate-600">
                        {r.entityType.replace('_', '.')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                        {formatMoney(r.unpaidAmount, currency)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                            r.urgency === 'overdue'
                              ? 'bg-rose-100 text-rose-800'
                              : r.urgency === 'due_today'
                              ? 'bg-amber-100 text-amber-900'
                              : r.urgency === 'due_soon'
                              ? 'bg-orange-100 text-orange-900'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {r.daysUntilClosing < 0
                            ? `${Math.abs(r.daysUntilClosing)}d Past Closing (Day ${r.closingDay})`
                            : r.daysUntilClosing === 0
                            ? `Due Today (Day ${r.closingDay})`
                            : `${r.daysUntilClosing}d Left (Day ${r.closingDay})`}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        <a
                          href={buildWhatsAppDirectWebUrl(r.phone || '', r.whatsappText)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                        >
                          <MessageCircle className="w-3 h-3" />
                          <span>WhatsApp</span>
                        </a>
                        {r.email && (
                          <button
                            type="button"
                            onClick={() => {
                              const eml = buildEmlDraftContent({
                                to: r.email || '',
                                subject: r.emailSubject,
                                textBody: r.whatsappText,
                                htmlBody: `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap;">${r.whatsappText.replace(/</g, '&lt;')}</pre>`,
                                attachmentFileName: `Reminder_${r.name}_${todayStr}.csv`,
                                attachmentCsv: `Account,Type,Unpaid Amount,Closing Day\n"${r.name.replace(/"/g, '""')}",${r.entityType},${Math.round(r.unpaidAmount)},${r.closingDay}`,
                              });
                              downloadTextFile(`Reminder_${r.name.replace(/[^a-zA-Z0-9._-]+/g, '_')}.eml`, eml, 'message/rfc822;charset=utf-8;');
                              setFeedback({ type: 'ok', text: `Outlook reminder draft downloaded for ${r.name}.` });
                            }}
                            title="Download Outlook .eml reminder"
                            className="inline-flex items-center p-1.5 text-blue-700 hover:bg-blue-50 rounded-lg"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => copyText(r.name, r.whatsappText)}
                          title="Copy reminder text"
                          className="inline-flex items-center p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: NEAR-EXPIRY COMPANY CLAIM LETTERS */}
      {tab === 'expiry_claims' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={expiryDays}
                onChange={(e) => setExpiryDays(Number(e.target.value))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value={90}>Expiring &le; 90 Days (+ Expired)</option>
                <option value={120}>Expiring &le; 120 Days (+ Expired)</option>
                <option value={180}>Expiring &le; 180 Days (+ Expired)</option>
                <option value={270}>Expiring &le; 270 Days (+ Expired)</option>
              </select>
              <select
                value={expiryCompany}
                onChange={(e) => setExpiryCompany(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Principal Companies</option>
                {availableCompanies.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-600">
              Total Claimable: <strong className="font-mono text-amber-900">{formatMoney(totalClaimValue, currency)}</strong>
            </div>
          </div>

          {expiryGroups.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No expired or near-expiry batches found within {expiryDays} days.
            </div>
          ) : (
            expiryGroups.map((g) => (
              <section key={g.company} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{g.company}</h3>
                    <div className="text-xs text-slate-600">
                      {g.batchCount} batch(es) · {g.totalQty} qty (+{g.totalBonus} bonus) · Claim Value:{' '}
                      <strong className="font-mono text-amber-900">{formatMoney(g.totalClaimValue, currency)}</strong>
                      {g.expiredValue > 0 && (
                        <span className="ml-2 text-rose-700 font-semibold">
                          (Expired: {formatMoney(g.expiredValue, currency)})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const eml = buildEmlDraftContent({
                          to: '',
                          subject: g.letterSubject,
                          textBody: g.letterText,
                          htmlBody: g.letterHtml,
                          attachmentFileName: g.csvFileName,
                          attachmentCsv: g.csvText,
                        });
                        downloadTextFile(g.csvFileName.replace(/\.csv$/i, '.eml'), eml, 'message/rfc822;charset=utf-8;');
                        setFeedback({ type: 'ok', text: `Outlook Claim Draft (.eml + CSV) downloaded for ${g.company}.` });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      <span>Outlook Claim (.eml)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintClaim(g)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print Letter</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadTextFile(g.csvFileName, g.csvText, 'text/csv;charset=utf-8;')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                    <a
                      href={buildWhatsAppDirectWebUrl('', g.letterText)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                        <th className="px-4 py-2">Code / Product</th>
                        <th className="px-4 py-2">Batch</th>
                        <th className="px-4 py-2">Expiry</th>
                        <th className="px-4 py-2 text-right">Qty / Bonus</th>
                        <th className="px-4 py-2 text-right">Claim Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {g.rows.slice(0, 15).map((r) => (
                        <tr key={r.batchId}>
                          <td className="px-4 py-2">
                            <span className="font-mono text-slate-500 mr-1.5">{r.prodCode}</span>
                            <span className="font-medium text-slate-900">{r.prodName}</span>
                          </td>
                          <td className="px-4 py-2 font-mono">{r.batchCode}</td>
                          <td className="px-4 py-2">
                            <span className={`font-semibold ${r.isExpired ? 'text-rose-700' : 'text-amber-800'}`}>
                              {r.expiryDate} ({r.isExpired ? `EXPIRED ${Math.abs(r.daysLeft)}d` : `${r.daysLeft}d`})
                            </span>
                          </td>
                          <td className="px-4 py-2 text-right font-mono">{r.qty}{r.bonus ? ` + ${r.bonus}` : ''}</td>
                          <td className="px-4 py-2 text-right font-mono font-semibold">{formatMoney(r.claimValue, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))
          )}
        </div>
      )}

      {/* TAB 3: DEAD & SLOW-MOVING STOCK */}
      {tab === 'dead_stock' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={deadDays}
                onChange={(e) => setDeadDays(Number(e.target.value))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value={60}>Last 60 Days</option>
                <option value={90}>Last 90 Days</option>
                <option value={120}>Last 120 Days</option>
                <option value={180}>Last 180 Days</option>
              </select>
              <select
                value={deadCompany}
                onChange={(e) => setDeadCompany(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Companies</option>
                {availableCompanies.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                value={deadStatusFilter}
                onChange={(e) => setDeadStatusFilter(e.target.value as 'all' | StockVelocityStatus)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="all">Dead + Slow-Moving</option>
                <option value="dead">Dead Only (0 Sales)</option>
                <option value="slow_moving">Slow-Moving (&gt;120d Cover)</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={deadSearch}
                  onChange={(e) => setDeadSearch(e.target.value)}
                  placeholder="Search item or company..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="button"
                onClick={downloadDeadStockCsv}
                disabled={visibleDeadRows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700 uppercase">
                  <th className="px-4 py-2.5">Company / Product</th>
                  <th className="px-4 py-2.5 text-right">Stock Qty</th>
                  <th className="px-4 py-2.5 text-right">Sold ({deadDays}d)</th>
                  <th className="px-4 py-2.5">Last Sale / Cover</th>
                  <th className="px-4 py-2.5 text-right">Capital Tied Up</th>
                  <th className="px-4 py-2.5">Status &amp; Suggested Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleDeadRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      <PackageX className="w-6 h-6 mx-auto mb-2 text-slate-300" />
                      Koi dead ya slow-moving stock is window mein nahi mila.
                    </td>
                  </tr>
                ) : (
                  visibleDeadRows.map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{r.prodName}</div>
                        <div className="text-[11px] text-slate-500">
                          <span className="font-mono">{r.prodCode}</span> · {r.company}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {r.closingQty}{r.closingBonus ? ` + ${r.closingBonus}` : ''}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">{r.unitsSoldInWindow}</td>
                      <td className="px-4 py-2.5 text-[11px] text-slate-600">
                        {r.lastSaleDate
                          ? `${r.lastSaleDate} (${r.daysSinceLastSale}d ago)`
                          : 'No sale recorded'}
                        {r.estimatedDaysCover !== null && (
                          <div className="text-amber-800 font-semibold">~{r.estimatedDaysCover} days cover</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-rose-900">
                        {formatMoney(r.capitalTiedUp, currency)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold mr-2 ${
                            r.status === 'dead'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {r.status === 'dead' ? 'DEAD' : 'SLOW'}
                        </span>
                        <span className="text-[11px] text-slate-600">{r.suggestedAction}</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
