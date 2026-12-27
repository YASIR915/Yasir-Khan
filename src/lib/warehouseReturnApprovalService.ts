import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  ORG_ID,
  type PartyLedgerNote,
  type PharmaReturn,
  type PharmaReturnCondition,
  type StockBatch,
} from '../types/erp';
import { auth, db } from './firebase';
import { emitLiveSyncEvent } from './liveSyncClient';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';
import type { ActorContext } from './erpService';
import { approveAndAdjustPharmaReturn, rejectPharmaReturn } from './pharmaOpsService';
import { allocateShortageFirstParty, type ReturnSummaryItemGroup } from './warehouseReturnSummaryEngine';

export interface WarehouseReturnLineDecision {
  physicalQty: number;
  batchCode: string;
  expiryDate: string;
  condition: PharmaReturnCondition;
  remarks: string;
  cancelled?: boolean;
  addToStock?: boolean;
}

export interface WarehouseReturnApplyResult {
  approvedCount: number;
  cancelledCount: number;
  totalApprovedQty: number;
  totalShortageQty: number;
  totalCreditedAmount: number;
  firstAdjustedParty?: { partyName: string; originalQty: number; approvedQty: number; deductedShortQty: number };
}

export async function applyWarehouseReturnSummaryLine(
  actor: ActorContext,
  itemGroup: ReturnSummaryItemGroup,
  decision: WarehouseReturnLineDecision,
  stockBatches: StockBatch[]
): Promise<WarehouseReturnApplyResult> {
  const { allocations, totalApproved, totalShortage } = allocateShortageFirstParty(
    itemGroup.entries,
    decision.physicalQty,
    { cancelled: decision.cancelled }
  );

  const editedBatch = decision.batchCode.trim().toUpperCase().slice(0, 40);
  const editedExpiry = decision.expiryDate.trim().slice(0, 20);
  const noteBase = decision.remarks.trim().slice(0, 200);
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  let approvedCount = 0;
  let cancelledCount = 0;
  let totalCreditedAmount = 0;
  const firstShortAlloc = allocations.find((a) => a.deductedShortQty > 0);

  const serverUpdates: Array<Record<string, unknown>> = [];
  const serverCreditNotes: Array<Record<string, unknown>> = [];

  for (const alloc of allocations) {
    const entry = itemGroup.entries.find((e) => e.record.id === alloc.returnId);
    if (!entry) continue;
    const ret: PharmaReturn = entry.record;

    // Respect admin exception gate on non-billed/unmatched returns
    if (ret.requiresAdminApproval && !ret.adminExceptionApproved && actor.role !== 'admin' && alloc.action === 'approve') {
      throw new Error(
        `Admin exception approval is required first for ${ret.returnNumber} (${ret.partyName}).`
      );
    }

    const reasonParts = [
      decision.cancelled ? 'Item cancelled/deleted by Warehouse' : '',
      alloc.deductedShortQty > 0
        ? `Shortage -${alloc.deductedShortQty} deducted (First-Party FIFO: ${alloc.originalQty} -> ${alloc.approvedQty})`
        : '',
      editedBatch && editedBatch !== (ret.batchCode || '').trim().toUpperCase()
        ? `Batch edited: ${ret.batchCode || '-'} -> ${editedBatch}`
        : '',
      noteBase,
    ].filter(Boolean);
    const verificationNote = reasonParts.join(' | ').slice(0, 300);

    if (auth.currentUser) {
      if (alloc.action === 'cancel_zero') {
        await rejectPharmaReturn(
          actor,
          ret,
          verificationNote || 'Cancelled / 0 qty received by Warehouse'
        );
        // Save edited batch/expiry if changed
        const extraPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (editedBatch) extraPatch.batchCode = editedBatch;
        if (editedExpiry) extraPatch.expiryDate = editedExpiry;
        if (Object.keys(extraPatch).length > 1) {
          await updateDoc(doc(db, 'pharmaReturns', ret.id), extraPatch).catch(() => undefined);
        }
        cancelledCount += 1;
      } else {
        const updatedRet: PharmaReturn = {
          ...ret,
          batchCode: editedBatch || ret.batchCode,
          expiryDate: editedExpiry || ret.expiryDate,
        };
        if (editedBatch || editedExpiry) {
          const metaPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
          if (editedBatch) metaPatch.batchCode = editedBatch;
          if (editedExpiry) metaPatch.expiryDate = editedExpiry;
          await updateDoc(doc(db, 'pharmaReturns', ret.id), metaPatch);
        }
        const addToStock = Boolean(decision.addToStock && decision.condition === 'resaleable');
        const adj = await approveAndAdjustPharmaReturn(actor, updatedRet, {
          verifiedQty: alloc.approvedQty,
          condition: decision.condition,
          addToStock,
          postCreditNote: true,
          verificationNote,
          refNo: ret.refNo,
          stockBatches,
        });
        approvedCount += 1;
        totalCreditedAmount += alloc.approvedAmount;
        void adj;
      }
    } else {
      // Username/Password Warehouse Staff Session: persist to server + pendingMutations queue for Firestore flush
      if (alloc.action === 'cancel_zero') {
        serverUpdates.push({
          id: ret.id,
          status: 'rejected',
          condition: decision.condition,
          batchCode: editedBatch || ret.batchCode || '',
          expiryDate: editedExpiry || ret.expiryDate || '',
          verifiedQty: 0,
          totalAmount: 0,
          approvedBy: actor.uid,
          approvedByName: (actor.displayName || 'Warehouse').slice(0, 100),
          approvedDate: today,
          verificationNote: verificationNote || 'Cancelled / 0 qty received by Warehouse',
          erpAdjusted: false,
        });
        cancelledCount += 1;
      } else {
        const noteId = `pln_wh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const creditNote: PartyLedgerNote = {
          id: noteId,
          orgId: ORG_ID,
          voucherNo: ret.returnNumber,
          noteDate: today,
          noteType: 'sales_return',
          custCode: ret.partyCode || ret.partyName,
          custName: ret.partyName,
          amount: alloc.approvedAmount,
          direction: 'credit',
          linkedInvoiceNo: ret.refNo || ret.returnNumber,
          salesmanName: entry.salesmanName,
          area: entry.area,
          status: 'posted',
          remarks: `WH Return Verified: ${ret.prodName} x${alloc.approvedQty}${(editedBatch || ret.batchCode) ? ` (Batch ${editedBatch || ret.batchCode})` : ''}${verificationNote ? ` — ${verificationNote}` : ''}`.slice(0, 300),
          createdBy: actor.uid,
          createdByName: (actor.displayName || 'Warehouse').slice(0, 100),
        };
        serverCreditNotes.push(creditNote as unknown as Record<string, unknown>);
        serverUpdates.push({
          id: ret.id,
          status: 'approved',
          condition: decision.condition,
          batchCode: editedBatch || ret.batchCode || '',
          expiryDate: editedExpiry || ret.expiryDate || '',
          verifiedQty: alloc.approvedQty,
          totalAmount: alloc.approvedAmount,
          approvedBy: actor.uid,
          approvedByName: (actor.displayName || 'Warehouse').slice(0, 100),
          approvedDate: today,
          verificationNote,
          erpAdjusted: true,
          adjustedAt: nowIso,
          ledgerNoteId: noteId,
          addToStock: Boolean(decision.addToStock && decision.condition === 'resaleable'),
          postCreditNote: true,
        });
        approvedCount += 1;
        totalCreditedAmount += alloc.approvedAmount;
      }
    }
  }

  if (!auth.currentUser && serverUpdates.length > 0) {
    const token = await getActiveBearerToken();
    const res = await fetch(resolveApiUrl('/api/erp/returns/summary-approve'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token || ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        updates: serverUpdates,
        creditNotes: serverCreditNotes,
      }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload?.error || `Failed to save warehouse return approval (HTTP ${res.status}).`);
    }
  }

  void emitLiveSyncEvent({
    module: 'warehouse',
    action: 'warehouse_return_summary.approve',
    targetId: itemGroup.groupKey,
  });

  return {
    approvedCount,
    cancelledCount,
    totalApprovedQty: totalApproved,
    totalShortageQty: totalShortage,
    totalCreditedAmount: Math.round(totalCreditedAmount * 100) / 100,
    firstAdjustedParty: firstShortAlloc
      ? {
          partyName: firstShortAlloc.partyName,
          originalQty: firstShortAlloc.originalQty,
          approvedQty: firstShortAlloc.approvedQty,
          deductedShortQty: firstShortAlloc.deductedShortQty,
        }
      : undefined,
  };
}
