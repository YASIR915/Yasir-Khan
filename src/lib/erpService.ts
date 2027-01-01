import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AccountOnMode,
  AttendanceLog,
  AuditLog,
  BankAccount,
  BookerOrder,
  BookerOrderLine,
  BookerOrderStatus,
  CashBookCategory,
  CashBookEntry,
  PaymentMethod,
  CCVDocument,
  CCVInvoiceLock,
  CCVMenuLabel,
  CCVPermissionKey,
  Customer,
  CustomerTarget,
  DailyCashClosing,
  DistributionSale,
  Expense,
  ExpenseCategory,
  ExpenseStatus,
  FIELD_LIMITS,
  Investment,
  InvestmentReferenceType,
  InvestmentStatus,
  Invoice,
  InvoiceItem,
  InvoiceStatus,
  ItemNetRate,
  ModuleId,
  MRSalarySlip,
  MRSalarySlipStatus,
  ORG_ID,
  OrgSettings,
  PartyLedgerNote,
  PartyLedgerNoteType,
  PRINCIPAL_COMPANIES,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderStatus,
  RecoveryAccountType,
  RecoveryAllocation,
  RecoveryPartyBreakdown,
  RecoveryPaymentMethod,
  RecoveryVoucher,
  RepLocationPing,
  RepTargetMode,
  RoleInvite,
  SalesRep,
  SalesRepItemTargetLine,
  SalesRepTarget,
  StockBatch,
  UserPrivateContact,
  UserProfile,
  UserRole,
  UserStatus,
  Vendor,
  WeekDayKey,
  WeeklySchedule,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  enqueueOfflineAction,
  getOfflineInvoiceItems,
  getOfflinePurchaseOrderItems,
  getOfflineQueue,
  isLikelyOfflineError,
  removeOfflineAction,
  updateSyncHealth,
} from './offlineQueue';
import { parseCsvText, ParsedSaleRow, ParsedStockRow } from './importExport';
import { resolveInvoiceParties, UnifiedParty } from './dualAccount';
import { calcMrpFromTp, calcTpFromMrp, numberToWordsPKR } from './rbac';
import { normalizeBatchNo, normalizeExpiry, resolveBatchPricing } from './batchLock';
import {
  assertValidBatchExpiryLines,
  isValidBatchNo,
  parseExpiryDate,
} from './batchExpiryGuard';
import { isValidDomain, normalizeDomainInput } from './domainUtils';
import {
  assertInvoiceNumberMandatory,
  formatAnnualInvoiceNumber,
  formatInvoiceCounterPrefix,
  getInvoiceCounterDocId,
  getInvoiceYearFromDate,
  sanitizeInvoicePrefix,
} from './invoiceNumberEngine';
import {
  computeSafeStockDeltaMerge,
  formatOfflineProvisionalInvoiceNumber,
  getOrCreateDeviceCode,
  isOfflineProvisionalNumber,
  reserveNextDeviceOfflineSequence,
} from './multiUserSafetyEngine';
import { emitLiveSyncEvent } from './liveSyncClient';
import { makeCcvLockDocId, resolveInvoiceClosedCcv } from './ccvEngine';
import {
  resolveInvoiceEffectiveNtn,
  resolveWhtRateForParty,
} from './taxEngine';
import {
  computePurchaseLine,
  computePurchaseTotals,
  formatAnnualGrnNumber,
  formatGrnPrefix,
  getGrnCounterDocId,
  getGrnYearFromDate,
  normalizeCompanyInvoiceNo,
} from './purchaseEngine';
import {
  ackServerPendingMutations,
  fetchServerPendingMutations,
  getMemoryStaffToken,
  queueStaffServerMutation,
} from './serverAuthClient';
import { assertPortalWritable } from './devotechPortalMode';

export function isStaffServerSession(): boolean {
  return !auth.currentUser && Boolean(getMemoryStaffToken());
}

export function shouldQueueOfflineLocally(): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  return !auth.currentUser && !getMemoryStaffToken();
}

function safeDocKey(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'doc';
}

function clampText(value: string | undefined, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

let docSeq = 0;
function makeDocId(prefix: string): string {
  docSeq = (docSeq + 1) % 10000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${docSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export interface ActorContext {
  uid: string;
  displayName: string;
  role: UserRole;
}

export async function logAudit(
  actor: ActorContext,
  action: string,
  module: string,
  targetId: string,
  summary: string
): Promise<void> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return;
  }
  const logId = makeDocId('log');
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      orgId: ORG_ID,
      actorUid: actor.uid,
      actorName: clampText(actor.displayName, FIELD_LIMITS.MAX_DISPLAY_NAME) || 'Staff',
      actorRole: actor.role,
      action: clampText(action, 80),
      module: clampText(module, 40),
      targetId: clampText(targetId, FIELD_LIMITS.MAX_ID_LEN),
      summary: clampText(summary, FIELD_LIMITS.MAX_SUMMARY),
      createdAt: serverTimestamp(),
    });
    void emitLiveSyncEvent({ module, action, targetId });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export const DEFAULT_SETTINGS: OrgSettings = {
  orgId: ORG_ID,
  erpName: 'AL-HARRAM MANAGEMENT SYSTEM',
  companyName: 'AL-HARRAM ENTERPRISES, KOHAT.',
  currency: 'PKR',
  defaultTaxRate: 0,
  invoicePrefix: 'INV',
  poPrefix: 'PO',
  principalCompanies: [...PRINCIPAL_COMPANIES],
  itemGroups: [],
  itemGroupMappings: [],
  shortcutBindings: [],
  ccvLabel: 'CCV',
  updatedBy: 'system',
};

export async function fetchOrgSettings(): Promise<OrgSettings> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return DEFAULT_SETTINGS;
  }
  const path = `settings/${ORG_ID}`;
  try {
    const snap = await getDoc(doc(db, 'settings', ORG_ID));
    if (!snap.exists()) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(snap.data() as OrgSettings) };
  } catch (error) {
    if (isLikelyOfflineError(error)) return DEFAULT_SETTINGS;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveOrgSettings(
  actor: ActorContext,
  input: Pick<OrgSettings, 'companyName' | 'currency' | 'defaultTaxRate' | 'invoicePrefix' | 'poPrefix'> & {
    erpName?: string;
    principalCompanies?: string[];
    itemGroups?: string[];
    itemGroupMappings?: string[];
    shortcutBindings?: string[];
    ccvLabel?: CCVMenuLabel;
    periodLockDate?: string;
    customDomain?: string;
  }
): Promise<void> {
  const path = `settings/${ORG_ID}`;
  try {
    const ref = doc(db, 'settings', ORG_ID);
    const existing = await getDoc(ref);
    const existingData = existing.exists() ? (existing.data() as Partial<OrgSettings>) : {};
    const erpNameClean = clampText(input.erpName, 80) || 'Atlas ERP';
    const rawCompanies = input.principalCompanies ?? existingData.principalCompanies ?? [...PRINCIPAL_COMPANIES];
    const cleanCompanies = Array.from(
      new Set(rawCompanies.map((c) => clampText(c.toUpperCase(), 40)).filter(Boolean))
    ).slice(0, 50);
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      erpName: erpNameClean,
      companyName: clampText(input.companyName, FIELD_LIMITS.MAX_COMPANY) || 'Atlas Operations Ltd.',
      currency: input.currency,
      defaultTaxRate: Math.max(0, Math.min(100, Number(input.defaultTaxRate) || 0)),
      invoicePrefix: clampText(input.invoicePrefix.toUpperCase(), 12) || 'INV',
      poPrefix: clampText(input.poPrefix.toUpperCase(), 12) || 'PO',
      principalCompanies: cleanCompanies.length > 0 ? cleanCompanies : [...PRINCIPAL_COMPANIES],
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };
    if (Array.isArray(input.itemGroups)) {
      payload.itemGroups = Array.from(new Set(input.itemGroups.map((s) => clampText(s, 120)).filter(Boolean))).slice(0, 150);
    } else if (Array.isArray(existingData.itemGroups)) {
      payload.itemGroups = existingData.itemGroups;
    }
    if (Array.isArray(input.itemGroupMappings)) {
      payload.itemGroupMappings = Array.from(new Set(input.itemGroupMappings.map((s) => clampText(s, 160)).filter(Boolean))).slice(0, 500);
    } else if (Array.isArray(existingData.itemGroupMappings)) {
      payload.itemGroupMappings = existingData.itemGroupMappings;
    }
    if (Array.isArray(input.shortcutBindings)) {
      payload.shortcutBindings = Array.from(new Set(input.shortcutBindings.map((s) => clampText(s, 40)).filter(Boolean))).slice(0, 45);
    } else if (Array.isArray(existingData.shortcutBindings)) {
      payload.shortcutBindings = existingData.shortcutBindings;
    }
    const nextCcvLabel = input.ccvLabel ?? existingData.ccvLabel;
    if (nextCcvLabel === 'CCV' || nextCcvLabel === 'Summary' || nextCcvLabel === 'DC') {
      payload.ccvLabel = nextCcvLabel;
    }
    if (input.periodLockDate !== undefined) {
      const cleanLock = clampText(input.periodLockDate.trim(), 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(cleanLock)) {
        payload.periodLockDate = cleanLock;
      } else if (existing.exists()) {
        payload.periodLockDate = deleteField();
      }
    } else if (typeof existingData.periodLockDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(existingData.periodLockDate)) {
      payload.periodLockDate = existingData.periodLockDate;
    }
    if (input.customDomain !== undefined) {
      const cleanDomain = normalizeDomainInput(input.customDomain);
      if (cleanDomain) {
        if (!isValidDomain(cleanDomain)) {
          throw new Error('Please enter a valid domain name (e.g. erp.alharram.com).');
        }
        payload.customDomain = cleanDomain;
      } else if (existing.exists() && existingData.customDomain) {
        payload.customDomain = deleteField();
      }
    } else if (existingData.customDomain) {
      payload.customDomain = existingData.customDomain;
    }
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, payload);
    }
    const domainSummary =
      input.customDomain !== undefined
        ? normalizeDomainInput(input.customDomain) || 'Cleared'
        : existingData.customDomain || 'None';
    await logAudit(
      actor,
      'UPDATE_SETTINGS',
      'Settings',
      ORG_ID,
      `Updated organization settings (${erpNameClean}, ${payload.currency}, Tax ${payload.defaultTaxRate}%, Domain ${domainSummary})`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function savePrincipalCompanies(
  actor: ActorContext,
  companies: string[]
): Promise<string[]> {
  const cleanCompanies = Array.from(
    new Set(companies.map((c) => clampText(c.toUpperCase(), 40)).filter(Boolean))
  ).slice(0, 50);
  const finalCompanies = cleanCompanies.length > 0 ? cleanCompanies : [...PRINCIPAL_COMPANIES];

  if (shouldQueueOfflineLocally()) {
    await enqueueOfflineAction({
      kind: 'save_companies',
      payload: { companies: finalCompanies },
    });
    return finalCompanies;
  }

  const path = `settings/${ORG_ID}`;
  try {
    const ref = doc(db, 'settings', ORG_ID);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        principalCompanies: finalCompanies,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...DEFAULT_SETTINGS,
        principalCompanies: finalCompanies,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    }
    await logAudit(
      actor,
      'UPDATE_COMPANIES',
      'Settings',
      ORG_ID,
      `Updated companies list (${finalCompanies.join(', ')})`
    );
    return finalCompanies;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOfflineAction({
        kind: 'save_companies',
        payload: { companies: finalCompanies },
      });
      return finalCompanies;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveItemGroupsConfig(
  actor: ActorContext,
  input: {
    itemGroups?: string[];
    itemGroupMappings?: string[];
    shortcutBindings?: string[];
  }
): Promise<{
  itemGroups?: string[];
  itemGroupMappings?: string[];
  shortcutBindings?: string[];
}> {
  const cleanPayload: {
    itemGroups?: string[];
    itemGroupMappings?: string[];
    shortcutBindings?: string[];
  } = {};
  if (Array.isArray(input.itemGroups)) {
    cleanPayload.itemGroups = Array.from(
      new Set(input.itemGroups.map((s) => clampText(s, 120)).filter(Boolean))
    ).slice(0, 150);
  }
  if (Array.isArray(input.itemGroupMappings)) {
    cleanPayload.itemGroupMappings = Array.from(
      new Set(input.itemGroupMappings.map((s) => clampText(s, 160)).filter(Boolean))
    ).slice(0, 500);
  }
  if (Array.isArray(input.shortcutBindings)) {
    cleanPayload.shortcutBindings = Array.from(
      new Set(input.shortcutBindings.map((s) => clampText(s, 40)).filter(Boolean))
    ).slice(0, 40);
  }

  if (shouldQueueOfflineLocally()) {
    await enqueueOfflineAction({
      kind: 'save_item_groups_config',
      payload: cleanPayload,
    });
    return cleanPayload;
  }

  const path = `settings/${ORG_ID}`;
  try {
    const ref = doc(db, 'settings', ORG_ID);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        ...cleanPayload,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...DEFAULT_SETTINGS,
        ...cleanPayload,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    }
    await logAudit(
      actor,
      'UPDATE_GROUPS_SHORTCUTS',
      'Settings',
      ORG_ID,
      `Updated groups/shortcuts (${cleanPayload.itemGroups ? `${cleanPayload.itemGroups.length} groups` : ''}${cleanPayload.shortcutBindings ? ` · ${cleanPayload.shortcutBindings.length} short keys` : ''})`
    );
    return cleanPayload;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOfflineAction({
        kind: 'save_item_groups_config',
        payload: cleanPayload,
      });
      return cleanPayload;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Team & RBAC
// ---------------------------------------------------------------------------
export async function fetchTeamMembers(): Promise<UserProfile[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return [];
  }
  const path = 'users';
  try {
    const q = query(collection(db, 'users'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    if (isLikelyOfflineError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchUserPrivateContact(uid: string): Promise<UserPrivateContact | null> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return null;
  }
  const path = `users/${uid}/private/contact`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'contact'));
    return snap.exists() ? (snap.data() as UserPrivateContact) : null;
  } catch (error) {
    if (isLikelyOfflineError(error)) return null;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateTeamMemberRole(
  actor: ActorContext,
  targetUser: UserProfile,
  updates: {
    role: UserRole;
    status: UserStatus;
    department: string;
    jobTitle: string;
    allowedModules?: ModuleId[];
    ccvPermissions?: CCVPermissionKey[];
  }
): Promise<void> {
  const path = `users/${targetUser.uid}`;
  try {
    const payload: Record<string, unknown> = {
      role: updates.role,
      status: updates.status,
      department: clampText(updates.department, FIELD_LIMITS.MAX_DEPARTMENT) || 'Operations',
      jobTitle: clampText(updates.jobTitle, FIELD_LIMITS.MAX_JOB_TITLE) || 'Staff',
      updatedAt: serverTimestamp(),
    };
    if (Array.isArray(updates.allowedModules)) {
      payload.allowedModules = updates.allowedModules.slice(0, 40);
    }
    if (Array.isArray(updates.ccvPermissions)) {
      payload.ccvPermissions = updates.ccvPermissions.slice(0, 15);
    }

    await updateDoc(doc(db, 'users', targetUser.uid), payload);
    const modNote =
      Array.isArray(updates.allowedModules) && updates.allowedModules.length > 0
        ? ` · Modules: ${updates.allowedModules.join(', ')}`
        : '';
    await logAudit(
      actor,
      'UPDATE_USER_RBAC',
      'Team',
      targetUser.uid,
      `Set ${targetUser.displayName} role to ${updates.role} (${updates.status})${modNote}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchRoleInvites(): Promise<RoleInvite[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return [];
  }
  const path = 'roleInvites';
  try {
    const q = query(collection(db, 'roleInvites'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RoleInvite, 'id'>) }));
  } catch (error) {
    if (isLikelyOfflineError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createRoleInvite(
  actor: ActorContext,
  input: {
    email: string;
    assignedRole: UserRole;
    department: string;
    jobTitle: string;
    allowedModules?: ModuleId[];
    ccvPermissions?: CCVPermissionKey[];
  }
): Promise<void> {
  const inviteId = makeDocId('inv');
  const path = `roleInvites/${inviteId}`;
  const normalizedEmail = clampText(input.email.toLowerCase(), FIELD_LIMITS.MAX_EMAIL);
  try {
    const payload: Record<string, unknown> = {
      email: normalizedEmail,
      assignedRole: input.assignedRole,
      department: clampText(input.department, FIELD_LIMITS.MAX_DEPARTMENT) || 'Operations',
      jobTitle: clampText(input.jobTitle, FIELD_LIMITS.MAX_JOB_TITLE) || 'Specialist',
      status: 'pending',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (Array.isArray(input.allowedModules) && input.allowedModules.length > 0) {
      payload.allowedModules = input.allowedModules.slice(0, 40);
    }
    if (Array.isArray(input.ccvPermissions) && input.ccvPermissions.length > 0) {
      payload.ccvPermissions = input.ccvPermissions.slice(0, 15);
    }
    await setDoc(doc(db, 'roleInvites', inviteId), payload);
    await logAudit(actor, 'CREATE_INVITE', 'Team', inviteId, `Invited ${normalizedEmail} as ${input.assignedRole}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeRoleInvite(actor: ActorContext, inviteId: string, email: string): Promise<void> {
  const path = `roleInvites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'roleInvites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    await logAudit(actor, 'REVOKE_INVITE', 'Team', inviteId, `Revoked invite for ${email}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Customers & Vendors
// ---------------------------------------------------------------------------
export async function fetchCustomers(): Promise<Customer[]> {
  const path = 'customers';
  try {
    const q = query(collection(db, 'customers'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCustomer(
  actor: ActorContext,
  input: {
    id?: string;
    presetId?: string;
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
  }
): Promise<string> {
  assertPortalWritable('Save Customer');
  const id = input.id || (input.presetId ? safeDocKey(input.presetId) : makeDocId('cust'));
  const path = `customers/${id}`;
  let isUpdate = Boolean(input.id);

  const accountOn: AccountOnMode =
    input.accountOn === 'fake' && input.settlementPartyName?.trim() ? 'fake' : 'normal';
  const cleanName = clampText(input.name, FIELD_LIMITS.MAX_COMPANY);
  const cleanCompany = clampText(input.company, FIELD_LIMITS.MAX_COMPANY);
  const cleanEmail = clampText(input.email, FIELD_LIMITS.MAX_EMAIL) || `${safeDocKey(id)}@customer.local`;
  const cleanCreditLimit = Math.max(0, Number(input.creditLimit) || 0);
  const cleanBalance = Math.max(0, Number(input.balance) || 0);

  const enqueueCustomerOffline = async () => {
    await enqueueOfflineAction({
      kind: 'save_customer',
      dedupeKey: `cust_${id}`,
      payload: {
        clientDocId: id,
        isUpdate,
        custCode: input.custCode?.trim() ? clampText(input.custCode, 40) : undefined,
        name: cleanName,
        company: cleanCompany,
        email: cleanEmail,
        phone: input.phone?.trim() ? clampText(input.phone, FIELD_LIMITS.MAX_PHONE) : undefined,
        address: input.address?.trim() ? clampText(input.address, FIELD_LIMITS.MAX_ADDRESS) : undefined,
        ntn: input.ntn?.trim() ? clampText(input.ntn, 40) : undefined,
        custType: input.custType?.trim() ? clampText(input.custType, 40) : undefined,
        licenseNo: input.licenseNo?.trim() ? clampText(input.licenseNo, 60) : undefined,
        licenseExpiry: input.licenseExpiry?.trim() ? clampText(input.licenseExpiry, 20) : undefined,
        form9No: input.form9No?.trim() ? clampText(input.form9No, 60) : undefined,
        form9Expiry: input.form9Expiry?.trim() ? clampText(input.form9Expiry, 20) : undefined,
        narcoticsLicenseNo: input.narcoticsLicenseNo?.trim() ? clampText(input.narcoticsLicenseNo, 60) : undefined,
        narcoticsLicenseExpiry: input.narcoticsLicenseExpiry?.trim() ? clampText(input.narcoticsLicenseExpiry, 20) : undefined,
        creditLimit: cleanCreditLimit,
        balance: cleanBalance,
        status: input.status,
        accountOn,
        settlementPartyId: accountOn === 'fake' && input.settlementPartyId?.trim() ? safeDocKey(input.settlementPartyId) : undefined,
        settlementPartyCode: accountOn === 'fake' && input.settlementPartyCode?.trim() ? clampText(input.settlementPartyCode, 40) : undefined,
        settlementPartyName: accountOn === 'fake' && input.settlementPartyName?.trim() ? clampText(input.settlementPartyName, 140) : undefined,
        cashOnly: input.cashOnly === true ? true : input.cashOnly === false ? false : undefined,
        cashOnlyReason: input.cashOnly && input.cashOnlyReason?.trim() ? clampText(input.cashOnlyReason, 200) : undefined,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueCustomerOffline();
    return id;
  }

  try {
    if (!isUpdate && input.presetId) {
      const existingSnap = await getDoc(doc(db, 'customers', id));
      if (existingSnap.exists()) isUpdate = true;
    }

    const baseData: Record<string, unknown> = {
      name: cleanName,
      company: cleanCompany,
      email: cleanEmail,
      creditLimit: cleanCreditLimit,
      balance: cleanBalance,
      status: input.status,
      accountOn,
      updatedAt: serverTimestamp(),
    };
    if (input.custCode?.trim()) baseData.custCode = clampText(input.custCode, 40);
    if (input.phone?.trim()) baseData.phone = clampText(input.phone, FIELD_LIMITS.MAX_PHONE);
    if (input.address?.trim()) baseData.address = clampText(input.address, FIELD_LIMITS.MAX_ADDRESS);
    if (input.ntn?.trim()) baseData.ntn = clampText(input.ntn, 40);
    if (input.custType?.trim()) baseData.custType = clampText(input.custType, 40);
    if (input.licenseNo?.trim()) baseData.licenseNo = clampText(input.licenseNo, 60);
    if (input.licenseExpiry?.trim()) baseData.licenseExpiry = clampText(input.licenseExpiry, 20);
    if (input.form9No?.trim()) baseData.form9No = clampText(input.form9No, 60);
    if (input.form9Expiry?.trim()) baseData.form9Expiry = clampText(input.form9Expiry, 20);
    if (input.narcoticsLicenseNo !== undefined) {
      if (input.narcoticsLicenseNo.trim()) {
        baseData.narcoticsLicenseNo = clampText(input.narcoticsLicenseNo, 60);
      } else if (isUpdate) {
        baseData.narcoticsLicenseNo = deleteField();
      }
    }
    if (input.narcoticsLicenseExpiry !== undefined) {
      if (input.narcoticsLicenseExpiry.trim()) {
        baseData.narcoticsLicenseExpiry = clampText(input.narcoticsLicenseExpiry, 20);
      } else if (isUpdate) {
        baseData.narcoticsLicenseExpiry = deleteField();
      }
    }

    if (accountOn === 'fake') {
      baseData.settlementPartyName = clampText(input.settlementPartyName, 140);
      if (input.settlementPartyId?.trim()) {
        baseData.settlementPartyId = safeDocKey(input.settlementPartyId);
      } else if (isUpdate) {
        baseData.settlementPartyId = deleteField();
      }
      if (input.settlementPartyCode?.trim()) {
        baseData.settlementPartyCode = clampText(input.settlementPartyCode, 40);
      } else if (isUpdate) {
        baseData.settlementPartyCode = deleteField();
      }
    } else if (isUpdate) {
      baseData.settlementPartyId = deleteField();
      baseData.settlementPartyCode = deleteField();
      baseData.settlementPartyName = deleteField();
    }

    if (input.cashOnly === true) {
      baseData.cashOnly = true;
      if (input.cashOnlyReason?.trim()) {
        baseData.cashOnlyReason = clampText(input.cashOnlyReason, 200);
      } else if (isUpdate) {
        baseData.cashOnlyReason = deleteField();
      }
    } else if (input.cashOnly === false) {
      baseData.cashOnly = false;
      if (isUpdate) {
        baseData.cashOnlyReason = deleteField();
      }
    }

    if (isUpdate) {
      await updateDoc(doc(db, 'customers', id), baseData);
      await logAudit(actor, 'UPDATE_CUSTOMER', 'Sales', id, `Updated customer ${baseData.company} (${accountOn})`);
    } else {
      await setDoc(doc(db, 'customers', id), {
        ...baseData,
        orgId: ORG_ID,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await logAudit(actor, 'CREATE_CUSTOMER', 'Sales', id, `Created customer ${baseData.company} (${accountOn})`);
    }
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueCustomerOffline();
      return id;
    }
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteCustomer(actor: ActorContext, id: string, company: string): Promise<void> {
  assertPortalWritable('Delete Customer');
  const path = `customers/${id}`;
  try {
    await deleteDoc(doc(db, 'customers', id));
    await logAudit(actor, 'DELETE_CUSTOMER', 'Sales', id, `Deleted customer ${company}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchVendors(): Promise<Vendor[]> {
  const path = 'vendors';
  try {
    const q = query(collection(db, 'vendors'), where('orgId', '==', ORG_ID), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Vendor, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveVendor(
  actor: ActorContext,
  input: {
    id?: string;
    presetId?: string;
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
  }
): Promise<string> {
  assertPortalWritable('Save Vendor');
  const id = input.id ? safeDocKey(input.id) : input.presetId ? safeDocKey(input.presetId) : makeDocId('vend');
  let isUpdate = Boolean(input.id);
  const path = `vendors/${id}`;
  const accountOn: AccountOnMode =
    input.accountOn === 'fake' && input.settlementPartyName?.trim() ? 'fake' : 'normal';
  const cleanName = clampText(input.name, FIELD_LIMITS.MAX_COMPANY);
  const cleanCompany = clampText(input.company, FIELD_LIMITS.MAX_COMPANY);
  const cleanEmail = clampText(input.email, FIELD_LIMITS.MAX_EMAIL);
  const cleanCategory = clampText(input.category, FIELD_LIMITS.MAX_CATEGORY) || 'General';
  const cleanTerms = clampText(input.paymentTerms, 40) || 'Net 30';
  const cleanBalance = Math.max(0, Number(input.balance) || 0);

  const enqueueVendorOffline = async () => {
    await enqueueOfflineAction({
      kind: 'save_vendor',
      dedupeKey: `vend_${id}`,
      payload: {
        clientDocId: id,
        isUpdate,
        name: cleanName,
        company: cleanCompany,
        email: cleanEmail,
        phone: input.phone?.trim() ? clampText(input.phone, FIELD_LIMITS.MAX_PHONE) : undefined,
        category: cleanCategory,
        paymentTerms: cleanTerms,
        balance: cleanBalance,
        status: input.status,
        accountOn,
        settlementPartyId:
          accountOn === 'fake' && input.settlementPartyId?.trim() ? safeDocKey(input.settlementPartyId) : undefined,
        settlementPartyCode:
          accountOn === 'fake' && input.settlementPartyCode?.trim() ? clampText(input.settlementPartyCode, 40) : undefined,
        settlementPartyName:
          accountOn === 'fake' && input.settlementPartyName?.trim() ? clampText(input.settlementPartyName, 140) : undefined,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueVendorOffline();
    return id;
  }

  try {
    if (!isUpdate && input.presetId) {
      const snap = await getDoc(doc(db, 'vendors', id));
      if (snap.exists()) isUpdate = true;
    }

    const baseData: Record<string, unknown> = {
      name: cleanName,
      company: cleanCompany,
      email: cleanEmail,
      category: cleanCategory,
      paymentTerms: cleanTerms,
      balance: cleanBalance,
      status: input.status,
      accountOn,
      updatedAt: serverTimestamp(),
    };
    if (input.phone?.trim()) baseData.phone = clampText(input.phone, FIELD_LIMITS.MAX_PHONE);

    if (accountOn === 'fake') {
      baseData.settlementPartyName = clampText(input.settlementPartyName, 140);
      if (input.settlementPartyId?.trim()) {
        baseData.settlementPartyId = safeDocKey(input.settlementPartyId);
      } else if (isUpdate) {
        baseData.settlementPartyId = deleteField();
      }
      if (input.settlementPartyCode?.trim()) {
        baseData.settlementPartyCode = clampText(input.settlementPartyCode, 40);
      } else if (isUpdate) {
        baseData.settlementPartyCode = deleteField();
      }
    } else if (isUpdate) {
      baseData.settlementPartyId = deleteField();
      baseData.settlementPartyCode = deleteField();
      baseData.settlementPartyName = deleteField();
    }

    if (isUpdate) {
      await updateDoc(doc(db, 'vendors', id), baseData);
      await logAudit(actor, 'UPDATE_VENDOR', 'Procurement', id, `Updated vendor ${baseData.company} (${accountOn})`);
    } else {
      await setDoc(doc(db, 'vendors', id), {
        ...baseData,
        orgId: ORG_ID,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await logAudit(actor, 'CREATE_VENDOR', 'Procurement', id, `Created vendor ${baseData.company} (${accountOn})`);
    }
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueVendorOffline();
      return id;
    }
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteVendor(actor: ActorContext, id: string, company: string): Promise<void> {
  assertPortalWritable('Delete Vendor');
  const path = `vendors/${id}`;
  try {
    await deleteDoc(doc(db, 'vendors', id));
    await logAudit(actor, 'DELETE_VENDOR', 'Procurement', id, `Deleted vendor ${company}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Inventory Products
// ---------------------------------------------------------------------------
export async function fetchProducts(): Promise<Product[]> {
  const path = 'products';
  try {
    const q = query(collection(db, 'products'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveProduct(
  actor: ActorContext,
  input: {
    id?: string;
    presetId?: string;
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
  }
): Promise<string> {
  assertPortalWritable('Save Product');
  const id = input.id ? safeDocKey(input.id) : input.presetId ? safeDocKey(input.presetId) : makeDocId('prod');
  let isUpdate = Boolean(input.id);
  const path = `products/${id}`;
  const cleanSku = clampText(input.sku.toUpperCase().replace(/[^A-Z0-9\-_]/g, '-'), FIELD_LIMITS.MAX_SKU);
  const finalSku = cleanSku.length >= 2 ? cleanSku : `SKU-${Date.now().toString().slice(-4)}`;
  const tpVal = Math.max(0, Number(input.unitPrice) || 0);
  const mrpVal =
    Number(input.mrp) > 0 ? Math.max(0, Number(input.mrp)) : tpVal > 0 ? calcMrpFromTp(tpVal) : 0;
  const finalUnitPrice = tpVal > 0 ? tpVal : calcTpFromMrp(mrpVal);
  const cleanName = clampText(input.name, FIELD_LIMITS.MAX_PRODUCT_NAME);
  const cleanCategory = clampText(input.category, FIELD_LIMITS.MAX_CATEGORY) || 'General';
  const cleanUnit = clampText(input.unit, FIELD_LIMITS.MAX_UNIT) || 'pcs';
  const cleanCost = Math.max(0, Number(input.costPrice) || 0);
  const cleanDistPct =
    input.distributionPct !== undefined && Number.isFinite(Number(input.distributionPct))
      ? Number(Math.max(0, Math.min(100, Number(input.distributionPct))).toFixed(2))
      : undefined;
  const cleanStock = Math.max(0, Number(input.stockQty) || 0);
  const cleanReorder = Math.max(0, Number(input.reorderLevel) || 0);
  const cleanLoc = input.warehouseLocation?.trim() ? clampText(input.warehouseLocation, 60) : undefined;
  const cleanBatchNo = normalizeBatchNo(input.batchNo) || undefined;
  const cleanExpiry = normalizeExpiry(input.expiryDate) || undefined;
  if (cleanBatchNo && !isValidBatchNo(cleanBatchNo)) {
    throw new Error(`Invalid Batch No "${cleanBatchNo}" — NIL / N/A / 0 / DEFAULT allowed nahi.`);
  }
  if (cleanExpiry && !parseExpiryDate(cleanExpiry).valid) {
    throw new Error(`Invalid Expiry "${cleanExpiry}" — sahih date likhein (maslan 09/27 ya 2027-09).`);
  }

  const enqueueProductOffline = async () => {
    await enqueueOfflineAction({
      kind: 'save_product',
      dedupeKey: `prod_${id}`,
      payload: {
        clientDocId: id,
        isUpdate,
        sku: finalSku,
        name: cleanName,
        category: cleanCategory,
        unit: cleanUnit,
        costPrice: cleanCost,
        unitPrice: finalUnitPrice,
        mrp: mrpVal,
        ...(cleanDistPct !== undefined ? { distributionPct: cleanDistPct } : {}),
        stockQty: cleanStock,
        reorderLevel: cleanReorder,
        warehouseLocation: cleanLoc,
        batchNo: cleanBatchNo,
        expiryDate: cleanExpiry,
        ...(input.isNarcotic !== undefined ? { isNarcotic: Boolean(input.isNarcotic) } : {}),
        status: input.status,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueProductOffline();
    return id;
  }

  try {
    if (!isUpdate && input.presetId) {
      const snap = await getDoc(doc(db, 'products', id));
      if (snap.exists()) isUpdate = true;
    }

    const baseData: Record<string, unknown> = {
      sku: finalSku,
      name: cleanName,
      category: cleanCategory,
      unit: cleanUnit,
      costPrice: cleanCost,
      unitPrice: finalUnitPrice,
      mrp: mrpVal,
      stockQty: cleanStock,
      reorderLevel: cleanReorder,
      status: input.status,
      updatedAt: serverTimestamp(),
    };
    if (cleanLoc) {
      baseData.warehouseLocation = cleanLoc;
    }
    if (cleanDistPct !== undefined) {
      baseData.distributionPct = cleanDistPct;
    }
    if (cleanBatchNo) {
      baseData.batchNo = cleanBatchNo;
    }
    if (cleanExpiry) {
      baseData.expiryDate = cleanExpiry;
    }
    if (typeof input.isNarcotic === 'boolean') {
      baseData.isNarcotic = input.isNarcotic;
    }

    if (isUpdate) {
      await updateDoc(doc(db, 'products', id), baseData);
      await logAudit(actor, 'UPDATE_PRODUCT', 'Inventory', id, `Updated SKU ${baseData.sku}`);
    } else {
      await setDoc(doc(db, 'products', id), {
        ...baseData,
        orgId: ORG_ID,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await logAudit(actor, 'CREATE_PRODUCT', 'Inventory', id, `Added SKU ${baseData.sku} (${baseData.name})`);
    }
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueProductOffline();
      return id;
    }
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function adjustProductStock(
  actor: ActorContext,
  product: Product,
  newQty: number,
  options?: { deltaQty?: number; isOfflineReplay?: boolean }
): Promise<void> {
  assertPortalWritable('Stock Adjustment');
  const path = `products/${product.id}`;
  const clamped = Math.max(0, Math.round(Number(newQty) || 0));
  const prevBase = Math.max(0, Math.round(Number(product.stockQty) || 0));
  const computedDelta =
    typeof options?.deltaQty === 'number' && Number.isFinite(options.deltaQty)
      ? Math.round(options.deltaQty)
      : clamped - prevBase;

  const enqueueStockOffline = async () => {
    await enqueueOfflineAction({
      kind: 'adjust_product_stock',
      dedupeKey: `prod_stk_${product.id}`,
      payload: {
        productId: product.id,
        sku: product.sku,
        unit: product.unit,
        prevStockQty: prevBase,
        newQty: clamped,
        deltaQty: computedDelta,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueStockOffline();
    return;
  }

  try {
    if (options?.isOfflineReplay) {
      // Atomic delta merge so concurrent offline stock edits never overwrite each other
      const mergeOutcome = await runTransaction(db, async (tx) => {
        const ref = doc(db, 'products', product.id);
        const snap = await tx.get(ref);
        const serverStock = snap.exists()
          ? Math.max(0, Math.round(Number((snap.data() as { stockQty?: number }).stockQty) || 0))
          : prevBase;
        const merge = computeSafeStockDeltaMerge({
          serverStock,
          prevLocalStock: prevBase,
          nextLocalStock: clamped,
          explicitDelta: computedDelta,
        });
        tx.update(ref, {
          stockQty: merge.mergedStock,
          updatedAt: serverTimestamp(),
        });
        return merge;
      });
      if (mergeOutcome.hadConflict) {
        updateSyncHealth({
          addConflict: {
            collection: 'products',
            docId: product.id,
            label: `${product.sku} Stock Merge`,
            resolution: mergeOutcome.note,
          },
        });
      }
      await logAudit(
        actor,
        'ADJUST_STOCK',
        'Inventory',
        product.id,
        `${product.sku}: ${mergeOutcome.note} ${product.unit}`
      );
      return;
    }

    await updateDoc(doc(db, 'products', product.id), {
      stockQty: clamped,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      actor,
      'ADJUST_STOCK',
      'Inventory',
      product.id,
      `Adjusted ${product.sku} stock from ${product.stockQty} to ${clamped} ${product.unit}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueStockOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProduct(actor: ActorContext, id: string, sku: string): Promise<void> {
  assertPortalWritable('Delete Product');
  const path = `products/${id}`;
  try {
    await deleteDoc(doc(db, 'products', id));
    await logAudit(actor, 'DELETE_PRODUCT', 'Inventory', id, `Deleted SKU ${sku}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Sales Invoices
// ---------------------------------------------------------------------------
export async function fetchInvoices(): Promise<Invoice[]> {
  const path = 'invoices';
  try {
    const q = query(collection(db, 'invoices'), where('orgId', '==', ORG_ID), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Invoice, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchInvoiceItems(invoiceId: string): Promise<InvoiceItem[]> {
  const path = `invoices/${invoiceId}/items`;
  if (typeof invoiceId === 'string' && invoiceId.startsWith('devo_inv_')) {
    return getOfflineInvoiceItems(invoiceId);
  }
  if (shouldQueueOfflineLocally()) {
    return getOfflineInvoiceItems(invoiceId);
  }
  try {
    const q = query(collection(db, 'invoices', invoiceId, 'items'), limit(50));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceItem, 'id'>) }));
    if (rows.length > 0) return rows;
    return await getOfflineInvoiceItems(invoiceId);
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      return getOfflineInvoiceItems(invoiceId);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function syncPaidInvoiceToCashBook(
  actor: ActorContext,
  invoiceId: string,
  inv: Partial<Invoice> & { customerName: string; invoiceNumber: string; totalAmount: number; issueDate: string }
): Promise<void> {
  const amount = Number(inv.totalAmount) || 0;
  if (amount <= 0) return;
  const cbId = safeDocKey(`cb_inv_${invoiceId}`);
  const resolved = resolveInvoiceParties(inv);
  try {
    const cbRef = doc(db, 'cashBook', cbId);
    const existing = await getDoc(cbRef);
    if (existing.exists()) return;

    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      entryDate: clampText(inv.issueDate, 20) || new Date().toISOString().slice(0, 10),
      type: 'in',
      category: 'Customer Receipt',
      partyName: clampText(resolved.settlementName, 140),
      amount,
      linkedInvoiceId: safeDocKey(invoiceId),
      accountOn: resolved.accountOn,
      originalPartyName: clampText(resolved.originalName, 140),
      settlementPartyName: clampText(resolved.settlementName, 140),
      notes: clampText(
        resolved.isFake
          ? `Invoice ${inv.invoiceNumber} settlement via ${resolved.settlementName} (Sales Original: ${resolved.originalName})`
          : `Invoice ${inv.invoiceNumber} payment receipt`,
        300
      ),
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (resolved.originalId) payload.originalPartyId = safeDocKey(resolved.originalId);
    if (resolved.originalCode) payload.originalPartyCode = clampText(resolved.originalCode, 40);
    if (resolved.settlementId) payload.settlementPartyId = safeDocKey(resolved.settlementId);
    if (resolved.settlementCode) payload.settlementPartyCode = clampText(resolved.settlementCode, 40);

    await setDoc(cbRef, payload);
  } catch (err) {
    console.warn('Auto Cash Book receipt sync skipped for invoice:', invoiceId, err);
  }
}

export async function createInvoiceWithItems(
  actor: ActorContext,
  input: {
    clientDocId?: string;
    invoiceNumber?: string;
    invoicePrefix?: string;
    invoiceYear?: number;
    invoiceSequence?: number;
    onAssignedInvoiceNumber?: (invoiceNumber: string, year: number, sequence: number) => void;
    ccv?: string;
    customer: Customer;
    bookerId?: string;
    bookerCode?: string;
    bookerName?: string;
    salesmanId?: string;
    salesmanCode?: string;
    salesmanName?: string;
    status: InvoiceStatus;
    issueDate: string;
    dueDate: string;
    taxRate: number;
    whtRate?: number;
    notes?: string;
    dualAccount?: {
      accountOn: AccountOnMode;
      settlementParty?: UnifiedParty | null;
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
    };
    items: Array<{
      product: Product;
      quantity: number;
      bonus?: number;
      cartons?: number;
      packets?: number;
      batchExp?: string;
      mrp?: number;
      unitPrice: number;
      discountAmount?: number;
    }>;
  }
): Promise<string> {
  assertPortalWritable('New Invoice');
  if (!input.salesmanName || !input.salesmanName.trim()) {
    throw new Error('Salesman selection is required. An invoice cannot proceed without a selected Salesman.');
  }
  // Mandatory Batch & Expiry check on every invoice line (blocks blank, NIL, N/A, 0, DEFAULT)
  assertValidBatchExpiryLines(
    'SALES_INVOICE',
    input.items.map((item) => ({
      itemName: item.product.name,
      batchExp: item.batchExp,
      qty: item.quantity,
    })),
  );
  const invoiceId = input.clientDocId ? safeDocKey(input.clientDocId) : makeDocId('inv');
  const path = `invoices/${invoiceId}`;
  const taxRate = Math.max(0, Math.min(100, Number(input.taxRate) || 0));

  // Resolve Dual Account mode first so WHT uses printed/settlement party NTN in Dual Account (fake) mode
  const rawMode: AccountOnMode =
    input.dualAccount?.accountOn ?? (input.customer.accountOn === 'fake' ? 'fake' : 'normal');
  const settParty = input.dualAccount?.settlementParty || null;
  const settName =
    rawMode === 'fake'
      ? (
          input.dualAccount?.settlementPartyName ||
          settParty?.company ||
          (input.dualAccount ? '' : input.customer.settlementPartyName) ||
          ''
        ).trim()
      : '';
  const effectiveMode: AccountOnMode = rawMode === 'fake' && settName ? 'fake' : 'normal';
  const settId =
    effectiveMode === 'fake'
      ? input.dualAccount?.settlementPartyId || settParty?.id || input.customer.settlementPartyId || ''
      : '';
  const settCode =
    effectiveMode === 'fake'
      ? input.dualAccount?.settlementPartyCode || settParty?.custCode || input.customer.settlementPartyCode || ''
      : '';
  const settAddress = settParty?.address?.trim() || input.dualAccount?.settlementPartyAddress?.trim() || '';
  const settNtn = settParty?.ntn?.trim() || input.dualAccount?.settlementPartyNtn?.trim() || '';
  const settType = settParty?.custType?.trim() || input.dualAccount?.settlementPartyType?.trim() || '';
  const settLicenseNo = settParty?.licenseNo?.trim() || input.dualAccount?.settlementLicenseNo?.trim() || '';
  const settLicenseExp = settParty?.licenseExpiry?.trim() || input.dualAccount?.settlementLicenseExpiry?.trim() || '';
  const settForm9No = settParty?.form9No?.trim() || input.dualAccount?.settlementForm9No?.trim() || '';
  const settForm9Exp = settParty?.form9Expiry?.trim() || input.dualAccount?.settlementForm9Expiry?.trim() || '';

  // Strict NTN-based WHT rule: NTN saved -> 0.5%, No NTN -> 2.5%
  const effectiveNtn = resolveInvoiceEffectiveNtn({
    accountOn: effectiveMode,
    customerNtn: input.customer.ntn,
    settlementPartyName: settName,
    settlementPartyNtn: settNtn,
  });
  const whtRate = resolveWhtRateForParty(effectiveNtn).whtRate;

  let subtotal = 0;
  let discountTotal = 0;
  let totalUnits = 0;
  let totalBonus = 0;
  let totalCartons = 0;
  let totalPackets = 0;

  const computedItems = input.items.map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const bon = Math.max(0, Number(item.bonus) || 0);
    const cartons = Math.max(0, Number(item.cartons) || 0);
    const packets = Math.max(0, Number(item.packets ?? qty + bon) || qty + bon);
    const tp = Math.max(0, Number(item.unitPrice) || 0);
    const mrp = Number(item.mrp) > 0 ? Number(item.mrp) : item.product.mrp || calcMrpFromTp(tp);
    const gross = Number((qty * tp).toFixed(2));
    const disc = Math.max(0, Number(item.discountAmount) || 0);
    const netLine = Number(Math.max(0, gross - disc).toFixed(2));
    const lineWht = Number(((netLine * whtRate) / 100).toFixed(2));

    subtotal += netLine;
    discountTotal += disc;
    totalUnits += qty;
    totalBonus += bon;
    totalCartons += cartons;
    totalPackets += packets;

    return {
      itemId: makeDocId('item'),
      product: item.product,
      batchExp: clampText(item.batchExp, 60),
      qty,
      bon,
      cartons,
      packets,
      mrp,
      tp,
      gross,
      disc,
      lineWht,
      netLine,
    };
  });

  subtotal = Number(subtotal.toFixed(2));
  discountTotal = Number(discountTotal.toFixed(2));
  const taxAmount = Number(((subtotal * taxRate) / 100).toFixed(2));
  const whtAmount = Number(((subtotal * whtRate) / 100).toFixed(2));
  const totalAmount = Number((subtotal + taxAmount + whtAmount).toFixed(2));
  const amountInWords = numberToWordsPKR(totalAmount);

  const cleanIssueDate = (input.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 20);
  const cleanDueDate = (input.dueDate || cleanIssueDate).slice(0, 20);
  const invoiceYear =
    Number.isInteger(input.invoiceYear) && Number(input.invoiceYear) >= 2000 && Number(input.invoiceYear) <= 2100
      ? Number(input.invoiceYear)
      : getInvoiceYearFromDate(cleanIssueDate);
  const prefix = sanitizeInvoicePrefix(input.invoicePrefix);
  const counterId = getInvoiceCounterDocId(invoiceYear);
  const offlineFallbackNumber =
    input.invoiceNumber?.trim()
      ? clampText(input.invoiceNumber, FIELD_LIMITS.MAX_DOC_NUMBER)
      : formatAnnualInvoiceNumber(prefix, invoiceYear, Math.max(1, Number(input.invoiceSequence) || 1));
  const cleanInvoiceNumber = clampText(offlineFallbackNumber, FIELD_LIMITS.MAX_DOC_NUMBER);
  const cleanCustomerName = clampText(input.customer.company || input.customer.name, FIELD_LIMITS.MAX_COMPANY) || 'Party';
  const cleanAmountWords = clampText(amountInWords, 240);
  const cleanSalesman = clampText(input.salesmanName, 100);

  const enqueueInvoiceOffline = async () => {
    const devCode = getOrCreateDeviceCode();
    const localSeq = reserveNextDeviceOfflineSequence(invoiceYear);
    const provisionalNo = isOfflineProvisionalNumber(cleanInvoiceNumber)
      ? cleanInvoiceNumber
      : formatOfflineProvisionalInvoiceNumber(devCode, invoiceYear, localSeq);
    const validatedNum = assertInvoiceNumberMandatory(provisionalNo);
    input.onAssignedInvoiceNumber?.(validatedNum, invoiceYear, localSeq);
    await enqueueOfflineAction({
      kind: 'create_invoice',
      dedupeKey: invoiceId,
      payload: {
        clientDocId: invoiceId,
        invoiceNumber: validatedNum,
        invoiceYear,
        invoiceSequence: localSeq,
        ccv: input.ccv?.trim() ? clampText(input.ccv, 40) : undefined,
        customerId: input.customer.id,
        customerName: cleanCustomerName,
        partyCode: input.customer.custCode?.trim() ? clampText(input.customer.custCode, 40) : undefined,
        partyAddress: input.customer.address?.trim() ? clampText(input.customer.address, 240) : undefined,
        partyNtn: input.customer.ntn?.trim() ? clampText(input.customer.ntn, 40) : undefined,
        partyType: input.customer.custType?.trim() ? clampText(input.customer.custType, 40) : undefined,
        licenseNo: input.customer.licenseNo?.trim() ? clampText(input.customer.licenseNo, 60) : undefined,
        licenseExpiry: input.customer.licenseExpiry?.trim() ? clampText(input.customer.licenseExpiry, 20) : undefined,
        form9No: input.customer.form9No?.trim() ? clampText(input.customer.form9No, 60) : undefined,
        form9Expiry: input.customer.form9Expiry?.trim() ? clampText(input.customer.form9Expiry, 20) : undefined,
        bookerId: input.bookerId?.trim() ? clampText(input.bookerId, 128) : undefined,
        bookerCode: input.bookerCode?.trim() ? clampText(input.bookerCode, 40) : undefined,
        bookerName: input.bookerName?.trim() ? clampText(input.bookerName, 100) : undefined,
        salesmanId: input.salesmanId?.trim() ? clampText(input.salesmanId, 128) : undefined,
        salesmanCode: input.salesmanCode?.trim() ? clampText(input.salesmanCode, 40) : undefined,
        salesmanName: cleanSalesman,
        status: input.status,
        issueDate: cleanIssueDate,
        dueDate: cleanDueDate,
        subtotal,
        taxRate,
        taxAmount,
        whtRate,
        whtAmount,
        discountTotal,
        totalUnits,
        totalBonus,
        totalCartons,
        totalPackets,
        totalAmount,
        amountInWords: cleanAmountWords,
        notes: input.notes?.trim() ? clampText(input.notes, FIELD_LIMITS.MAX_NOTES) : undefined,
        accountOn: effectiveMode,
        settlementPartyId: effectiveMode === 'fake' && settId.trim() ? safeDocKey(settId) : undefined,
        settlementPartyCode: effectiveMode === 'fake' && settCode.trim() ? clampText(settCode, 40) : undefined,
        settlementPartyName: effectiveMode === 'fake' ? clampText(settName, 140) : undefined,
        settlementPartyAddress: effectiveMode === 'fake' && settAddress ? clampText(settAddress, 240) : undefined,
        settlementPartyNtn: effectiveMode === 'fake' && settNtn ? clampText(settNtn, 40) : undefined,
        settlementPartyType: effectiveMode === 'fake' && settType ? clampText(settType, 40) : undefined,
        settlementLicenseNo: effectiveMode === 'fake' && settLicenseNo ? clampText(settLicenseNo, 60) : undefined,
        settlementLicenseExpiry: effectiveMode === 'fake' && settLicenseExp ? clampText(settLicenseExp, 20) : undefined,
        settlementForm9No: effectiveMode === 'fake' && settForm9No ? clampText(settForm9No, 60) : undefined,
        settlementForm9Expiry: effectiveMode === 'fake' && settForm9Exp ? clampText(settForm9Exp, 20) : undefined,
        items: computedItems.map((item) => ({
          id: item.itemId,
          productId: item.product.id,
          sku: clampText(item.product.sku, FIELD_LIMITS.MAX_SKU),
          productName: clampText(item.product.name, FIELD_LIMITS.MAX_PRODUCT_NAME),
          batchExp: item.batchExp || undefined,
          quantity: item.qty,
          bonus: item.bon,
          cartons: item.cartons,
          packets: item.packets,
          mrp: item.mrp,
          unitPrice: item.tp,
          grossAmount: item.gross,
          discountAmount: item.disc,
          whtAmount: item.lineWht,
          lineTotal: item.netLine,
        })),
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueInvoiceOffline();
    input.onAssignedInvoiceNumber?.(cleanInvoiceNumber, invoiceYear, Math.max(1, Number(input.invoiceSequence) || 1));
    return invoiceId;
  }

  let isValidationError = false;
  let currentWritePath = path;
  let debugMeta: Record<string, unknown> = { step: 'init', path };
  try {
    const authUid = auth.currentUser?.uid || actor.uid;
    if (!authUid) {
      isValidationError = true;
      throw new Error('Your login session expired. Please sign in again before creating an invoice.');
    }

    if (input.clientDocId) {
      currentWritePath = path;
      const existingInv = await getDoc(doc(db, 'invoices', invoiceId));
      if (existingInv.exists()) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        const existingData = existingInv.data() as { invoiceNumber?: string; invoiceYear?: number; invoiceSequence?: number };
        if (existingData.invoiceNumber) {
          input.onAssignedInvoiceNumber?.(
            existingData.invoiceNumber,
            Number(existingData.invoiceYear || invoiceYear),
            Number(existingData.invoiceSequence || 1)
          );
        }
        return invoiceId;
      }
    }

    // Verify customer FK exists on the live server (not just local IndexedDB cache)
    const customerId = input.customer.id?.trim() || '';
    if (!customerId || !FIELD_LIMITS.ID_REGEX.test(customerId) || customerId.length > FIELD_LIMITS.MAX_ID_LEN) {
      isValidationError = true;
      throw new Error('Invalid Customer ID. Please select an existing saved customer from the directory.');
    }
    currentWritePath = `customers/${customerId}`;
    let custExistsOnServer = false;
    let custCheckSource: 'server' | 'cache_fallback' = 'server';
    let custServerErr: string | null = null;
    let custOrgId: string | null = null;
    try {
      const custSnap = await getDocFromServer(doc(db, 'customers', customerId));
      custExistsOnServer = custSnap.exists();
      if (custExistsOnServer) {
        const cd = custSnap.data() as { orgId?: unknown };
        custOrgId = typeof cd.orgId === 'string' ? cd.orgId : String(cd.orgId ?? null);
      }
    } catch (custErr) {
      if (isLikelyOfflineError(custErr)) {
        throw custErr;
      }
      custCheckSource = 'cache_fallback';
      custServerErr = custErr instanceof Error ? custErr.message.slice(0, 120) : String(custErr).slice(0, 120);
      const custSnap = await getDoc(doc(db, 'customers', customerId));
      custExistsOnServer = custSnap.exists();
      if (custExistsOnServer) {
        const cd = custSnap.data() as { orgId?: unknown };
        custOrgId = typeof cd.orgId === 'string' ? cd.orgId : String(cd.orgId ?? null);
      }
    }
    if (!custExistsOnServer) {
      isValidationError = true;
      throw new Error(
        `Customer "${cleanCustomerName}" (ID: ${customerId}) does not exist in the cloud database yet. Please save the customer or click Sync Now before creating this invoice.`
      );
    }

    // Defensive sanitization of every field against Firestore isValidInvoice rules
    const safeIssueDate =
      cleanIssueDate.length >= 4 && cleanIssueDate.length <= 20
        ? cleanIssueDate
        : new Date().toISOString().slice(0, 10);
    const safeDueDate =
      cleanDueDate.length >= 4 && cleanDueDate.length <= 20 ? cleanDueDate : safeIssueDate;
    const safeSalesmanName = clampText(cleanSalesman, 100);
    if (!safeSalesmanName) {
      isValidationError = true;
      throw new Error('Salesman selection is required (1–100 characters).');
    }

    const baseInvoicePayload: Record<string, unknown> = {
      orgId: ORG_ID,
      customerId,
      customerName: cleanCustomerName,
      status: input.status,
      issueDate: safeIssueDate,
      dueDate: safeDueDate,
      subtotal: Number.isFinite(subtotal) ? Math.max(0, subtotal) : 0,
      taxRate: Number.isFinite(taxRate) ? Math.max(0, Math.min(100, taxRate)) : 0,
      taxAmount: Number.isFinite(taxAmount) ? Math.max(0, taxAmount) : 0,
      whtRate: Number.isFinite(whtRate) ? Math.max(0, Math.min(100, whtRate)) : 0,
      whtAmount: Number.isFinite(whtAmount) ? Math.max(0, whtAmount) : 0,
      discountTotal: Number.isFinite(discountTotal) ? Math.max(0, discountTotal) : 0,
      totalUnits: Number.isFinite(totalUnits) ? Math.max(0, totalUnits) : 0,
      totalBonus: Number.isFinite(totalBonus) ? Math.max(0, totalBonus) : 0,
      totalCartons: Number.isFinite(totalCartons) ? Math.max(0, totalCartons) : 0,
      totalPackets: Number.isFinite(totalPackets) ? Math.max(0, totalPackets) : 0,
      totalAmount: Number.isFinite(totalAmount) ? Math.max(0, totalAmount) : 0,
      amountInWords: cleanAmountWords,
      itemCount: computedItems.length,
      accountOn: effectiveMode,
      createdBy: authUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const setOptStr = (key: string, val: unknown, maxLen: number) => {
      const s = clampText(val === null || val === undefined ? '' : String(val), maxLen);
      if (s) baseInvoicePayload[key] = s;
    };
    setOptStr('ccv', input.ccv, 40);
    setOptStr('partyCode', input.customer.custCode, 40);
    setOptStr('partyAddress', input.customer.address, 240);
    setOptStr('partyNtn', input.customer.ntn, 40);
    setOptStr('partyType', input.customer.custType, 40);
    setOptStr('licenseNo', input.customer.licenseNo, 60);
    setOptStr('licenseExpiry', input.customer.licenseExpiry, 20);
    setOptStr('form9No', input.customer.form9No, 60);
    setOptStr('form9Expiry', input.customer.form9Expiry, 20);
    if (effectiveMode === 'fake') {
      baseInvoicePayload.settlementPartyName = clampText(settName, 140);
      if (settId.trim()) baseInvoicePayload.settlementPartyId = safeDocKey(settId);
      setOptStr('settlementPartyCode', settCode, 40);
      setOptStr('settlementPartyAddress', settAddress, 240);
      setOptStr('settlementPartyNtn', settNtn, 40);
      setOptStr('settlementPartyType', settType, 40);
      setOptStr('settlementLicenseNo', settLicenseNo, 60);
      setOptStr('settlementLicenseExpiry', settLicenseExp, 20);
      setOptStr('settlementForm9No', settForm9No, 60);
      setOptStr('settlementForm9Expiry', settForm9Exp, 20);
    }
    setOptStr('bookerId', input.bookerId, 128);
    setOptStr('bookerCode', input.bookerCode, 40);
    setOptStr('bookerName', input.bookerName, 100);
    setOptStr('salesmanId', input.salesmanId, 128);
    setOptStr('salesmanCode', input.salesmanCode, 40);
    baseInvoicePayload.salesmanName = safeSalesmanName;
    setOptStr('notes', input.notes, FIELD_LIMITS.MAX_NOTES);
    if (input.status !== 'draft') baseInvoicePayload.approvedBy = authUid;

    // Pre-check auth & payload basics so we diagnose exact rule issues cleanly
    if (!FIELD_LIMITS.ID_REGEX.test(authUid) || authUid.length > 128) {
      isValidationError = true;
      throw new Error('Invalid authenticated user ID. Please sign out and sign in again.');
    }

    // Atomic yearly counter (erpCounters/invoice_YYYY -> resets to 1 every calendar year e.g. 2027)
    // + permanent uniqueness lock (invoiceCodeLocks/{invoiceNumber}) + parent invoice creation
    const counterRef = doc(db, 'erpCounters', counterId);
    const invoiceRef = doc(db, 'invoices', invoiceId);
    let lastAttempt: {
      counterExists: boolean;
      counterDoc: Record<string, unknown>;
      lockId: string;
      lockDoc: Record<string, unknown>;
      finalPayload: Record<string, unknown>;
      assignedNumber: string;
      nextSeq: number;
    } | null = null;

    let txResult: { assignedNumber: string; nextSeq: number };
    try {
      txResult = await runTransaction(db, async (tx) => {
        currentWritePath = `erpCounters/${counterId}`;
        debugMeta = { step: 'tx_get_counter', counterId, customerId, authUid, actorUid: actor.uid };
        const counterSnap = await tx.get(counterRef);
        const nextSeq = counterSnap.exists()
          ? Math.max(1, Number((counterSnap.data() as { lastSequence?: number }).lastSequence || 0) + 1)
          : 1;
        const assignedNumber = assertInvoiceNumberMandatory(
          formatAnnualInvoiceNumber(prefix, invoiceYear, nextSeq)
        );
        const lockRef = doc(db, 'invoiceCodeLocks', assignedNumber);
        currentWritePath = `invoiceCodeLocks/${assignedNumber}`;
        debugMeta = {
          step: 'tx_get_lock',
          counterId,
          counterExists: counterSnap.exists(),
          assignedNumber,
          nextSeq,
          invoiceYear,
          customerId,
        };
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          isValidationError = true;
          throw new Error(`Invoice number collision detected (${assignedNumber}). Please retry saving.`);
        }

        const counterPrefix = formatInvoiceCounterPrefix(prefix, invoiceYear);
        const counterDoc: Record<string, unknown> = counterSnap.exists()
          ? {
              lastSequence: nextSeq,
              updatedBy: authUid,
              updatedAt: serverTimestamp(),
            }
          : {
              orgId: ORG_ID,
              counterKey: counterId,
              prefix: counterPrefix,
              lastSequence: nextSeq,
              updatedBy: authUid,
              updatedAt: serverTimestamp(),
            };
        const lockDoc: Record<string, unknown> = {
          orgId: ORG_ID,
          invoiceNumber: assignedNumber,
          invoiceYear,
          invoiceSequence: nextSeq,
          invoiceId,
          lockedByUid: authUid,
          createdAt: serverTimestamp(),
        };
        const finalPayload: Record<string, unknown> = {
          ...baseInvoicePayload,
          invoiceNumber: assignedNumber,
          invoiceYear,
          invoiceSequence: nextSeq,
        };

        const ruleChecks: string[] = [];
        if (!/^invoice_[0-9]{4}$/.test(counterId)) ruleChecks.push(`counterId=${counterId}`);
        if (!counterSnap.exists() && nextSeq !== 1) ruleChecks.push(`counterNewSeq=${nextSeq}`);
        if (counterPrefix.length < 1 || counterPrefix.length > 16) ruleChecks.push(`counterPrefixLen=${counterPrefix.length}`);
        if (!/^[A-Z0-9]{2,10}-[0-9]{4}-[0-9]{4,}$/.test(assignedNumber)) ruleChecks.push(`invoiceNumberFmt=${assignedNumber}`);
        if (!FIELD_LIMITS.ID_REGEX.test(invoiceId) || invoiceId.length > 128) ruleChecks.push(`invoiceId=${invoiceId}`);
        if (!FIELD_LIMITS.ID_REGEX.test(customerId) || customerId.length > 128) ruleChecks.push(`customerId=${customerId}`);
        if (!FIELD_LIMITS.ID_REGEX.test(authUid) || authUid.length > 128) ruleChecks.push(`authUid=${authUid}`);
        if (typeof finalPayload.customerName !== 'string' || finalPayload.customerName.length < 1 || finalPayload.customerName.length > 120) ruleChecks.push(`customerNameLen`);
        if (typeof finalPayload.salesmanName !== 'string' || finalPayload.salesmanName.length < 1 || finalPayload.salesmanName.length > 100) ruleChecks.push(`salesmanNameLen`);
        if (typeof finalPayload.issueDate !== 'string' || finalPayload.issueDate.length < 4 || finalPayload.issueDate.length > 20) ruleChecks.push(`issueDate`);
        if (typeof finalPayload.dueDate !== 'string' || finalPayload.dueDate.length < 4 || finalPayload.dueDate.length > 20) ruleChecks.push(`dueDate`);
        if (ruleChecks.length > 0) {
          isValidationError = true;
          throw new Error(`Invoice validation failed before saving: ${ruleChecks.join(', ')}`);
        }

        lastAttempt = {
          counterExists: counterSnap.exists(),
          counterDoc,
          lockId: assignedNumber,
          lockDoc,
          finalPayload,
          assignedNumber,
          nextSeq,
        };

        currentWritePath = `${path} (tx:${counterSnap.exists() ? 'update' : 'create'}:${counterId}+lock:${assignedNumber})`;
        const invoiceFieldAudit: Record<string, string> = {};
        for (const [k, v] of Object.entries(finalPayload)) {
          if (k === 'createdAt' || k === 'updatedAt') {
            invoiceFieldAudit[k] = 'serverTimestamp';
          } else if (typeof v === 'string') {
            invoiceFieldAudit[k] = `str(${v.length})`;
          } else if (typeof v === 'number') {
            invoiceFieldAudit[k] = `num(${Number.isFinite(v) ? v : 'NaN'})`;
          } else {
            invoiceFieldAudit[k] = typeof v;
          }
        }
        debugMeta = {
          step: 'tx_commit_bundle',
          counterId,
          counterMode: counterSnap.exists() ? 'update' : 'create',
          counterPrefix,
          counterDocKeys: Object.keys(counterDoc),
          lockDocKeys: Object.keys(lockDoc),
          nextSeq,
          prevSeq: counterSnap.exists() ? (counterSnap.data() as { lastSequence?: number }).lastSequence : null,
          assignedNumber,
          invoiceYear,
          customerId,
          invoiceId,
          whtRate,
          whtAmount,
          effectiveNtnPresent: Boolean(effectiveNtn),
          invoiceFieldAudit,
          authEmail: auth.currentUser?.email || null,
          emailVerified: auth.currentUser?.emailVerified ?? null,
          uidMatch: authUid === actor.uid,
          invoiceStatus: input.status,
          accountOn: effectiveMode,
        };

        if (counterSnap.exists()) {
          tx.update(counterRef, counterDoc);
        } else {
          tx.set(counterRef, counterDoc);
        }
        tx.set(lockRef, lockDoc);
        tx.set(invoiceRef, finalPayload);
        return { assignedNumber, nextSeq };
      });
    } catch (txErr) {
      const txErrMsg = txErr instanceof Error ? txErr.message : String(txErr);
      const isPermErr = /permission-denied|Missing or insufficient permissions/i.test(txErrMsg);
      if (!isPermErr || isValidationError || isLikelyOfflineError(txErr) || !lastAttempt) {
        throw txErr;
      }

      // Isolate which exact document in the transaction bundle failed security rules
      const attempt = lastAttempt as {
        counterExists: boolean;
        counterDoc: Record<string, unknown>;
        lockId: string;
        lockDoc: Record<string, unknown>;
        finalPayload: Record<string, unknown>;
        assignedNumber: string;
        nextSeq: number;
      };
      try {
        currentWritePath = `${path} [isolated:invoice_only]`;
        await setDoc(invoiceRef, attempt.finalPayload);
      } catch (invOnlyErr) {
        // Invoice document itself is denied — log a compact, untruncated probe before throwing
        const allowedKeys = new Set([
          'orgId', 'invoiceNumber', 'invoiceYear', 'invoiceSequence', 'ccv',
          'customerId', 'partyCode', 'customerName', 'partyAddress', 'partyNtn',
          'partyType', 'licenseNo', 'licenseExpiry', 'form9No', 'form9Expiry',
          'bookerId', 'bookerCode', 'bookerName', 'salesmanId', 'salesmanCode',
          'salesmanName', 'status', 'issueDate', 'dueDate', 'subtotal', 'taxRate',
          'taxAmount', 'whtRate', 'whtAmount', 'discountTotal', 'totalUnits',
          'totalBonus', 'totalCartons', 'totalPackets', 'totalAmount',
          'amountInWords', 'itemCount', 'notes', 'accountOn', 'settlementPartyId',
          'settlementPartyCode', 'settlementPartyName', 'settlementPartyAddress',
          'settlementPartyNtn', 'settlementPartyType', 'settlementLicenseNo',
          'settlementLicenseExpiry', 'settlementForm9No', 'settlementForm9Expiry',
          'createdBy', 'approvedBy', 'createdAt', 'updatedAt',
        ]);
        const requiredKeys = [
          'orgId', 'invoiceNumber', 'customerId', 'customerName', 'status',
          'issueDate', 'dueDate', 'subtotal', 'taxRate', 'taxAmount',
          'totalAmount', 'itemCount', 'createdBy', 'createdAt', 'updatedAt',
        ];
        const p = attempt.finalPayload;
        const extraKeys = Object.keys(p).filter((k) => !allowedKeys.has(k));
        const missingKeys = requiredKeys.filter((k) => !(k in p));
        const badNums = Object.entries(p)
          .filter(([, v]) => typeof v === 'number' && (!Number.isFinite(v) || v < 0))
          .map(([k, v]) => `${k}=${v}`);
        let tokEmail: string | null = null;
        let tokVerified: boolean | null = null;
        try {
          const tok = await auth.currentUser?.getIdTokenResult();
          tokEmail = typeof tok?.claims?.email === 'string' ? tok.claims.email : null;
          tokVerified = typeof tok?.claims?.email_verified === 'boolean' ? tok.claims.email_verified : null;
        } catch {
          // ignore token inspection error
        }
        const probe = {
          code: (invOnlyErr as { code?: string })?.code || 'unknown',
          invId: invoiceId,
          invIdOk: FIELD_LIMITS.ID_REGEX.test(invoiceId) && invoiceId.length <= 128,
          invNum: p.invoiceNumber,
          org: p.orgId,
          st: p.status,
          acct: p.accountOn,
          custId: customerId,
          custSrc: custCheckSource,
          custOrg: custOrgId,
          custErr: custServerErr,
          smLen: typeof p.salesmanName === 'string' ? p.salesmanName.length : -1,
          yr: p.invoiceYear,
          seq: p.invoiceSequence,
          wht: p.whtRate,
          cbEq: p.createdBy === auth.currentUser?.uid,
          abEq: !('approvedBy' in p) || p.approvedBy === auth.currentUser?.uid,
          tokEmail,
          tokVer: tokVerified,
          extra: extraKeys,
          miss: missingKeys,
          badNums,
        };
        console.error('INV_RULE_PROBE:', JSON.stringify(probe));
        debugMeta = {
          ...probe,
          step: 'isolated_invoice_only_denied',
          invOnlyErr: invOnlyErr instanceof Error ? invOnlyErr.message : String(invOnlyErr),
        };
        throw invOnlyErr;
      }

      // Invoice write succeeded! Now commit the lock and counter separately and log if either fails rules.
      const subFailures: string[] = [];
      try {
        await setDoc(doc(db, 'invoiceCodeLocks', attempt.lockId), attempt.lockDoc);
      } catch (lockErr) {
        subFailures.push(
          `invoiceCodeLocks/${attempt.lockId}: ${lockErr instanceof Error ? lockErr.message : String(lockErr)}`
        );
      }
      try {
        if (attempt.counterExists) {
          await updateDoc(counterRef, attempt.counterDoc);
        } else {
          await setDoc(counterRef, attempt.counterDoc);
        }
      } catch (cntErr) {
        subFailures.push(
          `erpCounters/${counterId} (${attempt.counterExists ? 'update' : 'create'}): ${cntErr instanceof Error ? cntErr.message : String(cntErr)}`
        );
      }
      if (subFailures.length > 0) {
        console.error(
          'Invoice saved via isolated fallback; secondary write(s) denied:',
          JSON.stringify({ invoiceId, assignedNumber: attempt.assignedNumber, subFailures, counterId, authUid })
        );
      } else {
        console.warn(
          'Invoice saved via sequential fallback because bundled runTransaction returned permission-denied:',
          JSON.stringify({ invoiceId, assignedNumber: attempt.assignedNumber, counterId })
        );
      }
      txResult = { assignedNumber: attempt.assignedNumber, nextSeq: attempt.nextSeq };
    }

    currentWritePath = path;
    const assignedInvoiceNumber = txResult.assignedNumber;
    input.onAssignedInvoiceNumber?.(assignedInvoiceNumber, invoiceYear, txResult.nextSeq);

    // Commit line items in a separate batch so Firestore rules exists(invoices/{invoiceId}) sees the committed parent
    try {
      const batch = writeBatch(db);
      for (const item of computedItems) {
        const cleanProdId = safeDocKey(item.product.id);
        const cleanSku = clampText(item.product.sku, FIELD_LIMITS.MAX_SKU) || 'SKU-ITEM';
        const cleanProdName = clampText(item.product.name, FIELD_LIMITS.MAX_PRODUCT_NAME) || 'Item';
        const itemDoc: Record<string, unknown> = {
          productId: cleanProdId,
          sku: cleanSku,
          productName: cleanProdName,
          quantity: Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 1,
          bonus: Number.isFinite(item.bon) ? Math.max(0, item.bon) : 0,
          cartons: Number.isFinite(item.cartons) ? Math.max(0, item.cartons) : 0,
          packets: Number.isFinite(item.packets) ? Math.max(0, item.packets) : 0,
          mrp: Number.isFinite(item.mrp) ? Math.max(0, item.mrp) : 0,
          unitPrice: Number.isFinite(item.tp) ? Math.max(0, item.tp) : 0,
          grossAmount: Number.isFinite(item.gross) ? Math.max(0, item.gross) : 0,
          discountAmount: Number.isFinite(item.disc) ? Math.max(0, item.disc) : 0,
          whtAmount: Number.isFinite(item.lineWht) ? Math.max(0, item.lineWht) : 0,
          lineTotal: Number.isFinite(item.netLine) ? Math.max(0, item.netLine) : 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (item.batchExp) itemDoc.batchExp = item.batchExp;
        batch.set(doc(db, 'invoices', invoiceId, 'items', item.itemId), itemDoc);
      }
      await batch.commit();
    } catch (itemError) {
      handleFirestoreError(itemError, OperationType.CREATE, `${path}/items`);
    }

    if (input.status === 'paid') {
      await syncPaidInvoiceToCashBook(actor, invoiceId, {
        invoiceNumber: assignedInvoiceNumber,
        customerId,
        partyCode: input.customer.custCode,
        customerName: cleanCustomerName,
        issueDate: safeIssueDate,
        totalAmount,
        accountOn: effectiveMode,
        settlementPartyId: settId || undefined,
        settlementPartyCode: settCode || undefined,
        settlementPartyName: settName || undefined,
      });
    }

    await logAudit(
      actor,
      'CREATE_INVOICE',
      'Sales',
      invoiceId,
      `Created ${assignedInvoiceNumber} (${input.status}) for ${cleanCustomerName}${effectiveMode === 'fake' ? ` · Settlement: ${settName}` : ''}`
    );
    return invoiceId;
  } catch (error) {
    if (isValidationError) {
      throw error;
    }
    if (isLikelyOfflineError(error)) {
      await enqueueInvoiceOffline();
      input.onAssignedInvoiceNumber?.(cleanInvoiceNumber, invoiceYear, Math.max(1, Number(input.invoiceSequence) || 1));
      return invoiceId;
    }
    console.error('Invoice create debug context:', JSON.stringify(debugMeta));
    handleFirestoreError(error, OperationType.CREATE, currentWritePath === path ? path : `${path} [step:${currentWritePath}]`);
  }
}

export async function updateInvoiceStatus(
  actor: ActorContext,
  invoice: Invoice,
  newStatus: InvoiceStatus
): Promise<void> {
  assertPortalWritable('Invoice Update');
  if (newStatus !== 'void' && !invoice.salesmanName?.trim()) {
    throw new Error('Salesman must be selected on this invoice before issuing or marking paid.');
  }
  if (newStatus === 'void' && auth.currentUser && !shouldQueueOfflineLocally()) {
    const lockSnap = await getDoc(doc(db, 'ccvInvoiceLocks', makeCcvLockDocId(`inv:${invoice.id}`)));
    if (lockSnap.exists()) {
      const lock = lockSnap.data() as { ccvNumber?: string; ccvStatus?: string };
      if ((lock.ccvStatus || '').trim().toLowerCase() !== 'cancelled') {
        const num = lock.ccvNumber || 'CCV Summary';
        throw new Error(
          `Invoice #${invoice.invoiceNumber} Summary (${num}) mein closed/shamil hai. Void karne se pehle isay Summary (${num}) se nikalna hoga.`
        );
      }
    }
  }
  const path = `invoices/${invoice.id}`;
  const enqueueStatusOffline = async () => {
    await enqueueOfflineAction({
      kind: 'update_invoice_status',
      dedupeKey: `inv_stat_${invoice.id}`,
      payload: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        prevStatus: invoice.status,
        newStatus,
        customerId: invoice.customerId,
        partyCode: invoice.partyCode,
        customerName: invoice.customerName,
        issueDate: invoice.issueDate,
        totalAmount: invoice.totalAmount,
        accountOn: invoice.accountOn,
        settlementPartyId: invoice.settlementPartyId,
        settlementPartyCode: invoice.settlementPartyCode,
        settlementPartyName: invoice.settlementPartyName,
      },
    });
  };
  if (shouldQueueOfflineLocally()) {
    await enqueueStatusOffline();
    return;
  }
  try {
    await updateDoc(doc(db, 'invoices', invoice.id), {
      status: newStatus,
      approvedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    if (newStatus === 'paid' && invoice.status !== 'paid') {
      await syncPaidInvoiceToCashBook(actor, invoice.id, invoice);
    }
    await logAudit(
      actor,
      'UPDATE_INVOICE_STATUS',
      'Sales',
      invoice.id,
      `Moved ${invoice.invoiceNumber} from ${invoice.status} to ${newStatus}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueStatusOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function assignInvoiceSalesman(
  actor: ActorContext,
  invoice: Invoice,
  salesmanName: string,
  meta?: { salesmanId?: string; salesmanCode?: string }
): Promise<void> {
  assertPortalWritable('Assign Salesman');
  const cleanSalesman = clampText(salesmanName, 100);
  if (!cleanSalesman) {
    throw new Error('Select a valid Salesman before saving.');
  }
  const path = `invoices/${invoice.id}`;
  const enqueueSalesmanOffline = async () => {
    await enqueueOfflineAction({
      kind: 'assign_invoice_salesman',
      dedupeKey: `inv_salesman_${invoice.id}`,
      payload: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        salesmanName: cleanSalesman,
      },
    });
  };
  if (shouldQueueOfflineLocally()) {
    await enqueueSalesmanOffline();
    return;
  }
  try {
    const updateData: Record<string, unknown> = {
      salesmanName: cleanSalesman,
      updatedAt: serverTimestamp(),
    };
    if (meta?.salesmanId?.trim()) updateData.salesmanId = clampText(meta.salesmanId, 128);
    if (meta?.salesmanCode?.trim()) updateData.salesmanCode = clampText(meta.salesmanCode, 40);
    await updateDoc(doc(db, 'invoices', invoice.id), updateData);
    await logAudit(
      actor,
      'ASSIGN_INVOICE_SALESMAN',
      'Sales',
      invoice.id,
      `Assigned salesman ${cleanSalesman} to invoice ${invoice.invoiceNumber}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueSalesmanOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInvoice(actor: ActorContext, invoice: Invoice): Promise<void> {
  assertPortalWritable('Delete Invoice');
  const path = `invoices/${invoice.id}`;
  try {
    if (auth.currentUser && !shouldQueueOfflineLocally()) {
      const lockSnap = await getDoc(doc(db, 'ccvInvoiceLocks', makeCcvLockDocId(`inv:${invoice.id}`)));
      if (lockSnap.exists()) {
        const lock = lockSnap.data() as { ccvNumber?: string; ccvStatus?: string };
        if ((lock.ccvStatus || '').trim().toLowerCase() !== 'cancelled') {
          const num = lock.ccvNumber || 'CCV Summary';
          throw new Error(
            `Invoice #${invoice.invoiceNumber} Summary (${num}) mein closed/shamil hai. Delete karne se pehle isay Summary (${num}) se nikalna hoga.`
          );
        }
      }
      const invCcv = (invoice.ccv || '').trim();
      if (invCcv) {
        const ccvQ = query(
          collection(db, 'ccvs'),
          where('orgId', '==', ORG_ID),
          where('ccvNumber', '==', invCcv),
          limit(2)
        );
        const ccvSnap = await getDocs(ccvQ);
        const activeCcv = ccvSnap.docs.find(
          (d) => String((d.data() as { status?: string }).status || '').trim().toLowerCase() !== 'cancelled'
        );
        if (activeCcv) {
          throw new Error(
            `Invoice #${invoice.invoiceNumber} Summary (${invCcv}) mein closed/shamil hai. Delete karne se pehle isay Summary (${invCcv}) se nikalna hoga.`
          );
        }
      }
    }
    await deleteDoc(doc(db, 'invoices', invoice.id));
    await logAudit(actor, 'DELETE_INVOICE', 'Sales', invoice.id, `Deleted invoice ${invoice.invoiceNumber}`);
  } catch (error) {
    if (error instanceof Error && error.message.includes('Summary (')) throw error;
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Purchase Orders
// ---------------------------------------------------------------------------
export async function fetchPurchaseOrders(): Promise<PurchaseOrder[]> {
  const path = 'purchaseOrders';
  try {
    const q = query(collection(db, 'purchaseOrders'), where('orgId', '==', ORG_ID), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseOrder, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchPurchaseOrderItems(poId: string): Promise<PurchaseOrderItem[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return getOfflinePurchaseOrderItems(poId);
  }
  const path = `purchaseOrders/${poId}/items`;
  try {
    const q = query(collection(db, 'purchaseOrders', poId, 'items'), limit(50));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseOrderItem, 'id'>) }));
    if (rows.length > 0) return rows;
    return await getOfflinePurchaseOrderItems(poId);
  } catch (error) {
    if (isLikelyOfflineError(error)) return getOfflinePurchaseOrderItems(poId);
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPurchaseOrderWithItems(
  actor: ActorContext,
  input: {
    clientDocId?: string;
    poNumber: string;
    grnNumber?: string;
    grnYear?: number;
    grnSequence?: number;
    onAssignedGrnNumber?: (grnNumber: string, year: number, sequence: number) => void;
    companyInvoiceNo?: string;
    companyInvoiceDate?: string;
    vendor: Vendor;
    status: PurchaseOrderStatus;
    orderDate: string;
    expectedDate: string;
    salesTaxRate?: number;
    wht236gRate?: number;
    cartonAdjustmentReason?: string;
    notes?: string;
    remarks?: string;
    dualAccount?: {
      accountOn?: AccountOnMode;
      settlementPartyId?: string;
      settlementPartyCode?: string;
      settlementPartyName?: string;
    };
    items: Array<{
      product: Product;
      quantity: number;
      unitCost: number;
      batchNo?: string;
      expiryDate?: string;
      mrp?: number;
      tp?: number;
      unitsPerCarton?: number;
      cartons?: number;
      looseUnits?: number;
      cartonAdjustment?: number;
      bonusQty?: number;
      discountPct?: number;
      discountAmount?: number;
    }>;
  }
): Promise<string> {
  assertPortalWritable('New Purchase / GRN');
  const poId = input.clientDocId ? safeDocKey(input.clientDocId) : makeDocId('po');
  const path = `purchaseOrders/${poId}`;
  // Mandatory Batch & Expiry check on every Purchase / GRN line (blocks blank, NIL, N/A, 0, DEFAULT)
  assertValidBatchExpiryLines(
    'PURCHASE',
    input.items.map((item) => ({
      itemName: item.product.name,
      batchNo: item.batchNo,
      expiryDate: item.expiryDate,
      qty: item.quantity,
    })),
  );
  const cleanLines = input.items.map((item) => {
    const computed = computePurchaseLine({
      unitsPerCarton: item.unitsPerCarton,
      cartons: item.cartons,
      looseUnits: item.looseUnits,
      cartonAdjustment: item.cartonAdjustment,
      bonusQty: item.bonusQty,
      unitCost: item.unitCost,
      discountPct: item.discountPct,
      discountAmount: item.discountAmount,
      quantity: item.quantity,
    });
    if (computed.effectiveQty <= 0) {
      throw new Error(
        `Carton adjustment on "${item.product.name}" leaves 0 received units. Reduce the negative adjustment or remove the line.`
      );
    }
    const batchNo = normalizeBatchNo(item.batchNo) || undefined;
    const expiryDate = normalizeExpiry(item.expiryDate) || undefined;
    const pricing = resolveBatchPricing({
      mrp: item.mrp,
      tp: item.tp,
      fallbackMrp: item.product.mrp,
      fallbackTp: item.product.unitPrice,
    });
    return {
      productId: item.product.id,
      sku: clampText(item.product.sku, FIELD_LIMITS.MAX_SKU),
      productName: clampText(item.product.name, FIELD_LIMITS.MAX_PRODUCT_NAME),
      batchNo,
      expiryDate,
      unitsPerCarton: computed.unitsPerCarton,
      cartons: computed.cartons,
      looseUnits: computed.looseUnits,
      cartonAdjustment: computed.cartonAdjustment,
      adjustedQty: computed.adjustedUnits,
      bonusQty: computed.bonusQty,
      discountPct: computed.discountPct,
      discountAmount: computed.discountAmount,
      mrp: pricing.mrp > 0 ? pricing.mrp : undefined,
      tp: pricing.tp > 0 ? pricing.tp : undefined,
      quantity: computed.effectiveQty,
      unitCost: computed.unitCost,
      lineTotal: computed.lineTotal,
      _computed: computed,
    };
  });

  const totals = computePurchaseTotals(
    cleanLines.map((l) => l._computed),
    {
      salesTaxRate: input.salesTaxRate ?? 0,
      wht236gRate: input.wht236gRate ?? 0,
    }
  );
  const totalAmount = totals.grandTotal;

  const requestedMode = input.dualAccount?.accountOn ?? input.vendor.accountOn;
  const settName =
    requestedMode === 'fake'
      ? (input.dualAccount?.settlementPartyName || input.vendor.settlementPartyName || '').trim()
      : '';
  const hasConfiguredDual = requestedMode !== undefined || Boolean(settName);
  const effectiveMode: AccountOnMode | undefined = hasConfiguredDual
    ? requestedMode === 'fake' && settName
      ? 'fake'
      : 'normal'
    : undefined;
  const settId =
    effectiveMode === 'fake'
      ? input.dualAccount?.settlementPartyId || input.vendor.settlementPartyId || ''
      : '';
  const settCode =
    effectiveMode === 'fake'
      ? input.dualAccount?.settlementPartyCode || input.vendor.settlementPartyCode || ''
      : '';

  const cleanPoNumber = clampText(input.poNumber, FIELD_LIMITS.MAX_DOC_NUMBER);
  const cleanVendorName = clampText(input.vendor.company || input.vendor.name, FIELD_LIMITS.MAX_COMPANY);
  const cleanOrderDate = (input.orderDate || new Date().toISOString().slice(0, 10)).slice(0, 20);
  const cleanExpectedDate = (input.expectedDate || cleanOrderDate).slice(0, 20);
  const cleanCompanyInvNo = normalizeCompanyInvoiceNo(input.companyInvoiceNo);
  const cleanCompanyInvDate = (input.companyInvoiceDate || '').trim().slice(0, 20);
  const cleanRemarks = (input.remarks ?? input.notes ?? '').trim();
  const cleanNotes = (input.notes ?? input.remarks ?? '').trim();
  const cleanAdjReason = (input.cartonAdjustmentReason || '').trim();
  const grnYear =
    Number.isInteger(input.grnYear) && Number(input.grnYear) >= 2000 && Number(input.grnYear) <= 2100
      ? Number(input.grnYear)
      : getGrnYearFromDate(cleanOrderDate);
  const grnCounterId = getGrnCounterDocId(grnYear);
  const fallbackGrnNumber =
    input.grnNumber?.trim()
      ? clampText(input.grnNumber, FIELD_LIMITS.MAX_DOC_NUMBER)
      : formatAnnualGrnNumber(grnYear, Math.max(1, Number(input.grnSequence) || 1));

  const enqueuePoOffline = async () => {
    await enqueueOfflineAction({
      kind: 'create_purchase_order',
      dedupeKey: poId,
      payload: {
        clientDocId: poId,
        poNumber: cleanPoNumber,
        grnNumber: fallbackGrnNumber,
        grnYear,
        grnSequence: Math.max(1, Number(input.grnSequence) || 1),
        companyInvoiceNo: cleanCompanyInvNo || undefined,
        companyInvoiceDate: cleanCompanyInvDate || undefined,
        vendorId: input.vendor.id,
        vendorName: cleanVendorName,
        status: input.status,
        orderDate: cleanOrderDate,
        expectedDate: cleanExpectedDate,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        salesTaxRate: totals.salesTaxRate,
        salesTaxAmount: totals.salesTaxAmount,
        wht236gRate: totals.wht236gRate,
        wht236gAmount: totals.wht236gAmount,
        totalCartons: totals.totalCartons,
        cartonAdjustmentTotal: totals.cartonAdjustmentTotal,
        cartonAdjustmentReason: cleanAdjReason ? clampText(cleanAdjReason, 200) : undefined,
        totalAmount,
        notes: cleanNotes ? clampText(cleanNotes, FIELD_LIMITS.MAX_NOTES) : undefined,
        remarks: cleanRemarks ? clampText(cleanRemarks, FIELD_LIMITS.MAX_NOTES) : undefined,
        ...(effectiveMode ? { accountOn: effectiveMode } : {}),
        ...(effectiveMode === 'fake'
          ? {
              settlementPartyName: clampText(settName, 140),
              ...(settId.trim() ? { settlementPartyId: safeDocKey(settId) } : {}),
              ...(settCode.trim() ? { settlementPartyCode: clampText(settCode, 40) } : {}),
            }
          : {}),
        items: cleanLines.map(({ _computed, ...rest }) => rest),
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueuePoOffline();
    input.onAssignedGrnNumber?.(fallbackGrnNumber, grnYear, Math.max(1, Number(input.grnSequence) || 1));
    return poId;
  }

  try {
    const authUid = auth.currentUser?.uid || actor.uid;
    const poRef = doc(db, 'purchaseOrders', poId);
    const existing = await getDoc(poRef);
    if (existing.exists()) {
      const existingData = existing.data() as { grnNumber?: string; grnYear?: number; grnSequence?: number };
      if (existingData.grnNumber) {
        input.onAssignedGrnNumber?.(
          existingData.grnNumber,
          Number(existingData.grnYear || grnYear),
          Number(existingData.grnSequence || 1)
        );
      }
      return poId;
    }

    const basePoPayload: Record<string, unknown> = {
      orgId: ORG_ID,
      poNumber: cleanPoNumber,
      vendorId: input.vendor.id,
      vendorName: cleanVendorName,
      status: input.status,
      orderDate: cleanOrderDate,
      expectedDate: cleanExpectedDate,
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      salesTaxRate: totals.salesTaxRate,
      salesTaxAmount: totals.salesTaxAmount,
      wht236gRate: totals.wht236gRate,
      wht236gAmount: totals.wht236gAmount,
      totalCartons: totals.totalCartons,
      cartonAdjustmentTotal: totals.cartonAdjustmentTotal,
      totalAmount,
      itemCount: cleanLines.length,
      createdBy: authUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanCompanyInvNo) basePoPayload.companyInvoiceNo = cleanCompanyInvNo;
    if (cleanCompanyInvDate) basePoPayload.companyInvoiceDate = cleanCompanyInvDate;
    if (cleanAdjReason) basePoPayload.cartonAdjustmentReason = clampText(cleanAdjReason, 200);
    if (effectiveMode) basePoPayload.accountOn = effectiveMode;
    if (effectiveMode === 'fake') {
      basePoPayload.settlementPartyName = clampText(settName, 140);
      if (settId.trim()) basePoPayload.settlementPartyId = safeDocKey(settId);
      if (settCode.trim()) basePoPayload.settlementPartyCode = clampText(settCode, 40);
    }
    if (cleanNotes) basePoPayload.notes = clampText(cleanNotes, FIELD_LIMITS.MAX_NOTES);
    if (cleanRemarks) basePoPayload.remarks = clampText(cleanRemarks, FIELD_LIMITS.MAX_NOTES);
    if (input.status === 'approved' || input.status === 'received') basePoPayload.approvedBy = authUid;

    // Atomic yearly GRN counter (erpCounters/grn_YYYY -> resets to 1 every calendar year)
    // + permanent lock (grnCodeLocks/{GRN-YYYY-XXXX}) + purchaseOrders/{poId}
    const counterRef = doc(db, 'erpCounters', grnCounterId);
    const txResult = await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const nextSeq = counterSnap.exists()
        ? Math.max(1, Number((counterSnap.data() as { lastSequence?: number }).lastSequence || 0) + 1)
        : 1;
      const assignedGrn = formatAnnualGrnNumber(grnYear, nextSeq);
      const lockRef = doc(db, 'grnCodeLocks', assignedGrn);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        throw new Error(`GRN number collision detected (${assignedGrn}). Please retry saving.`);
      }

      if (counterSnap.exists()) {
        tx.update(counterRef, {
          lastSequence: nextSeq,
          updatedBy: authUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          orgId: ORG_ID,
          counterKey: grnCounterId,
          prefix: formatGrnPrefix(grnYear),
          lastSequence: nextSeq,
          updatedBy: authUid,
          updatedAt: serverTimestamp(),
        });
      }
      tx.set(lockRef, {
        orgId: ORG_ID,
        grnNumber: assignedGrn,
        grnYear,
        grnSequence: nextSeq,
        poId,
        lockedByUid: authUid,
        createdAt: serverTimestamp(),
      });
      tx.set(poRef, {
        ...basePoPayload,
        grnNumber: assignedGrn,
        grnYear,
        grnSequence: nextSeq,
      });
      return { assignedGrn, nextSeq };
    });

    const assignedGrnNumber = txResult.assignedGrn;
    input.onAssignedGrnNumber?.(assignedGrnNumber, grnYear, txResult.nextSeq);

    const batch = writeBatch(db);
    for (const item of cleanLines) {
      const itemId = makeDocId('poitem');
      const itemDoc: Record<string, unknown> = {
        productId: item.productId,
        sku: item.sku,
        productName: item.productName,
        unitsPerCarton: item.unitsPerCarton,
        cartons: item.cartons,
        looseUnits: item.looseUnits,
        cartonAdjustment: item.cartonAdjustment,
        adjustedQty: item.adjustedQty,
        bonusQty: item.bonusQty,
        discountPct: item.discountPct,
        discountAmount: item.discountAmount,
        quantity: item.quantity,
        unitCost: item.unitCost,
        lineTotal: item.lineTotal,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (item.batchNo) itemDoc.batchNo = item.batchNo;
      if (item.expiryDate) itemDoc.expiryDate = item.expiryDate;
      if (item.mrp && item.mrp > 0) itemDoc.mrp = item.mrp;
      if (item.tp && item.tp > 0) itemDoc.tp = item.tp;
      batch.set(doc(db, 'purchaseOrders', poId, 'items', itemId), itemDoc);
    }
    await batch.commit();

    if (input.status === 'received') {
      await applyReceivedPoItemsToStock(
        actor,
        {
          id: poId,
          vendorName: cleanVendorName,
          orderDate: cleanOrderDate,
        },
        cleanLines.map(({ _computed, ...rest }) => rest),
        input.items.map((x) => x.product)
      );
    }

    await logAudit(
      actor,
      'CREATE_PO',
      'Procurement',
      poId,
      `Created ${assignedGrnNumber} / ${cleanPoNumber} (${input.status}) with ${cleanVendorName}${cleanCompanyInvNo ? ` · Comp Inv: ${cleanCompanyInvNo}` : ''}`
    );
    return poId;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueuePoOffline();
      input.onAssignedGrnNumber?.(fallbackGrnNumber, grnYear, Math.max(1, Number(input.grnSequence) || 1));
      return poId;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function applyReceivedPoItemsToStock(
  actor: ActorContext,
  po: { id: string; vendorName: string; orderDate: string },
  items: Array<{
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
  }>,
  products: Product[]
): Promise<void> {
  // Mandatory Batch & Expiry check before any stock-in mutation
  assertValidBatchExpiryLines(
    'GRN_RECEIVE',
    items.map((item) => ({
      itemName: item.productName || item.sku || item.productId,
      batchNo: item.batchNo,
      expiryDate: item.expiryDate,
      qty: item.quantity + (Number(item.bonusQty) || 0),
    })),
    { skipZeroQty: true },
  );
  for (const item of items) {
    const prod = products.find((p) => p.id === item.productId);
    const cleanBatch = normalizeBatchNo(item.batchNo);
    const cleanExp = normalizeExpiry(item.expiryDate);
    const bonusUnits = Math.max(0, Number(item.bonusQty) || 0);
    const pricing = resolveBatchPricing({
      mrp: item.mrp,
      tp: item.tp,
      fallbackMrp: prod?.mrp,
      fallbackTp: prod?.unitPrice,
    });

    if (prod) {
      const prodUpdate: Record<string, unknown> = {
        stockQty: prod.stockQty + item.quantity + bonusUnits,
        updatedAt: serverTimestamp(),
      };
      // Lock once entered: only fill product batch/expiry/mrp/tp if not already set on the SKU
      if (!prod.batchNo && cleanBatch) prodUpdate.batchNo = cleanBatch;
      if (!prod.expiryDate && cleanExp) prodUpdate.expiryDate = cleanExp;
      if ((!prod.mrp || prod.mrp <= 0) && pricing.mrp > 0) prodUpdate.mrp = pricing.mrp;
      if ((!prod.unitPrice || prod.unitPrice <= 0) && pricing.tp > 0) prodUpdate.unitPrice = pricing.tp;
      await updateDoc(doc(db, 'products', prod.id), prodUpdate);
    }

    if (cleanBatch) {
      const sku = clampText(item.sku || prod?.sku || item.productId, 40) || 'ITEM';
      const prodName = clampText(item.productName || prod?.name || sku, 140);
      const company = clampText((item.company || prod?.category || 'LISKO').trim().toUpperCase(), 60) || 'LISKO';
      const stockDocId = safeDocKey(`stk_${company}_${sku}_${cleanBatch}`);
      const stockRef = doc(db, 'stockBatches', stockDocId);
      const existingSnap = await getDoc(stockRef);
      // In stockBatches, batchPrice holds TP (Trade Price) across all CSV imports & ERP reports.
      const effectiveTp =
        pricing.tp > 0
          ? pricing.tp
          : Number.isFinite(Number(item.unitCost))
          ? Math.max(0, Number(item.unitCost))
          : 0;
      const cleanDate = clampText(po.orderDate || new Date().toISOString().slice(0, 10), 20);
      const cleanSupplier = clampText(po.vendorName || company, 120);

      if (existingSnap.exists()) {
        const prev = existingSnap.data() as Partial<StockBatch>;
        const prevTp = Number(prev.tp) > 0 ? Number(prev.tp) : Number(prev.batchPrice) > 0 ? Number(prev.batchPrice) : 0;
        const prevMrp = Number(prev.mrp) > 0 ? Number(prev.mrp) : 0;
        const lockedTp = prevTp > 0 ? prevTp : effectiveTp;
        const lockedMrp = prevMrp > 0 ? prevMrp : pricing.mrp;
        const upd: Record<string, unknown> = {
          company,
          prodName,
          batchPrice: Number(prev.batchPrice) > 0 ? Number(prev.batchPrice) : lockedTp,
          closingUnits: (Number(prev.closingUnits) || 0) + item.quantity,
          closingBonus: (Number(prev.closingBonus) || 0) + bonusUnits,
          date: cleanDate,
          supplier: cleanSupplier,
          updatedAt: serverTimestamp(),
        };
        if (!prev.expiryDate && cleanExp) upd.expiryDate = cleanExp;
        if (lockedTp > 0) upd.tp = lockedTp;
        if (lockedMrp > 0) upd.mrp = lockedMrp;
        await updateDoc(stockRef, upd);
      } else {
        const payload: Record<string, unknown> = {
          orgId: ORG_ID,
          company,
          prodCode: sku,
          prodName,
          batchCode: cleanBatch,
          batchPrice: effectiveTp,
          closingUnits: item.quantity,
          closingBonus: bonusUnits,
          date: cleanDate,
          supplier: cleanSupplier,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanExp) payload.expiryDate = cleanExp;
        if (pricing.tp > 0) payload.tp = pricing.tp;
        if (pricing.mrp > 0) payload.mrp = pricing.mrp;
        await setDoc(stockRef, payload);
      }
    }
  }
}

export async function updatePurchaseOrderMeta(
  actor: ActorContext,
  po: PurchaseOrder,
  patch: {
    companyInvoiceNo?: string;
    companyInvoiceDate?: string;
    remarks?: string;
    cartonAdjustmentReason?: string;
  }
): Promise<void> {
  assertPortalWritable('updatePurchaseOrderMeta');
  const path = `purchaseOrders/${po.id}`;
  try {
    const upd: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.companyInvoiceNo !== undefined) {
      upd.companyInvoiceNo = normalizeCompanyInvoiceNo(patch.companyInvoiceNo);
    }
    if (patch.companyInvoiceDate !== undefined) {
      upd.companyInvoiceDate = patch.companyInvoiceDate.trim().slice(0, 20);
    }
    if (patch.remarks !== undefined) {
      const r = clampText(patch.remarks, FIELD_LIMITS.MAX_NOTES);
      upd.remarks = r;
      upd.notes = r;
    }
    if (patch.cartonAdjustmentReason !== undefined) {
      upd.cartonAdjustmentReason = clampText(patch.cartonAdjustmentReason, 200);
    }
    await updateDoc(doc(db, 'purchaseOrders', po.id), upd);
    await logAudit(
      actor,
      'UPDATE_PO_META',
      'Procurement',
      po.id,
      `Updated tracking/remarks on ${po.grnNumber || po.poNumber}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePurchaseOrderItemBatches(
  actor: ActorContext,
  po: PurchaseOrder,
  updates: Array<{ itemId: string; batchNo?: string; expiryDate?: string; mrp?: number; tp?: number }>
): Promise<void> {
  assertPortalWritable('updatePurchaseOrderItemBatches');
  const path = `purchaseOrders/${po.id}/items`;
  try {
    const batch = writeBatch(db);
    let touched = 0;
    for (const u of updates) {
      const cleanBatch = normalizeBatchNo(u.batchNo);
      const cleanExp = normalizeExpiry(u.expiryDate);
      if (cleanBatch && !isValidBatchNo(cleanBatch)) {
        throw new Error(`Invalid Batch No "${cleanBatch}" — NIL / N/A / 0 / DEFAULT allowed nahi.`);
      }
      if (cleanExp && !parseExpiryDate(cleanExp).valid) {
        throw new Error(`Invalid Expiry "${cleanExp}" — sahih date likhein (maslan 09/27 ya 2027-09).`);
      }
      const pricing = resolveBatchPricing({ mrp: u.mrp, tp: u.tp });
      const payload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (cleanBatch) payload.batchNo = cleanBatch;
      if (cleanExp) payload.expiryDate = cleanExp;
      if (pricing.mrp > 0) payload.mrp = pricing.mrp;
      if (pricing.tp > 0) payload.tp = pricing.tp;
      if (cleanBatch || cleanExp || pricing.mrp > 0 || pricing.tp > 0) {
        batch.update(doc(db, 'purchaseOrders', po.id, 'items', u.itemId), payload);
        touched += 1;
      }
    }
    if (touched > 0) {
      await batch.commit();
      await logAudit(
        actor,
        'UPDATE_PO_BATCH',
        'Procurement',
        po.id,
        `Updated batch/expiry/MRP/TP on ${touched} line(s) of ${po.poNumber}`
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePurchaseOrderStatus(
  actor: ActorContext,
  po: PurchaseOrder,
  newStatus: PurchaseOrderStatus,
  products: Product[],
  offlineItemsOverride?: Array<{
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
  }>
): Promise<void> {
  assertPortalWritable('Purchase Status Update');
  const path = `purchaseOrders/${po.id}`;

  const enqueuePoStatusOffline = async () => {
    const fallbackItems =
      offlineItemsOverride ||
      (await getOfflinePurchaseOrderItems(po.id)).map((it) => {
        const prod = products.find((p) => p.id === it.productId);
        return {
          productId: it.productId,
          sku: it.sku,
          productName: it.productName,
          company: prod?.category || 'LISKO',
          unitCost: it.unitCost,
          batchNo: normalizeBatchNo(it.batchNo) || undefined,
          expiryDate: normalizeExpiry(it.expiryDate) || undefined,
          mrp: it.mrp,
          tp: it.tp,
          bonusQty: it.bonusQty,
          quantity: it.quantity,
        };
      });
    await enqueueOfflineAction({
      kind: 'update_purchase_order_status',
      dedupeKey: `po_stat_${po.id}`,
      payload: {
        poId: po.id,
        poNumber: po.poNumber,
        prevStatus: po.status,
        newStatus,
        vendorName: po.vendorName,
        orderDate: po.orderDate,
        items: fallbackItems,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueuePoStatusOffline();
    return;
  }

  try {
    // Pre-validate batches & expiry BEFORE flipping PO status to 'received'
    let preloadedReceiveItems: Array<{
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
    }> | null = null;
    if (newStatus === 'received' && po.status !== 'received') {
      preloadedReceiveItems =
        offlineItemsOverride && offlineItemsOverride.length > 0
          ? offlineItemsOverride
          : await fetchPurchaseOrderItems(po.id);
      assertValidBatchExpiryLines(
        'GRN_RECEIVE',
        preloadedReceiveItems.map((it) => ({
          itemName: it.productName || it.sku || it.productId,
          batchNo: it.batchNo,
          expiryDate: it.expiryDate,
          qty: it.quantity + (Number(it.bonusQty) || 0),
        })),
        { skipZeroQty: true },
      );
    }

    await updateDoc(doc(db, 'purchaseOrders', po.id), {
      status: newStatus,
      approvedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });

    if (newStatus === 'received' && po.status !== 'received') {
      const items = preloadedReceiveItems || [];
      await applyReceivedPoItemsToStock(actor, po, items, products);
    }

    await logAudit(
      actor,
      'UPDATE_PO_STATUS',
      'Procurement',
      po.id,
      `Moved ${po.grnNumber || po.poNumber} from ${po.status} to ${newStatus}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueuePoStatusOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePurchaseOrder(actor: ActorContext, po: PurchaseOrder): Promise<void> {
  assertPortalWritable('Delete Purchase');
  const path = `purchaseOrders/${po.id}`;
  try {
    await deleteDoc(doc(db, 'purchaseOrders', po.id));
    await logAudit(actor, 'DELETE_PO', 'Procurement', po.id, `Deleted PO ${po.poNumber}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------
export async function fetchExpenses(actor: ActorContext): Promise<Expense[]> {
  const path = 'expenses';
  try {
    const q =
      actor.role === 'employee'
        ? query(
            collection(db, 'expenses'),
            where('orgId', '==', ORG_ID),
            where('submittedBy', '==', actor.uid),
            limit(100)
          )
        : query(collection(db, 'expenses'), where('orgId', '==', ORG_ID), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createExpense(
  actor: ActorContext,
  input: {
    clientDocId?: string;
    title: string;
    category: ExpenseCategory;
    amount: number;
    vendorName: string;
    expenseDate: string;
    notes?: string;
  }
): Promise<string> {
  assertPortalWritable('New Expense');
  const id = input.clientDocId ? safeDocKey(input.clientDocId) : makeDocId('exp');
  const path = `expenses/${id}`;
  const amount = Math.max(0.01, Number(input.amount) || 0.01);

  if (shouldQueueOfflineLocally()) {
    await enqueueOfflineAction({
      kind: 'create_expense',
      dedupeKey: id,
      payload: {
        clientDocId: id,
        title: clampText(input.title, FIELD_LIMITS.MAX_PRODUCT_NAME),
        category: input.category,
        amount,
        vendorName: clampText(input.vendorName, FIELD_LIMITS.MAX_COMPANY),
        expenseDate: input.expenseDate.slice(0, 20),
        notes: input.notes?.trim() ? clampText(input.notes, FIELD_LIMITS.MAX_NOTES) : undefined,
      },
    });
    return id;
  }

  try {
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      title: clampText(input.title, FIELD_LIMITS.MAX_PRODUCT_NAME),
      category: input.category,
      amount,
      vendorName: clampText(input.vendorName, FIELD_LIMITS.MAX_COMPANY),
      expenseDate: input.expenseDate.slice(0, 20),
      status: 'pending',
      submittedBy: actor.uid,
      submittedByName: clampText(actor.displayName, FIELD_LIMITS.MAX_DISPLAY_NAME),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.notes?.trim()) payload.notes = clampText(input.notes, FIELD_LIMITS.MAX_NOTES);

    const ref = doc(db, 'expenses', id);
    if (input.clientDocId) {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        return id;
      }
    }

    await setDoc(ref, payload);
    await logAudit(actor, 'SUBMIT_EXPENSE', 'Finance', id, `Submitted expense "${payload.title}" ($${payload.amount})`);
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOfflineAction({
        kind: 'create_expense',
        dedupeKey: id,
        payload: {
          clientDocId: id,
          title: clampText(input.title, FIELD_LIMITS.MAX_PRODUCT_NAME),
          category: input.category,
          amount,
          vendorName: clampText(input.vendorName, FIELD_LIMITS.MAX_COMPANY),
          expenseDate: input.expenseDate.slice(0, 20),
          notes: input.notes?.trim() ? clampText(input.notes, FIELD_LIMITS.MAX_NOTES) : undefined,
        },
      });
      return id;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateExpenseStatus(
  actor: ActorContext,
  expense: Expense,
  newStatus: ExpenseStatus
): Promise<void> {
  assertPortalWritable('Expense Update');
  const path = `expenses/${expense.id}`;
  const enqueueExpenseStatusOffline = async () => {
    await enqueueOfflineAction({
      kind: 'update_expense_status',
      dedupeKey: `exp_stat_${expense.id}`,
      payload: {
        expenseId: expense.id,
        title: expense.title,
        newStatus,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueExpenseStatusOffline();
    return;
  }

  try {
    await updateDoc(doc(db, 'expenses', expense.id), {
      status: newStatus,
      approvedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      actor,
      'UPDATE_EXPENSE_STATUS',
      'Finance',
      expense.id,
      `Set expense "${expense.title}" to ${newStatus}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueExpenseStatusOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteExpense(actor: ActorContext, expense: Expense): Promise<void> {
  assertPortalWritable('Delete Expense');
  const path = `expenses/${expense.id}`;
  try {
    await deleteDoc(doc(db, 'expenses', expense.id));
    await logAudit(actor, 'DELETE_EXPENSE', 'Finance', expense.id, `Deleted expense "${expense.title}"`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Audit Logs
// ---------------------------------------------------------------------------
const AUDIT_LOGS_CACHE_KEY = 'atlas_cached_audit_logs_v1';

function serializeAuditDate(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function saveCachedAuditLogs(logs: AuditLog[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const compact = logs.slice(0, 60).map((l) => ({
      ...l,
      createdAt: serializeAuditDate(l.createdAt),
    }));
    localStorage.setItem(AUDIT_LOGS_CACHE_KEY, JSON.stringify(compact));
  } catch {
    // ignore quota errors
  }
}

function loadCachedAuditLogs(): AuditLog[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(AUDIT_LOGS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as AuditLog[]) : [];
  } catch {
    return [];
  }
}

export async function fetchAuditLogs(): Promise<AuditLog[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) {
    return loadCachedAuditLogs();
  }
  const path = 'auditLogs';
  try {
    const q = query(
      collection(db, 'auditLogs'),
      where('orgId', '==', ORG_ID),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
    saveCachedAuditLogs(items);
    return items;
  } catch (error) {
    // Fallback without orderBy if composite index isn't provisioned yet
    try {
      const qFallback = query(collection(db, 'auditLogs'), where('orgId', '==', ORG_ID), limit(60));
      const snap = await getDocs(qFallback);
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
        .sort((a, b) => {
          const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return tb - ta;
        });
      saveCachedAuditLogs(items);
      return items;
    } catch (innerError) {
      if (isLikelyOfflineError(innerError)) {
        return loadCachedAuditLogs();
      }
      handleFirestoreError(innerError, OperationType.LIST, path);
    }
  }
}

// ---------------------------------------------------------------------------
// Explicit User-Triggered Sample ERP Dataset Seeder (<= 10 docs/batch)
// ---------------------------------------------------------------------------
export async function seedStarterErpData(actor: ActorContext): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const dueSoon = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

  const cust1Id = makeDocId('cust');
  const cust2Id = makeDocId('cust');
  const vend1Id = makeDocId('vend');
  const vend2Id = makeDocId('vend');
  const prod1Id = makeDocId('prod');
  const prod2Id = makeDocId('prod');
  const prod3Id = makeDocId('prod');

  let currentStepPath = 'seedStarterErpData/batch1';
  try {
    const batch1 = writeBatch(db);
    batch1.set(doc(db, 'customers', cust1Id), {
      orgId: ORG_ID,
      name: 'Tariq Mahmood',
      company: 'Meridian Logistics Co.',
      email: 'accounts@meridianlogistics.example',
      phone: '+1 415 555 0142',
      address: '420 Harbor Way, Suite 300',
      creditLimit: 50000,
      balance: 6480,
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'customers', cust2Id), {
      orgId: ORG_ID,
      name: 'Nadia Farooq',
      company: 'Northstar Retail Group',
      email: 'finance@northstarretail.example',
      phone: '+1 312 555 0198',
      address: '88 Lakeview Ave',
      creditLimit: 35000,
      balance: 0,
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'vendors', vend1Id), {
      orgId: ORG_ID,
      name: 'Kenji Watanabe',
      company: 'Pacific Industrial Supply',
      email: 'orders@pacificindustrial.example',
      phone: '+1 206 555 0114',
      category: 'Hardware & Components',
      paymentTerms: 'Net 30',
      balance: 3200,
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'vendors', vend2Id), {
      orgId: ORG_ID,
      name: 'Elena Rostova',
      company: 'Vanguard Packaging Systems',
      email: 'billing@vanguardpack.example',
      phone: '+1 646 555 0175',
      category: 'Packaging',
      paymentTerms: 'Net 15',
      balance: 0,
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'products', prod1Id), {
      orgId: ORG_ID,
      sku: 'IND-1001',
      name: 'Industrial Barcode Scanner Pro',
      category: 'Warehouse Tech',
      unit: 'pcs',
      costPrice: 145,
      unitPrice: 240,
      stockQty: 38,
      reorderLevel: 12,
      warehouseLocation: 'Aisle A-04',
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'products', prod2Id), {
      orgId: ORG_ID,
      sku: 'PKG-2040',
      name: 'Heavy-Duty Corrugated Pallet Boxes',
      category: 'Packaging',
      unit: 'bundle',
      costPrice: 32,
      unitPrice: 58,
      stockQty: 9,
      reorderLevel: 15,
      warehouseLocation: 'Zone B-11',
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch1.set(doc(db, 'products', prod3Id), {
      orgId: ORG_ID,
      sku: 'SYS-3090',
      name: 'Thermal Shipping Label Printer',
      category: 'Warehouse Tech',
      unit: 'pcs',
      costPrice: 210,
      unitPrice: 340,
      stockQty: 22,
      reorderLevel: 8,
      warehouseLocation: 'Aisle A-02',
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch1.commit();

    // Create sample invoices (parent first, then line items)
    const inv1Id = makeDocId('inv');
    const inv2Id = makeDocId('inv');
    currentStepPath = `invoices/${inv1Id}`;
    await setDoc(doc(db, 'invoices', inv1Id), {
      orgId: ORG_ID,
      invoiceNumber: 'INV-1001',
      customerId: cust1Id,
      customerName: 'Meridian Logistics Co.',
      salesmanName: 'Office Salesman',
      status: 'issued',
      issueDate: today,
      dueDate: dueSoon,
      subtotal: 6000,
      taxRate: 8,
      taxAmount: 480,
      totalAmount: 6480,
      itemCount: 1,
      notes: 'Standard freight & warehouse equipment dispatch',
      createdBy: actor.uid,
      approvedBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    currentStepPath = `invoices/${inv2Id}`;
    await setDoc(doc(db, 'invoices', inv2Id), {
      orgId: ORG_ID,
      invoiceNumber: 'INV-1002',
      customerId: cust2Id,
      customerName: 'Northstar Retail Group',
      salesmanName: 'Office Salesman',
      status: 'paid',
      issueDate: today,
      dueDate: today,
      subtotal: 3400,
      taxRate: 8,
      taxAmount: 272,
      totalAmount: 3672,
      itemCount: 1,
      notes: 'Settled via corporate wire transfer',
      createdBy: actor.uid,
      approvedBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const po1Id = makeDocId('po');
    currentStepPath = `purchaseOrders/${po1Id}`;
    await setDoc(doc(db, 'purchaseOrders', po1Id), {
      orgId: ORG_ID,
      poNumber: 'PO-4001',
      vendorId: vend1Id,
      vendorName: 'Pacific Industrial Supply',
      status: 'pending_approval',
      orderDate: today,
      expectedDate: dueSoon,
      totalAmount: 2175,
      itemCount: 1,
      notes: 'Restock order for Q4 warehouse fulfillment',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    currentStepPath = 'seedStarterErpData/batch2';
    const batch2 = writeBatch(db);
    batch2.set(doc(db, 'invoices', inv1Id, 'items', makeDocId('item')), {
      productId: prod1Id,
      sku: 'IND-1001',
      productName: 'Industrial Barcode Scanner Pro',
      quantity: 25,
      unitPrice: 240,
      lineTotal: 6000,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch2.set(doc(db, 'invoices', inv2Id, 'items', makeDocId('item')), {
      productId: prod3Id,
      sku: 'SYS-3090',
      productName: 'Thermal Shipping Label Printer',
      quantity: 10,
      unitPrice: 340,
      lineTotal: 3400,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch2.set(doc(db, 'purchaseOrders', po1Id, 'items', makeDocId('item')), {
      productId: prod1Id,
      sku: 'IND-1001',
      productName: 'Industrial Barcode Scanner Pro',
      quantity: 15,
      unitCost: 145,
      lineTotal: 2175,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch2.set(doc(db, 'expenses', makeDocId('exp')), {
      orgId: ORG_ID,
      title: 'Regional Freight Carrier Fuel Surcharge',
      category: 'Logistics',
      amount: 640,
      vendorName: 'SwiftHaul Express',
      expenseDate: today,
      status: 'pending',
      notes: 'Monthly regional pallet delivery batch',
      submittedBy: actor.uid,
      submittedByName: actor.displayName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch2.set(doc(db, 'expenses', makeDocId('exp')), {
      orgId: ORG_ID,
      title: 'Cloud ERP Infrastructure & Backups',
      category: 'Software',
      amount: 290,
      vendorName: 'CloudScale Hosting',
      expenseDate: today,
      status: 'approved',
      submittedBy: actor.uid,
      submittedByName: actor.displayName,
      approvedBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch2.commit();

    await logAudit(actor, 'SEED_STARTER_DATA', 'System', ORG_ID, 'Loaded initial sample ERP dataset');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, currentStepPath);
  }
}

// ---------------------------------------------------------------------------
// Distribution Sales, Batch Stock, Item Net Rates & Customer Targets (PKR)
// ---------------------------------------------------------------------------
export async function fetchDistributionSales(): Promise<DistributionSale[]> {
  const path = 'distributionSales';
  try {
    const q = query(collection(db, 'distributionSales'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DistributionSale, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchStockBatches(): Promise<StockBatch[]> {
  const path = 'stockBatches';
  try {
    const q = query(collection(db, 'stockBatches'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StockBatch, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchItemNetRates(): Promise<ItemNetRate[]> {
  const path = 'itemRates';
  try {
    const q = query(collection(db, 'itemRates'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ItemNetRate, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCustomerTargets(): Promise<CustomerTarget[]> {
  const path = 'customerTargets';
  try {
    const q = query(collection(db, 'customerTargets'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerTarget, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function normalizeItemMatchKey(value?: string): string {
  return (value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeItemCodeKey(value?: string): string {
  return (value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export interface FixedItemCompanyLookup {
  byCode: Map<string, string>;
  byName: Map<string, string>;
}

export function buildFixedItemCompanyLookup(itemRates: ItemNetRate[]): FixedItemCompanyLookup {
  const byCode = new Map<string, string>();
  const byName = new Map<string, string>();
  itemRates.forEach((rate) => {
    const comp = clampText((rate.company || '').toUpperCase(), 40);
    if (!comp) return;
    const codeKey = normalizeItemCodeKey(rate.prodCode);
    if (codeKey) byCode.set(codeKey, comp);
    const nameKey = normalizeItemMatchKey(rate.prodName);
    if (nameKey) byName.set(nameKey, comp);
  });
  return { byCode, byName };
}

export function resolveCompanyForItemRow(
  prodCode: string | undefined,
  prodName: string | undefined,
  rowCompany: string | undefined,
  uploadCompany: string,
  lookup: FixedItemCompanyLookup
): { company: string; matchedFixed: boolean } {
  const codeKey = normalizeItemCodeKey(prodCode);
  if (codeKey && lookup.byCode.has(codeKey)) {
    return { company: lookup.byCode.get(codeKey)!, matchedFixed: true };
  }
  const nameKey = normalizeItemMatchKey(prodName);
  if (nameKey && lookup.byName.has(nameKey)) {
    return { company: lookup.byName.get(nameKey)!, matchedFixed: true };
  }
  const fallback = clampText((rowCompany || uploadCompany).toUpperCase(), 40) || uploadCompany;
  return { company: fallback, matchedFixed: false };
}

export async function reassignItemSalesAndStockCompany(
  actor: ActorContext,
  prodCode: string,
  prodName: string,
  targetCompany: string
): Promise<{ salesUpdated: number; batchesUpdated: number }> {
  const cleanCompany = clampText(targetCompany.toUpperCase(), 40);
  if (!cleanCompany) return { salesUpdated: 0, batchesUpdated: 0 };

  const codeKey = normalizeItemCodeKey(prodCode);
  const nameKey = normalizeItemMatchKey(prodName);

  const matchesItem = (c?: string, n?: string) => {
    const ck = normalizeItemCodeKey(c);
    if (codeKey && ck && ck === codeKey) return true;
    const nk = normalizeItemMatchKey(n);
    if (nameKey && nk && nk === nameKey) return true;
    return false;
  };

  let salesUpdated = 0;
  let batchesUpdated = 0;

  try {
    const [salesSnap, stockSnap] = await Promise.all([
      getDocs(query(collection(db, 'distributionSales'), where('orgId', '==', ORG_ID), limit(500))),
      getDocs(query(collection(db, 'stockBatches'), where('orgId', '==', ORG_ID), limit(300))),
    ]);

    const salesTargets = salesSnap.docs.filter((d) => {
      const data = d.data() as Partial<DistributionSale>;
      const curComp = clampText((data.company || '').toUpperCase(), 40);
      return matchesItem(data.prodCode, data.prodName) && curComp !== cleanCompany;
    });

    for (let i = 0; i < salesTargets.length; i += 200) {
      const batch = writeBatch(db);
      salesTargets.slice(i, i + 200).forEach((d) => {
        batch.update(d.ref, {
          company: cleanCompany,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    salesUpdated = salesTargets.length;

    const stockTargets = stockSnap.docs.filter((d) => {
      const data = d.data() as Partial<StockBatch>;
      const curComp = clampText((data.company || '').toUpperCase(), 40);
      return matchesItem(data.prodCode, data.prodName) && curComp !== cleanCompany;
    });

    for (let i = 0; i < stockTargets.length; i += 200) {
      const batch = writeBatch(db);
      stockTargets.slice(i, i + 200).forEach((d) => {
        batch.update(d.ref, {
          company: cleanCompany,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    batchesUpdated = stockTargets.length;

    if (prodCode.trim()) {
      const prodRef = doc(db, 'products', safeDocKey(`sku_${prodCode}`));
      const prodSnap = await getDoc(prodRef);
      if (prodSnap.exists()) {
        await updateDoc(prodRef, {
          category: cleanCompany,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (salesUpdated > 0 || batchesUpdated > 0) {
      await logAudit(
        actor,
        'REASSIGN_ITEM_COMPANY',
        'Items',
        safeDocKey(`rate_${prodCode}`),
        `Moved ${prodName || prodCode} (${salesUpdated} sales, ${batchesUpdated} stock batches) to ${cleanCompany}`
      );
    }
    return { salesUpdated, batchesUpdated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'distributionSales');
  }
}

export async function saveItemNetRate(
  actor: ActorContext,
  input: {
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
  }
): Promise<void> {
  assertPortalWritable('saveItemNetRate');
  const docId = safeDocKey(`rate_${input.prodCode}`);
  const path = `itemRates/${docId}`;
  const rawMrp = Math.max(0, Number(input.mrp) || 0);
  const rawTp = Math.max(0, Number(input.tpRate) || 0);
  const finalTp = rawTp > 0 ? rawTp : rawMrp > 0 ? calcTpFromMrp(rawMrp) : 0;
  const finalMrp = rawMrp > 0 ? rawMrp : finalTp > 0 ? calcMrpFromTp(finalTp) : 0;
  const netCostVal = Math.max(0, Number(input.netCostRate) || 0);
  const cleanGroup = input.itemGroup !== undefined ? clampText(input.itemGroup.toUpperCase(), 80) : undefined;

  if (shouldQueueOfflineLocally()) {
    await enqueueOfflineAction({
      kind: 'save_item_rate',
      payload: {
        company: input.company?.trim() ? clampText(input.company.toUpperCase(), 60) : undefined,
        ...(cleanGroup !== undefined ? { itemGroup: cleanGroup } : {}),
        prodCode: clampText(input.prodCode, 40),
        prodName: clampText(input.prodName, 140) || 'Item',
        mrp: finalMrp,
        tpRate: finalTp,
        netCostRate: netCostVal,
        supplier: input.supplier?.trim() ? clampText(input.supplier, 120) : undefined,
        notes: input.notes?.trim() ? clampText(input.notes, 240) : undefined,
        ...(typeof input.isNarcotic === 'boolean' ? { isNarcotic: input.isNarcotic } : {}),
        baseUpdatedAt: input.baseUpdatedAt || new Date().toISOString(),
      },
    });
    return;
  }

  if (isStaffServerSession()) {
    const staffPayload: Record<string, unknown> = {
      id: docId,
      orgId: ORG_ID,
      prodCode: clampText(input.prodCode, 40),
      prodName: clampText(input.prodName, 140) || 'Item',
      mrp: finalMrp,
      tpRate: finalTp,
      netCostRate: netCostVal,
      updatedBy: actor.uid,
    };
    if (input.company?.trim()) staffPayload.company = clampText(input.company.toUpperCase(), 60);
    if (cleanGroup !== undefined) staffPayload.itemGroup = cleanGroup;
    if (input.supplier?.trim()) staffPayload.supplier = clampText(input.supplier, 120);
    if (input.notes?.trim()) staffPayload.notes = clampText(input.notes, 240);
    if (typeof input.isNarcotic === 'boolean') staffPayload.isNarcotic = input.isNarcotic;
    await queueStaffServerMutation({
      collection: 'itemRates',
      docId,
      op: 'set',
      data: staffPayload,
    });
    return;
  }

  try {
    const ref = doc(db, 'itemRates', docId);
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      prodCode: clampText(input.prodCode, 40),
      prodName: clampText(input.prodName, 140) || 'Item',
      mrp: finalMrp,
      tpRate: finalTp,
      netCostRate: netCostVal,
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };
    if (input.company?.trim()) payload.company = clampText(input.company.toUpperCase(), 60);
    if (cleanGroup !== undefined && cleanGroup !== '') payload.itemGroup = cleanGroup;
    if (input.supplier?.trim()) payload.supplier = clampText(input.supplier, 120);
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 240);
    if (typeof input.isNarcotic === 'boolean') payload.isNarcotic = input.isNarcotic;

    const existing = await getDoc(ref);
    if (existing.exists()) {
      const existingData = existing.data() as { updatedAt?: { toDate?: () => Date }; updatedBy?: string };
      const serverUpdatedMs =
        existingData.updatedAt && typeof existingData.updatedAt.toDate === 'function'
          ? existingData.updatedAt.toDate().getTime()
          : 0;
      const baseMs = input.baseUpdatedAt ? Date.parse(input.baseUpdatedAt) : 0;
      if (baseMs > 0 && serverUpdatedMs > baseMs && existingData.updatedBy && existingData.updatedBy !== actor.uid) {
        updateSyncHealth({
          addConflict: {
            collection: 'itemRates',
            docId,
            label: `${input.prodCode} (${input.prodName})`,
            resolution: 'Server record was updated more recently; kept cloud version to prevent overwriting teammate edits.',
          },
        });
        return;
      }
      await updateDoc(ref, {
        prodName: payload.prodName,
        mrp: finalMrp,
        tpRate: finalTp,
        netCostRate: payload.netCostRate,
        ...(payload.company ? { company: payload.company } : {}),
        ...(cleanGroup !== undefined ? { itemGroup: cleanGroup } : {}),
        ...(payload.supplier ? { supplier: payload.supplier } : {}),
        ...(payload.notes ? { notes: payload.notes } : {}),
        ...(typeof input.isNarcotic === 'boolean' ? { isNarcotic: input.isNarcotic } : {}),
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
    await logAudit(
      actor,
      'SET_ITEM_NET_RATE',
      'Profit',
      docId,
      `Updated ${input.prodCode} (${input.prodName}): MRP Rs.${finalMrp}, TP Rs.${finalTp}, Net Cost Rs.${payload.netCostRate}${cleanGroup ? ` · Group: ${cleanGroup}` : ''}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOfflineAction({
        kind: 'save_item_rate',
        payload: {
          company: input.company?.trim() ? clampText(input.company.toUpperCase(), 60) : undefined,
          ...(cleanGroup !== undefined ? { itemGroup: cleanGroup } : {}),
          prodCode: clampText(input.prodCode, 40),
          prodName: clampText(input.prodName, 140) || 'Item',
          mrp: finalMrp,
          tpRate: finalTp,
          netCostRate: netCostVal,
          supplier: input.supplier?.trim() ? clampText(input.supplier, 120) : undefined,
          notes: input.notes?.trim() ? clampText(input.notes, 240) : undefined,
          ...(typeof input.isNarcotic === 'boolean' ? { isNarcotic: input.isNarcotic } : {}),
          baseUpdatedAt: input.baseUpdatedAt || new Date().toISOString(),
        },
      });
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveCustomerTarget(
  actor: ActorContext,
  input: {
    id?: string;
    custCode: string;
    custName: string;
    companies: string[];
    investedAmount: number;
    targetAmount: number;
    periodLabel: string;
    notes?: string;
    baseUpdatedAt?: string;
  }
): Promise<void> {
  assertPortalWritable('saveCustomerTarget');
  const cleanCompanies = Array.from(new Set(input.companies.map((c) => clampText(c.toUpperCase(), 60)).filter(Boolean))).slice(0, 20);
  const docId = input.id
    ? safeDocKey(input.id)
    : makeDocId(`tgt_${safeDocKey(input.custCode).slice(0, 30)}`);
  const path = `customerTargets/${docId}`;

  if (shouldQueueOfflineLocally()) {
    await enqueueOfflineAction({
      kind: 'save_customer_target',
      dedupeKey: `cust_tgt_${docId}`,
      payload: {
        clientDocId: docId,
        custCode: clampText(input.custCode, 40),
        custName: clampText(input.custName, 140) || 'Customer',
        companies: cleanCompanies,
        investedAmount: Math.max(0, Number(input.investedAmount) || 0),
        targetAmount: Math.max(0, Number(input.targetAmount) || 0),
        periodLabel: clampText(input.periodLabel, 40) || '2026',
        notes: input.notes?.trim() ? clampText(input.notes, 240) : undefined,
        baseUpdatedAt: input.baseUpdatedAt || new Date().toISOString(),
      },
    });
    return;
  }

  try {
    const ref = doc(db, 'customerTargets', docId);
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      custCode: clampText(input.custCode, 40),
      custName: clampText(input.custName, 140) || 'Customer',
      companies: cleanCompanies,
      investedAmount: Math.max(0, Number(input.investedAmount) || 0),
      targetAmount: Math.max(0, Number(input.targetAmount) || 0),
      periodLabel: clampText(input.periodLabel, 40) || '2026',
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 240);

    const existing = await getDoc(ref);
    if (existing.exists()) {
      const existingData = existing.data() as { updatedAt?: { toDate?: () => Date }; updatedBy?: string };
      const serverUpdatedMs =
        existingData.updatedAt && typeof existingData.updatedAt.toDate === 'function'
          ? existingData.updatedAt.toDate().getTime()
          : 0;
      const baseMs = input.baseUpdatedAt ? Date.parse(input.baseUpdatedAt) : 0;
      if (baseMs > 0 && serverUpdatedMs > baseMs && existingData.updatedBy && existingData.updatedBy !== actor.uid) {
        updateSyncHealth({
          addConflict: {
            collection: 'customerTargets',
            docId,
            label: input.custName,
            resolution: 'Newer cloud target detected during offline sync; preserved cloud record.',
          },
        });
        return;
      }
      await updateDoc(ref, {
        custName: payload.custName,
        companies: cleanCompanies,
        investedAmount: payload.investedAmount,
        targetAmount: payload.targetAmount,
        periodLabel: payload.periodLabel,
        ...(payload.notes ? { notes: payload.notes } : {}),
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
    await logAudit(
      actor,
      'SET_CUSTOMER_TARGET',
      'Targets',
      docId,
      `Set PKR target for ${input.custName} (${cleanCompanies.join(', ') || 'All Companies'}): Rs. ${payload.targetAmount}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOfflineAction({
        kind: 'save_customer_target',
        dedupeKey: `cust_tgt_${docId}`,
        payload: {
          clientDocId: docId,
          custCode: clampText(input.custCode, 40),
          custName: clampText(input.custName, 140) || 'Customer',
          companies: cleanCompanies,
          investedAmount: Math.max(0, Number(input.investedAmount) || 0),
          targetAmount: Math.max(0, Number(input.targetAmount) || 0),
          periodLabel: clampText(input.periodLabel, 40) || '2026',
          notes: input.notes?.trim() ? clampText(input.notes, 240) : undefined,
          baseUpdatedAt: input.baseUpdatedAt || new Date().toISOString(),
        },
      });
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCustomerTarget(actor: ActorContext, id: string, custName: string): Promise<void> {
  assertPortalWritable('deleteCustomerTarget');
  const path = `customerTargets/${id}`;
  try {
    await deleteDoc(doc(db, 'customerTargets', id));
    await logAudit(actor, 'DELETE_CUSTOMER_TARGET', 'Targets', id, `Removed target for ${custName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function clearCollectionDocs(
  colName: 'distributionSales' | 'stockBatches',
  companyFilter?: string
): Promise<void> {
  const q = query(collection(db, colName), where('orgId', '==', ORG_ID), limit(500));
  const snap = await getDocs(q);
  const targets = companyFilter
    ? snap.docs.filter((d) => {
        const comp = String(d.data().company || '').toUpperCase();
        return comp === companyFilter.toUpperCase() || (!comp && companyFilter.toUpperCase() === 'LISKO');
      })
    : snap.docs;

  for (let i = 0; i < targets.length; i += 200) {
    const batch = writeBatch(db);
    targets.slice(i, i + 200).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function findExistingDocIds(
  colName: 'customers' | 'products' | 'stockBatches',
  candidateIds: string[],
  knownIds: Set<string>
): Promise<Set<string>> {
  const existing = new Set<string>(knownIds);
  const toProbe = candidateIds.filter((id) => !existing.has(id));
  for (let i = 0; i < toProbe.length; i += 25) {
    const chunk = toProbe.slice(i, i + 25);
    const snaps = await Promise.all(chunk.map((id) => getDoc(doc(db, colName, id))));
    snaps.forEach((snap) => {
      if (snap.exists()) existing.add(snap.id);
    });
  }
  return existing;
}

export async function importDistributionSales(
  actor: ActorContext,
  rows: ParsedSaleRow[],
  options: { company: string; replaceExisting: boolean; fileName: string; itemRates?: ItemNetRate[] }
): Promise<{
  importedRows: number;
  customersSynced: number;
  productsSynced: number;
  routedByCompany: Record<string, number>;
  autoRoutedCount: number;
  skippedDuplicates: number;
  clearedSelectedCompany: boolean;
}> {
  assertPortalWritable('CSV Sales Import');
  const importBatchId = makeDocId('imp');
  const defaultCompany = clampText(options.company.toUpperCase(), 40) || 'LISKO';
  let stepPath = 'distributionSales';
  try {
    const itemRates = options.itemRates ?? (await fetchItemNetRates());
    const lookup = buildFixedItemCompanyLookup(itemRates);

    let autoRoutedCount = 0;
    let rowsForDefaultCompany = 0;
    const routedByCompany: Record<string, number> = {};

    const resolvedRows = rows.map((row) => {
      const resolved = resolveCompanyForItemRow(
        row.prodCode,
        row.prodName,
        row.company,
        defaultCompany,
        lookup
      );
      if (resolved.matchedFixed && resolved.company !== defaultCompany) {
        autoRoutedCount += 1;
      }
      if (resolved.company === defaultCompany) {
        rowsForDefaultCompany += 1;
      }
      return { row, saleCompany: resolved.company, matchedFixed: resolved.matchedFixed };
    });

    const clearedSelectedCompany = Boolean(options.replaceExisting && rowsForDefaultCompany > 0);
    if (clearedSelectedCompany) {
      await clearCollectionDocs('distributionSales', defaultCompany);
    }

    const existingSales = await fetchDistributionSales();
    const makeSaleDedupKey = (s: {
      company?: string;
      custCode?: string;
      invoiceNo?: string;
      prodCode?: string;
      date?: string;
      unit?: number;
      netValue?: number;
    }) =>
      [
        clampText((s.company || defaultCompany).toUpperCase(), 40),
        normalizeItemCodeKey(s.custCode),
        normalizeItemCodeKey(s.invoiceNo),
        normalizeItemCodeKey(s.prodCode),
        (s.date || '').trim(),
        Number(s.unit) || 0,
        Number(s.netValue) || 0,
      ].join('|');

    const existingKeys = new Set(existingSales.map((s) => makeSaleDedupKey(s)));
    let skippedDuplicates = 0;

    const rowsToWrite: Array<{ row: ParsedSaleRow; saleCompany: string }> = [];
    for (const item of resolvedRows) {
      const dedupKey = makeSaleDedupKey({
        company: item.saleCompany,
        custCode: item.row.custCode,
        invoiceNo: item.row.invoiceNo,
        prodCode: item.row.prodCode,
        date: item.row.date,
        unit: item.row.unit,
        netValue: item.row.netValue,
      });
      const shouldCheckDedup = item.saleCompany !== defaultCompany || !clearedSelectedCompany;
      if (shouldCheckDedup && existingKeys.has(dedupKey)) {
        skippedDuplicates += 1;
        continue;
      }
      existingKeys.add(dedupKey);
      routedByCompany[item.saleCompany] = (routedByCompany[item.saleCompany] || 0) + 1;
      rowsToWrite.push({ row: item.row, saleCompany: item.saleCompany });
    }

    for (let i = 0; i < rowsToWrite.length; i += 200) {
      const chunk = rowsToWrite.slice(i, i + 200);
      const batch = writeBatch(db);
      chunk.forEach(({ row, saleCompany }, idx) => {
        const saleId = safeDocKey(`ds_${saleCompany}_${row.invoiceNo}_${row.prodCode}_${i + idx}_${Date.now()}`);
        const payload: Record<string, unknown> = {
          orgId: ORG_ID,
          company: saleCompany,
          custCode: clampText(row.custCode, 40) || '0',
          custName: clampText(row.custName, 140) || 'Customer',
          custAdd1: clampText(row.custAdd1, 120),
          custAdd2: clampText(row.custAdd2, 120),
          custType: clampText(row.custType, 40) || 'Retailer',
          prodCode: clampText(row.prodCode, 40) || 'ITEM',
          prodName: clampText(row.prodName, 140) || 'Distribution Item',
          price: Number.isFinite(Number(row.price)) ? Number(row.price) : 0,
          invoiceNo: clampText(row.invoiceNo, 40) || '0',
          date: clampText(row.date, 20),
          isoDate: clampText(row.isoDate, 20),
          monthKey: clampText(row.monthKey, 10),
          batch: clampText(row.batch, 40),
          tradePrice: Number.isFinite(Number(row.tradePrice)) ? Number(row.tradePrice) : 0,
          unit: Number.isFinite(Number(row.unit)) ? Number(row.unit) : 0,
          bonus: Number.isFinite(Number(row.bonus)) ? Number(row.bonus) : 0,
          discount: Number.isFinite(Number(row.discount)) ? Number(row.discount) : 0,
          netValue: Number.isFinite(Number(row.netValue)) ? Number(row.netValue) : 0,
          bookerCode: clampText(row.bookerCode, 40) || '0',
          bookerName: clampText(row.bookerName, 100) || 'Direct / Office',
          importBatchId,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (row.custPhone?.trim()) payload.custPhone = clampText(row.custPhone, 40);
        if (row.custLicense?.trim()) payload.custLicense = clampText(row.custLicense, 80);
        if (row.prodDesc?.trim()) payload.prodDesc = clampText(row.prodDesc, 200);
        if (row.flag?.trim()) payload.flag = clampText(row.flag, 20);
        batch.set(doc(db, 'distributionSales', saleId), payload);
      });
      await batch.commit();
    }

    // Auto-populate Customers directory from uploaded Sales rows
    stepPath = 'customers/sync';
    const existingCusts = await fetchCustomers();
    const knownCustIds = new Set(existingCusts.map((c) => c.id));
    const uniqueCustMap = new Map<
      string,
      { custCode: string; name: string; area: string; phone: string; custType: string; licenseNo: string; balance: number }
    >();

    for (const { row } of rowsToWrite) {
      const custId = safeDocKey(`cust_${row.custCode}`);
      const prev = uniqueCustMap.get(custId);
      const safeName = clampText(row.custName, 120) || prev?.name || clampText(row.custCode, 120) || 'Customer';
      const netVal = Number.isFinite(Number(row.netValue)) ? Number(row.netValue) : 0;
      uniqueCustMap.set(custId, {
        custCode: clampText(row.custCode, 40),
        name: safeName,
        area: `${row.custAdd1 || ''}${row.custAdd2 && row.custAdd2 !== row.custAdd1 ? `, ${row.custAdd2}` : ''}`.trim(),
        phone: row.custPhone?.trim() || prev?.phone || '',
        custType: row.custType?.trim() || prev?.custType || '',
        licenseNo: row.custLicense?.trim() || prev?.licenseNo || '',
        balance: (prev?.balance ?? 0) + netVal,
      });
    }

    const existingCustIds = await findExistingDocIds(
      'customers',
      Array.from(uniqueCustMap.keys()),
      knownCustIds
    );

    const missingCustEntries = Array.from(uniqueCustMap.entries()).filter(
      ([custId]) => !existingCustIds.has(custId)
    );
    for (let i = 0; i < missingCustEntries.length; i += 200) {
      const batch = writeBatch(db);
      missingCustEntries.slice(i, i + 200).forEach(([custId, info]) => {
        const displayName = clampText(info.name, 120) || 'Customer';
        const safeBalance = Number.isFinite(info.balance)
          ? Math.max(0, Number(info.balance.toFixed(2)))
          : 0;
        const custPayload: Record<string, unknown> = {
          orgId: ORG_ID,
          name: displayName,
          company: displayName,
          email: `${custId}@customer.local`.slice(0, 160),
          creditLimit: 100000,
          balance: safeBalance,
          status: 'active',
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (info.custCode) custPayload.custCode = info.custCode;
        if (info.phone) custPayload.phone = clampText(info.phone, 40);
        if (info.area) custPayload.address = clampText(info.area, 240);
        if (info.custType) custPayload.custType = clampText(info.custType, 40);
        if (info.licenseNo) custPayload.licenseNo = clampText(info.licenseNo, 60);
        batch.set(doc(db, 'customers', custId), custPayload);
      });
      await batch.commit();
    }

    // Auto-populate Products catalog from uploaded Sales rows
    stepPath = 'products/sync';
    const existingProds = await fetchProducts();
    const knownProdIds = new Set(existingProds.map((p) => p.id));
    const uniqueProdMap = new Map<string, { row: ParsedSaleRow; saleCompany: string }>();
    resolvedRows.forEach(({ row, saleCompany }) => {
      const pid = safeDocKey(`sku_${row.prodCode}`);
      if (!uniqueProdMap.has(pid)) uniqueProdMap.set(pid, { row, saleCompany });
    });

    const existingProdIds = await findExistingDocIds(
      'products',
      Array.from(uniqueProdMap.keys()),
      knownProdIds
    );

    const missingProdEntries = Array.from(uniqueProdMap.entries()).filter(
      ([prodId]) => !existingProdIds.has(prodId)
    );
    for (let i = 0; i < missingProdEntries.length; i += 200) {
      const batch = writeBatch(db);
      missingProdEntries.slice(i, i + 200).forEach(([prodId, { row: r, saleCompany }]) => {
        const cleanSku = clampText(r.prodCode.toUpperCase().replace(/[^A-Z0-9\-_]/g, '-'), 40);
        const safeSku = cleanSku.length >= 2 ? cleanSku : `P-${cleanSku || '01'}`.slice(0, 40);
        const safeProdName = clampText(r.prodName, 140) || safeSku;
        const safeCategory = clampText(saleCompany, 60) || 'DISTRIBUTION';
        const tp = Number.isFinite(Number(r.tradePrice)) ? Math.max(0, Number(r.tradePrice)) : 0;
        const mrpOrTp =
          Number.isFinite(Number(r.price)) && Number(r.price) > 0
            ? Math.max(0, Number(r.price))
            : tp;
        batch.set(doc(db, 'products', prodId), {
          orgId: ORG_ID,
          sku: safeSku,
          name: safeProdName,
          category: safeCategory,
          unit: 'pack',
          costPrice: tp,
          unitPrice: mrpOrTp,
          stockQty: 0,
          reorderLevel: 20,
          status: 'active',
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }

    const companySummary = Object.entries(routedByCompany)
      .map(([c, n]) => `${c}: ${n}`)
      .join(', ');
    await logAudit(
      actor,
      'IMPORT_SALES_FILE',
      'Distribution',
      importBatchId,
      `Imported ${rowsToWrite.length} sales rows from ${options.fileName} (${companySummary || defaultCompany}${autoRoutedCount > 0 ? `, ${autoRoutedCount} auto-routed by fixed item company` : ''})`
    );

    return {
      importedRows: rowsToWrite.length,
      customersSynced: uniqueCustMap.size,
      productsSynced: uniqueProdMap.size,
      routedByCompany,
      autoRoutedCount,
      skippedDuplicates,
      clearedSelectedCompany,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, stepPath);
  }
}

export async function importStockBatches(
  actor: ActorContext,
  rows: ParsedStockRow[],
  knownSales: DistributionSale[],
  options: { company: string; replaceExisting: boolean; fileName: string; itemRates?: ItemNetRate[] }
): Promise<{
  importedBatches: number;
  routedByCompany: Record<string, number>;
  autoRoutedCount: number;
  clearedSelectedCompany: boolean;
}> {
  assertPortalWritable('CSV Stock Import');
  const stepPath = 'stockBatches';
  const defaultCompany = clampText(options.company.toUpperCase(), 40) || 'LISKO';
  const nameByCode = new Map<string, string>();
  knownSales.forEach((s) => {
    const ck = normalizeItemCodeKey(s.prodCode);
    if (ck && s.prodName && !nameByCode.has(ck)) {
      nameByCode.set(ck, s.prodName);
    }
  });

  try {
    const itemRates = options.itemRates ?? (await fetchItemNetRates());
    itemRates.forEach((r) => {
      const ck = normalizeItemCodeKey(r.prodCode);
      if (ck && r.prodName && !nameByCode.has(ck)) {
        nameByCode.set(ck, r.prodName);
      }
    });
    const lookup = buildFixedItemCompanyLookup(itemRates);

    let autoRoutedCount = 0;
    let rowsForDefaultCompany = 0;
    const routedByCompany: Record<string, number> = {};
    const seenDocIds = new Map<string, number>();

    const prepared = rows.map((row) => {
      const resolvedName = row.prodName || nameByCode.get(normalizeItemCodeKey(row.prodCode)) || '';
      const resolved = resolveCompanyForItemRow(
        row.prodCode,
        resolvedName,
        row.company,
        defaultCompany,
        lookup
      );
      if (resolved.matchedFixed && resolved.company !== defaultCompany) {
        autoRoutedCount += 1;
      }
      if (resolved.company === defaultCompany) {
        rowsForDefaultCompany += 1;
      }
      routedByCompany[resolved.company] = (routedByCompany[resolved.company] || 0) + 1;

      const baseId = safeDocKey(`stk_${resolved.company}_${row.prodCode}_${row.batchCode}`);
      const seq = (seenDocIds.get(baseId) || 0) + 1;
      seenDocIds.set(baseId, seq);
      const docId = seq === 1 ? baseId : safeDocKey(`${baseId}_${seq}`);

      return {
        docId,
        batchCompany: resolved.company,
        prodCode: clampText(row.prodCode, 40) || 'ITEM',
        prodName: resolvedName ? clampText(resolvedName, 140) : '',
        batchCode: clampText(row.batchCode, 40) || 'DEFAULT',
        batchPrice: Number.isFinite(Number(row.batchPrice)) ? Number(row.batchPrice) : 0,
        closingUnits: Number.isFinite(Number(row.closingUnits)) ? Number(row.closingUnits) : 0,
        closingBonus: Number.isFinite(Number(row.closingBonus)) ? Number(row.closingBonus) : 0,
        date: clampText(row.date, 20),
        supplier: clampText(row.supplier || resolved.company, 120),
      };
    });

    const clearedSelectedCompany = Boolean(options.replaceExisting && rowsForDefaultCompany > 0);
    if (clearedSelectedCompany) {
      await clearCollectionDocs('stockBatches', defaultCompany);
    }

    const existingStockIds = await findExistingDocIds(
      'stockBatches',
      prepared.map((p) => p.docId),
      new Set()
    );

    for (let i = 0; i < prepared.length; i += 200) {
      const batch = writeBatch(db);
      prepared.slice(i, i + 200).forEach((item) => {
        const ref = doc(db, 'stockBatches', item.docId);
        if (existingStockIds.has(item.docId)) {
          const upd: Record<string, unknown> = {
            company: item.batchCompany,
            batchPrice: item.batchPrice,
            closingUnits: item.closingUnits,
            closingBonus: item.closingBonus,
            date: item.date,
            supplier: item.supplier,
            updatedAt: serverTimestamp(),
          };
          if (item.prodName) upd.prodName = item.prodName;
          batch.update(ref, upd);
        } else {
          const payload: Record<string, unknown> = {
            orgId: ORG_ID,
            company: item.batchCompany,
            prodCode: item.prodCode,
            batchCode: item.batchCode,
            batchPrice: item.batchPrice,
            closingUnits: item.closingUnits,
            closingBonus: item.closingBonus,
            date: item.date,
            supplier: item.supplier,
            createdBy: actor.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (item.prodName) payload.prodName = item.prodName;
          batch.set(ref, payload);
        }
      });
      await batch.commit();
    }

    const qtyByCode = new Map<string, number>();
    rows.forEach((r) => {
      qtyByCode.set(r.prodCode, (qtyByCode.get(r.prodCode) || 0) + Math.max(0, Number(r.closingUnits) || 0));
    });
    const existingProds = await fetchProducts();
    const knownProdIds = new Set(existingProds.map((p) => p.id));
    const candidateProdIds = Array.from(qtyByCode.keys()).map((code) => safeDocKey(`sku_${code}`));
    const verifiedProdIds = await findExistingDocIds('products', candidateProdIds, knownProdIds);

    const updateEntries = Array.from(qtyByCode.entries()).filter(([code]) =>
      verifiedProdIds.has(safeDocKey(`sku_${code}`))
    );
    for (let i = 0; i < updateEntries.length; i += 200) {
      const batch = writeBatch(db);
      updateEntries.slice(i, i + 200).forEach(([code, qty]) => {
        const pid = safeDocKey(`sku_${code}`);
        batch.update(doc(db, 'products', pid), {
          stockQty: Math.max(0, Math.round(qty)),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }

    const companySummary = Object.entries(routedByCompany)
      .map(([c, n]) => `${c}: ${n}`)
      .join(', ');
    await logAudit(
      actor,
      'IMPORT_STOCK_FILE',
      'Distribution',
      'stockBatches',
      `Imported ${rows.length} stock batches from ${options.fileName} (${companySummary || defaultCompany}${autoRoutedCount > 0 ? `, ${autoRoutedCount} auto-routed` : ''})`
    );

    return {
      importedBatches: rows.length,
      routedByCompany,
      autoRoutedCount,
      clearedSelectedCompany,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, stepPath);
  }
}

export async function loadAttachedDistributionDataset(
  actor: ActorContext,
  company = 'LISKO'
): Promise<{ salesCount: number; stockCount: number }> {
  const [salesRes, stockRes] = await Promise.all([
    fetch('/assets/aistudio/sales_2118d838.CSV'),
    fetch('/assets/aistudio/stock_6eb3a91d.CSV'),
  ]);
  if (!salesRes.ok || !stockRes.ok) {
    throw new Error('Could not read attached CSV files from workspace.');
  }
  const [salesText, stockText] = await Promise.all([salesRes.text(), stockRes.text()]);
  const parsedSales = await parseCsvText(salesText, 'sales_2118d838.CSV');
  const parsedStock = await parseCsvText(stockText, 'stock_6eb3a91d.CSV');

  if (parsedSales.kind !== 'sales' || parsedStock.kind !== 'stock') {
    throw new Error('Attached files did not match expected sales/stock schemas.');
  }

  const itemRates = await fetchItemNetRates();
  const salesOutcome = await importDistributionSales(actor, parsedSales.rows, {
    company,
    replaceExisting: true,
    fileName: 'sales_2118d838.CSV',
    itemRates,
  });
  const syntheticSales: DistributionSale[] = parsedSales.rows.map((r, i) => ({
    ...r,
    company,
    id: String(i),
    orgId: ORG_ID,
    createdBy: actor.uid,
  }));
  const stockOutcome = await importStockBatches(actor, parsedStock.rows, syntheticSales, {
    company,
    replaceExisting: true,
    fileName: 'stock_6eb3a91d.CSV',
    itemRates,
  });

  return {
    salesCount: salesOutcome.importedRows,
    stockCount: stockOutcome.importedBatches,
  };
}

// ---------------------------------------------------------------------------
// Doctor / Pharmacy Investments & Atomic Cash Book Ledger
// ---------------------------------------------------------------------------
export async function fetchInvestments(): Promise<Investment[]> {
  const path = 'investments';
  try {
    const q = query(collection(db, 'investments'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Investment, 'id'>) }))
      .sort((a, b) => (b.investmentDate || '').localeCompare(a.investmentDate || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCashBookEntries(): Promise<CashBookEntry[]> {
  const path = 'cashBook';
  try {
    const q = query(collection(db, 'cashBook'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CashBookEntry, 'id'>) }))
      .sort((a, b) => (a.entryDate || '').localeCompare(b.entryDate || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createInvestment(
  actor: ActorContext,
  input: {
    clientDocId?: string;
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
  }
): Promise<string> {
  assertPortalWritable('New Investment');
  const invId = input.clientDocId ? safeDocKey(input.clientDocId) : makeDocId('invst');
  const cbId = `cb_${invId}`;
  const path = `investments/${invId}`;
  const cleanCompanies = Array.from(new Set(input.companies.map((c) => clampText(c.toUpperCase(), 60)).filter(Boolean))).slice(0, 20);
  const cleanCusts = Array.from(new Set(input.selectedCustCodes.map((c) => clampText(c, 40)).filter(Boolean))).slice(0, 100);
  const cleanAreas = Array.from(new Set(input.selectedAreas.map((a) => clampText(a, 80)).filter(Boolean))).slice(0, 50);
  const cleanProds = input.allItems
    ? []
    : Array.from(new Set(input.selectedProdCodes.map((p) => clampText(p, 40)).filter(Boolean))).slice(0, 150);

  const amount = Math.max(0, Number(input.investedAmount) || 0);
  const rawPct = Number(input.commissionPct) || 0;
  const commissionPct = rawPct > 0 ? Math.min(100, Math.max(0, Number(rawPct.toFixed(2)))) : 0;
  const computedTarget =
    commissionPct > 0 && amount > 0 && Number(input.targetAmount) <= 0
      ? Math.round(amount / (commissionPct / 100))
      : Math.max(0, Number(input.targetAmount) || 0);
  // If Doctor % mode is enabled, deduct from P&L only (no Cash Book deduction)
  const willDeduct = Boolean(input.deductedFromCashBook && amount > 0 && commissionPct <= 0);

  const enqueueInvOffline = () =>
    enqueueOfflineAction({
      kind: 'create_investment',
      dedupeKey: invId,
      payload: {
        clientDocId: invId,
        referenceType: input.referenceType,
        referenceName: clampText(input.referenceName, 140),
        companies: cleanCompanies,
        investedAmount: amount,
        commissionPct: commissionPct > 0 ? commissionPct : undefined,
        targetAmount: computedTarget,
        investmentDate: clampText(input.investmentDate, 20) || new Date().toISOString().slice(0, 10),
        periodLabel: clampText(input.periodLabel, 40) || '2026',
        selectedCustCodes: cleanCusts,
        selectedAreas: cleanAreas,
        allItems: Boolean(input.allItems),
        selectedProdCodes: cleanProds,
        deductedFromCashBook: willDeduct,
        notes: input.notes?.trim() ? clampText(input.notes, 300) : undefined,
      },
    });

  if (shouldQueueOfflineLocally()) {
    await enqueueInvOffline();
    return invId;
  }

  if (isStaffServerSession()) {
    const staffInv: Record<string, unknown> = {
      id: invId,
      orgId: ORG_ID,
      referenceType: input.referenceType,
      referenceName: clampText(input.referenceName, 140),
      companies: cleanCompanies,
      investedAmount: amount,
      targetAmount: computedTarget,
      investmentDate: clampText(input.investmentDate, 20) || new Date().toISOString().slice(0, 10),
      periodLabel: clampText(input.periodLabel, 40) || '2026',
      selectedCustCodes: cleanCusts,
      selectedAreas: cleanAreas,
      allItems: Boolean(input.allItems),
      selectedProdCodes: cleanProds,
      deductedFromCashBook: false,
      status: 'active' as InvestmentStatus,
      createdBy: actor.uid,
    };
    if (commissionPct > 0) staffInv.commissionPct = commissionPct;
    if (input.notes?.trim()) staffInv.notes = clampText(input.notes, 300);
    await queueStaffServerMutation({
      collection: 'investments',
      docId: invId,
      op: 'set',
      data: staffInv,
    });
    return invId;
  }

  try {
    const invRef = doc(db, 'investments', invId);
    if (input.clientDocId) {
      const existing = await getDoc(invRef);
      if (existing.exists()) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        return invId;
      }
    }

    const batch = writeBatch(db);
    const invPayload: Record<string, unknown> = {
      orgId: ORG_ID,
      referenceType: input.referenceType,
      referenceName: clampText(input.referenceName, 140),
      companies: cleanCompanies,
      investedAmount: amount,
      targetAmount: computedTarget,
      investmentDate: clampText(input.investmentDate, 20) || new Date().toISOString().slice(0, 10),
      periodLabel: clampText(input.periodLabel, 40) || '2026',
      selectedCustCodes: cleanCusts,
      selectedAreas: cleanAreas,
      allItems: Boolean(input.allItems),
      selectedProdCodes: cleanProds,
      deductedFromCashBook: willDeduct,
      status: 'active' as InvestmentStatus,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (commissionPct > 0) invPayload.commissionPct = commissionPct;
    if (willDeduct) invPayload.cashBookEntryId = cbId;
    if (input.notes?.trim()) invPayload.notes = clampText(input.notes, 300);

    batch.set(invRef, invPayload);

    if (willDeduct) {
      const cbPayload: Record<string, unknown> = {
        orgId: ORG_ID,
        entryDate: invPayload.investmentDate,
        type: 'out',
        category: 'Doctor Investment',
        partyName: `${input.referenceType}: ${clampText(input.referenceName, 120)}`,
        company: cleanCompanies.join(', ').slice(0, 60) || 'General',
        amount,
        linkedInvestmentId: invId,
        notes: clampText(
          input.notes?.trim() ||
            `Auto-deducted for ${input.referenceType} ${input.referenceName} (${cleanCusts.length} pharmacies, ${cleanAreas.length} areas)`,
          300
        ),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'cashBook', cbId), cbPayload);
    }

    await batch.commit();
    await logAudit(
      actor,
      'CREATE_INVESTMENT',
      'Investments',
      invId,
      `Recorded Rs. ${amount} ${input.referenceType} investment for ${input.referenceName}${commissionPct > 0 ? ` (${commissionPct}% P&L mode, no Cash Book)` : willDeduct ? ' (deducted from Cash Book)' : ''}`
    );
    return invId;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueInvOffline();
      return invId;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInvestment(
  actor: ActorContext,
  id: string,
  updates: {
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
  }
): Promise<void> {
  assertPortalWritable('Update Investment');
  const path = `investments/${id}`;
  const cleanCompanies = Array.from(new Set(updates.companies.map((c) => clampText(c.toUpperCase(), 60)).filter(Boolean))).slice(0, 20);
  const cleanCusts = Array.from(new Set(updates.selectedCustCodes.map((c) => clampText(c, 40)).filter(Boolean))).slice(0, 100);
  const cleanAreas = Array.from(new Set(updates.selectedAreas.map((a) => clampText(a, 80)).filter(Boolean))).slice(0, 50);
  const cleanProds = updates.allItems
    ? []
    : Array.from(new Set(updates.selectedProdCodes.map((p) => clampText(p, 40)).filter(Boolean))).slice(0, 150);
  const rawPct = Number(updates.commissionPct) || 0;
  const commissionPct = rawPct > 0 ? Math.min(100, Math.max(0, Number(rawPct.toFixed(2)))) : 0;

  const enqueueInvUpdateOffline = async () => {
    await enqueueOfflineAction({
      kind: 'update_investment',
      dedupeKey: `inv_upd_${id}`,
      payload: {
        investmentId: id,
        referenceType: updates.referenceType,
        referenceName: clampText(updates.referenceName, 140),
        companies: cleanCompanies,
        investedAmount: Math.max(0, Number(updates.investedAmount) || 0),
        commissionPct,
        targetAmount: Math.max(0, Number(updates.targetAmount) || 0),
        investmentDate: clampText(updates.investmentDate, 20),
        periodLabel: clampText(updates.periodLabel, 40),
        selectedCustCodes: cleanCusts,
        selectedAreas: cleanAreas,
        allItems: Boolean(updates.allItems),
        selectedProdCodes: cleanProds,
        status: updates.status,
        notes: updates.notes?.trim() ? clampText(updates.notes, 300) : undefined,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueInvUpdateOffline();
    return;
  }

  if (isStaffServerSession()) {
    const updPayload: Record<string, unknown> = {
      referenceType: updates.referenceType,
      referenceName: clampText(updates.referenceName, 140),
      companies: cleanCompanies,
      investedAmount: Math.max(0, Number(updates.investedAmount) || 0),
      targetAmount: Math.max(0, Number(updates.targetAmount) || 0),
      investmentDate: clampText(updates.investmentDate, 20),
      periodLabel: clampText(updates.periodLabel, 40),
      selectedCustCodes: cleanCusts,
      selectedAreas: cleanAreas,
      allItems: Boolean(updates.allItems),
      selectedProdCodes: cleanProds,
      status: updates.status,
      commissionPct,
    };
    if (updates.notes?.trim()) updPayload.notes = clampText(updates.notes, 300);
    try {
      await queueStaffServerMutation({
        collection: 'investments',
        docId: id,
        op: 'update',
        data: updPayload,
      });
    } catch (error) {
      if (isLikelyOfflineError(error)) {
        await enqueueInvUpdateOffline();
        return;
      }
      throw error;
    }
    return;
  }

  try {
    await updateDoc(doc(db, 'investments', id), {
      referenceType: updates.referenceType,
      referenceName: clampText(updates.referenceName, 140),
      companies: cleanCompanies,
      investedAmount: Math.max(0, Number(updates.investedAmount) || 0),
      commissionPct,
      targetAmount: Math.max(0, Number(updates.targetAmount) || 0),
      investmentDate: clampText(updates.investmentDate, 20),
      periodLabel: clampText(updates.periodLabel, 40),
      selectedCustCodes: cleanCusts,
      selectedAreas: cleanAreas,
      allItems: Boolean(updates.allItems),
      selectedProdCodes: cleanProds,
      status: updates.status,
      ...(updates.notes?.trim() ? { notes: clampText(updates.notes, 300) } : {}),
      updatedAt: serverTimestamp(),
    });
    await logAudit(actor, 'UPDATE_INVESTMENT', 'Investments', id, `Updated investment for ${updates.referenceName}`);
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueInvUpdateOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInvestment(actor: ActorContext, inv: Investment): Promise<void> {
  assertPortalWritable('Delete Investment');
  const path = `investments/${inv.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'investments', inv.id));
    if (inv.cashBookEntryId) {
      batch.delete(doc(db, 'cashBook', inv.cashBookEntryId));
    }
    await batch.commit();
    await logAudit(
      actor,
      'DELETE_INVESTMENT',
      'Investments',
      inv.id,
      `Deleted ${inv.referenceType} investment for ${inv.referenceName}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCashBookEntry(
  actor: ActorContext,
  input: {
    clientDocId?: string;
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
    linkedInvoiceId?: string;
    accountOn?: AccountOnMode;
    originalPartyId?: string;
    originalPartyCode?: string;
    originalPartyName?: string;
    settlementPartyId?: string;
    settlementPartyCode?: string;
    settlementPartyName?: string;
    notes?: string;
  }
): Promise<string> {
  assertPortalWritable('Cash Book Entry');
  const id = input.clientDocId ? safeDocKey(input.clientDocId) : makeDocId('cb');
  const path = `cashBook/${id}`;
  const amount = Math.max(0.01, Number(input.amount) || 0);
  const entryDate = clampText(input.entryDate, 20) || new Date().toISOString().slice(0, 10);
  const effectiveAccountOn: AccountOnMode | undefined = input.accountOn
    ? input.accountOn === 'fake' && input.settlementPartyName?.trim()
      ? 'fake'
      : 'normal'
    : undefined;
  const effectivePaymentMethod: PaymentMethod | undefined =
    input.paymentMethod === 'bank' ? 'bank' : input.paymentMethod === 'cash' ? 'cash' : undefined;
  const cleanBankId = effectivePaymentMethod === 'bank' && input.bankId?.trim() ? safeDocKey(input.bankId) : undefined;
  const cleanBankName = effectivePaymentMethod === 'bank' && input.bankName?.trim() ? clampText(input.bankName, 140) : undefined;
  const cleanChequeOrRefNo = input.chequeOrRefNo?.trim() ? clampText(input.chequeOrRefNo, 80) : undefined;

  const enqueueCbOffline = () =>
    enqueueOfflineAction({
      kind: 'create_cashbook_entry',
      dedupeKey: id,
      payload: {
        clientDocId: id,
        entryDate,
        type: input.type,
        category: input.category,
        partyName: clampText(input.partyName, 140),
        company: input.company?.trim() ? clampText(input.company, 60) : undefined,
        amount,
        paymentMethod: effectivePaymentMethod,
        bankId: cleanBankId,
        bankName: cleanBankName,
        chequeOrRefNo: cleanChequeOrRefNo,
        linkedInvoiceId: input.linkedInvoiceId?.trim() ? safeDocKey(input.linkedInvoiceId) : undefined,
        accountOn: effectiveAccountOn,
        originalPartyId: input.originalPartyId?.trim() ? safeDocKey(input.originalPartyId) : undefined,
        originalPartyCode: input.originalPartyCode?.trim() ? clampText(input.originalPartyCode, 40) : undefined,
        originalPartyName: input.originalPartyName?.trim() ? clampText(input.originalPartyName, 140) : undefined,
        settlementPartyId: input.settlementPartyId?.trim() ? safeDocKey(input.settlementPartyId) : undefined,
        settlementPartyCode: input.settlementPartyCode?.trim() ? clampText(input.settlementPartyCode, 40) : undefined,
        settlementPartyName: input.settlementPartyName?.trim() ? clampText(input.settlementPartyName, 140) : undefined,
        notes: input.notes?.trim() ? clampText(input.notes, 300) : undefined,
      },
    });

  if (shouldQueueOfflineLocally()) {
    await enqueueCbOffline();
    return id;
  }

  try {
    const ref = doc(db, 'cashBook', id);
    if (input.clientDocId) {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        return id;
      }
    }

    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      entryDate,
      type: input.type,
      category: input.category,
      partyName: clampText(input.partyName, 140),
      amount,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.company?.trim()) payload.company = clampText(input.company, 60);
    if (effectivePaymentMethod) payload.paymentMethod = effectivePaymentMethod;
    if (cleanBankId) payload.bankId = cleanBankId;
    if (cleanBankName) payload.bankName = cleanBankName;
    if (cleanChequeOrRefNo) payload.chequeOrRefNo = cleanChequeOrRefNo;
    if (input.linkedInvoiceId?.trim()) payload.linkedInvoiceId = safeDocKey(input.linkedInvoiceId);
    if (effectiveAccountOn) payload.accountOn = effectiveAccountOn;
    if (input.originalPartyId?.trim()) payload.originalPartyId = safeDocKey(input.originalPartyId);
    if (input.originalPartyCode?.trim()) payload.originalPartyCode = clampText(input.originalPartyCode, 40);
    if (input.originalPartyName?.trim()) payload.originalPartyName = clampText(input.originalPartyName, 140);
    if (input.settlementPartyId?.trim()) payload.settlementPartyId = safeDocKey(input.settlementPartyId);
    if (input.settlementPartyCode?.trim()) payload.settlementPartyCode = clampText(input.settlementPartyCode, 40);
    if (input.settlementPartyName?.trim()) payload.settlementPartyName = clampText(input.settlementPartyName, 140);
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 300);

    await setDoc(ref, payload);
    const modeTag =
      effectivePaymentMethod === 'bank'
        ? ` [BANK: ${cleanBankName || cleanBankId || 'Account'}${cleanChequeOrRefNo ? ` · Ref ${cleanChequeOrRefNo}` : ''}]`
        : effectivePaymentMethod === 'cash'
        ? ' [CASH]'
        : '';
    await logAudit(
      actor,
      input.type === 'in' ? 'CASH_BOOK_IN' : 'CASH_BOOK_OUT',
      input.type === 'out' ? 'Payment Out' : 'Cash Book',
      id,
      `${input.type === 'in' ? 'Cash In' : 'Payment Out'} Rs. ${amount} · ${input.category} (${input.partyName})${modeTag}`
    );
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueCbOffline();
      return id;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCashBookEntry(actor: ActorContext, entry: CashBookEntry): Promise<void> {
  assertPortalWritable('Delete Cash Entry');
  const path = `cashBook/${entry.id}`;
  try {
    await deleteDoc(doc(db, 'cashBook', entry.id));
    await logAudit(actor, 'DELETE_CASH_ENTRY', 'Cash Book', entry.id, `Deleted cash book entry for ${entry.partyName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchDailyCashClosings(): Promise<DailyCashClosing[]> {
  const path = 'dailyCashClosings';
  try {
    const q = query(collection(db, 'dailyCashClosings'), where('orgId', '==', ORG_ID), limit(366));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DailyCashClosing, 'id'>) }))
      .sort((a, b) => (b.closingDate || '').localeCompare(a.closingDate || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveDailyCashClosing(
  actor: ActorContext,
  input: {
    closingDate: string;
    openingCash: number;
    cashIn: number;
    cashOut: number;
    expectedClosingCash: number;
    countedCash: number;
    variance: number;
    denominations: string;
    notes?: string;
  }
): Promise<string> {
  assertPortalWritable('Daily Cash Closing');
  const closingDate = clampText(input.closingDate, 10);
  const id = `close_${closingDate.replace(/[^0-9]/g, '_')}`;
  const path = `dailyCashClosings/${id}`;
  try {
    const ref = doc(db, 'dailyCashClosings', id);
    const snap = await getDoc(ref);
    const cleanPayload: Record<string, unknown> = {
      orgId: ORG_ID,
      closingDate,
      openingCash: Number(input.openingCash) || 0,
      cashIn: Math.max(0, Number(input.cashIn) || 0),
      cashOut: Math.max(0, Number(input.cashOut) || 0),
      expectedClosingCash: Number(input.expectedClosingCash) || 0,
      countedCash: Math.max(0, Number(input.countedCash) || 0),
      variance: Number(input.variance) || 0,
      denominations: clampText(input.denominations, 300) || '{}',
      status: 'closed',
      closedBy: actor.uid,
      closedByName: clampText(actor.displayName, 100) || 'Manager',
      closedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.notes?.trim()) {
      cleanPayload.notes = clampText(input.notes.trim(), 300);
    }
    if (snap.exists()) {
      await updateDoc(ref, cleanPayload);
    } else {
      await setDoc(ref, cleanPayload);
    }
    await logAudit(
      actor,
      'CLOSE_DAILY_CASH',
      'Cash Book',
      id,
      `Closed cash for ${closingDate} (Counted ${input.countedCash}, Expected ${input.expectedClosingCash}, Diff ${input.variance})`
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function reopenDailyCashClosing(
  actor: ActorContext,
  closing: DailyCashClosing,
  reason?: string
): Promise<void> {
  assertPortalWritable('Reopen Cash Closing');
  const path = `dailyCashClosings/${closing.id}`;
  try {
    const ref = doc(db, 'dailyCashClosings', closing.id);
    const updatePayload: Record<string, unknown> = {
      status: 'reopened',
      reopenedBy: actor.uid,
      reopenedByName: clampText(actor.displayName, 100) || 'Manager',
      reopenedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (reason?.trim()) {
      updatePayload.notes = clampText(reason.trim(), 300);
    }
    await updateDoc(ref, updatePayload);
    await logAudit(
      actor,
      'REOPEN_DAILY_CASH',
      'Cash Book',
      closing.id,
      `Reopened daily cash closing for ${closing.closingDate}${reason?.trim() ? ` — ${reason.trim()}` : ''}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Company Bank Accounts (Payment Out bank selection & Bank Ledgers)
// ---------------------------------------------------------------------------
export async function fetchBanks(): Promise<BankAccount[]> {
  const path = 'banks';
  try {
    const q = query(collection(db, 'banks'), where('orgId', '==', ORG_ID), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BankAccount, 'id'>) }))
      .sort((a, b) => a.bankName.localeCompare(b.bankName) || a.accountTitle.localeCompare(b.accountTitle));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveBank(
  actor: ActorContext,
  input: {
    id?: string;
    bankName: string;
    accountTitle: string;
    accountNumber: string;
    branchName?: string;
    iban?: string;
    openingBalance: number;
    status: 'active' | 'inactive';
    notes?: string;
  }
): Promise<string> {
  assertPortalWritable('Save Bank');
  const id = input.id ? safeDocKey(input.id) : makeDocId('bank');
  const isUpdate = Boolean(input.id);
  const path = `banks/${id}`;
  const cleanBankName = clampText(input.bankName, 100);
  const cleanTitle = clampText(input.accountTitle, 120);
  const cleanAccountNo = clampText(input.accountNumber, 60);
  const cleanOpening = Number.isFinite(Number(input.openingBalance)) ? Number(input.openingBalance) : 0;

  if (!cleanBankName || !cleanTitle || !cleanAccountNo) {
    throw new Error('Bank name, account title, and account number are required.');
  }

  try {
    const ref = doc(db, 'banks', id);
    const data: Record<string, unknown> = {
      orgId: ORG_ID,
      bankName: cleanBankName,
      accountTitle: cleanTitle,
      accountNumber: cleanAccountNo,
      openingBalance: cleanOpening,
      status: input.status,
      updatedAt: serverTimestamp(),
    };
    if (input.branchName?.trim()) data.branchName = clampText(input.branchName, 100);
    else if (isUpdate) data.branchName = deleteField();

    if (input.iban?.trim()) data.iban = clampText(input.iban, 50);
    else if (isUpdate) data.iban = deleteField();

    if (input.notes?.trim()) data.notes = clampText(input.notes, 300);
    else if (isUpdate) data.notes = deleteField();

    if (isUpdate) {
      await updateDoc(ref, {
        bankName: data.bankName,
        accountTitle: data.accountTitle,
        accountNumber: data.accountNumber,
        branchName: data.branchName,
        iban: data.iban,
        openingBalance: data.openingBalance,
        status: data.status,
        notes: data.notes,
        updatedAt: serverTimestamp(),
      });
      await logAudit(actor, 'UPDATE_BANK', 'Banks', id, `Updated bank ${cleanBankName} — ${cleanTitle}`);
    } else {
      await setDoc(ref, {
        ...data,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await logAudit(actor, 'CREATE_BANK', 'Banks', id, `Added bank ${cleanBankName} — ${cleanTitle} (${cleanAccountNo})`);
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteBank(actor: ActorContext, bank: BankAccount): Promise<void> {
  assertPortalWritable('Delete Bank');
  const path = `banks/${bank.id}`;
  try {
    await deleteDoc(doc(db, 'banks', bank.id));
    await logAudit(actor, 'DELETE_BANK', 'Banks', bank.id, `Deleted bank ${bank.bankName} — ${bank.accountTitle}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Medical Sales Reps (MR), Monthly Item/Value Targets & 5 PM Daily Dispatch
// ---------------------------------------------------------------------------
export async function fetchSalesReps(): Promise<SalesRep[]> {
  const path = 'salesReps';
  try {
    const q = query(collection(db, 'salesReps'), where('orgId', '==', ORG_ID), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SalesRep, 'id'>) }))
      .sort((a, b) => a.repName.localeCompare(b.repName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSalesRep(
  actor: ActorContext,
  input: {
    id?: string;
    presetId?: string;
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
  }
): Promise<string> {
  assertPortalWritable('saveSalesRep');
  const id = input.id ? safeDocKey(input.id) : input.presetId ? safeDocKey(input.presetId) : makeDocId('mr');
  let isUpdate = Boolean(input.id);
  const path = `salesReps/${id}`;
  const cleanCompanies = Array.from(new Set(input.companies.map((c) => clampText(c.toUpperCase(), 60)).filter(Boolean))).slice(0, 20);
  const cleanAreas = Array.from(new Set(input.areas.map((a) => clampText(a, 80)).filter(Boolean))).slice(0, 50);
  const cleanAssignedGroups = Array.from(
    new Set((input.assignedGroups || []).map((g) => clampText(g.toUpperCase(), 100)).filter(Boolean))
  ).slice(0, 30);
  const cleanProds =
    input.allItems && cleanAssignedGroups.length === 0
      ? []
      : Array.from(new Set(input.selectedProdCodes.map((p) => clampText(p, 40)).filter(Boolean))).slice(0, 150);

  const cleanSchedule = input.weeklySchedule ? sanitizeWeeklySchedule(input.weeklySchedule) : undefined;
  const baseNoTs: Record<string, unknown> = {
    repCode: clampText(input.repCode.toUpperCase(), 40) || `MR-${Date.now().toString().slice(-4)}`,
    repName: clampText(input.repName, 120),
    email: clampText(input.email.toLowerCase(), 160),
    companies: cleanCompanies,
    areas: cleanAreas,
    assignedGroups: cleanAssignedGroups,
    allItems: Boolean(input.allItems),
    selectedProdCodes: cleanProds,
    dailyEmailTime: clampText(input.dailyEmailTime, 10) || '17:00',
    autoEmailEnabled: Boolean(input.autoEmailEnabled),
    status: input.status,
  };
  if (input.phone?.trim()) baseNoTs.phone = clampText(input.phone, 40);
  if (input.productGroupName?.trim()) baseNoTs.productGroupName = clampText(input.productGroupName, 100);
  if (cleanSchedule) {
    baseNoTs.weeklySchedule = cleanSchedule;
  }
  if (typeof input.homeLat === 'number' && Number.isFinite(input.homeLat)) {
    baseNoTs.homeLat = Number(input.homeLat.toFixed(6));
  }
  if (typeof input.homeLng === 'number' && Number.isFinite(input.homeLng)) {
    baseNoTs.homeLng = Number(input.homeLng.toFixed(6));
  }
  if (typeof input.homeRadiusMeters === 'number' && Number.isFinite(input.homeRadiusMeters)) {
    baseNoTs.homeRadiusMeters = Math.min(5000, Math.max(30, Math.round(input.homeRadiusMeters)));
  }
  if (input.homeLabel?.trim()) baseNoTs.homeLabel = clampText(input.homeLabel, 120);

  const enqueueRepOffline = async () => {
    await enqueueOfflineAction({
      kind: 'save_sales_rep',
      dedupeKey: `rep_${id}`,
      payload: {
        clientDocId: id,
        isUpdate,
        repCode: baseNoTs.repCode as string,
        repName: baseNoTs.repName as string,
        email: baseNoTs.email as string,
        phone: baseNoTs.phone as string | undefined,
        companies: cleanCompanies,
        areas: cleanAreas,
        productGroupName: baseNoTs.productGroupName as string | undefined,
        assignedGroups: cleanAssignedGroups,
        allItems: Boolean(input.allItems),
        selectedProdCodes: cleanProds,
        dailyEmailTime: baseNoTs.dailyEmailTime as string,
        autoEmailEnabled: Boolean(input.autoEmailEnabled),
        weeklySchedule: cleanSchedule,
        homeLat: baseNoTs.homeLat as number | undefined,
        homeLng: baseNoTs.homeLng as number | undefined,
        homeRadiusMeters: baseNoTs.homeRadiusMeters as number | undefined,
        homeLabel: baseNoTs.homeLabel as string | undefined,
        status: input.status,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueRepOffline();
    return id;
  }

  if (isStaffServerSession()) {
    try {
      await queueStaffServerMutation({
        collection: 'salesReps',
        docId: id,
        op: isUpdate ? 'update' : 'set',
        data: isUpdate
          ? { ...baseNoTs, id }
          : { ...baseNoTs, id, orgId: ORG_ID, createdBy: actor.uid },
      });
    } catch (error) {
      if (isLikelyOfflineError(error)) {
        await enqueueRepOffline();
        return id;
      }
      throw error;
    }
    return id;
  }

  try {
    if (!isUpdate && input.presetId) {
      const snap = await getDoc(doc(db, 'salesReps', id));
      if (snap.exists()) isUpdate = true;
    }

    const base: Record<string, unknown> = {
      ...baseNoTs,
      updatedAt: serverTimestamp(),
    };

    if (isUpdate) {
      await updateDoc(doc(db, 'salesReps', id), base);
      await logAudit(actor, 'UPDATE_SALES_REP', 'MR Targets', id, `Updated MR ${base.repName} (${cleanCompanies.join(', ')})`);
    } else {
      await setDoc(doc(db, 'salesReps', id), {
        ...base,
        orgId: ORG_ID,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await logAudit(actor, 'CREATE_SALES_REP', 'MR Targets', id, `Created MR ${base.repName} (${cleanCompanies.join(', ')})`);
    }
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueRepOffline();
      return id;
    }
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export const WEEK_DAYS_LIST: { key: WeekDayKey; short: string; label: string }[] = [
  { key: 'mon', short: 'Mon', label: 'Monday (Peer)' },
  { key: 'tue', short: 'Tue', label: 'Tuesday (Mangal)' },
  { key: 'wed', short: 'Wed', label: 'Wednesday (Budh)' },
  { key: 'thu', short: 'Thu', label: 'Thursday (Jumerat)' },
  { key: 'fri', short: 'Fri', label: 'Friday (Jumma)' },
  { key: 'sat', short: 'Sat', label: 'Saturday (Hafta)' },
  { key: 'sun', short: 'Sun', label: 'Sunday (Itwar)' },
];

export function sanitizeWeeklySchedule(schedule?: WeeklySchedule): WeeklySchedule {
  const out: WeeklySchedule = {};
  if (!schedule) return out;
  for (const d of WEEK_DAYS_LIST) {
    const val = clampText(schedule[d.key], 80);
    if (val) {
      out[d.key] = val;
    }
  }
  return out;
}

export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekdayKeyForDate(dateStr: string): WeekDayKey {
  const parts = dateStr.split('-').map((p) => Number(p));
  const dt =
    parts.length === 3 && !parts.some(Number.isNaN)
      ? new Date(parts[0], parts[1] - 1, parts[2])
      : new Date();
  const map: WeekDayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  return map[dt.getDay()] || 'mon';
}

export function getScheduledAreaForDate(rep: SalesRep | null | undefined, dateStr: string): string {
  if (!rep?.weeklySchedule) return '';
  const dayKey = getWeekdayKeyForDate(dateStr);
  return clampText(rep.weeklySchedule[dayKey], 80);
}

export async function updateSalesRepWeeklySchedule(
  actor: ActorContext,
  rep: SalesRep,
  weeklySchedule: WeeklySchedule
): Promise<void> {
  assertPortalWritable('updateSalesRepWeeklySchedule');
  const path = `salesReps/${rep.id}`;
  const cleanSchedule = sanitizeWeeklySchedule(weeklySchedule);
  if (isStaffServerSession()) {
    await queueStaffServerMutation({
      collection: 'salesReps',
      docId: rep.id,
      op: 'update',
      data: { weeklySchedule: cleanSchedule },
    });
    return;
  }
  try {
    await updateDoc(doc(db, 'salesReps', rep.id), {
      weeklySchedule: cleanSchedule,
      updatedAt: serverTimestamp(),
    });
    const summary = WEEK_DAYS_LIST.filter((d) => cleanSchedule[d.key])
      .map((d) => `${d.short}:${cleanSchedule[d.key]}`)
      .join(', ');
    await logAudit(
      actor,
      'UPDATE_REP_TOUR_PLAN',
      'Field Tracking',
      rep.id,
      `Updated weekly tour plan for ${rep.repName}${summary ? ` (${summary})` : ''}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSalesRepHomeFence(
  actor: ActorContext,
  rep: SalesRep,
  fence: { homeLat: number; homeLng: number; homeRadiusMeters: number; homeLabel?: string }
): Promise<void> {
  assertPortalWritable('updateSalesRepHomeFence');
  const path = `salesReps/${rep.id}`;
  const lat = Math.max(-90, Math.min(90, Number(fence.homeLat.toFixed(6))));
  const lng = Math.max(-180, Math.min(180, Number(fence.homeLng.toFixed(6))));
  const radius = Math.min(5000, Math.max(30, Math.round(fence.homeRadiusMeters || 150)));
  const fencePayload: Record<string, unknown> = {
    homeLat: lat,
    homeLng: lng,
    homeRadiusMeters: radius,
  };
  if (fence.homeLabel?.trim()) {
    fencePayload.homeLabel = clampText(fence.homeLabel, 120);
  }

  if (isStaffServerSession()) {
    await queueStaffServerMutation({
      collection: 'salesReps',
      docId: rep.id,
      op: 'update',
      data: fencePayload,
    });
    return;
  }

  try {
    const payload: Record<string, unknown> = {
      ...fencePayload,
      updatedAt: serverTimestamp(),
    };
    await updateDoc(doc(db, 'salesReps', rep.id), payload);
    await logAudit(
      actor,
      'SET_REP_HOME_FENCE',
      'Field Tracking',
      rep.id,
      `Set home geofence for ${rep.repName} (${lat}, ${lng} · ${radius}m)`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markRepEmailDispatched(
  actor: ActorContext,
  rep: SalesRep,
  dateKey: string
): Promise<void> {
  const path = `salesReps/${rep.id}`;
  try {
    await updateDoc(doc(db, 'salesReps', rep.id), {
      lastEmailSentDate: clampText(dateKey, 20),
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      actor,
      'DISPATCH_MR_DAILY_REPORT',
      'MR Targets',
      rep.id,
      `Marked 5 PM daily report sent for ${rep.repName} (${rep.email || 'no email'}) on ${dateKey}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSalesRep(actor: ActorContext, id: string, repName: string): Promise<void> {
  assertPortalWritable('deleteSalesRep');
  const path = `salesReps/${id}`;
  try {
    await deleteDoc(doc(db, 'salesReps', id));
    await logAudit(actor, 'DELETE_SALES_REP', 'MR Targets', id, `Deleted MR ${repName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSalesRepTargets(): Promise<SalesRepTarget[]> {
  const path = 'salesRepTargets';
  try {
    const q = query(collection(db, 'salesRepTargets'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SalesRepTarget, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSalesRepTarget(
  actor: ActorContext,
  input: {
    id?: string;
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
  }
): Promise<string> {
  assertPortalWritable('saveSalesRepTarget');
  const cleanCompanies = Array.from(new Set(input.companies.map((c) => clampText(c.toUpperCase(), 60)).filter(Boolean))).slice(0, 20);
  const cleanAreas = Array.from(new Set(input.areas.map((a) => clampText(a, 80)).filter(Boolean))).slice(0, 50);
  const id = input.id
    ? safeDocKey(input.id)
    : safeDocKey(`mrt_${input.repId}_${input.monthKey}`);
  const path = `salesRepTargets/${id}`;

  const cleanItems = input.itemTargets.slice(0, 150).map((it) => ({
    prodCode: clampText(it.prodCode, 40),
    prodName: clampText(it.prodName, 140),
    company: clampText((it.company || '').toUpperCase(), 60),
    targetPacks: Math.max(0, Number(it.targetPacks) || 0),
    targetValuePkr: Math.max(0, Number(it.targetValuePkr) || 0),
  }));

  const enqueueRepTargetOffline = () =>
    enqueueOfflineAction({
      kind: 'save_rep_target',
      dedupeKey: `rep_tgt_${id}`,
      payload: {
        clientDocId: id,
        repId: safeDocKey(input.repId),
        repName: clampText(input.repName, 120),
        monthKey: clampText(input.monthKey, 10),
        companies: cleanCompanies,
        areas: cleanAreas,
        targetMode: input.targetMode,
        valueTargetPkr: Math.max(0, Number(input.valueTargetPkr) || 0),
        itemTargets: cleanItems,
        notes: input.notes?.trim() ? clampText(input.notes, 300) : undefined,
        baseUpdatedAt: input.baseUpdatedAt || new Date().toISOString(),
      },
    });

  if (shouldQueueOfflineLocally()) {
    await enqueueRepTargetOffline();
    return id;
  }

  if (isStaffServerSession()) {
    const staffPayload: Record<string, unknown> = {
      id,
      orgId: ORG_ID,
      repId: safeDocKey(input.repId),
      repName: clampText(input.repName, 120),
      monthKey: clampText(input.monthKey, 10),
      companies: cleanCompanies,
      areas: cleanAreas,
      targetMode: input.targetMode,
      valueTargetPkr: Math.max(0, Number(input.valueTargetPkr) || 0),
      itemTargets: cleanItems,
      updatedBy: actor.uid,
    };
    if (input.notes?.trim()) staffPayload.notes = clampText(input.notes, 300);
    await queueStaffServerMutation({
      collection: 'salesRepTargets',
      docId: id,
      op: 'set',
      data: staffPayload,
    });
    return id;
  }

  try {
    const ref = doc(db, 'salesRepTargets', id);
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      repId: safeDocKey(input.repId),
      repName: clampText(input.repName, 120),
      monthKey: clampText(input.monthKey, 10),
      companies: cleanCompanies,
      areas: cleanAreas,
      targetMode: input.targetMode,
      valueTargetPkr: Math.max(0, Number(input.valueTargetPkr) || 0),
      itemTargets: cleanItems,
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 300);

    const existing = await getDoc(ref);
    if (existing.exists()) {
      const existingData = existing.data() as { updatedAt?: { toDate?: () => Date }; updatedBy?: string };
      const serverUpdatedMs =
        existingData.updatedAt && typeof existingData.updatedAt.toDate === 'function'
          ? existingData.updatedAt.toDate().getTime()
          : 0;
      const baseMs = input.baseUpdatedAt ? Date.parse(input.baseUpdatedAt) : 0;
      if (baseMs > 0 && serverUpdatedMs > baseMs && existingData.updatedBy && existingData.updatedBy !== actor.uid) {
        updateSyncHealth({
          addConflict: {
            collection: 'salesRepTargets',
            docId: id,
            label: `${input.repName} (${input.monthKey})`,
            resolution: 'Newer cloud MR target found during sync; kept cloud record to avoid overwrite.',
          },
        });
        return id;
      }
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, payload);
    }

    await logAudit(
      actor,
      'SAVE_MR_TARGET',
      'MR Targets',
      id,
      `Set ${input.monthKey} target for MR ${input.repName} (${cleanItems.length} items, Value Rs. ${payload.valueTargetPkr})`
    );
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueRepTargetOffline();
      return id;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSalesRepTarget(actor: ActorContext, id: string, repName: string): Promise<void> {
  assertPortalWritable('deleteSalesRepTarget');
  const path = `salesRepTargets/${id}`;
  try {
    await deleteDoc(doc(db, 'salesRepTargets', id));
    await logAudit(actor, 'DELETE_MR_TARGET', 'MR Targets', id, `Removed MR target for ${repName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Mobile Booker Orders & 1-Click Invoice Conversion
// ---------------------------------------------------------------------------
export async function fetchBookerOrders(): Promise<BookerOrder[]> {
  const path = 'bookerOrders';
  try {
    const q = query(collection(db, 'bookerOrders'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BookerOrder, 'id'>) }))
      .sort((a, b) => (b.orderDate || '').localeCompare(a.orderDate || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createBookerOrder(
  actor: ActorContext,
  input: {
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
  }
): Promise<string> {
  assertPortalWritable('Booker Order');
  const id = input.clientDocId ? safeDocKey(input.clientDocId) : makeDocId('bk');
  const orderNumber = `BK-${Date.now().toString().slice(-6)}`;
  const path = `bookerOrders/${id}`;
  const effectiveMode: AccountOnMode =
    input.accountOn === 'fake' && input.settlementPartyName?.trim() ? 'fake' : 'normal';

  const cleanCompanies = Array.from(new Set(input.companies.map((c) => clampText(c.toUpperCase(), 60)).filter(Boolean))).slice(0, 20);
  const cleanItems = input.items.slice(0, 80).map((it) => {
    const qty = Math.max(1, Number(it.qty) || 1);
    const bonus = Math.max(0, Number(it.bonus) || 0);
    const tpRate = Math.max(0, Number(it.tpRate) || 0);
    const mrp = Number(it.mrp) > 0 ? Number(it.mrp) : calcMrpFromTp(tpRate);
    return {
      prodCode: clampText(it.prodCode, 40),
      prodName: clampText(it.prodName, 140),
      company: clampText((it.company || 'LISKO').toUpperCase(), 60),
      mrp,
      tpRate,
      qty,
      bonus,
      lineTotalTp: Number((qty * tpRate).toFixed(2)),
    };
  });

  const totalPacks = cleanItems.reduce((s, it) => s + it.qty, 0);
  const totalBonus = cleanItems.reduce((s, it) => s + it.bonus, 0);
  const totalTpValue = Number(cleanItems.reduce((s, it) => s + it.lineTotalTp, 0).toFixed(2));

  if (shouldQueueOfflineLocally()) {
    await enqueueOfflineAction({
      kind: 'booker_order',
      dedupeKey: id,
      payload: {
        clientDocId: id,
        repId: input.repId,
        custCode: clampText(input.custCode, 40),
        custName: clampText(input.custName, 140),
        partyAddress: input.partyAddress,
        companies: cleanCompanies.length > 0 ? cleanCompanies : ['LISKO'],
        orderDate: clampText(input.orderDate, 20) || new Date().toISOString().slice(0, 10),
        items: cleanItems,
        notes: input.notes,
        accountOn: effectiveMode,
        settlementPartyId: effectiveMode === 'fake' ? input.settlementPartyId : undefined,
        settlementPartyCode: effectiveMode === 'fake' ? input.settlementPartyCode : undefined,
        settlementPartyName: effectiveMode === 'fake' ? input.settlementPartyName : undefined,
        gpsLat: input.gpsLat,
        gpsLng: input.gpsLng,
        gpsAccuracyMeters: input.gpsAccuracyMeters,
        gpsCapturedAt: input.gpsCapturedAt,
        gpsSource: input.gpsSource,
      },
    });
    return id;
  }

  if (isStaffServerSession()) {
    const staffOrder: Record<string, unknown> = {
      id,
      orgId: ORG_ID,
      orderNumber,
      bookerUid: actor.uid,
      bookerName: clampText(actor.displayName, 100) || 'Booker',
      custCode: clampText(input.custCode, 40),
      custName: clampText(input.custName, 140),
      companies: cleanCompanies.length > 0 ? cleanCompanies : ['LISKO'],
      orderDate: clampText(input.orderDate, 20) || new Date().toISOString().slice(0, 10),
      items: cleanItems,
      totalPacks,
      totalBonus,
      totalTpValue,
      status: 'submitted' as BookerOrderStatus,
      accountOn: effectiveMode,
    };
    if (input.repId?.trim()) staffOrder.repId = safeDocKey(input.repId);
    if (input.partyAddress?.trim()) staffOrder.partyAddress = clampText(input.partyAddress, 240);
    if (input.notes?.trim()) staffOrder.notes = clampText(input.notes, 300);
    if (effectiveMode === 'fake') {
      staffOrder.settlementPartyName = clampText(input.settlementPartyName, 140);
      if (input.settlementPartyId?.trim()) staffOrder.settlementPartyId = safeDocKey(input.settlementPartyId);
      if (input.settlementPartyCode?.trim()) staffOrder.settlementPartyCode = clampText(input.settlementPartyCode, 40);
    }
    if (typeof input.gpsLat === 'number' && Number.isFinite(input.gpsLat)) {
      staffOrder.gpsLat = Number(input.gpsLat.toFixed(6));
    }
    if (typeof input.gpsLng === 'number' && Number.isFinite(input.gpsLng)) {
      staffOrder.gpsLng = Number(input.gpsLng.toFixed(6));
    }
    if (typeof input.gpsAccuracyMeters === 'number' && Number.isFinite(input.gpsAccuracyMeters)) {
      staffOrder.gpsAccuracyMeters = Math.max(0, Math.round(input.gpsAccuracyMeters));
    }
    if (input.gpsCapturedAt) staffOrder.gpsCapturedAt = clampText(input.gpsCapturedAt, 40);
    if (input.gpsSource) staffOrder.gpsSource = input.gpsSource;
    await queueStaffServerMutation({
      collection: 'bookerOrders',
      docId: id,
      op: 'set',
      data: staffOrder,
    });
    return id;
  }

  try {
    const ref = doc(db, 'bookerOrders', id);
    if (input.clientDocId) {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        return id;
      }
    }

    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      orderNumber,
      bookerUid: actor.uid,
      bookerName: clampText(actor.displayName, 100) || 'Booker',
      custCode: clampText(input.custCode, 40),
      custName: clampText(input.custName, 140),
      companies: cleanCompanies.length > 0 ? cleanCompanies : ['LISKO'],
      orderDate: clampText(input.orderDate, 20) || new Date().toISOString().slice(0, 10),
      items: cleanItems,
      totalPacks,
      totalBonus,
      totalTpValue,
      status: 'submitted' as BookerOrderStatus,
      accountOn: effectiveMode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.repId?.trim()) payload.repId = safeDocKey(input.repId);
    if (input.partyAddress?.trim()) payload.partyAddress = clampText(input.partyAddress, 240);
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 300);
    if (effectiveMode === 'fake') {
      payload.settlementPartyName = clampText(input.settlementPartyName, 140);
      if (input.settlementPartyId?.trim()) payload.settlementPartyId = safeDocKey(input.settlementPartyId);
      if (input.settlementPartyCode?.trim()) payload.settlementPartyCode = clampText(input.settlementPartyCode, 40);
    }
    if (typeof input.gpsLat === 'number' && Number.isFinite(input.gpsLat)) {
      payload.gpsLat = Number(input.gpsLat.toFixed(6));
    }
    if (typeof input.gpsLng === 'number' && Number.isFinite(input.gpsLng)) {
      payload.gpsLng = Number(input.gpsLng.toFixed(6));
    }
    if (typeof input.gpsAccuracyMeters === 'number' && Number.isFinite(input.gpsAccuracyMeters)) {
      payload.gpsAccuracyMeters = Math.max(0, Math.round(input.gpsAccuracyMeters));
    }
    if (input.gpsCapturedAt) payload.gpsCapturedAt = clampText(input.gpsCapturedAt, 40);
    if (input.gpsSource) payload.gpsSource = input.gpsSource;

    await setDoc(ref, payload);
    await logAudit(
      actor,
      'SUBMIT_BOOKER_ORDER',
      'Mobile Booker',
      id,
      `Booked ${orderNumber} for ${payload.custName} (${totalPacks}+${totalBonus} packs, TP Rs. ${totalTpValue})`
    );
    return id;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOfflineAction({
        kind: 'booker_order',
        dedupeKey: id,
        payload: {
          clientDocId: id,
          repId: input.repId,
          custCode: clampText(input.custCode, 40),
          custName: clampText(input.custName, 140),
          partyAddress: input.partyAddress,
          companies: cleanCompanies.length > 0 ? cleanCompanies : ['LISKO'],
          orderDate: clampText(input.orderDate, 20) || new Date().toISOString().slice(0, 10),
          items: cleanItems,
          notes: input.notes,
          accountOn: effectiveMode,
          settlementPartyId: effectiveMode === 'fake' ? input.settlementPartyId : undefined,
          settlementPartyCode: effectiveMode === 'fake' ? input.settlementPartyCode : undefined,
          settlementPartyName: effectiveMode === 'fake' ? input.settlementPartyName : undefined,
        },
      });
      return id;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBookerOrderStatus(
  actor: ActorContext,
  order: BookerOrder,
  status: BookerOrderStatus,
  convertedInvoiceId?: string
): Promise<void> {
  assertPortalWritable('Booker Order Update');
  const path = `bookerOrders/${order.id}`;
  const enqueueOrderStatusOffline = async () => {
    await enqueueOfflineAction({
      kind: 'update_booker_order_status',
      dedupeKey: `bk_stat_${order.id}`,
      payload: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        status,
        convertedInvoiceId,
      },
    });
  };
  if (shouldQueueOfflineLocally()) {
    await enqueueOrderStatusOffline();
    return;
  }
  if (isStaffServerSession()) {
    const upd: Record<string, unknown> = { status };
    if (convertedInvoiceId) upd.convertedInvoiceId = safeDocKey(convertedInvoiceId);
    await queueStaffServerMutation({
      collection: 'bookerOrders',
      docId: order.id,
      op: 'update',
      data: upd,
    });
    return;
  }
  try {
    const payload: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (convertedInvoiceId) payload.convertedInvoiceId = safeDocKey(convertedInvoiceId);
    await updateDoc(doc(db, 'bookerOrders', order.id), payload);
    await logAudit(actor, 'UPDATE_BOOKER_ORDER', 'Mobile Booker', order.id, `Order ${order.orderNumber} -> ${status}`);
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueOrderStatusOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function convertBookerOrderToInvoice(
  actor: ActorContext,
  order: BookerOrder,
  customers: Customer[],
  products: Product[],
  invoicePrefix: string,
  salesReps: SalesRep[] = [],
  overrideSalesmanName?: string,
  lineOverrides?: Array<{
    prodCode: string;
    batchExp?: string;
    bonus?: number;
    discountAmount?: number;
  }>
): Promise<string> {
  const matchedRep = order.repId ? salesReps.find((r) => r.id === order.repId) : undefined;
  const resolvedSalesman = (overrideSalesmanName || matchedRep?.repName || order.bookerName || '').trim();
  if (!resolvedSalesman) {
    throw new Error('Select a Salesman / MR before converting this order into an invoice.');
  }
  // Match existing customer or auto-create customer record so invoice parent FK passes
  let customer = customers.find(
    (c) =>
      (c.custCode && c.custCode === order.custCode) ||
      c.company.toLowerCase() === order.custName.toLowerCase()
  );

  if (!customer) {
    const newCustId = await saveCustomer(actor, {
      custCode: order.custCode,
      name: order.custName,
      company: order.custName,
      email: `${safeDocKey(order.custCode)}@customer.local`,
      address: order.partyAddress || '',
      custType: 'Pharmacy',
      creditLimit: 100000,
      balance: 0,
      status: 'active',
    });
    customer = {
      id: newCustId,
      orgId: ORG_ID,
      custCode: order.custCode,
      name: order.custName,
      company: order.custName,
      email: `${safeDocKey(order.custCode)}@customer.local`,
      address: order.partyAddress || '',
      custType: 'Pharmacy',
      creditLimit: 100000,
      balance: 0,
      status: 'active',
      createdBy: actor.uid,
    };
  }

  const invoiceItems: Array<{
    product: Product;
    batchExp?: string;
    quantity: number;
    bonus: number;
    cartons: number;
    packets: number;
    mrp: number;
    unitPrice: number;
    discountAmount: number;
  }> = [];

  for (let i = 0; i < order.items.length; i++) {
    const line = order.items[i];
    const override = lineOverrides?.[i] || lineOverrides?.find((o) => o.prodCode === line.prodCode);
    let prod = products.find(
      (p) => p.sku.toUpperCase() === line.prodCode.toUpperCase() || p.name.toLowerCase() === line.prodName.toLowerCase()
    );
    if (!prod) {
      const prodId = await saveProduct(actor, {
        sku: line.prodCode.toUpperCase().replace(/[^A-Z0-9\-_]/g, '-'),
        name: line.prodName,
        category: line.company || 'LISKO',
        unit: 'pack',
        costPrice: Number((line.tpRate * 0.85).toFixed(2)),
        unitPrice: line.tpRate,
        mrp: line.mrp || calcMrpFromTp(line.tpRate),
        stockQty: 0,
        reorderLevel: 10,
        status: 'active',
      });
      prod = {
        id: prodId,
        orgId: ORG_ID,
        sku: line.prodCode.toUpperCase().replace(/[^A-Z0-9\-_]/g, '-'),
        name: line.prodName,
        category: line.company || 'LISKO',
        unit: 'pack',
        costPrice: Number((line.tpRate * 0.85).toFixed(2)),
        unitPrice: line.tpRate,
        mrp: line.mrp || calcMrpFromTp(line.tpRate),
        stockQty: 0,
        reorderLevel: 10,
        status: 'active',
        createdBy: actor.uid,
      };
    }

    const finalBonus = Math.max(0, Math.round(Number(override?.bonus ?? line.bonus) || 0));
    const finalDiscount = Math.max(0, Number(override?.discountAmount ?? 0) || 0);
    const finalBatchExp = (override?.batchExp || '').trim() || undefined;

    invoiceItems.push({
      product: prod,
      batchExp: finalBatchExp,
      quantity: line.qty,
      bonus: finalBonus,
      cartons: 0,
      packets: line.qty + finalBonus,
      mrp: line.mrp,
      unitPrice: line.tpRate,
      discountAmount: finalDiscount,
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

  const orderDual =
    order.accountOn === 'fake' && order.settlementPartyName
      ? {
          accountOn: 'fake' as AccountOnMode,
          settlementPartyId: order.settlementPartyId,
          settlementPartyCode: order.settlementPartyCode,
          settlementPartyName: order.settlementPartyName,
        }
      : customer.accountOn === 'fake' && customer.settlementPartyName
      ? {
          accountOn: 'fake' as AccountOnMode,
          settlementPartyId: customer.settlementPartyId,
          settlementPartyCode: customer.settlementPartyCode,
          settlementPartyName: customer.settlementPartyName,
        }
      : undefined;

  const invoiceId = await createInvoiceWithItems(actor, {
    invoicePrefix: invoicePrefix || 'INV',
    customer,
    bookerName: order.bookerName || resolvedSalesman,
    salesmanName: resolvedSalesman,
    status: 'issued',
    issueDate: order.orderDate || today,
    dueDate: due,
    taxRate: 0,
    whtRate: resolveWhtRateForParty(
      resolveInvoiceEffectiveNtn({
        accountOn: orderDual?.accountOn,
        customerNtn: customer.ntn,
        settlementPartyName: orderDual?.settlementPartyName,
      })
    ).whtRate,
    dualAccount: orderDual,
    notes: order.notes ? `Mobile Order ${order.orderNumber}: ${order.notes}` : `Converted from Mobile Order ${order.orderNumber}`,
    items: invoiceItems,
  });

  await updateBookerOrderStatus(actor, order, 'converted', invoiceId);
  return invoiceId;
}

export async function deleteBookerOrder(actor: ActorContext, order: BookerOrder): Promise<void> {
  assertPortalWritable('Delete Booker Order');
  const path = `bookerOrders/${order.id}`;
  try {
    await deleteDoc(doc(db, 'bookerOrders', order.id));
    await logAudit(actor, 'DELETE_BOOKER_ORDER', 'Mobile Booker', order.id, `Deleted mobile order ${order.orderNumber}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface OrderMergeCcvBlocker {
  orderId: string;
  orderNumber: string;
  invoiceNumber: string;
  ccvNumber: string;
  ccvStatus: string;
}

export interface OrderMergeEligibility {
  eligible: boolean;
  reason?: string;
  custCode: string;
  custName: string;
  hasConvertedOrders: boolean;
  blockedByCcv: OrderMergeCcvBlocker[];
  mergedLineCount: number;
  totalPacks: number;
  totalBonus: number;
  totalTpValue: number;
}

export function getBookerOrderClosedCcv(
  order: BookerOrder,
  invoices: Invoice[] = [],
  ccvs: CCVDocument[] = [],
  ccvInvoiceLocks: CCVInvoiceLock[] = []
): OrderMergeCcvBlocker | null {
  if (!order.convertedInvoiceId) return null;
  const inv = invoices.find((i) => i.id === order.convertedInvoiceId);
  const status = resolveInvoiceClosedCcv(
    {
      id: order.convertedInvoiceId,
      invoiceNumber: inv?.invoiceNumber || order.convertedInvoiceId,
      ccv: inv?.ccv,
    },
    ccvs,
    ccvInvoiceLocks
  );
  if (!status.isClosed) return null;
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    invoiceNumber: inv?.invoiceNumber || order.convertedInvoiceId,
    ccvNumber: status.ccvNumber || status.label,
    ccvStatus: status.ccvStatus || 'Handed Over',
  };
}

export function evaluateOrdersMergeEligibility(
  selectedOrders: BookerOrder[],
  invoices: Invoice[] = [],
  ccvs: CCVDocument[] = [],
  ccvInvoiceLocks: CCVInvoiceLock[] = []
): OrderMergeEligibility {
  const empty: OrderMergeEligibility = {
    eligible: false,
    custCode: '',
    custName: '',
    hasConvertedOrders: false,
    blockedByCcv: [],
    mergedLineCount: 0,
    totalPacks: 0,
    totalBonus: 0,
    totalTpValue: 0,
  };

  if (selectedOrders.length < 2) {
    return {
      ...empty,
      custCode: selectedOrders[0]?.custCode || '',
      custName: selectedOrders[0]?.custName || '',
      reason: 'Merge karne ke liye kam az kam 2 orders select karein.',
    };
  }

  const cancelled = selectedOrders.filter((o) => o.status === 'cancelled');
  if (cancelled.length > 0) {
    return {
      ...empty,
      reason: `Cancelled orders merge nahi ho sakte (${cancelled.map((o) => o.orderNumber).join(', ')}).`,
    };
  }

  const normCodes = selectedOrders.map((o) => (o.custCode || '').trim().toUpperCase());
  const firstCode = normCodes[0];
  if (!firstCode || normCodes.some((c) => !c || c !== firstCode)) {
    const uniqueCodes = Array.from(new Set(normCodes.map((c) => c || 'NO-CODE')));
    return {
      ...empty,
      reason: `Merge sirf same Customer Code wale orders ka ho sakta hai (selected: ${uniqueCodes.join(', ')}).`,
    };
  }

  const blockedByCcv: OrderMergeCcvBlocker[] = [];
  for (const ord of selectedOrders) {
    const blocker = getBookerOrderClosedCcv(ord, invoices, ccvs, ccvInvoiceLocks);
    if (blocker) blockedByCcv.push(blocker);
  }
  if (blockedByCcv.length > 0) {
    const summary = blockedByCcv
      .map((b) => `${b.orderNumber} (Inv ${b.invoiceNumber} → ${b.ccvNumber} [${b.ccvStatus}])`)
      .join(', ');
    return {
      ...empty,
      custCode: selectedOrders[0].custCode,
      custName: selectedOrders[0].custName,
      hasConvertedOrders: selectedOrders.some((o) => o.status === 'converted'),
      blockedByCcv,
      reason: `Merge blocked: Ye invoice CCV mein closed/locked hai — ${summary}.`,
    };
  }

  // Validate consistent dual-account settlement party if any order uses fake/dual mode
  const fakeOrders = selectedOrders.filter((o) => o.accountOn === 'fake' && o.settlementPartyName?.trim());
  if (fakeOrders.length > 0 && fakeOrders.length < selectedOrders.length) {
    return {
      ...empty,
      custCode: selectedOrders[0].custCode,
      custName: selectedOrders[0].custName,
      reason: 'Merge blocked: Normal aur Dual-Account (Fake) orders ek saath merge nahi ho sakte.',
    };
  }
  if (fakeOrders.length > 1) {
    const settlements = new Set(
      fakeOrders.map((o) => (o.settlementPartyCode || o.settlementPartyName || '').trim().toUpperCase())
    );
    if (settlements.size > 1) {
      return {
        ...empty,
        custCode: selectedOrders[0].custCode,
        custName: selectedOrders[0].custName,
        reason: 'Merge blocked: Selected orders ki settlement party alag alag hai.',
      };
    }
  }

  // Compute merged line summary
  const lineMap = new Map<string, BookerOrderLine>();
  for (const ord of selectedOrders) {
    for (const it of ord.items) {
      const key = `${(it.prodCode || '').trim().toUpperCase()}__${Number(it.tpRate || 0).toFixed(2)}`;
      const existing = lineMap.get(key);
      if (existing) {
        const qty = existing.qty + (Number(it.qty) || 0);
        const bonus = existing.bonus + (Number(it.bonus) || 0);
        lineMap.set(key, {
          ...existing,
          qty,
          bonus,
          lineTotalTp: Number((qty * existing.tpRate).toFixed(2)),
        });
      } else {
        const qty = Number(it.qty) || 0;
        const tpRate = Number(it.tpRate) || 0;
        lineMap.set(key, {
          ...it,
          qty,
          bonus: Number(it.bonus) || 0,
          lineTotalTp: Number((qty * tpRate).toFixed(2)),
        });
      }
    }
  }
  const mergedItems = Array.from(lineMap.values());
  return {
    eligible: true,
    custCode: selectedOrders[0].custCode,
    custName: selectedOrders[0].custName,
    hasConvertedOrders: selectedOrders.some((o) => o.status === 'converted'),
    blockedByCcv: [],
    mergedLineCount: mergedItems.length,
    totalPacks: mergedItems.reduce((s, l) => s + l.qty, 0),
    totalBonus: mergedItems.reduce((s, l) => s + l.bonus, 0),
    totalTpValue: Number(mergedItems.reduce((s, l) => s + l.lineTotalTp, 0).toFixed(2)),
  };
}

export async function mergeBookerOrders(
  actor: ActorContext,
  selectedOrders: BookerOrder[],
  invoices: Invoice[] = [],
  ccvs: CCVDocument[] = [],
  ccvInvoiceLocks: CCVInvoiceLock[] = []
): Promise<{ mergedOrderId: string; mergedFromNumbers: string[] }> {
  const check = evaluateOrdersMergeEligibility(selectedOrders, invoices, ccvs, ccvInvoiceLocks);
  if (!check.eligible) {
    throw new Error(check.reason || 'Selected orders cannot be merged.');
  }

  const lineMap = new Map<string, BookerOrderLine>();
  const companiesSet = new Set<string>();
  const noteParts: string[] = [];

  for (const ord of selectedOrders) {
    for (const c of ord.companies || []) {
      if (c && c.trim()) companiesSet.add(c.trim().toUpperCase());
    }
    if (ord.notes?.trim()) noteParts.push(`${ord.orderNumber}: ${ord.notes.trim()}`);
    for (const it of ord.items) {
      const key = `${(it.prodCode || '').trim().toUpperCase()}__${Number(it.tpRate || 0).toFixed(2)}`;
      const existing = lineMap.get(key);
      if (existing) {
        const qty = existing.qty + (Number(it.qty) || 0);
        const bonus = existing.bonus + (Number(it.bonus) || 0);
        lineMap.set(key, {
          ...existing,
          qty,
          bonus,
          lineTotalTp: Number((qty * existing.tpRate).toFixed(2)),
        });
      } else {
        const qty = Number(it.qty) || 0;
        const tpRate = Number(it.tpRate) || 0;
        lineMap.set(key, {
          ...it,
          qty,
          bonus: Number(it.bonus) || 0,
          lineTotalTp: Number((qty * tpRate).toFixed(2)),
        });
      }
    }
  }

  const first = selectedOrders[0];
  const mergedFromNumbers = selectedOrders.map((o) => o.orderNumber);
  const mergedNote = clampText(
    `Merged from ${mergedFromNumbers.join(', ')}${noteParts.length ? ` | ${noteParts.join(' ; ')}` : ''}`,
    300
  );
  const latestOrderDate =
    selectedOrders
      .map((o) => o.orderDate || '')
      .filter(Boolean)
      .sort()
      .pop() || new Date().toISOString().slice(0, 10);

  const mergedOrderId = await createBookerOrder(actor, {
    repId: first.repId,
    custCode: first.custCode,
    custName: first.custName,
    partyAddress: first.partyAddress,
    companies: Array.from(companiesSet),
    orderDate: latestOrderDate,
    items: Array.from(lineMap.values()),
    notes: mergedNote,
    accountOn: first.accountOn,
    settlementPartyId: first.settlementPartyId,
    settlementPartyCode: first.settlementPartyCode,
    settlementPartyName: first.settlementPartyName,
  });

  // Cancel source orders so they cannot be double-converted into duplicate invoices
  for (const src of selectedOrders) {
    await updateBookerOrderStatus(actor, src, 'cancelled', src.convertedInvoiceId);
  }

  try {
    await logAudit(
      actor,
      'MERGE_BOOKER_ORDERS',
      'Mobile Booker',
      mergedOrderId,
      `Merged ${mergedFromNumbers.join(', ')} for ${first.custCode} (${first.custName}) -> ${mergedOrderId}`
    );
  } catch {
    // Non-fatal if audit write fails offline
  }

  return { mergedOrderId, mergedFromNumbers };
}

// ---------------------------------------------------------------------------
// Workspace Clean-Up (Reset Old / Alharram Data for Fresh Admin Continuation)
// ---------------------------------------------------------------------------
async function deleteAllInCollection(colName: string): Promise<number> {
  let deleted = 0;
  while (true) {
    const q = query(collection(db, colName), where('orgId', '==', ORG_ID), limit(250));
    const snap = await getDocs(q);
    if (snap.empty) break;

    if (colName === 'invoices' || colName === 'purchaseOrders') {
      for (const parentDoc of snap.docs) {
        const subSnap = await getDocs(collection(db, colName, parentDoc.id, 'items'));
        if (!subSnap.empty) {
          for (let i = 0; i < subSnap.docs.length; i += 200) {
            const subBatch = writeBatch(db);
            subSnap.docs.slice(i, i + 200).forEach((sd) => subBatch.delete(sd.ref));
            await subBatch.commit();
          }
        }
      }
    }

    for (let i = 0; i < snap.docs.length; i += 200) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 200).forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deleted += Math.min(200, snap.docs.length - i);
    }
    if (snap.docs.length < 250) break;
  }
  return deleted;
}

export async function cleanWorkspaceData(actor: ActorContext): Promise<number> {
  const collectionsToClear = [
    'distributionSales',
    'stockBatches',
    'itemRates',
    'customerTargets',
    'investments',
    'cashBook',
    'salesReps',
    'salesRepTargets',
    'bookerOrders',
    'attendanceLogs',
    'repLocations',
    'invoices',
    'purchaseOrders',
    'expenses',
    'customers',
    'vendors',
    'products',
  ];

  let totalDeleted = 0;
  let currentPath = 'cleanWorkspaceData';
  try {
    for (const colName of collectionsToClear) {
      currentPath = colName;
      totalDeleted += await deleteAllInCollection(colName);
    }
    await logAudit(
      actor,
      'RESET_WORKSPACE_DATA',
      'System',
      ORG_ID,
      `Cleaned ${totalDeleted} legacy records to reset ERP workspace`
    );
    return totalDeleted;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, currentPath);
  }
}

// ---------------------------------------------------------------------------
// Daily 9:00 AM Biometric Attendance & Live Field GPS Tracking
// ---------------------------------------------------------------------------
export function computeDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function evaluateHomeVsField(
  lat?: number,
  lng?: number,
  rep?: SalesRep | null
): {
  isAtHome: boolean;
  distanceMeters?: number;
  locationStatus: 'field_work' | 'at_home' | 'unknown';
  hazriStatus: 'hazir' | 'ghair_hazir';
} {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { isAtHome: false, locationStatus: 'unknown', hazriStatus: 'ghair_hazir' };
  }
  if (rep && typeof rep.homeLat === 'number' && typeof rep.homeLng === 'number') {
    const radius = Math.max(30, Number(rep.homeRadiusMeters) || 150);
    const dist = Math.round(computeDistanceMeters(lat, lng, rep.homeLat, rep.homeLng));
    const atHome = dist <= radius;
    return {
      isAtHome: atHome,
      distanceMeters: dist,
      locationStatus: atHome ? 'at_home' : 'field_work',
      hazriStatus: atHome ? 'ghair_hazir' : 'hazir',
    };
  }
  return {
    isAtHome: false,
    locationStatus: 'field_work',
    hazriStatus: 'hazir',
  };
}

export async function fetchAttendanceLogsForActor(actor: ActorContext): Promise<AttendanceLog[]> {
  const path = 'attendanceLogs';
  try {
    const isMgr = actor.role === 'admin' || actor.role === 'manager';
    const q = isMgr
      ? query(collection(db, 'attendanceLogs'), where('orgId', '==', ORG_ID), limit(400))
      : query(
          collection(db, 'attendanceLogs'),
          where('orgId', '==', ORG_ID),
          where('uid', '==', actor.uid),
          limit(100)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceLog, 'id'>) }))
      .sort((a, b) => `${b.dateKey}_${b.checkInTime}`.localeCompare(`${a.dateKey}_${a.checkInTime}`));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchRepLocationsForActor(actor: ActorContext): Promise<RepLocationPing[]> {
  const path = 'repLocations';
  try {
    const isMgr = actor.role === 'admin' || actor.role === 'manager';
    if (!isMgr) {
      const snap = await getDoc(doc(db, 'repLocations', actor.uid));
      if (!snap.exists()) return [];
      return [{ id: snap.id, ...(snap.data() as Omit<RepLocationPing, 'id'>) }];
    }
    const q = query(collection(db, 'repLocations'), where('orgId', '==', ORG_ID), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RepLocationPing, 'id'>) }))
      .sort((a, b) => (b.lastPingAt || '').localeCompare(a.lastPingAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordFingerprintAttendance(
  actor: ActorContext,
  input: {
    rep?: SalesRep | null;
    authMethod: 'webauthn_fingerprint' | 'gps_verified';
    credentialId?: string;
    lat?: number;
    lng?: number;
    accuracyMeters?: number;
    notes?: string;
    dateKey?: string;
    checkInTime?: string;
    plannedArea?: string;
    batteryPct?: number;
    batteryCharging?: boolean;
    networkType?: string;
    downlinkMbps?: number;
    isOnline?: boolean;
  }
): Promise<AttendanceLog> {
  assertPortalWritable('recordFingerprintAttendance');
  const now = new Date();
  const dateKey = clampText(input.dateKey, 20) || getLocalDateKey(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const checkInTime = clampText(input.checkInTime, 16) || `${hh}:${mm}`;
  const windowStatus: 'on_time' | 'late' = checkInTime <= '09:15' ? 'on_time' : 'late';

  const geoEval = evaluateHomeVsField(input.lat, input.lng, input.rep);
  const docId = safeDocKey(`att_${actor.uid}_${dateKey}`);
  const path = `attendanceLogs/${docId}`;
  const repName = clampText(input.rep?.repName || actor.displayName, 120) || 'Staff Member';
  const plannedArea =
    clampText(input.plannedArea, 120) || getScheduledAreaForDate(input.rep, dateKey);

  if (isStaffServerSession()) {
    const staffAtt: Record<string, unknown> = {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: input.authMethod,
      locationStatus: geoEval.locationStatus,
      hazriStatus: geoEval.hazriStatus,
    };
    if (input.rep?.id) staffAtt.repId = safeDocKey(input.rep.id);
    if (input.credentialId) staffAtt.credentialId = clampText(input.credentialId, 200);
    if (typeof input.lat === 'number' && Number.isFinite(input.lat)) staffAtt.lat = Number(input.lat.toFixed(6));
    if (typeof input.lng === 'number' && Number.isFinite(input.lng)) staffAtt.lng = Number(input.lng.toFixed(6));
    if (typeof geoEval.distanceMeters === 'number') staffAtt.distanceFromHomeMeters = geoEval.distanceMeters;
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      staffAtt.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (input.networkType) staffAtt.networkType = clampText(input.networkType, 40);
    if (plannedArea) staffAtt.plannedArea = plannedArea;
    if (input.notes?.trim()) staffAtt.notes = clampText(input.notes, 240);
    await queueStaffServerMutation({
      collection: 'attendanceLogs',
      docId,
      op: 'set',
      data: staffAtt,
    });
    if (typeof input.lat === 'number' && typeof input.lng === 'number') {
      await upsertRepLocationPing(actor, {
        rep: input.rep,
        lat: input.lat,
        lng: input.lng,
        accuracyMeters: input.accuracyMeters ?? 20,
        batteryPct: input.batteryPct,
        batteryCharging: input.batteryCharging,
        networkType: input.networkType,
        downlinkMbps: input.downlinkMbps,
        isOnline: input.isOnline,
      });
    }
    return {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: input.authMethod,
      credentialId: input.credentialId,
      lat: input.lat,
      lng: input.lng,
      distanceFromHomeMeters: geoEval.distanceMeters,
      locationStatus: geoEval.locationStatus,
      hazriStatus: geoEval.hazriStatus,
      batteryPct: input.batteryPct,
      networkType: input.networkType,
      plannedArea: plannedArea || undefined,
      notes: input.notes,
    };
  }

  try {
    const ref = doc(db, 'attendanceLogs', docId);
    const existingSnap = await getDoc(ref);

    const basePayload: Record<string, unknown> = {
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: input.authMethod,
      locationStatus: geoEval.locationStatus,
      hazriStatus: geoEval.hazriStatus,
      updatedAt: serverTimestamp(),
    };
    if (input.rep?.id) basePayload.repId = safeDocKey(input.rep.id);
    if (input.credentialId) basePayload.credentialId = clampText(input.credentialId, 200);
    if (typeof input.lat === 'number' && Number.isFinite(input.lat)) basePayload.lat = Number(input.lat.toFixed(6));
    if (typeof input.lng === 'number' && Number.isFinite(input.lng)) basePayload.lng = Number(input.lng.toFixed(6));
    if (typeof geoEval.distanceMeters === 'number') basePayload.distanceFromHomeMeters = geoEval.distanceMeters;
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      basePayload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (input.networkType) basePayload.networkType = clampText(input.networkType, 40);
    if (plannedArea) basePayload.plannedArea = plannedArea;
    if (input.notes?.trim()) basePayload.notes = clampText(input.notes, 240);

    if (existingSnap.exists()) {
      const updatePayload = { ...basePayload };
      delete updatePayload.orgId;
      delete updatePayload.uid;
      delete updatePayload.dateKey;
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    }

    if (typeof input.lat === 'number' && typeof input.lng === 'number') {
      await upsertRepLocationPing(actor, {
        rep: input.rep,
        lat: input.lat,
        lng: input.lng,
        accuracyMeters: input.accuracyMeters ?? 20,
        batteryPct: input.batteryPct,
        batteryCharging: input.batteryCharging,
        networkType: input.networkType,
        downlinkMbps: input.downlinkMbps,
        isOnline: input.isOnline,
      });
    }

    await logAudit(
      actor,
      'FINGERPRINT_ATTENDANCE',
      'Field Tracking',
      docId,
      `${repName} 9 AM Hazri: ${geoEval.hazriStatus.toUpperCase()} (${geoEval.locationStatus}) at ${checkInTime}${plannedArea ? ` · Route: ${plannedArea}` : ''}`
    );

    return {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: input.authMethod,
      credentialId: input.credentialId,
      lat: input.lat,
      lng: input.lng,
      distanceFromHomeMeters: geoEval.distanceMeters,
      locationStatus: geoEval.locationStatus,
      hazriStatus: geoEval.hazriStatus,
      batteryPct: input.batteryPct,
      networkType: input.networkType,
      plannedArea: plannedArea || undefined,
      notes: input.notes,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordEveningCpAttendance(
  actor: ActorContext,
  input: {
    rep?: SalesRep | null;
    lat?: number;
    lng?: number;
    accuracyMeters?: number;
    visitedArea?: string;
    callsCount?: number;
    productiveCalls?: number;
    dailyOrderPacks?: number;
    dailyOrderValuePkr?: number;
    dailyWorkSummary?: string;
    notes?: string;
    dateKey?: string;
    cp5pmTime?: string;
    batteryPct?: number;
    batteryCharging?: boolean;
    networkType?: string;
    downlinkMbps?: number;
    isOnline?: boolean;
  }
): Promise<AttendanceLog> {
  assertPortalWritable('recordEveningCpAttendance');
  const now = new Date();
  const dateKey = clampText(input.dateKey, 20) || getLocalDateKey(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const cp5pmTime = clampText(input.cp5pmTime, 16) || `${hh}:${mm}`;

  const geoEval = evaluateHomeVsField(input.lat, input.lng, input.rep);
  const docId = safeDocKey(`att_${actor.uid}_${dateKey}`);
  const path = `attendanceLogs/${docId}`;
  const repName = clampText(input.rep?.repName || actor.displayName, 120) || 'Staff Member';
  const plannedArea = getScheduledAreaForDate(input.rep, dateKey);
  const visitedArea = clampText(input.visitedArea, 120) || plannedArea || 'Field Closing (5 PM)';

  const callsCount = Math.max(0, Math.min(2000, Math.round(Number(input.callsCount) || 0)));
  const productiveCalls = Math.max(0, Math.min(2000, Math.round(Number(input.productiveCalls) || 0)));
  const dailyOrderPacks = Math.max(0, Number(input.dailyOrderPacks) || 0);
  const dailyOrderValuePkr = Math.max(0, Number(input.dailyOrderValuePkr) || 0);

  if (isStaffServerSession()) {
    const payload: Record<string, unknown> = {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      dateKey,
      checkInTime: cp5pmTime,
      windowStatus: 'on_time',
      authMethod: 'gps_verified',
      locationStatus: geoEval.locationStatus,
      hazriStatus: geoEval.hazriStatus === 'ghair_hazir' ? 'hazir' : geoEval.hazriStatus,
      cp5pmTime,
      cp5pmLocationStatus: geoEval.locationStatus,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
    };
    if (input.rep?.id) payload.repId = safeDocKey(input.rep.id);
    if (typeof input.lat === 'number' && Number.isFinite(input.lat)) {
      payload.cp5pmLat = Number(input.lat.toFixed(6));
      payload.lat = Number(input.lat.toFixed(6));
    }
    if (typeof input.lng === 'number' && Number.isFinite(input.lng)) {
      payload.cp5pmLng = Number(input.lng.toFixed(6));
      payload.lng = Number(input.lng.toFixed(6));
    }
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      payload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (input.networkType) payload.networkType = clampText(input.networkType, 40);
    if (plannedArea) payload.plannedArea = plannedArea;
    if (input.dailyWorkSummary?.trim()) payload.dailyWorkSummary = clampText(input.dailyWorkSummary, 300);
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 240);

    await queueStaffServerMutation({
      collection: 'attendanceLogs',
      docId,
      op: 'update',
      data: payload,
    });
    if (typeof input.lat === 'number' && typeof input.lng === 'number') {
      await upsertRepLocationPing(actor, {
        rep: input.rep,
        lat: input.lat,
        lng: input.lng,
        accuracyMeters: input.accuracyMeters ?? 20,
        batteryPct: input.batteryPct,
        batteryCharging: input.batteryCharging,
        networkType: input.networkType,
        downlinkMbps: input.downlinkMbps,
        isOnline: input.isOnline,
      });
    }
    return {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      dateKey,
      checkInTime: cp5pmTime,
      windowStatus: 'on_time',
      authMethod: 'gps_verified',
      locationStatus: geoEval.locationStatus,
      hazriStatus: 'hazir',
      cp5pmTime,
      cp5pmLocationStatus: geoEval.locationStatus,
      cp5pmLat: input.lat,
      cp5pmLng: input.lng,
      batteryPct: input.batteryPct,
      networkType: input.networkType,
      plannedArea: plannedArea || undefined,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
      dailyWorkSummary: input.dailyWorkSummary?.trim() || undefined,
    };
  }

  try {
    const ref = doc(db, 'attendanceLogs', docId);
    const existingSnap = await getDoc(ref);
    const existingData = existingSnap.exists() ? (existingSnap.data() as Partial<AttendanceLog>) : null;

    const checkInTime =
      existingData?.checkInTime && existingData.checkInTime !== 'OFF'
        ? existingData.checkInTime
        : cp5pmTime;
    const windowStatus =
      existingData?.windowStatus && existingData.windowStatus !== 'off'
        ? existingData.windowStatus
        : 'on_time';
    const hazriStatus =
      existingData?.hazriStatus && existingData.hazriStatus !== 'off'
        ? existingData.hazriStatus
        : geoEval.hazriStatus;

    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: existingData?.authMethod || 'gps_verified',
      locationStatus: existingData?.locationStatus || geoEval.locationStatus,
      hazriStatus,
      cp5pmTime,
      cp5pmLocationStatus: geoEval.locationStatus,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
      updatedAt: serverTimestamp(),
    };
    if (input.rep?.id) payload.repId = safeDocKey(input.rep.id);
    if (typeof input.lat === 'number' && Number.isFinite(input.lat)) {
      payload.cp5pmLat = Number(input.lat.toFixed(6));
      if (!existingData?.lat) payload.lat = Number(input.lat.toFixed(6));
    }
    if (typeof input.lng === 'number' && Number.isFinite(input.lng)) {
      payload.cp5pmLng = Number(input.lng.toFixed(6));
      if (!existingData?.lng) payload.lng = Number(input.lng.toFixed(6));
    }
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      payload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (input.networkType) payload.networkType = clampText(input.networkType, 40);
    if (plannedArea) payload.plannedArea = plannedArea;
    if (input.dailyWorkSummary?.trim()) payload.dailyWorkSummary = clampText(input.dailyWorkSummary, 300);
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 240);

    if (existingSnap.exists()) {
      const upd = { ...payload };
      delete upd.orgId;
      delete upd.uid;
      delete upd.dateKey;
      await updateDoc(ref, upd);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }

    if (typeof input.lat === 'number' && typeof input.lng === 'number') {
      await upsertRepLocationPing(actor, {
        rep: input.rep,
        lat: input.lat,
        lng: input.lng,
        accuracyMeters: input.accuracyMeters ?? 20,
        batteryPct: input.batteryPct,
        batteryCharging: input.batteryCharging,
        networkType: input.networkType,
        downlinkMbps: input.downlinkMbps,
        isOnline: input.isOnline,
      });
    }

    await logAudit(
      actor,
      'FIVE_PM_CP_CHECKIN',
      'Field Tracking',
      docId,
      `${repName} 5:00 PM CP marked (${geoEval.locationStatus}) at ${cp5pmTime} · Area: ${visitedArea}`
    );

    return {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: (existingData?.authMethod || 'gps_verified') as 'webauthn_fingerprint' | 'gps_verified',
      locationStatus: (existingData?.locationStatus || geoEval.locationStatus) as 'field_work' | 'at_home' | 'unknown',
      hazriStatus: hazriStatus as 'hazir' | 'ghair_hazir' | 'off',
      cp5pmTime,
      cp5pmLocationStatus: geoEval.locationStatus,
      cp5pmLat: input.lat,
      cp5pmLng: input.lng,
      batteryPct: input.batteryPct,
      networkType: input.networkType,
      plannedArea: plannedArea || undefined,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
      dailyWorkSummary: input.dailyWorkSummary?.trim() || undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markDailyWorkOrOff(
  actor: ActorContext,
  input: {
    rep?: SalesRep | null;
    mode: 'working' | 'off';
    dateKey?: string;
    plannedArea?: string;
    visitedArea?: string;
    callsCount?: number;
    productiveCalls?: number;
    dailyOrderPacks?: number;
    dailyOrderValuePkr?: number;
    dailyWorkSummary?: string;
    notes?: string;
    batteryPct?: number;
    networkType?: string;
  }
): Promise<AttendanceLog> {
  assertPortalWritable('markDailyWorkOrOff');
  const now = new Date();
  const dateKey = clampText(input.dateKey, 20) || getLocalDateKey(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const docId = safeDocKey(`att_${actor.uid}_${dateKey}`);
  const path = `attendanceLogs/${docId}`;
  const repName = clampText(input.rep?.repName || actor.displayName, 120) || 'Staff Member';
  const plannedArea =
    clampText(input.plannedArea, 120) || getScheduledAreaForDate(input.rep, dateKey);

  if (isStaffServerSession()) {
    if (input.mode === 'off') {
      const offPayload: Record<string, unknown> = {
        id: docId,
        orgId: ORG_ID,
        uid: actor.uid,
        userRole: actor.role,
        repName,
        dateKey,
        checkInTime: 'OFF',
        windowStatus: 'off',
        authMethod: 'gps_verified',
        locationStatus: 'unknown',
        hazriStatus: 'off',
        visitedArea: 'OFF',
        dailyWorkSummary: clampText(input.dailyWorkSummary, 300) || 'Day Marked OFF',
      };
      if (input.rep?.id) offPayload.repId = safeDocKey(input.rep.id);
      if (plannedArea) offPayload.plannedArea = plannedArea;
      if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
        offPayload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
      }
      if (input.networkType) offPayload.networkType = clampText(input.networkType, 40);
      if (input.notes?.trim()) offPayload.notes = clampText(input.notes, 240);
      await queueStaffServerMutation({
        collection: 'attendanceLogs',
        docId,
        op: 'set',
        data: offPayload,
      });
      return {
        id: docId,
        orgId: ORG_ID,
        uid: actor.uid,
        userRole: actor.role,
        repId: input.rep?.id,
        repName,
        dateKey,
        checkInTime: 'OFF',
        windowStatus: 'off',
        authMethod: 'gps_verified',
        locationStatus: 'unknown',
        hazriStatus: 'off',
        plannedArea: plannedArea || undefined,
        visitedArea: 'OFF',
        dailyWorkSummary: String(offPayload.dailyWorkSummary),
      };
    }

    const callsCount = Math.max(0, Math.min(2000, Math.round(Number(input.callsCount) || 0)));
    const productiveCalls = Math.max(0, Math.min(2000, Math.round(Number(input.productiveCalls) || 0)));
    const dailyOrderPacks = Math.max(0, Number(input.dailyOrderPacks) || 0);
    const dailyOrderValuePkr = Math.max(0, Number(input.dailyOrderValuePkr) || 0);
    const visitedArea = clampText(input.visitedArea, 120) || plannedArea || 'Field Visit';
    const checkInTime = `${hh}:${mm}`;
    const windowStatus = checkInTime <= '09:15' ? 'on_time' : 'late';
    const workPayload: Record<string, unknown> = {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: 'gps_verified',
      locationStatus: 'field_work',
      hazriStatus: 'hazir',
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
    };
    if (input.rep?.id) workPayload.repId = safeDocKey(input.rep.id);
    if (plannedArea) workPayload.plannedArea = plannedArea;
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      workPayload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (input.networkType) workPayload.networkType = clampText(input.networkType, 40);
    if (input.dailyWorkSummary?.trim()) workPayload.dailyWorkSummary = clampText(input.dailyWorkSummary, 300);
    if (input.notes?.trim()) workPayload.notes = clampText(input.notes, 240);
    await queueStaffServerMutation({
      collection: 'attendanceLogs',
      docId,
      op: 'set',
      data: workPayload,
    });
    return {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: 'gps_verified',
      locationStatus: 'field_work',
      hazriStatus: 'hazir',
      plannedArea: plannedArea || undefined,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
      dailyWorkSummary: input.dailyWorkSummary?.trim() || undefined,
    };
  }

  try {
    const ref = doc(db, 'attendanceLogs', docId);
    const existingSnap = await getDoc(ref);
    const existingData = existingSnap.exists()
      ? (existingSnap.data() as Partial<AttendanceLog>)
      : null;

    if (input.mode === 'off') {
      const payload: Record<string, unknown> = {
        orgId: ORG_ID,
        uid: actor.uid,
        userRole: actor.role,
        repName,
        dateKey,
        checkInTime: 'OFF',
        windowStatus: 'off',
        authMethod: existingData?.authMethod || 'gps_verified',
        locationStatus: existingData?.locationStatus || 'unknown',
        hazriStatus: 'off',
        visitedArea: 'OFF',
        dailyWorkSummary: clampText(input.dailyWorkSummary, 300) || 'Day Marked OFF',
        updatedAt: serverTimestamp(),
      };
      if (input.rep?.id) payload.repId = safeDocKey(input.rep.id);
      if (plannedArea) payload.plannedArea = plannedArea;
      if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
        payload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
      }
      if (input.networkType) payload.networkType = clampText(input.networkType, 40);
      if (input.notes?.trim()) payload.notes = clampText(input.notes, 240);

      if (existingSnap.exists()) {
        const upd = { ...payload };
        delete upd.orgId;
        delete upd.uid;
        delete upd.dateKey;
        await updateDoc(ref, upd);
      } else {
        await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
      }
      await logAudit(actor, 'MARK_DAY_OFF', 'Field Tracking', docId, `${repName} marked ${dateKey} as OFF`);
      return {
        id: docId,
        orgId: ORG_ID,
        uid: actor.uid,
        userRole: actor.role,
        repId: input.rep?.id,
        repName,
        dateKey,
        checkInTime: 'OFF',
        windowStatus: 'off',
        authMethod: (existingData?.authMethod || 'gps_verified') as 'webauthn_fingerprint' | 'gps_verified',
        locationStatus: (existingData?.locationStatus || 'unknown') as 'field_work' | 'at_home' | 'unknown',
        hazriStatus: 'off',
        plannedArea: plannedArea || undefined,
        visitedArea: 'OFF',
        dailyWorkSummary: String(payload.dailyWorkSummary),
      };
    }

    const callsCount = Math.max(0, Math.min(2000, Math.round(Number(input.callsCount) || 0)));
    const productiveCalls = Math.max(0, Math.min(2000, Math.round(Number(input.productiveCalls) || 0)));
    const dailyOrderPacks = Math.max(0, Number(input.dailyOrderPacks) || 0);
    const dailyOrderValuePkr = Math.max(0, Number(input.dailyOrderValuePkr) || 0);
    const visitedArea = clampText(input.visitedArea, 120) || plannedArea || 'Field Visit';
    const checkInTime =
      existingData?.checkInTime && existingData.checkInTime !== 'OFF'
        ? existingData.checkInTime
        : `${hh}:${mm}`;
    const windowStatus =
      existingData?.windowStatus && existingData.windowStatus !== 'off'
        ? existingData.windowStatus
        : checkInTime <= '09:15'
        ? 'on_time'
        : 'late';
    const hazriStatus =
      existingData?.hazriStatus && existingData.hazriStatus !== 'off'
        ? existingData.hazriStatus
        : 'hazir';

    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: existingData?.authMethod || 'gps_verified',
      locationStatus: existingData?.locationStatus || 'field_work',
      hazriStatus,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
      updatedAt: serverTimestamp(),
    };
    if (input.rep?.id) payload.repId = safeDocKey(input.rep.id);
    if (plannedArea) payload.plannedArea = plannedArea;
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      payload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (input.networkType) payload.networkType = clampText(input.networkType, 40);
    if (input.dailyWorkSummary?.trim()) {
      payload.dailyWorkSummary = clampText(input.dailyWorkSummary, 300);
    }
    if (input.notes?.trim()) payload.notes = clampText(input.notes, 240);

    if (existingSnap.exists()) {
      const upd = { ...payload };
      delete upd.orgId;
      delete upd.uid;
      delete upd.dateKey;
      await updateDoc(ref, upd);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    await logAudit(
      actor,
      'LOG_DAILY_WORK',
      'Field Tracking',
      docId,
      `${repName} daily work (${dateKey}): Area ${visitedArea}, Calls ${callsCount}/${productiveCalls}`
    );

    return {
      id: docId,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      dateKey,
      checkInTime,
      windowStatus,
      authMethod: (existingData?.authMethod || 'gps_verified') as 'webauthn_fingerprint' | 'gps_verified',
      locationStatus: (existingData?.locationStatus || 'field_work') as 'field_work' | 'at_home' | 'unknown',
      hazriStatus,
      plannedArea: plannedArea || undefined,
      visitedArea,
      callsCount,
      productiveCalls,
      dailyOrderPacks,
      dailyOrderValuePkr,
      dailyWorkSummary: input.dailyWorkSummary?.trim() || undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertRepLocationPing(
  actor: ActorContext,
  input: {
    rep?: SalesRep | null;
    lat: number;
    lng: number;
    accuracyMeters?: number;
    speedKmh?: number;
    workStatusOverride?: 'field_work' | 'at_home' | 'offline';
    batteryPct?: number;
    batteryCharging?: boolean;
    networkType?: string;
    downlinkMbps?: number;
    isOnline?: boolean;
  }
): Promise<RepLocationPing> {
  const path = `repLocations/${actor.uid}`;
  const now = new Date();
  const dateKey = getLocalDateKey(now);
  const lastPingAt = now.toISOString();
  const geoEval = evaluateHomeVsField(input.lat, input.lng, input.rep);
  const workStatus = input.workStatusOverride || (geoEval.isAtHome ? 'at_home' : 'field_work');
  const repName = clampText(input.rep?.repName || actor.displayName, 120) || 'Staff Member';

  if (isStaffServerSession()) {
    const locData: Record<string, unknown> = {
      id: actor.uid,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      accuracyMeters: Math.max(0, Math.round(input.accuracyMeters ?? 15)),
      isAtHome: geoEval.isAtHome,
      workStatus,
      lastPingAt,
      dateKey,
    };
    if (input.rep?.id) locData.repId = safeDocKey(input.rep.id);
    if (typeof input.speedKmh === 'number' && Number.isFinite(input.speedKmh) && input.speedKmh >= 0) {
      locData.speedKmh = Number(input.speedKmh.toFixed(1));
    }
    if (typeof geoEval.distanceMeters === 'number') {
      locData.distanceFromHomeMeters = geoEval.distanceMeters;
    }
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      locData.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (typeof input.batteryCharging === 'boolean') locData.batteryCharging = input.batteryCharging;
    if (input.networkType) locData.networkType = clampText(input.networkType, 40);
    if (typeof input.downlinkMbps === 'number' && Number.isFinite(input.downlinkMbps) && input.downlinkMbps >= 0) {
      locData.downlinkMbps = Number(input.downlinkMbps.toFixed(1));
    }
    if (typeof input.isOnline === 'boolean') locData.isOnline = input.isOnline;

    await queueStaffServerMutation({
      collection: 'repLocations',
      docId: actor.uid,
      op: 'set',
      data: locData,
    });
    return {
      id: actor.uid,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      accuracyMeters: Math.max(0, Math.round(input.accuracyMeters ?? 15)),
      speedKmh: typeof input.speedKmh === 'number' ? Number(input.speedKmh.toFixed(1)) : undefined,
      isAtHome: geoEval.isAtHome,
      distanceFromHomeMeters: geoEval.distanceMeters,
      workStatus,
      batteryPct: input.batteryPct,
      batteryCharging: input.batteryCharging,
      networkType: input.networkType,
      downlinkMbps: input.downlinkMbps,
      isOnline: input.isOnline,
      lastPingAt,
      dateKey,
    };
  }

  try {
    const ref = doc(db, 'repLocations', actor.uid);
    const existingSnap = await getDoc(ref);
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repName,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      accuracyMeters: Math.max(0, Math.round(input.accuracyMeters ?? 15)),
      isAtHome: geoEval.isAtHome,
      workStatus,
      lastPingAt,
      dateKey,
      updatedAt: serverTimestamp(),
    };
    if (input.rep?.id) payload.repId = safeDocKey(input.rep.id);
    if (typeof input.speedKmh === 'number' && Number.isFinite(input.speedKmh) && input.speedKmh >= 0) {
      payload.speedKmh = Number(input.speedKmh.toFixed(1));
    }
    if (typeof geoEval.distanceMeters === 'number') {
      payload.distanceFromHomeMeters = geoEval.distanceMeters;
    }
    if (typeof input.batteryPct === 'number' && Number.isFinite(input.batteryPct)) {
      payload.batteryPct = Math.max(0, Math.min(100, Math.round(input.batteryPct)));
    }
    if (typeof input.batteryCharging === 'boolean') payload.batteryCharging = input.batteryCharging;
    if (input.networkType) payload.networkType = clampText(input.networkType, 40);
    if (typeof input.downlinkMbps === 'number' && Number.isFinite(input.downlinkMbps) && input.downlinkMbps >= 0) {
      payload.downlinkMbps = Number(input.downlinkMbps.toFixed(1));
    }
    if (typeof input.isOnline === 'boolean') payload.isOnline = input.isOnline;

    if (existingSnap.exists()) {
      const updatePayload = { ...payload };
      delete updatePayload.orgId;
      delete updatePayload.uid;
      await updateDoc(ref, updatePayload);
    } else {
      await setDoc(ref, payload);
    }

    return {
      id: actor.uid,
      orgId: ORG_ID,
      uid: actor.uid,
      userRole: actor.role,
      repId: input.rep?.id,
      repName,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      accuracyMeters: Math.max(0, Math.round(input.accuracyMeters ?? 15)),
      speedKmh: typeof input.speedKmh === 'number' ? Number(input.speedKmh.toFixed(1)) : undefined,
      isAtHome: geoEval.isAtHome,
      distanceFromHomeMeters: geoEval.distanceMeters,
      workStatus,
      batteryPct: input.batteryPct,
      batteryCharging: input.batteryCharging,
      networkType: input.networkType,
      downlinkMbps: input.downlinkMbps,
      isOnline: input.isOnline,
      lastPingAt,
      dateKey,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateAttendanceHazriOverride(
  actor: ActorContext,
  log: AttendanceLog,
  hazriStatus: 'hazir' | 'ghair_hazir' | 'off',
  notes?: string
): Promise<void> {
  assertPortalWritable('updateAttendanceHazriOverride');
  const path = `attendanceLogs/${log.id}`;
  const upd: Record<string, unknown> = { hazriStatus };
  if (hazriStatus === 'off') {
    upd.windowStatus = 'off';
    upd.checkInTime = 'OFF';
    upd.visitedArea = 'OFF';
  } else if (log.windowStatus === 'off') {
    upd.windowStatus = 'on_time';
  }
  if (notes?.trim()) {
    upd.notes = clampText(notes, 240);
  }

  if (isStaffServerSession()) {
    await queueStaffServerMutation({
      collection: 'attendanceLogs',
      docId: log.id,
      op: 'update',
      data: upd,
    });
    return;
  }

  try {
    await updateDoc(doc(db, 'attendanceLogs', log.id), {
      ...upd,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      actor,
      'OVERRIDE_ATTENDANCE',
      'Field Tracking',
      log.id,
      `Set ${log.repName} (${log.dateKey}) hazri to ${hazriStatus}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setRepAttendanceDayStatus(
  actor: ActorContext,
  rep: SalesRep,
  dateKey: string,
  hazriStatus: 'hazir' | 'ghair_hazir' | 'off',
  matchedPingUid?: string,
  notes?: string
): Promise<void> {
  const targetUid = safeDocKey(matchedPingUid || rep.id);
  const docId = safeDocKey(`att_${targetUid}_${dateKey}`);
  const path = `attendanceLogs/${docId}`;
  const plannedArea = getScheduledAreaForDate(rep, dateKey);
  const windowStatus =
    hazriStatus === 'off' ? 'off' : hazriStatus === 'hazir' ? 'on_time' : 'absent';

  if (isStaffServerSession()) {
    const staffPayload: Record<string, unknown> = {
      id: docId,
      orgId: ORG_ID,
      uid: targetUid,
      repId: safeDocKey(rep.id),
      repName: clampText(rep.repName, 120),
      dateKey,
      checkInTime: hazriStatus === 'off' ? 'OFF' : '09:00',
      windowStatus,
      authMethod: 'gps_verified',
      locationStatus: hazriStatus === 'hazir' ? 'field_work' : 'unknown',
      hazriStatus,
    };
    if (plannedArea) staffPayload.plannedArea = plannedArea;
    if (hazriStatus === 'off') staffPayload.visitedArea = 'OFF';
    if (notes?.trim()) staffPayload.notes = clampText(notes, 240);
    await queueStaffServerMutation({
      collection: 'attendanceLogs',
      docId,
      op: 'set',
      data: staffPayload,
    });
    return;
  }

  try {
    const ref = doc(db, 'attendanceLogs', docId);
    const existingSnap = await getDoc(ref);
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      uid: targetUid,
      repId: safeDocKey(rep.id),
      repName: clampText(rep.repName, 120),
      dateKey,
      checkInTime: hazriStatus === 'off' ? 'OFF' : '09:00',
      windowStatus,
      authMethod: 'gps_verified',
      locationStatus: hazriStatus === 'hazir' ? 'field_work' : 'unknown',
      hazriStatus,
      updatedAt: serverTimestamp(),
    };
    if (plannedArea) payload.plannedArea = plannedArea;
    if (hazriStatus === 'off') payload.visitedArea = 'OFF';
    if (notes?.trim()) payload.notes = clampText(notes, 240);

    if (existingSnap.exists()) {
      const upd = { ...payload };
      delete upd.orgId;
      delete upd.uid;
      delete upd.dateKey;
      await updateDoc(ref, upd);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
    await logAudit(
      actor,
      'MANAGER_MARK_DAY_STATUS',
      'Field Tracking',
      docId,
      `Marked ${rep.repName} (${dateKey}) as ${hazriStatus.toUpperCase()}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function flushOfflineOutbox(
  actor: ActorContext,
  salesReps: SalesRep[],
  products: Product[] = []
): Promise<{ syncedCount: number; remainingCount: number; lastError?: string }> {
  if (shouldQueueOfflineLocally()) {
    const queue = await getOfflineQueue();
    return { syncedCount: 0, remainingCount: queue.length };
  }
  const queue = await getOfflineQueue();
  if (queue.length === 0) return { syncedCount: 0, remainingCount: 0 };

  let syncedCount = 0;
  let lastError: string | undefined;
  for (const item of queue) {
    try {
      if (item.kind === 'attendance_hazri') {
        const rep =
          salesReps.find((r) => r.id === item.payload.repId) ||
          salesReps.find((r) => r.repName.toLowerCase() === item.payload.repName.toLowerCase()) ||
          null;
        await recordFingerprintAttendance(actor, {
          rep,
          authMethod: item.payload.authMethod,
          credentialId: item.payload.credentialId,
          lat: item.payload.lat,
          lng: item.payload.lng,
          accuracyMeters: item.payload.accuracyMeters,
          notes: item.payload.notes,
          dateKey: item.payload.dateKey,
          checkInTime: item.payload.checkInTime,
          plannedArea: item.payload.plannedArea,
        });
      } else if (item.kind === 'daily_work') {
        const rep =
          salesReps.find((r) => r.id === item.payload.repId) ||
          salesReps.find((r) => r.repName.toLowerCase() === item.payload.repName.toLowerCase()) ||
          null;
        await markDailyWorkOrOff(actor, {
          rep,
          mode: item.payload.mode,
          dateKey: item.payload.dateKey,
          plannedArea: item.payload.plannedArea,
          visitedArea: item.payload.visitedArea,
          callsCount: item.payload.callsCount,
          productiveCalls: item.payload.productiveCalls,
          dailyOrderPacks: item.payload.dailyOrderPacks,
          dailyOrderValuePkr: item.payload.dailyOrderValuePkr,
          dailyWorkSummary: item.payload.dailyWorkSummary,
          notes: item.payload.notes,
        });
      } else if (item.kind === 'booker_order') {
        await createBookerOrder(actor, {
          clientDocId: item.payload.clientDocId || safeDocKey(item.id),
          repId: item.payload.repId,
          custCode: item.payload.custCode,
          custName: item.payload.custName,
          partyAddress: item.payload.partyAddress,
          companies: item.payload.companies,
          orderDate: item.payload.orderDate,
          items: item.payload.items,
          notes: item.payload.notes,
          accountOn: item.payload.accountOn,
          settlementPartyId: item.payload.settlementPartyId,
          settlementPartyCode: item.payload.settlementPartyCode,
          settlementPartyName: item.payload.settlementPartyName,
        });
      } else if (item.kind === 'save_item_rate') {
        await saveItemNetRate(actor, item.payload);
      } else if (item.kind === 'save_companies') {
        await savePrincipalCompanies(actor, item.payload.companies);
      } else if (item.kind === 'save_item_groups_config') {
        await saveItemGroupsConfig(actor, item.payload);
      } else if (item.kind === 'create_cashbook_entry') {
        await createCashBookEntry(actor, item.payload);
      } else if (item.kind === 'create_investment') {
        await createInvestment(actor, item.payload);
      } else if (item.kind === 'create_expense') {
        await createExpense(actor, {
          ...item.payload,
          category: item.payload.category as ExpenseCategory,
        });
      } else if (item.kind === 'save_customer_target') {
        await saveCustomerTarget(actor, {
          id: item.payload.clientDocId,
          custCode: item.payload.custCode,
          custName: item.payload.custName,
          companies: item.payload.companies,
          investedAmount: item.payload.investedAmount,
          targetAmount: item.payload.targetAmount,
          periodLabel: item.payload.periodLabel,
          notes: item.payload.notes,
          baseUpdatedAt: item.payload.baseUpdatedAt,
        });
      } else if (item.kind === 'save_rep_target') {
        await saveSalesRepTarget(actor, {
          id: item.payload.clientDocId,
          repId: item.payload.repId,
          repName: item.payload.repName,
          monthKey: item.payload.monthKey,
          companies: item.payload.companies,
          areas: item.payload.areas,
          targetMode: item.payload.targetMode,
          valueTargetPkr: item.payload.valueTargetPkr,
          itemTargets: item.payload.itemTargets,
          notes: item.payload.notes,
          baseUpdatedAt: item.payload.baseUpdatedAt,
        });
      } else if (item.kind === 'save_customer') {
        const p = item.payload;
        await saveCustomer(actor, {
          id: p.isUpdate ? p.clientDocId : undefined,
          presetId: p.isUpdate ? undefined : p.clientDocId,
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
        });
      } else if (item.kind === 'create_invoice') {
        const p = item.payload;
        const offlineCustomer: Customer = {
          id: p.customerId,
          orgId: ORG_ID,
          custCode: p.partyCode,
          name: p.customerName,
          company: p.customerName,
          email: `${safeDocKey(p.customerId)}@customer.local`,
          address: p.partyAddress,
          ntn: p.partyNtn,
          custType: p.partyType,
          licenseNo: p.licenseNo,
          licenseExpiry: p.licenseExpiry,
          form9No: p.form9No,
          form9Expiry: p.form9Expiry,
          creditLimit: 100000,
          balance: 0,
          status: 'active',
          accountOn: p.accountOn,
          settlementPartyId: p.settlementPartyId,
          settlementPartyCode: p.settlementPartyCode,
          settlementPartyName: p.settlementPartyName,
          createdBy: actor.uid,
        };
        await createInvoiceWithItems(actor, {
          clientDocId: p.clientDocId,
          invoiceNumber: p.invoiceNumber,
          invoiceYear: p.invoiceYear,
          invoiceSequence: p.invoiceSequence,
          ccv: p.ccv,
          customer: offlineCustomer,
          bookerId: p.bookerId,
          bookerCode: p.bookerCode,
          bookerName: p.bookerName,
          salesmanId: p.salesmanId,
          salesmanCode: p.salesmanCode,
          salesmanName: p.salesmanName,
          status: p.status,
          issueDate: p.issueDate,
          dueDate: p.dueDate,
          taxRate: p.taxRate,
          whtRate: p.whtRate,
          notes: p.notes,
          dualAccount: {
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
          },
          onAssignedInvoiceNumber: (assignedNo) => {
            if (p.invoiceNumber && assignedNo && p.invoiceNumber !== assignedNo) {
              updateSyncHealth({
                addConflict: {
                  collection: 'invoices',
                  docId: p.clientDocId,
                  label: `Offline Invoice Synced`,
                  resolution: `Provisional ${p.invoiceNumber} assigned unique official number ${assignedNo}`,
                },
              });
            }
          },
          items: p.items.map((it) => ({
            product: {
              id: it.productId,
              orgId: ORG_ID,
              sku: it.sku,
              name: it.productName,
              category: 'LISKO',
              unit: 'pack',
              costPrice: it.unitPrice,
              unitPrice: it.unitPrice,
              mrp: it.mrp,
              stockQty: 0,
              reorderLevel: 0,
              status: 'active',
              createdBy: actor.uid,
            },
            quantity: it.quantity,
            bonus: it.bonus,
            cartons: it.cartons,
            packets: it.packets,
            batchExp: it.batchExp,
            mrp: it.mrp,
            unitPrice: it.unitPrice,
            discountAmount: it.discountAmount,
          })),
        });
      } else if (item.kind === 'update_invoice_status') {
        const p = item.payload;
        await updateInvoiceStatus(
          actor,
          {
            id: p.invoiceId,
            orgId: ORG_ID,
            invoiceNumber: p.invoiceNumber,
            customerId: p.customerId,
            partyCode: p.partyCode,
            customerName: p.customerName,
            status: p.prevStatus,
            issueDate: p.issueDate,
            dueDate: p.issueDate,
            subtotal: p.totalAmount,
            taxRate: 0,
            taxAmount: 0,
            totalAmount: p.totalAmount,
            itemCount: 1,
            salesmanName: 'Assigned',
            accountOn: p.accountOn,
            settlementPartyId: p.settlementPartyId,
            settlementPartyCode: p.settlementPartyCode,
            settlementPartyName: p.settlementPartyName,
            createdBy: actor.uid,
          },
          p.newStatus
        );
      } else if (item.kind === 'assign_invoice_salesman') {
        const p = item.payload;
        await assignInvoiceSalesman(
          actor,
          {
            id: p.invoiceId,
            orgId: ORG_ID,
            invoiceNumber: p.invoiceNumber,
            customerId: 'cust',
            customerName: 'Party',
            status: 'draft',
            issueDate: new Date().toISOString().slice(0, 10),
            dueDate: new Date().toISOString().slice(0, 10),
            subtotal: 0,
            taxRate: 0,
            taxAmount: 0,
            totalAmount: 0,
            itemCount: 0,
            createdBy: actor.uid,
          },
          p.salesmanName
        );
      } else if (item.kind === 'update_booker_order_status') {
        const p = item.payload;
        await updateBookerOrderStatus(
          actor,
          {
            id: p.orderId,
            orgId: ORG_ID,
            orderNumber: p.orderNumber,
            bookerUid: actor.uid,
            bookerName: actor.displayName,
            custCode: '',
            custName: '',
            companies: [],
            orderDate: new Date().toISOString().slice(0, 10),
            items: [],
            totalPacks: 0,
            totalBonus: 0,
            totalTpValue: 0,
            status: 'submitted',
          },
          p.status,
          p.convertedInvoiceId
        );
      } else if (item.kind === 'post_recovery_voucher') {
        const p = item.payload;
        await postRecoveryVoucher(actor, {
          voucherNo: p.voucherNo,
          voucherType: p.voucherType,
          voucherDate: p.voucherDate,
          salesmanId: p.salesmanId,
          salesmanCode: p.salesmanCode,
          salesmanName: p.salesmanName,
          accountType: p.accountType,
          accountName: p.accountName,
          paymentMethod: p.paymentMethod,
          referenceNo: p.referenceNo,
          remarks: p.remarks,
          allowAdvance: p.allowAdvance,
          allocations: p.allocations,
          idempotencyKey: p.idempotencyKey,
        });
      } else if (item.kind === 'edit_recovery_voucher') {
        const p = item.payload;
        await editRecoveryVoucherMetadata(
          actor,
          {
            id: p.voucherId,
            orgId: ORG_ID,
            voucherNo: p.voucherNo,
            voucherType: 'single',
            voucherDate: p.voucherDate,
            salesmanName: 'Salesman',
            accountType: p.accountType,
            accountName: p.accountName,
            paymentMethod: p.paymentMethod,
            allowAdvance: false,
            totalAmount: 1,
            partyCount: 1,
            invoiceCount: 1,
            cashBookEntryId: p.cashBookEntryId,
            allocations: [],
            partyBreakdowns: [],
            status: 'posted',
            idempotencyKey: p.voucherId,
            createdBy: actor.uid,
            createdByName: actor.displayName,
          },
          {
            voucherDate: p.voucherDate,
            accountType: p.accountType,
            accountName: p.accountName,
            paymentMethod: p.paymentMethod,
            referenceNo: p.referenceNo,
            remarks: p.remarks,
          }
        );
      } else if (item.kind === 'cancel_recovery_voucher') {
        const p = item.payload;
        await cancelRecoveryVoucher(
          actor,
          {
            id: p.voucherId,
            orgId: ORG_ID,
            voucherNo: p.voucherNo,
            voucherType: 'single',
            voucherDate: p.cancelledAt.slice(0, 10),
            salesmanName: 'Salesman',
            accountType: 'cash',
            accountName: 'Main Cash Drawer',
            paymentMethod: 'Cash',
            allowAdvance: false,
            totalAmount: p.totalAmount,
            partyCount: p.partyCount,
            invoiceCount: 1,
            cashBookEntryId: p.cashBookEntryId,
            allocations: [],
            partyBreakdowns: p.partyBreakdowns,
            status: 'posted',
            idempotencyKey: p.voucherId,
            createdBy: actor.uid,
            createdByName: actor.displayName,
          },
          p.reason
        );
      } else if (item.kind === 'create_party_ledger_note') {
        const p = item.payload;
        await createPartyLedgerNote(actor, {
          clientDocId: p.clientDocId,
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
        });
      } else if (item.kind === 'cancel_party_ledger_note') {
        const p = item.payload;
        await cancelPartyLedgerNote(actor, {
          id: p.noteId,
          orgId: ORG_ID,
          voucherNo: p.voucherNo,
          noteDate: new Date().toISOString().slice(0, 10),
          noteType: 'adjustment',
          custCode: 'PARTY',
          custName: p.custName,
          amount: p.amount,
          direction: 'debit',
          status: 'posted',
          createdBy: actor.uid,
          createdByName: actor.displayName,
        });
      } else if (item.kind === 'save_salary_slip') {
        const p = item.payload;
        await saveSalarySlip(actor, {
          ...p.slip,
          id: p.isUpdate ? p.clientDocId : undefined,
          presetId: p.isUpdate ? undefined : p.clientDocId,
        });
      } else if (item.kind === 'update_salary_slip_status') {
        const p = item.payload;
        await updateSalarySlipStatus(actor, p.slip, p.newStatus, p.postToCashBook);
      } else if (item.kind === 'delete_salary_slip') {
        const p = item.payload;
        await deleteSalarySlip(actor, {
          id: p.slipId,
          orgId: ORG_ID,
          slipNumber: p.slipNumber,
          monthKey: new Date().toISOString().slice(0, 7),
          payDate: new Date().toISOString().slice(0, 10),
          repId: 'mr',
          repCode: 'MR',
          repName: 'MR',
          designation: 'Medical Representative',
          department: 'Field Sales',
          areas: [],
          companies: [],
          basicSalary: 0,
          houseRentAllowance: 0,
          medicalAllowance: 0,
          otherAllowance: 0,
          fuelAllowance: 0,
          mobileAllowance: 0,
          salesIncentive: 0,
          recoveryIncentive: 0,
          bonusAmount: 0,
          advanceDeduction: 0,
          taxDeduction: 0,
          absentDeduction: 0,
          otherDeduction: 0,
          grossEarnings: 0,
          totalDeductions: 0,
          netPayable: 0,
          paymentMethod: 'Cash',
          status: 'draft',
          createdBy: actor.uid,
        });
      } else if (item.kind === 'save_product') {
        const p = item.payload;
        await saveProduct(actor, {
          id: p.isUpdate ? p.clientDocId : undefined,
          presetId: p.isUpdate ? undefined : p.clientDocId,
          sku: p.sku,
          name: p.name,
          category: p.category,
          unit: p.unit,
          costPrice: p.costPrice,
          unitPrice: p.unitPrice,
          mrp: p.mrp,
          distributionPct: p.distributionPct,
          stockQty: p.stockQty,
          reorderLevel: p.reorderLevel,
          warehouseLocation: p.warehouseLocation,
          batchNo: p.batchNo,
          expiryDate: p.expiryDate,
          isNarcotic: p.isNarcotic,
          status: p.status,
        });
      } else if (item.kind === 'adjust_product_stock') {
        const p = item.payload;
        await adjustProductStock(
          actor,
          {
            id: p.productId,
            orgId: ORG_ID,
            sku: p.sku,
            name: p.sku,
            category: 'General',
            unit: p.unit,
            costPrice: 0,
            unitPrice: 0,
            stockQty: p.prevStockQty,
            reorderLevel: 0,
            status: 'active',
            createdBy: actor.uid,
          },
          p.newQty,
          { deltaQty: p.deltaQty, isOfflineReplay: true }
        );
      } else if (item.kind === 'save_vendor') {
        const p = item.payload;
        await saveVendor(actor, {
          id: p.isUpdate ? p.clientDocId : undefined,
          presetId: p.isUpdate ? undefined : p.clientDocId,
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
        });
      } else if (item.kind === 'update_expense_status') {
        const p = item.payload;
        await updateExpenseStatus(
          actor,
          {
            id: p.expenseId,
            orgId: ORG_ID,
            title: p.title,
            category: 'Other',
            amount: 0,
            vendorName: '',
            expenseDate: new Date().toISOString().slice(0, 10),
            status: 'pending',
            submittedBy: actor.uid,
            submittedByName: actor.displayName,
          },
          p.newStatus
        );
      } else if (item.kind === 'update_investment') {
        const p = item.payload;
        await updateInvestment(actor, p.investmentId, {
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
        });
      } else if (item.kind === 'save_sales_rep') {
        const p = item.payload;
        await saveSalesRep(actor, {
          id: p.isUpdate ? p.clientDocId : undefined,
          presetId: p.isUpdate ? undefined : p.clientDocId,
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
        });
      } else if (item.kind === 'create_purchase_order') {
        const p = item.payload;
        const offlineVendor: Vendor = {
          id: p.vendorId,
          orgId: ORG_ID,
          name: p.vendorName,
          company: p.vendorName,
          email: `${safeDocKey(p.vendorId)}@vendor.local`,
          category: 'Supply Chain',
          paymentTerms: 'Net 30',
          balance: 0,
          status: 'active',
          accountOn: p.accountOn,
          settlementPartyId: p.settlementPartyId,
          settlementPartyCode: p.settlementPartyCode,
          settlementPartyName: p.settlementPartyName,
          createdBy: actor.uid,
        };
        await createPurchaseOrderWithItems(actor, {
          clientDocId: p.clientDocId,
          poNumber: p.poNumber,
          grnNumber: p.grnNumber,
          grnYear: p.grnYear,
          grnSequence: p.grnSequence,
          companyInvoiceNo: p.companyInvoiceNo,
          companyInvoiceDate: p.companyInvoiceDate,
          vendor: offlineVendor,
          status: p.status,
          orderDate: p.orderDate,
          expectedDate: p.expectedDate,
          salesTaxRate: p.salesTaxRate,
          wht236gRate: p.wht236gRate,
          cartonAdjustmentReason: p.cartonAdjustmentReason,
          notes: p.notes,
          remarks: p.remarks,
          dualAccount: p.accountOn
            ? {
                accountOn: p.accountOn,
                settlementPartyId: p.settlementPartyId,
                settlementPartyCode: p.settlementPartyCode,
                settlementPartyName: p.settlementPartyName,
              }
            : undefined,
          items: p.items.map((it) => ({
            product: {
              id: it.productId,
              orgId: ORG_ID,
              sku: it.sku,
              name: it.productName,
              category: 'General',
              unit: 'pack',
              costPrice: it.unitCost,
              unitPrice: it.tp || it.unitCost,
              mrp: it.mrp,
              stockQty: 0,
              reorderLevel: 0,
              status: 'active',
              createdBy: actor.uid,
            },
            quantity: it.quantity,
            unitCost: it.unitCost,
            batchNo: it.batchNo,
            expiryDate: it.expiryDate,
            mrp: it.mrp,
            tp: it.tp,
            unitsPerCarton: it.unitsPerCarton,
            cartons: it.cartons,
            looseUnits: it.looseUnits,
            cartonAdjustment: it.cartonAdjustment,
            bonusQty: it.bonusQty,
            discountPct: it.discountPct,
            discountAmount: it.discountAmount,
          })),
        });
      } else if (item.kind === 'update_purchase_order_status') {
        const p = item.payload;
        await updatePurchaseOrderStatus(
          actor,
          {
            id: p.poId,
            orgId: ORG_ID,
            poNumber: p.poNumber,
            vendorId: 'vendor',
            vendorName: p.vendorName || 'Vendor',
            status: p.prevStatus,
            orderDate: p.orderDate || new Date().toISOString().slice(0, 10),
            expectedDate: new Date().toISOString().slice(0, 10),
            totalAmount: 0,
            itemCount: p.items?.length || 1,
            createdBy: actor.uid,
          },
          p.newStatus,
          products,
          p.items
        );
      }
      // Remove from IndexedDB ONLY after verified sync success (never delete unsynced records)
      await removeOfflineAction(item.id);
      syncedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('Duplicate receipt prevented') ||
        msg.includes('Duplicate Cash Book entry prevented') ||
        msg.includes('already cancelled') ||
        msg.includes('already exists')
      ) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        await removeOfflineAction(item.id);
        continue;
      }
      lastError = msg.slice(0, 180);
      if (isLikelyOfflineError(err) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        // Stop cleanly while offline so remaining items stay safely queued in chronological order
        break;
      }
      // Record non-network conflict/error without silently locking subsequent records
      updateSyncHealth({
        addConflict: {
          collection: item.kind,
          docId: item.dedupeKey || item.id,
          label: item.kind.replace(/_/g, ' '),
          resolution: `Sync error (${msg.slice(0, 140)})`,
        },
      });
      break;
    }
  }

  if (syncedCount > 0) {
    updateSyncHealth({ lastSyncedAt: new Date().toISOString() });
  }
  const remaining = await getOfflineQueue();
  return { syncedCount, remainingCount: remaining.length, lastError };
}

export async function flushServerPendingMutationsToFirestore(): Promise<number> {
  if (!auth.currentUser) return 0;
  let mutations = [];
  try {
    mutations = await fetchServerPendingMutations();
  } catch {
    return 0;
  }
  if (mutations.length === 0) return 0;

  const allowedCols = new Set([
    'bookerOrders',
    'attendanceLogs',
    'repLocations',
    'itemRates',
    'investments',
    'salesReps',
    'salesRepTargets',
    'warehouseReceipts',
    'pharmaReturns',
    'partyLedgerNotes',
  ]);
  const colsWithCreatedAt = new Set(['bookerOrders', 'attendanceLogs', 'investments', 'salesReps', 'warehouseReceipts', 'pharmaReturns', 'partyLedgerNotes']);
  const ackIds: string[] = [];

  for (const mut of mutations) {
    if (!allowedCols.has(mut.collection) || !mut.docId) continue;
    try {
      const ref = doc(db, mut.collection, mut.docId);
      const existing = await getDoc(ref);
      const cleanData: Record<string, unknown> = { ...mut.data };
      delete cleanData.id;
      delete cleanData.createdAt;
      delete cleanData.updatedAt;

      if (existing.exists()) {
        const upd: Record<string, unknown> = { ...cleanData, updatedAt: serverTimestamp() };
        delete upd.orgId;
        delete upd.createdBy;
        if (mut.collection === 'bookerOrders') delete upd.bookerUid;
        if (mut.collection === 'attendanceLogs') {
          delete upd.uid;
          delete upd.dateKey;
        }
        if (mut.collection === 'repLocations') delete upd.uid;
        if (mut.collection === 'itemRates') delete upd.prodCode;
        await updateDoc(ref, upd);
      } else {
        const createPayload: Record<string, unknown> = {
          ...cleanData,
          orgId: ORG_ID,
          updatedAt: serverTimestamp(),
        };
        if (colsWithCreatedAt.has(mut.collection)) {
          createPayload.createdAt = serverTimestamp();
        }
        await setDoc(ref, createPayload);
      }
      ackIds.push(mut.id);
    } catch (err) {
      console.warn('Could not flush staff mutation to Firestore:', mut.id, err);
    }
  }

  if (ackIds.length > 0) {
    await ackServerPendingMutations(ackIds).catch(() => undefined);
  }
  return ackIds.length;
}

// ---------------------------------------------------------------------------
// Recovery Vouchers, Party Balance Ledger Notes & MR Salary Slips
// ---------------------------------------------------------------------------

export async function fetchRecoveryVouchers(): Promise<RecoveryVoucher[]> {
  const path = 'recoveryVouchers';
  try {
    const q = query(collection(db, 'recoveryVouchers'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RecoveryVoucher, 'id'>) }))
      .sort((a, b) => (b.voucherDate || '').localeCompare(a.voucherDate || '') || (b.voucherNo || '').localeCompare(a.voucherNo || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function generateRecoveryVoucherNo(prefix: 'CRV' | 'CSMV', existingCount = 0): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const seq = String(existingCount + 1).padStart(3, '0');
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `${prefix}-${datePart}-${seq}-${rand}`;
}

export async function postRecoveryVoucher(
  actor: ActorContext,
  input: {
    voucherNo: string;
    voucherType: 'single' | 'combined_multi';
    voucherDate: string;
    salesmanId?: string;
    salesmanCode?: string;
    salesmanName: string;
    accountType: RecoveryAccountType;
    accountName: string;
    paymentMethod: RecoveryPaymentMethod;
    bankId?: string;
    bankName?: string;
    linkedInvoiceId?: string;
    referenceNo?: string;
    remarks?: string;
    allowAdvance: boolean;
    allocations: RecoveryAllocation[];
    idempotencyKey?: string;
  }
): Promise<RecoveryVoucher> {
  assertPortalWritable('Recovery Voucher');
  if (!input.allocations || input.allocations.length === 0) {
    throw new Error('Select at least one invoice with a collection amount greater than zero.');
  }

  const cleanAllocs = input.allocations
    .map((a) => ({
      ...a,
      allocatedAmount: Math.round((Number(a.allocatedAmount) || 0) * 100) / 100,
      advanceAmount: Math.round((Number(a.advanceAmount) || 0) * 100) / 100,
    }))
    .filter((a) => a.allocatedAmount + (a.advanceAmount || 0) > 0);

  if (cleanAllocs.length === 0) {
    throw new Error('Enter at least one collection amount greater than Rs. 0.');
  }

  for (const a of cleanAllocs) {
    const outstandingBefore = Math.max(
      0,
      Math.round((Number(a.originalAmount) - Number(a.previousReceived)) * 100) / 100
    );
    const totalCollectedForLine = Math.round((a.allocatedAmount + (a.advanceAmount || 0)) * 100) / 100;
    if (!input.allowAdvance && totalCollectedForLine > outstandingBefore + 0.001) {
      throw new Error(
        `Collection (${totalCollectedForLine.toLocaleString()}) exceeds outstanding (${outstandingBefore.toLocaleString()}) on Invoice ${a.invoiceNo}. Enable "Allow Advance" to collect excess.`
      );
    }
  }

  const totalAmount = Math.round(
    cleanAllocs.reduce((sum, a) => sum + a.allocatedAmount + (a.advanceAmount || 0), 0) * 100
  ) / 100;

  if (totalAmount <= 0) {
    throw new Error('Total voucher amount must be greater than Rs. 0.');
  }

  // Group party breakdowns by effective ledger party (Settlement Party when accountOn === 'fake')
  const breakdownMap = new Map<string, RecoveryPartyBreakdown>();
  for (const a of cleanAllocs) {
    const isFake = a.accountOn === 'fake' && Boolean((a.settlementPartyName || '').trim() || (a.settlementPartyCode || '').trim());
    const ledgerName = isFake ? (a.settlementPartyName || a.custName).trim() : a.custName.trim();
    const ledgerCode = isFake ? (a.settlementPartyCode || ledgerName).trim() : a.custCode.trim();
    const pk = `${ledgerCode.toLowerCase()}__${ledgerName.toLowerCase()}`;
    const lineAmt = Math.round((a.allocatedAmount + (a.advanceAmount || 0)) * 100) / 100;
    const prev = breakdownMap.get(pk);
    if (!prev) {
      breakdownMap.set(pk, {
        custCode: ledgerCode,
        custName: ledgerName,
        ...(a.settlementPartyId ? { settlementPartyId: a.settlementPartyId } : {}),
        ...(isFake && a.settlementPartyCode ? { settlementPartyCode: a.settlementPartyCode } : {}),
        settlementPartyName: ledgerName,
        accountOn: a.accountOn,
        area: a.area || 'Unspecified',
        city: a.city || 'Unspecified',
        salesmanName: a.salesmanName,
        amount: lineAmt,
        invoiceCount: 1,
      });
    } else {
      prev.amount = Math.round((prev.amount + lineAmt) * 100) / 100;
      prev.invoiceCount += 1;
    }
  }
  const partyBreakdowns = Array.from(breakdownMap.values());

  const idemRaw =
    input.idempotencyKey?.trim() ||
    `${input.voucherType}_${input.voucherDate}_${input.salesmanName}_${totalAmount}_${cleanAllocs.map((a) => `${a.invoiceNo}_${a.allocatedAmount}`).join('_')}_${Date.now()}`;
  const cleanIdem = safeDocKey(idemRaw).slice(0, 100);
  const voucherId = safeDocKey(`rv_${cleanIdem}`).slice(0, 120);
  const cashBookEntryId = safeDocKey(`cb_${voucherId}`).slice(0, 120);
  const voucherDate = clampText(input.voucherDate, 20) || new Date().toISOString().slice(0, 10);
  const voucherNo = clampText(input.voucherNo, 40) || generateRecoveryVoucherNo(input.voucherType === 'combined_multi' ? 'CSMV' : 'CRV');

  const path = `recoveryVouchers/${voucherId}`;

  const cleanSalesmanName = clampText(input.salesmanName, 120) || 'Direct / Office';
  const cleanAccountName =
    clampText(input.accountName, 100) || (input.accountType === 'cash' ? 'Main Cash Drawer' : 'Main Bank Account');
  const cleanSalesmanId = input.salesmanId?.trim() ? clampText(input.salesmanId, 128) : undefined;
  const cleanSalesmanCode = input.salesmanCode?.trim() ? clampText(input.salesmanCode, 40) : undefined;
  const cleanRefNo = input.referenceNo?.trim() ? clampText(input.referenceNo, 80) : undefined;
  const cleanRemarks = input.remarks?.trim() ? clampText(input.remarks, 300) : undefined;
  const createdByName = clampText(actor.displayName, 100) || 'Staff';

  const isSingle = partyBreakdowns.length === 1;
  const singleParty = isSingle ? partyBreakdowns[0] : null;
  const singleAlloc = isSingle ? cleanAllocs[0] : null;
  const cashBookPartyName = isSingle
    ? clampText(singleParty?.settlementPartyName || singleParty?.custName || 'Customer', 140)
    : clampText(`${partyBreakdowns.length} Parties · ${cleanSalesmanName}`, 140);

  const cbNotes = clampText(
    `${voucherNo} (${input.voucherType === 'combined_multi' ? 'Combined Multi-Party Summary' : 'Single Receipt'}) · ${input.paymentMethod} -> ${cleanAccountName}${cleanRefNo ? ` · Ref: ${cleanRefNo}` : ''}${cleanRemarks ? ` · ${cleanRemarks}` : ''}`,
    300
  );

  const cleanBankId = input.accountType === 'bank' && input.bankId?.trim() ? safeDocKey(input.bankId) : undefined;
  const cleanBankName = input.accountType === 'bank' && input.bankName?.trim() ? clampText(input.bankName, 140) : undefined;
  const cleanLinkedInvId = input.linkedInvoiceId?.trim() ? safeDocKey(input.linkedInvoiceId) : undefined;
  const cbPayMethod: PaymentMethod = input.accountType === 'bank' ? 'bank' : 'cash';

  const offlineCashBookEntry: Omit<CashBookEntry, 'createdAt' | 'updatedAt'> = {
    id: cashBookEntryId,
    orgId: ORG_ID,
    entryDate: voucherDate,
    type: 'in',
    category: 'Customer Receipt',
    partyName: cashBookPartyName,
    amount: totalAmount,
    paymentMethod: cbPayMethod,
    ...(cleanBankId ? { bankId: cleanBankId } : {}),
    ...(cleanBankName ? { bankName: cleanBankName } : {}),
    ...(cleanRefNo ? { chequeOrRefNo: cleanRefNo } : {}),
    ...(cleanLinkedInvId ? { linkedInvoiceId: cleanLinkedInvId } : {}),
    notes: cbNotes,
    createdBy: actor.uid,
    ...(singleParty && singleAlloc
      ? {
          accountOn: singleParty.accountOn,
          originalPartyCode: clampText(singleAlloc.custCode, 40),
          originalPartyName: clampText(singleAlloc.custName, 140),
          ...(singleParty.settlementPartyCode
            ? { settlementPartyCode: clampText(singleParty.settlementPartyCode, 40) }
            : {}),
          settlementPartyName: clampText(singleParty.settlementPartyName, 140),
        }
      : {}),
  };

  const voucherBase: RecoveryVoucher = {
    id: voucherId,
    orgId: ORG_ID,
    voucherNo,
    voucherType: input.voucherType,
    voucherDate,
    ...(cleanSalesmanId ? { salesmanId: cleanSalesmanId } : {}),
    ...(cleanSalesmanCode ? { salesmanCode: cleanSalesmanCode } : {}),
    salesmanName: cleanSalesmanName,
    accountType: input.accountType,
    accountName: cleanAccountName,
    paymentMethod: input.paymentMethod,
    ...(cleanRefNo ? { referenceNo: cleanRefNo } : {}),
    ...(cleanRemarks ? { remarks: cleanRemarks } : {}),
    allowAdvance: Boolean(input.allowAdvance),
    totalAmount,
    partyCount: partyBreakdowns.length,
    invoiceCount: cleanAllocs.length,
    cashBookEntryId,
    allocations: cleanAllocs,
    partyBreakdowns,
    status: 'posted',
    idempotencyKey: cleanIdem,
    createdBy: actor.uid,
    createdByName,
  };

  const enqueueVoucherOffline = async () => {
    const existingQueue = await getOfflineQueue();
    if (
      existingQueue.some(
        (q) =>
          q.kind === 'post_recovery_voucher' &&
          (q.payload.idempotencyKey === cleanIdem || q.payload.clientDocId === voucherId)
      )
    ) {
      throw new Error('Duplicate receipt prevented: This exact receipt voucher is already queued offline.');
    }
    await enqueueOfflineAction({
      kind: 'post_recovery_voucher',
      dedupeKey: voucherId,
      payload: {
        clientDocId: voucherId,
        cashBookEntryId,
        idempotencyKey: cleanIdem,
        voucherNo,
        voucherType: input.voucherType,
        voucherDate,
        salesmanId: cleanSalesmanId,
        salesmanCode: cleanSalesmanCode,
        salesmanName: cleanSalesmanName,
        accountType: input.accountType,
        accountName: cleanAccountName,
        paymentMethod: input.paymentMethod,
        referenceNo: cleanRefNo,
        remarks: cleanRemarks,
        allowAdvance: Boolean(input.allowAdvance),
        totalAmount,
        partyCount: partyBreakdowns.length,
        invoiceCount: cleanAllocs.length,
        allocations: cleanAllocs,
        partyBreakdowns,
        cashBookEntry: offlineCashBookEntry,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueVoucherOffline();
    return voucherBase;
  }

  try {
    // Check idempotency across existing vouchers before transaction
    const dupQuery = query(
      collection(db, 'recoveryVouchers'),
      where('orgId', '==', ORG_ID),
      where('idempotencyKey', '==', cleanIdem),
      limit(1)
    );
    const dupSnap = await getDocs(dupQuery);
    if (!dupSnap.empty) {
      throw new Error('Duplicate receipt prevented: This exact receipt voucher has already been posted.');
    }

    const voucherRef = doc(db, 'recoveryVouchers', voucherId);
    const cbRef = doc(db, 'cashBook', cashBookEntryId);

    const voucherPayload: Record<string, unknown> = {
      orgId: ORG_ID,
      voucherNo,
      voucherType: input.voucherType,
      voucherDate,
      salesmanName: cleanSalesmanName,
      accountType: input.accountType,
      accountName: cleanAccountName,
      paymentMethod: input.paymentMethod,
      allowAdvance: Boolean(input.allowAdvance),
      totalAmount,
      partyCount: partyBreakdowns.length,
      invoiceCount: cleanAllocs.length,
      cashBookEntryId,
      allocations: cleanAllocs,
      partyBreakdowns,
      status: 'posted',
      idempotencyKey: cleanIdem,
      createdBy: actor.uid,
      createdByName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanSalesmanId) voucherPayload.salesmanId = cleanSalesmanId;
    if (cleanSalesmanCode) voucherPayload.salesmanCode = cleanSalesmanCode;
    if (cleanRefNo) voucherPayload.referenceNo = cleanRefNo;
    if (cleanRemarks) voucherPayload.remarks = cleanRemarks;

    const cbPayload: Record<string, unknown> = {
      orgId: ORG_ID,
      entryDate: voucherDate,
      type: 'in',
      category: 'Customer Receipt',
      partyName: cashBookPartyName,
      amount: totalAmount,
      paymentMethod: cbPayMethod,
      notes: cbNotes,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanBankId) cbPayload.bankId = cleanBankId;
    if (cleanBankName) cbPayload.bankName = cleanBankName;
    if (cleanRefNo) cbPayload.chequeOrRefNo = cleanRefNo;
    if (cleanLinkedInvId) cbPayload.linkedInvoiceId = cleanLinkedInvId;
    if (singleParty && singleAlloc) {
      cbPayload.accountOn = singleParty.accountOn;
      cbPayload.originalPartyCode = clampText(singleAlloc.custCode, 40);
      cbPayload.originalPartyName = clampText(singleAlloc.custName, 140);
      if (singleParty.settlementPartyCode) {
        cbPayload.settlementPartyCode = clampText(singleParty.settlementPartyCode, 40);
      }
      cbPayload.settlementPartyName = clampText(singleParty.settlementPartyName, 140);
    }

    await runTransaction(db, async (transaction) => {
      const existingVoucher = await transaction.get(voucherRef);
      if (existingVoucher.exists()) {
        throw new Error('Duplicate receipt prevented: Voucher already exists.');
      }
      const existingCb = await transaction.get(cbRef);
      if (existingCb.exists()) {
        throw new Error('Duplicate Cash Book entry prevented.');
      }
      // 1. Create single consolidated Cash Book debit (in) entry
      transaction.set(cbRef, cbPayload);
      // 2. Create recovery voucher (linked atomically to cashBookEntryId)
      transaction.set(voucherRef, voucherPayload);
    });

    await logAudit(
      actor,
      input.voucherType === 'combined_multi' ? 'POST_COMBINED_RECOVERY' : 'POST_SINGLE_RECOVERY',
      'Recovery',
      voucherId,
      `Posted ${voucherNo} · Rs. ${totalAmount.toLocaleString()} across ${partyBreakdowns.length} party(s) & ${cleanAllocs.length} invoice(s) (${cleanSalesmanName})`
    );

    return voucherBase;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Duplicate') || error.message.includes('exceeds outstanding'))
    ) {
      throw error;
    }
    if (isLikelyOfflineError(error)) {
      await enqueueVoucherOffline();
      return voucherBase;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function editRecoveryVoucherMetadata(
  actor: ActorContext,
  voucher: RecoveryVoucher,
  updates: {
    voucherDate: string;
    accountType: RecoveryAccountType;
    accountName: string;
    paymentMethod: RecoveryPaymentMethod;
    referenceNo?: string;
    remarks?: string;
  }
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new Error('Only Administrators are authorized to edit posted receipt vouchers.');
  }
  if (voucher.status === 'cancelled') {
    throw new Error('Cancelled vouchers cannot be edited.');
  }

  const path = `recoveryVouchers/${voucher.id}`;
  const voucherRef = doc(db, 'recoveryVouchers', voucher.id);
  const cbRef = doc(db, 'cashBook', voucher.cashBookEntryId);
  const editedAt = new Date().toISOString();
  const cleanDate = clampText(updates.voucherDate, 20) || voucher.voucherDate;
  const cleanAccName = clampText(updates.accountName, 100) || voucher.accountName;
  const cleanRefNo = updates.referenceNo?.trim() ? clampText(updates.referenceNo, 80) : undefined;
  const cleanRemarks = updates.remarks?.trim() ? clampText(updates.remarks, 300) : undefined;

  const enqueueEditVoucherOffline = async () => {
    await enqueueOfflineAction({
      kind: 'edit_recovery_voucher',
      dedupeKey: `rv_edit_${voucher.id}`,
      payload: {
        voucherId: voucher.id,
        voucherNo: voucher.voucherNo,
        cashBookEntryId: voucher.cashBookEntryId,
        voucherDate: cleanDate,
        accountType: updates.accountType,
        accountName: cleanAccName,
        paymentMethod: updates.paymentMethod,
        referenceNo: cleanRefNo,
        remarks: cleanRemarks,
        editedAt,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueEditVoucherOffline();
    return;
  }

  try {
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(voucherRef);
      if (!snap.exists()) throw new Error('Recovery voucher not found.');
      const cbSnap = await transaction.get(cbRef);

      const voucherPatch: Record<string, unknown> = {
        voucherDate: cleanDate,
        accountType: updates.accountType,
        accountName: cleanAccName,
        paymentMethod: updates.paymentMethod,
        referenceNo: cleanRefNo ? cleanRefNo : deleteField(),
        remarks: cleanRemarks ? cleanRemarks : deleteField(),
        editedBy: actor.uid,
        editedAt,
        updatedAt: serverTimestamp(),
      };
      transaction.update(voucherRef, voucherPatch);

      if (cbSnap.exists()) {
        transaction.update(cbRef, {
          entryDate: cleanDate,
          notes: clampText(
            `${voucher.voucherNo} (Edited) · ${updates.paymentMethod} -> ${cleanAccName}${cleanRefNo ? ` · Ref: ${cleanRefNo}` : ''}${cleanRemarks ? ` · ${cleanRemarks}` : ''}`,
            300
          ),
          updatedAt: serverTimestamp(),
        });
      }
    });

    await logAudit(
      actor,
      'EDIT_RECOVERY_VOUCHER',
      'Recovery',
      voucher.id,
      `Edited ${voucher.voucherNo} metadata (${updates.paymentMethod} -> ${cleanAccName})`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueEditVoucherOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelRecoveryVoucher(
  actor: ActorContext,
  voucher: RecoveryVoucher,
  reason: string
): Promise<void> {
  assertPortalWritable('Cancel Recovery');
  if (actor.role !== 'admin') {
    throw new Error('Only Administrators are authorized to cancel posted recovery vouchers.');
  }
  if (voucher.status === 'cancelled') {
    throw new Error('This voucher is already cancelled.');
  }
  const cleanReason = clampText(reason, 240);
  if (!cleanReason) {
    throw new Error('A cancellation reason is required for audit trail compliance.');
  }

  const path = `recoveryVouchers/${voucher.id}`;
  const voucherRef = doc(db, 'recoveryVouchers', voucher.id);
  const revCbId = safeDocKey(`cb_rev_${voucher.id}`);
  const revCbRef = doc(db, 'cashBook', revCbId);
  const cancelledAt = new Date().toISOString();

  const enqueueCancelVoucherOffline = async () => {
    await enqueueOfflineAction({
      kind: 'cancel_recovery_voucher',
      dedupeKey: `rv_cancel_${voucher.id}`,
      payload: {
        voucherId: voucher.id,
        voucherNo: voucher.voucherNo,
        cashBookEntryId: voucher.cashBookEntryId,
        totalAmount: voucher.totalAmount,
        partyCount: voucher.partyCount,
        partyBreakdowns: voucher.partyBreakdowns,
        reason: cleanReason,
        cancelledAt,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueCancelVoucherOffline();
    return;
  }

  try {
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(voucherRef);
      if (!snap.exists()) throw new Error('Voucher not found.');
      const existingData = snap.data() as RecoveryVoucher;
      if (existingData.status === 'cancelled') {
        throw new Error('Voucher is already cancelled.');
      }

      const cbPartyName =
        voucher.partyBreakdowns.length === 1
          ? clampText(voucher.partyBreakdowns[0].settlementPartyName || voucher.partyBreakdowns[0].custName, 140)
          : clampText(`Reversal ${voucher.voucherNo} (${voucher.partyCount} Parties)`, 140);

      // 1. Post reversing Cash Book 'out' entry (satisfies existsAfter in Firestore rules)
      transaction.set(revCbRef, {
        orgId: ORG_ID,
        entryDate: cancelledAt.slice(0, 10),
        type: 'out',
        category: 'Other',
        partyName: cbPartyName,
        amount: voucher.totalAmount,
        notes: clampText(`REVERSAL of ${voucher.voucherNo}: ${cleanReason}`, 300),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2. Mark voucher cancelled while preserving full historical record
      transaction.update(voucherRef, {
        status: 'cancelled',
        cancelledBy: actor.uid,
        cancelledByName: clampText(actor.displayName, 100) || 'Admin',
        cancelledAt,
        cancellationReason: cleanReason,
        updatedAt: serverTimestamp(),
      });
    });

    await logAudit(
      actor,
      'CANCEL_RECOVERY_VOUCHER',
      'Recovery',
      voucher.id,
      `Cancelled ${voucher.voucherNo} (Rs. ${voucher.totalAmount.toLocaleString()}) · Reversed Cash Book · Reason: ${cleanReason}`
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('already cancelled')) {
      throw error;
    }
    if (isLikelyOfflineError(error)) {
      await enqueueCancelVoucherOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchPartyLedgerNotes(): Promise<PartyLedgerNote[]> {
  const path = 'partyLedgerNotes';
  try {
    const q = query(collection(db, 'partyLedgerNotes'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PartyLedgerNote, 'id'>) }))
      .sort((a, b) => (b.noteDate || '').localeCompare(a.noteDate || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPartyLedgerNote(
  actor: ActorContext,
  input: {
    clientDocId?: string;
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
  }
): Promise<PartyLedgerNote> {
  assertPortalWritable('Party Ledger Note');
  const noteId = input.clientDocId ? safeDocKey(input.clientDocId) : safeDocKey(makeDocId('pln'));
  const path = `partyLedgerNotes/${noteId}`;
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (amount <= 0) {
    throw new Error('Amount must be greater than zero.');
  }

  const custCode = clampText(input.custCode || safeDocKey(input.custName), 40) || 'PARTY';
  const cleanVoucherNo = clampText(input.voucherNo, 40) || `PLN-${Date.now().toString().slice(-6)}`;
  const cleanNoteDate = clampText(input.noteDate, 20) || new Date().toISOString().slice(0, 10);
  const cleanCustName = clampText(input.custName, 140);
  const createdByName = clampText(actor.displayName, 100) || 'Staff';

  const offlineNote: PartyLedgerNote = {
    id: noteId,
    orgId: ORG_ID,
    voucherNo: cleanVoucherNo,
    noteDate: cleanNoteDate,
    noteType: input.noteType,
    custCode,
    custName: cleanCustName,
    ...(input.accountOn ? { accountOn: input.accountOn } : {}),
    ...(input.settlementPartyId?.trim() ? { settlementPartyId: clampText(input.settlementPartyId, 128) } : {}),
    ...(input.settlementPartyCode?.trim() ? { settlementPartyCode: clampText(input.settlementPartyCode, 40) } : {}),
    ...(input.settlementPartyName?.trim() ? { settlementPartyName: clampText(input.settlementPartyName, 140) } : {}),
    ...(input.salesmanName?.trim() ? { salesmanName: clampText(input.salesmanName, 120) } : {}),
    ...(input.area?.trim() ? { area: clampText(input.area, 120) } : {}),
    ...(input.city?.trim() ? { city: clampText(input.city, 120) } : {}),
    amount,
    direction: input.direction,
    ...(input.linkedInvoiceNo?.trim() ? { linkedInvoiceNo: clampText(input.linkedInvoiceNo, 40) } : {}),
    ...(input.remarks?.trim() ? { remarks: clampText(input.remarks, 300) } : {}),
    status: 'posted',
    createdBy: actor.uid,
    createdByName,
  };

  const enqueueNoteOffline = async () => {
    await enqueueOfflineAction({
      kind: 'create_party_ledger_note',
      dedupeKey: noteId,
      payload: {
        clientDocId: noteId,
        voucherNo: cleanVoucherNo,
        noteDate: cleanNoteDate,
        noteType: input.noteType,
        custCode,
        custName: cleanCustName,
        accountOn: input.accountOn,
        settlementPartyId: offlineNote.settlementPartyId,
        settlementPartyCode: offlineNote.settlementPartyCode,
        settlementPartyName: offlineNote.settlementPartyName,
        salesmanName: offlineNote.salesmanName,
        area: offlineNote.area,
        city: offlineNote.city,
        amount,
        direction: input.direction,
        linkedInvoiceNo: offlineNote.linkedInvoiceNo,
        remarks: offlineNote.remarks,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueNoteOffline();
    return offlineNote;
  }

  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    voucherNo: cleanVoucherNo,
    noteDate: cleanNoteDate,
    noteType: input.noteType,
    custCode,
    custName: cleanCustName,
    amount,
    direction: input.direction,
    status: 'posted',
    createdBy: actor.uid,
    createdByName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (offlineNote.accountOn) payload.accountOn = offlineNote.accountOn;
  if (offlineNote.settlementPartyId) payload.settlementPartyId = offlineNote.settlementPartyId;
  if (offlineNote.settlementPartyCode) payload.settlementPartyCode = offlineNote.settlementPartyCode;
  if (offlineNote.settlementPartyName) payload.settlementPartyName = offlineNote.settlementPartyName;
  if (offlineNote.salesmanName) payload.salesmanName = offlineNote.salesmanName;
  if (offlineNote.area) payload.area = offlineNote.area;
  if (offlineNote.city) payload.city = offlineNote.city;
  if (offlineNote.linkedInvoiceNo) payload.linkedInvoiceNo = offlineNote.linkedInvoiceNo;
  if (offlineNote.remarks) payload.remarks = offlineNote.remarks;

  try {
    const ref = doc(db, 'partyLedgerNotes', noteId);
    if (input.clientDocId) {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        updateSyncHealth({ addDuplicatesPrevented: 1 });
        return offlineNote;
      }
    }
    await setDoc(ref, payload);
    await logAudit(
      actor,
      'CREATE_PARTY_LEDGER_NOTE',
      'Recovery',
      noteId,
      `Posted ${input.noteType.toUpperCase()} (${input.direction} Rs. ${amount.toLocaleString()}) for ${input.custName} · ${payload.voucherNo}`
    );
    return offlineNote;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueNoteOffline();
      return offlineNote;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function cancelPartyLedgerNote(
  actor: ActorContext,
  note: PartyLedgerNote
): Promise<void> {
  assertPortalWritable('Cancel Party Note');
  if (actor.role !== 'admin') {
    throw new Error('Only Administrators can cancel posted party ledger notes.');
  }
  const path = `partyLedgerNotes/${note.id}`;
  const enqueueCancelNoteOffline = async () => {
    await enqueueOfflineAction({
      kind: 'cancel_party_ledger_note',
      dedupeKey: `pln_cancel_${note.id}`,
      payload: {
        noteId: note.id,
        voucherNo: note.voucherNo,
        custName: note.custName,
        amount: note.amount,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueCancelNoteOffline();
    return;
  }

  try {
    await updateDoc(doc(db, 'partyLedgerNotes', note.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      actor,
      'CANCEL_PARTY_LEDGER_NOTE',
      'Recovery',
      note.id,
      `Cancelled ledger note ${note.voucherNo} (${note.custName} · Rs. ${note.amount.toLocaleString()})`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueCancelNoteOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchSalarySlips(): Promise<MRSalarySlip[]> {
  const path = 'salarySlips';
  try {
    const q = query(collection(db, 'salarySlips'), where('orgId', '==', ORG_ID), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MRSalarySlip, 'id'>) }))
      .sort((a, b) => (b.monthKey || '').localeCompare(a.monthKey || '') || (a.repName || '').localeCompare(b.repName || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSalarySlip(
  actor: ActorContext,
  input: Omit<MRSalarySlip, 'id' | 'orgId' | 'createdBy' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    presetId?: string;
  }
): Promise<string> {
  assertPortalWritable('Salary Slip');
  const slipId = input.id ? safeDocKey(input.id) : input.presetId ? safeDocKey(input.presetId) : safeDocKey(makeDocId('slip'));
  let isUpdate = Boolean(input.id);
  const path = `salarySlips/${slipId}`;

  const round2 = (n: number) => Math.max(0, Math.round((Number(n) || 0) * 100) / 100);
  const basicSalary = round2(input.basicSalary);
  const houseRentAllowance = round2(input.houseRentAllowance);
  const medicalAllowance = round2(input.medicalAllowance);
  const otherAllowance = round2(input.otherAllowance);
  const fuelAllowance = round2(input.fuelAllowance);
  const mobileAllowance = round2(input.mobileAllowance);
  const salesIncentive = round2(input.salesIncentive);
  const recoveryIncentive = round2(input.recoveryIncentive);
  const bonusAmount = round2(input.bonusAmount);

  const advanceDeduction = round2(input.advanceDeduction);
  const taxDeduction = round2(input.taxDeduction);
  const absentDeduction = round2(input.absentDeduction);
  const otherDeduction = round2(input.otherDeduction);

  const grossEarnings = Math.round(
    (basicSalary +
      houseRentAllowance +
      medicalAllowance +
      otherAllowance +
      fuelAllowance +
      mobileAllowance +
      salesIncentive +
      recoveryIncentive +
      bonusAmount) *
      100
  ) / 100;
  const totalDeductions = Math.round(
    (advanceDeduction + taxDeduction + absentDeduction + otherDeduction) * 100
  ) / 100;
  const netPayable = Math.round((grossEarnings - totalDeductions) * 100) / 100;

  const cleanSlipNumber = clampText(input.slipNumber, 40) || `SAL-${input.monthKey}-${input.repCode}`;
  const cleanMonthKey = clampText(input.monthKey, 10);
  const cleanPayDate = clampText(input.payDate, 20);
  const cleanRepId = safeDocKey(input.repId);
  const cleanRepCode = clampText(input.repCode, 40);
  const cleanRepName = clampText(input.repName, 120);
  const cleanDesignation = clampText(input.designation, 80) || 'Medical Representative';
  const cleanDepartment = clampText(input.department, 60) || 'Field Sales';
  const cleanAreas = (input.areas || []).slice(0, 50);
  const cleanCompanies = (input.companies || []).slice(0, 20);
  const cleanStatus: MRSalarySlipStatus = isUpdate ? input.status : 'draft';
  const cleanPayRef = input.paymentRef?.trim() ? clampText(input.paymentRef, 80) : undefined;
  const cleanBankName = input.bankName?.trim() ? clampText(input.bankName, 100) : undefined;
  const cleanNotes = input.notes?.trim() ? clampText(input.notes, 300) : undefined;

  const enqueueSlipOffline = async () => {
    await enqueueOfflineAction({
      kind: 'save_salary_slip',
      dedupeKey: `slip_${slipId}`,
      payload: {
        clientDocId: slipId,
        isUpdate,
        slip: {
          slipNumber: cleanSlipNumber,
          monthKey: cleanMonthKey,
          payDate: cleanPayDate,
          repId: cleanRepId,
          repCode: cleanRepCode,
          repName: cleanRepName,
          designation: cleanDesignation,
          department: cleanDepartment,
          areas: cleanAreas,
          companies: cleanCompanies,
          basicSalary,
          houseRentAllowance,
          medicalAllowance,
          otherAllowance,
          fuelAllowance,
          mobileAllowance,
          salesIncentive,
          recoveryIncentive,
          bonusAmount,
          advanceDeduction,
          taxDeduction,
          absentDeduction,
          otherDeduction,
          grossEarnings,
          totalDeductions,
          netPayable,
          paymentMethod: input.paymentMethod,
          paymentRef: cleanPayRef,
          bankName: cleanBankName,
          status: cleanStatus,
          notes: cleanNotes,
        },
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueSlipOffline();
    return slipId;
  }

  try {
    if (!isUpdate && input.presetId) {
      const snap = await getDoc(doc(db, 'salarySlips', slipId));
      if (snap.exists()) isUpdate = true;
    }

    const basePayload: Record<string, unknown> = {
      orgId: ORG_ID,
      slipNumber: cleanSlipNumber,
      monthKey: cleanMonthKey,
      payDate: cleanPayDate,
      repId: cleanRepId,
      repCode: cleanRepCode,
      repName: cleanRepName,
      designation: cleanDesignation,
      department: cleanDepartment,
      areas: cleanAreas,
      companies: cleanCompanies,
      basicSalary,
      houseRentAllowance,
      medicalAllowance,
      otherAllowance,
      fuelAllowance,
      mobileAllowance,
      salesIncentive,
      recoveryIncentive,
      bonusAmount,
      advanceDeduction,
      taxDeduction,
      absentDeduction,
      otherDeduction,
      grossEarnings,
      totalDeductions,
      netPayable,
      paymentMethod: input.paymentMethod,
      status: isUpdate ? input.status : 'draft',
      updatedAt: serverTimestamp(),
    };
    if (cleanPayRef) basePayload.paymentRef = cleanPayRef;
    if (cleanBankName) basePayload.bankName = cleanBankName;
    if (cleanNotes) basePayload.notes = cleanNotes;

    if (isUpdate) {
      const upd = { ...basePayload };
      delete upd.orgId;
      await updateDoc(doc(db, 'salarySlips', slipId), upd);
      await logAudit(actor, 'UPDATE_SALARY_SLIP', 'Payroll', slipId, `Updated salary slip ${basePayload.slipNumber} for ${basePayload.repName} (Net: Rs. ${netPayable.toLocaleString()})`);
    } else {
      await setDoc(doc(db, 'salarySlips', slipId), {
        ...basePayload,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
      await logAudit(actor, 'CREATE_SALARY_SLIP', 'Payroll', slipId, `Created salary slip ${basePayload.slipNumber} for ${basePayload.repName} (Net: Rs. ${netPayable.toLocaleString()})`);
    }
    return slipId;
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueSlipOffline();
      return slipId;
    }
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateSalarySlipStatus(
  actor: ActorContext,
  slip: MRSalarySlip,
  newStatus: MRSalarySlipStatus,
  postToCashBook = false
): Promise<void> {
  assertPortalWritable('Salary Slip Update');
  if (actor.role !== 'admin') {
    throw new Error('Only Administrators can approve, pay, or cancel MR Salary Slips.');
  }
  const path = `salarySlips/${slip.id}`;
  const slipRef = doc(db, 'salarySlips', slip.id);

  const enqueueSlipStatusOffline = async () => {
    await enqueueOfflineAction({
      kind: 'update_salary_slip_status',
      dedupeKey: `slip_stat_${slip.id}`,
      payload: {
        slip,
        newStatus,
        postToCashBook,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueSlipStatusOffline();
    return;
  }

  try {
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(slipRef);
      if (!snap.exists()) throw new Error('Salary slip not found.');

      const upd: Record<string, unknown> = {
        status: newStatus,
        approvedBy: actor.uid,
        updatedAt: serverTimestamp(),
      };

      if (newStatus === 'paid' && postToCashBook && !slip.cashBookEntryId && slip.netPayable > 0) {
        const cbId = safeDocKey(`cb_sal_${slip.id}`);
        const cbRef = doc(db, 'cashBook', cbId);
        const existingCb = await transaction.get(cbRef);
        if (!existingCb.exists()) {
          transaction.set(cbRef, {
            orgId: ORG_ID,
            entryDate: slip.payDate || new Date().toISOString().slice(0, 10),
            type: 'out',
            category: 'Operating Expense',
            partyName: clampText(`${slip.repName} (${slip.repCode})`, 140),
            amount: slip.netPayable,
            notes: clampText(`MR Salary Paid · ${slip.slipNumber} (${slip.monthKey}) · ${slip.paymentMethod}`, 300),
            createdBy: actor.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        upd.cashBookEntryId = cbId;
      }

      transaction.update(slipRef, upd);
    });

    await logAudit(
      actor,
      'UPDATE_SALARY_SLIP_STATUS',
      'Payroll',
      slip.id,
      `Set salary slip ${slip.slipNumber} (${slip.repName}) to ${newStatus.toUpperCase()}${postToCashBook && newStatus === 'paid' ? ' + Cash Book Payout' : ''}`
    );
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueSlipStatusOffline();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSalarySlip(actor: ActorContext, slip: MRSalarySlip): Promise<void> {
  assertPortalWritable('Delete Salary Slip');
  if (actor.role !== 'admin') {
    throw new Error('Only Administrators can delete MR salary slips.');
  }
  const path = `salarySlips/${slip.id}`;
  const enqueueDelSlipOffline = async () => {
    await enqueueOfflineAction({
      kind: 'delete_salary_slip',
      dedupeKey: `slip_del_${slip.id}`,
      payload: {
        slipId: slip.id,
        slipNumber: slip.slipNumber,
      },
    });
  };

  if (shouldQueueOfflineLocally()) {
    await enqueueDelSlipOffline();
    return;
  }

  try {
    const ref = doc(db, 'salarySlips', slip.id);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await deleteDoc(ref);
    await logAudit(actor, 'DELETE_SALARY_SLIP', 'Payroll', slip.id, `Deleted salary slip ${slip.slipNumber}`);
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      await enqueueDelSlipOffline();
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface UpdateStockBatchDetailsInput {
  batchCode: string;
  expiryDate?: string;
  tp: number;
  mrp: number;
  closingUnits?: number;
  closingBonus?: number;
}

/**
 * Updates an existing StockBatch's TP, MRP, Expiry Date, optional Qty/Bonus,
 * and safely renames Batch # via atomic create+delete (since batchCode is not in
 * stockBatches update affectedKeys rules). Always syncs batchPrice = TP.
 */
export async function updateStockBatchDetails(
  actor: ActorContext,
  batch: StockBatch,
  input: UpdateStockBatchDetailsInput
): Promise<{ id: string; renamed: boolean; batchCode: string }> {
  assertPortalWritable('Update Stock Batch');
  if (actor.role !== 'admin' && actor.role !== 'manager') {
    throw new Error('Only Administrators and Managers can edit stock batches.');
  }

  const nextBatchCode = clampText(input.batchCode.trim().toUpperCase(), 40);
  if (!nextBatchCode) {
    throw new Error('Batch # cannot be empty.');
  }

  const nextExpiry = clampText(String(input.expiryDate || '').trim(), 20);
  const rawTp = Number(input.tp);
  const rawMrp = Number(input.mrp);
  if (!Number.isFinite(rawTp) || rawTp < 0) {
    throw new Error('TP must be a valid non-negative number.');
  }
  if (!Number.isFinite(rawMrp) || rawMrp < 0) {
    throw new Error('MRP must be a valid non-negative number.');
  }

  const finalTp = Number(rawTp.toFixed(2));
  const finalMrp = Number(rawMrp.toFixed(2));
  const nextUnits =
    input.closingUnits !== undefined
      ? Math.max(0, Number(input.closingUnits) || 0)
      : Number(batch.closingUnits) || 0;
  const nextBonus =
    input.closingBonus !== undefined
      ? Math.max(0, Number(input.closingBonus) || 0)
      : Number(batch.closingBonus) || 0;

  const oldBatchCode = String(batch.batchCode || '').trim().toUpperCase();
  const isRename = nextBatchCode !== oldBatchCode;

  try {
    if (!isRename) {
      const ref = doc(db, 'stockBatches', batch.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error(`Stock batch "${oldBatchCode}" no longer exists. Please refresh.`);
      }
      await updateDoc(ref, {
        expiryDate: nextExpiry,
        tp: finalTp,
        mrp: finalMrp,
        batchPrice: finalTp,
        closingUnits: nextUnits,
        closingBonus: nextBonus,
        updatedAt: serverTimestamp(),
      });
      await logAudit(
        actor,
        'EDIT_STOCK_BATCH',
        'StockBatches',
        batch.id,
        `Edited ${batch.prodName || batch.prodCode} batch ${oldBatchCode}: TP ${batch.tp ?? batch.batchPrice}->${finalTp}, MRP ${batch.mrp ?? 0}->${finalMrp}, Exp "${batch.expiryDate || '—'}"->"${nextExpiry || '—'}", Qty ${batch.closingUnits}->${nextUnits}, Bonus ${batch.closingBonus}->${nextBonus}`
      );
      return { id: batch.id, renamed: false, batchCode: nextBatchCode };
    }

    // Batch rename: atomic create new doc + delete old doc to satisfy Firestore immutable-key rules
    const cleanComp = clampText(String(batch.company || 'GENERAL').trim().toUpperCase(), 60);
    const cleanProdCode = clampText(String(batch.prodCode || '').trim().toUpperCase(), 40);
    const newDocId = safeDocKey(`stk_${cleanComp}_${cleanProdCode}_${nextBatchCode}`);
    if (newDocId === batch.id) {
      throw new Error('New Batch # maps to the same document ID. Please use a distinct batch code.');
    }

    const oldRef = doc(db, 'stockBatches', batch.id);
    const newRef = doc(db, 'stockBatches', newDocId);
    const [oldSnap, newSnap] = await Promise.all([getDoc(oldRef), getDoc(newRef)]);
    if (!oldSnap.exists()) {
      throw new Error(`Original batch "${oldBatchCode}" was not found. Please refresh.`);
    }
    if (newSnap.exists()) {
      throw new Error(`Batch "${nextBatchCode}" already exists for this item. Choose another Batch #.`);
    }

    const prev = oldSnap.data() as Partial<StockBatch>;
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      prodCode: cleanProdCode || String(prev.prodCode || ''),
      batchCode: nextBatchCode,
      batchPrice: finalTp,
      tp: finalTp,
      mrp: finalMrp,
      closingUnits: nextUnits,
      closingBonus: nextBonus,
      date: clampText(String(prev.date || batch.date || getLocalDateKey()), 20),
      expiryDate: nextExpiry,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const companyVal = clampText(String(prev.company || batch.company || '').trim().toUpperCase(), 60);
    if (companyVal) payload.company = companyVal;
    const prodNameVal = clampText(String(prev.prodName || batch.prodName || '').trim(), 140);
    if (prodNameVal) payload.prodName = prodNameVal;
    const supplierVal = clampText(String(prev.supplier || batch.supplier || '').trim(), 120);
    if (supplierVal) payload.supplier = supplierVal;

    const wb = writeBatch(db);
    wb.set(newRef, payload);
    wb.delete(oldRef);
    await wb.commit();

    await logAudit(
      actor,
      'RENAME_EDIT_STOCK_BATCH',
      'StockBatches',
      newDocId,
      `Renamed & edited ${batch.prodName || batch.prodCode} batch ${oldBatchCode}->${nextBatchCode}: TP ${batch.tp ?? batch.batchPrice}->${finalTp}, MRP ${batch.mrp ?? 0}->${finalMrp}, Exp "${batch.expiryDate || '—'}"->"${nextExpiry || '—'}", Qty ${batch.closingUnits}->${nextUnits}, Bonus ${batch.closingBonus}->${nextBonus}`
    );
    return { id: newDocId, renamed: true, batchCode: nextBatchCode };
  } catch (error) {
    if (error instanceof Error && (
      error.message.includes('cannot be empty') ||
      error.message.includes('already exists') ||
      error.message.includes('no longer exists') ||
      error.message.includes('was not found') ||
      error.message.includes('valid non-negative') ||
      error.message.includes('Only Administrators')
    )) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `stockBatches/${batch.id}`);
  }
}
