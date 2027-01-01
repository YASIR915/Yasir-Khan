/**
 * Devotech Portal Read-Only Mode Engine
 *
 * When enabled, the ERP acts purely as a read-only Devotech reporting portal:
 *  - Viewing reports, dashboards, ledgers, invoices, PDF/Excel exports, SAS ZIP export,
 *    backups, and Devotech .sql.gz imports stay fully active.
 *  - Creating, editing, posting, or deleting operational entries (invoices, cash book,
 *    recoveries, party notes, purchases, expenses, stock adjustments, returns, CCVs,
 *    booker orders, targets, investments, salary slips, master CRUD) is blocked.
 */

export const PORTAL_READ_ONLY_STORAGE_KEY = 'alharram_devotech_portal_readonly';

export const PORTAL_READ_ONLY_MESSAGE =
  'Devotech Portal Mode (Read-Only): New entries filhal band hain. Entry Devotech mein karein aur .sql.gz upload karein.';

let activePortalReadOnly = false;

export function getPortalReadOnlyMode(): boolean {
  return activePortalReadOnly;
}

export function setPortalReadOnlyMode(enabled: boolean): void {
  activePortalReadOnly = Boolean(enabled);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PORTAL_READ_ONLY_STORAGE_KEY, activePortalReadOnly ? 'true' : 'false');
    }
  } catch {
    // ignore storage quota / SSR errors
  }
}

export function resolveInitialPortalReadOnly(
  serverFlag: boolean | null | undefined,
  hasReplaceAllSnapshot: boolean
): boolean {
  if (typeof serverFlag === 'boolean') return serverFlag;
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(PORTAL_READ_ONLY_STORAGE_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    }
  } catch {
    // ignore
  }
  return Boolean(hasReplaceAllSnapshot);
}

export function assertPortalWritable(actionLabel?: string): void {
  if (!activePortalReadOnly) return;
  const prefix = actionLabel ? `${actionLabel} band hai — ` : '';
  throw new Error(`${prefix}${PORTAL_READ_ONLY_MESSAGE}`);
}

const BLOCKED_SERVER_WRITE_PATTERNS: Array<{ method: string; pattern: RegExp }> = [
  { method: 'POST', pattern: /^\/api\/erp\/mutate$/ },
  { method: 'POST', pattern: /^\/api\/erp\/recovery-requests(\/[^/]+\/review)?$/ },
  { method: 'POST', pattern: /^\/api\/erp\/workplace-attendance\/(check-in|check-out|[^/]+\/review)$/ },
  { method: 'POST', pattern: /^\/api\/erp\/invoice-discounts(\/[^/]+\/status)?$/ },
  { method: 'DELETE', pattern: /^\/api\/erp\/invoice-discounts\/[^/]+$/ },
  { method: 'POST', pattern: /^\/api\/erp\/credit-policy\/clear-ledger$/ },
  { method: 'POST', pattern: /^\/api\/erp\/warehouse-receipts$/ },
  { method: 'POST', pattern: /^\/api\/erp\/field-recoveries(\/[^/]+\/decision)?$/ },
  { method: 'POST', pattern: /^\/api\/erp\/returns\/(create-batch|summary-approve)$/ },
  { method: 'POST', pattern: /^\/api\/erp\/ccv\/action$/ },
  { method: 'POST', pattern: /^\/api\/erp\/salesman-portal-booking$/ },
  { method: 'POST', pattern: /^\/api\/erp\/salesman-portal-return$/ },
];

export function isBlockedByPortalReadOnly(method: string, pathname: string): boolean {
  const upper = String(method || '').toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return false;
  const cleanPath = String(pathname || '').split('?')[0].replace(/\/+$/, '');
  return BLOCKED_SERVER_WRITE_PATTERNS.some(
    (rule) => rule.method === upper && rule.pattern.test(cleanPath)
  );
}

/**
 * Modules allowed in Reporting & Tracking Portal Mode (Read-Only).
 * Operational entry screens (Invoicing, Cash Receipts, Cash Book, Purchases,
 * CCV creation, Returns entry, Payroll, etc.) are hidden & redirected here.
 */
export const PORTAL_REPORTING_MODULES: ReadonlySet<string> = new Set([
  // Primary unified Devotech Reports Hub
  'devotech_reports',
  // Detailed Reports & Tracking Views (Read-Only)
  'distribution',
  'ssr',
  'sales_drops',
  'aging_profit',
  'smart_analytics',
  'discount_claim_report',
  'recovery_reports',
  'party_ledger',
  'item_ledger',
  'short_expiry',
  'license_alerts',
  'mr_sales',
  'salesman_reports',
  'profit',
  'deep_accounting',
  'tax_register',
  'banks',
  'items',
  'tracking',
  'sas_export',
  // Import & Admin Maintenance
  'devotech_import',
  'backup',
  'audit',
  'team',
  'settings',
  'repo_sync',
]);

export function isModuleAllowedInPortalMode(moduleId: string): boolean {
  return PORTAL_REPORTING_MODULES.has(String(moduleId || '').trim());
}

