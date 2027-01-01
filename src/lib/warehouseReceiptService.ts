import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { ORG_ID, type WarehouseReceiptIssueType, type WarehouseReceiptStatus, type WarehouseStockReceipt } from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { emitLiveSyncEvent } from './liveSyncClient';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';
import type { ActorContext } from './erpService';
import { assertPortalWritable } from './devotechPortalMode';

const COLLECTION = 'warehouseReceipts';

export function formatWarehouseReceiptNumber(existing: WarehouseStockReceipt[], dateStr?: string): string {
  const year = Number((dateStr || new Date().toISOString().slice(0, 10)).slice(0, 4)) || new Date().getFullYear();
  const prefix = `WR-${year}-`;
  let maxSeq = 0;
  for (const r of existing) {
    if (r.receiptNumber && r.receiptNumber.startsWith(prefix)) {
      const seq = Number(r.receiptNumber.slice(prefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

export async function fetchWarehouseReceipts(): Promise<WarehouseStockReceipt[]> {
  if (auth.currentUser) {
    try {
      const q = query(collection(db, COLLECTION), where('orgId', '==', ORG_ID), limit(300));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseStockReceipt, 'id'>) }));
      return list.sort((a, b) => String(b.receivedDate || '').localeCompare(String(a.receivedDate || '')) || String(b.receiptNumber || '').localeCompare(String(a.receiptNumber || '')));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, COLLECTION);
    }
  }
  return [];
}

async function persistReceiptToServerApi(record: WarehouseStockReceipt): Promise<void> {
  const token = await getActiveBearerToken();
  if (!token) return;
  try {
    await fetch(resolveApiUrl('/api/erp/warehouse-receipts'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ receipt: record }),
    });
  } catch {
    // Non-fatal server mirror
  }
}

export async function saveWarehouseReceipt(
  actor: ActorContext,
  input: {
    id?: string;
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
  }
): Promise<WarehouseStockReceipt> {
  assertPortalWritable('Warehouse Receipt');
  const id = input.id || `wr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();
  const payload: WarehouseStockReceipt = {
    id,
    orgId: ORG_ID,
    receiptNumber: input.receiptNumber.trim().slice(0, 40),
    receivedDate: input.receivedDate.slice(0, 20),
    companyName: input.companyName.trim().toUpperCase().slice(0, 100),
    trackingNo: input.trackingNo.trim().slice(0, 80),
    cartonsCount: Math.max(0, Number(input.cartonsCount) || 0),
    issueType: input.issueType,
    remarks: input.remarks.trim().slice(0, 600),
    status: input.status,
    createdBy: actor.uid,
    createdByName: (actor.displayName || 'Warehouse Staff').slice(0, 100),
    ...(input.companyInvoiceNo?.trim() ? { companyInvoiceNo: input.companyInvoiceNo.trim().slice(0, 60) } : {}),
    ...(input.batchNo?.trim() ? { batchNo: input.batchNo.trim().slice(0, 60) } : {}),
    ...(input.expiryDate?.trim() ? { expiryDate: input.expiryDate.trim().slice(0, 24) } : {}),
    ...(Number(input.damageQty) > 0 ? { damageQty: Number(input.damageQty) } : {}),
    ...(Number(input.lessQty) > 0 ? { lessQty: Number(input.lessQty) } : {}),
    ...(input.status === 'forwarded_to_it' ? { forwardedAt: nowIso } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (auth.currentUser) {
    try {
      const ref = doc(db, COLLECTION, id);
      if (input.id) {
        const updateData: Record<string, unknown> = {
          companyName: payload.companyName,
          trackingNo: payload.trackingNo,
          cartonsCount: payload.cartonsCount,
          issueType: payload.issueType,
          remarks: payload.remarks,
          status: payload.status,
          updatedAt: serverTimestamp(),
        };
        if (payload.companyInvoiceNo) updateData.companyInvoiceNo = payload.companyInvoiceNo;
        if (payload.batchNo) updateData.batchNo = payload.batchNo;
        if (payload.expiryDate) updateData.expiryDate = payload.expiryDate;
        if (payload.damageQty !== undefined) updateData.damageQty = payload.damageQty;
        if (payload.lessQty !== undefined) updateData.lessQty = payload.lessQty;
        if (payload.forwardedAt) updateData.forwardedAt = payload.forwardedAt;
        await updateDoc(ref, updateData);
      } else {
        await setDoc(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, `${COLLECTION}/${id}`);
    }
  } else {
    // Username/Password Warehouse staff session: persist to Express server + pendingMutations queue for Firestore flush
    await persistReceiptToServerApi(payload);
    void emitLiveSyncEvent({ module: 'warehouse', action: 'warehouse_receipt.save', targetId: id });
    return payload;
  }

  await persistReceiptToServerApi(payload);
  void emitLiveSyncEvent({ module: 'warehouse', action: 'warehouse_receipt.save', targetId: id });
  return payload;
}

export async function markWarehouseReceiptGrnCompleted(
  actor: ActorContext,
  receipt: WarehouseStockReceipt,
  grnInfo: { poId?: string; grnNumber: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const updated: WarehouseStockReceipt = {
    ...receipt,
    status: 'grn_completed',
    linkedPoId: grnInfo.poId || receipt.linkedPoId,
    linkedGrnNumber: grnInfo.grnNumber.slice(0, 40),
    grnCompletedAt: nowIso,
    updatedAt: nowIso,
  };
  if (auth.currentUser) {
    try {
      await updateDoc(doc(db, COLLECTION, receipt.id), {
        status: 'grn_completed',
        ...(grnInfo.poId ? { linkedPoId: grnInfo.poId } : {}),
        linkedGrnNumber: grnInfo.grnNumber.slice(0, 40),
        grnCompletedAt: nowIso,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Failed updating warehouse receipt status:', err);
    }
  }
  await persistReceiptToServerApi(updated);
  void emitLiveSyncEvent({ module: 'warehouse', action: 'warehouse_receipt.grn_done', targetId: receipt.id });
  void actor;
}

export async function deleteWarehouseReceipt(receiptId: string): Promise<void> {
  assertPortalWritable('Delete Warehouse Receipt');
  if (!auth.currentUser) {
    throw new Error('Only Administrators can delete warehouse stock receipts.');
  }
  try {
    await deleteDoc(doc(db, COLLECTION, receiptId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${COLLECTION}/${receiptId}`);
  }
}

export const ISSUE_TYPE_LABELS: Record<WarehouseReceiptIssueType, string> = {
  ok: 'OK / Complete',
  damage: 'Damage Found',
  less_qty: 'Less Qty / Short',
  damage_and_less: 'Damage + Less Qty',
  wrong_batch: 'Wrong Batch / Short Exp',
};

export function buildGrnRemarksFromReceipt(receipt: WarehouseStockReceipt): string {
  const parts: string[] = [
    `WH Receipt: ${receipt.receiptNumber}`,
    `Company: ${receipt.companyName}`,
    receipt.trackingNo ? `Tracking/Bilty: ${receipt.trackingNo}` : '',
    `Cartons: ${receipt.cartonsCount}`,
    `Check: ${ISSUE_TYPE_LABELS[receipt.issueType] || receipt.issueType}`,
    receipt.damageQty ? `Damage Qty: ${receipt.damageQty}` : '',
    receipt.lessQty ? `Less Qty: ${receipt.lessQty}` : '',
    receipt.batchNo ? `Batch: ${receipt.batchNo}` : '',
    receipt.expiryDate ? `Exp: ${receipt.expiryDate}` : '',
    receipt.remarks ? `Remarks: ${receipt.remarks}` : '',
  ].filter(Boolean);
  return parts.join(' | ').slice(0, 500);
}
