export type UserRole = 'admin' | 'manager' | 'employee';
export type UserStatus = 'active' | 'suspended';
export type CurrencyCode = 'USD' | 'PKR' | 'EUR' | 'GBP' | 'AED';
export type AccountOnMode = 'normal' | 'fake';
export type ModuleId =
  | 'dashboard'
  | 'distribution'
  | 'ssr'
  | 'sales_drops'
  | 'targets'
  | 'mr_targets'
  | 'investments'
  | 'investor_portal'
  | 'cashbook'
  | 'profit'
  | 'items'
  | 'sales'
  | 'booker'
  | 'mr_sales'
  | 'field_recovery'
  | 'tracking'
  | 'office_geofence_hazri'
  | 'inventory'
  | 'procurement'
  | 'finance'
  | 'team'
  | 'audit'
  | 'backup'
  | 'settings'
  | 'party_ledger'
  | 'cash_receipt'
  | 'invoice_receipt'
  | 'cash_summary_multi'
  | 'recovery_reports'
  | 'salary_slips'
  | 'ccv_new'
  | 'ccv_list'
  | 'ccv_pending'
  | 'ccv_handed_over'
  | 'ccv_reports'
  | 'ccv_unassigned'
  | 'ccv_warehouse'
  | 'warehouse_receipts'
  | 'salesman_booker'
  | 'salesman_portal'
  | 'salesman_new'
  | 'salesman_list'
  | 'salesman_reports'
  | 'tax_register'
  | 'payment_out'
  | 'banks'
  | 'claims'
  | 'claim_settlements'
  | 'sales_offers'
  | 'expiry_offers'
  | 'short_expiry'
  | 'license_alerts'
  | 'reorder_planner'
  | 'returns_hub'
  | 'transfer_out'
  | 'pdc_tracker'
  | 'aging_profit'
  | 'compliance_log'
  | 'batch_recall'
  | 'damage_stock'
  | 'pdc_register'
  | 'deep_accounting'
  | 'hr_payroll_suite'
  | 'employee_joining'
  | 'fleet_compliance'
  | 'followup_claims_sla'
  | 'smart_analytics'
  | 'credit_policy'
  | 'automail_policy'
  | 'loss_prevention_hub'
  | 'item_ledger'
  | 'discount_claim_report'
  | 'sas_export'
  | 'repo_sync'
  | 'devotech_import'
  | 'devotech_reports';

export type SalesmanType = 'Salesman' | 'Booker' | 'Both';
export type SalesmanStatus = 'active' | 'inactive';

export type SalesmanPermissionKey =
  | 'salesman_view'
  | 'salesman_create'
  | 'salesman_edit'
  | 'salesman_deactivate';

export const ALL_SALESMAN_PERMISSIONS_META: Array<{ key: SalesmanPermissionKey; label: string; description: string }> = [
  { key: 'salesman_view', label: 'Salesman View', description: 'View Salesman master list, profiles, and reports' },
  { key: 'salesman_create', label: 'Salesman Create', description: 'Create new salesman master records with auto SM code' },
  { key: 'salesman_edit', label: 'Salesman Edit', description: 'Edit salesman details (SM code remains strictly locked)' },
  { key: 'salesman_deactivate', label: 'Salesman Deactivate', description: 'Mark salesman Active or Inactive without deleting history' },
];

export type CCVMenuLabel = 'CCV' | 'Summary' | 'DC';

export type CCVPermissionKey =
  | 'ccv_create'
  | 'ccv_edit'
  | 'ccv_cancel'
  | 'ccv_print'
  | 'ccv_handover'
  | 'ccv_reopen'
  | 'ccv_warehouse';

export const ALL_CCV_PERMISSIONS_META: Array<{ key: CCVPermissionKey; label: string; description: string }> = [
  { key: 'ccv_create', label: 'CCV Create', description: 'Create drafts, generate CCV numbers, and assign eligible invoices' },
  { key: 'ccv_edit', label: 'CCV Edit', description: 'Modify Draft/Generated CCVs before handover lock' },
  { key: 'ccv_cancel', label: 'CCV Cancel', description: 'Cancel active CCVs and release invoice locks' },
  { key: 'ccv_print', label: 'CCV Print / PDF', description: 'Print and export Company-grouped Stock Summary & Invoice Lists' },
  { key: 'ccv_handover', label: 'CCV Handover', description: 'Complete goods handover with receiver, mobile, OTP/signature' },
  { key: 'ccv_reopen', label: 'CCV Reopen', description: 'Unlock Handed Over CCVs with mandatory audit reason' },
  { key: 'ccv_warehouse', label: 'Warehouse Queue', description: 'Receive CCV notifications and update Received / Picking / Ready status' },
];

export const ALL_MODULES_META: Array<{ id: ModuleId; label: string; category: 'Reports' | 'Operations' | 'Governance' }> = [
  { id: 'dashboard', label: 'Executive Dashboard', category: 'Reports' },
  { id: 'distribution', label: 'Distribution & Reports', category: 'Reports' },
  { id: 'ssr', label: 'SSR Report (Sales & Stock)', category: 'Reports' },
  { id: 'sales_drops', label: 'Sales Drop & Up Focus', category: 'Reports' },
  { id: 'targets', label: 'Customer Targets', category: 'Reports' },
  { id: 'mr_targets', label: 'MR & Rep Targets (5 PM)', category: 'Reports' },
  { id: 'recovery_reports', label: 'Recovery & Balance Reports', category: 'Reports' },
  { id: 'ccv_reports', label: 'CCV Reports', category: 'Reports' },
  { id: 'party_ledger', label: 'Party Balance Ledger', category: 'Operations' },
  { id: 'cash_receipt', label: 'Cash Receipt Single', category: 'Operations' },
  { id: 'invoice_receipt', label: 'Invoice-Wise Cash Receipt', category: 'Operations' },
  { id: 'cash_summary_multi', label: 'Cash Summary Multiple', category: 'Operations' },
  { id: 'salary_slips', label: 'MR Salary Slip', category: 'Operations' },
  { id: 'ccv_new', label: 'New CCV', category: 'Operations' },
  { id: 'ccv_list', label: 'CCV List', category: 'Operations' },
  { id: 'ccv_pending', label: 'CCV Pending Handover', category: 'Operations' },
  { id: 'ccv_handed_over', label: 'CCV Handed Over', category: 'Operations' },
  { id: 'ccv_unassigned', label: 'Unassigned Invoices (CCV)', category: 'Operations' },
  { id: 'ccv_warehouse', label: 'Warehouse Queue (CCV)', category: 'Operations' },
  { id: 'item_ledger', label: 'Item Ledger (Batch / Expiry / Bonus)', category: 'Reports' },
  { id: 'warehouse_receipts', label: 'Warehouse Stock Receipts & Expiry', category: 'Operations' },
  { id: 'salesman_booker', label: 'Salesman + Booker Hub', category: 'Operations' },
  { id: 'salesman_portal', label: 'Booker / Salesman Portal (Area-Wise)', category: 'Operations' },
  { id: 'salesman_new', label: 'New Salesman', category: 'Operations' },
  { id: 'salesman_list', label: 'Salesman List', category: 'Operations' },
  { id: 'salesman_reports', label: 'Salesman Reports', category: 'Reports' },
  { id: 'investments', label: 'Investments & Doctors', category: 'Operations' },
  { id: 'investor_portal', label: 'Investor Profiles & Profit', category: 'Operations' },
  { id: 'cashbook', label: 'Cash Book Ledger', category: 'Operations' },
  { id: 'payment_out', label: 'Payment Out (Cash / Bank)', category: 'Operations' },
  { id: 'banks', label: 'Banks & Ledgers', category: 'Operations' },
  { id: 'claims', label: 'Customer Claims (Discount)', category: 'Operations' },
  { id: 'claim_settlements', label: 'Claim Settlement (Adjust / Stock)', category: 'Operations' },
  { id: 'sales_offers', label: 'Sales Offers & Approvals', category: 'Operations' },
  { id: 'expiry_offers', label: 'Expiry / Batch Offers', category: 'Operations' },
  { id: 'short_expiry', label: 'Expired / Short Expiry', category: 'Operations' },
  { id: 'license_alerts', label: 'Drug License & Form-9 Alerts', category: 'Operations' },
  { id: 'reorder_planner', label: 'Auto Reorder Suggestions', category: 'Operations' },
  { id: 'returns_hub', label: 'Sales Return (SRN)', category: 'Operations' },
  { id: 'transfer_out', label: 'Transfer Out (Company Return)', category: 'Operations' },
  { id: 'pdc_tracker', label: 'PDC / Cheque Tracker', category: 'Operations' },
  { id: 'aging_profit', label: 'Overdue Aging & Route Profit', category: 'Reports' },
  { id: 'compliance_log', label: 'Cold-Chain & Narcotics Log', category: 'Governance' },
  { id: 'batch_recall', label: 'Batch Recall & Quarantine', category: 'Governance' },
  { id: 'damage_stock', label: 'Damage Stock & Transfer Out', category: 'Operations' },
  { id: 'profit', label: 'Profit & Loss (Bonus Net Cost)', category: 'Operations' },
  { id: 'items', label: 'Item List (Code/TP/Cost/%)', category: 'Operations' },
  { id: 'sales', label: 'Sales & Invoices (Admin Only)', category: 'Operations' },
  { id: 'tax_register', label: 'Tax Register (WHT 0.5% / 2.5%)', category: 'Reports' },
  { id: 'booker', label: 'MR Targets & 9 AM / 5 PM CP', category: 'Operations' },
  { id: 'mr_sales', label: 'MR Sales (Area / Party / Date)', category: 'Operations' },
  { id: 'field_recovery', label: 'Field Recovery & Operator Approvals', category: 'Operations' },
  { id: 'tracking', label: 'Live Field Map & Attendance Sheet', category: 'Operations' },
  { id: 'office_geofence_hazri', label: 'Store & Office Geofence Hazri', category: 'Operations' },
  { id: 'inventory', label: 'Inventory & SKU Catalog', category: 'Operations' },
  { id: 'procurement', label: 'Procurement & Companies', category: 'Operations' },
  { id: 'finance', label: 'Finance & Expenses', category: 'Operations' },
  { id: 'pdc_register', label: 'PDC Cheques Register', category: 'Operations' },
  { id: 'deep_accounting', label: 'Deep Accounting & Budgets', category: 'Operations' },
  { id: 'hr_payroll_suite', label: 'HR, Loans, Leave & Commissions', category: 'Operations' },
  { id: 'employee_joining', label: 'Employee Joining Form (2 Guarantors)', category: 'Operations' },
  { id: 'fleet_compliance', label: 'Fleet, Certificates & Narcotics', category: 'Operations' },
  { id: 'followup_claims_sla', label: 'Follow-Ups & Claim SLA', category: 'Operations' },
  { id: 'smart_analytics', label: 'Smart Analytics & Report Builder', category: 'Reports' },
  { id: 'credit_policy', label: 'Credit Limits & Closing Day', category: 'Governance' },
  { id: 'automail_policy', label: 'AutoMail Policy (Daily SSR)', category: 'Reports' },
  { id: 'loss_prevention_hub', label: 'Loss Prevention & Alerts', category: 'Reports' },
  { id: 'discount_claim_report', label: 'Discount Claim Report', category: 'Reports' },
  { id: 'sas_export', label: 'SAS Data Export (ZIP)', category: 'Reports' },
  { id: 'team', label: 'Team & Access Control', category: 'Governance' },
  { id: 'audit', label: 'Security Audit Trail', category: 'Governance' },
  { id: 'backup', label: 'Auto-Backup (30m) & Server Save', category: 'Governance' },
  { id: 'repo_sync', label: 'Two-Way GitHub Sync (Paracha)', category: 'Governance' },
  { id: 'devotech_reports', label: 'Devotech Reports Portal', category: 'Reports' },
  { id: 'devotech_import', label: 'Devotech SQL Importer', category: 'Governance' },
  { id: 'settings', label: 'Organization Settings', category: 'Governance' },
];

export const ORG_ID = 'atlas-hq' as const;
export const BOOTSTRAP_ADMIN_EMAIL = 'alharramenterprises@gmail.com';
export const BOOTSTRAP_ADMIN_EMAILS = [
  'paracha.910@gmail.com',
  'alharramenterprises@gmail.com',
] as const;

export function isBootstrapAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const lower = email.trim().toLowerCase();
  return (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(lower);
}

export const PRINCIPAL_COMPANIES = ['LISKO', 'STERIES', 'UNIHEB'] as const;

export function getEffectiveCompanies(
  configured?: string[],
  ...sources: Array<Array<{ company?: string }> | undefined>
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const clean = (raw || '').trim().toUpperCase().slice(0, 40);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    ordered.push(clean);
  };

  if (Array.isArray(configured) && configured.length > 0) {
    configured.forEach(add);
  } else {
    PRINCIPAL_COMPANIES.forEach(add);
  }

  sources.forEach((list) => {
    list?.forEach((item) => add(item.company));
  });

  return ordered.length > 0 ? ordered : [...PRINCIPAL_COMPANIES];
}

export const FIELD_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  SKU_REGEX: /^[A-Z0-9\-_]+$/,
  MAX_ID_LEN: 128,
  MAX_DISPLAY_NAME: 100,
  MAX_DEPARTMENT: 60,
  MAX_JOB_TITLE: 80,
  MAX_EMAIL: 160,
  MAX_PHONE: 40,
  MAX_ADDRESS: 240,
  MAX_COMPANY: 120,
  MAX_PRODUCT_NAME: 140,
  MAX_CATEGORY: 60,
  MAX_UNIT: 24,
  MAX_SKU: 40,
  MAX_DOC_NUMBER: 32,
  MAX_NOTES: 500,
  MAX_SUMMARY: 240,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  department: string;
  jobTitle: string;
  status: UserStatus;
  allowedModules?: ModuleId[];
  ccvPermissions?: CCVPermissionKey[];
  salesmanPermissions?: SalesmanPermissionKey[];
  avatarUrl?: string;
  inviteId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateContact {
  uid: string;
  email: string;
  phone?: string;
  updatedAt?: unknown;
}

export interface RoleInvite {
  id: string;
  email: string;
  assignedRole: UserRole;
  department: string;
  jobTitle: string;
  allowedModules?: ModuleId[];
  ccvPermissions?: CCVPermissionKey[];
  salesmanPermissions?: SalesmanPermissionKey[];
  status: 'pending' | 'accepted' | 'revoked';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Customer {
  id: string;
  orgId: typeof ORG_ID;
  custCode?: string;
  name: string;
  company: string;
  email: string;
  phone?: string;
  address?: string;
  ntn?: string;
  custType?: string;
  licenseNo?: string;
  licenseExpiry?: string;
  form9No?: string;
  form9Expiry?: string;
  narcoticsLicenseNo?: string;
  narcoticsLicenseExpiry?: string;
  creditLimit: number;
  balance: number;
  status: 'active' | 'inactive';
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  cashOnly?: boolean;
  cashOnlyReason?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Vendor {
  id: string;
  orgId: typeof ORG_ID;
  name: string;
  company: string;
  email: string;
  phone?: string;
  category: string;
  paymentTerms: string;
  balance: number;
  status: 'active' | 'inactive';
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  orgId: typeof ORG_ID;
  sku: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  unitPrice: number;
  mrp?: number;
  distributionPct?: number;
  stockQty: number;
  reorderLevel: number;
  warehouseLocation?: string;
  batchNo?: string;
  expiryDate?: string;
  isNarcotic?: boolean;
  status: 'active' | 'discontinued';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'overdue' | 'void';

export interface Invoice {
  id: string;
  orgId: typeof ORG_ID;
  invoiceNumber: string;
  invoiceYear?: number;
  invoiceSequence?: number;
  ccv?: string;
  customerId: string;
  partyCode?: string;
  customerName: string;
  partyAddress?: string;
  partyNtn?: string;
  partyType?: string;
  licenseNo?: string;
  licenseExpiry?: string;
  form9No?: string;
  form9Expiry?: string;
  bookerId?: string;
  bookerCode?: string;
  bookerName?: string;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName?: string;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  whtRate?: number;
  whtAmount?: number;
  discountTotal?: number;
  totalUnits?: number;
  totalBonus?: number;
  totalCartons?: number;
  totalPackets?: number;
  totalAmount: number;
  amountInWords?: string;
  itemCount: number;
  notes?: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  settlementPartyAddress?: string;
  settlementPartyNtn?: string;
  settlementPartyType?: string;
  settlementLicenseNo?: string;
  settlementLicenseExpiry?: string;
  settlementForm9No?: string;
  settlementForm9Expiry?: string;
  createdBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceItem {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  batchExp?: string;
  quantity: number;
  bonus?: number;
  cartons?: number;
  packets?: number;
  mrp?: number;
  unitPrice: number;
  grossAmount?: number;
  discountAmount?: number;
  whtAmount?: number;
  lineTotal: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PurchaseOrderStatus = 'draft' | 'pending_approval' | 'approved' | 'received' | 'cancelled';

export interface PurchaseOrder {
  id: string;
  orgId: typeof ORG_ID;
  poNumber: string;
  grnNumber?: string;
  grnYear?: number;
  grnSequence?: number;
  companyInvoiceNo?: string;
  companyInvoiceDate?: string;
  vendorId: string;
  vendorName: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string;
  subtotal?: number;
  discountTotal?: number;
  salesTaxRate?: number;
  salesTaxAmount?: number;
  wht236gRate?: number;
  wht236gAmount?: number;
  totalCartons?: number;
  cartonAdjustmentTotal?: number;
  cartonAdjustmentReason?: string;
  totalAmount: number;
  itemCount: number;
  notes?: string;
  remarks?: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  createdBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseOrderItem {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  batchNo?: string;
  expiryDate?: string;
  unitsPerCarton?: number;
  cartons?: number;
  looseUnits?: number;
  cartonAdjustment?: number;
  adjustedQty?: number;
  bonusQty?: number;
  discountPct?: number;
  discountAmount?: number;
  quantity: number;
  unitCost: number;
  mrp?: number;
  tp?: number;
  lineTotal: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ExpenseCategory =
  | 'Operations'
  | 'Payroll'
  | 'Logistics'
  | 'Utilities'
  | 'Marketing'
  | 'Software'
  | 'Other';

export type ExpenseStatus = 'pending' | 'approved' | 'rejected' | 'reimbursed';

export interface Expense {
  id: string;
  orgId: typeof ORG_ID;
  title: string;
  category: ExpenseCategory;
  amount: number;
  vendorName: string;
  expenseDate: string;
  status: ExpenseStatus;
  notes?: string;
  submittedBy: string;
  submittedByName: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  orgId: typeof ORG_ID;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  module: string;
  targetId: string;
  summary: string;
  createdAt?: unknown;
}

export interface OrgSettings {
  orgId: typeof ORG_ID;
  erpName?: string;
  companyName: string;
  currency: CurrencyCode;
  defaultTaxRate: number;
  invoicePrefix: string;
  poPrefix: string;
  principalCompanies?: string[];
  itemGroups?: string[];
  itemGroupMappings?: string[];
  shortcutBindings?: string[];
  ccvLabel?: CCVMenuLabel;
  periodLockDate?: string;
  customDomain?: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface DistributionSale {
  id: string;
  orgId: typeof ORG_ID;
  company?: string;
  custCode: string;
  custName: string;
  custAdd1: string;
  custAdd2: string;
  custPhone?: string;
  custLicense?: string;
  custType: string;
  prodCode: string;
  prodName: string;
  prodDesc?: string;
  price: number;
  invoiceNo: string;
  date: string;
  isoDate: string;
  monthKey: string;
  batch: string;
  tradePrice: number;
  unit: number;
  bonus: number;
  discount: number;
  netValue: number;
  flag?: string;
  bookerCode: string;
  bookerName: string;
  importBatchId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StockBatch {
  id: string;
  orgId: typeof ORG_ID;
  company?: string;
  prodCode: string;
  prodName?: string;
  batchCode: string;
  expiryDate?: string;
  mrp?: number;
  tp?: number;
  batchPrice: number;
  closingUnits: number;
  closingBonus: number;
  date: string;
  supplier?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ItemNetRate {
  id: string;
  orgId: typeof ORG_ID;
  company?: string;
  itemGroup?: string;
  prodCode: string;
  prodName: string;
  mrp?: number;
  tpRate?: number;
  netCostRate: number;
  supplier?: string;
  notes?: string;
  isNarcotic?: boolean;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface CustomerTarget {
  id: string;
  orgId: typeof ORG_ID;
  custCode: string;
  custName: string;
  companies?: string[];
  investedAmount: number;
  targetAmount: number;
  periodLabel: string;
  notes?: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export type InvestmentReferenceType = 'Doctor' | 'Pharmacy';
export type InvestmentStatus = 'active' | 'completed' | 'closed';

export interface Investment {
  id: string;
  orgId: typeof ORG_ID;
  referenceType: InvestmentReferenceType;
  referenceName: string;
  companies: string[];
  investedAmount: number;
  commissionPct?: number;
  targetAmount: number;
  investmentDate: string;
  periodLabel: string;
  selectedCustCodes: string[];
  selectedAreas: string[];
  allItems: boolean;
  selectedProdCodes: string[];
  deductedFromCashBook: boolean;
  cashBookEntryId?: string;
  notes?: string;
  status: InvestmentStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CashBookCategory =
  | 'Opening Balance'
  | 'Customer Receipt'
  | 'Doctor Investment'
  | 'Supplier Payment'
  | 'Operating Expense'
  | 'Staff Advance'
  | 'Other';

export type PaymentMethod = 'cash' | 'bank';

export interface BankAccount {
  id: string;
  orgId: typeof ORG_ID;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  branchName?: string;
  iban?: string;
  openingBalance: number;
  status: 'active' | 'inactive';
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CashBookEntry {
  id: string;
  orgId: typeof ORG_ID;
  entryDate: string;
  type: 'in' | 'out';
  category: CashBookCategory;
  partyName: string;
  company?: string;
  amount: number;
  paymentMethod?: PaymentMethod;
  bankId?: string;
  bankName?: string;
  chequeOrRefNo?: string;
  linkedInvestmentId?: string;
  linkedInvoiceId?: string;
  accountOn?: AccountOnMode;
  originalPartyId?: string;
  originalPartyCode?: string;
  originalPartyName?: string;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DailyCashClosing {
  id: string;
  orgId: typeof ORG_ID;
  closingDate: string;
  openingCash: number;
  cashIn: number;
  cashOut: number;
  expectedClosingCash: number;
  countedCash: number;
  variance: number;
  denominations: string;
  status: 'closed' | 'reopened';
  notes?: string;
  closedBy: string;
  closedByName: string;
  closedAt?: unknown;
  reopenedBy?: string;
  reopenedByName?: string;
  reopenedAt?: unknown;
  updatedAt?: unknown;
}

export type WeekDayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type WeeklySchedule = Partial<Record<WeekDayKey, string>>;

export interface SalesRep {
  id: string;
  orgId: typeof ORG_ID;
  repCode: string;
  repName: string;
  email: string;
  phone?: string;
  companies: string[];
  areas: string[];
  weeklySchedule?: WeeklySchedule;
  productGroupName?: string;
  assignedGroups?: string[];
  allItems: boolean;
  selectedProdCodes: string[];
  dailyEmailTime: string;
  autoEmailEnabled: boolean;
  lastEmailSentDate?: string;
  homeLat?: number;
  homeLng?: number;
  homeRadiusMeters?: number;
  homeLabel?: string;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesRepItemTargetLine {
  prodCode: string;
  prodName: string;
  company?: string;
  itemGroup?: string;
  targetPacks: number;
  targetValuePkr: number;
}

export type RepTargetMode = 'item_wise' | 'value_wise' | 'both';

export interface SalesRepTarget {
  id: string;
  orgId: typeof ORG_ID;
  repId: string;
  repName: string;
  monthKey: string;
  companies: string[];
  areas: string[];
  targetMode: RepTargetMode;
  valueTargetPkr: number;
  itemTargets: SalesRepItemTargetLine[];
  notes?: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface BookerOrderLine {
  prodCode: string;
  prodName: string;
  company?: string;
  mrp: number;
  tpRate: number;
  qty: number;
  bonus: number;
  lineTotalTp: number;
}

export type BookerOrderStatus = 'submitted' | 'converted' | 'cancelled';

export interface BookerOrder {
  id: string;
  orgId: typeof ORG_ID;
  orderNumber: string;
  bookerUid: string;
  bookerName: string;
  repId?: string;
  custCode: string;
  custName: string;
  partyAddress?: string;
  companies: string[];
  orderDate: string;
  items: BookerOrderLine[];
  totalPacks: number;
  totalBonus: number;
  totalTpValue: number;
  notes?: string;
  status: BookerOrderStatus;
  convertedInvoiceId?: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  gpsLat?: number;
  gpsLng?: number;
  gpsAccuracyMeters?: number;
  gpsCapturedAt?: string;
  gpsSource?: 'live' | 'last_known' | 'unavailable';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceLog {
  id: string;
  orgId: typeof ORG_ID;
  uid: string;
  userRole?: UserRole;
  repId?: string;
  repName: string;
  dateKey: string;
  checkInTime: string;
  windowStatus: 'on_time' | 'late' | 'absent' | 'off';
  authMethod: 'webauthn_fingerprint' | 'gps_verified';
  credentialId?: string;
  lat?: number;
  lng?: number;
  distanceFromHomeMeters?: number;
  locationStatus: 'field_work' | 'at_home' | 'unknown';
  hazriStatus: 'hazir' | 'ghair_hazir' | 'off';
  cp5pmTime?: string;
  cp5pmLocationStatus?: 'field_work' | 'at_home' | 'unknown';
  cp5pmLat?: number;
  cp5pmLng?: number;
  batteryPct?: number;
  networkType?: string;
  plannedArea?: string;
  visitedArea?: string;
  callsCount?: number;
  productiveCalls?: number;
  dailyOrderPacks?: number;
  dailyOrderValuePkr?: number;
  dailyWorkSummary?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RepLocationPing {
  id: string;
  orgId: typeof ORG_ID;
  uid: string;
  userRole?: UserRole;
  repId?: string;
  repName: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh?: number;
  isAtHome: boolean;
  distanceFromHomeMeters?: number;
  workStatus: 'field_work' | 'at_home' | 'offline';
  batteryPct?: number;
  batteryCharging?: boolean;
  networkType?: string;
  downlinkMbps?: number;
  isOnline?: boolean;
  lastPingAt: string;
  dateKey: string;
  updatedAt?: unknown;
}

export type RouteBreadcrumbSource =
  | 'live_watch'
  | 'offline_sync'
  | 'checkin'
  | 'order'
  | 'recovery'
  | 'bg_native';

export interface RouteBreadcrumb {
  id: string;
  uid: string;
  repId?: string;
  repName: string;
  dateKey: string;
  recordedAt: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh?: number;
  batteryPct?: number;
  batteryCharging?: boolean;
  networkType?: string;
  isOnline: boolean;
  isMockSuspected?: boolean;
  isOutOfAssignedArea?: boolean;
  source: RouteBreadcrumbSource;
  syncedAt?: string;
}

export type ShopVisitOutcome = 'in_progress' | 'ordered' | 'recovery' | 'no_order';

export interface ShopCheckIn {
  id: string;
  uid: string;
  repId?: string;
  repName: string;
  dateKey: string;
  custCode?: string;
  custName: string;
  partyAddress?: string;
  checkInAt: string;
  checkOutAt?: string;
  durationMinutes?: number;
  lat: number;
  lng: number;
  accuracyMeters: number;
  outcome: ShopVisitOutcome;
  noOrderReason?: string;
  notes?: string;
  orderRef?: string;
  isOutOfAssignedArea?: boolean;
  syncedFromOffline?: boolean;
  syncedAt?: string;
}

export type TrackingAlertType =
  | 'gps_off'
  | 'fake_gps_suspected'
  | 'low_battery'
  | 'area_breach'
  | 'idle_too_long'
  | 'net_offline';

export interface TrackingAlert {
  id: string;
  uid: string;
  repId?: string;
  repName: string;
  dateKey: string;
  createdAt: string;
  alertType: TrackingAlertType;
  severity: 'warning' | 'critical';
  message: string;
  lat?: number;
  lng?: number;
  batteryPct?: number;
  resolved?: boolean;
  resolvedAt?: string;
  resolvedBy?: string;
  syncedAt?: string;
}

export type RecoveryAccountType = 'cash' | 'bank';

export type RecoveryPaymentMethod =
  | 'Cash'
  | 'Cheque'
  | 'Online Transfer'
  | 'Bank Deposit'
  | 'JazzCash / EasyPaisa';

export type RecoveryVoucherStatus = 'posted' | 'cancelled';

export interface RecoveryAllocation {
  invoiceKey: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  custCode: string;
  custName: string;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName: string;
  accountOn: AccountOnMode;
  area: string;
  city: string;
  salesmanCode?: string;
  salesmanName: string;
  originalAmount: number;
  previousReceived: number;
  allocatedAmount: number;
  advanceAmount?: number;
  remainingAfter: number;
}

export interface RecoveryPartyBreakdown {
  custCode: string;
  custName: string;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName: string;
  accountOn: AccountOnMode;
  area: string;
  city: string;
  salesmanName: string;
  amount: number;
  invoiceCount: number;
}

export interface RecoveryVoucher {
  id: string;
  orgId: typeof ORG_ID;
  voucherNo: string;
  voucherType: 'single' | 'combined_multi';
  voucherDate: string;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName: string;
  accountType: RecoveryAccountType;
  accountName: string;
  paymentMethod: RecoveryPaymentMethod;
  referenceNo?: string;
  remarks?: string;
  allowAdvance: boolean;
  totalAmount: number;
  partyCount: number;
  invoiceCount: number;
  cashBookEntryId: string;
  allocations: RecoveryAllocation[];
  partyBreakdowns: RecoveryPartyBreakdown[];
  status: RecoveryVoucherStatus;
  idempotencyKey: string;
  cancelledBy?: string;
  cancelledByName?: string;
  cancelledAt?: string;
  cancellationReason?: string;
  editedBy?: string;
  editedAt?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PartyLedgerNoteType =
  | 'opening_balance'
  | 'sales_return'
  | 'debit_note'
  | 'credit_note'
  | 'adjustment';

export interface PartyLedgerNote {
  id: string;
  orgId: typeof ORG_ID;
  voucherNo: string;
  noteDate: string;
  noteType: PartyLedgerNoteType;
  custCode: string;
  custName: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  salesmanName?: string;
  area?: string;
  city?: string;
  amount: number;
  direction: 'debit' | 'credit';
  linkedInvoiceNo?: string;
  remarks?: string;
  status: 'posted' | 'cancelled';
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MRSalarySlipStatus = 'draft' | 'approved' | 'paid' | 'cancelled';

export interface MRSalarySlip {
  id: string;
  orgId: typeof ORG_ID;
  slipNumber: string;
  monthKey: string;
  payDate: string;
  repId: string;
  repCode: string;
  repName: string;
  designation: string;
  department: string;
  areas: string[];
  companies: string[];
  basicSalary: number;
  houseRentAllowance: number;
  medicalAllowance: number;
  otherAllowance: number;
  fuelAllowance: number;
  mobileAllowance: number;
  salesIncentive: number;
  recoveryIncentive: number;
  bonusAmount: number;
  advanceDeduction: number;
  taxDeduction: number;
  absentDeduction: number;
  otherDeduction: number;
  grossEarnings: number;
  totalDeductions: number;
  netPayable: number;
  paymentMethod: 'Cash' | 'Bank Transfer' | 'Cheque';
  paymentRef?: string;
  bankName?: string;
  status: MRSalarySlipStatus;
  cashBookEntryId?: string;
  notes?: string;
  createdBy: string;
  approvedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CCVStatus =
  | 'Draft'
  | 'Generated'
  | 'Sent to Warehouse'
  | 'Received'
  | 'Picking'
  | 'Ready'
  | 'Handed Over'
  | 'Cancelled';

export interface CCVInvoiceItemLine {
  prodCode: string;
  prodName: string;
  company: string;
  qty: number;
  bonus: number;
  amount: number;
  batch?: string;
  expiry?: string;
}

export interface CCVInvoiceRef {
  invoiceKey: string;
  lockId: string;
  source: 'manual_invoice' | 'distribution' | 'availability';
  docLabel?: string;
  isPending?: boolean;
  invoiceId?: string;
  invoiceNo: string;
  invoiceDate: string;
  custCode: string;
  custName: string;
  area: string;
  salesmanName: string;
  amount: number;
  items: CCVInvoiceItemLine[];
}

export type CCVAuditAction =
  | 'create'
  | 'edit'
  | 'generate'
  | 'send_warehouse'
  | 'warehouse_received'
  | 'warehouse_picking'
  | 'warehouse_ready'
  | 'handover'
  | 'cancel'
  | 'reopen'
  | 'print'
  | 'checklist';

export type CCVPickCheckStage = 'picked' | 'checked' | 'packed' | 'loaded';

export interface CCVPickStageRecord {
  done: boolean;
  byName?: string;
  at?: string;
}

export interface CCVPickChecklistState {
  checkedKeys: string[];
  stages: Partial<Record<CCVPickCheckStage, CCVPickStageRecord>>;
  updatedAt?: string;
  updatedByName?: string;
}

export interface CCVPrintStats {
  printCount: number;
  lastPrintedAt?: string;
  lastPrintedBy?: string;
  nextCopyNumber: number;
  isReprint: boolean;
}

export interface CCVAuditEntry {
  id: string;
  action: CCVAuditAction;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  at: string;
  reason?: string;
  details: string;
}

export interface CCVHandoverInfo {
  receiverName: string;
  receiverType: 'salesman' | 'staff' | 'custom';
  receiverMobile?: string;
  signatureDataUrl?: string;
  receivingPhotoDataUrl?: string;
  receivingProofType?: 'signature' | 'photo' | 'both' | 'otp' | 'none';
  otpCode?: string;
  handoverAt: string;
  handedOverByUid: string;
  handedOverByName: string;
  remarks?: string;
}

export interface CCVDocument {
  id: string;
  orgId: typeof ORG_ID;
  ccvNumber: string;
  year: number;
  sequence: number;
  ccvDate: string;
  area: string;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName: string;
  remarks?: string;
  status: CCVStatus;
  isLocked: boolean;
  invoices: CCVInvoiceRef[];
  invoiceCount: number;
  totalAmount: number;
  totalUnits: number;
  totalBonus: number;
  handover?: CCVHandoverInfo;
  sentToWarehouseAt?: string;
  deliveredToWarehouseAt?: string;
  seenByWarehouseAt?: string;
  receivedAt?: string;
  pickingStartedAt?: string;
  readyAt?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationReason?: string;
  reopenedAt?: string;
  reopenedBy?: string;
  reopenReason?: string;
  auditTrail: CCVAuditEntry[];
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CCVInvoiceLock {
  id: string;
  orgId: typeof ORG_ID;
  invoiceKey: string;
  invoiceNo: string;
  source: 'manual_invoice' | 'distribution' | 'availability';
  invoiceId?: string;
  ccvId: string;
  ccvNumber: string;
  ccvStatus: CCVStatus;
  lockedByUid: string;
  lockedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CCVNotification {
  id: string;
  orgId: typeof ORG_ID;
  ccvId: string;
  ccvNumber: string;
  area: string;
  salesmanName: string;
  invoiceCount: number;
  totalAmount: number;
  message: string;
  status: 'sent' | 'delivered' | 'seen';
  sentAt: string;
  deliveredAt?: string;
  seenAt?: string;
  seenByUid?: string;
  seenByName?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesmanDocument {
  id: string;
  orgId: typeof ORG_ID;
  salesmanCode: string;
  sequence: number;
  name: string;
  mobile: string;
  cnic?: string;
  address?: string;
  areaRoute?: string;
  joiningDate: string;
  type: SalesmanType;
  status: SalesmanStatus;
  remarks?: string;
  legacyRepId?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesmanCodeLock {
  id: string;
  orgId: typeof ORG_ID;
  salesmanCode: string;
  salesmanId: string;
  lockedByUid: string;
  createdAt?: unknown;
}

export interface ErpCounter {
  id: string;
  orgId: typeof ORG_ID;
  counterKey: string;
  prefix: string;
  lastSequence: number;
  updatedBy: string;
  updatedAt?: unknown;
}

export type ClaimType =
  | 'discount_claim'
  | 'special_rate_diff'
  | 'scheme_promo'
  | 'expiry_return'
  | 'bonus_claim'
  | 'other';

export type ClaimStatus =
  | 'pending'
  | 'sent_to_company'
  | 'partial'
  | 'settled'
  | 'rejected';

export type ClaimSettlementType =
  | 'cash_refund'
  | 'bank_refund'
  | 'credit_note'
  | 'replacement_stock';

export interface CustomerClaim {
  id: string;
  orgId: typeof ORG_ID;
  claimNumber: string;
  claimDate: string;
  expectedSettleDate: string;
  waitingDays: number;
  customerId?: string;
  customerCode?: string;
  customerName: string;
  company: string;
  claimType: ClaimType;
  linkedInvoiceNo?: string;
  partyRefNo?: string;
  salesmanName?: string;
  itemCode?: string;
  itemName?: string;
  qty?: number;
  rate?: number;
  discountPct?: number;
  claimAmount: number;
  settledAmount: number;
  remainingAmount: number;
  status: ClaimStatus;
  companyRefNo?: string;
  sentToCompanyDate?: string;
  lastSettledDate?: string;
  remarks?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClaimSettlement {
  id: string;
  orgId: typeof ORG_ID;
  settlementNumber: string;
  claimId: string;
  claimNumber: string;
  customerName: string;
  company: string;
  vendorId?: string;
  vendorName?: string;
  settlementDate: string;
  settlementType: ClaimSettlementType;
  amount: number;
  refNo?: string;
  bankId?: string;
  bankName?: string;
  cashBookEntryId?: string;
  productId?: string;
  productCode?: string;
  productName?: string;
  batchCode?: string;
  expiryDate?: string;
  stockQty?: number;
  stockUnitRate?: number;
  stockBatchId?: string;
  remarks?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SalesOfferType =
  | 'trade_offer'
  | 'discount_approval'
  | 'bonus_approval'
  | 'special_rate';

export type SalesOfferStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export type SalesOfferScope = 'general' | 'expiry_batch';

export interface SalesOffer {
  id: string;
  orgId: typeof ORG_ID;
  offerNumber: string;
  title: string;
  offerType: SalesOfferType;
  offerScope?: SalesOfferScope;
  status: SalesOfferStatus;
  company: string;
  customerId?: string;
  customerCode?: string;
  customerName?: string;
  customerIds?: string[];
  customerNames?: string[];
  productId?: string;
  productCode?: string;
  productName?: string;
  productIds?: string[];
  productCodes?: string[];
  productNames?: string[];
  targetExpiries?: string[];
  targetBatches?: string[];
  companyMailRef?: string;
  validFrom: string;
  validTo?: string;
  minQty: number;
  bonusQty: number;
  discountPct: number;
  flatDiscountAmount: number;
  specialRate?: number;
  maxQtyPerDay?: number;
  maxQtyPerMonth?: number;
  maxQtyTotal?: number;
  usedQtyTotal?: number;
  usedQtyMonthKey?: string;
  usedQtyThisMonth?: number;
  usedQtyDayKey?: string;
  usedQtyToday?: number;
  maxUsageCount?: number;
  usedCount: number;
  salesmanName?: string;
  remarks?: string;
  approvedBy?: string;
  approvedByName?: string;
  decisionDate?: string;
  decisionNote?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PharmaReturnType = 'sales_return' | 'company_return';
export type PharmaReturnCondition = 'resaleable' | 'short_expiry' | 'expired' | 'damaged';
export type PharmaReturnStatus = 'pending' | 'approved' | 'settled' | 'rejected';

export interface PharmaReturn {
  id: string;
  orgId: typeof ORG_ID;
  returnNumber: string;
  returnType: PharmaReturnType;
  returnDate: string;
  company: string;
  partyName: string;
  partyCode?: string;
  prodCode: string;
  prodName: string;
  batchCode?: string;
  expiryDate?: string;
  qty: number;
  rate: number;
  totalAmount: number;
  condition: PharmaReturnCondition;
  status: PharmaReturnStatus;
  refNo?: string;
  remarks?: string;
  collectedByName?: string;
  verifiedQty?: number;
  approvedBy?: string;
  approvedByName?: string;
  approvedDate?: string;
  verificationNote?: string;
  erpAdjusted?: boolean;
  adjustedAt?: string;
  stockAdjustedQty?: number;
  stockBatchId?: string;
  ledgerNoteId?: string;
  addToStock?: boolean;
  postCreditNote?: boolean;
  matchStatus?: PharmaReturnMatchStatus;
  soldRefInvoice?: string;
  soldQtyRef?: number;
  requiresAdminApproval?: boolean;
  adminExceptionApproved?: boolean;
  adminApprovedBy?: string;
  adminApprovedByName?: string;
  adminApprovedAt?: string;
  exceptionReason?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PharmaReturnMatchStatus =
  | 'matched'
  | 'qty_exceeded'
  | 'batch_mismatch'
  | 'item_not_sold'
  | 'customer_no_history';

export type BatchRecallSeverity = 'critical_drap' | 'company_recall' | 'quality_hold';
export type BatchRecallStatus = 'active' | 'returned_to_company' | 'resolved';

export interface BatchRecall {
  id: string;
  orgId: typeof ORG_ID;
  recallNumber: string;
  recallDate: string;
  company: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  severity: BatchRecallSeverity;
  authorityRef?: string;
  reason: string;
  status: BatchRecallStatus;
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedDate?: string;
  resolutionNote?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PdcDirection = 'received' | 'issued';
export type PdcStatus = 'pending' | 'deposited' | 'cleared' | 'bounced';

export interface PdcCheque {
  id: string;
  orgId: typeof ORG_ID;
  direction: PdcDirection;
  chequeNo: string;
  bankName: string;
  partyName: string;
  company?: string;
  issueDate: string;
  clearingDate: string;
  amount: number;
  status: PdcStatus;
  remarks?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ComplianceLogType = 'cold_chain' | 'narcotics';

export interface ComplianceLog {
  id: string;
  orgId: typeof ORG_ID;
  logType: ComplianceLogType;
  logDate: string;
  logTime?: string;
  unitOrItem: string;
  tempC?: number;
  inRange?: boolean;
  batchCode?: string;
  qty?: number;
  actionType?: 'receipt' | 'issue' | 'check' | 'alert';
  partyOrRef?: string;
  checkedBy: string;
  remarks?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DamageReason =
  | 'breakage'
  | 'box_crushed'
  | 'moisture'
  | 'transport'
  | 'temp_excursion'
  | 'other';

export type DamageStatus = 'in_damage' | 'partial_out' | 'transferred_out' | 'disposed' | 'restored';

export type DamageTransferType = 'company_return' | 'quarantine_transfer' | 'disposal';

export interface DamagedStockEntry {
  id: string;
  orgId: typeof ORG_ID;
  damageNumber: string;
  damageDate: string;
  company: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  expiryDate?: string;
  qty: number;
  transferredQty: number;
  remainingQty: number;
  rate: number;
  totalValue: number;
  reason: DamageReason;
  status: DamageStatus;
  sourceStockBatchId?: string;
  sourceReturnId?: string;
  transferType?: DamageTransferType;
  transferTo?: string;
  transferRef?: string;
  transferDate?: string;
  receiverName?: string;
  receiverMobile?: string;
  signatureDataUrl?: string;
  receivingPhotoDataUrl?: string;
  remarks?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AvailabilityStatus = 'pending' | 'partial' | 'converted' | 'cancelled';

export interface AvailabilityLineItem {
  productId: string;
  sku: string;
  productName: string;
  batchNo?: string;
  expiryDate?: string;
  batchExp?: string;
  mrp?: number;
  unitPrice: number;
  quantity: number;
  bonus: number;
  cartons: number;
  discountAmount: number;
  convertedQty: number;
  lineTotal: number;
}

export interface AvailabilityDocument {
  id: string;
  orgId: typeof ORG_ID;
  availNumber: string;
  year: number;
  sequence: number;
  ccv?: string;
  customerId: string;
  partyCode?: string;
  customerName: string;
  partyAddress?: string;
  partyNtn?: string;
  partyType?: string;
  licenseNo?: string;
  licenseExpiry?: string;
  form9No?: string;
  form9Expiry?: string;
  bookerId?: string;
  bookerCode?: string;
  bookerName?: string;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName: string;
  status: AvailabilityStatus;
  issueDate: string;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountTotal: number;
  totalUnits: number;
  totalBonus: number;
  totalCartons: number;
  totalAmount: number;
  convertedUnits: number;
  convertedAmount: number;
  convertedInvoiceIds: string[];
  convertedInvoiceNumbers: string[];
  items: AvailabilityLineItem[];
  notes?: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WarehouseReceiptIssueType =
  | 'ok'
  | 'damage'
  | 'less_qty'
  | 'damage_and_less'
  | 'wrong_batch';

export type WarehouseReceiptStatus = 'draft' | 'forwarded_to_it' | 'grn_completed';

export interface WarehouseStockReceipt {
  id: string;
  orgId: string;
  receiptNumber: string;
  receivedDate: string;
  companyName: string;
  trackingNo: string;
  cartonsCount: number;
  companyInvoiceNo?: string;
  batchNo?: string;
  expiryDate?: string;
  issueType: WarehouseReceiptIssueType;
  damageQty?: number;
  lessQty?: number;
  remarks: string;
  status: WarehouseReceiptStatus;
  forwardedAt?: string;
  linkedPoId?: string;
  linkedGrnNumber?: string;
  grnCompletedAt?: string;
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FieldRecoveryStatus = 'pending' | 'approved' | 'rejected';

export interface PendingFieldRecovery {
  id: string;
  orgId: typeof ORG_ID;
  receiptRef: string;
  collectionDate: string;
  salesmanUid: string;
  salesmanName: string;
  custCode?: string;
  custName: string;
  invoiceNo?: string;
  paymentMethod: 'cash' | 'bank_transfer' | 'cheque';
  referenceNo?: string;
  amount: number;
  remarks?: string;
  status: FieldRecoveryStatus;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
  updatedAt?: string;
}





