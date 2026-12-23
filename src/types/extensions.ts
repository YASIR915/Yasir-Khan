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

export interface ErpExtensionsState {
  pdcs: PdcChequeRecord[];
  coaAccounts: CoaAccount[];
  journalVouchers: JournalVoucher[];
  fixedAssets: FixedAssetRecord[];
  partners: PartnerAccount[];
  partnerTxns: PartnerLedgerTxn[];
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
