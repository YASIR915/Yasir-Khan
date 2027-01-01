import {
  ALL_MODULES_META,
  CCVDocument,
  Customer,
  DistributionSale,
  Invoice,
  ModuleId,
  Product,
  SalesRep,
  UserRole,
  Vendor,
} from '../types/erp';
import { canAccessModule } from './rbac';

export type SearchQuickActionId = 'new_invoice' | 'open_shortcuts' | 'open_updates';

export type FeatureSearchCategory = 'Menus' | 'Quick Actions' | 'Reports' | 'Live Records';

export interface FeatureSearchItem {
  id: string;
  title: string;
  subtitle: string;
  category: FeatureSearchCategory;
  moduleId?: ModuleId;
  actionId?: SearchQuickActionId;
  shortKey?: string;
  keywords: string[];
  badgeText?: string;
}

export interface ScoredSearchResult {
  item: FeatureSearchItem;
  score: number;
}

const MODULE_RICH_META: Record<
  ModuleId,
  { subtitle: string; keywords: string[]; categoryOverride?: FeatureSearchCategory }
> = {
  repo_sync: {
    subtitle: 'One-click two-way GitHub sync between Paracha (YASIR915) and local repo',
    keywords: [
      'github',
      'repo sync',
      'two way sync',
      'paracha sync',
      'pull updates',
      'push updates',
      'pull request',
      'sync command',
      'y1',
    ],
  },
  devotech_import: {
    subtitle: '2-Point Devotech PostgreSQL backup importer (.sql / .sql.gz stream + split files) with opening balance roll-forward',
    keywords: [
      'devotech',
      'sql import',
      'devotech import',
      'pg_dump',
      'pg_restore',
      'backup import',
      'upload backup',
      'migration',
      'sql.gz',
      '69mb',
      'd3',
    ],
  },
  office_geofence_hazri: {
    subtitle: 'Store, Warehouse & Office GPS geofence check-in/out hazri, late rules & reports',
    keywords: [
      'geofence',
      'geofencing',
      'store hazri',
      'office hazri',
      'warehouse hazri',
      'attendance',
      'check in',
      'check out',
      'chutti',
      'gps hazri',
      'indoor staff',
      'g2',
    ],
  },
  credit_policy: {
    subtitle: 'Med.Rep, Salesman & Party credit limits plus Monthly Closing Day ledger-clear lock',
    keywords: [
      'credit limit',
      'med rep credit limit',
      'salesman credit limit',
      'party credit limit',
      'closing day',
      'ledger clear',
      'normal invoice block',
      'monthly closing',
    ],
  },
  automail_policy: {
    subtitle: 'Daily SSR, sales, ledger & overdue AutoMail rules with one-click Send AutoMail',
    keywords: [
      'automail',
      'auto mail',
      'daily ssr email',
      'send automail',
      'email policy',
      'ssr email',
      'smtp',
      'scheduled mail',
    ],
    categoryOverride: 'Reports',
  },
  loss_prevention_hub: {
    subtitle: 'Closing Day recovery reminders, near-expiry company claim letters & dead/slow stock alerts',
    keywords: [
      'recovery reminder',
      'closing day reminder',
      'expiry claim letter',
      'near expiry',
      'company claim',
      'dead stock',
      'slow moving',
      'loss prevention',
      'outlook claim',
    ],
    categoryOverride: 'Reports',
  },
  discount_claim_report: {
    subtitle: 'Normal/Special/All Discount Claim Report with Claim After/Between %, Return modes, Filters & 4 Formats',
    keywords: [
      'discount claim report',
      'claim after',
      'claim between',
      'normal discount claim',
      'special discount claim',
      'under item detail',
      'under percent detail',
      'under party detail',
      'under group',
      'q1',
    ],
    categoryOverride: 'Reports',
  },
  devotech_reports: {
    subtitle: 'Daily, Monthly, Customer Ledger, Block Investment, Expiry Intimation, Closing & Drop Up/Down',
    keywords: [
      'devotech reports',
      'daily report',
      'monthly report',
      'customer ledger',
      'block investment',
      'expiry intimation',
      'monthly closing',
      'party closing',
      'drop up down',
      'portal reports',
      'd4',
    ],
    categoryOverride: 'Reports',
  },
  sas_export: {
    subtitle: 'Company-wise 3-file fixed-width SAS Data ZIP export (STOCK, inv, cust)',
    keywords: [
      'sas',
      'sas data',
      'sas export',
      'zip',
      '116stock',
      '116inv',
      '116cust',
      'dstbid',
      'principal data',
      'company zip',
      'fixed width',
      'x1',
    ],
    categoryOverride: 'Reports',
  },
  salesman_new: {
    subtitle: 'Create a new Salesman or Booker with strict auto-generated SM-0001 code',
    keywords: ['salesman', 'new salesman', 'booker', 'sm code', 'auto code', 'salesman master', 'm1'],
  },
  salesman_list: {
    subtitle: 'Search, filter, edit, deactivate & export Salesman Master records (Excel/PDF)',
    keywords: ['salesman list', 'salesmen', 'booker list', 'deactivate salesman', 'export salesman', 'm2'],
  },
  salesman_reports: {
    subtitle: 'Salesman summary reports & unmatched legacy names migration scanner',
    keywords: ['salesman reports', 'salesman migration', 'unmatched names', 'legacy salesman', 'm3'],
    categoryOverride: 'Reports',
  },
  sales: {
    subtitle: 'Create, issue, print & manage distribution sale invoices and parties',
    keywords: [
      'sale invoice',
      'sales invoice',
      'sale',
      'invoice',
      'invoices',
      'billing',
      'bill',
      'tax invoice',
      'wht',
      'ccv',
      'fake account',
      'normal account',
      'dual account',
      'customer invoice',
      'party billing',
      'voucher',
      'a1',
    ],
  },
  tax_register: {
    subtitle: 'Auto-accumulated WHT tax ledger (0.5% NTN saved / 2.5% No NTN) & Excel/PDF reports',
    keywords: [
      'tax',
      'tax register',
      'wht',
      'withholding tax',
      '236h',
      'ntn',
      'filer',
      'non filer',
      '0.5',
      '2.5',
      'tax report',
      't2',
    ],
    categoryOverride: 'Reports',
  },
  warehouse_receipts: {
    subtitle: 'Warehouse stock receipts forwarded to IT for GRN, expiry intimation alerts & physical batch stock',
    keywords: [
      'warehouse',
      'stock receipt',
      'grn',
      'forward to it',
      'bilty',
      'tracking',
      'carton',
      'damage',
      'less qty',
      'expiry intimation',
      'physical stock',
      'batch',
    ],
  },
  salesman_booker: {
    subtitle: 'Unified Salesman & Booker hub: roster, invoice-wise sales, orders, recovery & returns',
    keywords: [
      'salesman',
      'booker',
      'order booker',
      'salesman booker',
      'mr',
      'combined roster',
      'invoice wise return',
      'sales return',
      'recovery',
      'performance',
    ],
  },
  field_recovery: {
    subtitle: 'Salesman mobile cash recovery submit & Computer Operator approval queue (no invoicing)',
    keywords: [
      'field recovery',
      'cash recovery',
      'salesman recovery',
      'mobile recovery',
      'operator approval',
      'computer operator',
      'pending recovery',
      'approve orders',
    ],
  },
  party_ledger: {
    subtitle: 'Complete party account history, debit/credit notes, returns & under-salesman view',
    keywords: [
      'party ledger',
      'party balance ledger',
      'ledger under salesman',
      'khata',
      'account statement',
      'opening balance',
      'debit note',
      'credit note',
      'sales return',
      'adjustment',
      'closing balance',
      'r1',
    ],
  },
  cash_receipt: {
    subtitle: 'Single-party cash/bank receipt voucher with invoice allocation & partial payment',
    keywords: [
      'cash receipt',
      'single receipt',
      'receive cash',
      'payment receipt',
      'recovery receipt',
      'wasooli',
      'partial payment',
      'invoice allocation',
      'r2',
    ],
  },
  invoice_receipt: {
    subtitle: 'Enter an Invoice # to view full details, payment history, remaining balance & receive Cash/Bank payment',
    keywords: [
      'invoice wise cash receipt',
      'invoice receipt',
      'invoice payment',
      'check invoice payment',
      'invoice lookup',
      'invoice balance',
      'bank deposit',
      'wasooli',
      'r6',
    ],
  },
  cash_summary_multi: {
    subtitle: 'Multi-party recovery collection -> ONE combined voucher & ONE Cash Book debit',
    keywords: [
      'cash summary multiple',
      'cash summary',
      'multi party collection',
      'combined voucher',
      'consolidated receipt',
      'salesman collection',
      'multiple parties',
      'r3',
    ],
  },
  recovery_reports: {
    subtitle: 'Party Wise Balance, Invoice Wise (ALL/UNPAID/PAID), Overdue & 10 Analytics Reports',
    keywords: [
      'recovery reports',
      'party wise balance',
      'invoice wise balance',
      'all unpaid paid',
      'unpaid invoice',
      'paid invoice',
      'overdue report',
      'party wise summary under salesman',
      'daily salesman recovery',
      'monthly salesman recovery',
      'area wise collection',
      'city wise collection',
      'collection vs sales',
      'outstanding',
      'r4',
    ],
    categoryOverride: 'Reports',
  },
  salary_slips: {
    subtitle: 'Printable & WhatsApp-ready MR Salary Slips, allowances, incentives & deductions',
    keywords: [
      'mr salary slip',
      'salary slip',
      'payroll',
      'tankhwa',
      'medical rep salary',
      'fuel allowance',
      'mobile allowance',
      'incentive',
      'deduction',
      'advance salary',
      'r5',
    ],
  },
  ccv_new: {
    subtitle: 'Group unassigned invoices into one Consolidated Challan Voucher (CCV / Summary / DC)',
    keywords: ['new ccv', 'create ccv', 'challan', 'dc', 'delivery challan', 'invoice summary', 'c1'],
  },
  ccv_list: {
    subtitle: 'All CCV vouchers, print company-wise stock summary, edit, cancel or reopen',
    keywords: ['ccv list', 'challan list', 'dc list', 'summary list', 'c2'],
  },
  ccv_pending: {
    subtitle: 'CCVs generated or ready at warehouse awaiting handover to salesman or receiver',
    keywords: ['pending handover', 'ccv pending', 'warehouse ready', 'c3'],
  },
  ccv_handed_over: {
    subtitle: 'Completed CCV handovers with receiver name, mobile, signature/OTP & lock history',
    keywords: ['handed over', 'ccv handed over', 'receiver', 'completed ccv', 'c4'],
  },
  ccv_reports: {
    subtitle: 'CCV-wise, Salesman-wise, Area-wise, Date-wise, Pending, Receiver & Unassigned Reports',
    keywords: ['ccv reports', 'dc reports', 'summary reports', 'receiver wise', 'c5'],
    categoryOverride: 'Reports',
  },
  ccv_unassigned: {
    subtitle: 'Eligible invoices not yet assigned to any active CCV',
    keywords: ['unassigned invoices', 'pending ccv invoices', 'eligible invoices', 'c6'],
  },
  ccv_warehouse: {
    subtitle: 'Warehouse notifications queue, picking status (Received / Picking / Ready) & handover',
    keywords: ['warehouse queue', 'warehouse notifications', 'picking', 'stock picking', 'c7'],
  },
  item_ledger: {
    subtitle: 'Batch-wise Item Ledger under CCV with Expiry Date, Received, Issued, Bonus & Balance',
    keywords: [
      'item ledger',
      'ccv item ledger',
      'batch ledger',
      'expiry ledger',
      'bonus ledger',
      'stock ledger',
      'product ledger',
      'c8',
    ],
    categoryOverride: 'Reports',
  },
  distribution: {
    subtitle: 'Excel distribution upload, Lisko/Steries/Uniheb company filter & multi-angle reports',
    keywords: [
      'distribution report',
      'excel upload',
      'import excel',
      'lisko',
      'steries',
      'uniheb',
      'whatsapp pdf',
      'company sales',
      'multi angle',
      'a4',
    ],
    categoryOverride: 'Reports',
  },
  ssr: {
    subtitle: 'Sales & Stock Statement with Today Sales column and printable/WhatsApp export',
    keywords: ['ssr', 'ssr report', 'sales and stock', 'today sales', 'stock statement', 'a5'],
    categoryOverride: 'Reports',
  },
  sales_drops: {
    subtitle: 'Track unit & value drops or growth across parties, items, and companies',
    keywords: ['sales drop', 'up focus', 'drop focus', 'falling sales', 'growth', 'a6'],
    categoryOverride: 'Reports',
  },
  targets: {
    subtitle: 'Monthly & custom-period PKR sales targets per customer/pharmacy',
    keywords: ['customer target', 'party target', 'pkr target', 'target achievement', 'a7'],
    categoryOverride: 'Reports',
  },
  mr_targets: {
    subtitle: 'Assign item groups to Medical Reps, track targets & 5 PM daily closing reports',
    keywords: [
      'mr targets',
      'rep targets',
      'medical rep target',
      '5 pm report',
      'assigned groups',
      'salesman target',
      'a8',
    ],
    categoryOverride: 'Reports',
  },
  mr_sales: {
    subtitle: 'Area-wise, Party-wise, Company & Custom Date range MR Sales breakdown',
    keywords: ['mr sales', 'area sales', 'party sales', 'custom date sales', 'salesman report', 'a9'],
    categoryOverride: 'Reports',
  },
  salesman_portal: {
    subtitle: 'Separate Booker / Salesman Portal — Selected areas only: Monthly & Last Month Sales/Recovery, Party Balances, Ledger, Mobile Booking, Return & Recovery',
    keywords: ['booker portal', 'salesman portal', 'salesman', 'booker', 'area wise', 'thall', 'hangu', 'gumbat', 'doaba', 'jahangir', 'ateeq', 'monthly sales', 'last month sales', 'recovery', 'party balance', 'party ledger', 'mobile booking', 'mobile return', 's2'],
  },
  investments: {
    subtitle: 'Doctor & Pharmacy percentage investment tracking and payouts',
    keywords: ['investments', 'doctor investment', 'pharmacy investment', 'percentage', 'commission', 'v1'],
  },
  investor_portal: {
    subtitle: 'Investor profiles, profit history (kis ko kitna mila), receipts, withdrawals, intimations & 3 partner heads (Tahir Gul, Gul Rehman, Yasir Office)',
    keywords: ['investor', 'investor profile', 'profit history', 'kis ko kitna profit', 'receipt', 'withdrawal', 'intimation', 'tahir gul', 'gul rehman', 'yasir office', 'partner head', 'v2'],
  },
  cashbook: {
    subtitle: 'Daily Cash Book In/Out ledger, cash/bank entries & PDF statement',
    keywords: ['cash book', 'cashbook', 'roznamcha', 'cash in', 'cash out', 'bank book', 'a2'],
  },
  payment_out: {
    subtitle: 'Dedicated outgoing payments only (Cash / Bank Transfer / Cheque) for companies & expenses',
    keywords: ['payment out', 'cash out', 'supplier payment', 'vendor payment', 'bank payment', 'cheque', 'payout', 'outgoing', 'p2'],
  },
  banks: {
    subtitle: 'Company bank accounts master, bank balances & running bank statement ledger',
    keywords: ['banks', 'bank', 'bank account', 'bank ledger', 'bank statement', 'hbl', 'meezan', 'mcb', 'ubl', 'iban', 'cheque', 'b2'],
  },
  claims: {
    subtitle: 'Customer discount claims with 20–30 day waiting tracker, aging & company/party reports',
    keywords: ['claim', 'claims', 'customer claim', 'discount claim', 'scheme claim', 'rate difference', 'pending claim', '20 30 days', 'k1'],
  },
  claim_settlements: {
    subtitle: 'Settle pending claims via Credit Note, Cash/Bank refund, or Free Replacement Stock (updates inventory)',
    keywords: ['claim settlement', 'claim adjust', 'company stock', 'replacement stock', 'free stock', 'credit note', 'claim refund', 'k2'],
  },
  sales_offers: {
    subtitle: 'Trade schemes, multi-customer/item offers, Day/Month/Total qty capping & approval queue',
    keywords: ['sales offer', 'offer', 'offers', 'discount approval', 'bonus approval', 'trade offer', 'scheme', 'special rate', 'capping', 'monthly cap', 'daily cap', 'approval queue', 'ofr', 'o1'],
  },
  expiry_offers: {
    subtitle: 'Company mail offers strictly for selected expiry months (e.g. 04-2027, 05-2027) or batch stock',
    keywords: ['expiry offer', 'batch offer', 'expiry stock', 'short expiry', '04-2027', '05-2027', 'company mail offer', 'stock bonus', 'batch discount', 'o2'],
  },
  short_expiry: {
    subtitle: 'Automatic reminders for expired, critical (≤30d) & short-expiry stock batches with value at risk',
    keywords: ['expired', 'short expiry', 'expiry alert', 'expiry reminder', 'near expiry', 'expire stock', 'expiring soon', 'batch expiry', 'return claim', 'o3'],
  },
  license_alerts: {
    subtitle: 'Track customer Drug License & Form-9 expiry dates with automatic billing warnings',
    keywords: ['drug license', 'license expiry', 'form 9', 'form9', 'pharmacy license', 'renewal alert', 'license alert', 'l2'],
  },
  reorder_planner: {
    subtitle: 'Auto purchase order suggestions from sales speed, stock cover days & dead stock detection',
    keywords: ['reorder', 'auto reorder', 'purchase plan', 'purchase planning', 'out of stock', 'stock cover', 'dead stock', 'fast moving', 'p3'],
  },
  returns_hub: {
    subtitle: 'Mobile/PC sales return pickup (pending) -> Warehouse/Admin verify & auto-adjust into ERP stock & credit note',
    keywords: ['sales return', 'return pickup', 'pending return', 'warehouse verify', 'expiry return', 'credit note', 'srn', 'damaged', 'k3'],
  },
  transfer_out: {
    subtitle: 'Company Return / Transfer Out (PRN) — send expired, damaged or excess stock back to company',
    keywords: ['transfer out', 'company return', 'purchase return', 'prn', 'debit note', 'stock return', 'k4'],
  },
  pdc_tracker: {
    subtitle: 'Post-dated cheques received & issued with clearing alerts and bounce tracking',
    keywords: ['pdc', 'cheque', 'post dated cheque', 'clearing date', 'bounced cheque', 'bank deposit', 'b3'],
  },
  aging_profit: {
    subtitle: '30/60/90+ day overdue recovery aging with WhatsApp reminders & Area/Booker profitability',
    keywords: ['aging', 'overdue', '30 60 90', 'recovery reminder', 'whatsapp reminder', 'route profit', 'area profit', 'booker profit', 'r7'],
  },
  compliance_log: {
    subtitle: 'Cold-chain fridge temperature log (2–8°C alert) & narcotics/controlled drug register',
    keywords: ['cold chain', 'fridge temp', 'temperature', 'vaccine', 'narcotics', 'controlled drug', 'compliance', 't3'],
  },
  batch_recall: {
    subtitle: 'DRAP / company batch recall & quarantine hold with billing block and affected pharmacy trace',
    keywords: ['batch recall', 'recall', 'quarantine', 'drap', 'block batch', 'quality hold', 'trace pharmacy', 'q3'],
  },
  damage_stock: {
    subtitle: 'Quarantine damaged items (excluded from Sales Invoices) and process Damage Transfer Out / PRN / Disposal',
    keywords: ['damage', 'damaged stock', 'damage transfer', 'transfer out', 'breakage', 'leakage', 'quarantine', 'd2'],
  },
  profit: {
    subtitle: 'Profit & Loss calculator including Bonus Net Cost, Doctor % & net margin',
    keywords: ['profit and loss', 'profit', 'loss', 'p&l', 'munafa', 'bonus net cost', 'margin', 'l1'],
    categoryOverride: 'Reports',
  },
  items: {
    subtitle: 'Manage Master Item List, Companies, Item Groups, MRP, TP, Cost & Net Rates',
    keywords: [
      'item list',
      'items',
      'products',
      'item groups',
      'add company',
      'mrp',
      'tp rate',
      'cost price',
      'net rate',
      'item rate',
      'i1',
    ],
  },
  booker: {
    subtitle: 'Mobile field order booking, rep targets & 9 AM / 5 PM biometric CP Hazri',
    keywords: ['mobile booker', 'booker', 'field order', 'order booking', 'hazri', 'attendance', 'cp', 'a3'],
  },
  tracking: {
    subtitle: 'Live GPS map, device telemetry & field attendance sheet',
    keywords: ['tracking', 'live map', 'gps', 'location', 'attendance sheet', 'field map', 't1'],
  },
  inventory: {
    subtitle: 'Warehouse stock, SKU batches, stock levels & valuation',
    keywords: ['inventory', 'stock', 'warehouse', 'sku', 'batch', 'expiry', 'i2'],
  },
  procurement: {
    subtitle: 'Purchases, Auto GRN, Company Inv Tracking, WHT 236G, Sales Tax, Carton Adj & Company Ledger',
    keywords: ['procurement', 'purchase', 'purchase order', 'grn', 'company invoice', 'wht', '236g', 'sales tax', 'gst', 'carton adjustment', 'remarks', 'vendor', 'supplier', 'vendor ledger', 'supplier ledger', 'payable', 'vendor statement', 'ledger report', 'po', 'p1'],
  },
  finance: {
    subtitle: 'Operating expenses & financial transactions',
    keywords: ['finance', 'expenses', 'kharcha', 'expense entry', 'e1'],
  },
  pdc_register: {
    subtitle: 'Post-Dated Cheques received & issued, maturity alerts, deposits, clearances & bounces',
    keywords: ['pdc', 'cheque', 'cheques', 'post dated cheque', 'bounced', 'deposit', 'clearing', 'q1'],
  },
  deep_accounting: {
    subtitle: 'Chart of Accounts, Journal Vouchers (JV), Trial Balance, Fixed Assets, Partner Capital & Expense Budgets',
    keywords: ['chart of accounts', 'coa', 'journal voucher', 'jv', 'trial balance', 'fixed assets', 'depreciation', 'partner capital', 'drawings', 'expense budget', 'approval', 'q2'],
  },
  hr_payroll_suite: {
    subtitle: 'Staff Advance Salary/Loans, Leave/Overtime/Holidays & Tiered Commission Engine',
    keywords: ['advance salary', 'loan', 'installment', 'leave', 'overtime', 'holiday', 'incentive', 'commission', 'slab', 'h1'],
  },
  employee_joining: {
    subtitle: 'Employee Joining Form with 2 Guarantor (Zamanatdar) sign & stamp A4 print/PDF and signed copy photo upload',
    keywords: ['joining form', 'employee joining', 'guarantor', 'zamanatdar', 'garrter', '2 guarantor', 'sign stamp', 'upload photo', 'hr', 'h2'],
  },
  fleet_compliance: {
    subtitle: 'Vehicle fuel & mileage expenses, Distributor Certificates & Narcotics/Controlled Drug Register',
    keywords: ['fleet', 'van', 'fuel', 'mileage', 'vehicle expense', 'distributor certificate', 'license expiry', 'narcotics', 'controlled drug', 'g1'],
  },
  followup_claims_sla: {
    subtitle: 'Payment follow-up calls, promised dates, WhatsApp reminders & Company Claim SLA aging',
    keywords: ['follow up', 'payment reminder', 'promise date', 'broken promise', 'claim sla', 'escalation', 'aging', 'n1'],
  },
  smart_analytics: {
    subtitle: 'Demand & Stock-Out Forecast, Silent Parties/Churn, Cross-Sell Gaps, Margin Leakage & Custom Report Builder',
    keywords: ['forecast', 'stock out', 'reorder', 'silent party', 'churn', 'cross sell', 'gap analysis', 'margin leakage', 'custom report', 'report builder', 'pdf', 'excel', 'z1'],
    categoryOverride: 'Reports',
  },
  team: {
    subtitle: 'Manage staff users, roles, module access & Medical Reps / Salesmen directory',
    keywords: [
      'team',
      'access control',
      'users',
      'staff',
      'roles',
      'permissions',
      'add salesman',
      'sales rep',
      'medical rep',
      'u1',
    ],
  },
  audit: {
    subtitle: 'Security audit trail & historical action logs across all modules',
    keywords: ['audit', 'audit trail', 'activity log', 'history', 'u2'],
  },
  backup: {
    subtitle: '30-minute auto-backup, manual JSON/Excel backup, restore & offline server sync',
    keywords: [
      'backup',
      'restore',
      'recovery',
      'offline cache',
      'export json',
      'export excel',
      'auto backup',
      'b1',
    ],
  },
  settings: {
    subtitle: 'Organization profile, custom domain, currency, tax, companies, item groups & preferences',
    keywords: ['settings', 'organization', 'company profile', 'custom domain', 'domain', 'url', 'website', 'hosting', 'dns', 'currency', 'tax rate', 'preferences', 's1'],
  },
  dashboard: {
    subtitle: 'Executive KPI summary, sales trends, receivables & quick financial snapshot',
    keywords: ['dashboard', 'overview', 'home', 'executive', 'summary', 'kpi', 'd1'],
    categoryOverride: 'Reports',
  },
};

const QUICK_FEATURE_ACTIONS: Array<{
  id: string;
  title: string;
  subtitle: string;
  category: FeatureSearchCategory;
  moduleId?: ModuleId;
  actionId?: SearchQuickActionId;
  keywords: string[];
}> = [
  {
    id: 'action:new_invoice',
    title: 'Create New Sale Invoice',
    subtitle: 'Jump straight to Sales & open the New Distribution TP Invoice form (Salesman required)',
    category: 'Quick Actions',
    moduleId: 'sales',
    actionId: 'new_invoice',
    keywords: [
      'new sale invoice',
      'create sale invoice',
      'create invoice',
      'new invoice',
      'make bill',
      'sale invoice',
      'add invoice',
    ],
  },
  {
    id: 'action:invoice_balance_report',
    title: 'Invoice Wise Balance Report (ALL / UNPAID / PAID)',
    subtitle: 'Track paid vs unpaid invoices (Rs. 1 balance = UNPAID), due dates & overdue days',
    category: 'Reports',
    moduleId: 'recovery_reports',
    keywords: ['invoice wise balance', 'unpaid invoices', 'paid invoices', 'overdue invoices', 'invoice balance'],
  },
  {
    id: 'action:party_wise_balance',
    title: 'Party Wise Balance Report',
    subtitle: 'Multi-select Area, City, Region, Party & Salesman outstanding balances',
    category: 'Reports',
    moduleId: 'recovery_reports',
    keywords: ['party wise balance', 'party outstanding', 'area wise balance', 'city wise balance'],
  },
  {
    id: 'action:party_summary_salesman',
    title: 'Party Wise Balance Summary Under Salesman',
    subtitle: 'Total sales, received, outstanding & overdue grouped by Salesman, Area or City',
    category: 'Reports',
    moduleId: 'recovery_reports',
    keywords: ['party wise balance summary under salesman', 'salesman summary', 'salesman outstanding'],
  },
  {
    id: 'action:party_ledger_salesman',
    title: 'Party Balance Ledger Under Salesman',
    subtitle: 'View only invoices & balances owned by a selected Salesman',
    category: 'Menus',
    moduleId: 'party_ledger',
    keywords: ['party balance ledger under salesman', 'salesman ledger', 'gul taj ledger'],
  },
  {
    id: 'action:open_shortcuts',
    title: 'Menu Short Keys Manager',
    subtitle: 'View or customize short keys (A1, R1–R5, F for Search Engine)',
    category: 'Quick Actions',
    actionId: 'open_shortcuts',
    keywords: ['short keys', 'shortcuts', 'hotkeys', 'keyboard', 'a1', 'key bindings'],
  },
  {
    id: 'action:open_updates',
    title: 'Software Updates & Version History',
    subtitle: 'Check for updates, view release notes, build info & pre-update backups',
    category: 'Quick Actions',
    actionId: 'open_updates',
    keywords: ['software update', 'check updates', 'version', 'release notes', 'build', 'rev'],
  },
];

function scoreTextMatch(
  query: string,
  tokens: string[],
  title: string,
  subtitle: string,
  keywords: string[],
  shortKey?: string
): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const tLow = title.toLowerCase();
  const sLow = subtitle.toLowerCase();
  const kLow = keywords.map((k) => k.toLowerCase());
  const skLow = (shortKey || '').toLowerCase();

  if (skLow && skLow === q) return 1400;
  if (tLow === q) return 1300;
  if (kLow.some((k) => k === q)) return 1200;
  if (tLow.startsWith(q)) return 1050;
  if (kLow.some((k) => k.startsWith(q))) return 950;
  if (tLow.includes(q)) return 860;
  if (kLow.some((k) => k.includes(q))) return 780;
  if (sLow.includes(q)) return 640;

  // Multi-word / partial token matching ("sale invoice" -> matches "Sales & Invoices" + keywords)
  const hay = `${tLow} ${sLow} ${kLow.join(' ')} ${skLow}`;
  let matchedTokens = 0;
  let score = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) {
      matchedTokens += 1;
      if (tLow.includes(tok)) score += 160;
      else if (kLow.some((k) => k.includes(tok))) score += 120;
      else score += 70;
    }
  }
  if (tokens.length > 0 && matchedTokens === tokens.length) {
    return 480 + score;
  }
  if (matchedTokens > 0 && tokens.length > 1) {
    return matchedTokens * 80;
  }
  return 0;
}

export function buildFeatureSearchResults(params: {
  query: string;
  role: UserRole;
  customModules?: ModuleId[];
  shortcutMap: Record<ModuleId, string>;
  customers?: Customer[];
  invoices?: Invoice[];
  salesReps?: SalesRep[];
  products?: Product[];
  vendors?: Vendor[];
  distributionSales?: DistributionSale[];
  ccvs?: CCVDocument[];
  maxResults?: number;
}): ScoredSearchResult[] {
  const {
    query,
    role,
    customModules,
    shortcutMap,
    customers = [],
    invoices = [],
    salesReps = [],
    products = [],
    vendors = [],
    distributionSales = [],
    ccvs = [],
    maxResults = 24,
  } = params;

  const q = query.trim().toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);

  const staticCandidates: FeatureSearchItem[] = [];

  for (const mod of ALL_MODULES_META) {
    if (!canAccessModule(role, mod.id, customModules)) continue;
    const rich = MODULE_RICH_META[mod.id];
    const shortKey = shortcutMap[mod.id];
    staticCandidates.push({
      id: `mod:${mod.id}`,
      title: mod.label,
      subtitle: rich?.subtitle || mod.category,
      category: rich?.categoryOverride || 'Menus',
      moduleId: mod.id,
      shortKey,
      keywords: [mod.id, mod.label, mod.category, ...(rich?.keywords || [])],
      badgeText: shortKey,
    });
  }

  for (const act of QUICK_FEATURE_ACTIONS) {
    if (act.moduleId && !canAccessModule(role, act.moduleId, customModules)) continue;
    staticCandidates.push({
      id: act.id,
      title: act.title,
      subtitle: act.subtitle,
      category: act.category,
      moduleId: act.moduleId,
      actionId: act.actionId,
      shortKey: act.moduleId ? shortcutMap[act.moduleId] : undefined,
      keywords: act.keywords,
    });
  }

  const scored: ScoredSearchResult[] = [];

  if (!q) {
    // Popular quick-jump defaults when opening search engine
    const priorityOrder: string[] = [
      'mod:sales',
      'action:new_invoice',
      'mod:party_ledger',
      'mod:cash_receipt',
      'mod:invoice_receipt',
      'mod:cash_summary_multi',
      'mod:recovery_reports',
      'mod:salary_slips',
      'mod:distribution',
      'mod:items',
      'mod:cashbook',
      'mod:payment_out',
      'mod:banks',
      'mod:claims',
      'mod:claim_settlements',
      'mod:sales_offers',
      'mod:expiry_offers',
      'mod:short_expiry',
      'mod:license_alerts',
      'mod:reorder_planner',
      'mod:returns_hub',
      'mod:pdc_tracker',
      'mod:aging_profit',
      'mod:compliance_log',
      'mod:batch_recall',
      'mod:damage_stock',
      'mod:procurement',
      'mod:mr_targets',
      'mod:backup',
    ];
    const byId = new Map(staticCandidates.map((c) => [c.id, c]));
    for (const id of priorityOrder) {
      const hit = byId.get(id);
      if (hit) scored.push({ item: hit, score: 1000 });
    }
    for (const c of staticCandidates) {
      if (!priorityOrder.includes(c.id)) scored.push({ item: c, score: 500 });
    }
    return scored.slice(0, maxResults);
  }

  for (const item of staticCandidates) {
    const score = scoreTextMatch(q, tokens, item.title, item.subtitle, item.keywords, item.shortKey);
    if (score > 0) {
      scored.push({ item, score: score + 250 }); // Bias menus/features above individual rows
    }
  }

  // Live ERP Data Record Search when query >= 2 chars ("search engine mai sub kuch search")
  if (q.length >= 2) {
    const canSeeSales = canAccessModule(role, 'sales', customModules);
    const canSeeLedger = canAccessModule(role, 'party_ledger', customModules);
    const canSeeRecovery = canAccessModule(role, 'recovery_reports', customModules);
    const canSeeItems = canAccessModule(role, 'items', customModules);
    const canSeeTeam = canAccessModule(role, 'team', customModules);
    const canSeeMrTargets = canAccessModule(role, 'mr_targets', customModules);

    // 1. Invoices
    if (canSeeSales || canSeeRecovery) {
      const targetMod: ModuleId = canSeeSales ? 'sales' : 'recovery_reports';
      let count = 0;
      for (const inv of invoices) {
        if (count >= 5) break;
        const hay = `${inv.invoiceNumber} ${inv.customerName} ${inv.settlementPartyName || ''} ${inv.salesmanName || ''}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          count += 1;
          scored.push({
            item: {
              id: `rec:inv:${inv.id}`,
              title: `Invoice #${inv.invoiceNumber} — ${inv.settlementPartyName || inv.customerName}`,
              subtitle: `Salesman: ${inv.salesmanName || 'Unassigned'} · ${inv.issueDate} · ${inv.status.toUpperCase()}`,
              category: 'Live Records',
              moduleId: targetMod,
              keywords: [inv.invoiceNumber, inv.customerName],
              badgeText: `PKR ${Math.round(inv.totalAmount).toLocaleString('en-US')}`,
            },
            score: inv.invoiceNumber.toLowerCase() === q ? 920 : 280,
          });
        }
      }
    }

    // 2. Customers / Parties
    if (canSeeLedger || canSeeSales) {
      const targetMod: ModuleId = canSeeLedger ? 'party_ledger' : 'sales';
      const seenParty = new Set<string>();
      let count = 0;
      for (const c of customers) {
        if (count >= 5) break;
        const hay = `${c.custCode || ''} ${c.company} ${c.name} ${c.settlementPartyName || ''} ${c.address || ''}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          seenParty.add((c.custCode || c.company).toLowerCase());
          count += 1;
          scored.push({
            item: {
              id: `rec:cust:${c.id}`,
              title: `Party: ${c.custCode ? `${c.custCode}-` : ''}${c.company}`,
              subtitle:
                c.accountOn === 'fake' && c.settlementPartyName
                  ? `Dual Account -> Settlement: ${c.settlementPartyName} · Open in Party Ledger`
                  : `${c.address || c.custType || 'Customer'} · Open in ${canSeeLedger ? 'Party Ledger' : 'Sales'}`,
              category: 'Live Records',
              moduleId: targetMod,
              keywords: [c.company, c.custCode || ''],
              badgeText: c.accountOn === 'fake' ? 'Dual' : 'Party',
            },
            score: 260,
          });
        }
      }
      if (count < 5 && distributionSales.length > 0) {
        for (const s of distributionSales) {
          if (count >= 5) break;
          const key = (s.custCode || s.custName || '').trim().toLowerCase();
          if (!key || seenParty.has(key)) continue;
          const hay = `${s.custCode} ${s.custName} ${s.custAdd1 || ''} ${s.custAdd2 || ''}`.toLowerCase();
          if (tokens.every((t) => hay.includes(t))) {
            seenParty.add(key);
            count += 1;
            scored.push({
              item: {
                id: `rec:distcust:${key}`,
                title: `Party: ${s.custCode ? `${s.custCode}-` : ''}${s.custName}`,
                subtitle: `${[s.custAdd1, s.custAdd2].filter(Boolean).join(', ') || 'Distribution Party'} · Open in Party Ledger`,
                category: 'Live Records',
                moduleId: targetMod,
                keywords: [s.custName, s.custCode],
                badgeText: 'Party',
              },
              score: 230,
            });
          }
        }
      }
    }

    // 3. Salesmen / Medical Reps
    if (canSeeLedger || canSeeMrTargets || canSeeTeam) {
      const targetMod: ModuleId = canSeeLedger ? 'party_ledger' : canSeeMrTargets ? 'mr_targets' : 'team';
      let count = 0;
      for (const r of salesReps) {
        if (count >= 4) break;
        const companiesLabel = (r.companies || []).join(', ');
        const areasLabel = (r.areas || []).join(', ');
        const hay = `${r.repCode} ${r.repName} ${companiesLabel} ${areasLabel}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          count += 1;
          scored.push({
            item: {
              id: `rec:rep:${r.id}`,
              title: `Salesman / MR: ${r.repName} (${r.repCode})`,
              subtitle: `${companiesLabel || 'All Companies'} · ${areasLabel || 'Field'} · Open Salesman Ledger & Targets`,
              category: 'Live Records',
              moduleId: targetMod,
              keywords: [r.repName, r.repCode],
              badgeText: r.status === 'active' ? 'MR' : 'Inactive',
            },
            score: 270,
          });
        }
      }
    }

    // 4. Items / Products
    if (canSeeItems) {
      let count = 0;
      for (const p of products) {
        if (count >= 5) break;
        const hay = `${p.sku} ${p.name} ${p.category || ''}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          count += 1;
          scored.push({
            item: {
              id: `rec:prod:${p.id}`,
              title: `Item: ${p.name} (${p.sku})`,
              subtitle: `${p.category || 'Catalog'} · TP: Rs. ${p.unitPrice} · MRP: Rs. ${p.mrp || 0}`,
              category: 'Live Records',
              moduleId: 'items',
              keywords: [p.name, p.sku],
              badgeText: p.category || 'Item',
            },
            score: 240,
          });
        }
      }
    }
    // 5. Vendors / Suppliers
    const canSeeProcurement = canAccessModule(role, 'procurement', customModules);
    const canSeePayOut = canAccessModule(role, 'payment_out', customModules);
    if ((canSeeProcurement || canSeePayOut) && vendors.length > 0) {
      const targetMod: ModuleId = canSeeProcurement ? 'procurement' : 'payment_out';
      let count = 0;
      for (const v of vendors) {
        if (count >= 6) break;
        const hay = `${v.company} ${v.name} ${v.phone || ''} ${v.email || ''} ${v.category || ''}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          count += 1;
          scored.push({
            item: {
              id: `rec:vendor:${v.id}`,
              title: `Company: ${v.company}${v.name && v.name !== v.company ? ` (${v.name})` : ''}`,
              subtitle: `${v.category || 'Supplier'}${v.phone ? ` · ${v.phone}` : ''} · Open Purchases, Company Ledger & Payment Out`,
              category: 'Live Records',
              moduleId: targetMod,
              keywords: [v.company, v.name, 'company', 'vendor', 'supplier'],
              badgeText: v.status === 'active' ? 'Company' : 'Inactive',
            },
            score: v.company.toLowerCase() === q ? 930 : 300,
          });
        }
      }
    }

    // 6. CCV Vouchers
    if (canAccessModule(role, 'ccv_list', customModules) && ccvs.length > 0) {
      let count = 0;
      for (const ccv of ccvs) {
        if (count >= 4) break;
        const hay = `${ccv.ccvNumber} ${ccv.area} ${ccv.salesmanName} ${ccv.handover?.receiverName || ''} ${ccv.status}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          count += 1;
          scored.push({
            item: {
              id: `rec:ccv:${ccv.id}`,
              title: `${ccv.ccvNumber} — ${ccv.area || 'All Areas'} (${ccv.salesmanName || 'Unassigned'})`,
              subtitle: `${ccv.invoiceCount} inv · ${ccv.status}${ccv.handover?.receiverName ? ` · Receiver: ${ccv.handover.receiverName}` : ''}`,
              category: 'Live Records',
              moduleId: 'ccv_list',
              keywords: [ccv.ccvNumber, ccv.area, ccv.salesmanName],
              badgeText: ccv.status,
            },
            score: ccv.ccvNumber.toLowerCase() === q ? 940 : 285,
          });
        }
      }
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, maxResults);
}
