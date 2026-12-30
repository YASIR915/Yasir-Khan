export type AutoMailReportType =
  | 'ssr'
  | 'daily_sales'
  | 'monthly_sales'
  | 'stock_closing'
  | 'short_expiry'
  | 'damaged_stock'
  | 'returns_summary'
  | 'party_ledger'
  | 'overdue_aging'
  | 'party_balances'
  | 'salesman_sales'
  | 'med_rep_sales'
  | 'cashbook_summary'
  | 'expenses_summary'
  | 'pdc_cheques'
  | 'discount_claims'
  | 'profit_summary'
  | 'tax_register'
  | 'purchase_orders'
  | 'attendance_hazri'
  | 'investments_dr';

export type AutoMailFrequency = 'daily' | 'weekly' | 'monthly';
export type AutoMailRecipientType = 'customer' | 'company' | 'med_rep' | 'management';
export type AutoMailDateScope = 'today' | 'month' | 'last_30' | 'all';

export interface AutoMailRecipientRule {
  id: string;
  name: string;
  email: string;
  recipientType: AutoMailRecipientType;
  companyFilter: string;
  partyFilter?: string;
  reportType: AutoMailReportType;
  dateScope?: AutoMailDateScope;
  frequency: AutoMailFrequency;
  active: boolean;
  notes?: string;
  lastSentAt?: string;
  lastStatus?: 'sent' | 'smtp_not_configured' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface AutoMailSendLog {
  id: string;
  ruleId: string;
  recipientName: string;
  recipientEmail: string;
  reportType: AutoMailReportType;
  companyFilter: string;
  subject: string;
  status: 'sent' | 'smtp_not_configured' | 'failed';
  message?: string;
  sentAt: string;
  actorName: string;
}

export interface PreparedAutoMailPayload {
  ruleId: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  attachmentFileName: string;
  attachmentCsv: string;
}

export const AUTO_MAIL_REPORT_LABELS: Record<AutoMailReportType, string> = {
  ssr: 'SSR (Sales, Stock & Return)',
  daily_sales: 'Daily Sales Summary (Today)',
  monthly_sales: 'Monthly / Period Sales Statement',
  stock_closing: 'Closing Stock & Batch Valuation',
  short_expiry: 'Short Expiry & Expired Stock Alert',
  damaged_stock: 'Damaged Stock & Quarantine',
  returns_summary: 'Sales & Company Returns Report',
  party_ledger: 'Party Ledger Statement',
  overdue_aging: 'Overdue Aging Reminder',
  party_balances: 'All Parties Balance & Credit Limits',
  salesman_sales: 'Salesman-Wise Sales & Recovery',
  med_rep_sales: 'Med.Rep-Wise Sales & Settlement',
  cashbook_summary: 'Cash Book Ledger (In / Out)',
  expenses_summary: 'Expenses Summary',
  pdc_cheques: 'PDC / Post-Dated Cheques Register',
  discount_claims: 'Discount & Bonus Claim Report (-% Pool)',
  profit_summary: 'Profit & Loss Summary (Gross Margin)',
  tax_register: 'Tax Register (WHT 0.5% / 2.5%)',
  purchase_orders: 'Purchase Orders (Procurement)',
  attendance_hazri: 'Attendance / Hazri Report',
  investments_dr: 'Doctor Investments Summary',
};

export const AUTO_MAIL_REPORT_GROUPS: Array<{
  label: string;
  types: AutoMailReportType[];
}> = [
  {
    label: 'Sales & Stock',
    types: [
      'ssr',
      'daily_sales',
      'monthly_sales',
      'stock_closing',
      'short_expiry',
      'damaged_stock',
      'returns_summary',
    ],
  },
  {
    label: 'Party, Ledger & Recovery',
    types: [
      'party_ledger',
      'overdue_aging',
      'party_balances',
      'salesman_sales',
      'med_rep_sales',
    ],
  },
  {
    label: 'Finance, Claims & Tax',
    types: [
      'cashbook_summary',
      'expenses_summary',
      'pdc_cheques',
      'discount_claims',
      'profit_summary',
      'tax_register',
    ],
  },
  {
    label: 'HR & Operations',
    types: ['purchase_orders', 'attendance_hazri', 'investments_dr'],
  },
];

export const ALL_AUTOMAIL_REPORT_TYPES: AutoMailReportType[] = AUTO_MAIL_REPORT_GROUPS.flatMap(
  (g) => g.types
);

export const AUTO_MAIL_DATE_SCOPE_LABELS: Record<AutoMailDateScope, string> = {
  today: 'Today Only',
  month: 'This Month',
  last_30: 'Last 30 Days',
  all: 'All Dates',
};

export function isAllowedAutoMailReportType(val: string): val is AutoMailReportType {
  return Object.prototype.hasOwnProperty.call(AUTO_MAIL_REPORT_LABELS, val);
}

export function isValidEmail(email: string): boolean {
  const s = (email || '').trim();
  if (!s || s.length > 180) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

export function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripHeaderCrlf(str: string): string {
  return String(str || '').replace(/[\r\n]+/g, ' ').trim();
}

export function csvCell(val: string | number): string {
  const raw = String(val ?? '');
  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function buildTableEmailContent(params: {
  companyName: string;
  reportTitle: string;
  subtitle: string;
  recipientName: string;
  dateKey: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryLine?: string;
  attachmentBaseName: string;
}): {
  subject: string;
  textBody: string;
  htmlBody: string;
  attachmentFileName: string;
  attachmentCsv: string;
} {
  const {
    companyName,
    reportTitle,
    subtitle,
    recipientName,
    dateKey,
    headers,
    rows,
    summaryLine,
    attachmentBaseName,
  } = params;

  const subject = stripHeaderCrlf(`${companyName} — ${reportTitle} (${dateKey})`);
  const safeFile = attachmentBaseName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
  const attachmentFileName = safeFile.endsWith('.csv') ? safeFile : `${safeFile}.csv`;

  const csvLines = [
    headers.map(csvCell).join(','),
    ...rows.map((r) => r.map(csvCell).join(',')),
  ];
  const attachmentCsv = csvLines.join('\n');

  const previewRows = rows.slice(0, 40);
  const textLines = [
    `Assalam-o-Alaikum ${recipientName},`,
    ``,
    `${companyName}`,
    `${reportTitle} — ${dateKey}`,
    subtitle,
    summaryLine ? `\nSummary: ${summaryLine}` : '',
    `\nTotal Rows: ${rows.length} (Full CSV attached: ${attachmentFileName})`,
    ``,
    ...previewRows.slice(0, 10).map((r) => r.join(' | ')),
    rows.length > 10 ? `... (+${rows.length - 10} more rows in CSV attachment)` : '',
    ``,
    `Regards,`,
    companyName,
  ].filter(Boolean);
  const textBody = textLines.join('\n');

  const thHtml = headers
    .map(
      (h) =>
        `<th style="padding:8px 10px;border:1px solid #cbd5e1;background:#0f172a;color:#fff;font-size:12px;text-align:left;">${escapeHtml(h)}</th>`
    )
    .join('');

  const trHtml = previewRows
    .map(
      (r, idx) =>
        `<tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">${r
          .map(
            (c) =>
              `<td style="padding:6px 10px;border:1px solid #e2e8f0;font-size:12px;color:#1e293b;">${escapeHtml(String(c ?? ''))}</td>`
          )
          .join('')}</tr>`
    )
    .join('');

  const htmlBody = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:900px;margin:0 auto;color:#0f172a;">
      <div style="background:#0f766e;color:#fff;padding:16px 20px;border-radius:8px 8px 0 0;">
        <h2 style="margin:0;font-size:18px;">${escapeHtml(companyName)}</h2>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.95;">${escapeHtml(reportTitle)} · ${escapeHtml(dateKey)}</p>
      </div>
      <div style="border:1px solid #e2e8f0;border-top:none;padding:16px 20px;border-radius:0 0 8px 8px;">
        <p style="margin:0 0 8px;font-size:13px;">Assalam-o-Alaikum <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 12px;font-size:12px;color:#475569;">${escapeHtml(subtitle)}</p>
        ${
          summaryLine
            ? `<div style="background:#f0fdfa;border:1px solid #99f6e4;color:#115e59;padding:8px 12px;border-radius:6px;font-size:12px;font-weight:bold;margin-bottom:12px;">${escapeHtml(summaryLine)}</div>`
            : ''
        }
        <table style="border-collapse:collapse;width:100%;">
          <thead><tr>${thHtml}</tr></thead>
          <tbody>${trHtml || `<tr><td colspan="${headers.length}" style="padding:12px;text-align:center;color:#64748b;font-size:12px;">No rows for selected period.</td></tr>`}</tbody>
        </table>
        ${
          rows.length > previewRows.length
            ? `<p style="margin:8px 0 0;font-size:11px;color:#64748b;">Showing first ${previewRows.length} of ${rows.length} rows. Full report is attached as <strong>${escapeHtml(attachmentFileName)}</strong>.</p>`
            : ''
        }
        <p style="margin:16px 0 0;font-size:11px;color:#64748b;">Sent automatically via ${escapeHtml(companyName)} AutoMail Policy.</p>
      </div>
    </div>
  `.trim();

  return { subject, textBody, htmlBody, attachmentFileName, attachmentCsv };
}

export function buildMailtoFallbackUrl(email: string, subject: string, body: string): string {
  const safeEmail = isValidEmail(email) ? email.trim() : '';
  return `mailto:${encodeURIComponent(safeEmail)}?subject=${encodeURIComponent(stripHeaderCrlf(subject))}&body=${encodeURIComponent(body.slice(0, 1800))}`;
}

export function buildOutlookWebComposeUrl(email: string, subject: string, body: string): string {
  const safeEmail = isValidEmail(email) ? email.trim() : '';
  return `https://outlook.live.com/mail/0/deeplink/compose?to=${encodeURIComponent(safeEmail)}&subject=${encodeURIComponent(stripHeaderCrlf(subject))}&body=${encodeURIComponent(body.slice(0, 1800))}`;
}

export function buildOutlookOffice365ComposeUrl(email: string, subject: string, body: string): string {
  const safeEmail = isValidEmail(email) ? email.trim() : '';
  return `https://outlook.office.com/mail/0/deeplink/compose?to=${encodeURIComponent(safeEmail)}&subject=${encodeURIComponent(stripHeaderCrlf(subject))}&body=${encodeURIComponent(body.slice(0, 1800))}`;
}

export function buildGmailWebComposeUrl(email: string, subject: string, body: string): string {
  const safeEmail = isValidEmail(email) ? email.trim() : '';
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(safeEmail)}&su=${encodeURIComponent(stripHeaderCrlf(subject))}&body=${encodeURIComponent(body.slice(0, 1800))}`;
}

function encodeUtf8Base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function encodeRfc2047Subject(subject: string): string {
  const clean = stripHeaderCrlf(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

function sanitizeAttachmentFileName(name: string): string {
  const clean = stripHeaderCrlf(name || 'report.csv').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
  return clean.endsWith('.csv') ? clean : `${clean}.csv`;
}

/**
 * Generates an RFC-5322 `.eml` email draft with `X-Unsent: 1` so Microsoft Outlook,
 * Thunderbird, and Apple Mail open it directly in editable Compose mode with
 * HTML table + CSV attachment already attached — zero SMTP setup required.
 */
export function buildEmlDraftContent(params: {
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  attachmentFileName: string;
  attachmentCsv: string;
}): string {
  const safeTo = isValidEmail(params.to) ? stripHeaderCrlf(params.to.trim()) : '';
  const safeFile = sanitizeAttachmentFileName(params.attachmentFileName);
  const mixedBoundary = `----=_AlHarramMixed_${Date.now().toString(36)}`;
  const altBoundary = `----=_AlHarramAlt_${Date.now().toString(36)}`;

  const lines = [
    'MIME-Version: 1.0',
    'X-Unsent: 1',
    `Date: ${new Date().toUTCString()}`,
    ...(safeTo ? [`To: ${safeTo}`] : []),
    `Subject: ${encodeRfc2047Subject(params.subject)}`,
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    '',
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeUtf8Base64(params.textBody || ''),
    '',
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeUtf8Base64(params.htmlBody || ''),
    '',
    `--${altBoundary}--`,
    '',
    `--${mixedBoundary}`,
    `Content-Type: text/csv; charset="UTF-8"; name="${safeFile}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${safeFile}"`,
    '',
    encodeUtf8Base64(params.attachmentCsv || ''),
    '',
    `--${mixedBoundary}--`,
    '',
  ];
  return lines.join('\r\n');
}

const LOCAL_AUTOMAIL_KEY = 'alharram_automail_policy_v1';

export function loadLocalAutoMailCache(): {
  rules: AutoMailRecipientRule[];
  logs: AutoMailSendLog[];
} {
  if (typeof localStorage === 'undefined') return { rules: [], logs: [] };
  try {
    const raw = localStorage.getItem(LOCAL_AUTOMAIL_KEY);
    if (!raw) return { rules: [], logs: [] };
    const parsed = JSON.parse(raw) as { rules?: unknown; logs?: unknown };
    return {
      rules: Array.isArray(parsed.rules) ? (parsed.rules as AutoMailRecipientRule[]) : [],
      logs: Array.isArray(parsed.logs) ? (parsed.logs as AutoMailSendLog[]) : [],
    };
  } catch {
    return { rules: [], logs: [] };
  }
}

export function saveLocalAutoMailCache(data: {
  rules: AutoMailRecipientRule[];
  logs: AutoMailSendLog[];
}): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      LOCAL_AUTOMAIL_KEY,
      JSON.stringify({
        rules: data.rules.slice(0, 200),
        logs: data.logs.slice(0, 300),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}
