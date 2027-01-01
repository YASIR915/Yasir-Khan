import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  CCVAuditEntry,
  CCVDocument,
  CCVHandoverInfo,
  CCVInvoiceLock,
  CCVInvoiceRef,
  CCVNotification,
  CCVPermissionKey,
  CCVPickChecklistState,
  CCVStatus,
  InvoiceItem,
  isBootstrapAdminEmail,
  ORG_ID,
  UserRole,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  assertNoDuplicateLockedInvoices,
  formatCcvCopyBadge,
  formatCcvNumber,
  getCcvPrintStats,
  makeCcvLockDocId,
  serializeCcvChecklistState,
  validateCcvTransition,
} from './ccvEngine';
import { ActorContext, isStaffServerSession, shouldQueueOfflineLocally } from './erpService';
import {
  isValidImageDataUrl,
  MAX_RECEIVING_PHOTO_DATA_URL_LEN,
  MAX_SIGNATURE_DATA_URL_LEN,
} from './imageProof';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';
import { assertPortalWritable } from './devotechPortalMode';

function clampText(value: string | undefined, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

let ccvSeq = 0;
function makeCcvDocId(prefix: string): string {
  ccvSeq = (ccvSeq + 1) % 10000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${ccvSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function isValidFirestoreDocId(id: string | undefined | null): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

function resolveEffectiveActorRole(actor: ActorContext | undefined): UserRole {
  if (isBootstrapAdminEmail(auth.currentUser?.email)) {
    return 'admin';
  }
  return actor?.role || 'employee';
}

function resolveEffectiveActorUid(actor: ActorContext | undefined): string {
  return auth.currentUser?.uid || actor?.uid || 'local';
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err) return false;
  const code = typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'permission-denied' || msg.toLowerCase().includes('missing or insufficient permissions');
}

async function runCcvTxWithTokenRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (auth.currentUser && isPermissionDeniedError(err)) {
      try {
        await auth.currentUser.getIdToken(true);
      } catch {
        // Proceed to rethrow original error if token refresh fails
      }
      return fn();
    }
    throw err;
  }
}

const VALID_CCV_ALLOWED_KEYS = new Set([
  'orgId',
  'ccvNumber',
  'year',
  'sequence',
  'ccvDate',
  'area',
  'salesmanId',
  'salesmanCode',
  'salesmanName',
  'remarks',
  'status',
  'isLocked',
  'invoices',
  'invoiceCount',
  'totalAmount',
  'totalUnits',
  'totalBonus',
  'handover',
  'sentToWarehouseAt',
  'deliveredToWarehouseAt',
  'seenByWarehouseAt',
  'receivedAt',
  'pickingStartedAt',
  'readyAt',
  'cancelledAt',
  'cancelledBy',
  'cancellationReason',
  'reopenedAt',
  'reopenedBy',
  'reopenReason',
  'auditTrail',
  'createdBy',
  'createdByName',
  'createdAt',
  'updatedAt',
]);

const VALID_CCV_REQUIRED_KEYS = [
  'orgId',
  'ccvNumber',
  'year',
  'sequence',
  'ccvDate',
  'area',
  'salesmanName',
  'status',
  'isLocked',
  'invoices',
  'invoiceCount',
  'totalAmount',
  'totalUnits',
  'totalBonus',
  'auditTrail',
  'createdBy',
  'createdByName',
  'createdAt',
  'updatedAt',
];

const VALID_LOCK_STATUSES = new Set<string>([
  'Draft',
  'Generated',
  'Sent to Warehouse',
  'Received',
  'Picking',
  'Ready',
  'Handed Over',
]);

function hasInvalidLockData(lock: Partial<CCVInvoiceLock> | undefined): boolean {
  if (!lock) return true;
  if (lock.orgId !== ORG_ID) return true;
  if (typeof lock.invoiceKey !== 'string' || lock.invoiceKey.length < 1 || lock.invoiceKey.length > 160) return true;
  if (typeof lock.invoiceNo !== 'string' || lock.invoiceNo.length < 1 || lock.invoiceNo.length > 40) return true;
  if (lock.source !== 'manual_invoice' && lock.source !== 'distribution' && lock.source !== 'availability') return true;
  if (lock.invoiceId !== undefined && (typeof lock.invoiceId !== 'string' || lock.invoiceId.length > 128)) return true;
  if (!isValidFirestoreDocId(lock.ccvId)) return true;
  if (typeof lock.ccvNumber !== 'string' || lock.ccvNumber.length < 6 || lock.ccvNumber.length > 32) return true;
  if (!lock.ccvStatus || !VALID_LOCK_STATUSES.has(lock.ccvStatus)) return true;
  if (!isValidFirestoreDocId(lock.lockedByUid)) return true;
  if (typeof lock.lockedAt !== 'string' || lock.lockedAt.length > 40) return true;
  return false;
}

function buildLockPayload(params: {
  inv: CCVInvoiceRef;
  ccvId: string;
  ccvNumber: string;
  ccvStatus: Exclude<CCVStatus, 'Cancelled'>;
  lockedByUid: string;
  lockedAt: string;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    invoiceKey: clampText(params.inv.invoiceKey, 160) || `inv_${Date.now()}`,
    invoiceNo: clampText(params.inv.invoiceNo, 40) || 'INV',
    source:
      params.inv.source === 'manual_invoice'
        ? 'manual_invoice'
        : params.inv.source === 'availability'
        ? 'availability'
        : 'distribution',
    ccvId: params.ccvId,
    ccvNumber: clampText(params.ccvNumber, 32),
    ccvStatus: params.ccvStatus,
    lockedByUid: params.lockedByUid,
    lockedAt: clampText(params.lockedAt, 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (isValidFirestoreDocId(params.inv.invoiceId)) {
    payload.invoiceId = params.inv.invoiceId;
  }
  return payload;
}

const VALID_HANDOVER_REQUIRED_KEYS = [
  'receiverName',
  'receiverType',
  'handoverAt',
  'handedOverByUid',
  'handedOverByName',
];

const VALID_HANDOVER_ALLOWED_KEYS = new Set([
  'receiverName',
  'receiverType',
  'receiverMobile',
  'signatureDataUrl',
  'receivingPhotoDataUrl',
  'receivingProofType',
  'otpCode',
  'handoverAt',
  'handedOverByUid',
  'handedOverByName',
  'remarks',
]);

const OPTIONAL_CCV_NULLABLE_KEYS = [
  'salesmanId',
  'salesmanCode',
  'remarks',
  'handover',
  'sentToWarehouseAt',
  'deliveredToWarehouseAt',
  'seenByWarehouseAt',
  'receivedAt',
  'pickingStartedAt',
  'readyAt',
  'cancelledAt',
  'cancelledBy',
  'cancellationReason',
  'reopenedAt',
  'reopenedBy',
  'reopenReason',
] as const;

function isFirestoreTimestampLike(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (('seconds' in value && typeof (value as { seconds?: unknown }).seconds === 'number') ||
      ('toDate' in value && typeof (value as { toDate?: unknown }).toDate === 'function'))
  );
}

function buildLegacyCcvCleanupPatch(rawData: Record<string, unknown>): Record<string, unknown> {
  const cleanup: Record<string, unknown> = {};
  if ('id' in rawData) {
    cleanup.id = deleteField();
  }
  for (const key of OPTIONAL_CCV_NULLABLE_KEYS) {
    if (key in rawData && rawData[key] === null) {
      cleanup[key] = deleteField();
    }
  }
  return cleanup;
}

function diagnoseCcvRuleMismatch(
  opLabel: string,
  live: (Partial<CCVDocument> & Record<string, unknown>) | null | undefined,
  failedStage: string,
  handoverDraft?: Partial<CCVHandoverInfo> | null
): string {
  const issues: string[] = [];
  if (live) {
    const keys = Object.keys(live);
    const extraKeys = keys.filter((k) => !VALID_CCV_ALLOWED_KEYS.has(k));
    if (extraKeys.length > 0) issues.push(`extraKeys=[${extraKeys.join(',')}]`);
    const missingKeys = VALID_CCV_REQUIRED_KEYS.filter((k) => !(k in live) || live[k] === undefined);
    if (missingKeys.length > 0) issues.push(`missingKeys=[${missingKeys.join(',')}]`);
    const nullKeys = keys.filter((k) => live[k] === null);
    if (nullKeys.length > 0) issues.push(`nullKeys=[${nullKeys.join(',')}]`);
    if (live.orgId !== ORG_ID) issues.push(`orgId=${String(live.orgId)}`);
    if (!isValidFirestoreDocId(live.createdBy)) issues.push(`invalidCreatedBy=${String(live.createdBy)}`);
    if (typeof live.createdByName !== 'string' || live.createdByName.length < 1 || live.createdByName.length > 100) {
      issues.push('invalidCreatedByName');
    }
    if (!isFirestoreTimestampLike(live.createdAt)) {
      issues.push(`createdAtType=${live.createdAt === null ? 'null' : typeof live.createdAt}`);
    }
    if (!isFirestoreTimestampLike(live.updatedAt)) {
      issues.push(`updatedAtType=${live.updatedAt === null ? 'null' : typeof live.updatedAt}`);
    }
    if (typeof live.year !== 'number' || !Number.isFinite(live.year) || live.year < 2000 || live.year > 2100) {
      issues.push(`invalidYear=${String(live.year)}`);
    }
    if (typeof live.sequence !== 'number' || !Number.isFinite(live.sequence) || live.sequence < 1) {
      issues.push(`invalidSeq=${String(live.sequence)}`);
    }
    if (typeof live.ccvDate !== 'string' || live.ccvDate.length < 4 || live.ccvDate.length > 20) {
      issues.push(`invalidDate=${String(live.ccvDate)}`);
    }
    if (typeof live.area !== 'string' || live.area.length > 120) issues.push('invalidArea');
    if (typeof live.salesmanName !== 'string' || live.salesmanName.length > 100) issues.push('invalidSalesmanName');
    if ('salesmanId' in live && live.salesmanId !== undefined && (typeof live.salesmanId !== 'string' || live.salesmanId.length > 128)) {
      issues.push(`invalidSalesmanId=${typeof live.salesmanId}`);
    }
    if ('salesmanCode' in live && live.salesmanCode !== undefined && (typeof live.salesmanCode !== 'string' || live.salesmanCode.length > 40)) {
      issues.push(`invalidSalesmanCode=${typeof live.salesmanCode}`);
    }
    if ('remarks' in live && live.remarks !== undefined && (typeof live.remarks !== 'string' || live.remarks.length > 500)) {
      issues.push(`invalidRemarks=${typeof live.remarks === 'string' ? live.remarks.length : typeof live.remarks}`);
    }
    if ('cancelledBy' in live && live.cancelledBy !== undefined && !isValidFirestoreDocId(live.cancelledBy as string)) {
      issues.push(`invalidCancelledBy=${String(live.cancelledBy)}`);
    }
    if ('cancellationReason' in live && live.cancellationReason !== undefined && (typeof live.cancellationReason !== 'string' || live.cancellationReason.length > 500)) {
      issues.push('invalidCancellationReason');
    }
    if ('reopenedBy' in live && live.reopenedBy !== undefined && !isValidFirestoreDocId(live.reopenedBy as string)) {
      issues.push(`invalidReopenedBy=${String(live.reopenedBy)}`);
    }
    if ('reopenReason' in live && live.reopenReason !== undefined && (typeof live.reopenReason !== 'string' || live.reopenReason.length > 500)) {
      issues.push('invalidReopenReason');
    }
    if (typeof live.ccvNumber !== 'string' || live.ccvNumber.length < 6 || live.ccvNumber.length > 32) {
      issues.push('invalidCcvNumber');
    }
    if (!Array.isArray(live.invoices) || live.invoices.length < 1 || live.invoices.length > 250) {
      issues.push(`invoicesLen=${Array.isArray(live.invoices) ? live.invoices.length : 'non-array'}`);
    }
    if (typeof live.invoiceCount !== 'number' || live.invoiceCount < 1) issues.push('invalidInvoiceCount');
    if (typeof live.totalAmount !== 'number' || !Number.isFinite(live.totalAmount)) issues.push('invalidTotalAmount');
    if (typeof live.totalUnits !== 'number' || !Number.isFinite(live.totalUnits)) issues.push('invalidTotalUnits');
    if (typeof live.totalBonus !== 'number' || !Number.isFinite(live.totalBonus)) issues.push('invalidTotalBonus');
    issues.push(`rawStatus=${String(live.status)}`);
    issues.push(`rawIsLocked=${String(live.isLocked)}`);
    if (!Array.isArray(live.auditTrail) || live.auditTrail.length > 200) {
      issues.push(`invalidAuditTrail=${Array.isArray(live.auditTrail) ? live.auditTrail.length : typeof live.auditTrail}`);
    } else {
      issues.push(`auditLen=${live.auditTrail.length}`);
    }
    for (const tsKey of [
      'sentToWarehouseAt',
      'deliveredToWarehouseAt',
      'seenByWarehouseAt',
      'receivedAt',
      'pickingStartedAt',
      'readyAt',
      'cancelledAt',
      'reopenedAt',
    ]) {
      const v = live[tsKey];
      if (v !== undefined && (typeof v !== 'string' || v.length > 40)) {
        issues.push(`invalid_${tsKey}=${v === null ? 'null' : typeof v}`);
      }
    }
  }
  const ho = (handoverDraft || live?.handover) as unknown as Record<string, unknown> | undefined;
  if (ho && typeof ho === 'object') {
    const hoKeys = Object.keys(ho);
    const hoExtra = hoKeys.filter((k) => !VALID_HANDOVER_ALLOWED_KEYS.has(k));
    const hoMissing = VALID_HANDOVER_REQUIRED_KEYS.filter((k) => !(k in ho) || ho[k] === undefined);
    issues.push(`hoKeys=[${hoKeys.join(',')}]`);
    if (hoExtra.length > 0) issues.push(`hoExtra=[${hoExtra.join(',')}]`);
    if (hoMissing.length > 0) issues.push(`hoMissing=[${hoMissing.join(',')}]`);
    if (!isValidFirestoreDocId(String(ho.handedOverByUid || ''))) issues.push('invalidHandoverByUid');
    if (typeof ho.receiverName !== 'string' || ho.receiverName.length < 1 || ho.receiverName.length > 120) {
      issues.push('invalidReceiverName');
    }
    if (ho.receiverType !== 'salesman' && ho.receiverType !== 'staff' && ho.receiverType !== 'custom') {
      issues.push(`invalidReceiverType=${String(ho.receiverType)}`);
    } else {
      issues.push(`receiverType=${ho.receiverType}`);
    }
    if ('receiverMobile' in ho && ho.receiverMobile !== undefined && (typeof ho.receiverMobile !== 'string' || ho.receiverMobile.length > 40)) {
      issues.push('invalidReceiverMobile');
    }
    if ('otpCode' in ho && ho.otpCode !== undefined && (typeof ho.otpCode !== 'string' || ho.otpCode.length > 16)) {
      issues.push('invalidOtpCode');
    }
    if ('remarks' in ho && ho.remarks !== undefined && (typeof ho.remarks !== 'string' || ho.remarks.length > 300)) {
      issues.push('invalidHoRemarks');
    }
    if (typeof ho.handoverAt !== 'string' || ho.handoverAt.length > 40) {
      issues.push(`invalidHandoverAt=${String(ho.handoverAt)}`);
    }
    if (typeof ho.handedOverByName !== 'string' || ho.handedOverByName.length < 1 || ho.handedOverByName.length > 100) {
      issues.push('invalidHandedOverByName');
    }
    if (typeof ho.signatureDataUrl === 'string') {
      issues.push(`sigLen=${ho.signatureDataUrl.length}`);
      issues.push(`sigPrefix=${ho.signatureDataUrl.slice(0, 26)}`);
      if (ho.signatureDataUrl.length > 90000 || ho.signatureDataUrl.length < 24) issues.push('sigBadLen');
    }
    if (typeof ho.receivingPhotoDataUrl === 'string') {
      issues.push(`photoLen=${ho.receivingPhotoDataUrl.length}`);
      issues.push(`photoPrefix=${ho.receivingPhotoDataUrl.slice(0, 26)}`);
      if (ho.receivingPhotoDataUrl.length > 160000 || ho.receivingPhotoDataUrl.length < 24) issues.push('photoBadLen');
    }
    if (typeof ho.receivingProofType === 'string') issues.push(`proof=${ho.receivingProofType}`);
  }
  const detail = issues.length > 0 ? `; checks: ${issues.join(', ')}` : '';
  return `op=${opLabel}, stage=${failedStage}${detail}`;
}

async function collectLivePermissionContext(
  live: (Partial<CCVDocument> & Record<string, unknown>) | null | undefined,
  handoverDraft?: Partial<CCVHandoverInfo> | null
): Promise<string> {
  const parts: string[] = [];
  if (auth.currentUser) {
    try {
      const tok = await auth.currentUser.getIdTokenResult();
      const claims = tok.claims || {};
      parts.push(`tokEmail=${String(claims.email ?? 'MISSING')}`);
      parts.push(`tokVerified=${String(claims.email_verified ?? 'MISSING')}`);
      parts.push(`tokProvider=${String(tok.signInProvider ?? 'MISSING')}`);
      parts.push(`tokUid=${auth.currentUser.uid}`);
    } catch (e) {
      parts.push(`tokErr=${e instanceof Error ? e.message : 'err'}`);
    }
    try {
      const uSnap = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (uSnap.exists()) {
        const u = uSnap.data() as Record<string, unknown>;
        parts.push(`uRole=${String(u.role ?? 'none')}`);
        parts.push(`uStatus=${String(u.status ?? 'none')}`);
        parts.push(`uCcvPerms=${Array.isArray(u.ccvPermissions) ? `[${u.ccvPermissions.join(',')}]` : 'none'}`);
      } else {
        parts.push('uExists=false');
      }
    } catch (e) {
      parts.push(`uErr=${e instanceof Error ? e.message : 'err'}`);
    }
  }
  if (live) {
    const ca = live.createdAt as { seconds?: number } | undefined;
    const ua = live.updatedAt as { seconds?: number } | undefined;
    parts.push(`keysN=${Object.keys(live).length}`);
    parts.push(`org=${String(live.orgId)}`);
    parts.push(`ccvNum=${String(live.ccvNumber)}`);
    parts.push(`yr=${typeof live.year}:${String(live.year)}`);
    parts.push(`seq=${typeof live.sequence}:${String(live.sequence)}`);
    parts.push(`by=${String(live.createdBy)}`);
    parts.push(`byNameLen=${typeof live.createdByName === 'string' ? live.createdByName.length : typeof live.createdByName}`);
    parts.push(`caSec=${ca?.seconds ?? 'none'}`);
    parts.push(`uaSec=${ua?.seconds ?? 'none'}`);
    parts.push(`invLen=${Array.isArray(live.invoices) ? live.invoices.length : 'no'}`);
    parts.push(`invCnt=${typeof live.invoiceCount}:${String(live.invoiceCount)}`);
    parts.push(`tot=${typeof live.totalAmount}/${typeof live.totalUnits}/${typeof live.totalBonus}`);
  }
  if (handoverDraft) {
    const sig = handoverDraft.signatureDataUrl;
    parts.push(`hoRxLen=${(handoverDraft.receiverName || '').length}`);
    parts.push(`hoMobLen=${(handoverDraft.receiverMobile || '').length}`);
    parts.push(`hoByNameLen=${(handoverDraft.handedOverByName || '').length}`);
    parts.push(`hoAt=${handoverDraft.handoverAt || ''}`);
    parts.push(`hoByUid=${handoverDraft.handedOverByUid || ''}`);
    if (typeof sig === 'string') {
      parts.push(`sigWS=${/\s/.test(sig)}`);
      parts.push(`sigTail=${sig.slice(-6)}`);
    }
  }
  return parts.join(', ');
}

async function syncCcvLockStatusesBestEffort(params: {
  invoices: CCVInvoiceRef[];
  ccvId: string;
  ccvNumber: string;
  ccvStatus: Exclude<CCVStatus, 'Cancelled'>;
  actorUid: string;
  nowIso: string;
}): Promise<void> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return;
  const uniqueInvoices = (params.invoices || [])
    .map((inv) => ({
      inv,
      lockId: isValidFirestoreDocId(inv.lockId) ? inv.lockId : makeCcvLockDocId(inv.invoiceKey),
    }))
    .filter((x, idx, arr) => arr.findIndex((y) => y.lockId === x.lockId) === idx);
  await Promise.all(
    uniqueInvoices.map(async ({ inv, lockId }) => {
      try {
        const lockRef = doc(db, 'ccvInvoiceLocks', lockId);
        await runCcvTxWithTokenRetry(() =>
          runTransaction(db, async (tx) => {
            const snap = await tx.get(lockRef);
            if (snap.exists()) {
              const existingLock = snap.data() as CCVInvoiceLock;
              if (existingLock.ccvId === params.ccvId && !hasInvalidLockData(existingLock)) {
                tx.update(lockRef, {
                  ccvStatus: params.ccvStatus,
                  updatedAt: serverTimestamp(),
                });
              }
            } else {
              tx.set(
                lockRef,
                buildLockPayload({
                  inv,
                  ccvId: params.ccvId,
                  ccvNumber: params.ccvNumber,
                  ccvStatus: params.ccvStatus,
                  lockedByUid: params.actorUid,
                  lockedAt: params.nowIso,
                })
              );
            }
          })
        );
      } catch (err) {
        console.warn(`Skipped CCV lock status sync (${lockId} -> ${params.ccvStatus}):`, err);
      }
    })
  );
}

async function writeAuditLogBestEffort(params: {
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return;
  try {
    const logRef = doc(db, 'auditLogs', makeCcvDocId('log'));
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        tx.set(logRef, {
          orgId: ORG_ID,
          actorUid: params.actorUid,
          actorName: clampText(params.actorName, 100) || 'Staff',
          actorRole: params.actorRole,
          action: clampText(params.action, 80),
          module: 'CCV',
          targetId: clampText(params.targetId, 128),
          summary: clampText(params.summary, 240) || params.action,
          createdAt: serverTimestamp(),
        });
      })
    );
  } catch (err) {
    console.warn(`Skipped CCV auditLog write (${params.action} -> ${params.targetId}):`, err);
  }
}

async function createCcvNotificationBestEffort(
  notif: Omit<CCVNotification, 'createdAt' | 'updatedAt'>
): Promise<CCVNotification | undefined> {
  if (!auth.currentUser || shouldQueueOfflineLocally() || !isValidFirestoreDocId(notif.id)) return undefined;
  try {
    const notifRef = doc(db, 'ccvNotifications', notif.id);
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        tx.set(notifRef, {
          orgId: ORG_ID,
          ccvId: notif.ccvId,
          ccvNumber: clampText(notif.ccvNumber, 32),
          area: clampText(notif.area, 120) || 'All Areas',
          salesmanName: clampText(notif.salesmanName, 100) || 'Unassigned',
          invoiceCount: Math.max(1, Number(notif.invoiceCount) || 1),
          totalAmount: Number(notif.totalAmount) || 0,
          message: clampText(notif.message, 300) || `${notif.ccvNumber} dispatched.`,
          status: 'delivered',
          sentAt: clampText(notif.sentAt, 40),
          deliveredAt: clampText(notif.deliveredAt || notif.sentAt, 40),
          createdBy: notif.createdBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      })
    );
    return notif;
  } catch (err) {
    console.warn(`Skipped CCV notification create (${notif.id}):`, err);
    return undefined;
  }
}

async function markCcvNotificationSeenBestEffort(params: {
  notification: CCVNotification;
  actorUid: string;
  actorName: string;
  nowIso: string;
}): Promise<void> {
  if (!auth.currentUser || shouldQueueOfflineLocally() || !isValidFirestoreDocId(params.notification.id)) return;
  try {
    await updateDoc(doc(db, 'ccvNotifications', params.notification.id), {
      status: 'seen',
      deliveredAt: clampText(params.notification.deliveredAt || params.nowIso, 40),
      seenAt: clampText(params.notification.seenAt || params.nowIso, 40),
      seenByUid: params.actorUid,
      seenByName: clampText(params.actorName, 100) || 'Staff',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(`Skipped CCV notification seen update (${params.notification.id}):`, err);
  }
}

async function syncInvoiceCcvLinksBestEffort(
  effectiveRole: UserRole,
  updates: Array<{ invoiceId?: string; ccvValue: string; collection?: 'invoices' | 'availabilities' }>
): Promise<void> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return;
  const seen = new Set<string>();
  const validUpdates = updates.filter((u) => {
    const col = u.collection || 'invoices';
    if (col === 'invoices' && effectiveRole !== 'admin') return false;
    if (col === 'availabilities' && effectiveRole !== 'admin' && effectiveRole !== 'manager') return false;
    const dedupeKey = `${col}:${u.invoiceId || ''}`;
    if (!isValidFirestoreDocId(u.invoiceId) || seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);
    return true;
  });
  if (validUpdates.length === 0) return;
  await Promise.all(
    validUpdates.map(async (u) => {
      const col = u.collection || 'invoices';
      try {
        await updateDoc(doc(db, col, u.invoiceId!), {
          ccv: clampText(u.ccvValue, 40),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn(`Skipped ${col} CCV back-link update for ${u.invoiceId}:`, err);
      }
    })
  );
}

function summarizeInvoices(invoices: CCVInvoiceRef[]) {
  let totalAmount = 0;
  let totalUnits = 0;
  let totalBonus = 0;
  for (const inv of invoices) {
    totalAmount += Number(inv.amount) || 0;
    for (const line of inv.items || []) {
      totalUnits += Number(line.qty) || 0;
      totalBonus += Number(line.bonus) || 0;
    }
  }
  return {
    invoiceCount: invoices.length,
    totalAmount: Number(totalAmount.toFixed(2)),
    totalUnits: Number(totalUnits.toFixed(2)),
    totalBonus: Number(totalBonus.toFixed(2)),
  };
}

function buildWarehouseMessage(ccvNumber: string, area: string, salesmanName: string, invoiceCount: number): string {
  return `${ccvNumber} has been created. Area: ${area || 'All Areas'}, Salesman: ${salesmanName || 'Unassigned'}, Invoices: ${invoiceCount}.`.slice(
    0,
    295
  );
}

async function callStaffCcvServerAction<T>(body: Record<string, unknown>): Promise<T> {
  const token = await getActiveBearerToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(resolveApiUrl('/api/erp/ccv/action'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }
  if (!res.ok) {
    throw new Error(typeof parsed.error === 'string' ? parsed.error : `CCV server action failed (${res.status})`);
  }
  return parsed as T;
}

export async function fetchCCVs(): Promise<CCVDocument[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  const path = 'ccvs';
  try {
    const q = query(collection(db, 'ccvs'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CCVDocument, 'id'>) }));
    return list.sort((a, b) => {
      const dateCmp = (b.ccvDate || '').localeCompare(a.ccvDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.ccvNumber || '').localeCompare(a.ccvNumber || '');
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCCVInvoiceLocks(): Promise<CCVInvoiceLock[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  const path = 'ccvInvoiceLocks';
  try {
    const q = query(collection(db, 'ccvInvoiceLocks'), where('orgId', '==', ORG_ID), limit(1500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CCVInvoiceLock, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCCVNotifications(): Promise<CCVNotification[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  const path = 'ccvNotifications';
  try {
    const q = query(collection(db, 'ccvNotifications'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CCVNotification, 'id'>) }));
    return list.sort((a, b) => (b.sentAt || '').localeCompare(a.sentAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchInvoiceItemsMapForCCV(
  invoiceIds: string[]
): Promise<Record<string, InvoiceItem[]>> {
  if (!auth.currentUser || shouldQueueOfflineLocally() || invoiceIds.length === 0) return {};
  const result: Record<string, InvoiceItem[]> = {};
  const uniqueIds = Array.from(
    new Set(invoiceIds.filter((id) => Boolean(id) && !id.startsWith('devo_inv_')))
  ).slice(0, 120);
  if (uniqueIds.length === 0) return result;
  const chunkSize = 15;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const snaps = await Promise.all(
      chunk.map(async (invId) => {
        try {
          const snap = await getDocs(collection(db, 'invoices', invId, 'items'));
          return {
            invId,
            items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceItem, 'id'>) })),
          };
        } catch {
          return { invId, items: [] as InvoiceItem[] };
        }
      })
    );
    for (const entry of snaps) {
      result[entry.invId] = entry.items;
    }
  }
  return result;
}

export interface CreateCCVInput {
  ccvDate: string;
  area: string;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName: string;
  remarks?: string;
  status: 'Draft' | 'Generated' | 'Sent to Warehouse';
  invoices: CCVInvoiceRef[];
  ccvPermissions?: CCVPermissionKey[];
}

export interface CCVMutationResult {
  ccv: CCVDocument;
  notification?: CCVNotification;
}

export async function createCCV(actor: ActorContext, input: CreateCCVInput): Promise<CCVMutationResult> {
  assertPortalWritable('Create CCV');
  if (!input.invoices || input.invoices.length === 0) {
    throw new Error('Select at least one unassigned invoice to create a CCV.');
  }

  if (isStaffServerSession()) {
    return callStaffCcvServerAction<CCVMutationResult>({
      op: 'create',
      input: {
        ccvDate: input.ccvDate,
        area: input.area,
        salesmanId: input.salesmanId,
        salesmanCode: input.salesmanCode,
        salesmanName: input.salesmanName,
        remarks: input.remarks,
        status: input.status,
        invoices: input.invoices,
      },
    });
  }

  if (!auth.currentUser) {
    throw new Error('Sign in online to create and lock invoices in a CCV.');
  }

  const nowIso = new Date().toISOString();
  const ccvDate = clampText(input.ccvDate, 20) || nowIso.slice(0, 10);
  const yearNum = Math.max(2000, Math.min(2100, Number(ccvDate.slice(0, 4)) || new Date().getFullYear()));
  const ccvId = makeCcvDocId('ccv');
  const counterId = `yr_${yearNum}`;
  const cleanInvoices = input.invoices
    .map((inv) => ({
      ...inv,
      lockId: isValidFirestoreDocId(inv.lockId) ? inv.lockId : makeCcvLockDocId(inv.invoiceKey),
    }))
    .filter((inv, idx, arr) => arr.findIndex((x) => x.lockId === inv.lockId) === idx);
  if (cleanInvoices.length === 0) {
    throw new Error('Select at least one valid invoice to create a CCV.');
  }
  if (cleanInvoices.length > 250) {
    throw new Error('A single CCV cannot contain more than 250 invoices.');
  }
  const metrics = summarizeInvoices(cleanInvoices);

  const effectiveUid = resolveEffectiveActorUid(actor);
  const effectiveRole = resolveEffectiveActorRole(actor);
  const actorName = clampText(actor.displayName, 100) || 'Staff';
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: input.status === 'Draft' ? 'create' : input.status === 'Sent to Warehouse' ? 'send_warehouse' : 'generate',
    actorUid: effectiveUid,
    actorName,
    actorRole: effectiveRole,
    at: nowIso,
    details: `${input.status} created with ${cleanInvoices.length} invoice(s), Rs. ${metrics.totalAmount.toLocaleString('en-US')}`,
  };

  let createdCcv!: CCVDocument;
  let pendingNotif: Omit<CCVNotification, 'createdAt' | 'updatedAt'> | undefined;
  let currentStage = `ccvs/${ccvId}`;

  try {
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        currentStage = `ccvCounters/${counterId}`;
        // 1. Read counter & all requested invoice locks FIRST (Firestore transactions require all reads before writes)
        const counterRef = doc(db, 'ccvCounters', counterId);
        const counterSnap = await tx.get(counterRef);

        const lockRefs = cleanInvoices.map((inv) => doc(db, 'ccvInvoiceLocks', inv.lockId));
        const lockSnaps = await Promise.all(lockRefs.map((ref) => tx.get(ref)));

        // Strict database-level uniqueness verification
        for (let i = 0; i < lockSnaps.length; i += 1) {
          const snap = lockSnaps[i];
          const inv = cleanInvoices[i];
          if (snap.exists()) {
            const lockData = snap.data() as CCVInvoiceLock;
            throw new Error(
              `Invoice #${inv.invoiceNo} is already locked in active CCV ${lockData.ccvNumber}. Concurrent duplicate assignment blocked.`
            );
          }
        }

        const nextSeq = counterSnap.exists()
          ? Math.max(1, Number((counterSnap.data() as { lastSequence?: number }).lastSequence || 0) + 1)
          : 1;
        const ccvNumber = formatCcvNumber(yearNum, nextSeq);

        // 2. Write atomic sequence counter
        const counterPayload = {
          orgId: ORG_ID,
          year: yearNum,
          lastSequence: nextSeq,
          updatedBy: effectiveUid,
          updatedAt: serverTimestamp(),
        };
        if (counterSnap.exists()) {
          tx.update(counterRef, counterPayload);
        } else {
          tx.set(counterRef, counterPayload);
        }

        // 3. Write CCV Document
        currentStage = `ccvs/${ccvId}`;
        const ccvPayload: Record<string, unknown> = {
          orgId: ORG_ID,
          ccvNumber,
          year: yearNum,
          sequence: nextSeq,
          ccvDate,
          area: clampText(input.area, 120) || 'All Areas',
          salesmanName: clampText(input.salesmanName, 100) || 'Unassigned',
          status: input.status,
          isLocked: false,
          invoices: cleanInvoices,
          invoiceCount: metrics.invoiceCount,
          totalAmount: metrics.totalAmount,
          totalUnits: metrics.totalUnits,
          totalBonus: metrics.totalBonus,
          auditTrail: [auditEntry],
          createdBy: effectiveUid,
          createdByName: actorName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (input.salesmanId?.trim()) ccvPayload.salesmanId = clampText(input.salesmanId, 128);
        if (input.salesmanCode?.trim()) ccvPayload.salesmanCode = clampText(input.salesmanCode, 40);
        if (input.remarks && input.remarks.trim()) {
          ccvPayload.remarks = clampText(input.remarks, 500);
        }
        if (input.status === 'Generated' || input.status === 'Sent to Warehouse') {
          ccvPayload.sentToWarehouseAt = nowIso;
          ccvPayload.deliveredToWarehouseAt = nowIso;
        }

        tx.set(doc(db, 'ccvs', ccvId), ccvPayload);

        // 4. Create strict 1-invoice-1-CCV DB lock docs (invoice.ccv is written only when CCV is closed/Handed Over)
        for (let i = 0; i < cleanInvoices.length; i += 1) {
          const inv = cleanInvoices[i];
          currentStage = `ccvInvoiceLocks/${inv.lockId}`;
          tx.set(
            lockRefs[i],
            buildLockPayload({
              inv,
              ccvId,
              ccvNumber,
              ccvStatus: input.status,
              lockedByUid: effectiveUid,
              lockedAt: nowIso,
            })
          );
        }

        if (input.status === 'Generated' || input.status === 'Sent to Warehouse') {
          const notifId = makeCcvDocId('ccvn');
          const message = buildWarehouseMessage(
            ccvNumber,
            clampText(input.area, 120),
            clampText(input.salesmanName, 100),
            cleanInvoices.length
          );
          pendingNotif = {
            id: notifId,
            orgId: ORG_ID,
            ccvId,
            ccvNumber,
            area: clampText(input.area, 120) || 'All Areas',
            salesmanName: clampText(input.salesmanName, 100) || 'Unassigned',
            invoiceCount: cleanInvoices.length,
            totalAmount: metrics.totalAmount,
            message,
            status: 'delivered',
            sentAt: nowIso,
            deliveredAt: nowIso,
            createdBy: effectiveUid,
          };
        }

        createdCcv = {
          id: ccvId,
          orgId: ORG_ID,
          ccvNumber,
          year: yearNum,
          sequence: nextSeq,
          ccvDate,
          area: clampText(input.area, 120) || 'All Areas',
          salesmanId: input.salesmanId ? clampText(input.salesmanId, 128) : undefined,
          salesmanCode: input.salesmanCode ? clampText(input.salesmanCode, 40) : undefined,
          salesmanName: clampText(input.salesmanName, 100) || 'Unassigned',
          remarks: input.remarks ? clampText(input.remarks, 500) : undefined,
          status: input.status,
          isLocked: false,
          invoices: cleanInvoices,
          invoiceCount: metrics.invoiceCount,
          totalAmount: metrics.totalAmount,
          totalUnits: metrics.totalUnits,
          totalBonus: metrics.totalBonus,
          sentToWarehouseAt:
            input.status === 'Generated' || input.status === 'Sent to Warehouse' ? nowIso : undefined,
          deliveredToWarehouseAt:
            input.status === 'Generated' || input.status === 'Sent to Warehouse' ? nowIso : undefined,
          auditTrail: [auditEntry],
          createdBy: effectiveUid,
          createdByName: actorName,
        };
      })
    );

    const createdNotif = pendingNotif ? await createCcvNotificationBestEffort(pendingNotif) : undefined;
    void writeAuditLogBestEffort({
      actorUid: effectiveUid,
      actorName,
      actorRole: effectiveRole,
      action: 'CREATE_CCV',
      targetId: ccvId,
      summary: `Created ${createdCcv.ccvNumber} (${input.status}) with ${cleanInvoices.length} invoices (${metrics.totalAmount.toLocaleString('en-US')})`,
    });

    const availLinksToSet = cleanInvoices
      .filter((inv) => inv.source === 'availability' && Boolean(inv.invoiceId))
      .map((inv) => ({
        invoiceId: inv.invoiceId,
        ccvValue: createdCcv.ccvNumber,
        collection: 'availabilities' as const,
      }));
    if (availLinksToSet.length > 0) {
      await syncInvoiceCcvLinksBestEffort(effectiveRole, availLinksToSet);
    }

    return { ccv: createdCcv, notification: createdNotif };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already locked')) {
      throw error;
    }
    if (isPermissionDeniedError(error)) {
      const diag = diagnoseCcvRuleMismatch('create', null, currentStage);
      console.error('CCV create permission diagnosis:', diag);
      handleFirestoreError(
        new Error(`${error instanceof Error ? error.message : String(error)} [${diag}]`),
        OperationType.CREATE,
        `ccvs/${ccvId}`
      );
    }
    handleFirestoreError(error, OperationType.CREATE, `ccvs/${ccvId}`);
  }
}

export async function updateCCVDetails(
  actor: ActorContext,
  existingCcv: CCVDocument,
  updates: {
    ccvDate: string;
    area: string;
    salesmanId?: string;
    salesmanCode?: string;
    salesmanName: string;
    remarks?: string;
    status: 'Draft' | 'Generated' | 'Sent to Warehouse';
    invoices: CCVInvoiceRef[];
    ccvPermissions?: CCVPermissionKey[];
  }
): Promise<CCVMutationResult> {
  assertPortalWritable('Update CCV');
  validateCcvTransition({
    ccv: existingCcv,
    operation: updates.status === 'Sent to Warehouse' ? 'send_warehouse' : 'edit',
    actorRole: actor.role,
    ccvPermissions: updates.ccvPermissions,
  });

  if (!updates.invoices || updates.invoices.length === 0) {
    throw new Error('At least one invoice must remain in a CCV (use Cancel instead to empty it).');
  }

  if (isStaffServerSession()) {
    return callStaffCcvServerAction<CCVMutationResult>({
      op: 'edit',
      ccvId: existingCcv.id,
      input: updates,
    });
  }

  if (!auth.currentUser) {
    throw new Error('Sign in online to edit a CCV.');
  }

  const nowIso = new Date().toISOString();
  const cleanInvoices = updates.invoices
    .map((inv) => ({
      ...inv,
      lockId: isValidFirestoreDocId(inv.lockId) ? inv.lockId : makeCcvLockDocId(inv.invoiceKey),
    }))
    .filter((inv, idx, arr) => arr.findIndex((x) => x.lockId === inv.lockId) === idx);
  if (cleanInvoices.length === 0) {
    throw new Error('At least one invoice must remain in a CCV (use Cancel instead to empty it).');
  }
  if (cleanInvoices.length > 250) {
    throw new Error('A single CCV cannot contain more than 250 invoices.');
  }
  const metrics = summarizeInvoices(cleanInvoices);

  const oldLockIds = new Set(
    (existingCcv.invoices || []).map((i) => (isValidFirestoreDocId(i.lockId) ? i.lockId : makeCcvLockDocId(i.invoiceKey)))
  );
  const newLockIds = new Set(cleanInvoices.map((i) => i.lockId));

  const removedInvoices = (existingCcv.invoices || [])
    .map((inv) => ({
      inv,
      lockId: isValidFirestoreDocId(inv.lockId) ? inv.lockId : makeCcvLockDocId(inv.invoiceKey),
    }))
    .filter((x) => !newLockIds.has(x.lockId))
    .filter((x, idx, arr) => arr.findIndex((y) => y.lockId === x.lockId) === idx);
  const addedInvoices = cleanInvoices.filter((inv) => !oldLockIds.has(inv.lockId));

  const effectiveUid = resolveEffectiveActorUid(actor);
  const effectiveRole = resolveEffectiveActorRole(actor);
  const actorName = clampText(actor.displayName, 100) || 'Staff';
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: updates.status === 'Sent to Warehouse' ? 'send_warehouse' : 'edit',
    actorUid: effectiveUid,
    actorName,
    actorRole: effectiveRole,
    at: nowIso,
    details: `Updated ${existingCcv.ccvNumber} -> ${updates.status} (${cleanInvoices.length} invoices, +${addedInvoices.length}/-${removedInvoices.length})`,
  };

  let updatedCcv!: CCVDocument;
  let pendingNotif: Omit<CCVNotification, 'createdAt' | 'updatedAt'> | undefined;
  let lastLiveCcv: (Partial<CCVDocument> & Record<string, unknown>) | null = existingCcv as unknown as Partial<CCVDocument> & Record<string, unknown>;
  let currentStage = `ccvs/${existingCcv.id}`;
  const invoiceBackLinksToClear: Array<{
    invoiceId?: string;
    ccvValue: string;
    collection?: 'invoices' | 'availabilities';
  }> = [];

  try {
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        currentStage = `ccvs/${existingCcv.id}`;
        const ccvRef = doc(db, 'ccvs', existingCcv.id);
        const ccvSnap = await tx.get(ccvRef);
        if (!ccvSnap.exists()) throw new Error('CCV not found.');
        const rawData = ccvSnap.data() as Record<string, unknown>;
        lastLiveCcv = rawData as Partial<CCVDocument> & Record<string, unknown>;
        const liveCcv = { id: ccvSnap.id, ...(rawData as Omit<CCVDocument, 'id'>) };

        if (liveCcv.isLocked || liveCcv.status === 'Handed Over' || liveCcv.status === 'Cancelled') {
          throw new Error(`${liveCcv.ccvNumber} cannot be edited in status ${liveCcv.status}.`);
        }

        // Read all candidate lock docs first (all reads before writes)
        const addedRefs = addedInvoices.map((inv) => doc(db, 'ccvInvoiceLocks', inv.lockId));
        const addedSnaps = await Promise.all(addedRefs.map((r) => tx.get(r)));
        const existingLockMap = new Map<string, { exists: boolean; data?: CCVInvoiceLock }>();
        for (let i = 0; i < addedSnaps.length; i += 1) {
          const snap = addedSnaps[i];
          if (snap.exists()) {
            const lockData = snap.data() as CCVInvoiceLock;
            if (lockData.ccvId !== liveCcv.id) {
              throw new Error(
                `Invoice #${addedInvoices[i].invoiceNo} is already locked in active CCV ${lockData.ccvNumber}.`
              );
            }
            existingLockMap.set(addedInvoices[i].lockId, { exists: true, data: lockData });
          } else {
            existingLockMap.set(addedInvoices[i].lockId, { exists: false });
          }
        }

        const removedLockRefs = removedInvoices.map((rem) => doc(db, 'ccvInvoiceLocks', rem.lockId));
        const removedLockSnaps = await Promise.all(removedLockRefs.map((r) => tx.get(r)));

        const keptInvoices = cleanInvoices.filter((inv) => oldLockIds.has(inv.lockId));
        const keptLockSnaps = await Promise.all(
          keptInvoices.map((inv) => tx.get(doc(db, 'ccvInvoiceLocks', inv.lockId)))
        );
        keptInvoices.forEach((inv, idx) => {
          const s = keptLockSnaps[idx];
          existingLockMap.set(inv.lockId, {
            exists: s?.exists() ?? false,
            data: s?.exists() ? (s.data() as CCVInvoiceLock) : undefined,
          });
        });

        const nextAudit = [...(liveCcv.auditTrail || []), auditEntry].slice(-200);
        const shouldSendNotif =
          (updates.status === 'Generated' || updates.status === 'Sent to Warehouse') &&
          !liveCcv.sentToWarehouseAt;

        const patch: Record<string, unknown> = {
          ...buildLegacyCcvCleanupPatch(rawData),
          ccvDate: clampText(updates.ccvDate, 20) || liveCcv.ccvDate,
          area: clampText(updates.area, 120) || 'All Areas',
          salesmanName: clampText(updates.salesmanName, 100) || 'Unassigned',
          remarks: clampText(updates.remarks, 500),
          status: updates.status,
          invoices: cleanInvoices,
          invoiceCount: metrics.invoiceCount,
          totalAmount: metrics.totalAmount,
          totalUnits: metrics.totalUnits,
          totalBonus: metrics.totalBonus,
          auditTrail: nextAudit,
          updatedAt: serverTimestamp(),
        };
        if (updates.salesmanId?.trim()) patch.salesmanId = clampText(updates.salesmanId, 128);
        if (updates.salesmanCode?.trim()) patch.salesmanCode = clampText(updates.salesmanCode, 40);
        if (shouldSendNotif) {
          patch.sentToWarehouseAt = nowIso;
          patch.deliveredToWarehouseAt = nowIso;
        }

        currentStage = `ccvs/${existingCcv.id}`;
        tx.update(ccvRef, patch);

        // Delete removed locks owned by this CCV & queue invoice ccv back-link clears post-tx
        for (let i = 0; i < removedInvoices.length; i += 1) {
          const rem = removedInvoices[i];
          const snap = removedLockSnaps[i];
          if (snap?.exists() && (snap.data() as CCVInvoiceLock).ccvId === liveCcv.id) {
            currentStage = `ccvInvoiceLocks/${rem.lockId}`;
            tx.delete(removedLockRefs[i]);
          }
          if (rem.inv.source === 'manual_invoice' && rem.inv.invoiceId) {
            invoiceBackLinksToClear.push({ invoiceId: rem.inv.invoiceId, ccvValue: '', collection: 'invoices' });
          } else if (rem.inv.source === 'availability' && rem.inv.invoiceId) {
            invoiceBackLinksToClear.push({ invoiceId: rem.inv.invoiceId, ccvValue: '', collection: 'availabilities' });
          }
        }

        // Safely create missing locks OR update existing owned locks (never tx.set over an existing doc!)
        for (const inv of cleanInvoices) {
          const ref = doc(db, 'ccvInvoiceLocks', inv.lockId);
          const meta = existingLockMap.get(inv.lockId);
          currentStage = `ccvInvoiceLocks/${inv.lockId}`;
          if (meta?.exists) {
            if (meta.data?.ccvId === liveCcv.id && !hasInvalidLockData(meta.data)) {
              tx.update(ref, { ccvStatus: updates.status, updatedAt: serverTimestamp() });
            }
          } else {
            tx.set(
              ref,
              buildLockPayload({
                inv,
                ccvId: liveCcv.id,
                ccvNumber: liveCcv.ccvNumber,
                ccvStatus: updates.status,
                lockedByUid: effectiveUid,
                lockedAt: nowIso,
              })
            );
          }
        }

        if (shouldSendNotif) {
          const notifId = makeCcvDocId('ccvn');
          const message = buildWarehouseMessage(
            liveCcv.ccvNumber,
            clampText(updates.area, 120),
            clampText(updates.salesmanName, 100),
            cleanInvoices.length
          );
          pendingNotif = {
            id: notifId,
            orgId: ORG_ID,
            ccvId: liveCcv.id,
            ccvNumber: liveCcv.ccvNumber,
            area: clampText(updates.area, 120) || 'All Areas',
            salesmanName: clampText(updates.salesmanName, 100) || 'Unassigned',
            invoiceCount: cleanInvoices.length,
            totalAmount: metrics.totalAmount,
            message,
            status: 'delivered',
            sentAt: nowIso,
            deliveredAt: nowIso,
            createdBy: effectiveUid,
          };
        }

        updatedCcv = {
          ...liveCcv,
          ccvDate: patch.ccvDate as string,
          area: patch.area as string,
          salesmanName: patch.salesmanName as string,
          remarks: updates.remarks,
          status: updates.status,
          invoices: cleanInvoices,
          invoiceCount: metrics.invoiceCount,
          totalAmount: metrics.totalAmount,
          totalUnits: metrics.totalUnits,
          totalBonus: metrics.totalBonus,
          sentToWarehouseAt: shouldSendNotif ? nowIso : liveCcv.sentToWarehouseAt,
          deliveredToWarehouseAt: shouldSendNotif ? nowIso : liveCcv.deliveredToWarehouseAt,
          auditTrail: nextAudit,
        };
      })
    );

    const createdNotif = pendingNotif ? await createCcvNotificationBestEffort(pendingNotif) : undefined;
    void writeAuditLogBestEffort({
      actorUid: effectiveUid,
      actorName,
      actorRole: effectiveRole,
      action: 'EDIT_CCV',
      targetId: updatedCcv.id,
      summary: `Edited ${updatedCcv.ccvNumber} (${updates.status}, ${cleanInvoices.length} inv)`,
    });
    const availLinksToSet = cleanInvoices
      .filter((inv) => inv.source === 'availability' && Boolean(inv.invoiceId))
      .map((inv) => ({
        invoiceId: inv.invoiceId,
        ccvValue: updatedCcv.ccvNumber,
        collection: 'availabilities' as const,
      }));
    const editBackLinks = [...invoiceBackLinksToClear, ...availLinksToSet];
    if (editBackLinks.length > 0) {
      await syncInvoiceCcvLinksBestEffort(effectiveRole, editBackLinks);
    }

    return { ccv: updatedCcv, notification: createdNotif };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already locked')) throw error;
    if (isPermissionDeniedError(error)) {
      const diag = diagnoseCcvRuleMismatch('edit', lastLiveCcv, currentStage);
      console.error('CCV edit permission diagnosis:', diag);
      handleFirestoreError(
        new Error(`${error instanceof Error ? error.message : String(error)} [${diag}]`),
        OperationType.UPDATE,
        `ccvs/${existingCcv.id}`
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${existingCcv.id}`);
  }
}

export async function updateCCVWarehouseStatus(
  actor: ActorContext,
  ccv: CCVDocument,
  nextStatus: 'Sent to Warehouse' | 'Received' | 'Picking' | 'Ready',
  notification?: CCVNotification,
  ccvPermissions?: CCVPermissionKey[]
): Promise<CCVDocument> {
  assertPortalWritable('CCV Status Update');
  const opMap: Record<'Sent to Warehouse' | 'Received' | 'Picking' | 'Ready', 'send_warehouse' | 'warehouse_received' | 'warehouse_picking' | 'warehouse_ready'> = {
    'Sent to Warehouse': 'send_warehouse',
    Received: 'warehouse_received',
    Picking: 'warehouse_picking',
    Ready: 'warehouse_ready',
  };

  validateCcvTransition({
    ccv,
    operation: opMap[nextStatus],
    actorRole: actor.role,
    ccvPermissions,
  });

  if (isStaffServerSession()) {
    const res = await callStaffCcvServerAction<{ ccv: CCVDocument }>({
      op: 'warehouse_status',
      ccvId: ccv.id,
      nextStatus,
      notificationId: notification?.id,
    });
    return res.ccv;
  }

  if (!auth.currentUser) throw new Error('Sign in online to update warehouse CCV status.');

  const effectiveUid = resolveEffectiveActorUid(actor);
  const effectiveRole = resolveEffectiveActorRole(actor);
  const actorName = clampText(actor.displayName, 100) || 'Staff';
  const nowIso = new Date().toISOString();
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: opMap[nextStatus],
    actorUid: effectiveUid,
    actorName,
    actorRole: effectiveRole,
    at: nowIso,
    details: `Warehouse status updated to ${nextStatus}`,
  };

  let result!: CCVDocument;
  let lastLiveCcv: (Partial<CCVDocument> & Record<string, unknown>) | null = ccv as unknown as Partial<CCVDocument> & Record<string, unknown>;
  let currentStage = `ccvs/${ccv.id}`;

  try {
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        currentStage = `ccvs/${ccv.id}`;
        const ccvRef = doc(db, 'ccvs', ccv.id);
        const snap = await tx.get(ccvRef);
        if (!snap.exists()) throw new Error('CCV not found.');
        const rawData = snap.data() as Record<string, unknown>;
        lastLiveCcv = rawData as Partial<CCVDocument> & Record<string, unknown>;
        const live = { id: snap.id, ...(rawData as Omit<CCVDocument, 'id'>) };
        if (live.isLocked || live.status === 'Handed Over' || live.status === 'Cancelled') {
          throw new Error(`${live.ccvNumber} is ${live.status} and locked.`);
        }

        const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
        const patch: Record<string, unknown> = {
          ...buildLegacyCcvCleanupPatch(rawData),
          status: nextStatus,
          auditTrail: nextAudit,
          updatedAt: serverTimestamp(),
        };
        if (nextStatus === 'Sent to Warehouse' && !live.sentToWarehouseAt) {
          patch.sentToWarehouseAt = nowIso;
          patch.deliveredToWarehouseAt = nowIso;
        }
        if (nextStatus === 'Received') {
          patch.receivedAt = live.receivedAt || nowIso;
          patch.seenByWarehouseAt = live.seenByWarehouseAt || nowIso;
        }
        if (nextStatus === 'Picking') {
          patch.receivedAt = live.receivedAt || nowIso;
          patch.seenByWarehouseAt = live.seenByWarehouseAt || nowIso;
          patch.pickingStartedAt = live.pickingStartedAt || nowIso;
        }
        if (nextStatus === 'Ready') {
          patch.receivedAt = live.receivedAt || nowIso;
          patch.seenByWarehouseAt = live.seenByWarehouseAt || nowIso;
          patch.pickingStartedAt = live.pickingStartedAt || nowIso;
          patch.readyAt = nowIso;
        }

        currentStage = `ccvs/${ccv.id}`;
        tx.update(ccvRef, patch);

        result = {
          ...live,
          status: nextStatus,
          sentToWarehouseAt: (patch.sentToWarehouseAt as string) || live.sentToWarehouseAt,
          deliveredToWarehouseAt: (patch.deliveredToWarehouseAt as string) || live.deliveredToWarehouseAt,
          seenByWarehouseAt: (patch.seenByWarehouseAt as string) || live.seenByWarehouseAt,
          receivedAt: (patch.receivedAt as string) || live.receivedAt,
          pickingStartedAt: (patch.pickingStartedAt as string) || live.pickingStartedAt,
          readyAt: (patch.readyAt as string) || live.readyAt,
          auditTrail: nextAudit,
        };
      })
    );

    void syncCcvLockStatusesBestEffort({
      invoices: result.invoices || [],
      ccvId: result.id,
      ccvNumber: result.ccvNumber,
      ccvStatus: nextStatus,
      actorUid: effectiveUid,
      nowIso,
    });

    if (notification) {
      void markCcvNotificationSeenBestEffort({
        notification,
        actorUid: effectiveUid,
        actorName,
        nowIso,
      });
    }

    return result;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const diag = diagnoseCcvRuleMismatch(`warehouse_status:${nextStatus}`, lastLiveCcv, currentStage);
      console.error('CCV warehouse status permission diagnosis:', diag);
      handleFirestoreError(
        new Error(`${error instanceof Error ? error.message : String(error)} [${diag}]`),
        OperationType.UPDATE,
        `ccvs/${ccv.id}`
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export async function markCCVNotificationSeen(
  actor: ActorContext,
  notification: CCVNotification
): Promise<CCVNotification> {
  if (notification.status === 'seen' && notification.seenAt) return notification;
  const nowIso = new Date().toISOString();

  if (isStaffServerSession()) {
    const res = await callStaffCcvServerAction<{ notification: CCVNotification }>({
      op: 'mark_seen',
      notificationId: notification.id,
      ccvId: notification.ccvId,
    });
    return res.notification;
  }

  if (!auth.currentUser) return notification;

  const effectiveUid = resolveEffectiveActorUid(actor);
  const actorName = clampText(actor.displayName, 100) || 'Warehouse';
  try {
    await runTransaction(db, async (tx) => {
      const notifRef = doc(db, 'ccvNotifications', notification.id);
      const ccvRef = doc(db, 'ccvs', notification.ccvId);
      const [nSnap, cSnap] = await Promise.all([tx.get(notifRef), tx.get(ccvRef)]);
      if (nSnap.exists()) {
        tx.update(notifRef, {
          status: 'seen',
          deliveredAt: clampText(notification.deliveredAt || nowIso, 40),
          seenAt: clampText(notification.seenAt || nowIso, 40),
          seenByUid: effectiveUid,
          seenByName: actorName,
          updatedAt: serverTimestamp(),
        });
      }
      if (cSnap.exists()) {
        const live = cSnap.data() as CCVDocument;
        if (!live.seenByWarehouseAt) {
          tx.update(ccvRef, {
            seenByWarehouseAt: nowIso,
            deliveredToWarehouseAt: live.deliveredToWarehouseAt || nowIso,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
    return {
      ...notification,
      status: 'seen',
      deliveredAt: notification.deliveredAt || nowIso,
      seenAt: notification.seenAt || nowIso,
      seenByUid: effectiveUid,
      seenByName: actorName,
    };
  } catch {
    return notification;
  }
}

export async function handoverCCV(
  actor: ActorContext,
  ccv: CCVDocument,
  handoverInput: {
    receiverName: string;
    receiverType: 'salesman' | 'staff' | 'custom';
    receiverMobile?: string;
    signatureDataUrl?: string;
    receivingPhotoDataUrl?: string;
    receivingProofType?: 'signature' | 'photo' | 'both' | 'otp' | 'none';
    otpCode?: string;
    remarks?: string;
  },
  ccvPermissions?: CCVPermissionKey[]
): Promise<CCVDocument> {
  validateCcvTransition({
    ccv,
    operation: 'handover',
    actorRole: actor.role,
    ccvPermissions,
  });

  if (!handoverInput.receiverName || !handoverInput.receiverName.trim()) {
    throw new Error('Receiver name is required to complete handover.');
  }

  if (isStaffServerSession()) {
    const res = await callStaffCcvServerAction<{ ccv: CCVDocument }>({
      op: 'handover',
      ccvId: ccv.id,
      handover: handoverInput,
    });
    return res.ccv;
  }

  if (!auth.currentUser) throw new Error('Sign in online to complete CCV handover.');

  const effectiveUid = resolveEffectiveActorUid(actor);
  const actorName = clampText(actor.displayName, 100) || 'Staff';
  const nowIso = new Date().toISOString();
  const safeReceiverType: 'salesman' | 'staff' | 'custom' =
    handoverInput.receiverType === 'salesman' ||
    handoverInput.receiverType === 'staff' ||
    handoverInput.receiverType === 'custom'
      ? handoverInput.receiverType
      : 'custom';
  const handoverInfo: CCVHandoverInfo = {
    receiverName: clampText(handoverInput.receiverName, 120),
    receiverType: safeReceiverType,
    handoverAt: nowIso,
    handedOverByUid: effectiveUid,
    handedOverByName: actorName,
  };
  if (handoverInput.receiverMobile?.trim()) {
    handoverInfo.receiverMobile = clampText(handoverInput.receiverMobile, 40);
  }
  if (handoverInput.signatureDataUrl?.trim()) {
    const sig = handoverInput.signatureDataUrl.trim();
    if (isValidImageDataUrl(sig, MAX_SIGNATURE_DATA_URL_LEN)) {
      handoverInfo.signatureDataUrl = sig;
    }
  }
  if (handoverInput.receivingPhotoDataUrl?.trim()) {
    const photo = handoverInput.receivingPhotoDataUrl.trim();
    if (isValidImageDataUrl(photo, MAX_RECEIVING_PHOTO_DATA_URL_LEN)) {
      handoverInfo.receivingPhotoDataUrl = photo;
    }
  }
  if (handoverInput.otpCode?.trim()) {
    handoverInfo.otpCode = clampText(handoverInput.otpCode, 16);
  }
  const hasSig = Boolean(handoverInfo.signatureDataUrl);
  const hasPhoto = Boolean(handoverInfo.receivingPhotoDataUrl);
  handoverInfo.receivingProofType =
    hasSig && hasPhoto
      ? 'both'
      : hasSig
      ? 'signature'
      : hasPhoto
      ? 'photo'
      : handoverInfo.otpCode
      ? 'otp'
      : 'none';
  if (handoverInput.remarks?.trim()) {
    handoverInfo.remarks = clampText(handoverInput.remarks, 300);
  }

  const effectiveRole = resolveEffectiveActorRole(actor);
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'handover',
    actorUid: effectiveUid,
    actorName,
    actorRole: effectiveRole,
    at: nowIso,
    details: `Handed Over to ${handoverInfo.receiverName}${handoverInfo.receiverMobile ? ` (${handoverInfo.receiverMobile})` : ''} [Proof: ${handoverInfo.receivingProofType}]; CCV locked.`,
  };

  let updated!: CCVDocument;
  let lastLiveCcv: (Partial<CCVDocument> & Record<string, unknown>) | null = ccv as unknown as Partial<CCVDocument> & Record<string, unknown>;
  let currentStage = `ccvs/${ccv.id}`;
  let invoiceBackLinksToSet: Array<{
    invoiceId?: string;
    ccvValue: string;
    collection?: 'invoices' | 'availabilities';
  }> = [];

  try {
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        currentStage = `ccvs/${ccv.id}`;
        const ccvRef = doc(db, 'ccvs', ccv.id);
        const snap = await tx.get(ccvRef);
        if (!snap.exists()) throw new Error('CCV not found.');
        const rawData = snap.data() as Record<string, unknown>;
        lastLiveCcv = rawData as Partial<CCVDocument> & Record<string, unknown>;
        const live = { id: snap.id, ...(rawData as Omit<CCVDocument, 'id'>) };
        if (live.isLocked || live.status === 'Handed Over' || live.status === 'Cancelled') {
          throw new Error(`${live.ccvNumber} is already ${live.status}.`);
        }

        const invoicesList = live.invoices || [];
        invoiceBackLinksToSet = invoicesList
          .filter((inv) => (inv.source === 'manual_invoice' || inv.source === 'availability') && Boolean(inv.invoiceId))
          .map((inv) => ({
            invoiceId: inv.invoiceId,
            ccvValue: live.ccvNumber,
            collection: inv.source === 'availability' ? ('availabilities' as const) : ('invoices' as const),
          }));

        const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
        currentStage = `ccvs/${ccv.id}`;
        tx.update(ccvRef, {
          ...buildLegacyCcvCleanupPatch(rawData),
          status: 'Handed Over',
          isLocked: true,
          handover: handoverInfo,
          auditTrail: nextAudit,
          updatedAt: serverTimestamp(),
        });

        updated = {
          ...live,
          status: 'Handed Over',
          isLocked: true,
          handover: handoverInfo,
          auditTrail: nextAudit,
        };
      })
    );

    void syncCcvLockStatusesBestEffort({
      invoices: updated.invoices || [],
      ccvId: updated.id,
      ccvNumber: updated.ccvNumber,
      ccvStatus: 'Handed Over',
      actorUid: effectiveUid,
      nowIso,
    });
    void writeAuditLogBestEffort({
      actorUid: effectiveUid,
      actorName,
      actorRole: effectiveRole,
      action: 'HANDOVER_CCV',
      targetId: updated.id,
      summary: `Handed over ${updated.ccvNumber} to ${handoverInfo.receiverName} (Locked)`,
    });
    if (invoiceBackLinksToSet.length > 0) {
      await syncInvoiceCcvLinksBestEffort(effectiveRole, invoiceBackLinksToSet);
    }

    return updated;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const diag = diagnoseCcvRuleMismatch('handover', lastLiveCcv, currentStage, handoverInfo);
      const ctx = await collectLivePermissionContext(lastLiveCcv, handoverInfo);
      const fullDiag = ctx ? `${diag}; ctx: ${ctx}` : diag;
      console.error('CCV handover permission diagnosis:', fullDiag);
      handleFirestoreError(
        new Error(`${error instanceof Error ? error.message : String(error)} [${fullDiag}]`),
        OperationType.UPDATE,
        `ccvs/${ccv.id}`
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export async function cancelCCV(
  actor: ActorContext,
  ccv: CCVDocument,
  reason: string,
  ccvPermissions?: CCVPermissionKey[]
): Promise<CCVDocument> {
  assertPortalWritable('Cancel CCV');
  validateCcvTransition({
    ccv,
    operation: 'cancel',
    actorRole: actor.role,
    ccvPermissions,
    reason,
  });

  if (isStaffServerSession()) {
    const res = await callStaffCcvServerAction<{ ccv: CCVDocument }>({
      op: 'cancel',
      ccvId: ccv.id,
      reason,
    });
    return res.ccv;
  }

  if (!auth.currentUser) throw new Error('Sign in online to cancel a CCV.');

  const effectiveUid = resolveEffectiveActorUid(actor);
  const effectiveRole = resolveEffectiveActorRole(actor);
  const actorName = clampText(actor.displayName, 100) || 'Staff';
  const nowIso = new Date().toISOString();
  const cleanReason = clampText(reason, 500);
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'cancel',
    actorUid: effectiveUid,
    actorName,
    actorRole: effectiveRole,
    at: nowIso,
    reason: cleanReason,
    details: `Cancelled ${ccv.ccvNumber}; released ${ccv.invoices.length} invoice lock(s).`,
  };

  let cancelled!: CCVDocument;
  let lastLiveCcv: (Partial<CCVDocument> & Record<string, unknown>) | null = ccv as unknown as Partial<CCVDocument> & Record<string, unknown>;
  let currentStage = `ccvs/${ccv.id}`;
  let invoiceBackLinksToClear: Array<{
    invoiceId?: string;
    ccvValue: string;
    collection?: 'invoices' | 'availabilities';
  }> = [];

  try {
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        currentStage = `ccvs/${ccv.id}`;
        const ccvRef = doc(db, 'ccvs', ccv.id);
        const snap = await tx.get(ccvRef);
        if (!snap.exists()) throw new Error('CCV not found.');
        const rawData = snap.data() as Record<string, unknown>;
        lastLiveCcv = rawData as Partial<CCVDocument> & Record<string, unknown>;
        const live = { id: snap.id, ...(rawData as Omit<CCVDocument, 'id'>) };
        if (live.isLocked || live.status === 'Handed Over') {
          throw new Error(`${live.ccvNumber} is Handed Over and locked. Reopen before cancelling.`);
        }
        if (live.status === 'Cancelled') {
          throw new Error(`${live.ccvNumber} is already Cancelled.`);
        }

        const uniqueInvoices = (live.invoices || [])
          .map((inv) => ({
            inv,
            lockId: isValidFirestoreDocId(inv.lockId) ? inv.lockId : makeCcvLockDocId(inv.invoiceKey),
          }))
          .filter((x, idx, arr) => arr.findIndex((y) => y.lockId === x.lockId) === idx);
        const lockRefs = uniqueInvoices.map((x) => doc(db, 'ccvInvoiceLocks', x.lockId));
        const lockSnaps = await Promise.all(lockRefs.map((ref) => tx.get(ref)));

        invoiceBackLinksToClear = (live.invoices || [])
          .filter((inv) => (inv.source === 'manual_invoice' || inv.source === 'availability') && Boolean(inv.invoiceId))
          .map((inv) => ({
            invoiceId: inv.invoiceId,
            ccvValue: '',
            collection: inv.source === 'availability' ? ('availabilities' as const) : ('invoices' as const),
          }));

        const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
        currentStage = `ccvs/${ccv.id}`;
        tx.update(ccvRef, {
          ...buildLegacyCcvCleanupPatch(rawData),
          status: 'Cancelled',
          isLocked: false,
          cancelledAt: nowIso,
          cancelledBy: effectiveUid,
          cancellationReason: cleanReason,
          auditTrail: nextAudit,
          updatedAt: serverTimestamp(),
        });

        // Release all invoice locks owned by this CCV so invoices become unassigned again
        for (let i = 0; i < uniqueInvoices.length; i += 1) {
          const lockSnap = lockSnaps[i];
          if (lockSnap?.exists() && (lockSnap.data() as CCVInvoiceLock).ccvId === live.id) {
            currentStage = `ccvInvoiceLocks/${uniqueInvoices[i].lockId}`;
            tx.delete(lockRefs[i]);
          }
        }

        cancelled = {
          ...live,
          status: 'Cancelled',
          isLocked: false,
          cancelledAt: nowIso,
          cancelledBy: effectiveUid,
          cancellationReason: cleanReason,
          auditTrail: nextAudit,
        };
      })
    );

    void writeAuditLogBestEffort({
      actorUid: effectiveUid,
      actorName,
      actorRole: effectiveRole,
      action: 'CANCEL_CCV',
      targetId: cancelled.id,
      summary: `Cancelled ${cancelled.ccvNumber}: ${cleanReason}`,
    });
    if (invoiceBackLinksToClear.length > 0) {
      await syncInvoiceCcvLinksBestEffort(effectiveRole, invoiceBackLinksToClear);
    }

    return cancelled;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const diag = diagnoseCcvRuleMismatch('cancel', lastLiveCcv, currentStage);
      console.error('CCV cancel permission diagnosis:', diag);
      handleFirestoreError(
        new Error(`${error instanceof Error ? error.message : String(error)} [${diag}]`),
        OperationType.UPDATE,
        `ccvs/${ccv.id}`
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export async function reopenCCV(
  actor: ActorContext,
  ccv: CCVDocument,
  reason: string,
  ccvPermissions?: CCVPermissionKey[]
): Promise<CCVDocument> {
  assertPortalWritable('Reopen CCV');
  validateCcvTransition({
    ccv,
    operation: 'reopen',
    actorRole: actor.role,
    ccvPermissions,
    reason,
  });

  if (isStaffServerSession()) {
    const res = await callStaffCcvServerAction<{ ccv: CCVDocument }>({
      op: 'reopen',
      ccvId: ccv.id,
      reason,
    });
    return res.ccv;
  }

  if (!auth.currentUser) throw new Error('Sign in online to reopen a Handed Over CCV.');

  const effectiveUid = resolveEffectiveActorUid(actor);
  const effectiveRole = resolveEffectiveActorRole(actor);
  const actorName = clampText(actor.displayName, 100) || 'Staff';
  const nowIso = new Date().toISOString();
  const cleanReason = clampText(reason, 500);
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'reopen',
    actorUid: effectiveUid,
    actorName,
    actorRole: effectiveRole,
    at: nowIso,
    reason: cleanReason,
    details: `Reopened locked CCV ${ccv.ccvNumber} back to Ready.`,
  };

  let reopened!: CCVDocument;
  let lastLiveCcv: (Partial<CCVDocument> & Record<string, unknown>) | null = ccv as unknown as Partial<CCVDocument> & Record<string, unknown>;
  let currentStage = `ccvs/${ccv.id}`;
  let invoiceBackLinksToClear: Array<{
    invoiceId?: string;
    ccvValue: string;
    collection?: 'invoices' | 'availabilities';
  }> = [];

  try {
    await runCcvTxWithTokenRetry(() =>
      runTransaction(db, async (tx) => {
        currentStage = `ccvs/${ccv.id}`;
        const ccvRef = doc(db, 'ccvs', ccv.id);
        const snap = await tx.get(ccvRef);
        if (!snap.exists()) throw new Error('CCV not found.');
        const rawData = snap.data() as Record<string, unknown>;
        lastLiveCcv = rawData as Partial<CCVDocument> & Record<string, unknown>;
        const live = { id: snap.id, ...(rawData as Omit<CCVDocument, 'id'>) };
        if (!live.isLocked && live.status !== 'Handed Over') {
          throw new Error(`${live.ccvNumber} is not currently locked.`);
        }

        const invoicesList = live.invoices || [];
        invoiceBackLinksToClear = invoicesList
          .filter((inv) => (inv.source === 'manual_invoice' || inv.source === 'availability') && Boolean(inv.invoiceId))
          .map((inv) => ({
            invoiceId: inv.invoiceId,
            ccvValue: '',
            collection: inv.source === 'availability' ? ('availabilities' as const) : ('invoices' as const),
          }));

        const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
        currentStage = `ccvs/${ccv.id}`;
        tx.update(ccvRef, {
          ...buildLegacyCcvCleanupPatch(rawData),
          status: 'Ready',
          isLocked: false,
          reopenedAt: nowIso,
          reopenedBy: effectiveUid,
          reopenReason: cleanReason,
          auditTrail: nextAudit,
          updatedAt: serverTimestamp(),
        });

        reopened = {
          ...live,
          status: 'Ready',
          isLocked: false,
          reopenedAt: nowIso,
          reopenedBy: effectiveUid,
          reopenReason: cleanReason,
          auditTrail: nextAudit,
        };
      })
    );

    void syncCcvLockStatusesBestEffort({
      invoices: reopened.invoices || [],
      ccvId: reopened.id,
      ccvNumber: reopened.ccvNumber,
      ccvStatus: 'Ready',
      actorUid: effectiveUid,
      nowIso,
    });
    void writeAuditLogBestEffort({
      actorUid: effectiveUid,
      actorName,
      actorRole: effectiveRole,
      action: 'REOPEN_CCV',
      targetId: reopened.id,
      summary: `Reopened ${reopened.ccvNumber}: ${cleanReason}`,
    });
    if (invoiceBackLinksToClear.length > 0) {
      await syncInvoiceCcvLinksBestEffort(effectiveRole, invoiceBackLinksToClear);
    }

    return reopened;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      const diag = diagnoseCcvRuleMismatch('reopen', lastLiveCcv, currentStage);
      console.error('CCV reopen permission diagnosis:', diag);
      handleFirestoreError(
        new Error(`${error instanceof Error ? error.message : String(error)} [${diag}]`),
        OperationType.UPDATE,
        `ccvs/${ccv.id}`
      );
    }
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export interface LocalCcvPrintMeta {
  count: number;
  lastPrintedAt?: string;
  lastPrintedBy?: string;
}

const CCV_PRINT_CACHE_KEY = 'alharram_ccv_print_logs_v1';
const CCV_CHECKLIST_CACHE_KEY = 'alharram_ccv_checklists_v1';

function readJsonMap<T>(storageKey: string): Record<string, T> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJsonMap<T>(storageKey: string, map: Record<string, T>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota issues
  }
}

export function getLocalCcvPrintMeta(ccvId: string): LocalCcvPrintMeta | undefined {
  if (!ccvId) return undefined;
  const map = readJsonMap<LocalCcvPrintMeta>(CCV_PRINT_CACHE_KEY);
  return map[ccvId];
}

function saveLocalCcvPrintMeta(ccvId: string, meta: LocalCcvPrintMeta): void {
  if (!ccvId) return;
  const map = readJsonMap<LocalCcvPrintMeta>(CCV_PRINT_CACHE_KEY);
  map[ccvId] = meta;
  writeJsonMap(CCV_PRINT_CACHE_KEY, map);
}

export function getLocalCcvChecklist(ccvId: string): CCVPickChecklistState | null {
  if (!ccvId) return null;
  const map = readJsonMap<CCVPickChecklistState>(CCV_CHECKLIST_CACHE_KEY);
  return map[ccvId] || null;
}

function saveLocalCcvChecklist(ccvId: string, state: CCVPickChecklistState): void {
  if (!ccvId) return;
  const map = readJsonMap<CCVPickChecklistState>(CCV_CHECKLIST_CACHE_KEY);
  map[ccvId] = state;
  writeJsonMap(CCV_CHECKLIST_CACHE_KEY, map);
}

export async function recordCCVPrintEvent(
  actor: ActorContext | undefined,
  ccv: CCVDocument,
  mode: 'download' | 'print'
): Promise<{ copyNumber: number; updatedCcv: CCVDocument; synced: boolean }> {
  const nowIso = new Date().toISOString();
  const prevStats = getCcvPrintStats(ccv.auditTrail, getLocalCcvPrintMeta(ccv.id));
  const copyNumber = prevStats.nextCopyNumber;
  const actorName = clampText(actor?.displayName, 100) || 'Staff';
  const actorUid = resolveEffectiveActorUid(actor);
  const actorRole = resolveEffectiveActorRole(actor);

  // Persist locally immediately so reprint watermark works offline & on locked Handed Over CCVs
  saveLocalCcvPrintMeta(ccv.id, {
    count: copyNumber,
    lastPrintedAt: nowIso,
    lastPrintedBy: actorName,
  });

  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'print',
    actorUid,
    actorName,
    actorRole,
    at: nowIso,
    details: `${formatCcvCopyBadge(copyNumber)} (${mode === 'download' ? 'PDF Download' : 'Sheet Print'})`,
  };

  const localUpdated: CCVDocument = {
    ...ccv,
    auditTrail: [...(ccv.auditTrail || []), auditEntry].slice(-200),
  };

  // Staff server session -> sync via server.ts
  if (isStaffServerSession()) {
    try {
      const res = await callStaffCcvServerAction<{ ccv: CCVDocument }>({
        op: 'log_print',
        ccvId: ccv.id,
        mode,
        copyNumber,
      });
      return { copyNumber, updatedCcv: res.ccv || localUpdated, synced: true };
    } catch {
      return { copyNumber, updatedCcv: localUpdated, synced: false };
    }
  }

  // Firebase session -> only attempt Firestore update on unlocked, non-cancelled CCVs
  const isUnlocked = !ccv.isLocked && ccv.status !== 'Handed Over' && ccv.status !== 'Cancelled';
  if (!auth.currentUser || shouldQueueOfflineLocally() || !isUnlocked) {
    return { copyNumber, updatedCcv: localUpdated, synced: false };
  }

  try {
    let remoteUpdated: CCVDocument = localUpdated;
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', ccv.id);
      const snap = await tx.get(ccvRef);
      if (!snap.exists()) return;
      const live = { id: snap.id, ...(snap.data() as Omit<CCVDocument, 'id'>) };
      if (live.isLocked || live.status === 'Handed Over' || live.status === 'Cancelled') return;
      const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
      tx.update(ccvRef, {
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });
      remoteUpdated = { ...live, auditTrail: nextAudit };
    });
    return { copyNumber, updatedCcv: remoteUpdated, synced: true };
  } catch {
    return { copyNumber, updatedCcv: localUpdated, synced: false };
  }
}

export async function saveCCVChecklistEvent(
  actor: ActorContext | undefined,
  ccv: CCVDocument,
  nextState: CCVPickChecklistState
): Promise<{ updatedCcv: CCVDocument; synced: boolean }> {
  const nowIso = new Date().toISOString();
  const actorName = clampText(actor?.displayName, 100) || 'Staff';
  const actorUid = resolveEffectiveActorUid(actor);
  const actorRole = resolveEffectiveActorRole(actor);

  const stampedState: CCVPickChecklistState = {
    checkedKeys: Array.from(new Set((nextState.checkedKeys || []).filter(Boolean))).slice(0, 250),
    stages: nextState.stages || {},
    updatedAt: nowIso,
    updatedByName: actorName,
  };

  saveLocalCcvChecklist(ccv.id, stampedState);

  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'checklist',
    actorUid,
    actorName,
    actorRole,
    at: nowIso,
    details: serializeCcvChecklistState(stampedState),
  };

  const localUpdated: CCVDocument = {
    ...ccv,
    auditTrail: [...(ccv.auditTrail || []), auditEntry].slice(-200),
  };

  if (isStaffServerSession()) {
    try {
      const res = await callStaffCcvServerAction<{ ccv: CCVDocument }>({
        op: 'checklist',
        ccvId: ccv.id,
        checklist: stampedState,
      });
      return { updatedCcv: res.ccv || localUpdated, synced: true };
    } catch {
      return { updatedCcv: localUpdated, synced: false };
    }
  }

  const isUnlocked = !ccv.isLocked && ccv.status !== 'Handed Over' && ccv.status !== 'Cancelled';
  if (!auth.currentUser || shouldQueueOfflineLocally() || !isUnlocked) {
    return { updatedCcv: localUpdated, synced: false };
  }

  try {
    let remoteUpdated: CCVDocument = localUpdated;
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', ccv.id);
      const snap = await tx.get(ccvRef);
      if (!snap.exists()) return;
      const live = { id: snap.id, ...(snap.data() as Omit<CCVDocument, 'id'>) };
      if (live.isLocked || live.status === 'Handed Over' || live.status === 'Cancelled') return;
      const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
      tx.update(ccvRef, {
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });
      remoteUpdated = { ...live, auditTrail: nextAudit };
    });
    return { updatedCcv: remoteUpdated, synced: true };
  } catch {
    return { updatedCcv: localUpdated, synced: false };
  }
}

export { assertNoDuplicateLockedInvoices };
