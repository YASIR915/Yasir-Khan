export type PdcDirection = 'received' | 'issued';
export type PdcStatus = 'pending' | 'deposited' | 'cleared' | 'bounced';

export interface PdcChequeRecord {
  id: string;
  direction: PdcDirection;
  chequeNumber: string;
  bankName: string;
  partyName: string;
  amount: number;
  chequeDate: string; // YYYY-MM-DD (maturity / post-date)
  receivedDate: string;
  depositedDate?: string;
  clearedDate?: string;
  bounceReason?: string;
  bouncePenalty?: number;
  referenceInvoice?: string;
  status: PdcStatus;
  notes?: string;
  createdAt: string;
}

export type CoaAccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface CoaAccount {
  id: string;
  code: string;
  name: string;
  type: CoaAccountType;
  openingBalance: number;
  isActive: boolean;
}

export interface JournalVoucherLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalVoucher {
  id: string;
  voucherNumber: string;
  date: string;
  narration: string;
  lines: JournalVoucherLine[];
  totalDebit: number;
  totalCredit: number;
  createdBy: string;
  createdAt: string;
}

export interface FixedAssetRecord {
  id: string;
  assetCode: string;
  name: string;
  category: string;
  purchaseDate: string;
  purchaseCost: number;
  salvageValue: number;
  usefulLifeYears: number;
  warrantyExpiry?: string;
  location?: string;
  status: 'active' | 'disposed';
  notes?: string;
}

export interface PartnerAccount {
  id: string;
  name: string;
  roleTitle: string;
  profitSharePct: number;
  phone?: string;
}

export type PartnerTxnType = 'capital_in' | 'drawing_out' | 'profit_share';

export interface PartnerLedgerTxn {
  id: string;
  partnerId: string;
  partnerName: string;
  date: string;
  type: PartnerTxnType;
  amount: number;
  notes?: string;
  createdAt: string;
}

export interface ExpenseBudgetLimit {
  id: string;
  category: string;
  monthlyLimit: number;
  requiresApprovalAbove: number;
}

export interface ExpenseApprovalRecord {
  expenseId: string;
  status: 'approved' | 'rejected' | 'pending';
  reviewedBy?: string;
  reviewedAt?: string;
  note?: string;
}

export interface StaffLoanRecord {
  id: string;
  staffName: string;
  roleTitle: string;
  type: 'advance' | 'loan';
  principalAmount: number;
  monthlyInstallment: number;
  issuedDate: string;
  repaidAmount: number;
  status: 'active' | 'settled';
  installments: Array<{
    id: string;
    date: string;
    amount: number;
    note?: string;
  }>;
  notes?: string;
}

export interface LeaveRecord {
  id: string;
  staffName: string;
  leaveType: 'annual' | 'sick' | 'casual' | 'unpaid';
  startDate: string;
  endDate: string;
  days: number;
  reason?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface OvertimeRecord {
  id: string;
  staffName: string;
  date: string;
  hours: number;
  ratePerHour: number;
  totalAmount: number;
  note?: string;
  status: 'pending' | 'approved';
}

export interface HolidayRecord {
  id: string;
  title: string;
  date: string;
  category: 'national' | 'religious' | 'company';
}

export interface IncentiveRule {
  id: string;
  name: string;
  metric: 'sales_value' | 'recovery_value';
  companyFilter?: string;
  minThreshold: number;
  ratePct: number;
  flatBonus: number;
  isActive: boolean;
}

export interface FleetVehicle {
  id: string;
  plateNumber: string;
  modelName: string;
  vehicleType: 'van' | 'bike' | 'car' | 'loader';
  assignedDriver: string;
  status: 'active' | 'maintenance';
}

export interface FleetExpenseLog {
  id: string;
  vehicleId: string;
  plateNumber: string;
  date: string;
  category: 'fuel' | 'oil_change' | 'tyre' | 'repair' | 'toll' | 'insurance';
  odometerKm: number;
  liters?: number;
  amount: number;
  vendor?: string;
  note?: string;
}

export interface DistributorCertificate {
  id: string;
  companyName: string;
  certificateType: 'distribution_agreement' | 'drug_license' | 'warranty_letter' | 'tax_exemption';
  referenceNo: string;
  issuedDate: string;
  expiryDate: string;
  contactPerson?: string;
  contactPhone?: string;
  renewalReminderDays: number;
  notes?: string;
}

export interface NarcoticRegisterEntry {
  id: string;
  date: string;
  productName: string;
  batchNo: string;
  expiryDate?: string;
  entryType: 'purchase_in' | 'sale_out' | 'return_in' | 'adjustment';
  qtyUnits: number;
  partyOrSupplier: string;
  licenseNumber: string;
  prescribingDoctorOrRef?: string;
  invoiceRef?: string;
  remarks?: string;
  createdAt: string;
}

export interface PaymentFollowUpRecord {
  id: string;
  partyName: string;
  phone?: string;
  salesmanName?: string;
  callDate: string;
  promisedDate: string;
  promisedAmount: number;
  outcome: 'promised' | 'callback' | 'dispute' | 'paid' | 'broken';
  notes?: string;
  createdAt: string;
}

export interface ClaimSlaTrackingNote {
  id: string;
  claimId: string;
  date: string;
  contactPerson: string;
  escalationLevel: 'normal' | 'escalated' | 'critical';
  note: string;
}

export interface SavedReportTemplate {
  id: string;
  name: string;
  dataset: 'distribution_sales' | 'invoices' | 'stock_batches' | 'customers' | 'expenses' | 'claims' | 'pdcs';
  selectedColumns: string[];
  companyFilter?: string;
  dateFrom?: string;
  dateTo?: string;
  createdAt: string;
}

export type InvestorPartnerHeadId = 'tahir_gul' | 'gul_rehman' | 'yasir_office';

export const INVESTOR_PARTNER_HEADS: ReadonlyArray<{
  id: InvestorPartnerHeadId;
  label: string;
  shortLabel: string;
  accentClass: string;
  badgeClass: string;
}> = [
  {
    id: 'tahir_gul',
    label: 'Tahir Gul',
    shortLabel: 'Tahir Gul',
    accentClass: 'border-blue-200 bg-blue-50/60',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  {
    id: 'gul_rehman',
    label: 'Gul Rehman',
    shortLabel: 'Gul Rehman',
    accentClass: 'border-emerald-200 bg-emerald-50/60',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  {
    id: 'yasir_office',
    label: 'Yasir Office',
    shortLabel: 'Yasir Office',
    accentClass: 'border-slate-300 bg-slate-50',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
];

export type InvestorStatus = 'active' | 'inactive';
export type InvestorEntryType = 'receipt' | 'profit' | 'withdrawal' | 'intimation';
export type InvestorPaymentMode = 'cash' | 'bank_transfer' | 'cheque' | 'online';
export type InvestorProfitPayoutType = 'paid_out' | 'reinvested';
export type WithdrawalIntimationStatus = 'pending' | 'approved' | 'paid' | 'cancelled';

export interface InvestorProfile {
  id: string;
  orgId?: string;
  investorCode: string;
  fullName: string;
  guardianName?: string;
  cnic?: string;
  phone?: string;
  email?: string;
  address?: string;
  partnerHead: InvestorPartnerHeadId;
  profitRatePct: number;
  profitFrequency: 'monthly' | 'quarterly' | 'on_settlement' | 'custom';
  bankName?: string;
  bankAccountNo?: string;
  bankAccountTitle?: string;
  openingBalance: number;
  joiningDate: string; // YYYY-MM-DD
  status: InvestorStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvestorLedgerEntry {
  id: string;
  orgId?: string;
  voucherNo: string;
  investorId: string;
  investorName: string;
  investorCode: string;
  entryType: InvestorEntryType;
  partnerHead: InvestorPartnerHeadId;
  date: string; // YYYY-MM-DD
  amount: number;
  // Optional payment/receipt details
  paymentMode?: InvestorPaymentMode;
  bankOrRef?: string;
  // Profit-specific metadata
  profitMonth?: string; // YYYY-MM
  profitRatePct?: number;
  payoutType?: InvestorProfitPayoutType;
  // Intimation-specific metadata
  expectedDate?: string; // YYYY-MM-DD
  intimationStatus?: WithdrawalIntimationStatus;
  linkedWithdrawalId?: string;
  linkedIntimationId?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type JoiningFormStatus =
  | 'draft'
  | 'printed'
  | 'signed_uploaded'
  | 'verified'
  | 'rejected';

export type JoiningAttachmentSlot =
  | 'signed_form_page1'
  | 'signed_form_page2'
  | 'employee_photo'
  | 'employee_cnic'
  | 'guarantor1_cnic'
  | 'guarantor2_cnic';

export interface JoiningAttachmentRef {
  slot: JoiningAttachmentSlot;
  fileId: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  inlineFallback?: string;
}

export interface GuarantorInfo {
  fullName: string;
  fatherName?: string;
  cnic: string;
  phone: string;
  relation: string;
  occupation?: string;
  address: string;
  guaranteeNote?: string;
}

export interface EmployeeJoiningForm {
  id: string;
  formNo: string;
  linkedSalesmanId?: string;
  linkedRepId?: string;
  employeeCode?: string;
  fullName: string;
  fatherName: string;
  cnic: string;
  dateOfBirth?: string;
  phone: string;
  emergencyContactName?: string;
  emergencyPhone?: string;
  email?: string;
  city?: string;
  currentAddress: string;
  permanentAddress?: string;
  designation: string;
  department?: string;
  assignedArea?: string;
  joiningDate: string; // YYYY-MM-DD
  basicSalary: number;
  fuelAllowance?: number;
  mobileAllowance?: number;
  probationMonths?: number;
  guarantor1: GuarantorInfo;
  guarantor2: GuarantorInfo;
  declarationNote?: string;
  status: JoiningFormStatus;
  printedCount: number;
  lastPrintedAt?: string;
  attachments: Partial<Record<JoiningAttachmentSlot, JoiningAttachmentRef>>;
  verifiedBy?: string;
  verifiedAt?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ErpExtensionsState {
  pdcs: PdcChequeRecord[];
  coaAccounts: CoaAccount[];
  journalVouchers: JournalVoucher[];
  fixedAssets: FixedAssetRecord[];
  partners: PartnerAccount[];
  partnerTxns: PartnerLedgerTxn[];
  investorProfiles?: InvestorProfile[];
  investorEntries?: InvestorLedgerEntry[];
  employeeJoiningForms?: EmployeeJoiningForm[];
  expenseBudgets: ExpenseBudgetLimit[];
  expenseApprovals: Record<string, ExpenseApprovalRecord>;
  staffLoans: StaffLoanRecord[];
  leaves: LeaveRecord[];
  overtimeLogs: OvertimeRecord[];
  holidays: HolidayRecord[];
  incentiveRules: IncentiveRule[];
  vehicles: FleetVehicle[];
  fleetLogs: FleetExpenseLog[];
  certificates: DistributorCertificate[];
  narcoticsLog: NarcoticRegisterEntry[];
  followUps: PaymentFollowUpRecord[];
  claimSlaNotes: ClaimSlaTrackingNote[];
  reportTemplates: SavedReportTemplate[];
  updatedAt?: string;
}
