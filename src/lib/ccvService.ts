import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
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
  CCVStatus,
  InvoiceItem,
  ORG_ID,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  assertNoDuplicateLockedInvoices,
  formatCcvNumber,
  makeCcvLockDocId,
  validateCcvTransition,
} from './ccvEngine';
import { ActorContext, isStaffServerSession, shouldQueueOfflineLocally } from './erpService';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';

function clampText(value: string | undefined, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

let ccvSeq = 0;
function makeCcvDocId(prefix: string): string {
  ccvSeq = (ccvSeq + 1) % 10000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${ccvSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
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
  const uniqueIds = Array.from(new Set(invoiceIds.filter(Boolean))).slice(0, 120);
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
  const metrics = summarizeInvoices(input.invoices);
  const cleanInvoices = input.invoices.map((inv) => ({
    ...inv,
    lockId: inv.lockId || makeCcvLockDocId(inv.invoiceKey),
  }));

  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: input.status === 'Draft' ? 'create' : input.status === 'Sent to Warehouse' ? 'send_warehouse' : 'generate',
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    at: nowIso,
    details: `${input.status} created with ${cleanInvoices.length} invoice(s), Rs. ${metrics.totalAmount.toLocaleString('en-US')}`,
  };

  let createdCcv!: CCVDocument;
  let createdNotif: CCVNotification | undefined;

  try {
    await runTransaction(db, async (tx) => {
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
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      };
      if (counterSnap.exists()) {
        tx.update(counterRef, counterPayload);
      } else {
        tx.set(counterRef, counterPayload);
      }

      // 3. Write CCV Document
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
        createdBy: actor.uid,
        createdByName: clampText(actor.displayName, 100) || 'Staff',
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
        const lockDocPayload: Record<string, unknown> = {
          orgId: ORG_ID,
          invoiceKey: inv.invoiceKey,
          invoiceNo: clampText(inv.invoiceNo, 40),
          source: inv.source,
          ccvId,
          ccvNumber,
          ccvStatus: input.status,
          lockedByUid: actor.uid,
          lockedAt: nowIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (inv.invoiceId) lockDocPayload.invoiceId = inv.invoiceId;
        tx.set(lockRefs[i], lockDocPayload);
      }

      // 5. Warehouse notification log when generated or sent to warehouse
      if (input.status === 'Generated' || input.status === 'Sent to Warehouse') {
        const notifId = makeCcvDocId('ccvn');
        const message = buildWarehouseMessage(
          ccvNumber,
          clampText(input.area, 120),
          clampText(input.salesmanName, 100),
          cleanInvoices.length
        );
        const notifPayload: Record<string, unknown> = {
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
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        tx.set(doc(db, 'ccvNotifications', notifId), notifPayload);
        createdNotif = {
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
          createdBy: actor.uid,
        };
      }

      // 6. Security audit log entry
      const logId = makeCcvDocId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        orgId: ORG_ID,
        actorUid: actor.uid,
        actorName: clampText(actor.displayName, 100) || 'Staff',
        actorRole: actor.role,
        action: 'CREATE_CCV',
        module: 'CCV',
        targetId: ccvId,
        summary: `Created ${ccvNumber} (${input.status}) with ${cleanInvoices.length} invoices (${metrics.totalAmount.toLocaleString('en-US')})`.slice(
          0,
          240
        ),
        createdAt: serverTimestamp(),
      });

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
        createdBy: actor.uid,
        createdByName: clampText(actor.displayName, 100) || 'Staff',
      };
    });

    return { ccv: createdCcv, notification: createdNotif };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already locked')) {
      throw error;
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
  const cleanInvoices = updates.invoices.map((inv) => ({
    ...inv,
    lockId: inv.lockId || makeCcvLockDocId(inv.invoiceKey),
  }));
  const metrics = summarizeInvoices(cleanInvoices);

  const oldLockIds = new Set((existingCcv.invoices || []).map((i) => i.lockId || makeCcvLockDocId(i.invoiceKey)));
  const newLockIds = new Set(cleanInvoices.map((i) => i.lockId));

  const removedInvoices = (existingCcv.invoices || []).filter(
    (inv) => !newLockIds.has(inv.lockId || makeCcvLockDocId(inv.invoiceKey))
  );
  const addedInvoices = cleanInvoices.filter((inv) => !oldLockIds.has(inv.lockId));

  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: updates.status === 'Sent to Warehouse' ? 'send_warehouse' : 'edit',
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    at: nowIso,
    details: `Updated ${existingCcv.ccvNumber} -> ${updates.status} (${cleanInvoices.length} invoices, +${addedInvoices.length}/-${removedInvoices.length})`,
  };

  let updatedCcv!: CCVDocument;
  let createdNotif: CCVNotification | undefined;

  try {
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', existingCcv.id);
      const ccvSnap = await tx.get(ccvRef);
      if (!ccvSnap.exists()) throw new Error('CCV not found.');
      const liveCcv = { id: ccvSnap.id, ...(ccvSnap.data() as Omit<CCVDocument, 'id'>) };

      if (liveCcv.isLocked || liveCcv.status === 'Handed Over' || liveCcv.status === 'Cancelled') {
        throw new Error(`${liveCcv.ccvNumber} cannot be edited in status ${liveCcv.status}.`);
      }

      // Check newly added locks do not collide with any concurrent user
      const addedRefs = addedInvoices.map((inv) => doc(db, 'ccvInvoiceLocks', inv.lockId));
      const addedSnaps = await Promise.all(addedRefs.map((r) => tx.get(r)));
      for (let i = 0; i < addedSnaps.length; i += 1) {
        if (addedSnaps[i].exists()) {
          const lockData = addedSnaps[i].data() as CCVInvoiceLock;
          if (lockData.ccvId !== liveCcv.id) {
            throw new Error(
              `Invoice #${addedInvoices[i].invoiceNo} is already locked in active CCV ${lockData.ccvNumber}.`
            );
          }
        }
      }

      // Read removed lock docs so tx.delete only runs on existing docs
      const removedLockRefs = removedInvoices.map((rem) =>
        doc(db, 'ccvInvoiceLocks', rem.lockId || makeCcvLockDocId(rem.invoiceKey))
      );
      const removedLockSnaps = await Promise.all(removedLockRefs.map((r) => tx.get(r)));

      // Read kept lock docs so tx.update vs tx.set chooses safely
      const keptInvoices = cleanInvoices.filter((inv) => oldLockIds.has(inv.lockId));
      const keptLockSnaps = await Promise.all(
        keptInvoices.map((inv) => tx.get(doc(db, 'ccvInvoiceLocks', inv.lockId)))
      );
      const keptLockExistsMap = new Map<string, boolean>();
      keptInvoices.forEach((inv, idx) => {
        keptLockExistsMap.set(inv.lockId, keptLockSnaps[idx]?.exists() ?? false);
      });

      // Read manual invoice docs before writing ccv field back-links (admin only)
      const manualInvIds = new Set<string>();
      if (actor.role === 'admin') {
        removedInvoices.forEach((rem) => {
          if (rem.source === 'manual_invoice' && rem.invoiceId) manualInvIds.add(rem.invoiceId);
        });
        addedInvoices.forEach((inv) => {
          if (inv.source === 'manual_invoice' && inv.invoiceId) manualInvIds.add(inv.invoiceId);
        });
      }
      const existingManualInvSet = new Set<string>();
      if (manualInvIds.size > 0) {
        const ids = Array.from(manualInvIds);
        const invSnaps = await Promise.all(ids.map((id) => tx.get(doc(db, 'invoices', id))));
        ids.forEach((id, idx) => {
          if (invSnaps[idx]?.exists()) existingManualInvSet.add(id);
        });
      }

      const nextAudit = [...(liveCcv.auditTrail || []), auditEntry].slice(-200);
      const shouldSendNotif =
        (updates.status === 'Generated' || updates.status === 'Sent to Warehouse') &&
        !liveCcv.sentToWarehouseAt;

      const patch: Record<string, unknown> = {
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

      tx.update(ccvRef, patch);

      // Delete removed locks
      for (let i = 0; i < removedInvoices.length; i += 1) {
        const rem = removedInvoices[i];
        if (removedLockSnaps[i]?.exists()) {
          tx.delete(removedLockRefs[i]);
        }
        if (
          actor.role === 'admin' &&
          rem.source === 'manual_invoice' &&
          rem.invoiceId &&
          existingManualInvSet.has(rem.invoiceId)
        ) {
          tx.update(doc(db, 'invoices', rem.invoiceId), { ccv: '', updatedAt: serverTimestamp() });
        }
      }

      // Create added locks & update existing lock statuses
      for (const inv of cleanInvoices) {
        const ref = doc(db, 'ccvInvoiceLocks', inv.lockId);
        if (oldLockIds.has(inv.lockId) && keptLockExistsMap.get(inv.lockId)) {
          tx.update(ref, { ccvStatus: updates.status, updatedAt: serverTimestamp() });
        } else {
          const lockPayload: Record<string, unknown> = {
            orgId: ORG_ID,
            invoiceKey: inv.invoiceKey,
            invoiceNo: clampText(inv.invoiceNo, 40) || 'INV',
            source: inv.source,
            ccvId: liveCcv.id,
            ccvNumber: liveCcv.ccvNumber,
            ccvStatus: updates.status,
            lockedByUid: actor.uid,
            lockedAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (inv.invoiceId) lockPayload.invoiceId = inv.invoiceId;
          tx.set(ref, lockPayload);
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
        tx.set(doc(db, 'ccvNotifications', notifId), {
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
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdNotif = {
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
          createdBy: actor.uid,
        };
      }

      tx.set(doc(db, 'auditLogs', makeCcvDocId('log')), {
        orgId: ORG_ID,
        actorUid: actor.uid,
        actorName: clampText(actor.displayName, 100) || 'Staff',
        actorRole: actor.role,
        action: 'EDIT_CCV',
        module: 'CCV',
        targetId: liveCcv.id,
        summary: `Edited ${liveCcv.ccvNumber} (${updates.status}, ${cleanInvoices.length} inv)`.slice(0, 240),
        createdAt: serverTimestamp(),
      });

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
    });

    return { ccv: updatedCcv, notification: createdNotif };
  } catch (error) {
    if (error instanceof Error && error.message.includes('already locked')) throw error;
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

  const nowIso = new Date().toISOString();
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: opMap[nextStatus],
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    at: nowIso,
    details: `Warehouse status updated to ${nextStatus}`,
  };

  let result!: CCVDocument;

  try {
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', ccv.id);
      const snap = await tx.get(ccvRef);
      if (!snap.exists()) throw new Error('CCV not found.');
      const live = { id: snap.id, ...(snap.data() as Omit<CCVDocument, 'id'>) };
      if (live.isLocked || live.status === 'Handed Over' || live.status === 'Cancelled') {
        throw new Error(`${live.ccvNumber} is ${live.status} and locked.`);
      }

      const notifRef = notification ? doc(db, 'ccvNotifications', notification.id) : null;
      const lockRefs = (live.invoices || []).map((inv) =>
        doc(db, 'ccvInvoiceLocks', inv.lockId || makeCcvLockDocId(inv.invoiceKey))
      );
      const [notifSnap, ...lockSnaps] = await Promise.all([
        notifRef ? tx.get(notifRef) : Promise.resolve(null),
        ...lockRefs.map((ref) => tx.get(ref)),
      ]);

      const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
      const patch: Record<string, unknown> = {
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

      tx.update(ccvRef, patch);

      if (notification && notifRef && notifSnap?.exists()) {
        tx.update(notifRef, {
          status: 'seen',
          deliveredAt: notification.deliveredAt || nowIso,
          seenAt: notification.seenAt || nowIso,
          seenByUid: actor.uid,
          seenByName: clampText(actor.displayName, 100) || 'Staff',
          updatedAt: serverTimestamp(),
        });
      }

      const invoicesList = live.invoices || [];
      for (let i = 0; i < invoicesList.length; i += 1) {
        const inv = invoicesList[i];
        const lockRef = lockRefs[i];
        const lockSnap = lockSnaps[i];
        if (lockSnap?.exists()) {
          tx.update(lockRef, {
            ccvStatus: nextStatus,
            updatedAt: serverTimestamp(),
          });
        } else {
          const lockPayload: Record<string, unknown> = {
            orgId: ORG_ID,
            invoiceKey: inv.invoiceKey,
            invoiceNo: clampText(inv.invoiceNo, 40) || 'INV',
            source: inv.source,
            ccvId: live.id,
            ccvNumber: live.ccvNumber,
            ccvStatus: nextStatus,
            lockedByUid: actor.uid,
            lockedAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (inv.invoiceId) lockPayload.invoiceId = inv.invoiceId;
          tx.set(lockRef, lockPayload);
        }
      }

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
    });

    return result;
  } catch (error) {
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

  try {
    await runTransaction(db, async (tx) => {
      const notifRef = doc(db, 'ccvNotifications', notification.id);
      const ccvRef = doc(db, 'ccvs', notification.ccvId);
      const [nSnap, cSnap] = await Promise.all([tx.get(notifRef), tx.get(ccvRef)]);
      if (nSnap.exists()) {
        tx.update(notifRef, {
          status: 'seen',
          deliveredAt: notification.deliveredAt || nowIso,
          seenAt: notification.seenAt || nowIso,
          seenByUid: actor.uid,
          seenByName: clampText(actor.displayName, 100) || 'Warehouse',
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
      seenByUid: actor.uid,
      seenByName: actor.displayName,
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

  const nowIso = new Date().toISOString();
  const handoverInfo: CCVHandoverInfo = {
    receiverName: clampText(handoverInput.receiverName, 120),
    receiverType: handoverInput.receiverType,
    handoverAt: nowIso,
    handedOverByUid: actor.uid,
    handedOverByName: clampText(actor.displayName, 100) || 'Staff',
  };
  if (handoverInput.receiverMobile?.trim()) {
    handoverInfo.receiverMobile = clampText(handoverInput.receiverMobile, 40);
  }
  if (handoverInput.signatureDataUrl?.trim()) {
    const sig = handoverInput.signatureDataUrl.trim();
    if (/^data:image\/(jpeg|jpg|png|webp);base64,/.test(sig) && sig.length <= 88000) {
      handoverInfo.signatureDataUrl = sig;
    }
  }
  if (handoverInput.receivingPhotoDataUrl?.trim()) {
    const photo = handoverInput.receivingPhotoDataUrl.trim();
    if (/^data:image\/(jpeg|jpg|png|webp);base64,/.test(photo) && photo.length <= 155000) {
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

  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'handover',
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    at: nowIso,
    details: `Handed Over to ${handoverInfo.receiverName}${handoverInfo.receiverMobile ? ` (${handoverInfo.receiverMobile})` : ''} [Proof: ${handoverInfo.receivingProofType}]; CCV locked.`,
  };

  let updated!: CCVDocument;

  try {
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', ccv.id);
      const snap = await tx.get(ccvRef);
      if (!snap.exists()) throw new Error('CCV not found.');
      const live = { id: snap.id, ...(snap.data() as Omit<CCVDocument, 'id'>) };
      if (live.isLocked || live.status === 'Handed Over' || live.status === 'Cancelled') {
        throw new Error(`${live.ccvNumber} is already ${live.status}.`);
      }

      const invoicesList = live.invoices || [];
      const lockRefs = invoicesList.map((inv) =>
        doc(db, 'ccvInvoiceLocks', inv.lockId || makeCcvLockDocId(inv.invoiceKey))
      );
      const lockSnaps = await Promise.all(lockRefs.map((ref) => tx.get(ref)));
      const manualInvIds =
        actor.role === 'admin'
          ? Array.from(
              new Set(
                invoicesList
                  .filter((inv) => inv.source === 'manual_invoice' && Boolean(inv.invoiceId))
                  .map((inv) => inv.invoiceId as string)
              )
            )
          : [];
      const manualInvSnaps = await Promise.all(
        manualInvIds.map((id) => tx.get(doc(db, 'invoices', id)))
      );
      const existingManualInvSet = new Set(
        manualInvSnaps.filter((s) => s.exists()).map((s) => s.id)
      );

      const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
      tx.update(ccvRef, {
        status: 'Handed Over',
        isLocked: true,
        handover: handoverInfo,
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });

      for (let i = 0; i < invoicesList.length; i += 1) {
        const inv = invoicesList[i];
        const lockRef = lockRefs[i];
        if (lockSnaps[i]?.exists()) {
          tx.update(lockRef, {
            ccvStatus: 'Handed Over',
            updatedAt: serverTimestamp(),
          });
        } else {
          const lockPayload: Record<string, unknown> = {
            orgId: ORG_ID,
            invoiceKey: inv.invoiceKey,
            invoiceNo: clampText(inv.invoiceNo, 40) || 'INV',
            source: inv.source,
            ccvId: live.id,
            ccvNumber: live.ccvNumber,
            ccvStatus: 'Handed Over',
            lockedByUid: actor.uid,
            lockedAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (inv.invoiceId) lockPayload.invoiceId = inv.invoiceId;
          tx.set(lockRef, lockPayload);
        }
        if (
          actor.role === 'admin' &&
          inv.source === 'manual_invoice' &&
          inv.invoiceId &&
          existingManualInvSet.has(inv.invoiceId)
        ) {
          tx.update(doc(db, 'invoices', inv.invoiceId), {
            ccv: live.ccvNumber,
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.set(doc(db, 'auditLogs', makeCcvDocId('log')), {
        orgId: ORG_ID,
        actorUid: actor.uid,
        actorName: clampText(actor.displayName, 100) || 'Staff',
        actorRole: actor.role,
        action: 'HANDOVER_CCV',
        module: 'CCV',
        targetId: live.id,
        summary: `Handed over ${live.ccvNumber} to ${handoverInfo.receiverName} (Locked)`.slice(0, 240),
        createdAt: serverTimestamp(),
      });

      updated = {
        ...live,
        status: 'Handed Over',
        isLocked: true,
        handover: handoverInfo,
        auditTrail: nextAudit,
      };
    });

    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export async function cancelCCV(
  actor: ActorContext,
  ccv: CCVDocument,
  reason: string,
  ccvPermissions?: CCVPermissionKey[]
): Promise<CCVDocument> {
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

  const nowIso = new Date().toISOString();
  const cleanReason = clampText(reason, 500);
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'cancel',
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    at: nowIso,
    reason: cleanReason,
    details: `Cancelled ${ccv.ccvNumber}; released ${ccv.invoices.length} invoice lock(s).`,
  };

  let cancelled!: CCVDocument;

  try {
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', ccv.id);
      const snap = await tx.get(ccvRef);
      if (!snap.exists()) throw new Error('CCV not found.');
      const live = { id: snap.id, ...(snap.data() as Omit<CCVDocument, 'id'>) };
      if (live.isLocked || live.status === 'Handed Over') {
        throw new Error(`${live.ccvNumber} is Handed Over and locked. Reopen before cancelling.`);
      }
      if (live.status === 'Cancelled') {
        throw new Error(`${live.ccvNumber} is already Cancelled.`);
      }

      const lockRefs = (live.invoices || []).map((inv) =>
        doc(db, 'ccvInvoiceLocks', inv.lockId || makeCcvLockDocId(inv.invoiceKey))
      );
      const manualInvIds = Array.from(
        new Set(
          (live.invoices || [])
            .filter((inv) => actor.role === 'admin' && inv.source === 'manual_invoice' && inv.invoiceId)
            .map((inv) => inv.invoiceId!)
        )
      );
      const manualInvRefs = manualInvIds.map((id) => doc(db, 'invoices', id));
      const [lockSnaps, manualInvSnaps] = await Promise.all([
        Promise.all(lockRefs.map((ref) => tx.get(ref))),
        Promise.all(manualInvRefs.map((ref) => tx.get(ref))),
      ]);
      const existingManualInvSet = new Set<string>();
      manualInvIds.forEach((id, idx) => {
        if (manualInvSnaps[idx]?.exists()) existingManualInvSet.add(id);
      });

      const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
      tx.update(ccvRef, {
        status: 'Cancelled',
        isLocked: false,
        cancelledAt: nowIso,
        cancelledBy: actor.uid,
        cancellationReason: cleanReason,
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });

      // Release all invoice locks so invoices immediately become unassigned again
      const invoicesList = live.invoices || [];
      for (let i = 0; i < invoicesList.length; i += 1) {
        const inv = invoicesList[i];
        if (lockSnaps[i]?.exists()) {
          tx.delete(lockRefs[i]);
        }
        if (
          actor.role === 'admin' &&
          inv.source === 'manual_invoice' &&
          inv.invoiceId &&
          existingManualInvSet.has(inv.invoiceId)
        ) {
          tx.update(doc(db, 'invoices', inv.invoiceId), { ccv: '', updatedAt: serverTimestamp() });
        }
      }

      tx.set(doc(db, 'auditLogs', makeCcvDocId('log')), {
        orgId: ORG_ID,
        actorUid: actor.uid,
        actorName: clampText(actor.displayName, 100) || 'Staff',
        actorRole: actor.role,
        action: 'CANCEL_CCV',
        module: 'CCV',
        targetId: live.id,
        summary: `Cancelled ${live.ccvNumber}: ${cleanReason}`.slice(0, 240),
        createdAt: serverTimestamp(),
      });

      cancelled = {
        ...live,
        status: 'Cancelled',
        isLocked: false,
        cancelledAt: nowIso,
        cancelledBy: actor.uid,
        cancellationReason: cleanReason,
        auditTrail: nextAudit,
      };
    });

    return cancelled;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export async function reopenCCV(
  actor: ActorContext,
  ccv: CCVDocument,
  reason: string,
  ccvPermissions?: CCVPermissionKey[]
): Promise<CCVDocument> {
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

  const nowIso = new Date().toISOString();
  const cleanReason = clampText(reason, 500);
  const auditEntry: CCVAuditEntry = {
    id: makeCcvDocId('aud'),
    action: 'reopen',
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    at: nowIso,
    reason: cleanReason,
    details: `Reopened locked CCV ${ccv.ccvNumber} back to Ready.`,
  };

  let reopened!: CCVDocument;

  try {
    await runTransaction(db, async (tx) => {
      const ccvRef = doc(db, 'ccvs', ccv.id);
      const snap = await tx.get(ccvRef);
      if (!snap.exists()) throw new Error('CCV not found.');
      const live = { id: snap.id, ...(snap.data() as Omit<CCVDocument, 'id'>) };
      if (!live.isLocked && live.status !== 'Handed Over') {
        throw new Error(`${live.ccvNumber} is not currently locked.`);
      }

      const invoicesList = live.invoices || [];
      const lockRefs = invoicesList.map((inv) =>
        doc(db, 'ccvInvoiceLocks', inv.lockId || makeCcvLockDocId(inv.invoiceKey))
      );
      const lockSnaps = await Promise.all(lockRefs.map((ref) => tx.get(ref)));
      const manualInvIds =
        actor.role === 'admin'
          ? Array.from(
              new Set(
                invoicesList
                  .filter((inv) => inv.source === 'manual_invoice' && Boolean(inv.invoiceId))
                  .map((inv) => inv.invoiceId as string)
              )
            )
          : [];
      const manualInvSnaps = await Promise.all(
        manualInvIds.map((id) => tx.get(doc(db, 'invoices', id)))
      );
      const existingManualInvSet = new Set(
        manualInvSnaps.filter((s) => s.exists()).map((s) => s.id)
      );

      const nextAudit = [...(live.auditTrail || []), auditEntry].slice(-200);
      tx.update(ccvRef, {
        status: 'Ready',
        isLocked: false,
        reopenedAt: nowIso,
        reopenedBy: actor.uid,
        reopenReason: cleanReason,
        auditTrail: nextAudit,
        updatedAt: serverTimestamp(),
      });

      for (let i = 0; i < invoicesList.length; i += 1) {
        const inv = invoicesList[i];
        const lockRef = lockRefs[i];
        if (lockSnaps[i]?.exists()) {
          tx.update(lockRef, {
            ccvStatus: 'Ready',
            updatedAt: serverTimestamp(),
          });
        } else {
          const lockPayload: Record<string, unknown> = {
            orgId: ORG_ID,
            invoiceKey: inv.invoiceKey,
            invoiceNo: clampText(inv.invoiceNo, 40) || 'INV',
            source: inv.source,
            ccvId: live.id,
            ccvNumber: live.ccvNumber,
            ccvStatus: 'Ready',
            lockedByUid: actor.uid,
            lockedAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (inv.invoiceId) lockPayload.invoiceId = inv.invoiceId;
          tx.set(lockRef, lockPayload);
        }
        if (
          actor.role === 'admin' &&
          inv.source === 'manual_invoice' &&
          inv.invoiceId &&
          existingManualInvSet.has(inv.invoiceId)
        ) {
          tx.update(doc(db, 'invoices', inv.invoiceId), {
            ccv: '',
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.set(doc(db, 'auditLogs', makeCcvDocId('log')), {
        orgId: ORG_ID,
        actorUid: actor.uid,
        actorName: clampText(actor.displayName, 100) || 'Staff',
        actorRole: actor.role,
        action: 'REOPEN_CCV',
        module: 'CCV',
        targetId: live.id,
        summary: `Reopened ${live.ccvNumber}: ${cleanReason}`.slice(0, 240),
        createdAt: serverTimestamp(),
      });

      reopened = {
        ...live,
        status: 'Ready',
        isLocked: false,
        reopenedAt: nowIso,
        reopenedBy: actor.uid,
        reopenReason: cleanReason,
        auditTrail: nextAudit,
      };
    });

    return reopened;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ccvs/${ccv.id}`);
  }
}

export { assertNoDuplicateLockedInvoices };
