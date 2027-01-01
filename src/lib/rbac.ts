import type { CCVPermissionKey, CurrencyCode, ModuleId, SalesmanPermissionKey, UserRole } from '../types/erp.ts';

export interface RoleMeta {
  label: string;
  scopeSummary: string;
  capabilities: string[];
}

export const ROLE_META: Record<UserRole, RoleMeta> = {
  admin: {
    label: 'Administrator',
    scopeSummary: 'Full system governance, RBAC administration, financial approvals, and destructive actions.',
    capabilities: [
      'Assign or revoke Admin, Manager, Employee roles and per-user limited module access',
      'Configure company currency, tax rates, and document prefixes',
      'Approve, void, or delete invoices, purchase orders, and expenses',
      'Inspect complete security audit logs and staff contact records',
    ],
  },
  manager: {
    label: 'Manager',
    scopeSummary: 'Operational oversight across Sales, MRs, Inventory, Procurement, and Expense approvals.',
    capabilities: [
      'Create and update Customers, Vendors, MRs, Targets, Item List & Net Cost',
      'Inspect SSR, Sales Drop/Up Focus, Profit & Loss, and MR Tour Plan Reports',
      'Approve and receive Purchase Orders with automatic stock updates',
      'Sales Invoices module is blocked (Admin-only)',
    ],
  },
  employee: {
    label: 'Employee / MR',
    scopeSummary: 'Restricted MR view: personal Targets & Achievement, 9 AM / 5 PM CP Hazri, and Area/Party/Custom Date Sales (Cost, Profit & Inventory hidden).',
    capabilities: [
      'View personal Value % & Unit % targets, achievement graphs, and 5 PM daily closing',
      'Mark mandatory 9:00 AM Fingerprint Hazri and 5:00 PM CP check-in',
      'Inspect Sales by Area, Party, and Custom Date Range (Cost, Profit & Stock blocked)',
      'Profit & Loss, Item Cost, Inventory, Invoices, Cash Book, and Admin modules remain locked',
    ],
  },
};

export interface PermissionMatrixRow {
  capability: string;
  module: string;
  admin: boolean;
  manager: boolean;
  employee: boolean;
}

export const PERMISSION_MATRIX: PermissionMatrixRow[] = [
  { capability: 'View Executive Dashboard & Yearly Sales', module: 'Dashboard', admin: true, manager: true, employee: false },
  { capability: 'Personal Target %, Achievement & 9 AM / 5 PM CP Hazri', module: 'MR Portal', admin: true, manager: true, employee: true },
  { capability: 'View Sales by Area, Party & Custom Date (No Cost/Profit)', module: 'MR Sales', admin: true, manager: true, employee: true },
  { capability: 'SSR (Sales & Stock) & Sales Drop/Up Focus', module: 'Reports', admin: true, manager: true, employee: false },
  { capability: 'Manage MRs, Targets & Custom Date Plan Reports', module: 'MR Targets', admin: true, manager: true, employee: false },
  { capability: 'Create, Issue, Mark Paid or Void Sales Invoices', module: 'Invoices (Admin Only)', admin: true, manager: false, employee: false },
  { capability: 'View & Export WHT Tax Register (0.5% NTN / 2.5% Non-NTN)', module: 'Tax Register (Admin Only)', admin: true, manager: false, employee: false },
  { capability: 'Manage Item List (Code, MRP, TP, Cost & %)', module: 'Item List', admin: true, manager: true, employee: false },
  { capability: 'Inspect Bonus Net Cost Profit & Loss', module: 'Profit & Loss', admin: true, manager: true, employee: false },
  { capability: 'Manage Doctor % Investments & Cash Book', module: 'Investments', admin: true, manager: true, employee: false },
  { capability: 'Approve & Receive Purchase Orders', module: 'Procurement', admin: true, manager: true, employee: false },
  { capability: 'View Security Audit Trail & 30m Server Auto-Backup', module: 'Governance', admin: true, manager: true, employee: false },
  { capability: 'Manage Staff Usernames, Passwords & Modules', module: 'Team & Access', admin: true, manager: false, employee: false },
  { capability: 'CCV Create / Edit / Cancel / Print / Handover / Warehouse', module: 'CCV & Warehouse', admin: true, manager: true, employee: false },
  { capability: 'CCV Reopen Locked Handover (Mandatory Reason)', module: 'CCV & Warehouse', admin: true, manager: false, employee: false },
  { capability: 'Salesman Master (Create, Edit, Deactivate, View)', module: 'Salesman', admin: true, manager: true, employee: false },
  { capability: 'Modify ERP Name, Org Settings & Delete Records', module: 'System', admin: true, manager: false, employee: false },
];

export const MR_ONLY_ALLOWED_MODULES: ReadonlySet<ModuleId> = new Set<ModuleId>([
  'salesman_portal',
  'booker',
  'mr_sales',
  'returns_hub',
  'field_recovery',
  'office_geofence_hazri',
]);

export const WAREHOUSE_ONLY_MODULES: ModuleId[] = [
  'warehouse_receipts',
  'office_geofence_hazri',
  'ccv_warehouse',
  'ccv_pending',
  'ccv_handed_over',
  'ccv_list',
  'ccv_reports',
  'item_ledger',
  'short_expiry',
];

export const WAREHOUSE_CCV_PERMISSIONS: CCVPermissionKey[] = [
  'ccv_warehouse',
  'ccv_handover',
  'ccv_print',
];

export function canAccessModule(
  role: UserRole,
  moduleId: ModuleId,
  allowedModules?: ModuleId[]
): boolean {
  // Sales Invoices & Tax Register menus are strictly blocked for everyone except Admin
  if (moduleId === 'sales' || moduleId === 'tax_register') {
    return role === 'admin';
  }

  // Strictly lock MRs / Employees to ONLY personal Target & CP Hazri ('booker') + Area/Party/Date Sales ('mr_sales')
  if (role === 'employee') {
    if (Array.isArray(allowedModules) && allowedModules.length > 0) {
      const sanitized = allowedModules.filter((m) => MR_ONLY_ALLOWED_MODULES.has(m));
      return sanitized.length > 0 ? sanitized.includes(moduleId) : MR_ONLY_ALLOWED_MODULES.has(moduleId);
    }
    return MR_ONLY_ALLOWED_MODULES.has(moduleId);
  }

  // Custom per-user module allowlist applies to managers when explicitly configured
  if (role === 'manager' && Array.isArray(allowedModules) && allowedModules.length > 0) {
    if (moduleId === 'team' || moduleId === 'settings') return false;
    return allowedModules.includes(moduleId);
  }

  switch (moduleId) {
    case 'dashboard':
    case 'distribution':
    case 'sales_drops':
    case 'targets':
    case 'mr_targets':
    case 'investments':
    case 'investor_portal':
    case 'cashbook':
    case 'payment_out':
    case 'banks':
    case 'claims':
    case 'claim_settlements':
    case 'sales_offers':
    case 'expiry_offers':
    case 'short_expiry':
    case 'license_alerts':
    case 'reorder_planner':
    case 'returns_hub':
    case 'transfer_out':
    case 'pdc_tracker':
    case 'aging_profit':
    case 'compliance_log':
    case 'batch_recall':
    case 'damage_stock':
    case 'party_ledger':
    case 'cash_receipt':
    case 'invoice_receipt':
    case 'cash_summary_multi':
    case 'recovery_reports':
    case 'salary_slips':
    case 'ccv_new':
    case 'ccv_list':
    case 'ccv_pending':
    case 'ccv_handed_over':
    case 'ccv_reports':
    case 'ccv_unassigned':
    case 'ccv_warehouse':
    case 'item_ledger':
    case 'warehouse_receipts':
    case 'salesman_booker':
    case 'salesman_portal':
    case 'salesman_new':
    case 'salesman_list':
    case 'salesman_reports':
    case 'booker':
    case 'mr_sales':
    case 'field_recovery':
    case 'inventory':
    case 'procurement':
    case 'finance':
    case 'pdc_register':
    case 'deep_accounting':
    case 'hr_payroll_suite':
    case 'employee_joining':
    case 'fleet_compliance':
    case 'followup_claims_sla':
    case 'smart_analytics':
    case 'ssr':
    case 'items':
    case 'profit':
    case 'tracking':
    case 'office_geofence_hazri':
    case 'credit_policy':
    case 'automail_policy':
    case 'loss_prevention_hub':
    case 'discount_claim_report':
    case 'sas_export':
    case 'devotech_reports':
    case 'audit':
    case 'backup':
      return role === 'admin' || role === 'manager';
    case 'team':
    case 'repo_sync':
    case 'devotech_import':
    case 'settings':
      return role === 'admin';
    default:
      return false;
  }
}

export const DEFAULT_MANAGER_CCV_PERMISSIONS: ReadonlyArray<CCVPermissionKey> = [
  'ccv_create',
  'ccv_edit',
  'ccv_cancel',
  'ccv_print',
  'ccv_handover',
  'ccv_warehouse',
];

export function hasCcvPermission(
  role: UserRole,
  permission: CCVPermissionKey,
  customCcvPermissions?: CCVPermissionKey[]
): boolean {
  if (role === 'admin') return true;
  if (role === 'employee') return false;
  if (Array.isArray(customCcvPermissions) && customCcvPermissions.length > 0) {
    return customCcvPermissions.includes(permission);
  }
  return DEFAULT_MANAGER_CCV_PERMISSIONS.includes(permission);
}

export const DEFAULT_MANAGER_SALESMAN_PERMISSIONS: ReadonlyArray<SalesmanPermissionKey> = [
  'salesman_view',
  'salesman_create',
  'salesman_edit',
  'salesman_deactivate',
];

export function hasSalesmanPermission(
  role: UserRole,
  permission: SalesmanPermissionKey,
  customSalesmanPermissions?: SalesmanPermissionKey[]
): boolean {
  if (role === 'admin') return true;
  if (role === 'employee') return false;
  if (Array.isArray(customSalesmanPermissions) && customSalesmanPermissions.length > 0) {
    return customSalesmanPermissions.includes(permission);
  }
  return DEFAULT_MANAGER_SALESMAN_PERMISSIONS.includes(permission);
}

export const rbac = {
  isAdmin: (role: UserRole) => role === 'admin',
  isManagerOrAdmin: (role: UserRole) => role === 'admin' || role === 'manager',
  canImportData: (role: UserRole) => role === 'admin' || role === 'manager',
  canEditNetRates: (role: UserRole) => role === 'admin' || role === 'manager',
  canViewProfit: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageTargets: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageMRs: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageInvestments: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageCashBook: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageDirectory: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageDualAccounts: (role: UserRole) => role === 'admin' || role === 'manager',
  canChangeInvoiceSettlementAccount: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageProducts: (role: UserRole) => role === 'admin' || role === 'manager',
  canAdjustStock: (role: UserRole) => role === 'admin' || role === 'manager',
  canIssueOrPayInvoice: (role: UserRole) => role === 'admin' || role === 'manager',
  canConvertBookerOrder: (role: UserRole) => role === 'admin' || role === 'manager',
  canApprovePO: (role: UserRole) => role === 'admin' || role === 'manager',
  canApproveExpense: (role: UserRole) => role === 'admin' || role === 'manager',
  canDeleteRecord: (role: UserRole) => role === 'admin',
  canManageTeam: (role: UserRole) => role === 'admin',
  canManageSettings: (role: UserRole) => role === 'admin',
  canViewAudit: (role: UserRole) => role === 'admin' || role === 'manager',
  canViewTracking: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageBackup: (role: UserRole) => role === 'admin' || role === 'manager',
  canPostRecoveryReceipt: (role: UserRole) => role === 'admin' || role === 'manager',
  canEditRecoveryVoucher: (role: UserRole) => role === 'admin',
  canCancelRecoveryVoucher: (role: UserRole) => role === 'admin',
  canAllowAdvanceReceipt: (role: UserRole) => role === 'admin' || role === 'manager',
  canManagePartyLedgerNotes: (role: UserRole) => role === 'admin' || role === 'manager',
  canManageSalarySlips: (role: UserRole) => role === 'admin' || role === 'manager',
  canApproveOrPaySalary: (role: UserRole) => role === 'admin',
  hasCcvPermission,
  hasSalesmanPermission,
};

const CURRENCY_LOCALE: Record<CurrencyCode, { locale: string; symbol: string }> = {
  PKR: { locale: 'en-US', symbol: 'Rs.' },
  USD: { locale: 'en-US', symbol: '$' },
  EUR: { locale: 'en-IE', symbol: '€' },
  GBP: { locale: 'en-GB', symbol: '£' },
  AED: { locale: 'en-AE', symbol: 'AED' },
};

export function formatMoney(amount: number, currency: CurrencyCode = 'PKR'): string {
  const safeVal = Number.isFinite(amount) ? amount : 0;
  if (currency === 'PKR') {
    const absFormatted = Math.abs(safeVal).toLocaleString('en-US', {
      minimumFractionDigits: safeVal % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
    return safeVal < 0 ? `-Rs. ${absFormatted}` : `Rs. ${absFormatted}`;
  }
  try {
    return new Intl.NumberFormat(CURRENCY_LOCALE[currency].locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeVal);
  } catch {
    return `${CURRENCY_LOCALE[currency].symbol} ${safeVal.toFixed(2)}`;
  }
}

export function formatShortDate(value: unknown): string {
  if (!value) return '—';
  if (typeof value === 'string') return value.slice(0, 10);
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  return '—';
}

/**
 * Trade Price (TP) = MRP - 15%
 */
export function calcTpFromMrp(mrp: number): number {
  const safe = Number(mrp) || 0;
  if (safe <= 0) return 0;
  return Number((safe * 0.85).toFixed(2));
}

/**
 * MRP = TP / 0.85 (so e.g. TP 85 -> MRP 100)
 */
export function calcMrpFromTp(tp: number): number {
  const safe = Number(tp) || 0;
  if (safe <= 0) return 0;
  return Number((safe / 0.85).toFixed(2));
}

/**
 * Margin % between TP and Cost: ((TP - Cost) / TP) * 100
 * Example: TP 85, Cost 20 -> ((85 - 20) / 85) * 100 = 76.47%
 */
export function calcMarginPct(tp: number, cost: number): number {
  const safeTp = Number(tp) || 0;
  const safeCost = Number(cost) || 0;
  if (safeTp <= 0) return 0;
  return Number((((safeTp - safeCost) / safeTp) * 100).toFixed(2));
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function threeDigitsToWords(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) {
    parts.push(`${ONES[hundreds]} Hundred`);
  }
  if (rem > 0) {
    if (rem < 20) parts.push(ONES[rem]);
    else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(o > 0 ? `${TENS[t]} ${ONES[o]}` : TENS[t]);
    }
  }
  return parts.join(' ');
}

export function numberToWordsPKR(amount: number): string {
  const rounded = Math.round(Math.max(0, Number(amount) || 0));
  if (rounded === 0) return 'Zero Only.';

  const scales = ['', 'Thousand', 'Million', 'Billion'];
  let n = rounded;
  let scaleIdx = 0;
  const chunks: string[] = [];

  while (n > 0 && scaleIdx < scales.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      const words = threeDigitsToWords(chunk);
      chunks.unshift(scales[scaleIdx] ? `${words} ${scales[scaleIdx]}` : words);
    }
    n = Math.floor(n / 1000);
    scaleIdx += 1;
  }

  return `${chunks.join(' ')} Only.`;
}
