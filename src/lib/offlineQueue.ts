import {
  AccountOnMode,
  BookerOrderLine,
  CashBookCategory,
  CashBookEntry,
  PaymentMethod,
  Customer,
  ExpenseStatus,
  InvestmentReferenceType,
  InvestmentStatus,
  Invoice,
  InvoiceItem,
  InvoiceStatus,
  MRSalarySlip,
  MRSalarySlipStatus,
  PartyLedgerNote,
  PartyLedgerNoteType,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderStatus,
  RecoveryAccountType,
  RecoveryAllocation,
  RecoveryPartyBreakdown,
  RecoveryPaymentMethod,
  RecoveryVoucher,
  RepTargetMode,
  SalesRep,
  SalesRepItemTargetLine,
  StockBatch,
  UserProfile,
  Vendor,
  WeeklySchedule,
} from '../types/erp';
import type { ErpBackupDataset } from './backupService';
import type { StaffCredentialView } from './serverAuthClient';
import { resolveBatchPricing } from './batchLock';

const DB_NAME = 'atlas_erp_offline_db';
const DB_VERSION = 2;
const STORE_PROFILE = 'auth_profile';
const STORE_DATASET = 'workspace_cache';
const STORE_OUTBOX = 'outbox_queue';
const STORE_OFFLINE_AUTH = 'offline_auth';

export const OFFLINE_QUEUE_EVENT = 'atlas-offline-queue-changed';
const SYNC_HEALTH_KEY = 'alharram_sync_health_v1';

export interface SyncConflictRecord {
  id: string;
  collection: string;
  docId: string;
  label: string;
  resolution: string;
  detectedAt: string;
}

export interface SyncHealthInfo {
  lastSyncedAt: string | null;
  duplicatesPrevented: number;
  conflicts: SyncConflictRecord[];
}

export type OfflineOutboxAction =
  | {
      id: string;
      dedupeKey?: string;
      kind: 'attendance_hazri';
      createdAt: string;
      payload: {
        repId?: string;
        repName: string;
        authMethod: 'webauthn_fingerprint' | 'gps_verified';
        credentialId?: string;
        lat?: number;
        lng?: number;
        accuracyMeters?: number;
        notes?: string;
        dateKey: string;
        checkInTime: string;
        plannedArea?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'daily_work';
      createdAt: string;
      payload: {
        mode: 'working' | 'off';
        dateKey: string;
        repId?: string;
        repName: string;
        plannedArea?: string;
        visitedArea?: string;
        callsCount?: number;
        productiveCalls?: number;
        dailyOrderPacks?: number;
        dailyOrderValuePkr?: number;
        dailyWorkSummary?: string;
        notes?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'booker_order';
      createdAt: string;
      payload: {
        clientDocId?: string;
        repId?: string;
        custCode: string;
        custName: string;
        partyAddress?: string;
        companies: string[];
        orderDate: string;
        items: BookerOrderLine[];
        notes?: string;
        accountOn?: AccountOnMode;
        settlementPartyId?: string;
        settlementPartyCode?: string;
        settlementPartyName?: string;
        gpsLat?: number;
        gpsLng?: number;
        gpsAccuracyMeters?: number;
        gpsCapturedAt?: string;
        gpsSource?: 'live' | 'last_known' | 'unavailable';
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_item_rate';
      createdAt: string;
      payload: {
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
        baseUpdatedAt?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_companies';
      createdAt: string;
      payload: {
        companies: string[];
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_item_groups_config';
      createdAt: string;
      payload: {
        itemGroups?: string[];
        itemGroupMappings?: string[];
        shortcutBindings?: string[];
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'create_cashbook_entry';
      createdAt: string;
      payload: {
        clientDocId: string;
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
        notes?: string;
        linkedInvoiceId?: string;
        accountOn?: AccountOnMode;
        originalPartyId?: string;
        originalPartyCode?: string;
        originalPartyName?: string;
        settlementPartyId?: string;
        settlementPartyCode?: string;
        settlementPartyName?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'create_investment';
      createdAt: string;
      payload: {
        clientDocId: string;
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
        notes?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'create_expense';
      createdAt: string;
      payload: {
        clientDocId: string;
        title: string;
        category: string;
        amount: number;
        vendorName: string;
        expenseDate: string;
        notes?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_customer_target';
      createdAt: string;
      payload: {
        clientDocId: string;
        custCode: string;
        custName: string;
        companies: string[];
        investedAmount: number;
        targetAmount: number;
        periodLabel: string;
        notes?: string;
        baseUpdatedAt?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_rep_target';
      createdAt: string;
      payload: {
        clientDocId: string;
        repId: string;
        repName: string;
        monthKey: string;
        companies: string[];
        areas: string[];
        targetMode: RepTargetMode;
        valueTargetPkr: number;
        itemTargets: SalesRepItemTargetLine[];
        notes?: string;
        baseUpdatedAt?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_customer';
      createdAt: string;
      payload: {
        clientDocId: string;
        isUpdate?: boolean;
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
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'create_invoice';
      createdAt: string;
      payload: {
        clientDocId: string;
        invoiceNumber: string;
        invoiceYear?: number;
        invoiceSequence?: number;
        ccv?: string;
        customerId: string;
        customerName: string;
        partyCode?: string;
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
        status: InvoiceStatus;
        issueDate: string;
        dueDate: string;
        subtotal: number;
        taxRate: number;
        taxAmount: number;
        whtRate: number;
        whtAmount: number;
        discountTotal: number;
        totalUnits: number;
        totalBonus: number;
        totalCartons: number;
        totalPackets: number;
        totalAmount: number;
        amountInWords: string;
        notes?: string;
        accountOn: AccountOnMode;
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
        items: InvoiceItem[];
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'update_invoice_status';
      createdAt: string;
      payload: {
        invoiceId: string;
        invoiceNumber: string;
        prevStatus: InvoiceStatus;
        newStatus: InvoiceStatus;
        customerId: string;
        partyCode?: string;
        customerName: string;
        issueDate: string;
        totalAmount: number;
        accountOn?: AccountOnMode;
        settlementPartyId?: string;
        settlementPartyCode?: string;
        settlementPartyName?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'assign_invoice_salesman';
      createdAt: string;
      payload: {
        invoiceId: string;
        invoiceNumber: string;
        salesmanName: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'update_booker_order_status';
      createdAt: string;
      payload: {
        orderId: string;
        orderNumber: string;
        status: 'submitted' | 'converted' | 'cancelled';
        convertedInvoiceId?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'post_recovery_voucher';
      createdAt: string;
      payload: {
        clientDocId: string;
        cashBookEntryId: string;
        idempotencyKey: string;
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
        allocations: RecoveryAllocation[];
        partyBreakdowns: RecoveryPartyBreakdown[];
        cashBookEntry: Omit<CashBookEntry, 'createdAt' | 'updatedAt'>;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'edit_recovery_voucher';
      createdAt: string;
      payload: {
        voucherId: string;
        voucherNo: string;
        cashBookEntryId: string;
        voucherDate: string;
        accountType: RecoveryAccountType;
        accountName: string;
        paymentMethod: RecoveryPaymentMethod;
        referenceNo?: string;
        remarks?: string;
        editedAt: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'cancel_recovery_voucher';
      createdAt: string;
      payload: {
        voucherId: string;
        voucherNo: string;
        cashBookEntryId: string;
        totalAmount: number;
        partyCount: number;
        partyBreakdowns: RecoveryPartyBreakdown[];
        reason: string;
        cancelledAt: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'create_party_ledger_note';
      createdAt: string;
      payload: {
        clientDocId: string;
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
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'cancel_party_ledger_note';
      createdAt: string;
      payload: {
        noteId: string;
        voucherNo: string;
        custName: string;
        amount: number;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_salary_slip';
      createdAt: string;
      payload: {
        clientDocId: string;
        isUpdate: boolean;
        slip: Omit<MRSalarySlip, 'id' | 'orgId' | 'createdBy' | 'createdAt' | 'updatedAt'>;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'update_salary_slip_status';
      createdAt: string;
      payload: {
        slip: MRSalarySlip;
        newStatus: MRSalarySlipStatus;
        postToCashBook: boolean;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'delete_salary_slip';
      createdAt: string;
      payload: {
        slipId: string;
        slipNumber: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_product';
      createdAt: string;
      payload: {
        clientDocId: string;
        isUpdate: boolean;
        sku: string;
        name: string;
        category: string;
        unit: string;
        costPrice: number;
        unitPrice: number;
        mrp: number;
        distributionPct?: number;
        stockQty: number;
        reorderLevel: number;
        warehouseLocation?: string;
        batchNo?: string;
        expiryDate?: string;
        isNarcotic?: boolean;
        status: 'active' | 'discontinued';
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'adjust_product_stock';
      createdAt: string;
      payload: {
        productId: string;
        sku: string;
        unit: string;
        prevStockQty: number;
        newQty: number;
        deltaQty?: number;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_vendor';
      createdAt: string;
      payload: {
        clientDocId: string;
        isUpdate: boolean;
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
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'update_expense_status';
      createdAt: string;
      payload: {
        expenseId: string;
        title: string;
        newStatus: ExpenseStatus;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'update_investment';
      createdAt: string;
      payload: {
        investmentId: string;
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
        status: InvestmentStatus;
        notes?: string;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'save_sales_rep';
      createdAt: string;
      payload: {
        clientDocId: string;
        isUpdate: boolean;
        repCode: string;
        repName: string;
        email: string;
        phone?: string;
        companies: string[];
        areas: string[];
        productGroupName?: string;
        assignedGroups?: string[];
        allItems: boolean;
        selectedProdCodes: string[];
        dailyEmailTime: string;
        autoEmailEnabled: boolean;
        weeklySchedule?: WeeklySchedule;
        homeLat?: number;
        homeLng?: number;
        homeRadiusMeters?: number;
        homeLabel?: string;
        status: 'active' | 'inactive';
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'create_purchase_order';
      createdAt: string;
      payload: {
        clientDocId: string;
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
        notes?: string;
        remarks?: string;
        accountOn?: AccountOnMode;
        settlementPartyId?: string;
        settlementPartyCode?: string;
        settlementPartyName?: string;
        items: Array<{
          productId: string;
          sku: string;
          productName: string;
          batchNo?: string;
          expiryDate?: string;
          mrp?: number;
          tp?: number;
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
          lineTotal: number;
        }>;
      };
    }
  | {
      id: string;
      dedupeKey?: string;
      kind: 'update_purchase_order_status';
      createdAt: string;
      payload: {
        poId: string;
        poNumber: string;
        prevStatus: PurchaseOrderStatus;
        newStatus: PurchaseOrderStatus;
        vendorName?: string;
        orderDate?: string;
        items?: Array<{
          productId: string;
          sku?: string;
          productName?: string;
          company?: string;
          unitCost?: number;
          batchNo?: string;
          expiryDate?: string;
          mrp?: number;
          tp?: number;
          bonusQty?: number;
          quantity: number;
        }>;
      };
    };

export function getSyncHealth(): SyncHealthInfo {
  if (typeof localStorage === 'undefined') {
    return { lastSyncedAt: null, duplicatesPrevented: 0, conflicts: [] };
  }
  try {
    const raw = localStorage.getItem(SYNC_HEALTH_KEY);
    if (!raw) return { lastSyncedAt: null, duplicatesPrevented: 0, conflicts: [] };
    const parsed = JSON.parse(raw) as Partial<SyncHealthInfo>;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      duplicatesPrevented: Number(parsed.duplicatesPrevented) || 0,
      conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
    };
  } catch {
    return { lastSyncedAt: null, duplicatesPrevented: 0, conflicts: [] };
  }
}

export function updateSyncHealth(partial: {
  lastSyncedAt?: string;
  addDuplicatesPrevented?: number;
  addConflict?: Omit<SyncConflictRecord, 'id' | 'detectedAt'>;
}): SyncHealthInfo {
  const prev = getSyncHealth();
  const nextConflicts = partial.addConflict
    ? [
        {
          ...partial.addConflict,
          id: `conf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          detectedAt: new Date().toISOString(),
        },
        ...prev.conflicts,
      ].slice(0, 20)
    : prev.conflicts;

  const next: SyncHealthInfo = {
    lastSyncedAt: partial.lastSyncedAt ?? prev.lastSyncedAt,
    duplicatesPrevented: prev.duplicatesPrevented + (partial.addDuplicatesPrevented || 0),
    conflicts: nextConflicts,
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SYNC_HEALTH_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  notifyQueueChange();
  return next;
}

export function clearSyncConflicts(): SyncHealthInfo {
  const prev = getSyncHealth();
  const next: SyncHealthInfo = {
    ...prev,
    conflicts: [],
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SYNC_HEALTH_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  notifyQueueChange();
  return next;
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(db);
    };
    const timer = window.setTimeout(() => finish(null), 3000);
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROFILE)) {
          db.createObjectStore(STORE_PROFILE, { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains(STORE_DATASET)) {
          db.createObjectStore(STORE_DATASET, { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_OFFLINE_AUTH)) {
          db.createObjectStore(STORE_OFFLINE_AUTH, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function notifyQueueChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT));
  }
}

export async function saveOfflineProfile(profile: UserProfile): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) {
    try {
      localStorage.setItem(`atlas_profile_${profile.uid}`, JSON.stringify(profile));
    } catch {
      // ignore storage quota
    }
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_PROFILE, 'readwrite');
      tx.objectStore(STORE_PROFILE).put({
        ...profile,
        createdAt: undefined,
        updatedAt: undefined,
        cachedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadOfflineProfile(uid: string): Promise<UserProfile | null> {
  const idb = await openOfflineDb();
  if (!idb) {
    try {
      const raw = localStorage.getItem(`atlas_profile_${uid}`);
      return raw ? (JSON.parse(raw) as UserProfile) : null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_PROFILE, 'readonly');
      const req = tx.objectStore(STORE_PROFILE).get(uid);
      req.onsuccess = () => resolve((req.result as UserProfile | undefined) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function stripFirestoreTimestamps(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (Array.isArray(value)) return value.map(stripFirestoreTimestamps);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = stripFirestoreTimestamps(v);
    }
    return out;
  }
  return value;
}

export async function saveOfflineDatasetCache(
  uid: string,
  dataset: ErpBackupDataset
): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) return;
  const clean = stripFirestoreTimestamps(dataset) as ErpBackupDataset;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_DATASET, 'readwrite');
      tx.objectStore(STORE_DATASET).put({
        uid,
        cachedAt: new Date().toISOString(),
        dataset: clean,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadOfflineDatasetCache(
  uid: string
): Promise<{ cachedAt: string; dataset: ErpBackupDataset } | null> {
  const idb = await openOfflineDb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_DATASET, 'readonly');
      const req = tx.objectStore(STORE_DATASET).get(uid);
      req.onsuccess = () => {
        const res = req.result as { cachedAt: string; dataset: ErpBackupDataset } | undefined;
        resolve(res || null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const DEVOTECH_SNAPSHOT_KEY = '__devotech_active_snapshot__';

export async function saveDevotechSnapshot(dataset: ErpBackupDataset): Promise<boolean> {
  const idb = await openOfflineDb();
  if (!idb) return false;
  const clean = stripFirestoreTimestamps(dataset) as ErpBackupDataset;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = idb.transaction(STORE_DATASET, 'readwrite');
      tx.objectStore(STORE_DATASET).put({
        uid: DEVOTECH_SNAPSHOT_KEY,
        cachedAt: new Date().toISOString(),
        dataset: clean,
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function loadDevotechSnapshot(): Promise<{ cachedAt: string; dataset: ErpBackupDataset } | null> {
  return loadOfflineDatasetCache(DEVOTECH_SNAPSHOT_KEY);
}

export async function getOfflineQueue(): Promise<OfflineOutboxAction[]> {
  const idb = await openOfflineDb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_OUTBOX, 'readonly');
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => {
        const rows = ((req.result as OfflineOutboxAction[]) || []).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt)
        );
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export type OfflineOutboxInput = OfflineOutboxAction extends infer T
  ? T extends OfflineOutboxAction
    ? Omit<T, 'id' | 'createdAt'>
    : never
  : never;

function deriveDedupeKey(action: OfflineOutboxInput): string | undefined {
  if (action.dedupeKey) return action.dedupeKey;
  switch (action.kind) {
    case 'save_companies':
      return 'save_companies';
    case 'save_item_groups_config':
      return 'save_item_groups_config';
    case 'save_item_rate':
      return `rate_${action.payload.prodCode.trim().toLowerCase()}`;
    case 'save_customer_target':
      return `cust_tgt_${action.payload.clientDocId}`;
    case 'save_rep_target':
      return `rep_tgt_${action.payload.clientDocId}`;
    case 'booker_order':
      return action.payload.clientDocId;
    case 'create_cashbook_entry':
    case 'create_investment':
    case 'create_expense':
    case 'create_invoice':
      return action.payload.clientDocId;
    case 'save_customer':
      return `cust_${action.payload.clientDocId}`;
    case 'update_invoice_status':
      return `inv_stat_${action.payload.invoiceId}`;
    case 'assign_invoice_salesman':
      return `inv_salesman_${action.payload.invoiceId}`;
    case 'update_booker_order_status':
      return `bk_stat_${action.payload.orderId}`;
    case 'post_recovery_voucher':
    case 'create_party_ledger_note':
      return action.payload.clientDocId;
    case 'edit_recovery_voucher':
      return `rv_edit_${action.payload.voucherId}`;
    case 'cancel_recovery_voucher':
      return `rv_cancel_${action.payload.voucherId}`;
    case 'cancel_party_ledger_note':
      return `pln_cancel_${action.payload.noteId}`;
    case 'save_salary_slip':
      return `slip_${action.payload.clientDocId}`;
    case 'update_salary_slip_status':
      return `slip_stat_${action.payload.slip.id}`;
    case 'delete_salary_slip':
      return `slip_del_${action.payload.slipId}`;
    case 'save_product':
      return `prod_${action.payload.clientDocId}`;
    case 'adjust_product_stock':
      return `prod_stk_${action.payload.productId}`;
    case 'save_vendor':
      return `vend_${action.payload.clientDocId}`;
    case 'update_expense_status':
      return `exp_stat_${action.payload.expenseId}`;
    case 'update_investment':
      return `inv_upd_${action.payload.investmentId}`;
    case 'save_sales_rep':
      return `rep_${action.payload.clientDocId}`;
    case 'create_purchase_order':
      return action.payload.clientDocId;
    case 'update_purchase_order_status':
      return `po_stat_${action.payload.poId}`;
    default:
      return undefined;
  }
}

export async function enqueueOfflineAction(
  action: OfflineOutboxInput
): Promise<OfflineOutboxAction> {
  const dedupeKey = deriveDedupeKey(action);
  const existing = await getOfflineQueue();
  const matched = dedupeKey ? existing.find((item) => item.dedupeKey === dedupeKey) : undefined;

  const fullAction = {
    ...action,
    dedupeKey,
    id: matched?.id || `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: matched?.createdAt || new Date().toISOString(),
  } as OfflineOutboxAction;

  const idb = await openOfflineDb();
  if (idb) {
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(STORE_OUTBOX, 'readwrite');
        tx.objectStore(STORE_OUTBOX).put(fullAction);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  notifyQueueChange();
  return fullAction;
}

export async function removeOfflineAction(id: string): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyQueueChange();
}

export function applyOutboxOverlayToDataset(
  dataset: ErpBackupDataset,
  queue: OfflineOutboxAction[],
  actorUid: string,
  actorName = 'Offline Staff'
): ErpBackupDataset {
  let patched: ErpBackupDataset & {
    recoveryVouchers: RecoveryVoucher[];
    partyLedgerNotes: PartyLedgerNote[];
    salarySlips: MRSalarySlip[];
  } = {
    ...dataset,
    recoveryVouchers: dataset.recoveryVouchers || [],
    partyLedgerNotes: dataset.partyLedgerNotes || [],
    salarySlips: dataset.salarySlips || [],
  };

  for (const item of queue) {
    if (item.kind === 'save_companies') {
      patched = {
        ...patched,
        settings: { ...patched.settings, principalCompanies: item.payload.companies },
      };
    } else if (item.kind === 'save_item_groups_config') {
      patched = {
        ...patched,
        settings: {
          ...patched.settings,
          ...(item.payload.itemGroups ? { itemGroups: item.payload.itemGroups } : {}),
          ...(item.payload.itemGroupMappings
            ? { itemGroupMappings: item.payload.itemGroupMappings }
            : {}),
          ...(item.payload.shortcutBindings
            ? { shortcutBindings: item.payload.shortcutBindings }
            : {}),
        },
      };
    } else if (item.kind === 'save_item_rate') {
      const p = item.payload;
      const filtered = patched.itemRates.filter((r) => r.prodCode !== p.prodCode);
      filtered.push({
        id: `rate_${p.prodCode}`,
        orgId: patched.settings.orgId,
        company: p.company,
        itemGroup: p.itemGroup,
        prodCode: p.prodCode,
        prodName: p.prodName,
        mrp: p.mrp,
        tpRate: p.tpRate,
        netCostRate: p.netCostRate,
        supplier: p.supplier,
        notes: p.notes,
        isNarcotic: p.isNarcotic,
        updatedBy: actorUid,
      });
      patched = { ...patched, itemRates: filtered };
    } else if (item.kind === 'create_cashbook_entry') {
      const p = item.payload;
      if (!patched.cashBookEntries.some((c) => c.id === p.clientDocId)) {
        patched = {
          ...patched,
          cashBookEntries: [
            {
              id: p.clientDocId,
              orgId: patched.settings.orgId,
              entryDate: p.entryDate,
              type: p.type,
              category: p.category,
              partyName: p.partyName,
              company: p.company,
              amount: p.amount,
              paymentMethod: p.paymentMethod,
              bankId: p.bankId,
              bankName: p.bankName,
              chequeOrRefNo: p.chequeOrRefNo,
              linkedInvoiceId: p.linkedInvoiceId,
              accountOn: p.accountOn,
              originalPartyId: p.originalPartyId,
              originalPartyCode: p.originalPartyCode,
              originalPartyName: p.originalPartyName,
              settlementPartyId: p.settlementPartyId,
              settlementPartyCode: p.settlementPartyCode,
              settlementPartyName: p.settlementPartyName,
              notes: p.notes,
              createdBy: actorUid,
            },
            ...patched.cashBookEntries,
          ],
        };
      }
    } else if (item.kind === 'create_investment') {
      const p = item.payload;
      if (!patched.investments.some((i) => i.id === p.clientDocId)) {
        patched = {
          ...patched,
          investments: [
            {
              id: p.clientDocId,
              orgId: patched.settings.orgId,
              referenceType: p.referenceType,
              referenceName: p.referenceName,
              companies: p.companies,
              investedAmount: p.investedAmount,
              commissionPct: p.commissionPct,
              targetAmount: p.targetAmount,
              investmentDate: p.investmentDate,
              periodLabel: p.periodLabel,
              selectedCustCodes: p.selectedCustCodes,
              selectedAreas: p.selectedAreas,
              allItems: p.allItems,
              selectedProdCodes: p.selectedProdCodes,
              deductedFromCashBook: p.deductedFromCashBook,
              status: 'active',
              notes: p.notes,
              createdBy: actorUid,
            },
            ...patched.investments,
          ],
        };
      }
    } else if (item.kind === 'create_expense') {
      const p = item.payload;
      if (!patched.expenses.some((e) => e.id === p.clientDocId)) {
        patched = {
          ...patched,
          expenses: [
            {
              id: p.clientDocId,
              orgId: patched.settings.orgId,
              title: p.title,
              category: p.category as ErpBackupDataset['expenses'][number]['category'],
              amount: p.amount,
              vendorName: p.vendorName,
              expenseDate: p.expenseDate,
              status: 'pending',
              submittedBy: actorUid,
              submittedByName: actorName,
              notes: p.notes,
            },
            ...patched.expenses,
          ],
        };
      }
    } else if (item.kind === 'booker_order') {
      const p = item.payload;
      const orderId = p.clientDocId || item.id;
      if (!patched.bookerOrders.some((o) => o.id === orderId)) {
        const totalPacks = p.items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
        const totalBonus = p.items.reduce((s, it) => s + (Number(it.bonus) || 0), 0);
        const totalTpValue = Number(
          p.items.reduce((s, it) => s + (Number(it.lineTotalTp) || 0), 0).toFixed(2)
        );
        patched = {
          ...patched,
          bookerOrders: [
            {
              id: orderId,
              orgId: patched.settings.orgId,
              orderNumber: `BK-${orderId.slice(-6).toUpperCase()}`,
              bookerUid: actorUid,
              bookerName: actorName,
              repId: p.repId,
              custCode: p.custCode,
              custName: p.custName,
              partyAddress: p.partyAddress,
              companies: p.companies,
              orderDate: p.orderDate,
              items: p.items,
              totalPacks,
              totalBonus,
              totalTpValue,
              status: 'submitted',
              notes: p.notes,
              accountOn: p.accountOn,
              settlementPartyId: p.settlementPartyId,
              settlementPartyCode: p.settlementPartyCode,
              settlementPartyName: p.settlementPartyName,
            },
            ...patched.bookerOrders,
          ],
        };
      }
    } else if (item.kind === 'save_customer_target') {
      const p = item.payload;
      const filtered = patched.customerTargets.filter((t) => t.id !== p.clientDocId);
      filtered.unshift({
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        custCode: p.custCode,
        custName: p.custName,
        companies: p.companies,
        investedAmount: p.investedAmount,
        targetAmount: p.targetAmount,
        periodLabel: p.periodLabel,
        notes: p.notes,
        updatedBy: actorUid,
      });
      patched = { ...patched, customerTargets: filtered };
    } else if (item.kind === 'save_rep_target') {
      const p = item.payload;
      const filtered = patched.salesRepTargets.filter((t) => t.id !== p.clientDocId);
      filtered.unshift({
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        repId: p.repId,
        repName: p.repName,
        monthKey: p.monthKey,
        companies: p.companies,
        areas: p.areas,
        targetMode: p.targetMode,
        valueTargetPkr: p.valueTargetPkr,
        itemTargets: p.itemTargets,
        notes: p.notes,
        updatedBy: actorUid,
      });
      patched = { ...patched, salesRepTargets: filtered };
    } else if (item.kind === 'save_customer') {
      const p = item.payload;
      const filtered = patched.customers.filter((c) => c.id !== p.clientDocId);
      const nextCust: Customer = {
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        custCode: p.custCode,
        name: p.name,
        company: p.company,
        email: p.email,
        phone: p.phone,
        address: p.address,
        ntn: p.ntn,
        custType: p.custType,
        licenseNo: p.licenseNo,
        licenseExpiry: p.licenseExpiry,
        form9No: p.form9No,
        form9Expiry: p.form9Expiry,
        narcoticsLicenseNo: p.narcoticsLicenseNo,
        narcoticsLicenseExpiry: p.narcoticsLicenseExpiry,
        creditLimit: p.creditLimit,
        balance: p.balance,
        status: p.status,
        accountOn: p.accountOn,
        settlementPartyId: p.settlementPartyId,
        settlementPartyCode: p.settlementPartyCode,
        settlementPartyName: p.settlementPartyName,
        cashOnly: p.cashOnly,
        cashOnlyReason: p.cashOnlyReason,
        createdBy: actorUid,
      };
      filtered.unshift(nextCust);
      patched = { ...patched, customers: filtered };
    } else if (item.kind === 'create_invoice') {
      const p = item.payload;
      if (!patched.invoices.some((inv) => inv.id === p.clientDocId)) {
        const offlineInv: Invoice = {
          id: p.clientDocId,
          orgId: patched.settings.orgId,
          invoiceNumber: p.invoiceNumber,
          invoiceYear: p.invoiceYear,
          invoiceSequence: p.invoiceSequence,
          ccv: p.ccv,
          customerId: p.customerId,
          partyCode: p.partyCode,
          customerName: p.customerName,
          partyAddress: p.partyAddress,
          partyNtn: p.partyNtn,
          partyType: p.partyType,
          licenseNo: p.licenseNo,
          licenseExpiry: p.licenseExpiry,
          form9No: p.form9No,
          form9Expiry: p.form9Expiry,
          bookerId: p.bookerId,
          bookerCode: p.bookerCode,
          bookerName: p.bookerName,
          salesmanId: p.salesmanId,
          salesmanCode: p.salesmanCode,
          salesmanName: p.salesmanName,
          status: p.status,
          issueDate: p.issueDate,
          dueDate: p.dueDate,
          subtotal: p.subtotal,
          taxRate: p.taxRate,
          taxAmount: p.taxAmount,
          whtRate: p.whtRate,
          whtAmount: p.whtAmount,
          discountTotal: p.discountTotal,
          totalUnits: p.totalUnits,
          totalBonus: p.totalBonus,
          totalCartons: p.totalCartons,
          totalPackets: p.totalPackets,
          totalAmount: p.totalAmount,
          amountInWords: p.amountInWords,
          itemCount: p.items.length,
          notes: p.notes,
          accountOn: p.accountOn,
          settlementPartyId: p.settlementPartyId,
          settlementPartyCode: p.settlementPartyCode,
          settlementPartyName: p.settlementPartyName,
          settlementPartyAddress: p.settlementPartyAddress,
          settlementPartyNtn: p.settlementPartyNtn,
          settlementPartyType: p.settlementPartyType,
          settlementLicenseNo: p.settlementLicenseNo,
          settlementLicenseExpiry: p.settlementLicenseExpiry,
          settlementForm9No: p.settlementForm9No,
          settlementForm9Expiry: p.settlementForm9Expiry,
          createdBy: actorUid,
          approvedBy: p.status !== 'draft' ? actorUid : undefined,
        };
        patched = {
          ...patched,
          invoices: [offlineInv, ...patched.invoices],
        };
      }
      if (p.status === 'paid' && p.totalAmount > 0) {
        const cbId = `cb_inv_${p.clientDocId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        if (!patched.cashBookEntries.some((c) => c.id === cbId)) {
          const isFake = p.accountOn === 'fake' && Boolean(p.settlementPartyName);
          const settName = isFake ? p.settlementPartyName || p.customerName : p.customerName;
          patched = {
            ...patched,
            cashBookEntries: [
              {
                id: cbId,
                orgId: patched.settings.orgId,
                entryDate: p.issueDate,
                type: 'in',
                category: 'Customer Receipt',
                partyName: settName,
                amount: p.totalAmount,
                linkedInvoiceId: p.clientDocId,
                accountOn: isFake ? 'fake' : 'normal',
                originalPartyId: p.customerId,
                originalPartyCode: p.partyCode,
                originalPartyName: p.customerName,
                settlementPartyId: isFake ? p.settlementPartyId : p.customerId,
                settlementPartyCode: isFake ? p.settlementPartyCode : p.partyCode,
                settlementPartyName: settName,
                notes: isFake
                  ? `Invoice ${p.invoiceNumber} settlement via ${settName} (Sales Original: ${p.customerName})`
                  : `Invoice ${p.invoiceNumber} payment receipt`,
                createdBy: actorUid,
              },
              ...patched.cashBookEntries,
            ],
          };
        }
      }
    } else if (item.kind === 'update_invoice_status') {
      const p = item.payload;
      patched = {
        ...patched,
        invoices: patched.invoices.map((inv) =>
          inv.id === p.invoiceId ? { ...inv, status: p.newStatus } : inv
        ),
      };
      if (p.newStatus === 'paid' && p.totalAmount > 0) {
        const cbId = `cb_inv_${p.invoiceId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        if (!patched.cashBookEntries.some((c) => c.id === cbId)) {
          const isFake = p.accountOn === 'fake' && Boolean(p.settlementPartyName);
          const settName = isFake ? p.settlementPartyName || p.customerName : p.customerName;
          patched = {
            ...patched,
            cashBookEntries: [
              {
                id: cbId,
                orgId: patched.settings.orgId,
                entryDate: p.issueDate,
                type: 'in',
                category: 'Customer Receipt',
                partyName: settName,
                amount: p.totalAmount,
                linkedInvoiceId: p.invoiceId,
                accountOn: isFake ? 'fake' : 'normal',
                originalPartyId: p.customerId,
                originalPartyCode: p.partyCode,
                originalPartyName: p.customerName,
                settlementPartyId: isFake ? p.settlementPartyId : p.customerId,
                settlementPartyCode: isFake ? p.settlementPartyCode : p.partyCode,
                settlementPartyName: settName,
                notes: isFake
                  ? `Invoice ${p.invoiceNumber} settlement via ${settName} (Sales Original: ${p.customerName})`
                  : `Invoice ${p.invoiceNumber} payment receipt`,
                createdBy: actorUid,
              },
              ...patched.cashBookEntries,
            ],
          };
        }
      }
    } else if (item.kind === 'assign_invoice_salesman') {
      const p = item.payload;
      patched = {
        ...patched,
        invoices: patched.invoices.map((inv) =>
          inv.id === p.invoiceId ? { ...inv, salesmanName: p.salesmanName } : inv
        ),
      };
    } else if (item.kind === 'update_booker_order_status') {
      const p = item.payload;
      patched = {
        ...patched,
        bookerOrders: patched.bookerOrders.map((ord) =>
          ord.id === p.orderId
            ? {
                ...ord,
                status: p.status,
                ...(p.convertedInvoiceId ? { convertedInvoiceId: p.convertedInvoiceId } : {}),
              }
            : ord
        ),
      };
    } else if (item.kind === 'post_recovery_voucher') {
      const p = item.payload;
      if (!patched.recoveryVouchers.some((rv) => rv.id === p.clientDocId)) {
        const offlineVoucher: RecoveryVoucher = {
          id: p.clientDocId,
          orgId: patched.settings.orgId,
          voucherNo: p.voucherNo,
          voucherType: p.voucherType,
          voucherDate: p.voucherDate,
          ...(p.salesmanId ? { salesmanId: p.salesmanId } : {}),
          ...(p.salesmanCode ? { salesmanCode: p.salesmanCode } : {}),
          salesmanName: p.salesmanName,
          accountType: p.accountType,
          accountName: p.accountName,
          paymentMethod: p.paymentMethod,
          ...(p.referenceNo ? { referenceNo: p.referenceNo } : {}),
          ...(p.remarks ? { remarks: p.remarks } : {}),
          allowAdvance: p.allowAdvance,
          totalAmount: p.totalAmount,
          partyCount: p.partyCount,
          invoiceCount: p.invoiceCount,
          cashBookEntryId: p.cashBookEntryId,
          allocations: p.allocations,
          partyBreakdowns: p.partyBreakdowns,
          status: 'posted',
          idempotencyKey: p.idempotencyKey,
          createdBy: actorUid,
          createdByName: actorName,
        };
        patched = {
          ...patched,
          recoveryVouchers: [offlineVoucher, ...patched.recoveryVouchers],
        };
      }
      if (!patched.cashBookEntries.some((c) => c.id === p.cashBookEntryId)) {
        patched = {
          ...patched,
          cashBookEntries: [
            {
              ...p.cashBookEntry,
              id: p.cashBookEntryId,
              orgId: patched.settings.orgId,
              createdBy: actorUid,
            },
            ...patched.cashBookEntries,
          ],
        };
      }
    } else if (item.kind === 'edit_recovery_voucher') {
      const p = item.payload;
      patched = {
        ...patched,
        recoveryVouchers: patched.recoveryVouchers.map((rv) =>
          rv.id === p.voucherId
            ? {
                ...rv,
                voucherDate: p.voucherDate,
                accountType: p.accountType,
                accountName: p.accountName,
                paymentMethod: p.paymentMethod,
                referenceNo: p.referenceNo,
                remarks: p.remarks,
                editedBy: actorUid,
                editedAt: p.editedAt,
              }
            : rv
        ),
        cashBookEntries: patched.cashBookEntries.map((cb) =>
          cb.id === p.cashBookEntryId
            ? {
                ...cb,
                entryDate: p.voucherDate,
                notes: `${p.voucherNo} (Edited) · ${p.paymentMethod} -> ${p.accountName}${p.referenceNo ? ` · Ref: ${p.referenceNo}` : ''}${p.remarks ? ` · ${p.remarks}` : ''}`.slice(0, 300),
              }
            : cb
        ),
      };
    } else if (item.kind === 'cancel_recovery_voucher') {
      const p = item.payload;
      const revCbId = `cb_rev_${p.voucherId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      patched = {
        ...patched,
        recoveryVouchers: patched.recoveryVouchers.map((rv) =>
          rv.id === p.voucherId
            ? {
                ...rv,
                status: 'cancelled',
                cancelledBy: actorUid,
                cancelledByName: actorName,
                cancelledAt: p.cancelledAt,
                cancellationReason: p.reason,
              }
            : rv
        ),
      };
      if (!patched.cashBookEntries.some((cb) => cb.id === revCbId)) {
        const cbPartyName =
          p.partyBreakdowns.length === 1
            ? p.partyBreakdowns[0].settlementPartyName || p.partyBreakdowns[0].custName
            : `Reversal ${p.voucherNo} (${p.partyCount} Parties)`;
        patched = {
          ...patched,
          cashBookEntries: [
            {
              id: revCbId,
              orgId: patched.settings.orgId,
              entryDate: p.cancelledAt.slice(0, 10),
              type: 'out',
              category: 'Other',
              partyName: cbPartyName,
              amount: p.totalAmount,
              notes: `REVERSAL of ${p.voucherNo}: ${p.reason}`.slice(0, 300),
              createdBy: actorUid,
            },
            ...patched.cashBookEntries,
          ],
        };
      }
    } else if (item.kind === 'create_party_ledger_note') {
      const p = item.payload;
      if (!patched.partyLedgerNotes.some((ln) => ln.id === p.clientDocId)) {
        const note: PartyLedgerNote = {
          id: p.clientDocId,
          orgId: patched.settings.orgId,
          voucherNo: p.voucherNo,
          noteDate: p.noteDate,
          noteType: p.noteType,
          custCode: p.custCode,
          custName: p.custName,
          accountOn: p.accountOn,
          settlementPartyId: p.settlementPartyId,
          settlementPartyCode: p.settlementPartyCode,
          settlementPartyName: p.settlementPartyName,
          salesmanName: p.salesmanName,
          area: p.area,
          city: p.city,
          amount: p.amount,
          direction: p.direction,
          linkedInvoiceNo: p.linkedInvoiceNo,
          remarks: p.remarks,
          status: 'posted',
          createdBy: actorUid,
          createdByName: actorName,
        };
        patched = {
          ...patched,
          partyLedgerNotes: [note, ...patched.partyLedgerNotes],
        };
      }
    } else if (item.kind === 'cancel_party_ledger_note') {
      const p = item.payload;
      patched = {
        ...patched,
        partyLedgerNotes: patched.partyLedgerNotes.map((ln) =>
          ln.id === p.noteId ? { ...ln, status: 'cancelled' } : ln
        ),
      };
    } else if (item.kind === 'save_salary_slip') {
      const p = item.payload;
      const existingIdx = patched.salarySlips.findIndex((s) => s.id === p.clientDocId);
      const nextSlip: MRSalarySlip = {
        ...(existingIdx >= 0 ? patched.salarySlips[existingIdx] : {}),
        ...p.slip,
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        createdBy: existingIdx >= 0 ? patched.salarySlips[existingIdx].createdBy : actorUid,
      };
      const filtered = patched.salarySlips.filter((s) => s.id !== p.clientDocId);
      filtered.unshift(nextSlip);
      patched = { ...patched, salarySlips: filtered };
    } else if (item.kind === 'update_salary_slip_status') {
      const p = item.payload;
      const cbId = `cb_sal_${p.slip.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const shouldAddCb =
        p.newStatus === 'paid' && p.postToCashBook && !p.slip.cashBookEntryId && p.slip.netPayable > 0;
      patched = {
        ...patched,
        salarySlips: patched.salarySlips.map((s) =>
          s.id === p.slip.id
            ? {
                ...s,
                status: p.newStatus,
                approvedBy: actorUid,
                ...(shouldAddCb ? { cashBookEntryId: cbId } : {}),
              }
            : s
        ),
      };
      if (shouldAddCb && !patched.cashBookEntries.some((cb) => cb.id === cbId)) {
        patched = {
          ...patched,
          cashBookEntries: [
            {
              id: cbId,
              orgId: patched.settings.orgId,
              entryDate: p.slip.payDate || new Date().toISOString().slice(0, 10),
              type: 'out',
              category: 'Operating Expense',
              partyName: `${p.slip.repName} (${p.slip.repCode})`.slice(0, 140),
              amount: p.slip.netPayable,
              notes: `MR Salary Paid · ${p.slip.slipNumber} (${p.slip.monthKey}) · ${p.slip.paymentMethod}`.slice(0, 300),
              createdBy: actorUid,
            },
            ...patched.cashBookEntries,
          ],
        };
      }
    } else if (item.kind === 'delete_salary_slip') {
      patched = {
        ...patched,
        salarySlips: patched.salarySlips.filter((s) => s.id !== item.payload.slipId),
      };
    } else if (item.kind === 'save_product') {
      const p = item.payload;
      const nextProd: Product = {
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        sku: p.sku,
        name: p.name,
        category: p.category,
        unit: p.unit,
        costPrice: p.costPrice,
        unitPrice: p.unitPrice,
        mrp: p.mrp,
        stockQty: p.stockQty,
        reorderLevel: p.reorderLevel,
        warehouseLocation: p.warehouseLocation,
        batchNo: p.batchNo,
        expiryDate: p.expiryDate,
        isNarcotic: p.isNarcotic,
        status: p.status,
        createdBy: actorUid,
      };
      const filtered = patched.products.filter((pr) => pr.id !== p.clientDocId);
      filtered.unshift(nextProd);
      patched = { ...patched, products: filtered };
    } else if (item.kind === 'adjust_product_stock') {
      const p = item.payload;
      patched = {
        ...patched,
        products: patched.products.map((pr) =>
          pr.id === p.productId ? { ...pr, stockQty: p.newQty } : pr
        ),
      };
    } else if (item.kind === 'save_vendor') {
      const p = item.payload;
      const nextVend: Vendor = {
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        name: p.name,
        company: p.company,
        email: p.email,
        phone: p.phone,
        category: p.category,
        paymentTerms: p.paymentTerms,
        balance: p.balance,
        status: p.status,
        accountOn: p.accountOn,
        settlementPartyId: p.settlementPartyId,
        settlementPartyCode: p.settlementPartyCode,
        settlementPartyName: p.settlementPartyName,
        createdBy: actorUid,
      };
      const filtered = patched.vendors.filter((v) => v.id !== p.clientDocId);
      filtered.unshift(nextVend);
      patched = { ...patched, vendors: filtered };
    } else if (item.kind === 'update_expense_status') {
      const p = item.payload;
      patched = {
        ...patched,
        expenses: patched.expenses.map((ex) =>
          ex.id === p.expenseId ? { ...ex, status: p.newStatus, approvedBy: actorUid } : ex
        ),
      };
    } else if (item.kind === 'update_investment') {
      const p = item.payload;
      patched = {
        ...patched,
        investments: patched.investments.map((inv) =>
          inv.id === p.investmentId
            ? {
                ...inv,
                referenceType: p.referenceType,
                referenceName: p.referenceName,
                companies: p.companies,
                investedAmount: p.investedAmount,
                commissionPct: p.commissionPct,
                targetAmount: p.targetAmount,
                investmentDate: p.investmentDate,
                periodLabel: p.periodLabel,
                selectedCustCodes: p.selectedCustCodes,
                selectedAreas: p.selectedAreas,
                allItems: p.allItems,
                selectedProdCodes: p.selectedProdCodes,
                status: p.status,
                notes: p.notes,
              }
            : inv
        ),
      };
    } else if (item.kind === 'save_sales_rep') {
      const p = item.payload;
      const nextRep: SalesRep = {
        id: p.clientDocId,
        orgId: patched.settings.orgId,
        repCode: p.repCode,
        repName: p.repName,
        email: p.email,
        phone: p.phone,
        companies: p.companies,
        areas: p.areas,
        productGroupName: p.productGroupName,
        assignedGroups: p.assignedGroups,
        allItems: p.allItems,
        selectedProdCodes: p.selectedProdCodes,
        dailyEmailTime: p.dailyEmailTime,
        autoEmailEnabled: p.autoEmailEnabled,
        weeklySchedule: p.weeklySchedule,
        homeLat: p.homeLat,
        homeLng: p.homeLng,
        homeRadiusMeters: p.homeRadiusMeters,
        homeLabel: p.homeLabel,
        status: p.status,
        createdBy: actorUid,
      };
      const filtered = patched.salesReps.filter((r) => r.id !== p.clientDocId);
      filtered.unshift(nextRep);
      patched = { ...patched, salesReps: filtered };
    } else if (item.kind === 'create_purchase_order') {
      const p = item.payload;
      if (!patched.purchaseOrders.some((po) => po.id === p.clientDocId)) {
        const offlinePo: PurchaseOrder = {
          id: p.clientDocId,
          orgId: patched.settings.orgId,
          poNumber: p.poNumber,
          vendorId: p.vendorId,
          vendorName: p.vendorName,
          status: p.status,
          orderDate: p.orderDate,
          expectedDate: p.expectedDate,
          totalAmount: p.totalAmount,
          itemCount: p.items.length,
          notes: p.notes,
          accountOn: p.accountOn,
          settlementPartyId: p.settlementPartyId,
          settlementPartyCode: p.settlementPartyCode,
          settlementPartyName: p.settlementPartyName,
          createdBy: actorUid,
          approvedBy: p.status === 'approved' || p.status === 'received' ? actorUid : undefined,
        };
        patched = {
          ...patched,
          purchaseOrders: [offlinePo, ...patched.purchaseOrders],
        };
        if (p.status === 'received' && p.items.length > 0) {
          const nextBatches: StockBatch[] = [...patched.stockBatches];
          const prodUpdates = new Map<string, { qty: number; batchNo?: string; expiryDate?: string; mrp?: number; tp?: number }>();
          for (const line of p.items) {
            const matchedProd = patched.products.find((pr) => pr.id === line.productId);
            const pricing = resolveBatchPricing({
              mrp: line.mrp,
              tp: line.tp,
              fallbackMrp: matchedProd?.mrp,
              fallbackTp: matchedProd?.unitPrice,
            });
            const prev = prodUpdates.get(line.productId) || { qty: 0 };
            prodUpdates.set(line.productId, {
              qty: prev.qty + line.quantity,
              batchNo: line.batchNo || prev.batchNo,
              expiryDate: line.expiryDate || prev.expiryDate,
              mrp: pricing.mrp || prev.mrp,
              tp: pricing.tp || prev.tp,
            });
            if (line.batchNo) {
              const company = (matchedProd?.category || 'LISKO').trim().toUpperCase().slice(0, 60);
              const batchKey = `${company}__${line.sku}__${line.batchNo}`.toUpperCase();
              const existingIdx = nextBatches.findIndex(
                (b) => `${(b.company || 'LISKO').trim().toUpperCase()}__${b.prodCode}__${b.batchCode}`.toUpperCase() === batchKey
              );
              const effectiveTp = pricing.tp > 0 ? pricing.tp : line.unitCost;
              if (existingIdx >= 0) {
                const prevBatch = nextBatches[existingIdx];
                const lockedTp = Number(prevBatch.tp) > 0 ? Number(prevBatch.tp) : Number(prevBatch.batchPrice) > 0 ? Number(prevBatch.batchPrice) : effectiveTp;
                const lockedMrp = Number(prevBatch.mrp) > 0 ? Number(prevBatch.mrp) : pricing.mrp;
                nextBatches[existingIdx] = {
                  ...prevBatch,
                  closingUnits: (Number(prevBatch.closingUnits) || 0) + line.quantity,
                  expiryDate: prevBatch.expiryDate || line.expiryDate,
                  tp: lockedTp > 0 ? lockedTp : undefined,
                  mrp: lockedMrp > 0 ? lockedMrp : undefined,
                  batchPrice: Number(prevBatch.batchPrice) > 0 ? Number(prevBatch.batchPrice) : lockedTp,
                  date: p.orderDate || prevBatch.date,
                  supplier: p.vendorName || prevBatch.supplier,
                };
              } else {
                nextBatches.unshift({
                  id: `stk_off_${line.sku}_${line.batchNo}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                  orgId: patched.settings.orgId,
                  company,
                  prodCode: line.sku,
                  prodName: line.productName,
                  batchCode: line.batchNo,
                  expiryDate: line.expiryDate,
                  mrp: pricing.mrp > 0 ? pricing.mrp : undefined,
                  tp: pricing.tp > 0 ? pricing.tp : undefined,
                  batchPrice: effectiveTp,
                  closingUnits: line.quantity,
                  closingBonus: 0,
                  date: p.orderDate,
                  supplier: p.vendorName,
                  createdBy: actorUid,
                });
              }
            }
          }
          patched = {
            ...patched,
            stockBatches: nextBatches,
            products: patched.products.map((pr) => {
              const upd = prodUpdates.get(pr.id);
              if (!upd) return pr;
              return {
                ...pr,
                stockQty: pr.stockQty + upd.qty,
                ...(pr.batchNo ? {} : upd.batchNo ? { batchNo: upd.batchNo } : {}),
                ...(pr.expiryDate ? {} : upd.expiryDate ? { expiryDate: upd.expiryDate } : {}),
                ...(!pr.mrp && upd.mrp ? { mrp: upd.mrp } : {}),
                ...(pr.unitPrice <= 0 && upd.tp ? { unitPrice: upd.tp } : {}),
              };
            }),
          };
        }
      }
    } else if (item.kind === 'update_purchase_order_status') {
      const p = item.payload;
      patched = {
        ...patched,
        purchaseOrders: patched.purchaseOrders.map((po) =>
          po.id === p.poId ? { ...po, status: p.newStatus, approvedBy: actorUid } : po
        ),
      };
      if (p.newStatus === 'received' && p.prevStatus !== 'received' && p.items && p.items.length > 0) {
        const nextBatches: StockBatch[] = [...patched.stockBatches];
        const prodUpdates = new Map<string, { qty: number; batchNo?: string; expiryDate?: string; mrp?: number; tp?: number }>();
        for (const line of p.items) {
          const matchedProd = patched.products.find((pr) => pr.id === line.productId);
          const pricing = resolveBatchPricing({
            mrp: line.mrp,
            tp: line.tp,
            fallbackMrp: matchedProd?.mrp,
            fallbackTp: matchedProd?.unitPrice,
          });
          const prev = prodUpdates.get(line.productId) || { qty: 0 };
          prodUpdates.set(line.productId, {
            qty: prev.qty + line.quantity,
            batchNo: line.batchNo || prev.batchNo,
            expiryDate: line.expiryDate || prev.expiryDate,
            mrp: pricing.mrp || prev.mrp,
            tp: pricing.tp || prev.tp,
          });
          if (line.batchNo) {
            const sku = line.sku || matchedProd?.sku || line.productId;
            const prodName = line.productName || matchedProd?.name || sku;
            const company = (line.company || matchedProd?.category || 'LISKO').trim().toUpperCase().slice(0, 60);
            const batchKey = `${company}__${sku}__${line.batchNo}`.toUpperCase();
            const existingIdx = nextBatches.findIndex(
              (b) => `${(b.company || 'LISKO').trim().toUpperCase()}__${b.prodCode}__${b.batchCode}`.toUpperCase() === batchKey
            );
            const effectiveTp = pricing.tp > 0 ? pricing.tp : line.unitCost ?? matchedProd?.unitPrice ?? 0;
            if (existingIdx >= 0) {
              const prevBatch = nextBatches[existingIdx];
              const lockedTp = Number(prevBatch.tp) > 0 ? Number(prevBatch.tp) : Number(prevBatch.batchPrice) > 0 ? Number(prevBatch.batchPrice) : effectiveTp;
              const lockedMrp = Number(prevBatch.mrp) > 0 ? Number(prevBatch.mrp) : pricing.mrp;
              nextBatches[existingIdx] = {
                ...prevBatch,
                closingUnits: (Number(prevBatch.closingUnits) || 0) + line.quantity,
                expiryDate: prevBatch.expiryDate || line.expiryDate,
                tp: lockedTp > 0 ? lockedTp : undefined,
                mrp: lockedMrp > 0 ? lockedMrp : undefined,
                batchPrice: Number(prevBatch.batchPrice) > 0 ? Number(prevBatch.batchPrice) : lockedTp,
                date: p.orderDate || prevBatch.date,
                supplier: p.vendorName || prevBatch.supplier,
              };
            } else {
              nextBatches.unshift({
                id: `stk_off_${sku}_${line.batchNo}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
                orgId: patched.settings.orgId,
                company,
                prodCode: sku,
                prodName,
                batchCode: line.batchNo,
                expiryDate: line.expiryDate,
                mrp: pricing.mrp > 0 ? pricing.mrp : undefined,
                tp: pricing.tp > 0 ? pricing.tp : undefined,
                batchPrice: effectiveTp,
                closingUnits: line.quantity,
                closingBonus: 0,
                date: p.orderDate || new Date().toISOString().slice(0, 10),
                supplier: p.vendorName || '',
                createdBy: actorUid,
              });
            }
          }
        }
        patched = {
          ...patched,
          stockBatches: nextBatches,
          products: patched.products.map((pr) => {
            const upd = prodUpdates.get(pr.id);
            if (!upd) return pr;
            return {
              ...pr,
              stockQty: pr.stockQty + upd.qty,
              ...(pr.batchNo ? {} : upd.batchNo ? { batchNo: upd.batchNo } : {}),
              ...(pr.expiryDate ? {} : upd.expiryDate ? { expiryDate: upd.expiryDate } : {}),
              ...(!pr.mrp && upd.mrp ? { mrp: upd.mrp } : {}),
              ...(pr.unitPrice <= 0 && upd.tp ? { unitPrice: upd.tp } : {}),
            };
          }),
        };
      }
    }
  }

  return patched;
}

export async function getOfflineInvoiceItems(invoiceId: string): Promise<InvoiceItem[]> {
  const queue = await getOfflineQueue();
  const matched = queue.find(
    (item) => item.kind === 'create_invoice' && item.payload.clientDocId === invoiceId
  );
  if (!matched || matched.kind !== 'create_invoice') return [];
  return matched.payload.items;
}

export async function getOfflinePurchaseOrderItems(poId: string): Promise<PurchaseOrderItem[]> {
  const queue = await getOfflineQueue();
  const matched = queue.find(
    (item) => item.kind === 'create_purchase_order' && item.payload.clientDocId === poId
  );
  if (!matched || matched.kind !== 'create_purchase_order') return [];
  return matched.payload.items.map((it, idx) => ({
    id: `${poId}_item_${idx + 1}`,
    productId: it.productId,
    sku: it.sku,
    productName: it.productName,
    batchNo: it.batchNo,
    expiryDate: it.expiryDate,
    mrp: it.mrp,
    tp: it.tp,
    quantity: it.quantity,
    unitCost: it.unitCost,
    lineTotal: it.lineTotal,
  }));
}

export interface OfflineStaffAuthRecord {
  key: string; // 'staff:' + usernameLower
  kind: 'staff';
  username: string;
  staffView: StaffCredentialView;
  profile: UserProfile;
  saltHex: string;
  hashHex: string;
  iterations: number;
  updatedAt: string;
}

export interface OfflineGoogleAccountSummary {
  email: string;
  uid: string;
  displayName: string;
  role: UserProfile['role'];
  department: string;
  hasPin: boolean;
  lastOnlineVerifiedAt: string;
}

interface OfflineGoogleAuthRecord extends OfflineGoogleAccountSummary {
  key: string; // 'google:' + emailLower
  kind: 'google';
  profile: UserProfile;
  saltHex?: string;
  hashHex?: string;
  iterations?: number;
}

type OfflineAuthVaultRecord = OfflineStaffAuthRecord | OfflineGoogleAuthRecord;

export type ActiveOfflineSession =
  | {
      mode: 'staff';
      profile: UserProfile;
      staffView: StaffCredentialView;
      signedInAt: string;
    }
  | {
      mode: 'offline_admin';
      profile: UserProfile;
      email: string;
      signedInAt: string;
    };

const ACTIVE_OFFLINE_SESSION_KEY = 'atlas_active_offline_session_v2';
const LEGACY_OFFLINE_STAFF_KEY = 'atlas_offline_staff_session_v1';
const FALLBACK_AUTH_VAULT_KEY = 'atlas_offline_auth_vault_fallback_v1';

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < length; i++) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

function constantTimeEqualHex(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  let diff = 0;
  for (let i = 0; i < aHex.length; i++) {
    diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  }
  return diff === 0;
}

// Pure JS SHA-256 + HMAC-SHA256 + PBKDF2 fallback when browser runs on plain HTTP LAN without crypto.subtle
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0, false);
  ov.setUint32(4, h1, false);
  ov.setUint32(8, h2, false);
  ov.setUint32(12, h3, false);
  ov.setUint32(16, h4, false);
  ov.setUint32(20, h5, false);
  ov.setUint32(24, h6, false);
  ov.setUint32(28, h7, false);
  return out;
}

function hmacSha256Bytes(keyBytes: Uint8Array, msg: Uint8Array): Uint8Array {
  const keyBlock = new Uint8Array(64);
  keyBlock.set(keyBytes.length > 64 ? sha256Bytes(keyBytes) : keyBytes);
  const oPad = new Uint8Array(64 + msg.length);
  const iPad = new Uint8Array(64 + msg.length);
  for (let i = 0; i < 64; i++) {
    oPad[i] = keyBlock[i] ^ 0x5c;
    iPad[i] = keyBlock[i] ^ 0x36;
  }
  iPad.set(msg, 64);
  const inner = sha256Bytes(iPad);
  const outerBuf = new Uint8Array(64 + 32);
  outerBuf.set(oPad.subarray(0, 64));
  outerBuf.set(inner, 64);
  return sha256Bytes(outerBuf);
}

function pbkdf2Sha256Fallback(secret: string, saltBytes: Uint8Array, iterations: number): string {
  const passBytes = new TextEncoder().encode(secret);
  const block1Input = new Uint8Array(saltBytes.length + 4);
  block1Input.set(saltBytes);
  block1Input[saltBytes.length] = 0;
  block1Input[saltBytes.length + 1] = 0;
  block1Input[saltBytes.length + 2] = 0;
  block1Input[saltBytes.length + 3] = 1;
  let u = hmacSha256Bytes(passBytes, block1Input);
  const result = new Uint8Array(u);
  for (let i = 1; i < iterations; i++) {
    u = hmacSha256Bytes(passBytes, u);
    for (let j = 0; j < 32; j++) result[j] ^= u[j];
  }
  return bytesToHex(result);
}

async function derivePbkdf2Hex(secret: string, saltBytes: Uint8Array, iterations: number): Promise<string> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const encoder = new TextEncoder();
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await globalThis.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes as unknown as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    return bytesToHex(new Uint8Array(derivedBits));
  }
  return pbkdf2Sha256Fallback(secret, saltBytes, iterations);
}

export async function hashOfflineSecret(
  secret: string
): Promise<{ saltHex: string; hashHex: string; iterations: number }> {
  const saltBytes = randomBytes(16);
  const hasSubtle = typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle);
  const iterations = hasSubtle ? 100_000 : 10_000;
  const hashHex = await derivePbkdf2Hex(secret, saltBytes, iterations);
  return {
    saltHex: bytesToHex(saltBytes),
    hashHex,
    iterations,
  };
}

export async function verifyOfflineSecret(
  secret: string,
  saltHex: string,
  hashHex: string,
  iterations: number
): Promise<boolean> {
  if (!secret || !saltHex || !hashHex) return false;
  const saltBytes = hexToBytes(saltHex);
  const computedHex = await derivePbkdf2Hex(secret, saltBytes, Math.max(1000, iterations || 100_000));
  return constantTimeEqualHex(computedHex, hashHex);
}

function readFallbackAuthMap(): Record<string, OfflineAuthVaultRecord> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(FALLBACK_AUTH_VAULT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, OfflineAuthVaultRecord>) : {};
  } catch {
    return {};
  }
}

function writeFallbackAuthMap(map: Record<string, OfflineAuthVaultRecord>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FALLBACK_AUTH_VAULT_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota
  }
}

async function putOfflineAuthRecord(rec: OfflineAuthVaultRecord): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) {
    const map = readFallbackAuthMap();
    map[rec.key] = rec;
    writeFallbackAuthMap(map);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_OFFLINE_AUTH, 'readwrite');
      tx.objectStore(STORE_OFFLINE_AUTH).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function getOfflineAuthRecord(key: string): Promise<OfflineAuthVaultRecord | null> {
  const idb = await openOfflineDb();
  if (!idb) {
    const map = readFallbackAuthMap();
    return map[key] || null;
  }
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_OFFLINE_AUTH, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_AUTH).get(key);
      req.onsuccess = () => resolve((req.result as OfflineAuthVaultRecord | undefined) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deleteOfflineAuthRecord(key: string): Promise<void> {
  const idb = await openOfflineDb();
  if (!idb) {
    const map = readFallbackAuthMap();
    delete map[key];
    writeFallbackAuthMap(map);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_OFFLINE_AUTH, 'readwrite');
      tx.objectStore(STORE_OFFLINE_AUTH).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function listAllOfflineAuthRecords(): Promise<OfflineAuthVaultRecord[]> {
  const idb = await openOfflineDb();
  if (!idb) {
    return Object.values(readFallbackAuthMap());
  }
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_OFFLINE_AUTH, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_AUTH).getAll();
      req.onsuccess = () => resolve((req.result as OfflineAuthVaultRecord[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveOfflineStaffVerifier(
  staffView: StaffCredentialView,
  profile: UserProfile,
  password: string
): Promise<void> {
  const usernameLower = staffView.username.trim().toLowerCase();
  if (!usernameLower || !password) return;
  const derived = await hashOfflineSecret(password);
  const record: OfflineStaffAuthRecord = {
    key: `staff:${usernameLower}`,
    kind: 'staff',
    username: usernameLower,
    staffView: { ...staffView, username: usernameLower },
    profile: { ...profile, createdAt: undefined, updatedAt: undefined },
    saltHex: derived.saltHex,
    hashHex: derived.hashHex,
    iterations: derived.iterations,
    updatedAt: new Date().toISOString(),
  };
  await putOfflineAuthRecord(record);
}

export async function removeOfflineStaffVerifier(username: string): Promise<void> {
  const usernameLower = username.trim().toLowerCase();
  if (!usernameLower) return;
  await deleteOfflineAuthRecord(`staff:${usernameLower}`);
}

export async function verifyOfflineStaffLogin(
  username: string,
  password: string
): Promise<
  | { ok: true; staffView: StaffCredentialView; profile: UserProfile }
  | { ok: false; reason: 'not_found' | 'suspended' | 'invalid_password' }
> {
  const usernameLower = username.trim().toLowerCase();
  if (!usernameLower || !password) {
    return { ok: false, reason: 'invalid_password' };
  }
  const existing = await getOfflineAuthRecord(`staff:${usernameLower}`);
  if (!existing || existing.kind !== 'staff') {
    return { ok: false, reason: 'not_found' };
  }
  if (existing.staffView.status !== 'active' || existing.profile.status !== 'active') {
    return { ok: false, reason: 'suspended' };
  }
  const valid = await verifyOfflineSecret(
    password,
    existing.saltHex,
    existing.hashHex,
    existing.iterations
  );
  if (!valid) {
    return { ok: false, reason: 'invalid_password' };
  }
  return {
    ok: true,
    staffView: existing.staffView,
    profile: existing.profile,
  };
}

export async function listOfflineStaffUsernames(): Promise<
  Array<{ username: string; displayName: string; role: UserProfile['role'] }>
> {
  const all = await listAllOfflineAuthRecords();
  return all
    .filter((r): r is OfflineStaffAuthRecord => r.kind === 'staff' && r.staffView.status === 'active')
    .map((r) => ({
      username: r.username,
      displayName: r.staffView.displayName,
      role: r.staffView.role,
    }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

export async function saveOfflineGoogleAccount(
  uid: string,
  email: string,
  profile: UserProfile
): Promise<OfflineGoogleAccountSummary> {
  const emailLower = email.trim().toLowerCase();
  const key = `google:${emailLower}`;
  const prev = await getOfflineAuthRecord(key);
  const existingGoogle = prev && prev.kind === 'google' ? prev : null;

  const record: OfflineGoogleAuthRecord = {
    key,
    kind: 'google',
    email: emailLower,
    uid,
    displayName: profile.displayName || emailLower,
    role: profile.role,
    department: profile.department,
    hasPin: Boolean(existingGoogle?.hasPin && existingGoogle?.hashHex),
    lastOnlineVerifiedAt: new Date().toISOString(),
    profile: { ...profile, createdAt: undefined, updatedAt: undefined },
    saltHex: existingGoogle?.saltHex,
    hashHex: existingGoogle?.hashHex,
    iterations: existingGoogle?.iterations,
  };
  await putOfflineAuthRecord(record);
  return {
    email: record.email,
    uid: record.uid,
    displayName: record.displayName,
    role: record.role,
    department: record.department,
    hasPin: record.hasPin,
    lastOnlineVerifiedAt: record.lastOnlineVerifiedAt,
  };
}

export async function setOfflineGooglePin(
  account: { uid: string; email: string; profile: UserProfile },
  pin: string
): Promise<OfflineGoogleAccountSummary> {
  const cleanPin = pin.trim();
  if (cleanPin.length < 4) {
    throw new Error('Offline PIN / Password must be at least 4 characters.');
  }
  const emailLower = account.email.trim().toLowerCase();
  if (!emailLower) {
    throw new Error('Verified Google email is required to configure Offline PIN.');
  }
  const key = `google:${emailLower}`;
  const derived = await hashOfflineSecret(cleanPin);
  const record: OfflineGoogleAuthRecord = {
    key,
    kind: 'google',
    email: emailLower,
    uid: account.uid,
    displayName: account.profile.displayName || emailLower,
    role: account.profile.role,
    department: account.profile.department,
    hasPin: true,
    lastOnlineVerifiedAt: new Date().toISOString(),
    profile: { ...account.profile, createdAt: undefined, updatedAt: undefined },
    saltHex: derived.saltHex,
    hashHex: derived.hashHex,
    iterations: derived.iterations,
  };
  await putOfflineAuthRecord(record);
  return {
    email: record.email,
    uid: record.uid,
    displayName: record.displayName,
    role: record.role,
    department: record.department,
    hasPin: true,
    lastOnlineVerifiedAt: record.lastOnlineVerifiedAt,
  };
}

export async function removeOfflineGooglePin(email: string): Promise<void> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return;
  const key = `google:${emailLower}`;
  const prev = await getOfflineAuthRecord(key);
  if (!prev || prev.kind !== 'google') return;
  await putOfflineAuthRecord({
    ...prev,
    hasPin: false,
    saltHex: undefined,
    hashHex: undefined,
    iterations: undefined,
  });
}

export async function verifyOfflineGooglePin(
  email: string,
  pin: string
): Promise<
  | { ok: true; uid: string; email: string; profile: UserProfile }
  | { ok: false; reason: 'not_found' | 'no_pin' | 'suspended' | 'invalid_pin' }
> {
  const emailLower = email.trim().toLowerCase();
  const cleanPin = pin.trim();
  if (!emailLower || !cleanPin) {
    return { ok: false, reason: 'invalid_pin' };
  }
  const existing = await getOfflineAuthRecord(`google:${emailLower}`);
  if (!existing || existing.kind !== 'google') {
    return { ok: false, reason: 'not_found' };
  }
  if (!existing.hasPin || !existing.saltHex || !existing.hashHex) {
    return { ok: false, reason: 'no_pin' };
  }
  if (existing.profile.status !== 'active') {
    return { ok: false, reason: 'suspended' };
  }
  const valid = await verifyOfflineSecret(
    cleanPin,
    existing.saltHex,
    existing.hashHex,
    existing.iterations || 100_000
  );
  if (!valid) {
    return { ok: false, reason: 'invalid_pin' };
  }
  return {
    ok: true,
    uid: existing.uid,
    email: existing.email,
    profile: existing.profile,
  };
}

export async function listOfflineGoogleAccounts(): Promise<OfflineGoogleAccountSummary[]> {
  const all = await listAllOfflineAuthRecords();
  return all
    .filter((r): r is OfflineGoogleAuthRecord => r.kind === 'google' && r.profile.status === 'active')
    .map((r) => ({
      email: r.email,
      uid: r.uid,
      displayName: r.displayName,
      role: r.role,
      department: r.department,
      hasPin: Boolean(r.hasPin && r.hashHex),
      lastOnlineVerifiedAt: r.lastOnlineVerifiedAt,
    }))
    .sort((a, b) => b.lastOnlineVerifiedAt.localeCompare(a.lastOnlineVerifiedAt));
}

export function saveActiveOfflineSession(session: ActiveOfflineSession): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ACTIVE_OFFLINE_SESSION_KEY, JSON.stringify(session));
    if (session.mode === 'staff') {
      localStorage.setItem(LEGACY_OFFLINE_STAFF_KEY, JSON.stringify(session.profile));
    } else {
      localStorage.removeItem(LEGACY_OFFLINE_STAFF_KEY);
    }
  } catch {
    // ignore storage quota
  }
}

export function loadActiveOfflineSession(): ActiveOfflineSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_OFFLINE_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ActiveOfflineSession;
      if (parsed && parsed.profile && parsed.profile.status === 'active') {
        return parsed;
      }
    }
    const legacyRaw = localStorage.getItem(LEGACY_OFFLINE_STAFF_KEY);
    if (legacyRaw) {
      const legacyProfile = JSON.parse(legacyRaw) as UserProfile;
      if (legacyProfile && legacyProfile.status === 'active') {
        return {
          mode: 'staff',
          profile: legacyProfile,
          staffView: {
            id: legacyProfile.uid,
            username: legacyProfile.displayName.toLowerCase().replace(/\s+/g, '.'),
            displayName: legacyProfile.displayName,
            role: legacyProfile.role,
            department: legacyProfile.department,
            jobTitle: legacyProfile.jobTitle,
            allowedModules: legacyProfile.allowedModules,
            status: legacyProfile.status,
            createdBy: 'offline-cache',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          signedInAt: new Date().toISOString(),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function clearActiveOfflineSession(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(ACTIVE_OFFLINE_SESSION_KEY);
    localStorage.removeItem(LEGACY_OFFLINE_STAFF_KEY);
  } catch {
    // ignore
  }
}

export function saveOfflineStaffSession(profile: UserProfile): void {
  try {
    localStorage.setItem(LEGACY_OFFLINE_STAFF_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota
  }
}

export function loadOfflineStaffSession(): UserProfile | null {
  const active = loadActiveOfflineSession();
  return active?.mode === 'staff' ? active.profile : null;
}

export function clearOfflineStaffSession(): void {
  clearActiveOfflineSession();
}

export function isLikelyOfflineError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('deadline-exceeded') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('transport')
  );
}
