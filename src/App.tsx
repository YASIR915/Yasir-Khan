import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  BellRing,
  CheckCircle2,
  Clock,
  Fingerprint,
  KeyRound,
  Keyboard,
  Lock,
  Menu,
  RefreshCw,
  Search,
  ShieldOff,
  LogOut,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { WhatsAppShareProvider } from './context/WhatsAppShareContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar } from './components/Sidebar';
import { fetchAvailabilities } from './lib/availabilityService';
import type { AvailabilityDocument } from './types/erp';
import { MRScreenshotGuard } from './components/MRScreenshotGuard';
import { PWAInstallButton, OfflineIndicator } from './components/PWAInstallButton';
import { UpdateCenterModal } from './components/UpdateCenterModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { FeatureSearchModal } from './components/FeatureSearchModal';
import {
  FEATURE_SEARCH_SHORTCUT,
  getEffectiveShortcutMap,
  normalizeShortcutCode,
} from './lib/shortcuts';
import { SearchQuickActionId } from './lib/featureSearchIndex';
import { useOnlineStatus } from './lib/usePWAInstall';
import { updateManager, useUpdateManager } from './lib/updateManager';
import {
  APP_BUILD_DATE,
  APP_BUILD_NUMBER,
  resolveBrandIdentity,
} from './lib/version';
import { DashboardView } from './components/modules/DashboardView';
import { DistributionReportsView } from './components/modules/DistributionReportsView';
import { SSRReportView } from './components/modules/SSRReportView';
import { SalesDropsFocusView } from './components/modules/SalesDropsFocusView';
import { TargetsView } from './components/modules/TargetsView';
import { MRTargetsView } from './components/modules/MRTargetsView';
import { MRSalesView } from './components/modules/MRSalesView';
import { InvestmentsView } from './components/modules/InvestmentsView';
import { InvestorPortalView } from './components/modules/InvestorPortalView';
import { CashBookView } from './components/modules/CashBookView';
import { PaymentOutView } from './components/modules/PaymentOutView';
import { BanksView } from './components/modules/BanksView';
import { ProfitView } from './components/modules/ProfitView';
import { ItemListView } from './components/modules/ItemListView';
import { SalesView } from './components/modules/SalesView';
import { TaxRegisterView } from './components/modules/TaxRegisterView';
import { MobileBookerView } from './components/modules/MobileBookerView';
import { FieldTrackingView } from './components/modules/FieldTrackingView';
import { WorkplaceGeofenceView } from './components/modules/WorkplaceGeofenceView';
import { InventoryView } from './components/modules/InventoryView';
import { ProcurementView } from './components/modules/ProcurementView';
import { FinanceView } from './components/modules/FinanceView';
import { TeamAccessView } from './components/modules/TeamAccessView';
import { AuditTrailView, OrgSettingsView } from './components/modules/AuditSettingsView';
import { BackupCenterView } from './components/modules/BackupCenterView';
import { PartyLedgerView } from './components/modules/PartyLedgerView';
import { CashReceiptSingleView } from './components/modules/CashReceiptSingleView';
import { InvoiceCashReceiptView } from './components/modules/InvoiceCashReceiptView';
import { CashSummaryMultipleView } from './components/modules/CashSummaryMultipleView';
import { RecoveryReportsView } from './components/modules/RecoveryReportsView';
import { MRSalarySlipView } from './components/modules/MRSalarySlipView';
import { CCVModuleView } from './components/modules/CCVModuleView';
import { WarehouseQueueView } from './components/modules/WarehouseQueueView';
import { SalesmanView } from './components/modules/SalesmanView';
import { SalesmanBookerHubView } from './components/modules/SalesmanBookerHubView';
import { SalesmanBookerPortalView } from './components/modules/SalesmanBookerPortalView';
import { FieldRecoveryApprovalsView } from './components/modules/FieldRecoveryApprovalsView';
import { CustomerClaimsView } from './components/modules/CustomerClaimsView';
import { ClaimSettlementsView } from './components/modules/ClaimSettlementsView';
import { SalesOffersView } from './components/modules/SalesOffersView';
import { ExpiryOffersView } from './components/modules/ExpiryOffersView';
import { ShortExpiryView } from './components/modules/ShortExpiryView';
import { LicenseAlertsView } from './components/modules/LicenseAlertsView';
import { ReorderPlannerView } from './components/modules/ReorderPlannerView';
import { ReturnsHubView } from './components/modules/ReturnsHubView';
import { PdcTrackerView } from './components/modules/PdcTrackerView';
import { AgingProfitView } from './components/modules/AgingProfitView';
import { ComplianceLogView } from './components/modules/ComplianceLogView';
import { BatchRecallView } from './components/modules/BatchRecallView';
import { DamageStockView } from './components/modules/DamageStockView';
import {
  fetchBatchRecalls,
  fetchComplianceLogs,
  fetchDamagedStock,
  fetchPdcCheques,
  fetchPharmaReturns,
} from './lib/pharmaOpsService';
import {
  evaluateCustomerLicenseAlerts,
  getLicenseAlertDays,
} from './lib/licenseAlerts';
import {
  evaluateStockExpiryAlerts,
  getExpiryAlertDays,
  isExpiryBannerSnoozedToday,
  snoozeExpiryBannerToday,
} from './lib/expiryAlerts';
import { PdcRegisterView } from './components/modules/PdcRegisterView';
import { DeepAccountingView } from './components/modules/DeepAccountingView';
import { HrPayrollSuiteView } from './components/modules/HrPayrollSuiteView';
import { EmployeeJoiningFormView } from './components/modules/EmployeeJoiningFormView';
import { FleetComplianceView } from './components/modules/FleetComplianceView';
import { FollowUpClaimsSlaView } from './components/modules/FollowUpClaimsSlaView';
import { SmartAnalyticsView } from './components/modules/SmartAnalyticsView';
import { CreditLimitsPolicyView } from './components/modules/CreditLimitsPolicyView';
import { AutoMailPolicyView } from './components/modules/AutoMailPolicyView';
import { LossPreventionHubView } from './components/modules/LossPreventionHubView';
import { ItemLedgerView } from './components/modules/ccv/ItemLedgerView';
import { DiscountClaimReportView } from './components/modules/DiscountClaimReportView';
import { SasDataExportView } from './components/modules/SasDataExportView';
import { RepoSyncView } from './components/modules/RepoSyncView';
import { DevotechApplyOptions, DevotechImportView } from './components/modules/DevotechImportView';
import { DevotechReportsView } from './components/modules/DevotechReportsView';
import { DevotechScanResult, mergeById } from './lib/devotechImportEngine';
import {
  filterPostImportItems,
  mergeDatasetWithDevotechSnapshot,
  type DevotechImportMeta,
} from './lib/devotechPersistence';
import {
  isModuleAllowedInPortalMode,
  resolveInitialPortalReadOnly,
  setPortalReadOnlyMode,
} from './lib/devotechPortalMode';
import {
  fetchExtensionsFromServer,
  loadExtensionsLocal,
  persistExtensionsState,
} from './lib/erpExtensionsStore';
import type { ErpExtensionsState } from './types/extensions';
import { fetchSalesmen } from './lib/salesmanService';
import { fetchClaims, fetchClaimSettlements } from './lib/claimsService';
import { fetchSalesOffers } from './lib/salesOffersService';
import {
  ALL_MODULES_META,
  AttendanceLog,
  BankAccount,
  BookerOrder,
  CashBookEntry,
  CCVDocument,
  CCVInvoiceLock,
  CCVNotification,
  ClaimSettlement,
  ComplianceLog,
  BatchRecall,
  DamagedStockEntry,
  Customer,
  CustomerClaim,
  CustomerTarget,
  DistributionSale,
  Expense,
  Investment,
  Invoice,
  InvoiceItem,
  ItemNetRate,
  ModuleId,
  MRSalarySlip,
  OrgSettings,
  PartyLedgerNote,
  PdcCheque,
  PharmaReturn,
  Product,
  PurchaseOrder,
  RecoveryVoucher,
  RepLocationPing,
  SalesmanDocument,
  SalesOffer,
  SalesRep,
  SalesRepTarget,
  StockBatch,
  UserRole,
  Vendor,
  WarehouseStockReceipt,
  getEffectiveCompanies,
} from './types/erp';
import {
  ActorContext,
  DEFAULT_SETTINGS,
  fetchAttendanceLogsForActor,
  fetchBanks,
  fetchBookerOrders,
  fetchCashBookEntries,
  fetchCustomers,
  fetchCustomerTargets,
  fetchDistributionSales,
  fetchExpenses,
  fetchInvestments,
  fetchInvoices,
  fetchItemNetRates,
  fetchOrgSettings,
  fetchPartyLedgerNotes,
  fetchProducts,
  fetchPurchaseOrders,
  fetchRecoveryVouchers,
  fetchRepLocationsForActor,
  fetchSalarySlips,
  fetchSalesReps,
  fetchSalesRepTargets,
  fetchStockBatches,
  fetchVendors,
  flushOfflineOutbox,
  flushServerPendingMutationsToFirestore,
  getLocalDateKey,
  getScheduledAreaForDate,
  loadAttachedDistributionDataset,
  recordEveningCpAttendance,
  recordFingerprintAttendance,
  saveItemGroupsConfig,
  savePrincipalCompanies,
  seedStarterErpData,
} from './lib/erpService';
import {
  fetchCCVs,
  fetchCCVInvoiceLocks,
  fetchCCVNotifications,
} from './lib/ccvService';
import { fetchWarehouseReceipts } from './lib/warehouseReceiptService';
import { WarehouseReceiptsView } from './components/modules/WarehouseReceiptsView';
import {
  fetchDevotechServerStatus,
  fetchPortalReadOnlyMode,
  fetchWorkspaceFromServer,
  saveBackupToServer,
  syncDevotechWorkspaceGzip,
  syncErpWorkspaceToServer,
  updatePortalReadOnlyMode,
} from './lib/serverAuthClient';
import { startLiveSyncSubscription } from './lib/liveSyncClient';
import { reconcileStaffVaultWithServer } from './lib/staffVaultService';
import {
  BACKUP_INTERVAL_MS,
  BackupPreferences,
  ErpBackupBundle,
  ErpBackupDataset,
  buildBackupBundle,
  downloadBackupJson,
  getBackupPreferences,
  listBackupSnapshots,
  saveBackupPreferences,
  saveBackupSnapshotToVault,
} from './lib/backupService';
import {
  OFFLINE_QUEUE_EVENT,
  applyOutboxOverlayToDataset,
  getOfflineQueue,
  isLikelyOfflineError,
  loadDevotechSnapshot,
  loadOfflineDatasetCache,
  saveDevotechSnapshot,
  saveOfflineDatasetCache,
} from './lib/offlineQueue';
import {
  hasSentFivePmNotifToday,
  hasSentNineAmNotifToday,
  isFivePmReminderDue,
  isNineAmReminderDue,
  markFivePmNotifSentToday,
  markNineAmNotifSentToday,
  playReminderChime,
  sendAttendanceNotification,
} from './lib/attendanceReminder';
import { captureCurrentPosition, verifyDeviceFingerprint } from './lib/biometricAttendance';
import { readDeviceTelemetry } from './lib/deviceTelemetry';
import { canAccessModule, rbac, ROLE_META } from './lib/rbac';

const MODULE_TITLES: Record<ModuleId, string> = {
  dashboard: 'Executive Overview',
  distribution: 'Distribution & Multi-Angle Reports',
  ssr: 'SSR Report (Sales & Stock + Today Sales)',
  sales_drops: 'Sales Drop & Up Focus (Units & Value)',
  targets: 'Customer Targets (Multi-Company PKR)',
  mr_targets: 'MR & Rep Targets · Daily 5:00 PM Report',
  mr_sales: 'Area, Party & Custom Date Sales',
  investments: 'Doctor & Pharmacy Investments (%)',
  investor_portal: 'Investor Profiles, Profit History & Partner Heads',
  cashbook: 'Cash Book Ledger',
  payment_out: 'Payment Out (Cash & Bank Only)',
  banks: 'Banks & Ledgers',
  claims: 'Customer Discount Claims (20–30 Day Tracker)',
  claim_settlements: 'Claim Settlement (Credit Note / Cash / Stock)',
  sales_offers: 'Sales Offers & Discount / Bonus Approvals',
  expiry_offers: 'Expiry & Batch Stock Offers (Company Mail Rules)',
  short_expiry: 'Expired & Short-Expiry Stock Reminders',
  warehouse_receipts: 'Warehouse Stock Receipts, Expiry Intimation & Physical Stock',
  salesman_booker: 'Salesman + Booker Hub (Roster, Sales & Returns)',
  salesman_portal: 'Booker / Salesman Portal (Area-Wise Sales, Recovery, Ledger & Mobile)',
  field_recovery: 'Field Recovery & Operator Approvals',
  license_alerts: 'Drug License & Form-9 Expiry Alerts',
  reorder_planner: 'Auto Reorder Suggestions & Purchase Planning',
  returns_hub: 'Sales Return (SRN) & Warehouse Verification',
  transfer_out: 'Transfer Out — Company Return (PRN)',
  pdc_tracker: 'PDC / Post-Dated Cheque Tracker',
  aging_profit: 'Overdue Recovery Aging (30/60/90+) & Route Profit',
  compliance_log: 'Cold-Chain Temperature & Narcotics Register',
  batch_recall: 'Batch Recall & Quarantine Protocol',
  damage_stock: 'Damage Stock Quarantine & Transfer Out',
  party_ledger: 'Party Balance Ledger & Under Salesman',
  cash_receipt: 'Cash Receipt — Single Party',
  invoice_receipt: 'Invoice-Wise Cash Receipt',
  cash_summary_multi: 'CASH SUMMARY MULTIPLE',
  recovery_reports: 'Recovery, Balance & Collection Reports',
  salary_slips: 'MR Salary Slip & Payroll',
  profit: 'Profit & Loss (Bonus Net Cost & Dr %)',
  items: 'Item List (Code, Name, Comp, MRP, TP, Cost, %)',
  sales: 'Sales & Distribution Invoices (Admin Only)',
  tax_register: 'Tax Register (WHT 0.5% NTN / 2.5% Non-NTN)',
  booker: 'My Targets & 9 AM / 5 PM CP Hazri',
  tracking: 'Live Field Map, Telemetry & Attendance Sheet',
  office_geofence_hazri: 'Store & Office Geofence Hazri (Check-In / Out)',
  inventory: 'Inventory & Stock',
  procurement: 'Procurement & Companies',
  finance: 'Finance & Expenses',
  team: 'Team & Access Control',
  audit: 'Audit Trail',
  backup: '30-Minute Auto-Backup & Local Server',
  settings: 'Organization Settings',
  ccv_new: 'New CCV (Consolidated Challan Voucher)',
  ccv_list: 'CCV List & Audit History',
  ccv_pending: 'CCV Pending Handover',
  ccv_handed_over: 'CCV Handed Over (Locked)',
  ccv_reports: 'CCV Dispatch & Stock Reports',
  ccv_unassigned: 'Unassigned Eligible Invoices',
  ccv_warehouse: 'Warehouse Picking & Notification Queue',
  item_ledger: 'Item Ledger (Batch, Expiry & Bonus)',
  salesman_new: 'New Salesman (Auto SM Code)',
  salesman_list: 'Salesman Master List',
  salesman_reports: 'Salesman Reports & Migration',
  pdc_register: 'PDC (Post-Dated Cheques) Register',
  deep_accounting: 'Capital (3 Heads), JV, Trial Balance & Status Report',
  hr_payroll_suite: 'HR, Loans, Leave/OT & Commission Engine',
  employee_joining: 'Employee Joining Form (2 Guarantors · Sign & Stamp Upload)',
  fleet_compliance: 'Fleet Fuel, Certificates & Narcotics Register',
  followup_claims_sla: 'Payment Follow-Ups & Company Claim SLA',
  smart_analytics: 'Smart Analytics & Custom Report Builder',
  credit_policy: 'Credit Limits & Monthly Closing Day Policy',
  automail_policy: 'AutoMail Policy (Daily SSR & Send All)',
  loss_prevention_hub: 'Loss Prevention Hub (Reminders, Expiry Claims & Dead Stock)',
  discount_claim_report: 'Discount Claim Report (Normal / Special / % Rules & Formats)',
  sas_export: 'SAS Data Export (3-File ZIP · STOCK / inv / cust)',
  repo_sync: 'Two-Way GitHub Sync (Paracha ↔ Local)',
  devotech_import: 'Devotech SQL Importer (2-Point Engine)',
  devotech_reports: 'Devotech Reports Portal (Daily, Monthly, Ledger, Block Inv, Expiry, Closing, Drop)',
};

function ErpWorkspace() {
  const {
    authReady,
    forceAuthReady,
    authMode,
    isOfflineSession,
    offlineAdminEmail,
    offlineGoogleAccounts,
    staffSession,
    firebaseUser,
    profile,
    effectiveRole,
    simulatedRole,
    setSimulatedRole,
    signInWithGoogle,
    verifyPendingStaffOnline,
    configureOfflineAdminPin,
    clearOfflineAdminPin,
    logout,
  } = useAuth();
  const [activeModule, setActiveModule] = useState<ModuleId>(() =>
    resolveInitialPortalReadOnly(null, false) ? 'devotech_reports' : 'dashboard'
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [loadingData, setLoadingData] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [loadingDistribution, setLoadingDistribution] = useState(false);
  const [settings, setSettings] = useState<OrgSettings>(DEFAULT_SETTINGS);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [distributionSales, setDistributionSales] = useState<DistributionSale[]>([]);
  const [stockBatches, setStockBatches] = useState<StockBatch[]>([]);
  const [itemRates, setItemRates] = useState<ItemNetRate[]>([]);
  const [customerTargets, setCustomerTargets] = useState<CustomerTarget[]>([]);
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [cashBookEntries, setCashBookEntries] = useState<CashBookEntry[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [claims, setClaims] = useState<CustomerClaim[]>([]);
  const [claimSettlements, setClaimSettlements] = useState<ClaimSettlement[]>([]);
  const [salesOffers, setSalesOffers] = useState<SalesOffer[]>([]);
  const [pharmaReturns, setPharmaReturns] = useState<PharmaReturn[]>([]);
  const [pdcCheques, setPdcCheques] = useState<PdcCheque[]>([]);
  const [complianceLogs, setComplianceLogs] = useState<ComplianceLog[]>([]);
  const [batchRecalls, setBatchRecalls] = useState<BatchRecall[]>([]);
  const [damagedStock, setDamagedStock] = useState<DamagedStockEntry[]>([]);
  const [pendingSettleClaimId, setPendingSettleClaimId] = useState<string | null>(null);
  const [salesReps, setSalesReps] = useState<SalesRep[]>([]);
  const [salesRepTargets, setSalesRepTargets] = useState<SalesRepTarget[]>([]);
  const [bookerOrders, setBookerOrders] = useState<BookerOrder[]>([]);
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>([]);
  const [repLocations, setRepLocations] = useState<RepLocationPing[]>([]);
  const [recoveryVouchers, setRecoveryVouchers] = useState<RecoveryVoucher[]>([]);
  const [partyLedgerNotes, setPartyLedgerNotes] = useState<PartyLedgerNote[]>([]);
  const [salarySlips, setSalarySlips] = useState<MRSalarySlip[]>([]);
  const [ccvs, setCcvs] = useState<CCVDocument[]>([]);
  const [ccvInvoiceLocks, setCcvInvoiceLocks] = useState<CCVInvoiceLock[]>([]);
  const [ccvNotifications, setCcvNotifications] = useState<CCVNotification[]>([]);
  const [salesmen, setSalesmen] = useState<SalesmanDocument[]>([]);
  const [availabilities, setAvailabilities] = useState<AvailabilityDocument[]>([]);
  const [warehouseReceipts, setWarehouseReceipts] = useState<WarehouseStockReceipt[]>([]);
  const [extensionsState, setExtensionsState] = useState<ErpExtensionsState>(() => loadExtensionsLocal());
  const [actionBanner, setActionBanner] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null);

  const handleUpdateExtensions = useCallback(async (next: ErpExtensionsState) => {
    setExtensionsState(next);
    await persistExtensionsState(next);
  }, []);

  useEffect(() => {
    if (!authReady || effectiveRole === 'employee') return;
    let active = true;
    void fetchExtensionsFromServer().then((remote) => {
      if (active && remote) {
        setExtensionsState(remote);
      }
    });
    return () => {
      active = false;
    };
  }, [authReady, effectiveRole, authMode]);
  const [invoiceItemsById, setInvoiceItemsById] = useState<Record<string, InvoiceItem[]>>({});
  const alertedCcvNotifIdsRef = useRef<Set<string>>(new Set());
  const devotechMetaRef = useRef<DevotechImportMeta | undefined>(undefined);
  const [portalReadOnly, setPortalReadOnly] = useState<boolean>(() => {
    const initial = resolveInitialPortalReadOnly(null, false);
    setPortalReadOnlyMode(initial);
    return initial;
  });
  const [togglingPortalMode, setTogglingPortalMode] = useState(false);

  const applyPortalReadOnly = useCallback((enabled: boolean) => {
    setPortalReadOnlyMode(enabled);
    setPortalReadOnly(enabled);
  }, []);

  const handleTogglePortalReadOnly = useCallback(
    async (nextReadOnly: boolean) => {
      if (effectiveRole !== 'admin') return;
      setTogglingPortalMode(true);
      try {
        const res = await updatePortalReadOnlyMode(nextReadOnly);
        applyPortalReadOnly(Boolean(res.readOnly));
        setActionBanner({
          tone: 'success',
          message: res.readOnly
            ? 'Devotech Portal Mode ON ho gaya — new entries band hain, sirf reports aur SQL import active hain.'
            : 'Devotech Portal Read-Only OFF ho gaya — ab new entries dobara allow hain.',
        });
      } catch (err) {
        setActionBanner({
          tone: 'error',
          message: err instanceof Error ? err.message : 'Portal mode update nahi ho saka.',
        });
      } finally {
        setTogglingPortalMode(false);
      }
    },
    [effectiveRole, applyPortalReadOnly]
  );
  const todayIsoKey = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [expiryAlertDays, setExpiryAlertDays] = useState<number>(() => getExpiryAlertDays());
  const [expiryBannerSnoozed, setExpiryBannerSnoozed] = useState<boolean>(() =>
    isExpiryBannerSnoozedToday(new Date().toISOString().slice(0, 10))
  );
  const expiryAlertSummary = useMemo(
    () => evaluateStockExpiryAlerts(stockBatches, todayIsoKey, { alertDays: expiryAlertDays }),
    [stockBatches, todayIsoKey, expiryAlertDays]
  );
  const [licenseAlertDays, setLicenseAlertDays] = useState<number>(() => getLicenseAlertDays());
  const licenseAlertSummary = useMemo(
    () => evaluateCustomerLicenseAlerts(customers, todayIsoKey, licenseAlertDays),
    [customers, todayIsoKey, licenseAlertDays]
  );

  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [backupPrefs, setBackupPrefs] = useState<BackupPreferences>(() => getBackupPreferences());
  const [nextAutoBackupAt, setNextAutoBackupAt] = useState<number | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem('alharram_last_sync_at_v1');
    } catch {
      return null;
    }
  });
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [featureSearchOpen, setFeatureSearchOpen] = useState(false);
  const [newInvoiceTrigger, setNewInvoiceTrigger] = useState(0);
  const [shortcutRevision, setShortcutRevision] = useState(0);
  const [keyChordBuffer, setKeyChordBuffer] = useState('');
  const [shortcutToast, setShortcutToast] = useState<string | null>(null);
  const keyChordTimerRef = useRef<number | null>(null);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [syncingOutbox, setSyncingOutbox] = useState(false);
  const [syncStatusError, setSyncStatusError] = useState<string | null>(null);
  const syncInFlightRef = useRef(false);
  const lastForegroundSyncRef = useRef(0);
  const [offlinePinModalOpen, setOfflinePinModalOpen] = useState(false);
  const [offlinePinInput, setOfflinePinInput] = useState('');
  const [offlinePinConfirm, setOfflinePinConfirm] = useState('');
  const [offlinePinBusy, setOfflinePinBusy] = useState(false);
  const [offlinePinFeedback, setOfflinePinFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [staffReconnectPwd, setStaffReconnectPwd] = useState('');
  const [staffReconnectBusy, setStaffReconnectBusy] = useState(false);
  const [staffReconnectErr, setStaffReconnectErr] = useState<string | null>(null);
  const isOnline = useOnlineStatus();
  const updateState = useUpdateManager();

  const activeGoogleEmail = (firebaseUser?.email || offlineAdminEmail || '').trim().toLowerCase();
  const currentGoogleOfflineMeta = useMemo(
    () => offlineGoogleAccounts.find((a) => a.email.toLowerCase() === activeGoogleEmail) || null,
    [offlineGoogleAccounts, activeGoogleEmail]
  );

  useEffect(() => {
    let active = true;
    const refreshQueue = () => {
      getOfflineQueue().then((q) => {
        if (active) setPendingOutboxCount(q.length);
      });
    };
    refreshQueue();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshQueue);
    window.addEventListener('online', refreshQueue);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshQueue);
      window.removeEventListener('online', refreshQueue);
    };
  }, []);

  const recordSyncTimestamp = useCallback((iso?: string | null) => {
    const val = iso || new Date().toISOString();
    setLastSyncedAt(val);
    try {
      localStorage.setItem('alharram_last_sync_at_v1', val);
    } catch {
      // ignore storage quota
    }
  }, []);

  const actor: ActorContext = {
    uid: profile?.uid || firebaseUser?.uid || '',
    displayName: profile?.displayName || 'Staff Member',
    role: profile?.role || 'employee',
  };

  const customModules = profile?.role !== 'admin' ? profile?.allowedModules : undefined;

  // In Reporting Portal Mode, keep users strictly on Reports, Tracking, and SQL Import screens
  useEffect(() => {
    if (!portalReadOnly) return;
    if (isModuleAllowedInPortalMode(activeModule)) return;
    if (canAccessModule(effectiveRole, 'devotech_reports', customModules)) {
      setActiveModule('devotech_reports');
    } else if (canAccessModule(effectiveRole, 'party_ledger', customModules)) {
      setActiveModule('party_ledger');
    } else if (canAccessModule(effectiveRole, 'mr_sales', customModules)) {
      setActiveModule('mr_sales');
    }
  }, [portalReadOnly, activeModule, effectiveRole, customModules]);
  const brand = useMemo(() => resolveBrandIdentity(settings), [settings]);
  const erpName = brand.softwareName;
  const companyDisplayName = brand.companyName;

  useEffect(() => {
    document.title = brand.headerTitle;
  }, [brand.headerTitle]);

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const applyDatasetState = useCallback(
    (ds: ErpBackupDataset) => {
      const restrictedMR = effectiveRole === 'employee';
      setSettings({
        ...DEFAULT_SETTINGS,
        ...(ds.settings || {}),
        principalCompanies: ds.settings?.principalCompanies || DEFAULT_SETTINGS.principalCompanies,
      });
      setCustomers(ds.customers || []);
      setVendors(restrictedMR ? [] : ds.vendors || []);
      setProducts(restrictedMR ? [] : ds.products || []);
      setInvoices(restrictedMR ? [] : ds.invoices || []);
      setPurchaseOrders(restrictedMR ? [] : ds.purchaseOrders || []);
      setExpenses(restrictedMR ? [] : ds.expenses || []);
      setDistributionSales(ds.distributionSales || []);
      setStockBatches(restrictedMR ? [] : ds.stockBatches || []);
      setCustomerTargets(restrictedMR ? [] : ds.customerTargets || []);
      setItemRates(restrictedMR ? [] : ds.itemRates || []);
      setInvestments(restrictedMR ? [] : ds.investments || []);
      setCashBookEntries(restrictedMR ? [] : ds.cashBookEntries || []);
      if (restrictedMR) {
        setBanks([]);
        setClaims([]);
        setClaimSettlements([]);
        setSalesOffers([]);
        setPdcCheques([]);
        setComplianceLogs([]);
      }
      setSalesReps(ds.salesReps || []);
      setSalesRepTargets(ds.salesRepTargets || []);
      setBookerOrders(ds.bookerOrders || []);
      setAttendanceLogs(ds.attendanceLogs || []);
      setRepLocations(ds.repLocations || []);
      setRecoveryVouchers(ds.recoveryVouchers || []);
      setPartyLedgerNotes(ds.partyLedgerNotes || []);
      setSalarySlips(restrictedMR ? [] : ds.salarySlips || []);
      setCcvs(restrictedMR ? [] : ds.ccvs || []);
      setCcvInvoiceLocks(restrictedMR ? [] : ds.ccvInvoiceLocks || []);
      setCcvNotifications(restrictedMR ? [] : ds.ccvNotifications || []);
      setSalesmen(ds.salesmen || []);
      setWarehouseReceipts(restrictedMR ? [] : ds.warehouseReceipts || []);
      if (Array.isArray(ds.pharmaReturns)) {
        setPharmaReturns(ds.pharmaReturns);
      }
      if (!restrictedMR && Array.isArray(ds.banks)) {
        setBanks(ds.banks);
      }
      if (ds.devotechMeta?.importedAt) {
        devotechMetaRef.current = ds.devotechMeta;
      }
    },
    [effectiveRole]
  );

  const reloadInFlightRef = useRef(false);
  const queuedSilentReloadRef = useRef(false);
  const lastServerMirrorAtRef = useRef(0);
  const vaultReconciledUidRef = useRef<string | null>(null);

  const executeWorkspaceLoad = useCallback(async (options?: {
    silent?: boolean;
    reason?: 'init' | 'manual' | 'remote_sync' | 'remote_reconnect';
  }) => {
    const isSilent = Boolean(options?.silent);
    const reason = options?.reason || (isSilent ? 'remote_sync' : 'init');
    if (!authReady || !profile || profile.status !== 'active') return;
    if (isSilent && reloadInFlightRef.current) {
      queuedSilentReloadRef.current = true;
      return;
    }
    reloadInFlightRef.current = true;
    if (!isSilent) {
      setLoadingData(true);
    }
    const currentActor: ActorContext = {
      uid: profile.uid,
      displayName: profile.displayName,
      role: profile.role,
    };

    if (
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      authMode === 'offline_admin' ||
      (authMode === 'staff' && isOfflineSession)
    ) {
      const [cached, queue] = await Promise.all([
        loadOfflineDatasetCache(profile.uid),
        getOfflineQueue(),
      ]);
      const baseDataset = cached?.dataset || latestBackupDatasetRef.current;
      if (baseDataset) {
        const patched = applyOutboxOverlayToDataset(
          baseDataset,
          queue,
          profile.uid,
          profile.displayName || 'Offline Staff'
        );
        applyDatasetState(patched);
      }
      reloadInFlightRef.current = false;
      setLoadingData(false);
      return;
    }

    if (authMode === 'staff') {
      try {
        const res = await fetchWorkspaceFromServer<ErpBackupDataset>();
        const ws = res.dataset;
        const normalized: ErpBackupDataset = {
          settings: ws.settings || DEFAULT_SETTINGS,
          customers: ws.customers || [],
          vendors: ws.vendors || [],
          products: ws.products || [],
          invoices: profile.role === 'admin' ? ws.invoices || [] : [],
          purchaseOrders: ws.purchaseOrders || [],
          expenses: ws.expenses || [],
          distributionSales: ws.distributionSales || [],
          stockBatches: ws.stockBatches || [],
          itemRates: ws.itemRates || [],
          customerTargets: ws.customerTargets || [],
          investments: ws.investments || [],
          cashBookEntries: ws.cashBookEntries || [],
          salesReps: ws.salesReps || [],
          salesRepTargets: ws.salesRepTargets || [],
          bookerOrders: ws.bookerOrders || [],
          attendanceLogs: ws.attendanceLogs || [],
          repLocations: ws.repLocations || [],
          recoveryVouchers: ws.recoveryVouchers || [],
          partyLedgerNotes: ws.partyLedgerNotes || [],
          salarySlips: ws.salarySlips || [],
          ccvs: ws.ccvs || [],
          ccvInvoiceLocks: ws.ccvInvoiceLocks || [],
          ccvNotifications: ws.ccvNotifications || [],
          salesmen: ws.salesmen || [],
          warehouseReceipts: ws.warehouseReceipts || [],
          pharmaReturns: ws.pharmaReturns || [],
          banks: ws.banks || [],
          devotechMeta: ws.devotechMeta || undefined,
        };
        const remainingQueue = await getOfflineQueue();
        const patched =
          remainingQueue.length > 0
            ? applyOutboxOverlayToDataset(
                normalized,
                remainingQueue,
                profile.uid,
                profile.displayName || 'Staff Member'
              )
            : normalized;
        applyDatasetState(patched);
        recordSyncTimestamp(res.lastSyncedAt || new Date().toISOString());
        void saveOfflineDatasetCache(profile.uid, patched);
        void fetchPortalReadOnlyMode().then((flag) => {
          if (typeof flag === 'boolean') applyPortalReadOnly(flag);
        });
        if (!res.lastSyncedAt) {
          setActionBanner({
            tone: 'error',
            message: 'Server workspace data abhi sync nahi hua. Admin account se ek dafa online login karke sync karein.',
          });
        }
      } catch (error) {
        if (isLikelyOfflineError(error)) {
          const [cached, queue] = await Promise.all([
            loadOfflineDatasetCache(profile.uid),
            getOfflineQueue(),
          ]);
          const baseDataset = cached?.dataset || latestBackupDatasetRef.current;
          if (baseDataset) {
            const patched = applyOutboxOverlayToDataset(
              baseDataset,
              queue,
              profile.uid,
              profile.displayName || 'Offline Staff'
            );
            applyDatasetState(patched);
          }
        } else {
          const msg = error instanceof Error ? error.message : 'Unable to load workspace data from server.';
          console.error('Staff workspace load failed:', error);
          setActionBanner({
            tone: 'error',
            message: `Data load error (${msg}). Agar session expire ho gaya hai to sign out karke dubara sign in karein.`,
          });
        }
      } finally {
        setLoadingData(false);
      }
      return;
    }

    if (!firebaseUser) {
      setLoadingData(false);
      return;
    }

    try {
      if (profile.role === 'admin') {
        await flushServerPendingMutationsToFirestore().catch(() => 0);
        if (vaultReconciledUidRef.current !== profile.uid) {
          void reconcileStaffVaultWithServer()
            .then(() => {
              vaultReconciledUidRef.current = profile.uid;
            })
            .catch((err) => {
              console.warn('Staff cloud vault reconcile failed:', err);
            });
        }
      }
      const canReadRates = rbac.canViewProfit(profile.role);
      const isAdminUser = profile.role === 'admin';
      const isRestrictedMR = profile.role === 'employee';
      const failedCollections: string[] = [];
      let offlineErrorsCount = 0;
      let attemptedQueries = 0;

      const safeFetch = async <T,>(label: string, run: () => Promise<T>, fallback: T): Promise<T> => {
        attemptedQueries += 1;
        try {
          return await run();
        } catch (err) {
          if (isLikelyOfflineError(err)) {
            offlineErrorsCount += 1;
          }
          let shortMsg = err instanceof Error ? err.message : String(err);
          try {
            const parsed = JSON.parse(shortMsg) as { error?: string };
            if (parsed && typeof parsed.error === 'string') shortMsg = parsed.error;
          } catch {
            // keep raw error message
          }
          console.error(`Failed loading ${label}:`, err);
          failedCollections.push(`${label} (${shortMsg})`);
          return fallback;
        }
      };

      const [
        cfg,
        custList,
        vendList,
        prodList,
        invList,
        poList,
        expList,
        distSalesList,
        batchList,
        targetList,
        rateList,
        investmentList,
        cashList,
        repList,
        repTargetList,
        orderList,
        attList,
        locList,
        recVoucherList,
        ledgerNoteList,
        salarySlipList,
        ccvList,
        ccvLockList,
        ccvNotifList,
        salesmenList,
        bankList,
        claimList,
        claimSettlementList,
        salesOfferList,
        pharmaReturnList,
        pdcChequeList,
        complianceLogList,
        batchRecallList,
        damagedStockList,
        availabilityList,
        warehouseReceiptList,
            ] = await Promise.all([
        safeFetch('settings', () => fetchOrgSettings(), DEFAULT_SETTINGS),
        safeFetch('customers', () => fetchCustomers(), [] as Customer[]),
        isRestrictedMR ? Promise.resolve([] as Vendor[]) : safeFetch('vendors', () => fetchVendors(), [] as Vendor[]),
        isRestrictedMR ? Promise.resolve([] as Product[]) : safeFetch('products', () => fetchProducts(), [] as Product[]),
        isAdminUser ? safeFetch('invoices', () => fetchInvoices(), [] as Invoice[]) : Promise.resolve([] as Invoice[]),
        isRestrictedMR
          ? Promise.resolve([] as PurchaseOrder[])
          : safeFetch('purchaseOrders', () => fetchPurchaseOrders(), [] as PurchaseOrder[]),
        isRestrictedMR
          ? Promise.resolve([] as Expense[])
          : safeFetch('expenses', () => fetchExpenses(currentActor), [] as Expense[]),
        safeFetch('distributionSales', () => fetchDistributionSales(), [] as DistributionSale[]),
        isRestrictedMR
          ? Promise.resolve([] as StockBatch[])
          : safeFetch('stockBatches', () => fetchStockBatches(), [] as StockBatch[]),
        isRestrictedMR
          ? Promise.resolve([] as CustomerTarget[])
          : safeFetch('customerTargets', () => fetchCustomerTargets(), [] as CustomerTarget[]),
        canReadRates ? safeFetch('itemRates', () => fetchItemNetRates(), [] as ItemNetRate[]) : Promise.resolve([] as ItemNetRate[]),
        isRestrictedMR
          ? Promise.resolve([] as Investment[])
          : safeFetch('investments', () => fetchInvestments(), [] as Investment[]),
        isRestrictedMR
          ? Promise.resolve([] as CashBookEntry[])
          : safeFetch('cashBook', () => fetchCashBookEntries(), [] as CashBookEntry[]),
        safeFetch('salesReps', () => fetchSalesReps(), [] as SalesRep[]),
        safeFetch('salesRepTargets', () => fetchSalesRepTargets(), [] as SalesRepTarget[]),
        safeFetch('bookerOrders', () => fetchBookerOrders(), [] as BookerOrder[]),
        safeFetch('attendanceLogs', () => fetchAttendanceLogsForActor(currentActor), [] as AttendanceLog[]),
        safeFetch('repLocations', () => fetchRepLocationsForActor(currentActor), [] as RepLocationPing[]),
        isRestrictedMR
          ? Promise.resolve([] as RecoveryVoucher[])
          : safeFetch('recoveryVouchers', () => fetchRecoveryVouchers(), [] as RecoveryVoucher[]),
        isRestrictedMR
          ? Promise.resolve([] as PartyLedgerNote[])
          : safeFetch('partyLedgerNotes', () => fetchPartyLedgerNotes(), [] as PartyLedgerNote[]),
        isRestrictedMR
          ? Promise.resolve([] as MRSalarySlip[])
          : safeFetch('salarySlips', () => fetchSalarySlips(), [] as MRSalarySlip[]),
        isRestrictedMR ? Promise.resolve([] as CCVDocument[]) : safeFetch('ccvs', () => fetchCCVs(), [] as CCVDocument[]),
        isRestrictedMR
          ? Promise.resolve([] as CCVInvoiceLock[])
          : safeFetch('ccvInvoiceLocks', () => fetchCCVInvoiceLocks(), [] as CCVInvoiceLock[]),
        isRestrictedMR
          ? Promise.resolve([] as CCVNotification[])
          : safeFetch('ccvNotifications', () => fetchCCVNotifications(), [] as CCVNotification[]),
        isRestrictedMR ? Promise.resolve([] as SalesmanDocument[]) : safeFetch('salesmen', () => fetchSalesmen(), [] as SalesmanDocument[]),
        isRestrictedMR ? Promise.resolve([] as BankAccount[]) : fetchBanks().catch(() => [] as BankAccount[]),
        isRestrictedMR ? Promise.resolve([] as CustomerClaim[]) : fetchClaims().catch(() => [] as CustomerClaim[]),
        isRestrictedMR ? Promise.resolve([] as ClaimSettlement[]) : fetchClaimSettlements().catch(() => [] as ClaimSettlement[]),
        isRestrictedMR ? Promise.resolve([] as SalesOffer[]) : fetchSalesOffers().catch(() => [] as SalesOffer[]),
        fetchPharmaReturns().catch(() => [] as PharmaReturn[]),
        isRestrictedMR ? Promise.resolve([] as PdcCheque[]) : fetchPdcCheques().catch(() => [] as PdcCheque[]),
        isRestrictedMR ? Promise.resolve([] as ComplianceLog[]) : fetchComplianceLogs().catch(() => [] as ComplianceLog[]),
        isRestrictedMR ? Promise.resolve([] as BatchRecall[]) : fetchBatchRecalls().catch(() => [] as BatchRecall[]),
        isRestrictedMR ? Promise.resolve([] as DamagedStockEntry[]) : fetchDamagedStock().catch(() => [] as DamagedStockEntry[]),
        isRestrictedMR ? Promise.resolve([] as AvailabilityDocument[]) : fetchAvailabilities().catch(() => [] as AvailabilityDocument[]),
        isRestrictedMR
          ? Promise.resolve([] as WarehouseStockReceipt[])
          : safeFetch('warehouseReceipts', () => fetchWarehouseReceipts(), [] as WarehouseStockReceipt[]),
      ]);

      if (attemptedQueries > 0 && offlineErrorsCount === attemptedQueries) {
        const [cached, queue] = await Promise.all([
          loadOfflineDatasetCache(profile.uid),
          getOfflineQueue(),
        ]);
        const baseDataset = cached?.dataset || latestBackupDatasetRef.current;
        if (baseDataset) {
          const patched = applyOutboxOverlayToDataset(
            baseDataset,
            queue,
            profile.uid,
            profile.displayName || 'Offline Staff'
          );
          applyDatasetState(patched);
        }
        return;
      }

      if (!isRestrictedMR) {
        setClaims(claimList);
        setClaimSettlements(claimSettlementList);
        setSalesOffers(salesOfferList);
        setPdcCheques(pdcChequeList);
        setComplianceLogs(complianceLogList);
        setBatchRecalls(batchRecallList);
        setDamagedStock(damagedStockList);
        setAvailabilities(availabilityList);
      }
      const fullDataset: ErpBackupDataset = {
        settings: cfg,
        customers: custList,
        vendors: vendList,
        products: prodList,
        invoices: invList,
        purchaseOrders: poList,
        expenses: expList,
        distributionSales: distSalesList,
        stockBatches: batchList,
        itemRates: rateList,
        customerTargets: targetList,
        investments: investmentList,
        cashBookEntries: cashList,
        salesReps: repList,
        salesRepTargets: repTargetList,
        bookerOrders: orderList,
        attendanceLogs: attList,
        repLocations: locList,
        recoveryVouchers: recVoucherList,
        partyLedgerNotes: ledgerNoteList,
        salarySlips: salarySlipList,
        ccvs: ccvList,
        ccvInvoiceLocks: ccvLockList,
        ccvNotifications: ccvNotifList,
        salesmen: salesmenList,
        warehouseReceipts: warehouseReceiptList,
        pharmaReturns: pharmaReturnList,
        banks: isRestrictedMR ? [] : bankList,
      };
      // Preserve persisted Devotech SQL import snapshot across reloads/remote syncs while overlaying newer live Firestore records
      let datasetWithDevotech = fullDataset;
      let activeMeta: DevotechImportMeta | undefined;
      try {
        let devoSnap = await loadDevotechSnapshot();
        const localImportedMs = devoSnap?.dataset?.devotechMeta?.importedAt
          ? Date.parse(devoSnap.dataset.devotechMeta.importedAt) || 0
          : 0;
        if (typeof navigator === 'undefined' || navigator.onLine) {
          const srvStatus = await fetchDevotechServerStatus();
          if (typeof srvStatus?.portalReadOnly === 'boolean') {
            applyPortalReadOnly(srvStatus.portalReadOnly);
          }
          const serverImportedMs = srvStatus?.importedAt ? Date.parse(srvStatus.importedAt) || 0 : 0;
          if (srvStatus?.hasSnapshot && serverImportedMs > localImportedMs) {
            const remoteWs = await fetchWorkspaceFromServer<ErpBackupDataset>().catch(() => null);
            if (remoteWs?.dataset?.devotechMeta?.importedAt) {
              devoSnap = { cachedAt: remoteWs.lastSyncedAt || new Date().toISOString(), dataset: remoteWs.dataset };
              void saveDevotechSnapshot(remoteWs.dataset);
            }
          }
        }
        if (devoSnap?.dataset?.devotechMeta?.importedAt) {
          datasetWithDevotech = mergeDatasetWithDevotechSnapshot(fullDataset, devoSnap.dataset);
          activeMeta = datasetWithDevotech.devotechMeta;
          devotechMetaRef.current = activeMeta;
        }
      } catch {
        // Non-fatal: continue with live Firestore dataset if local snapshot cannot be read
      }
      if (!isRestrictedMR && activeMeta?.replaceAll) {
        const ts = activeMeta.importedAt;
        setClaims(filterPostImportItems(claimList, ts));
        setClaimSettlements(filterPostImportItems(claimSettlementList, ts));
        setSalesOffers(filterPostImportItems(salesOfferList, ts));
        setPdcCheques(filterPostImportItems(pdcChequeList, ts));
        setComplianceLogs(filterPostImportItems(complianceLogList, ts));
        setBatchRecalls(filterPostImportItems(batchRecallList, ts));
        setDamagedStock(filterPostImportItems(damagedStockList, ts));
        setAvailabilities(filterPostImportItems(availabilityList, ts));
      }
      const remainingQueue = await getOfflineQueue();
      const syncedDataset =
        remainingQueue.length > 0
          ? applyOutboxOverlayToDataset(
              datasetWithDevotech,
              remainingQueue,
              profile.uid,
              profile.displayName || 'Staff Member'
            )
          : datasetWithDevotech;
      applyDatasetState(syncedDataset);
      recordSyncTimestamp(new Date().toISOString());

      if (failedCollections.length > 0) {
        const preview = failedCollections.slice(0, 3).join('; ');
        const extra = failedCollections.length > 3 ? ` (+${failedCollections.length - 3} more)` : '';
        setActionBanner({
          tone: 'error',
          message: `Kuch data load nahi ho saka: ${preview}${extra}`,
        });
      } else {
        void saveOfflineDatasetCache(profile.uid, syncedDataset);
        const shouldMirrorToServer =
          (profile.role === 'admin' || profile.role === 'manager') &&
          reason !== 'remote_sync' &&
          reason !== 'remote_reconnect' &&
          (reason === 'manual' || Date.now() - lastServerMirrorAtRef.current > 30000);
        if (shouldMirrorToServer && (typeof navigator === 'undefined' || navigator.onLine)) {
          lastServerMirrorAtRef.current = Date.now();
          void syncErpWorkspaceToServer(syncedDataset).catch(() => false);
        }
      }
    } catch (error) {
      if (isLikelyOfflineError(error)) {
        const [cached, queue] = await Promise.all([
          loadOfflineDatasetCache(profile.uid),
          getOfflineQueue(),
        ]);
        const baseDataset = cached?.dataset || latestBackupDatasetRef.current;
        if (baseDataset) {
          const patched = applyOutboxOverlayToDataset(
            baseDataset,
            queue,
            profile.uid,
            profile.displayName || 'Offline Staff'
          );
          applyDatasetState(patched);
        }
      } else {
        console.error('Workspace load failed:', error);
        setActionBanner({
          tone: 'error',
          message: `Data load error: ${error instanceof Error ? error.message : 'Unable to fetch Firestore data.'}`,
        });
      }
    } finally {
      reloadInFlightRef.current = false;
      if (!isSilent) {
        setLoadingData(false);
      }
      if (queuedSilentReloadRef.current) {
        queuedSilentReloadRef.current = false;
        void executeWorkspaceLoad({ silent: true, reason: 'remote_sync' });
      }
    }
  }, [authReady, authMode, isOfflineSession, firebaseUser, profile, applyDatasetState, recordSyncTimestamp]);

  const loadWorkspaceData = useCallback(async () => {
    await executeWorkspaceLoad({ silent: false, reason: 'manual' });
  }, [executeWorkspaceLoad]);

  const executeWorkspaceLoadRef = useRef(executeWorkspaceLoad);
  useEffect(() => {
    executeWorkspaceLoadRef.current = executeWorkspaceLoad;
  }, [executeWorkspaceLoad]);

  // Real-time multi-device push sync (SSE on server + BroadcastChannel for same-PC tabs)
  useEffect(() => {
    if (
      !authReady ||
      !profile ||
      profile.status !== 'active' ||
      authMode === 'offline_admin' ||
      (authMode === 'staff' && isOfflineSession)
    ) {
      return;
    }
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleSilentRefresh = (reason: 'remote_sync' | 'remote_reconnect') => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void executeWorkspaceLoadRef.current({ silent: true, reason });
      }, 800);
    };

    const unsubscribe = startLiveSyncSubscription({
      onRemoteChange: (evt) => {
        // Sync portal read-only toggle instantaneously across tabs/devices
        if (evt.module === 'workspace' && evt.action === 'portal.mode') {
          void fetchPortalReadOnlyMode().then((flag) => {
            if (typeof flag === 'boolean') applyPortalReadOnly(flag);
          });
          return;
        }
        // Google sessions read directly from Firestore; ignore mirror-upload workspace.sync pings
        if (authMode === 'google' && evt.module === 'workspace' && evt.action === 'workspace.sync') {
          return;
        }
        scheduleSilentRefresh('remote_sync');
      },
      onReconnect: () => {
        if (authMode === 'staff') {
          scheduleSilentRefresh('remote_reconnect');
        }
      },
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [authReady, profile?.uid, profile?.status, authMode, isOfflineSession]);

  // Hydrate offline dataset cache immediately on startup for zero-delay offline UX
  useEffect(() => {
    if (!authReady || !profile || profile.status !== 'active') return;
    Promise.all([loadOfflineDatasetCache(profile.uid), getOfflineQueue()]).then(
      ([cached, queue]) => {
        if (cached?.dataset) {
          applyDatasetState(
            applyOutboxOverlayToDataset(
              cached.dataset,
              queue,
              profile.uid,
              profile.displayName || 'Offline Staff'
            )
          );
        }
      }
    );
  }, [authReady, profile, applyDatasetState]);

  useEffect(() => {
    if (authReady && profile?.status === 'active') {
      void executeWorkspaceLoadRef.current({ silent: false, reason: 'init' });
    }
  }, [authReady, profile?.status, profile?.uid, authMode, isOfflineSession]);

  const handleSyncOfflineQueue = useCallback(
    async (options?: { interactive?: boolean }) => {
      if (!authReady || !profile || profile.status !== 'active') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (options?.interactive) {
          setSyncStatusError('Offline — queued entries will sync automatically once internet returns.');
        }
        return;
      }
      if (isOfflineSession) {
        if (options?.interactive) {
          if (authMode === 'offline_admin') {
            await signInWithGoogle();
          } else {
            setSyncStatusError('Enter staff password in the banner above to sync queued entries.');
          }
        }
        return;
      }
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setSyncingOutbox(true);
      setSyncStatusError(null);
      try {
        const currentActor: ActorContext = {
          uid: profile.uid,
          displayName: profile.displayName,
          role: profile.role,
        };
        const res = await flushOfflineOutbox(currentActor, salesReps, products);
        if (profile.role === 'admin') {
          await flushServerPendingMutationsToFirestore().catch(() => 0);
        }
        if (res.lastError) {
          setSyncStatusError(res.lastError);
        }
        if (res.syncedCount > 0 || options?.interactive) {
          await loadWorkspaceData();
          recordSyncTimestamp(new Date().toISOString());
        }
      } catch (err) {
        setSyncStatusError(
          err instanceof Error ? err.message : 'Unable to complete cloud sync right now.'
        );
      } finally {
        syncInFlightRef.current = false;
        setSyncingOutbox(false);
      }
    },
    [
      authReady,
      profile,
      isOfflineSession,
      authMode,
      signInWithGoogle,
      salesReps,
      products,
      loadWorkspaceData,
      recordSyncTimestamp,
    ]
  );

  const effectiveCompanies = useMemo(
    () =>
      getEffectiveCompanies(
        settings.principalCompanies,
        distributionSales,
        stockBatches,
        itemRates
      ),
    [settings.principalCompanies, distributionSales, stockBatches, itemRates]
  );

  const handleAddCompany = useCallback(
    async (newCompName: string) => {
      if (!profile) return;
      const clean = newCompName.trim().toUpperCase().slice(0, 40);
      if (!clean) return;
      const nextList = Array.from(new Set([...effectiveCompanies, clean]));
      const currentActor: ActorContext = {
        uid: profile.uid,
        displayName: profile.displayName,
        role: profile.role,
      };
      const savedList = await savePrincipalCompanies(currentActor, nextList);
      setSettings((prev) => ({ ...prev, principalCompanies: savedList }));
      if (latestBackupDatasetRef.current) {
        const updatedDs: ErpBackupDataset = {
          ...latestBackupDatasetRef.current,
          settings: { ...latestBackupDatasetRef.current.settings, principalCompanies: savedList },
        };
        latestBackupDatasetRef.current = updatedDs;
        void saveOfflineDatasetCache(profile.uid, updatedDs);
      }
      if (typeof navigator !== 'undefined' && navigator.onLine && authMode !== null) {
        await loadWorkspaceData();
      }
    },
    [profile, effectiveCompanies, authMode, loadWorkspaceData]
  );

  const handleSaveItemGroupsConfig = useCallback(
    async (input: {
      itemGroups?: string[];
      itemGroupMappings?: string[];
      shortcutBindings?: string[];
    }) => {
      if (!profile) return;
      const currentActor: ActorContext = {
        uid: profile.uid,
        displayName: profile.displayName,
        role: profile.role,
      };
      const saved = await saveItemGroupsConfig(currentActor, input);
      setSettings((prev) => ({
        ...prev,
        ...(saved.itemGroups !== undefined ? { itemGroups: saved.itemGroups } : {}),
        ...(saved.itemGroupMappings !== undefined
          ? { itemGroupMappings: saved.itemGroupMappings }
          : {}),
        ...(saved.shortcutBindings !== undefined
          ? { shortcutBindings: saved.shortcutBindings }
          : {}),
      }));
      if (latestBackupDatasetRef.current) {
        const updatedDs: ErpBackupDataset = {
          ...latestBackupDatasetRef.current,
          settings: {
            ...latestBackupDatasetRef.current.settings,
            ...(saved.itemGroups !== undefined ? { itemGroups: saved.itemGroups } : {}),
            ...(saved.itemGroupMappings !== undefined
              ? { itemGroupMappings: saved.itemGroupMappings }
              : {}),
            ...(saved.shortcutBindings !== undefined
              ? { shortcutBindings: saved.shortcutBindings }
              : {}),
          },
        };
        latestBackupDatasetRef.current = updatedDs;
        void saveOfflineDatasetCache(profile.uid, updatedDs);
      }
      if (typeof navigator !== 'undefined' && navigator.onLine && authMode !== null) {
        await loadWorkspaceData();
      }
    },
    [profile, authMode, loadWorkspaceData]
  );

  const shortcutMap = useMemo(
    () => getEffectiveShortcutMap(settings),
    [settings, shortcutRevision]
  );

  // Global keyboard shortcut chord listener (e.g. A + 1 -> Sales & Invoices)
  useEffect(() => {
    if (!authReady || !profile || profile.status !== 'active') return;

    const clearChordLater = () => {
      if (keyChordTimerRef.current) window.clearTimeout(keyChordTimerRef.current);
      keyChordTimerRef.current = window.setTimeout(() => {
        setKeyChordBuffer('');
      }, 1400);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setKeyChordBuffer('');
        setFeatureSearchOpen((prev) => !prev);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        setKeyChordBuffer('');
        if (featureSearchOpen) setFeatureSearchOpen(false);
        if (shortcutsModalOpen) setShortcutsModalOpen(false);
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setKeyChordBuffer('');
        setFeatureSearchOpen(false);
        setShortcutsModalOpen((prev) => !prev);
        return;
      }

      if (featureSearchOpen || shortcutsModalOpen || updateModalOpen) return;

      // Dedicated short key F (or /) opens Global Feature Search Engine immediately
      if ((e.key.toLowerCase() === 'f' || e.key === '/') && !keyChordBuffer) {
        e.preventDefault();
        setKeyChordBuffer('');
        if (keyChordTimerRef.current) window.clearTimeout(keyChordTimerRef.current);
        setFeatureSearchOpen(true);
        return;
      }

      const ch = normalizeShortcutCode(e.key);
      if (!ch || ch.length !== 1) return;

      setKeyChordBuffer((prev) => {
        const nextBuffer = (prev + ch).slice(0, 4);
        const accessible = ALL_MODULES_META.filter((m) =>
          canAccessModule(effectiveRole, m.id, customModules)
        );
        const exactMatch = accessible.find((m) => shortcutMap[m.id] === nextBuffer);
        const hasLongerPrefix = accessible.some(
          (m) => shortcutMap[m.id].length > nextBuffer.length && shortcutMap[m.id].startsWith(nextBuffer)
        );

        if (exactMatch && !hasLongerPrefix) {
          e.preventDefault();
          setActiveModule(exactMatch.id);
          setShortcutToast(`${nextBuffer} -> ${exactMatch.label}`);
          window.setTimeout(() => setShortcutToast(null), 1800);
          if (keyChordTimerRef.current) window.clearTimeout(keyChordTimerRef.current);
          return '';
        }

        const anyPrefixMatches = accessible.some((m) => shortcutMap[m.id].startsWith(nextBuffer));
        if (anyPrefixMatches) {
          clearChordLater();
          return nextBuffer;
        }

        // If the single character itself starts a new chord, start fresh with it
        const singleMatchesPrefix = accessible.some((m) => shortcutMap[m.id].startsWith(ch));
        if (singleMatchesPrefix) {
          clearChordLater();
          return ch;
        }
        return '';
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (keyChordTimerRef.current) window.clearTimeout(keyChordTimerRef.current);
    };
  }, [
    authReady,
    profile,
    effectiveRole,
    customModules,
    shortcutMap,
    keyChordBuffer,
    featureSearchOpen,
    shortcutsModalOpen,
    updateModalOpen,
  ]);

  const handleCacheOfflineNow = useCallback(async (): Promise<number> => {
    if (!profile || !latestBackupDatasetRef.current) return 0;
    const ds = latestBackupDatasetRef.current;
    const bundle = buildBackupBundle(ds, profile.displayName || 'Offline Cache', 'manual');
    await Promise.all([
      saveOfflineDatasetCache(profile.uid, ds),
      saveBackupSnapshotToVault(bundle),
    ]);
    return bundle.totalRecords;
  }, [profile]);

  const handleLoadOfflineBundle = useCallback(
    async (bundle: ErpBackupBundle) => {
      if (!profile) return;
      applyDatasetState(bundle.data);
      await saveOfflineDatasetCache(profile.uid, bundle.data);
    },
    [profile, applyDatasetState]
  );

  const handleRestoreCheckpoint = useCallback(
    async (snapshotId: string) => {
      const snapshots = await listBackupSnapshots();
      const target = snapshots.find((s) => s.id === snapshotId);
      if (!target) {
        throw new Error('Checkpoint snapshot not found in IndexedDB vault.');
      }
      await handleLoadOfflineBundle(target.bundle);
    },
    [handleLoadOfflineBundle]
  );

  const handleApplyDevotechImport = useCallback(
    async (scan: DevotechScanResult, options: DevotechApplyOptions) => {
      let backupSaved = false;
      const currentDs = latestBackupDatasetRef.current;
      if (options.createSafetyBackup && currentDs) {
        try {
          const preBundle = buildBackupBundle(currentDs, `${actor.displayName} (Pre-Devotech)`, 'manual');
          const snap = await saveBackupSnapshotToVault(preBundle);
          backupSaved = Boolean(snap);
        } catch {
          backupSaved = false;
        }
      }

      const mode = options.applyMode;
      const p = scan.payload;
      const nextBanks = options.modules.banks ? mergeById(banks, p.banks, mode) : banks;
      const nextCustomers = options.modules.customers ? mergeById(customers, p.customers, mode) : customers;
      const nextVendors = options.modules.purchases ? mergeById(vendors, p.vendors, mode) : vendors;
      const nextPOs = options.modules.purchases ? mergeById(purchaseOrders, p.purchaseOrders, mode) : purchaseOrders;
      const nextProducts = options.modules.inventory ? mergeById(products, p.products, mode) : products;
      const nextItemRates = options.modules.inventory ? mergeById(itemRates, p.itemRates, mode) : itemRates;
      const nextBatches = options.modules.inventory ? mergeById(stockBatches, p.stockBatches, mode) : stockBatches;
      const nextInvoices = options.modules.sales ? mergeById(invoices, p.invoices, mode) : invoices;
      const nextDistSales = options.modules.sales ? mergeById(distributionSales, p.distributionSales, mode) : distributionSales;
      const nextReturns = options.modules.sales ? mergeById(pharmaReturns, p.pharmaReturns, mode) : pharmaReturns;
      const nextCash = options.modules.cashbook ? mergeById(cashBookEntries, p.cashBookEntries, mode) : cashBookEntries;
      const nextExpenses = options.modules.cashbook ? mergeById(expenses, p.expenses, mode) : expenses;
      const nextRecoveries = options.modules.cashbook ? mergeById(recoveryVouchers, p.recoveryVouchers, mode) : recoveryVouchers;
      const nextSalesmen = options.modules.salesmanCredit ? mergeById(salesmen, p.salesmen, mode) : salesmen;

      const wantSmReps = options.modules.salesmanCredit;
      const wantMrReps = options.modules.medRepCredit;
      const incomingReps = p.salesReps.filter((r) => {
        if (r.id.startsWith('devo_sm_rep_')) return wantSmReps;
        if (r.id.startsWith('devo_mr_')) return wantMrReps;
        return wantSmReps || wantMrReps;
      });
      const nextSalesReps =
        wantSmReps || wantMrReps
          ? mergeById(
              salesReps,
              incomingReps,
              wantSmReps && wantMrReps ? mode : 'merge'
            )
          : salesReps;

      const wantNotes = options.modules.customers || options.modules.sales || options.modules.salesmanCredit || options.modules.medRepCredit;
      const incomingNotes = p.partyLedgerNotes.filter((n) => {
        if (n.id.startsWith('devo_open_p_')) return options.modules.customers;
        if (n.id.startsWith('devo_cn_') || n.id.startsWith('devo_inv_cr_')) return options.modules.sales;
        if (n.id.startsWith('devo_sm_bal_')) return options.modules.salesmanCredit;
        if (n.id.startsWith('devo_mr_bal_')) return options.modules.medRepCredit;
        return wantNotes;
      });
      const nextNotes = wantNotes ? mergeById(partyLedgerNotes, incomingNotes, mode === 'replace' && options.modules.customers && options.modules.sales ? 'replace' : 'merge') : partyLedgerNotes;

      setBanks(nextBanks);
      setCustomers(nextCustomers);
      setVendors(nextVendors);
      setPurchaseOrders(nextPOs);
      setProducts(nextProducts);
      setItemRates(nextItemRates);
      setStockBatches(nextBatches);
      setInvoices(nextInvoices);
      setDistributionSales(nextDistSales);
      setPharmaReturns(nextReturns);
      setCashBookEntries(nextCash);
      setExpenses(nextExpenses);
      setRecoveryVouchers(nextRecoveries);
      setSalesmen(nextSalesmen);
      setSalesReps(nextSalesReps);
      setPartyLedgerNotes(nextNotes);

      if (options.modules.journalVouchers) {
        const nextExt: ErpExtensionsState = {
          ...extensionsState,
          coaAccounts: mergeById(extensionsState.coaAccounts, p.coaAccounts, 'merge'),
          journalVouchers: mergeById(extensionsState.journalVouchers, p.journalVouchers, mode),
          updatedAt: new Date().toISOString(),
        };
        await handleUpdateExtensions(nextExt);
      }

      const fullTakeover = Boolean(options.fullTakeover && mode === 'replace');

      if (fullTakeover) {
        setCustomerTargets([]);
        setInvestments([]);
        setSalesRepTargets([]);
        setBookerOrders([]);
        setAttendanceLogs([]);
        setRepLocations([]);
        setSalarySlips([]);
        setCcvs([]);
        setCcvInvoiceLocks([]);
        setCcvNotifications([]);
        setWarehouseReceipts([]);
        setClaims([]);
        setClaimSettlements([]);
        setSalesOffers([]);
        setPdcCheques([]);
        setComplianceLogs([]);
        setBatchRecalls([]);
        setDamagedStock([]);
        setAvailabilities([]);
      }

      const devotechMeta: DevotechImportMeta = {
        importedAt: new Date().toISOString(),
        sourceFiles: scan.sourceFiles,
        applyMode: mode,
        replaceAll: fullTakeover,
        replacedModules: { ...options.modules },
        unmappedTables: scan.unmappedTables || [],
      };
      devotechMetaRef.current = devotechMeta;

      const mergedDataset: ErpBackupDataset = {
        settings,
        customers: nextCustomers,
        vendors: nextVendors,
        products: nextProducts,
        invoices: nextInvoices,
        purchaseOrders: nextPOs,
        expenses: nextExpenses,
        distributionSales: nextDistSales,
        stockBatches: nextBatches,
        itemRates: nextItemRates,
        customerTargets: fullTakeover ? [] : customerTargets,
        investments: fullTakeover ? [] : investments,
        cashBookEntries: nextCash,
        salesReps: nextSalesReps,
        salesRepTargets: fullTakeover ? [] : salesRepTargets,
        bookerOrders: fullTakeover ? [] : bookerOrders,
        attendanceLogs: fullTakeover ? [] : attendanceLogs,
        repLocations: fullTakeover ? [] : repLocations,
        recoveryVouchers: nextRecoveries,
        partyLedgerNotes: nextNotes,
        salarySlips: fullTakeover ? [] : salarySlips,
        ccvs: fullTakeover ? [] : ccvs,
        ccvInvoiceLocks: fullTakeover ? [] : ccvInvoiceLocks,
        ccvNotifications: fullTakeover ? [] : ccvNotifications,
        salesmen: nextSalesmen,
        warehouseReceipts: fullTakeover ? [] : warehouseReceipts,
        pharmaReturns: nextReturns,
        banks: nextBanks,
        devotechMeta,
      };

      const bundle = buildBackupBundle(mergedDataset, `${actor.displayName} (Devotech Import)`, 'manual');
      const [cacheRes, devoSnapRes, serverSyncRes] = await Promise.allSettled([
        profile ? saveOfflineDatasetCache(profile.uid, mergedDataset) : Promise.resolve(),
        saveDevotechSnapshot(mergedDataset),
        syncDevotechWorkspaceGzip(mergedDataset, true),
        saveBackupSnapshotToVault(bundle),
      ]);
      const offlineSaved =
        cacheRes.status === 'fulfilled' && devoSnapRes.status === 'fulfilled' && Boolean(devoSnapRes.value);
      const serverSyncVal =
        serverSyncRes.status === 'fulfilled' ? serverSyncRes.value : { ok: false, error: 'Sync failed' };
      const serverSynced = Boolean(serverSyncVal.ok);
      if (serverSynced) {
        lastServerMirrorAtRef.current = Date.now();
        recordSyncTimestamp(devotechMeta.importedAt);
      }

      const parts: string[] = [];
      if (options.modules.banks) parts.push(`${p.banks.length} banks`);
      if (options.modules.customers) parts.push(`${p.customers.length} customers`);
      if (options.modules.cashbook) parts.push(`${p.cashBookEntries.length} cash/bank entries`);
      if (options.modules.sales) parts.push(`${p.invoices.length} invoices & ${p.pharmaReturns.length} returns`);
      if (options.modules.salesmanCredit) parts.push(`${p.salesmen.length} salesmen`);
      if (options.modules.medRepCredit) parts.push(`${scan.totals.medRepCount} med.reps`);
      if (options.modules.purchases) parts.push(`${p.purchaseOrders.length} purchases`);
      if (options.modules.inventory) parts.push(`${p.products.length} items / ${p.stockBatches.length} batches`);
      if (options.modules.journalVouchers) parts.push(`${p.journalVouchers.length} JVs`);

      return {
        backupSaved,
        offlineSaved,
        serverSynced,
        serverSyncError: serverSyncVal.error,
        importedSummary: `Imported (${fullTakeover ? 'Full Portal Replace' : mode}): ${parts.join(', ')}.`,
      };
    },
    [
      actor.displayName,
      attendanceLogs,
      banks,
      bookerOrders,
      cashBookEntries,
      ccvInvoiceLocks,
      ccvNotifications,
      ccvs,
      customerTargets,
      customers,
      distributionSales,
      expenses,
      extensionsState,
      handleUpdateExtensions,
      investments,
      invoices,
      itemRates,
      partyLedgerNotes,
      pharmaReturns,
      products,
      profile,
      purchaseOrders,
      recoveryVouchers,
      repLocations,
      salarySlips,
      salesRepTargets,
      salesReps,
      salesmen,
      settings,
      stockBatches,
      vendors,
      warehouseReceipts,
    ]
  );

  // Auto-flush offline outbox when internet returns and refresh multi-device updates when returning to foreground
  useEffect(() => {
    const onOnline = () => {
      setSyncStatusError(null);
      void handleSyncOfflineQueue();
    };
    const onVisibilityChange = () => {
      if (document.hidden || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      const now = Date.now();
      if (now - lastForegroundSyncRef.current < 45_000) return;
      lastForegroundSyncRef.current = now;
      void handleSyncOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void handleSyncOfflineQueue();
    }
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [handleSyncOfflineQueue]);

  const ownMatchedRep = useMemo(() => {
    if (!profile) return null;
    if (staffSession?.repId) {
      const byId = salesReps.find((r) => r.id === staffSession.repId);
      if (byId) return byId;
    }
    const userEmailLower = (firebaseUser?.email || '').trim().toLowerCase();
    const userNameLower = (profile.displayName || '').trim().toLowerCase();
    return (
      salesReps.find(
        (r) =>
          (userEmailLower && r.email.trim().toLowerCase() === userEmailLower) ||
          (userNameLower && r.repName.trim().toLowerCase() === userNameLower)
      ) || null
    );
  }, [profile, staffSession?.repId, firebaseUser?.email, salesReps]);

  const [cpClockTick, setCpClockTick] = useState(0);
  const [quickCpBusy, setQuickCpBusy] = useState(false);

  const ownTodayStatus = useMemo(() => {
    if (!profile) return { todayKey: '', todayLog: null, scheduledAreaToday: '', nineAmDue: false, fivePmDue: false };
    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const todayLog =
      attendanceLogs.find(
        (l) =>
          (l.uid === profile.uid || (ownMatchedRep && l.repId === ownMatchedRep.id)) &&
          l.dateKey === todayKey
      ) || null;
    const scheduledAreaToday = getScheduledAreaForDate(ownMatchedRep, todayKey);
    return {
      todayKey,
      todayLog,
      scheduledAreaToday,
      nineAmDue: isNineAmReminderDue({ now, todayLog, scheduledAreaToday }),
      fivePmDue: isFivePmReminderDue({ now, todayLog, scheduledAreaToday }),
    };
  }, [profile, attendanceLogs, ownMatchedRep, cpClockTick]);

  // Daily 9:00 AM Hazri & 5:00 PM CP Automatic Reminders for ALL active staff (Admin, Yasir, Managers & MRs)
  useEffect(() => {
    if (!authReady || !profile || profile.status !== 'active') return;

    const checkCpAlerts = () => {
      setCpClockTick((t) => t + 1);
      const now = new Date();
      const todayKey = getLocalDateKey(now);
      const todayLog =
        attendanceLogs.find(
          (l) =>
            (l.uid === profile.uid || (ownMatchedRep && l.repId === ownMatchedRep.id)) &&
            l.dateKey === todayKey
        ) || null;
      const scheduledAreaToday = getScheduledAreaForDate(ownMatchedRep, todayKey);
      const areaHint = scheduledAreaToday ? ` · Route: ${scheduledAreaToday}` : '';

      if (
        isNineAmReminderDue({ now, todayLog, scheduledAreaToday }) &&
        !hasSentNineAmNotifToday(profile.uid, todayKey)
      ) {
        markNineAmNotifSentToday(profile.uid, todayKey);
        playReminderChime();
        void sendAttendanceNotification({
          title: '9:00 AM Fingerprint Hazri Lazmi Alert',
          body: `Assalam-o-Alaikum ${ownMatchedRep?.repName || profile.displayName}, please mark your 9:00 AM mobile hazri now.${areaHint}`,
          tag: `atlas-9am-${todayKey}`,
        });
      }

      if (
        isFivePmReminderDue({ now, todayLog, scheduledAreaToday }) &&
        !hasSentFivePmNotifToday(profile.uid, todayKey)
      ) {
        markFivePmNotifSentToday(profile.uid, todayKey);
        playReminderChime();
        void sendAttendanceNotification({
          title: '5:00 PM Mandatory CP Alert',
          body: `Assalam-o-Alaikum ${ownMatchedRep?.repName || profile.displayName}, sham 5:00 PM ki CP (closing check-in) lazmi lagwayein.${areaHint}`,
          tag: `atlas-5pm-${todayKey}`,
        });
      }
    };

    checkCpAlerts();
    const timer = setInterval(checkCpAlerts, 60000);
    return () => clearInterval(timer);
  }, [authReady, profile, ownMatchedRep, attendanceLogs]);

  // Keep latest dataset ref so 15-minute auto-backup interval reads fresh state without resetting timer
  const latestBackupDatasetRef = useRef<ErpBackupDataset | null>(null);
  useEffect(() => {
    latestBackupDatasetRef.current = {
      settings,
      customers,
      vendors,
      products,
      invoices,
      purchaseOrders,
      expenses,
      distributionSales,
      stockBatches,
      itemRates,
      customerTargets,
      investments,
      cashBookEntries,
      salesReps,
      salesRepTargets,
      bookerOrders,
      attendanceLogs,
      repLocations,
      recoveryVouchers,
      partyLedgerNotes,
      salarySlips,
      ccvs,
      ccvInvoiceLocks,
      ccvNotifications,
      salesmen,
      warehouseReceipts,
      pharmaReturns,
      banks,
      devotechMeta: devotechMetaRef.current,
    };
  }, [
    settings,
    customers,
    vendors,
    products,
    invoices,
    purchaseOrders,
    expenses,
    distributionSales,
    stockBatches,
    itemRates,
    customerTargets,
    investments,
    cashBookEntries,
    salesReps,
    salesRepTargets,
    bookerOrders,
    attendanceLogs,
    repLocations,
    recoveryVouchers,
    partyLedgerNotes,
    salarySlips,
    ccvs,
    ccvInvoiceLocks,
    ccvNotifications,
    salesmen,
    warehouseReceipts,
    pharmaReturns,
    banks,
  ]);

  // Trigger browser alert & chime once per newly arrived unseen warehouse CCV notification
  useEffect(() => {
    if (!authReady || !profile || profile.status !== 'active' || effectiveRole === 'employee') return;
    if (!canAccessModule(effectiveRole, 'ccv_warehouse', customModules)) return;
    const unseen = ccvNotifications.filter((n) => n.status !== 'seen');
    for (const notif of unseen) {
      if (alertedCcvNotifIdsRef.current.has(notif.id)) continue;
      alertedCcvNotifIdsRef.current.add(notif.id);
      playReminderChime();
      void sendAttendanceNotification({
        title: `Warehouse Alert: ${notif.ccvNumber}`,
        body: notif.message,
        tag: `ccv-wh-${notif.id}`,
      });
    }
  }, [authReady, profile, effectiveRole, customModules, ccvNotifications]);

  const handleUpdateBackupPrefs = useCallback((next: BackupPreferences) => {
    setBackupPrefs(next);
    saveBackupPreferences(next);
  }, []);

  // Register automatic pre-update database backup handler (IndexedDB vault + local server disk)
  useEffect(() => {
    updateManager.registerPreUpdateBackupHandler(async () => {
      const ds = latestBackupDatasetRef.current;
      if (!ds) return { snapshotId: null, totalRecords: 0 };
      const bundle = buildBackupBundle(
        ds,
        profile?.displayName || 'Pre-Update Auto-Backup',
        'pre_update'
      );
      const saved = await saveBackupSnapshotToVault(bundle);
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        await saveBackupToServer(bundle).catch(() => null);
      }
      if (profile?.uid) {
        await saveOfflineDatasetCache(profile.uid, ds).catch(() => {});
      }
      return {
        snapshotId: saved?.id || null,
        totalRecords: bundle.totalRecords,
      };
    });
    return () => {
      updateManager.registerPreUpdateBackupHandler(null);
    };
  }, [profile?.displayName, profile?.uid]);

  // 30-Minute Automatic Backup Scheduler (Saved to Local Server Disk + Offline Vault)
  useEffect(() => {
    if (
      !authReady ||
      !profile ||
      profile.status !== 'active' ||
      !rbac.canManageBackup(effectiveRole) ||
      !backupPrefs.autoVault15m
    ) {
      setNextAutoBackupAt(null);
      return;
    }

    setNextAutoBackupAt(Date.now() + BACKUP_INTERVAL_MS);

    const timer = setInterval(async () => {
      const ds = latestBackupDatasetRef.current;
      if (!ds) return;
      const bundle = buildBackupBundle(ds, profile.displayName || 'Auto Backup (30m)', 'auto_30m');
      await saveBackupSnapshotToVault(bundle);
      await saveBackupToServer(bundle).catch(() => null);
      if (backupPrefs.autoDownload15m) {
        downloadBackupJson(bundle);
      }
      const nextPrefs: BackupPreferences = {
        ...backupPrefs,
        lastBackupAt: bundle.createdAt,
      };
      setBackupPrefs(nextPrefs);
      saveBackupPreferences(nextPrefs);
      setNextAutoBackupAt(Date.now() + BACKUP_INTERVAL_MS);
    }, BACKUP_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [
    authReady,
    profile?.status,
    profile?.displayName,
    effectiveRole,
    backupPrefs.autoVault15m,
    backupPrefs.autoDownload15m,
  ]);

  useEffect(() => {
    if (!canAccessModule(effectiveRole, activeModule, customModules)) {
      const preferredWarehouse = canAccessModule(effectiveRole, 'warehouse_receipts', customModules)
        ? 'warehouse_receipts'
        : null;
      const preferredBookerPortal =
        effectiveRole === 'employee' &&
        canAccessModule(effectiveRole, 'salesman_portal', customModules) &&
        !canAccessModule(effectiveRole, 'booker', customModules)
          ? 'salesman_portal'
          : null;
      const preferredOfficeHazri =
        effectiveRole === 'employee' &&
        canAccessModule(effectiveRole, 'office_geofence_hazri', customModules) &&
        !canAccessModule(effectiveRole, 'salesman_portal', customModules) &&
        !canAccessModule(effectiveRole, 'booker', customModules)
          ? 'office_geofence_hazri'
          : null;
      const firstAllowed =
        preferredWarehouse ||
        preferredBookerPortal ||
        preferredOfficeHazri ||
        ALL_MODULES_META.find((m) => canAccessModule(effectiveRole, m.id, customModules))?.id ||
        'booker';
      setActiveModule(firstAllowed);
    }
  }, [effectiveRole, activeModule, customModules]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="text-sm font-medium text-slate-700">Initializing secure session...</div>
          <div className="text-[11px] text-slate-400">Offline-Ready Boot</div>
          <button
            type="button"
            onClick={forceAuthReady}
            className="mt-1 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors"
          >
            Open Login Screen
          </button>
        </div>
      </div>
    );
  }

  if (!profile) {
    return <LoginScreen />;
  }

  if (profile.status === 'suspended') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <ShieldOff className="w-8 h-8 text-red-600 mx-auto mb-4" />
          <h1 className="text-lg font-bold text-slate-900 mb-2">Account Access Suspended</h1>
          <p className="text-sm text-slate-600 mb-6">
            Your {erpName} account has been suspended by an Administrator. Contact your organization admin to restore workspace permissions.
          </p>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    );
  }

  const handleSeedStarterData = async () => {
    setSeeding(true);
    try {
      await seedStarterErpData(actor);
      await loadWorkspaceData();
    } finally {
      setSeeding(false);
    }
  };

  const handleLoadDistributionSample = async () => {
    setLoadingDistribution(true);
    try {
      await loadAttachedDistributionDataset(actor);
      await loadWorkspaceData();
    } finally {
      setLoadingDistribution(false);
    }
  };

  return (
    <WhatsAppShareProvider
      companyName={companyDisplayName}
      customers={customers}
      salesReps={salesReps}
      distributionSales={distributionSales}
    >
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Enterprise Desktop ERP Header */}
        <header className="bg-white border-b border-slate-200 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-4 sticky top-0 z-40 print:hidden">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-1.5 -ml-1 text-slate-600 hover:text-slate-900 rounded-lg shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h1 className="font-display text-xs sm:text-base font-bold tracking-tight text-slate-900 truncate">
                  {brand.headerTitle}
                </h1>
                <span className="hidden sm:inline text-slate-300">|</span>
                <span className="hidden sm:inline text-xs font-semibold text-slate-700 truncate">
                  {companyDisplayName}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] sm:text-[11px] text-slate-500 mt-0.5">
                <span className="font-mono text-slate-600">
                  Build #{APP_BUILD_NUMBER} · {APP_BUILD_DATE}
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-700 font-medium truncate">
                  {MODULE_TITLES[activeModule]}
                </span>
              </div>
            </div>
          </div>

          <div className="w-full sm:w-auto flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            <div className="flex items-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 whitespace-nowrap">
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  isOnline ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {isOnline ? <Wifi className="w-3.5 h-3.5 shrink-0" /> : <WifiOff className="w-3.5 h-3.5 shrink-0" />}
                <span>{isOnline ? 'Online' : 'Offline Mode'}</span>
              </span>
              {pendingOutboxCount > 0 && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="font-mono tabular-nums font-semibold text-amber-700">
                    {pendingOutboxCount} queued
                  </span>
                </>
              )}
              <span className="hidden xl:inline text-slate-300">|</span>
              <span className="hidden xl:inline">
                Sync:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {syncingOutbox
                    ? 'Syncing...'
                    : lastSyncedAt
                    ? new Date(lastSyncedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'Not synced'}
                </strong>
              </span>
              <span className="hidden xl:inline text-slate-300">|</span>
              <span className="hidden xl:inline">
                Role: <strong className="text-slate-900">{ROLE_META[effectiveRole].label}</strong>
                {simulatedRole ? ' (Preview)' : ''}
              </span>
              <span className="hidden xl:inline text-slate-300">|</span>
              <span className="hidden xl:inline font-mono">{settings.currency}</span>
            </div>

            {canAccessModule(effectiveRole, 'short_expiry', customModules) &&
              expiryAlertSummary.attentionCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveModule('short_expiry')}
                  title="Open Expired & Short-Expiry Stock Reminders"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                    expiryAlertSummary.expired.length > 0
                      ? 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                      : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-mono tabular-nums">
                    {expiryAlertSummary.expired.length > 0
                      ? `${expiryAlertSummary.expired.length} Exp`
                      : ''}
                    {expiryAlertSummary.expired.length > 0 &&
                    expiryAlertSummary.critical.length + expiryAlertSummary.short.length > 0
                      ? ' · '
                      : ''}
                    {expiryAlertSummary.critical.length + expiryAlertSummary.short.length > 0
                      ? `${expiryAlertSummary.critical.length + expiryAlertSummary.short.length} Short`
                      : ''}
                  </span>
                </button>
              )}

            {isOnline && (
              <button
                type="button"
                onClick={() => void handleSyncOfflineQueue({ interactive: true })}
                disabled={syncingOutbox}
                title="Flush queued offline records and pull latest cloud updates"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingOutbox ? 'animate-spin' : ''}`} />
                <span>
                  {syncingOutbox
                    ? 'Syncing...'
                    : pendingOutboxCount > 0
                    ? `Sync Now (${pendingOutboxCount})`
                    : 'Sync Now'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                updateState.updateAvailable
                  ? updateState.status === 'waiting_unsaved'
                    ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    : 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title="Check for updates, view version history, and manage pre-update backups"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${updateState.status === 'checking' ? 'animate-spin' : ''}`} />
              <span>
                {updateState.updateAvailable
                  ? updateState.status === 'waiting_unsaved'
                    ? 'Update Queued'
                    : 'Update Ready'
                  : updateState.currentRevision}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFeatureSearchOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              title="Feature Search Engine (Press F anytime to search any menu, report, invoice, or party)"
            >
              <Search className="w-3.5 h-3.5 text-emerald-400" />
              <span>Search Features</span>
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-700 text-slate-100 rounded">
                {FEATURE_SEARCH_SHORTCUT}
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setShortcutsModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
              title="Keyboard Short Keys (Press ? anytime, F for Search Engine, or type A1 for Invoices)"
            >
              <Keyboard className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Keys</span>
              {keyChordBuffer ? (
                <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-amber-100 text-amber-900 rounded">
                  {keyChordBuffer}...
                </kbd>
              ) : (
                <kbd className="px-1 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-600 rounded">
                  A1
                </kbd>
              )}
            </button>

            {authMode === 'google' && profile.role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  setOfflinePinInput('');
                  setOfflinePinConfirm('');
                  setOfflinePinFeedback(null);
                  setOfflinePinModalOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  currentGoogleOfflineMeta?.hasPin
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                }`}
                title="Set or update your Offline Admin PIN so you can sign in without internet"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{currentGoogleOfflineMeta?.hasPin ? 'Offline PIN On' : 'Set Offline PIN'}</span>
              </button>
            )}

            <PWAInstallButton erpName={erpName} onCacheOfflineNow={handleCacheOfflineNow} />
            {effectiveRole === 'employee' ? (
              canAccessModule(effectiveRole, 'salesman_portal', customModules) &&
              !canAccessModule(effectiveRole, 'booker', customModules) ? (
                <button
                  type="button"
                  onClick={() => setActiveModule(activeModule === 'salesman_portal' ? 'field_recovery' : 'salesman_portal')}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {activeModule === 'salesman_portal' ? 'Recovery Requests' : 'Booker Portal'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveModule(activeModule === 'booker' ? 'mr_sales' : 'booker')}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {activeModule === 'booker' ? 'Area & Party Sales' : 'My Targets & CP'}
                </button>
              )
            ) : (
              canAccessModule(effectiveRole, 'booker', customModules) && (
                <button
                  type="button"
                  onClick={() =>
                    setActiveModule(
                      activeModule === 'booker' && canAccessModule(effectiveRole, 'investments', customModules)
                        ? 'investments'
                        : 'booker'
                    )
                  }
                  className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {activeModule === 'booker' && canAccessModule(effectiveRole, 'investments', customModules)
                    ? 'Investments & Doctors'
                    : 'Mobile Hazri & Booker'}
                </button>
              )
            )}
            {profile.role === 'admin' && (
              <select
                aria-label="Preview Role Workspace"
                value={simulatedRole ?? 'admin'}
                onChange={(e) => {
                  const next = e.target.value as UserRole;
                  setSimulatedRole(next === 'admin' ? null : next);
                  if (!canAccessModule(next, activeModule)) {
                    const firstMod =
                      ALL_MODULES_META.find((m) => canAccessModule(next, m.id))?.id || 'dashboard';
                    setActiveModule(firstMod);
                  }
                }}
                className="px-2 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="admin">Admin View</option>
                <option value="manager">Manager Preview</option>
                <option value="employee">Employee Preview</option>
              </select>
            )}

            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <Sidebar
          activeModule={activeModule}
          onSelectModule={setActiveModule}
          companyName={companyDisplayName}
          erpName={erpName}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
          shortcutMap={shortcutMap}
          onOpenShortcuts={() => setShortcutsModalOpen(true)}
          ccvLabel={settings.ccvLabel || 'CCV'}
          unreadCcvNotifCount={ccvNotifications.filter((n) => n.status !== 'seen').length}
          warehouseReceiptsForwardedCount={warehouseReceipts.filter((r) => r.status === 'forwarded_to_it').length}
          expiryAlertCount={expiryAlertSummary.attentionCount}
          hasExpiredStock={expiryAlertSummary.expired.length > 0}
          licenseAlertCount={licenseAlertSummary.attentionCount}
          hasExpiredLicense={licenseAlertSummary.expired.length > 0}
          pendingReturnCount={
            effectiveRole === 'employee'
              ? pharmaReturns.filter((r) => r.status === 'pending' && r.returnType === 'sales_return' && r.createdBy === actor.uid).length
              : pharmaReturns.filter((r) => r.status === 'pending' && r.returnType === 'sales_return').length
          }
          pendingTransferOutCount={
            effectiveRole === 'employee'
              ? pharmaReturns.filter((r) => r.status === 'pending' && r.returnType === 'company_return' && r.createdBy === actor.uid).length
              : pharmaReturns.filter((r) => r.status === 'pending' && r.returnType === 'company_return').length
          }
          activeRecallCount={batchRecalls.filter((r) => r.status === 'active').length}
          damageHoldCount={damagedStock.filter((d) => d.status === 'in_damage' || d.status === 'partial_out').length}
          isOnline={isOnline}
          pendingOutboxCount={pendingOutboxCount}
          syncingOutbox={syncingOutbox}
          lastSyncedAt={lastSyncedAt}
          onSyncNow={() => handleSyncOfflineQueue({ interactive: true })}
          portalReadOnly={portalReadOnly}
        />

        {/* Online Reconnect Verification Banner when signed in via Offline PIN or Offline Reload */}
        {isOnline && isOfflineSession && (
          <div className="bg-blue-50 border-b border-blue-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-950">
            <div className="flex items-center gap-2 font-medium min-w-0">
              <Wifi className="w-4 h-4 text-blue-700 shrink-0" />
              <span>
                {authMode === 'offline_admin'
                  ? `Internet wapis aa gaya hai (${activeGoogleEmail}). Offline entries (${pendingOutboxCount} pending) cloud par sync karne ke liye Google session verify karein.`
                  : `Internet wapis aa gaya hai (${staffSession?.username || profile.displayName}). Pending entries (${pendingOutboxCount}) sync karne ke liye apna password dubara verify karein.`}
              </span>
            </div>
            {authMode === 'offline_admin' ? (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded-md whitespace-nowrap shrink-0"
              >
                Verify Google &amp; Sync
              </button>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!staffReconnectPwd) return;
                  setStaffReconnectBusy(true);
                  setStaffReconnectErr(null);
                  try {
                    await verifyPendingStaffOnline(staffReconnectPwd);
                    setStaffReconnectPwd('');
                  } catch (err) {
                    setStaffReconnectErr(err instanceof Error ? err.message : 'Verification failed.');
                  } finally {
                    setStaffReconnectBusy(false);
                  }
                }}
                className="flex flex-wrap items-center gap-2 shrink-0"
              >
                <input
                  type="password"
                  required
                  value={staffReconnectPwd}
                  onChange={(e) => setStaffReconnectPwd(e.target.value)}
                  placeholder="Staff password"
                  className="px-2.5 py-1 text-xs border border-blue-300 rounded-md bg-white text-slate-900"
                />
                <button
                  type="submit"
                  disabled={staffReconnectBusy}
                  className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold rounded-md whitespace-nowrap"
                >
                  {staffReconnectBusy ? 'Syncing...' : 'Reconnect & Sync'}
                </button>
                {staffReconnectErr && (
                  <span className="text-[11px] font-semibold text-red-700">{staffReconnectErr}</span>
                )}
              </form>
            )}
          </div>
        )}

        {/* Non-disruptive Software Update Notification Banner */}
        {updateState.updateAvailable && (
          <div
            className={`border-b px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs ${
              updateState.status === 'waiting_unsaved'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-blue-50 border-blue-200 text-blue-950'
            }`}
          >
            <div className="flex items-center gap-2 font-medium min-w-0">
              <ArrowDownToLine className="w-4 h-4 shrink-0" />
              <span className="truncate">{updateState.statusMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 rounded-md"
              >
                Release Notes
              </button>
              {updateState.unsavedScopes.length === 0 && (
                <button
                  type="button"
                  onClick={() => void updateManager.applyUpdateSafely(false)}
                  className="px-3 py-1 text-[11px] font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-md"
                >
                  Backup &amp; Apply Update
                </button>
              )}
              <button
                type="button"
                onClick={() => updateManager.dismissUpdateBanner()}
                className="px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 rounded-md"
              >
                Later
              </button>
            </div>
          </div>
        )}

        {/* Sticky Global Mandatory 9 AM / 5 PM CP Banner for Every Staff Member (Admin, Yasir, Managers & MRs) */}
        {(ownTodayStatus.nineAmDue || ownTodayStatus.fivePmDue) && (
          <div className="bg-amber-50 border-b border-amber-300 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-amber-950 font-medium">
              <BellRing className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {ownTodayStatus.fivePmDue
                  ? `5:00 PM Mandatory CP Pending (${profile.displayName}) — Closing check-in lazmi lagwayein.`
                  : `9:00 AM Fingerprint Hazri Pending (${profile.displayName}) — Aaj ki mobile hazri abhi tak nahi lagi.`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {ownTodayStatus.nineAmDue && (
                <button
                  type="button"
                  disabled={quickCpBusy}
                  onClick={async () => {
                    setQuickCpBusy(true);
                    try {
                      const bio = await verifyDeviceFingerprint(actor.uid, firebaseUser?.email || '', actor.displayName);
                      if (!bio.verified) return;
                      const [gps, tel] = await Promise.all([captureCurrentPosition(), readDeviceTelemetry()]);
                      await recordFingerprintAttendance(actor, {
                        rep: ownMatchedRep,
                        authMethod: bio.authMethod,
                        credentialId: bio.credentialId,
                        lat: gps.lat,
                        lng: gps.lng,
                        accuracyMeters: gps.accuracyMeters,
                        notes: bio.note,
                        batteryPct: tel.batteryPct,
                        batteryCharging: tel.batteryCharging,
                        networkType: tel.networkType,
                        downlinkMbps: tel.downlinkMbps,
                        isOnline: tel.isOnline,
                      });
                      await loadWorkspaceData();
                    } catch {
                      setActiveModule('booker');
                    } finally {
                      setQuickCpBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg disabled:opacity-50"
                >
                  <Fingerprint className="w-3.5 h-3.5" />
                  <span>Mark 9 AM Hazri</span>
                </button>
              )}
              {ownTodayStatus.fivePmDue && (
                <button
                  type="button"
                  disabled={quickCpBusy}
                  onClick={async () => {
                    setQuickCpBusy(true);
                    try {
                      const [gps, tel] = await Promise.all([
                        captureCurrentPosition().catch(() => ({ lat: undefined, lng: undefined, accuracyMeters: undefined })),
                        readDeviceTelemetry(),
                      ]);
                      await recordEveningCpAttendance(actor, {
                        rep: ownMatchedRep,
                        lat: gps.lat,
                        lng: gps.lng,
                        accuracyMeters: gps.accuracyMeters,
                        batteryPct: tel.batteryPct,
                        batteryCharging: tel.batteryCharging,
                        networkType: tel.networkType,
                        downlinkMbps: tel.downlinkMbps,
                        isOnline: tel.isOnline,
                      });
                      await loadWorkspaceData();
                    } catch {
                      setActiveModule('booker');
                    } finally {
                      setQuickCpBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Mark 5 PM CP</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveModule('booker')}
                className="px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg"
              >
                Open Screen
              </button>
            </div>
          </div>
        )}

        {quotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-300 px-6 py-2.5 text-xs text-amber-950 font-medium">
            Google Maps Demo Key Quota Exceeded: You have exceeded the daily free tier quota for Google Maps. Visit the{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-900"
            >
              maps developer site
            </a>{' '}
            to learn how to switch to a Google Cloud API key.
          </div>
        )}

        {portalReadOnly && (
          <div className="bg-amber-50 border-b border-amber-300 px-4 sm:px-6 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span className="font-bold text-amber-900">Devotech Reporting &amp; Tracking Portal</span>
              <span className="text-amber-800">
                — Working Devotech mein hogi; is ERP mein sirf Reporting, Tracking &amp; Daily SQL Import active hain (Invoice / Cash Receipt band).
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {canAccessModule(effectiveRole, 'devotech_reports', customModules) && (
                <button
                  type="button"
                  onClick={() => setActiveModule('devotech_reports')}
                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                >
                  Open Reports
                </button>
              )}
              {effectiveRole === 'admin' && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveModule('devotech_import')}
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                  >
                    Upload SQL
                  </button>
                  <button
                    type="button"
                    disabled={togglingPortalMode}
                    onClick={() => void handleTogglePortalReadOnly(false)}
                    className="px-2.5 py-1 text-[11px] font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md disabled:opacity-50"
                  >
                    {togglingPortalMode ? 'Updating...' : 'Entries On Karein'}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <MRScreenshotGuard
          active={effectiveRole === 'employee'}
          userLabel={profile.displayName}
          brandName={erpName}
        >
        <main className="flex-1 px-3 sm:px-5 py-4 w-full">
          {actionBanner && (
            <div
              className={`mb-4 px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
                actionBanner.tone === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{actionBanner.message}</span>
              <button
                type="button"
                onClick={() => setActionBanner(null)}
                className="text-current opacity-70 hover:opacity-100 font-bold"
              >
                ×
              </button>
            </div>
          )}
          {activeModule === 'dashboard' && (
            <DashboardView
              role={effectiveRole}
              erpName={erpName}
              companyName={settings.companyName}
              currency={settings.currency}
              loading={loadingData}
              seeding={seeding}
              loadingDistribution={loadingDistribution}
              customers={customers}
              vendors={vendors}
              products={products}
              invoices={invoices}
              purchaseOrders={purchaseOrders}
              expenses={expenses}
              distributionSales={distributionSales}
              stockBatches={stockBatches}
              customerTargets={customerTargets}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              investments={investments}
              cashBookEntries={cashBookEntries}
              recoveryVouchers={recoveryVouchers}
              onNavigate={setActiveModule}
              onSeedData={handleSeedStarterData}
              onLoadDistributionSample={handleLoadDistributionSample}
              onRefresh={loadWorkspaceData}
              expiryAlertSummary={
                canAccessModule(effectiveRole, 'short_expiry', customModules)
                  ? expiryAlertSummary
                  : undefined
              }
              expiryBannerSnoozed={expiryBannerSnoozed}
              onSnoozeExpiryBanner={() => {
                snoozeExpiryBannerToday(todayIsoKey);
                setExpiryBannerSnoozed(true);
              }}
            />
          )}

          {activeModule === 'distribution' && (
            <DistributionReportsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              customers={customers}
              sales={distributionSales}
              stockBatches={stockBatches}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              customerTargets={customerTargets}
              salesReps={salesReps}
              invoices={effectiveRole === 'admin' ? invoices : []}
              claims={claims}
              pharmaReturns={pharmaReturns}
              onReload={loadWorkspaceData}
              onAddCompany={rbac.canEditNetRates(effectiveRole) ? handleAddCompany : undefined}
            />
          )}

          {activeModule === 'ssr' && (
            <SSRReportView
              role={effectiveRole}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              customers={customers}
              distributionSales={distributionSales}
              invoices={effectiveRole === 'admin' ? invoices : []}
              invoiceItemsById={effectiveRole === 'admin' ? invoiceItemsById : {}}
              pharmaReturns={pharmaReturns}
              stockBatches={stockBatches}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              salesReps={salesReps}
              onOpenAutoMail={() => setActiveModule('automail_policy')}
            />
          )}

          {activeModule === 'sales_drops' && (
            <SalesDropsFocusView
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              customers={customers}
              sales={distributionSales}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              salesReps={salesReps}
            />
          )}

          {activeModule === 'targets' && (
            <TargetsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              customers={customers}
              sales={distributionSales}
              customerTargets={customerTargets}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'mr_targets' && (
            <MRTargetsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              sales={distributionSales}
              products={products}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              salesReps={salesReps}
              salesRepTargets={salesRepTargets}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'investments' && (
            <InvestmentsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              customers={customers}
              sales={distributionSales}
              investments={investments}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'investor_portal' && canAccessModule(effectiveRole, 'investor_portal', customModules) && (
            <InvestorPortalView
              role={effectiveRole}
              actorName={actor.displayName}
              companyName={companyDisplayName}
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
            />
          )}

          {activeModule === 'cashbook' && (
            <CashBookView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              customers={customers}
              vendors={vendors}
              distributionSales={distributionSales}
              entries={cashBookEntries}
              banks={banks}
              periodLockDate={settings.periodLockDate}
              onReload={loadWorkspaceData}
              onOpenBanks={() => setActiveModule('banks')}
            />
          )}

          {activeModule === 'payment_out' && canAccessModule(effectiveRole, 'payment_out', customModules) && (
            <PaymentOutView
              role={effectiveRole}
              actor={actor}
              settings={settings}
              companies={effectiveCompanies}
              vendors={vendors}
              purchaseOrders={purchaseOrders}
              banks={banks}
              customers={customers}
              distributionSales={distributionSales}
              entries={cashBookEntries}
              onReload={loadWorkspaceData}
              onOpenBanks={() => setActiveModule('banks')}
            />
          )}

          {activeModule === 'banks' && canAccessModule(effectiveRole, 'banks', customModules) && (
            <BanksView
              role={effectiveRole}
              actor={actor}
              settings={settings}
              banks={banks}
              cashBookEntries={cashBookEntries}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'claims' && canAccessModule(effectiveRole, 'claims', customModules) && (
            <CustomerClaimsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              salesReps={salesReps}
              claims={claims}
              settlements={claimSettlements}
              onReload={loadWorkspaceData}
              onOpenSettlementForClaim={(claimId) => {
                setPendingSettleClaimId(claimId);
                setActiveModule('claim_settlements');
              }}
              onOpenFullDiscountClaimReport={() => setActiveModule('discount_claim_report')}
            />
          )}

          {activeModule === 'claim_settlements' && canAccessModule(effectiveRole, 'claim_settlements', customModules) && (
            <ClaimSettlementsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              claims={claims}
              settlements={claimSettlements}
              products={products}
              vendors={vendors}
              banks={banks}
              cashBookEntries={cashBookEntries}
              initialClaimId={pendingSettleClaimId}
              onClearInitialClaim={() => setPendingSettleClaimId(null)}
              onReload={loadWorkspaceData}
              onOpenBanks={() => setActiveModule('banks')}
            />
          )}

          {activeModule === 'sales_offers' && canAccessModule(effectiveRole, 'sales_offers', customModules) && (
            <SalesOffersView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              customers={customers}
              distributionSales={distributionSales}
              products={products}
              stockBatches={stockBatches}
              salesReps={salesReps}
              salesmen={salesmen}
              offers={salesOffers}
              onReload={loadWorkspaceData}
              onOpenExpiryOffers={() => setActiveModule('expiry_offers')}
            />
          )}

          {activeModule === 'expiry_offers' && canAccessModule(effectiveRole, 'expiry_offers', customModules) && (
            <ExpiryOffersView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              customers={customers}
              distributionSales={distributionSales}
              products={products}
              stockBatches={stockBatches}
              salesReps={salesReps}
              salesmen={salesmen}
              offers={salesOffers}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'short_expiry' && canAccessModule(effectiveRole, 'short_expiry', customModules) && (
            <ShortExpiryView
              companyName={settings.companyName}
              currency={settings.currency}
              stockBatches={stockBatches}
              alertDays={expiryAlertDays}
              onChangeAlertDays={setExpiryAlertDays}
              onOpenExpiryOffers={() => setActiveModule('expiry_offers')}
              onOpenInventory={() => setActiveModule('inventory')}
            />
          )}

          {activeModule === 'warehouse_receipts' && canAccessModule(effectiveRole, 'warehouse_receipts', customModules) && (
            <WarehouseReceiptsView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              stockBatches={stockBatches}
              warehouseReceipts={warehouseReceipts}
              customers={customers}
              distributionSales={distributionSales}
              pharmaReturns={pharmaReturns}
              alertDays={expiryAlertDays}
              onChangeAlertDays={setExpiryAlertDays}
              unreadCcvNotifCount={ccvNotifications.filter((n) => n.status !== 'seen').length}
              pendingCcvCount={ccvs.filter((c) => c.status !== 'Handed Over' && c.status !== 'Cancelled' && c.status !== 'Draft').length}
              handedOverCcvCount={ccvs.filter((c) => c.status === 'Handed Over').length}
              totalCcvCount={ccvs.length}
              ccvLabel={settings.ccvLabel || 'CCV'}
              allowedModules={customModules}
              onOpenCcvWarehouse={() => setActiveModule('ccv_warehouse')}
              onNavigateModule={setActiveModule}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'license_alerts' && canAccessModule(effectiveRole, 'license_alerts', customModules) && (
            <LicenseAlertsView
              customers={customers}
              alertDays={licenseAlertDays}
              onChangeAlertDays={setLicenseAlertDays}
            />
          )}

          {activeModule === 'reorder_planner' && canAccessModule(effectiveRole, 'reorder_planner', customModules) && (
            <ReorderPlannerView
              currency={settings.currency}
              products={products}
              stockBatches={stockBatches}
              distributionSales={distributionSales}
              onOpenProcurement={() => setActiveModule('procurement')}
            />
          )}

          {activeModule === 'returns_hub' && canAccessModule(effectiveRole, 'returns_hub', customModules) && (
            <ReturnsHubView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              invoiceItemsById={invoiceItemsById}
              products={products}
              stockBatches={stockBatches}
              returnsList={pharmaReturns}
              salesmen={salesmen}
              salesReps={salesReps}
              mode="sales_return"
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'transfer_out' && canAccessModule(effectiveRole, 'transfer_out', customModules) && (
            <ReturnsHubView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              invoiceItemsById={invoiceItemsById}
              products={products}
              stockBatches={stockBatches}
              returnsList={pharmaReturns}
              salesmen={salesmen}
              salesReps={salesReps}
              mode="transfer_out"
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'pdc_tracker' && canAccessModule(effectiveRole, 'pdc_tracker', customModules) && (
            <PdcTrackerView
              role={effectiveRole}
              actor={actor}
              currency={settings.currency}
              companies={effectiveCompanies}
              banks={banks}
              customers={customers}
              cheques={pdcCheques}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'aging_profit' && canAccessModule(effectiveRole, 'aging_profit', customModules) && (
            <AgingProfitView
              companyName={settings.companyName}
              currency={settings.currency}
              customers={customers}
              invoices={invoices}
              recoveryVouchers={recoveryVouchers}
              distributionSales={distributionSales}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
            />
          )}

          {activeModule === 'compliance_log' && canAccessModule(effectiveRole, 'compliance_log', customModules) && (
            <ComplianceLogView
              role={effectiveRole}
              actor={actor}
              logs={complianceLogs}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'batch_recall' && canAccessModule(effectiveRole, 'batch_recall', customModules) && (
            <BatchRecallView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              products={products}
              stockBatches={stockBatches}
              distributionSales={distributionSales}
              customers={customers}
              recalls={batchRecalls}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'damage_stock' && canAccessModule(effectiveRole, 'damage_stock', customModules) && (
            <DamageStockView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              companies={effectiveCompanies}
              products={products}
              stockBatches={stockBatches}
              damagedList={damagedStock}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'party_ledger' && canAccessModule(effectiveRole, 'party_ledger', customModules) && (
            <PartyLedgerView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              recoveryVouchers={recoveryVouchers}
              partyLedgerNotes={partyLedgerNotes}
              cashBookEntries={cashBookEntries}
              salesReps={salesReps}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'cash_receipt' && canAccessModule(effectiveRole, 'cash_receipt', customModules) && (
            <CashReceiptSingleView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              recoveryVouchers={recoveryVouchers}
              cashBookEntries={cashBookEntries}
              salesReps={salesReps}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'invoice_receipt' && canAccessModule(effectiveRole, 'invoice_receipt', customModules) && (
            <InvoiceCashReceiptView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              recoveryVouchers={recoveryVouchers}
              cashBookEntries={cashBookEntries}
              banks={banks}
              salesReps={salesReps}
              onReload={loadWorkspaceData}
              onOpenBanks={() => setActiveModule('banks')}
            />
          )}

          {activeModule === 'cash_summary_multi' && canAccessModule(effectiveRole, 'cash_summary_multi', customModules) && (
            <CashSummaryMultipleView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              recoveryVouchers={recoveryVouchers}
              cashBookEntries={cashBookEntries}
              salesReps={salesReps}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'recovery_reports' && canAccessModule(effectiveRole, 'recovery_reports', customModules) && (
            <RecoveryReportsView
              companyName={settings.companyName}
              currency={settings.currency}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              recoveryVouchers={recoveryVouchers}
              partyLedgerNotes={partyLedgerNotes}
              cashBookEntries={cashBookEntries}
              salesReps={salesReps}
            />
          )}

          {activeModule === 'salary_slips' && canAccessModule(effectiveRole, 'salary_slips', customModules) && (
            <MRSalarySlipView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              currency={settings.currency}
              salesReps={salesReps}
              distributionSales={distributionSales}
              recoveryVouchers={recoveryVouchers}
              salarySlips={salarySlips}
              onReload={loadWorkspaceData}
            />
          )}

          {(activeModule === 'ccv_new' ||
            activeModule === 'ccv_list' ||
            activeModule === 'ccv_pending' ||
            activeModule === 'ccv_handed_over' ||
            activeModule === 'ccv_reports' ||
            activeModule === 'ccv_unassigned') &&
            canAccessModule(effectiveRole, activeModule, customModules) && (
              <CCVModuleView
                activeModule={activeModule}
                role={effectiveRole}
                actor={actor}
                ccvPermissions={profile.ccvPermissions}
                allowedModules={customModules}
                ccvLabel={settings.ccvLabel || 'CCV'}
                companyName={companyDisplayName}
                currency={settings.currency}
                companies={effectiveCompanies}
                customers={customers}
                distributionSales={distributionSales}
                invoices={effectiveRole === 'admin' ? invoices : []}
                invoiceItemsById={invoiceItemsById}
                onLoadedInvoiceItems={(nextMap) =>
                  setInvoiceItemsById((prev) => ({ ...prev, ...nextMap }))
                }
                itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
                products={products}
                stockBatches={stockBatches}
                salesReps={salesReps}
                salesmen={salesmen}
                ccvs={ccvs}
                ccvInvoiceLocks={ccvInvoiceLocks}
                availabilities={availabilities}
                onNavigate={setActiveModule}
                onReload={loadWorkspaceData}
              />
            )}

          {activeModule === 'item_ledger' && canAccessModule(effectiveRole, 'item_ledger', customModules) && (
            <ItemLedgerView
              companyName={companyDisplayName}
              ccvLabel={settings.ccvLabel || 'CCV'}
              products={products}
              stockBatches={stockBatches}
              distributionSales={distributionSales}
              invoices={effectiveRole === 'admin' ? invoices : []}
              invoiceItemsById={effectiveRole === 'admin' ? invoiceItemsById : {}}
              pharmaReturns={pharmaReturns}
              damagedStock={damagedStock}
              ccvs={ccvs}
              ccvInvoiceLocks={ccvInvoiceLocks}
              onNavigate={setActiveModule}
            />
          )}

          {activeModule === 'ccv_warehouse' && canAccessModule(effectiveRole, 'ccv_warehouse', customModules) && (
            <WarehouseQueueView
              role={effectiveRole}
              actor={actor}
              ccvPermissions={profile.ccvPermissions}
              ccvLabel={settings.ccvLabel || 'CCV'}
              companyName={companyDisplayName}
              currency={settings.currency}
              companies={effectiveCompanies}
              products={products}
              stockBatches={stockBatches}
              salesReps={salesReps}
              salesmen={salesmen}
              ccvs={ccvs}
              notifications={ccvNotifications}
              allowedModules={customModules}
              onNavigate={setActiveModule}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'pdc_register' && canAccessModule(effectiveRole, 'pdc_register', customModules) && (
            <PdcRegisterView
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              companyName={companyDisplayName}
            />
          )}

          {activeModule === 'deep_accounting' && canAccessModule(effectiveRole, 'deep_accounting', customModules) && (
            <DeepAccountingView
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              expenses={expenses}
              actorName={actor.displayName}
              companyName={companyDisplayName}
              customers={customers}
              vendors={vendors}
              products={products}
              banks={banks}
              cashBookEntries={cashBookEntries}
              distributionSales={distributionSales}
              recoveryVouchers={recoveryVouchers}
              partyLedgerNotes={partyLedgerNotes}
              purchaseOrders={purchaseOrders}
              salarySlips={salarySlips}
              pharmaReturns={pharmaReturns}
              onOpenInvestorPortal={() => setActiveModule('investor_portal')}
            />
          )}

          {activeModule === 'hr_payroll_suite' && canAccessModule(effectiveRole, 'hr_payroll_suite', customModules) && (
            <HrPayrollSuiteView
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              salesReps={salesReps}
              distributionSales={distributionSales}
              recoveryVouchers={recoveryVouchers}
              principalCompanies={effectiveCompanies}
            />
          )}

          {activeModule === 'employee_joining' && canAccessModule(effectiveRole, 'employee_joining', customModules) && (
            <EmployeeJoiningFormView
              role={effectiveRole}
              actorName={actor.displayName}
              companyName={companyDisplayName}
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              salesmen={salesmen}
              salesReps={salesReps}
            />
          )}

          {activeModule === 'fleet_compliance' && canAccessModule(effectiveRole, 'fleet_compliance', customModules) && (
            <FleetComplianceView
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              principalCompanies={effectiveCompanies}
              companyName={companyDisplayName}
            />
          )}

          {activeModule === 'followup_claims_sla' && canAccessModule(effectiveRole, 'followup_claims_sla', customModules) && (
            <FollowUpClaimsSlaView
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              claims={claims}
              companyName={companyDisplayName}
            />
          )}

          {activeModule === 'smart_analytics' && canAccessModule(effectiveRole, 'smart_analytics', customModules) && (
            <SmartAnalyticsView
              extensions={extensionsState}
              onUpdateExtensions={handleUpdateExtensions}
              distributionSales={distributionSales}
              stockBatches={stockBatches}
              products={products}
              customers={customers}
              invoices={effectiveRole === 'admin' ? invoices : []}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              expenses={expenses}
              claims={claims}
              principalCompanies={effectiveCompanies}
              companyName={companyDisplayName}
            />
          )}

          {activeModule === 'field_recovery' &&
            canAccessModule(effectiveRole, 'field_recovery', customModules) && (
              <FieldRecoveryApprovalsView
                role={effectiveRole}
                actor={actor}
                currency={settings.currency}
                customers={customers}
                distributionSales={distributionSales}
                bookerOrders={bookerOrders}
                pharmaReturns={pharmaReturns}
                onNavigateModule={(mod) => setActiveModule(mod)}
                onReloadWorkspace={loadWorkspaceData}
              />
            )}

          {activeModule === 'salesman_portal' &&
            canAccessModule(effectiveRole, 'salesman_portal', customModules) && (
              <SalesmanBookerPortalView
                role={effectiveRole}
                actorName={actor.displayName}
                companyName={companyDisplayName}
                currency={settings.currency}
                onReloadWorkspace={loadWorkspaceData}
              />
            )}

          {activeModule === 'salesman_booker' &&
            canAccessModule(effectiveRole, 'salesman_booker', customModules) && (
              <SalesmanBookerHubView
                profile={profile}
                currency={settings.currency}
                companies={effectiveCompanies}
                salesmen={salesmen}
                salesReps={salesReps}
                invoices={invoices}
                invoiceItemsById={invoiceItemsById}
                distributionSales={distributionSales}
                stockBatches={stockBatches}
                ccvs={ccvs}
                recoveryVouchers={recoveryVouchers}
                partyLedgerNotes={partyLedgerNotes}
                bookerOrders={bookerOrders}
                salarySlips={salarySlips}
                expenses={expenses}
                pharmaReturns={pharmaReturns}
                onNavigateModule={(mod) => setActiveModule(mod)}
                onRefresh={loadWorkspaceData}
                notify={(msg, tone) =>
                  setActionBanner({
                    tone: tone === 'error' ? 'error' : 'info',
                    message: msg,
                  })
                }
              />
            )}

          {(activeModule === 'salesman_new' ||
            activeModule === 'salesman_list' ||
            activeModule === 'salesman_reports') &&
            canAccessModule(effectiveRole, activeModule, customModules) && (
              <SalesmanView
                mode={
                  activeModule === 'salesman_new'
                    ? 'new'
                    : activeModule === 'salesman_reports'
                      ? 'reports'
                      : 'list'
                }
                onModeChange={(nextMode) =>
                  setActiveModule(
                    nextMode === 'new'
                      ? 'salesman_new'
                      : nextMode === 'reports'
                        ? 'salesman_reports'
                        : 'salesman_list'
                  )
                }
                profile={profile}
                salesmen={salesmen}
                salesReps={salesReps}
                invoices={invoices}
                distributionSales={distributionSales}
                ccvs={ccvs}
                recoveryVouchers={recoveryVouchers}
                partyLedgerNotes={partyLedgerNotes}
                bookerOrders={bookerOrders}
                salarySlips={salarySlips}
                expenses={expenses}
                onRefresh={loadWorkspaceData}
                notify={(msg, tone) =>
                  setActionBanner({
                    tone: tone === 'error' ? 'error' : 'info',
                    message: msg,
                  })
                }
              />
            )}

          {activeModule === 'profit' && (
            <ProfitView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              customers={customers}
              sales={distributionSales}
              stockBatches={stockBatches}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              investments={investments}
              salesReps={salesReps}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'items' && (
            <ItemListView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              sales={distributionSales}
              stockBatches={stockBatches}
              products={products}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              onReload={loadWorkspaceData}
              onAddCompany={rbac.canEditNetRates(effectiveRole) ? handleAddCompany : undefined}
              onSaveItemGroups={
                rbac.canEditNetRates(effectiveRole)
                  ? (input) => handleSaveItemGroupsConfig(input)
                  : undefined
              }
            />
          )}

          {activeModule === 'sales' && effectiveRole === 'admin' && (
            <SalesView
              role={effectiveRole}
              actor={actor}
              settings={settings}
              customers={customers}
              distributionSales={distributionSales}
              invoices={invoices}
              products={products}
              stockBatches={stockBatches}
              itemRates={itemRates}
              salesReps={salesReps}
              salesmen={salesmen}
              salesOffers={salesOffers}
              batchRecalls={batchRecalls}
              damagedStock={damagedStock}
              ccvs={ccvs}
              ccvInvoiceLocks={ccvInvoiceLocks}
              availabilities={availabilities}
              cashBookEntries={cashBookEntries}
              newInvoiceTrigger={newInvoiceTrigger}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'tax_register' && effectiveRole === 'admin' && (
            <TaxRegisterView
              settings={settings}
              invoices={invoices}
              customers={customers}
              salesmen={salesmen}
            />
          )}

          {activeModule === 'mr_sales' && canAccessModule(effectiveRole, 'mr_sales', customModules) && (
            <MRSalesView
              companyName={settings.companyName}
              companies={effectiveCompanies}
              settings={settings}
              itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              customers={customers}
              role={effectiveRole}
              sales={distributionSales}
              salesReps={salesReps}
              matchedRep={ownMatchedRep}
            />
          )}

          {activeModule === 'booker' && (
            <MobileBookerView
              role={effectiveRole}
              actor={actor}
              userEmail={firebaseUser?.email || ''}
              staffRepId={staffSession?.repId}
              settings={settings}
              customers={customers}
              products={effectiveRole === 'employee' ? products.map((p) => ({ ...p, costPrice: 0 })) : products}
              distributionSales={distributionSales}
              itemRates={effectiveRole === 'employee' ? [] : itemRates}
              salesReps={salesReps}
              salesRepTargets={salesRepTargets}
              bookerOrders={bookerOrders}
              attendanceLogs={attendanceLogs}
              repLocations={repLocations}
              partyLedgerNotes={partyLedgerNotes}
              recoveryVouchers={recoveryVouchers}
              pharmaReturns={pharmaReturns}
              invoices={effectiveRole === 'employee' ? [] : invoices}
              ccvs={effectiveRole === 'employee' ? [] : ccvs}
              ccvInvoiceLocks={effectiveRole === 'employee' ? [] : ccvInvoiceLocks}
              onReload={loadWorkspaceData}
              onOpenMrSales={() => setActiveModule('mr_sales')}
            />
          )}

          {activeModule === 'tracking' && canAccessModule(effectiveRole, 'tracking', customModules) && (
            <FieldTrackingView
              role={effectiveRole}
              actor={actor}
              companyName={settings.companyName}
              salesReps={salesReps}
              repLocations={repLocations}
              attendanceLogs={attendanceLogs}
              distributionSales={distributionSales}
              bookerOrders={bookerOrders}
              quotaExceeded={quotaExceeded}
              onReload={loadWorkspaceData}
              onOpenOfficeGeofence={() => setActiveModule('office_geofence_hazri')}
            />
          )}

          {activeModule === 'office_geofence_hazri' &&
            canAccessModule(effectiveRole, 'office_geofence_hazri', customModules) && (
              <WorkplaceGeofenceView
                role={effectiveRole}
                actorUid={actor.uid}
                actorName={actor.displayName}
                actorEmail={activeGoogleEmail}
                companyName={settings.companyName}
              />
            )}

          {activeModule === 'credit_policy' &&
            canAccessModule(effectiveRole, 'credit_policy', customModules) && (
              <CreditLimitsPolicyView
                role={effectiveRole}
                companyName={settings.companyName}
                currency={settings.currency}
                customers={customers}
                salesmen={salesmen}
                salesReps={salesReps}
                invoices={invoices}
                onOpenReminders={() => setActiveModule('loss_prevention_hub')}
              />
            )}

          {activeModule === 'automail_policy' &&
            canAccessModule(effectiveRole, 'automail_policy', customModules) && (
              <AutoMailPolicyView
                role={effectiveRole}
                companyName={settings.companyName}
                companies={effectiveCompanies}
                currency={settings.currency}
                settings={settings}
                customers={customers}
                products={products}
                salesReps={salesReps}
                distributionSales={distributionSales}
                invoices={invoices}
                pharmaReturns={pharmaReturns}
                stockBatches={stockBatches}
                itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
                cashBookEntries={cashBookEntries}
                expenses={expenses}
                purchaseOrders={purchaseOrders}
                pdcCheques={pdcCheques}
                damagedStock={damagedStock}
                attendanceLogs={attendanceLogs}
                investments={investments}
              />
            )}

          {activeModule === 'loss_prevention_hub' &&
            canAccessModule(effectiveRole, 'loss_prevention_hub', customModules) && (
              <LossPreventionHubView
                role={effectiveRole}
                companyName={settings.companyName}
                companies={effectiveCompanies}
                currency={settings.currency}
                customers={customers}
                salesmen={salesmen}
                salesReps={salesReps}
                invoices={invoices}
                stockBatches={stockBatches}
                distributionSales={distributionSales}
                itemRates={rbac.canViewProfit(effectiveRole) ? itemRates : []}
              />
            )}

          {activeModule === 'discount_claim_report' &&
            canAccessModule(effectiveRole, 'discount_claim_report', customModules) && (
              <DiscountClaimReportView
                companyName={companyDisplayName}
                currency={settings.currency}
                companies={effectiveCompanies}
                customers={customers}
                products={products}
                itemRates={itemRates}
                distributionSales={distributionSales}
                pharmaReturns={pharmaReturns}
              />
            )}

          {activeModule === 'sas_export' &&
            canAccessModule(effectiveRole, 'sas_export', customModules) && (
              <SasDataExportView
                companyName={companyDisplayName}
                currency={settings.currency}
                companies={effectiveCompanies}
                customers={customers}
                products={products}
                stockBatches={stockBatches}
                distributionSales={distributionSales}
                pharmaReturns={pharmaReturns}
                damagedStock={damagedStock}
                itemRates={itemRates}
              />
            )}

          {activeModule === 'inventory' && (
            <InventoryView
              role={effectiveRole}
              actor={actor}
              currency={settings.currency}
              products={products}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'procurement' && (
            <ProcurementView
              role={effectiveRole}
              actor={actor}
              settings={settings}
              customers={customers}
              distributionSales={distributionSales}
              vendors={vendors}
              purchaseOrders={purchaseOrders}
              cashBookEntries={cashBookEntries}
              products={products}
              warehouseReceipts={warehouseReceipts}
              onOpenWarehouseReceipts={() => setActiveModule('warehouse_receipts')}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'finance' && (
            <FinanceView
              role={effectiveRole}
              actor={actor}
              currency={settings.currency}
              customers={customers}
              distributionSales={distributionSales}
              expenses={expenses}
              invoices={invoices}
              purchaseOrders={purchaseOrders}
              onReload={loadWorkspaceData}
            />
          )}

          {activeModule === 'team' && canAccessModule(effectiveRole, 'team') && (
            <TeamAccessView
              actor={actor}
              currentUid={profile.uid}
              salesReps={salesReps}
              onWorkspaceReset={loadWorkspaceData}
            />
          )}

          {activeModule === 'audit' && canAccessModule(effectiveRole, 'audit') && (
            <AuditTrailView />
          )}

          {activeModule === 'backup' && canAccessModule(effectiveRole, 'backup', customModules) && (
            <BackupCenterView
              role={effectiveRole}
              actorName={actor.displayName}
              dataset={{
                settings,
                customers,
                vendors,
                products,
                invoices,
                purchaseOrders,
                expenses,
                distributionSales,
                stockBatches,
                itemRates,
                customerTargets,
                investments,
                cashBookEntries,
                salesReps,
                salesRepTargets,
                bookerOrders,
                attendanceLogs,
                repLocations,
                recoveryVouchers,
                partyLedgerNotes,
                salarySlips,
                ccvs,
                ccvInvoiceLocks,
                ccvNotifications,
              }}
              preferences={backupPrefs}
              nextAutoBackupAt={nextAutoBackupAt}
              lastSyncedAt={lastSyncedAt}
              onSyncNow={handleSyncOfflineQueue}
              onUpdatePreferences={handleUpdateBackupPrefs}
              onManualVaultSaved={(snapshotTimeIso) => {
                const next = { ...backupPrefs, lastBackupAt: snapshotTimeIso };
                setBackupPrefs(next);
                saveBackupPreferences(next);
              }}
              onLoadOfflineBundle={handleLoadOfflineBundle}
            />
          )}

          {activeModule === 'repo_sync' && canAccessModule(effectiveRole, 'repo_sync', customModules) && (
            <RepoSyncView role={effectiveRole} />
          )}

          {activeModule === 'devotech_reports' && canAccessModule(effectiveRole, 'devotech_reports', customModules) && (
            <DevotechReportsView
              companyName={settings.companyName}
              lastSyncedAt={lastSyncedAt}
              onNavigateModule={(mod) => setActiveModule(mod)}
              data={{
                customers,
                invoices,
                distributionSales,
                stockBatches,
                cashBookEntries,
                recoveryVouchers,
                partyLedgerNotes,
                pharmaReturns,
                purchaseOrders,
                investments,
              }}
            />
          )}

          {activeModule === 'devotech_import' && canAccessModule(effectiveRole, 'devotech_import', customModules) && (
            <DevotechImportView
              role={effectiveRole}
              actorName={actor.displayName}
              portalReadOnly={portalReadOnly}
              togglingPortalMode={togglingPortalMode}
              onTogglePortalReadOnly={handleTogglePortalReadOnly}
              onApplyImport={handleApplyDevotechImport}
              onNavigateModule={(mod) => setActiveModule(mod)}
              savedUnmappedTables={devotechMetaRef.current?.unmappedTables}
              onExportCurrentJson={() => {
                if (!latestBackupDatasetRef.current) return;
                downloadBackupJson(buildBackupBundle(latestBackupDatasetRef.current, actor.displayName, 'manual'));
              }}
            />
          )}

          {activeModule === 'settings' && canAccessModule(effectiveRole, 'settings') && (
            <OrgSettingsView
              actor={actor}
              settings={settings}
              onSaved={loadWorkspaceData}
              onOpenShortcuts={() => setShortcutsModalOpen(true)}
              onCacheOfflineNow={handleCacheOfflineNow}
            />
          )}
        </main>
        </MRScreenshotGuard>
        {shortcutToast && (
          <div className="fixed bottom-16 right-6 z-40 px-3.5 py-2 bg-slate-900 text-white text-xs font-mono rounded-lg shadow-lg border border-slate-700">
            Short Key: {shortcutToast}
          </div>
        )}
        <OfflineIndicator
          onSyncNow={() => handleSyncOfflineQueue({ interactive: true })}
          syncing={syncingOutbox}
          syncError={syncStatusError}
        />
        <FeatureSearchModal
          open={featureSearchOpen}
          onClose={() => setFeatureSearchOpen(false)}
          role={effectiveRole}
          customModules={customModules}
          shortcutMap={shortcutMap}
          customers={customers}
          invoices={invoices}
          salesReps={salesReps}
          products={products}
          vendors={vendors}
          distributionSales={distributionSales}
          ccvs={ccvs}
          onSelectModule={(mod) => setActiveModule(mod)}
          onTriggerAction={(actionId: SearchQuickActionId) => {
            if (actionId === 'new_invoice') {
              setActiveModule('sales');
              setNewInvoiceTrigger((n) => n + 1);
            } else if (actionId === 'open_shortcuts') {
              setShortcutsModalOpen(true);
            } else if (actionId === 'open_updates') {
              setUpdateModalOpen(true);
            }
          }}
        />
        <ShortcutsModal
          open={shortcutsModalOpen}
          onClose={() => setShortcutsModalOpen(false)}
          role={effectiveRole}
          customModules={customModules}
          currentMap={shortcutMap}
          onSaveGlobal={
            rbac.canEditNetRates(effectiveRole)
              ? (bindings) => handleSaveItemGroupsConfig({ shortcutBindings: bindings })
              : undefined
          }
          onLocalChanged={() => setShortcutRevision((v) => v + 1)}
          onJumpToModule={(mod) => setActiveModule(mod)}
        />
        <UpdateCenterModal
          open={updateModalOpen}
          onClose={() => setUpdateModalOpen(false)}
          updateState={updateState}
          softwareName={erpName}
          companyName={companyDisplayName}
          onRestoreCheckpoint={handleRestoreCheckpoint}
          onOpenBackupCenter={
            canAccessModule(effectiveRole, 'backup', customModules)
              ? () => setActiveModule('backup')
              : undefined
          }
        />

        {offlinePinModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Offline Admin Login PIN</h2>
                    <p className="text-xs text-slate-500 truncate">{activeGoogleEmail}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOfflinePinModalOpen(false)}
                  aria-label="Close modal"
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed mb-4">
                Jab internet band ho tab bhi aap is PIN / password se Admin dashboard khol kar invoices, cash receipts aur party entries offline save kar sakte hain. Ye PIN sirf isi device me encrypted format me mehfooz rehta hai.
              </p>

              {currentGoogleOfflineMeta?.hasPin && (
                <div className="mb-4 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Offline Admin PIN is active on this device.</span>
                </div>
              )}

              {offlinePinFeedback && (
                <div
                  className={`mb-4 p-2.5 rounded-lg border text-xs ${
                    offlinePinFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {offlinePinFeedback.text}
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setOfflinePinFeedback(null);
                  if (offlinePinInput.trim().length < 4) {
                    setOfflinePinFeedback({
                      type: 'err',
                      text: 'PIN kam az kam 4 characters ya digits ka hona chahiye.',
                    });
                    return;
                  }
                  if (offlinePinInput.trim() !== offlinePinConfirm.trim()) {
                    setOfflinePinFeedback({
                      type: 'err',
                      text: 'Dono PIN fields match nahi kar rahin.',
                    });
                    return;
                  }
                  setOfflinePinBusy(true);
                  try {
                    await configureOfflineAdminPin(offlinePinInput);
                    setOfflinePinInput('');
                    setOfflinePinConfirm('');
                    setOfflinePinFeedback({
                      type: 'ok',
                      text: 'Offline Admin PIN save ho gaya. Ab bina internet bhi Admin login khul sakega.',
                    });
                  } catch (err) {
                    setOfflinePinFeedback({
                      type: 'err',
                      text: err instanceof Error ? err.message : 'Failed to save Offline PIN.',
                    });
                  } finally {
                    setOfflinePinBusy(false);
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <label htmlFor="set-offline-pin" className="block text-xs font-medium text-slate-700 mb-1">
                    {currentGoogleOfflineMeta?.hasPin ? 'New Offline PIN / Password' : 'Create Offline PIN / Password'}
                  </label>
                  <input
                    id="set-offline-pin"
                    type="password"
                    required
                    minLength={4}
                    value={offlinePinInput}
                    onChange={(e) => setOfflinePinInput(e.target.value)}
                    placeholder="Minimum 4 digits or characters"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="confirm-offline-pin" className="block text-xs font-medium text-slate-700 mb-1">
                    Confirm PIN / Password
                  </label>
                  <input
                    id="confirm-offline-pin"
                    type="password"
                    required
                    minLength={4}
                    value={offlinePinConfirm}
                    onChange={(e) => setOfflinePinConfirm(e.target.value)}
                    placeholder="Re-enter PIN"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  {currentGoogleOfflineMeta?.hasPin ? (
                    <button
                      type="button"
                      disabled={offlinePinBusy}
                      onClick={async () => {
                        setOfflinePinBusy(true);
                        try {
                          await clearOfflineAdminPin();
                          setOfflinePinFeedback({
                            type: 'ok',
                            text: 'Offline PIN removed from this device.',
                          });
                        } finally {
                          setOfflinePinBusy(false);
                        }
                      }}
                      className="px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 border border-red-200 rounded-lg"
                    >
                      Disable PIN
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOfflinePinModalOpen(false)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={offlinePinBusy}
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg"
                    >
                      {offlinePinBusy ? 'Saving...' : 'Save Offline PIN'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
    </WhatsAppShareProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ErpWorkspace />
      </AuthProvider>
    </ErrorBoundary>
  );
}
