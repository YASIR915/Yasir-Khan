import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  Lock,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  AttendanceLog,
  CashBookEntry,
  CurrencyCode,
  Customer,
  DamagedStockEntry,
  DistributionSale,
  Expense,
  Investment,
  Invoice,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  PdcCheque,
  PharmaReturn,
  Product,
  PurchaseOrder,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { rbac } from '../../lib/rbac';
import { getLocalDateKey } from '../../lib/erpService';
import type { InvoiceDiscountPoolEntry } from '../../lib/discountPoolEngine';
import {
  ALL_AUTOMAIL_REPORT_TYPES,
  AUTO_MAIL_DATE_SCOPE_LABELS,
  AUTO_MAIL_REPORT_GROUPS,
  AUTO_MAIL_REPORT_LABELS,
  buildEmlDraftContent,
  buildGmailWebComposeUrl,
  buildMailtoFallbackUrl,
  buildOutlookOffice365ComposeUrl,
  buildOutlookWebComposeUrl,
  isValidEmail,
  type AutoMailDateScope,
  type AutoMailFrequency,
  type AutoMailRecipientRule,
  type AutoMailRecipientType,
  type AutoMailReportType,
  type AutoMailSendLog,
  type PreparedAutoMailPayload,
} from '../../lib/autoMailEngine';
import { buildAutoMailReportPayload } from '../../lib/autoMailReports';
import {
  deleteAutoMailRule,
  fetchAutoMailData,
  fetchInvoiceDiscountAdjustments,
  saveAutoMailRule,
  sendAutoMailBatch,
} from '../../lib/serverAuthClient';

interface AutoMailPolicyViewProps {
  role: UserRole;
  companyName: string;
  companies?: string[];
  currency: CurrencyCode;
  settings?: OrgSettings;
  customers: Customer[];
  products?: Product[];
  salesReps: SalesRep[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  pharmaReturns?: PharmaReturn[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  cashBookEntries?: CashBookEntry[];
  expenses?: Expense[];
  purchaseOrders?: PurchaseOrder[];
  pdcCheques?: PdcCheque[];
  damagedStock?: DamagedStockEntry[];
  attendanceLogs?: AttendanceLog[];
  investments?: Investment[];
}

function downloadCsvFile(fileName: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadEmlDraftFile(fileName: string, emlContent: string) {
  const safeName = fileName.replace(/\.csv$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
  const blob = new Blob([emlContent], { type: 'message/rfc822;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.eml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AutoMailPolicyView({
  role,
  companyName,
  companies,
  currency,
  settings,
  customers,
  products = [],
  salesReps,
  distributionSales,
  invoices,
  pharmaReturns = [],
  stockBatches,
  itemRates,
  cashBookEntries = [],
  expenses = [],
  purchaseOrders = [],
  pdcCheques = [],
  damagedStock = [],
  attendanceLogs = [],
  investments = [],
}: AutoMailPolicyViewProps) {
  const canManage = rbac.isManagerOrAdmin(role);
  const todayStr = getLocalDateKey();

  const [rules, setRules] = useState<AutoMailRecipientRule[]>([]);
  const [logs, setLogs] = useState<AutoMailSendLog[]>([]);
  const [discountPoolEntries, setDiscountPoolEntries] = useState<InvoiceDiscountPoolEntry[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [reportFilter, setReportFilter] = useState<'ALL' | AutoMailReportType>('ALL');
  const [forwardRule, setForwardRule] = useState<AutoMailRecipientRule | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Rule form state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRecipientType, setFormRecipientType] = useState<AutoMailRecipientType>('customer');
  const [formCompanyFilter, setFormCompanyFilter] = useState('ALL');
  const [formPartyFilter, setFormPartyFilter] = useState('');
  const [formReportType, setFormReportType] = useState<AutoMailReportType>('ssr');
  const [formDateScope, setFormDateScope] = useState<AutoMailDateScope>('month');
  const [formFrequency, setFormFrequency] = useState<AutoMailFrequency>('daily');
  const [formActive, setFormActive] = useState(true);
  const [formNotes, setFormNotes] = useState('');

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    distributionSales.forEach((s) => s.company && set.add(s.company.toUpperCase()));
    stockBatches.forEach((b) => b.company && set.add(b.company.toUpperCase()));
    return Array.from(set).sort();
  }, [companies, distributionSales, stockBatches]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [res, pool] = await Promise.all([
        fetchAutoMailData(),
        fetchInvoiceDiscountAdjustments().catch(() => [] as InvoiceDiscountPoolEntry[]),
      ]);
      setRules(res.rules);
      setLogs(res.logs);
      setSmtpConfigured(res.smtpConfigured);
      setDiscountPoolEntries(pool);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load AutoMail rules.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const quickFillOptions = useMemo(() => {
    const list: Array<{ label: string; name: string; email: string; type: AutoMailRecipientType; party?: string }> = [];
    customers.forEach((c) => {
      if (isValidEmail(c.email)) {
        list.push({
          label: `Customer: ${c.company || c.name} (${c.email})`,
          name: c.company || c.name,
          email: c.email.trim(),
          type: 'customer',
          party: c.custCode || c.company || c.name,
        });
      }
    });
    salesReps.forEach((r) => {
      if (isValidEmail(r.email)) {
        list.push({
          label: `Med.Rep: ${r.repName} (${r.email})`,
          name: r.repName,
          email: r.email.trim(),
          type: 'med_rep',
        });
      }
    });
    return list;
  }, [customers, salesReps]);

  const resetForm = () => {
    setEditingId(undefined);
    setFormName('');
    setFormEmail('');
    setFormRecipientType('customer');
    setFormCompanyFilter('ALL');
    setFormPartyFilter('');
    setFormReportType('ssr');
    setFormDateScope('month');
    setFormFrequency('daily');
    setFormActive(true);
    setFormNotes('');
  };

  const buildPayloadForRule = (rule: AutoMailRecipientRule): PreparedAutoMailPayload =>
    buildAutoMailReportPayload(
      rule,
      {
        companyName,
        currency,
        settings,
        customers,
        products,
        distributionSales,
        invoices,
        pharmaReturns,
        stockBatches,
        itemRates,
        cashBookEntries,
        expenses,
        purchaseOrders,
        pdcCheques,
        damagedStock,
        attendanceLogs,
        investments,
        discountPoolEntries,
      },
      todayStr
    );

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!formName.trim()) {
      setFeedback({ type: 'err', text: 'Recipient name is required.' });
      return;
    }
    if (!isValidEmail(formEmail)) {
      setFeedback({ type: 'err', text: 'Please enter a valid email address.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await saveAutoMailRule({
        id: editingId,
        name: formName.trim(),
        email: formEmail.trim(),
        recipientType: formRecipientType,
        companyFilter: formCompanyFilter,
        partyFilter: formPartyFilter.trim() || undefined,
        reportType: formReportType,
        dateScope: formDateScope,
        frequency: formFrequency,
        active: formActive,
        notes: formNotes.trim() || undefined,
      });
      resetForm();
      await loadData();
      setFeedback({ type: 'ok', text: editingId ? 'AutoMail rule updated.' : 'AutoMail rule added.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save AutoMail rule.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (rule: AutoMailRecipientRule) => {
    try {
      await saveAutoMailRule({
        ...rule,
        active: !rule.active,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update rule status.',
      });
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      await deleteAutoMailRule(id);
      await loadData();
      setFeedback({ type: 'ok', text: 'AutoMail rule removed.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete rule.',
      });
    }
  };

  const handleSendAllActive = async () => {
    const activeRules = rules.filter((r) => r.active);
    if (activeRules.length === 0) {
      setFeedback({ type: 'warn', text: 'No active AutoMail rules found. Add or enable at least one recipient.' });
      return;
    }
    setSending(true);
    setFeedback(null);
    try {
      const payloads = activeRules.map(buildPayloadForRule);
      const res = await sendAutoMailBatch(payloads);
      await loadData();
      if (!res.smtpConfigured) {
        setFeedback({
          type: 'warn',
          text: `${res.notConfiguredCount} report(s) prepared and logged. Add SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM in server Secrets/.env for automatic sending — or click Download CSV / Mail App / Copy Summary right now.`,
        });
      } else if (res.failedCount > 0) {
        setFeedback({
          type: 'warn',
          text: `Sent ${res.sentCount} email(s), ${res.failedCount} failed. Check Send History below.`,
        });
      } else {
        setFeedback({
          type: 'ok',
          text: `Success! Sent ${res.sentCount} AutoMail report(s) with CSV attachments.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'AutoMail send failed.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleDownloadAllCsvs = () => {
    const activeRules = rules.filter((r) => r.active);
    if (activeRules.length === 0) {
      setFeedback({ type: 'warn', text: 'No active rules to download.' });
      return;
    }
    activeRules.forEach((rule) => {
      const p = buildPayloadForRule(rule);
      downloadCsvFile(p.attachmentFileName, p.attachmentCsv);
    });
    setFeedback({ type: 'ok', text: `Downloaded ${activeRules.length} CSV report(s).` });
  };

  const handleDownloadEmlForRule = (rule: AutoMailRecipientRule) => {
    const p = buildPayloadForRule(rule);
    const eml = buildEmlDraftContent({
      to: rule.email,
      subject: p.subject,
      textBody: p.textBody,
      htmlBody: p.htmlBody,
      attachmentFileName: p.attachmentFileName,
      attachmentCsv: p.attachmentCsv,
    });
    downloadEmlDraftFile(p.attachmentFileName, eml);
    setFeedback({
      type: 'ok',
      text: `Outlook Draft (.eml) downloaded for ${rule.name} — double-click file to open in Outlook / Thunderbird with CSV attached, then press Send.`,
    });
  };

  const handleDownloadAllEmlDrafts = () => {
    const activeRules = rules.filter((r) => r.active);
    if (activeRules.length === 0) {
      setFeedback({ type: 'warn', text: 'No active rules found.' });
      return;
    }
    activeRules.forEach((rule, idx) => {
      window.setTimeout(() => {
        const p = buildPayloadForRule(rule);
        const eml = buildEmlDraftContent({
          to: rule.email,
          subject: p.subject,
          textBody: p.textBody,
          htmlBody: p.htmlBody,
          attachmentFileName: p.attachmentFileName,
          attachmentCsv: p.attachmentCsv,
        });
        downloadEmlDraftFile(`${rule.name}_${p.attachmentFileName}`, eml);
      }, idx * 180);
    });
    setFeedback({
      type: 'ok',
      text: `Downloading ${activeRules.length} Outlook Draft (.eml) file(s) with CSV attached inside — double-click each in Outlook / Thunderbird to hit Send.`,
    });
  };

  const handleCopySummary = async (rule: AutoMailRecipientRule) => {
    const payload = buildPayloadForRule(rule);
    try {
      await navigator.clipboard.writeText(`${payload.subject}\n\n${payload.textBody}`);
      setFeedback({ type: 'ok', text: `Copied "${AUTO_MAIL_REPORT_LABELS[rule.reportType]}" summary for ${rule.name}.` });
    } catch {
      setFeedback({ type: 'err', text: 'Clipboard permission denied. Use Download CSV or Mail App instead.' });
    }
  };

  const startEdit = (rule: AutoMailRecipientRule) => {
    setEditingId(rule.id);
    setFormName(rule.name);
    setFormEmail(rule.email);
    setFormRecipientType(rule.recipientType);
    setFormCompanyFilter(rule.companyFilter || 'ALL');
    setFormPartyFilter(rule.partyFilter || '');
    setFormReportType(rule.reportType);
    setFormDateScope(rule.dateScope || 'month');
    setFormFrequency(rule.frequency);
    setFormActive(rule.active);
    setFormNotes(rule.notes || '');
  };

  const activeCount = rules.filter((r) => r.active).length;
  const visibleRules = useMemo(
    () => (reportFilter === 'ALL' ? rules : rules.filter((r) => r.reportType === reportFilter)),
    [rules, reportFilter]
  );

  if (!canManage) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">AutoMail Policy Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Administrators and Managers can configure AutoMail recipients and send ERP reports.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & One-Click Send */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Mail className="w-5 h-5 text-teal-700" />
              <span>AutoMail Policy ({ALL_AUTOMAIL_REPORT_TYPES.length} ERP Reports)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Har qism ki report assign karein — SSR, Sales, Stock, Short Expiry, Damage, Returns, Party Ledger, Balances,
              Salesman/Med.Rep, Cash Book, Expenses, PDC, Discount Claims (-% Pool), Profit, Tax, PO, Hazri ya Investments.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                smtpConfigured
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {smtpConfigured ? 'Server SMTP Ready' : 'SMTP Setup Needed'}
            </span>
            <button
              type="button"
              onClick={loadData}
              disabled={loading || sending}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadAllEmlDrafts}
              disabled={activeCount === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Outlook Drafts ({activeCount})</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadAllCsvs}
              disabled={activeCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>All CSVs</span>
            </button>
            <button
              type="button"
              onClick={handleSendAllActive}
              disabled={sending || activeCount === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? 'Sending...' : `Send AutoMail (${activeCount})`}</span>
            </button>
          </div>
        </div>

        {/* Single clean status/feedback banner (no duplicate SMTP warnings) */}
        {feedback ? (
          <div
            className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : feedback.type === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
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
        ) : !smtpConfigured ? (
          <div className="px-3 py-2 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-900">
            <strong>Bina SMTP Setup ke Direct Outlook / Gmail Forward:</strong> Har row par{' '}
            <strong>Forward</strong> ya upar <strong>Outlook Drafts (.eml)</strong> dabayein — email mein HTML table aur{' '}
            CSV report pehlay se attach hoti hai; double-click karein aur Outlook / Gmail Web se seedha <strong>Send</strong> karein.
          </div>
        ) : null}
      </section>

      {/* Add / Edit Rule Form */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-semibold text-slate-900">
            {editingId ? 'Edit AutoMail Recipient Rule' : 'Add AutoMail Recipient Rule'}
          </h3>
          {quickFillOptions.length > 0 && (
            <select
              defaultValue=""
              onChange={(e) => {
                const idx = Number(e.target.value);
                if (!Number.isFinite(idx) || !quickFillOptions[idx]) return;
                const opt = quickFillOptions[idx];
                setFormName(opt.name);
                setFormEmail(opt.email);
                setFormRecipientType(opt.type);
                if (opt.party) setFormPartyFilter(opt.party);
                e.target.value = '';
              }}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
            >
              <option value="">Quick-fill from saved emails...</option>
              {quickFillOptions.map((o, idx) => (
                <option key={`${o.email}-${idx}`} value={idx}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <form onSubmit={handleSaveRule} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Recipient Name</label>
            <input
              type="text"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. City Pharmacy / Boss / GSK"
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Email Address</label>
            <input
              type="email"
              value={formEmail}
              onChange={(e) => setFormEmail(e.target.value)}
              placeholder="recipient@example.com"
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Recipient Type</label>
            <select
              value={formRecipientType}
              onChange={(e) => setFormRecipientType(e.target.value as AutoMailRecipientType)}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="customer">Customer</option>
              <option value="company">Principal Company</option>
              <option value="med_rep">Med.Rep</option>
              <option value="management">Management / Owner</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Report Type (All {ALL_AUTOMAIL_REPORT_TYPES.length} Reports)
            </label>
            <select
              value={formReportType}
              onChange={(e) => setFormReportType(e.target.value as AutoMailReportType)}
              className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              {AUTO_MAIL_REPORT_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.types.map((rt) => (
                    <option key={rt} value={rt}>
                      {AUTO_MAIL_REPORT_LABELS[rt]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Date Scope</label>
            <select
              value={formDateScope}
              onChange={(e) => setFormDateScope(e.target.value as AutoMailDateScope)}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              {(Object.keys(AUTO_MAIL_DATE_SCOPE_LABELS) as AutoMailDateScope[]).map((sc) => (
                <option key={sc} value={sc}>
                  {AUTO_MAIL_DATE_SCOPE_LABELS[sc]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Company Filter</label>
            <select
              value={formCompanyFilter}
              onChange={(e) => setFormCompanyFilter(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Companies</option>
              {availableCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Party / Name Filter (Optional)</label>
            <input
              type="text"
              value={formPartyFilter}
              onChange={(e) => setFormPartyFilter(e.target.value)}
              placeholder="Party, salesman, or Med.Rep"
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="w-24 shrink-0">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Frequency</label>
              <select
                value={formFrequency}
                onChange={(e) => setFormFrequency(e.target.value as AutoMailFrequency)}
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <label className="flex items-center gap-1.5 px-2 py-1.5 border border-slate-200 rounded-lg bg-slate-50 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={formActive}
                onChange={(e) => setFormActive(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-teal-700"
              />
              <span>On</span>
            </label>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{saving ? '...' : editingId ? 'Update' : 'Add'}</span>
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-2 py-1.5 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Active Rules Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Configured Recipients ({visibleRules.length}{reportFilter !== 'ALL' ? ` / ${rules.length}` : ''})
            </h3>
            <span className="text-xs text-slate-500">
              {activeCount} active for one-click Send AutoMail
            </span>
          </div>
          <select
            value={reportFilter}
            onChange={(e) => setReportFilter(e.target.value as 'ALL' | AutoMailReportType)}
            aria-label="Filter rules by report type"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="ALL">Filter: All Report Types</option>
            {AUTO_MAIL_REPORT_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.types.map((rt) => (
                  <option key={rt} value={rt}>
                    {AUTO_MAIL_REPORT_LABELS[rt]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700 uppercase">
                <th className="px-4 py-2.5">Active</th>
                <th className="px-4 py-2.5">Recipient</th>
                <th className="px-4 py-2.5">Report &amp; Filter</th>
                <th className="px-4 py-2.5">Freq.</th>
                <th className="px-4 py-2.5">Last Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {visibleRules.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No matching AutoMail rules yet. Add any report rule above.
                  </td>
                </tr>
              ) : (
                visibleRules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={rule.active}
                        onChange={() => handleToggleActive(rule)}
                        aria-label={`Toggle active for ${rule.name}`}
                        className="w-4 h-4 rounded text-teal-700"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{rule.name}</div>
                      <div className="text-[11px] font-mono text-slate-500">{rule.email}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-800">
                        {AUTO_MAIL_REPORT_LABELS[rule.reportType] || rule.reportType}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {rule.dateScope ? `${AUTO_MAIL_DATE_SCOPE_LABELS[rule.dateScope]} · ` : ''}
                        Company: {rule.companyFilter || 'ALL'}
                        {rule.partyFilter ? ` · Filter: ${rule.partyFilter}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-700">{rule.frequency}</td>
                    <td className="px-4 py-2.5">
                      {rule.lastStatus === 'sent' ? (
                        <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                          Sent
                        </span>
                      ) : rule.lastStatus === 'smtp_not_configured' ? (
                        <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-900">
                          Ready (No SMTP)
                        </span>
                      ) : rule.lastStatus === 'failed' ? (
                        <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-100 text-rose-800">
                          Failed
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">Pending</span>
                      )}
                      {rule.lastSentAt && (
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {new Date(rule.lastSentAt).toLocaleString()}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => setForwardRule(rule)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg mr-1"
                        title="Forward via Outlook, Outlook 365, Gmail Web, or .eml draft"
                      >
                        <Send className="w-3 h-3" />
                        <span>Forward</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadEmlForRule(rule)}
                        title="Download Outlook Draft (.eml with CSV attached)"
                        className="inline-flex items-center p-1.5 text-blue-700 hover:bg-blue-50 rounded-lg"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopySummary(rule)}
                        title="Copy report summary text"
                        className="inline-flex items-center p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const p = buildPayloadForRule(rule);
                          downloadCsvFile(p.attachmentFileName, p.attachmentCsv);
                        }}
                        title="Download CSV preview"
                        className="inline-flex items-center p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={(() => {
                          const p = buildPayloadForRule(rule);
                          return buildMailtoFallbackUrl(rule.email, p.subject, p.textBody);
                        })()}
                        title="Open in default Mail app"
                        className="inline-flex items-center p-1.5 text-teal-700 hover:bg-teal-50 rounded-lg"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => startEdit(rule)}
                        title="Edit rule"
                        className="inline-flex items-center p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRule(rule.id)}
                        title="Delete rule"
                        className="inline-flex items-center p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Send History Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Send History ({logs.length})</h3>
        </div>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-semibold text-slate-700 uppercase">
              <tr>
                <th className="px-4 py-2">Time</th>
                <th className="px-4 py-2">Recipient</th>
                <th className="px-4 py-2">Report</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No AutoMail logs yet.
                  </td>
                </tr>
              ) : (
                logs.slice(0, 100).map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 whitespace-nowrap font-mono text-[11px] text-slate-500">
                      {new Date(log.sentAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2">
                      <span className="font-medium text-slate-900">{log.recipientName}</span>{' '}
                      <span className="text-[11px] text-slate-500">({log.recipientEmail})</span>
                    </td>
                    <td className="px-4 py-2 text-slate-700">
                      {AUTO_MAIL_REPORT_LABELS[log.reportType] || log.reportType}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold ${
                          log.status === 'sent'
                            ? 'bg-emerald-100 text-emerald-800'
                            : log.status === 'smtp_not_configured'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-[11px] text-slate-600">{log.message || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Forward via Outlook / Gmail Web / EML Draft Modal */}
      {forwardRule && (() => {
        const p = buildPayloadForRule(forwardRule);
        const outlookLiveUrl = buildOutlookWebComposeUrl(forwardRule.email, p.subject, p.textBody);
        const outlook365Url = buildOutlookOffice365ComposeUrl(forwardRule.email, p.subject, p.textBody);
        const gmailWebUrl = buildGmailWebComposeUrl(forwardRule.email, p.subject, p.textBody);
        const mailtoUrl = buildMailtoFallbackUrl(forwardRule.email, p.subject, p.textBody);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
              <div className="px-5 py-3.5 bg-blue-700 text-white flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold">Forward Report via Outlook / Web Mail</h3>
                  <p className="text-[11px] text-blue-100 mt-0.5">
                    {AUTO_MAIL_REPORT_LABELS[forwardRule.reportType]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setForwardRule(null)}
                  aria-label="Close forward modal"
                  className="p-1 rounded-lg hover:bg-blue-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="text-xs space-y-1 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <span className="font-semibold text-slate-600">To:</span>{' '}
                    <span className="font-mono text-slate-900">{forwardRule.name} &lt;{forwardRule.email}&gt;</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-600">Subject:</span>{' '}
                    <span className="text-slate-900">{p.subject}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-600">CSV Attachment:</span>{' '}
                    <span className="font-mono text-teal-800">{p.attachmentFileName}</span>
                  </div>
                </div>

                {/* Best option: .EML draft with CSV already attached */}
                <button
                  type="button"
                  onClick={() => handleDownloadEmlForRule(forwardRule)}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Download Outlook Draft (.eml — CSV pehlay se attached hai)</span>
                </button>
                <p className="text-[11px] text-slate-500 -mt-2.5 text-center">
                  File download kar ke double-click karein — Microsoft Outlook / Thunderbird / Apple Mail mein direct Compose mode mein khul jayegi.
                </p>

                {/* Direct web compose links */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <a
                    href={outlookLiveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Outlook Web (Hotmail/Live)</span>
                  </a>
                  <a
                    href={outlook365Url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Outlook 365 (Work)</span>
                  </a>
                  <a
                    href={gmailWebUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Gmail Web</span>
                  </a>
                  <a
                    href={mailtoUrl}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Open Default Mail App</span>
                  </a>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadCsvFile(p.attachmentFileName, p.attachmentCsv)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopySummary(forwardRule)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Summary</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setForwardRule(null)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Close
                  </button>
                </div>

                <p className="text-[11px] text-slate-500">
                  Note: Web compose links (Outlook Web / Gmail Web) browsers ke security rules ki wajah se file auto-attach nahi karte — unke liye CSV alag se attach karein, ya <strong>Download Outlook Draft (.eml)</strong> use karein jismein CSV pehlay se attached hoti hai.
                </p>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
