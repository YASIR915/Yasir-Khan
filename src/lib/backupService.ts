import * as XLSX from 'xlsx';
import {
  AttendanceLog,
  BankAccount,
  BookerOrder,
  CashBookEntry,
  CCVDocument,
  CCVInvoiceLock,
  CCVNotification,
  Customer,
  CustomerTarget,
  DistributionSale,
  Expense,
  Investment,
  Invoice,
  ItemNetRate,
  MRSalarySlip,
  ORG_ID,
  OrgSettings,
  PartyLedgerNote,
  PharmaReturn,
  Product,
  PurchaseOrder,
  RecoveryVoucher,
  RepLocationPing,
  SalesmanDocument,
  SalesRep,
  SalesRepTarget,
  StockBatch,
  Vendor,
  WarehouseStockReceipt,
} from '../types/erp';
import type { DevotechImportMeta } from './devotechPersistence';

export interface ErpBackupDataset {
  settings: OrgSettings;
  customers: Customer[];
  vendors: Vendor[];
  products: Product[];
  invoices: Invoice[];
  purchaseOrders: PurchaseOrder[];
  expenses: Expense[];
  distributionSales: DistributionSale[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  customerTargets: CustomerTarget[];
  investments: Investment[];
  cashBookEntries: CashBookEntry[];
  salesReps: SalesRep[];
  salesRepTargets: SalesRepTarget[];
  bookerOrders: BookerOrder[];
  attendanceLogs: AttendanceLog[];
  repLocations: RepLocationPing[];
  recoveryVouchers?: RecoveryVoucher[];
  partyLedgerNotes?: PartyLedgerNote[];
  salarySlips?: MRSalarySlip[];
  ccvs?: CCVDocument[];
  ccvInvoiceLocks?: CCVInvoiceLock[];
  ccvNotifications?: CCVNotification[];
  salesmen?: SalesmanDocument[];
  warehouseReceipts?: WarehouseStockReceipt[];
  pharmaReturns?: PharmaReturn[];
  banks?: BankAccount[];
  devotechMeta?: DevotechImportMeta;
}

export type BackupTrigger = 'auto_30m' | 'auto_15m' | 'manual' | 'pre_update';

export interface ErpBackupBundle {
  version: string;
  orgId: string;
  companyName: string;
  createdAt: string;
  createdBy: string;
  trigger: BackupTrigger;
  totalRecords: number;
  data: ErpBackupDataset;
}

export interface StoredBackupSnapshot {
  id: string;
  createdAt: string;
  createdBy: string;
  trigger: BackupTrigger;
  totalRecords: number;
  sizeBytes: number;
  bundle: ErpBackupBundle;
}

export interface BackupPreferences {
  autoVault15m: boolean;
  autoDownload15m: boolean;
  lastBackupAt?: string;
}

const PREFS_KEY = 'atlas_erp_backup_prefs_v1';
const DB_NAME = 'atlas_erp_backup_vault';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const MAX_SNAPSHOTS = 24; // Keeps last 12 hours of 30-min snapshots cleanly

export const BACKUP_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

export function getBackupPreferences(): BackupPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return { autoVault15m: true, autoDownload15m: false };
    }
    const parsed = JSON.parse(raw) as Partial<BackupPreferences>;
    return {
      autoVault15m: parsed.autoVault15m !== false,
      autoDownload15m: Boolean(parsed.autoDownload15m),
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : undefined,
    };
  } catch {
    return { autoVault15m: true, autoDownload15m: false };
  }
}

export function saveBackupPreferences(prefs: BackupPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function sanitizeDates(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (Array.isArray(value)) return value.map(sanitizeDates);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeDates(v);
    }
    return out;
  }
  return value;
}

export function countDatasetRecords(data: ErpBackupDataset): number {
  return (
    data.customers.length +
    data.vendors.length +
    data.products.length +
    data.invoices.length +
    data.purchaseOrders.length +
    data.expenses.length +
    data.distributionSales.length +
    data.stockBatches.length +
    data.itemRates.length +
    data.customerTargets.length +
    data.investments.length +
    data.cashBookEntries.length +
    data.salesReps.length +
    data.salesRepTargets.length +
    data.bookerOrders.length +
    data.attendanceLogs.length +
    data.repLocations.length +
    (data.recoveryVouchers?.length || 0) +
    (data.partyLedgerNotes?.length || 0) +
    (data.salarySlips?.length || 0) +
    (data.ccvs?.length || 0) +
    (data.ccvInvoiceLocks?.length || 0) +
    (data.ccvNotifications?.length || 0) +
    (data.salesmen?.length || 0) +
    (data.banks?.length || 0)
  );
}

export function buildBackupBundle(
  dataset: ErpBackupDataset,
  createdBy: string,
  trigger: BackupTrigger
): ErpBackupBundle {
  const sanitized = sanitizeDates(dataset) as ErpBackupDataset;
  return {
    version: '1.0',
    orgId: ORG_ID,
    companyName: sanitized.settings?.companyName || 'AL-HARRAM ENTERPRISES, KOHAT.',
    createdAt: new Date().toISOString(),
    createdBy,
    trigger,
    totalRecords: countDatasetRecords(sanitized),
    data: sanitized,
  };
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open backup vault.'));
  });
}

export async function listBackupSnapshots(): Promise<StoredBackupSnapshot[]> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredBackupSnapshot[]) || [];
        items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('Failed to list backup snapshots.'));
    });
  } catch {
    return [];
  }
}

export async function saveBackupSnapshotToVault(
  bundle: ErpBackupBundle
): Promise<StoredBackupSnapshot | null> {
  try {
    const json = JSON.stringify(bundle);
    const snapshot: StoredBackupSnapshot = {
      id: `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: bundle.createdAt,
      createdBy: bundle.createdBy,
      trigger: bundle.trigger,
      totalRecords: bundle.totalRecords,
      sizeBytes: new Blob([json]).size,
      bundle,
    };

    const existing = await listBackupSnapshots();
    const toDelete = existing.slice(MAX_SNAPSHOTS - 1).map((s) => s.id);

    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(snapshot);
      for (const oldId of toDelete) {
        store.delete(oldId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write backup snapshot.'));
    });

    return snapshot;
  } catch {
    return null;
  }
}

export async function deleteBackupSnapshot(id: string): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete snapshot.'));
  });
}

export async function clearBackupVault(): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to clear vault.'));
  });
}

function makeTimestampSlug(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
}

export function downloadBackupJson(bundle: ErpBackupBundle): void {
  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `alharram-erp-backup-${makeTimestampSlug(bundle.createdAt)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBackupExcel(bundle: ErpBackupBundle): void {
  const wb = XLSX.utils.book_new();
  const appendSheet = (name: string, rows: unknown[]) => {
    const safeRows = rows.length > 0 ? rows : [{ Note: 'No records' }];
    const ws = XLSX.utils.json_to_sheet(safeRows as Record<string, unknown>[]);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  };

  appendSheet('DistributionSales', bundle.data.distributionSales);
  appendSheet('StockBatches', bundle.data.stockBatches);
  appendSheet('ItemRates_MRP_TP', bundle.data.itemRates);
  appendSheet('CustomerTargets', bundle.data.customerTargets);
  appendSheet('Investments', bundle.data.investments);
  appendSheet('CashBook', bundle.data.cashBookEntries);
  appendSheet('SalesReps_MR', bundle.data.salesReps);
  appendSheet('MR_Targets', bundle.data.salesRepTargets);
  appendSheet('Attendance_9AM', bundle.data.attendanceLogs);
  appendSheet('Live_GPS_Locations', bundle.data.repLocations);
  appendSheet('BookerOrders', bundle.data.bookerOrders);
  appendSheet('Invoices', bundle.data.invoices);
  appendSheet('Customers', bundle.data.customers);
  appendSheet('Products', bundle.data.products);
  appendSheet('Expenses', bundle.data.expenses);
  appendSheet('RecoveryVouchers', bundle.data.recoveryVouchers || []);
  appendSheet('PartyLedgerNotes', bundle.data.partyLedgerNotes || []);
  appendSheet('MRSalarySlips', bundle.data.salarySlips || []);

  XLSX.writeFile(wb, `alharram-erp-backup-${makeTimestampSlug(bundle.createdAt)}.xlsx`);
}

export async function parseBackupJsonFile(file: File): Promise<ErpBackupBundle> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<ErpBackupBundle>;
  if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.createdAt !== 'string') {
    throw new Error('Invalid Atlas ERP backup JSON file.');
  }
  return {
    version: String(parsed.version || '1.0'),
    orgId: String(parsed.orgId || ORG_ID),
    companyName: String(parsed.companyName || 'AL-HARRAM ENTERPRISES, KOHAT.'),
    createdAt: parsed.createdAt,
    createdBy: String(parsed.createdBy || 'Backup File'),
    trigger:
      parsed.trigger === 'auto_30m' ||
      parsed.trigger === 'auto_15m' ||
      parsed.trigger === 'pre_update'
        ? parsed.trigger
        : 'manual',
    totalRecords: Number(parsed.totalRecords || 0),
    data: {
      settings: parsed.data.settings,
      customers: Array.isArray(parsed.data.customers) ? parsed.data.customers : [],
      vendors: Array.isArray(parsed.data.vendors) ? parsed.data.vendors : [],
      products: Array.isArray(parsed.data.products) ? parsed.data.products : [],
      invoices: Array.isArray(parsed.data.invoices) ? parsed.data.invoices : [],
      purchaseOrders: Array.isArray(parsed.data.purchaseOrders) ? parsed.data.purchaseOrders : [],
      expenses: Array.isArray(parsed.data.expenses) ? parsed.data.expenses : [],
      distributionSales: Array.isArray(parsed.data.distributionSales) ? parsed.data.distributionSales : [],
      stockBatches: Array.isArray(parsed.data.stockBatches) ? parsed.data.stockBatches : [],
      itemRates: Array.isArray(parsed.data.itemRates) ? parsed.data.itemRates : [],
      customerTargets: Array.isArray(parsed.data.customerTargets) ? parsed.data.customerTargets : [],
      investments: Array.isArray(parsed.data.investments) ? parsed.data.investments : [],
      cashBookEntries: Array.isArray(parsed.data.cashBookEntries) ? parsed.data.cashBookEntries : [],
      salesReps: Array.isArray(parsed.data.salesReps) ? parsed.data.salesReps : [],
      salesRepTargets: Array.isArray(parsed.data.salesRepTargets) ? parsed.data.salesRepTargets : [],
      bookerOrders: Array.isArray(parsed.data.bookerOrders) ? parsed.data.bookerOrders : [],
      attendanceLogs: Array.isArray(parsed.data.attendanceLogs) ? parsed.data.attendanceLogs : [],
      repLocations: Array.isArray(parsed.data.repLocations) ? parsed.data.repLocations : [],
      recoveryVouchers: Array.isArray(parsed.data.recoveryVouchers) ? parsed.data.recoveryVouchers : [],
      partyLedgerNotes: Array.isArray(parsed.data.partyLedgerNotes) ? parsed.data.partyLedgerNotes : [],
      salarySlips: Array.isArray(parsed.data.salarySlips) ? parsed.data.salarySlips : [],
      banks: Array.isArray(parsed.data.banks) ? parsed.data.banks : undefined,
    },
  };
}
