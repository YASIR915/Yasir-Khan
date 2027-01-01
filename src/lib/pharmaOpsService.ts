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
import {
  BatchRecall,
  BatchRecallSeverity,
  BatchRecallStatus,
  ComplianceLog,
  ComplianceLogType,
  DamagedStockEntry,
  DamageReason,
  DamageStatus,
  DamageTransferType,
  ORG_ID,
  PdcCheque,
  PdcDirection,
  PdcStatus,
  PharmaReturn,
  PharmaReturnCondition,
  PharmaReturnMatchStatus,
  PharmaReturnStatus,
  PharmaReturnType,
  StockBatch,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ActorContext, createPartyLedgerNote, logAudit, shouldQueueOfflineLocally } from './erpService';
import { assertPortalWritable } from './devotechPortalMode';

function clamp(v: string | undefined, max: number): string {
  return (v ?? '').trim().slice(0, max);
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

// ---------------------------------------------------------------------------
// Sales Returns (Credit Notes) & Company Returns (Debit Notes)
// ---------------------------------------------------------------------------

export async function fetchPharmaReturns(): Promise<PharmaReturn[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'pharmaReturns'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PharmaReturn, 'id'>) }))
      .sort((a, b) => (b.returnDate || '').localeCompare(a.returnDate || '') || (b.returnNumber || '').localeCompare(a.returnNumber || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'pharmaReturns');
  }
}

export async function createPharmaReturn(
  actor: ActorContext,
  input: {
    returnType: PharmaReturnType;
    returnDate: string;
    company: string;
    partyName: string;
    partyCode?: string;
    prodCode: string;
    prodName: string;
    batchCode?: string;
    expiryDate?: string;
    qty: number;
    rate: number;
    condition: PharmaReturnCondition;
    refNo?: string;
    remarks?: string;
    collectedByName?: string;
    matchStatus?: PharmaReturnMatchStatus;
    soldRefInvoice?: string;
    soldQtyRef?: number;
    requiresAdminApproval?: boolean;
    exceptionReason?: string;
  }
): Promise<PharmaReturn> {
  assertPortalWritable('Pharma Return Entry');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const qty = Math.max(0, Number(input.qty) || 0);
  const rate = Math.max(0, Math.round((Number(input.rate) || 0) * 100) / 100);
  if (qty <= 0) throw new Error('Return quantity must be greater than zero.');
  const partyName = clamp(input.partyName, 140);
  const prodCode = clamp(input.prodCode, 40);
  const prodName = clamp(input.prodName, 140);
  const company = clamp(input.company, 60) || 'GENERAL';
  if (!partyName || !prodCode || !prodName) throw new Error('Party and item details are required.');

  const id = makeId('ret');
  const prefix = input.returnType === 'sales_return' ? 'SRN' : 'PRN';
  const yr = (input.returnDate || new Date().toISOString().slice(0, 10)).slice(0, 4);
  const returnNumber = `${prefix}-${yr}-${String(Date.now()).slice(-5)}`;
  const totalAmount = Math.round(qty * rate * 100) / 100;
  const actorName = clamp(actor.displayName || user.displayName || 'Staff', 100) || 'Staff';
  const collectedByName = clamp(input.collectedByName || actorName, 100) || actorName;
  const returnDate = clamp(input.returnDate, 20) || new Date().toISOString().slice(0, 10);

  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    returnNumber,
    returnType: input.returnType,
    returnDate,
    company,
    partyName,
    prodCode,
    prodName,
    qty,
    rate,
    totalAmount,
    condition: input.condition,
    status: 'pending',
    erpAdjusted: false,
    collectedByName,
    createdBy: user.uid,
    createdByName: actorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const partyCode = clamp(input.partyCode, 40);
  const batchCode = clamp(input.batchCode, 40).toUpperCase();
  const expiryDate = clamp(input.expiryDate, 20);
  const refNo = clamp(input.refNo, 80);
  const remarks = clamp(input.remarks, 400);
  const soldRefInvoice = clamp(input.soldRefInvoice, 60);
  const exceptionReason = clamp(input.exceptionReason, 400);
  const requiresAdminApproval = Boolean(input.requiresAdminApproval);
  if (partyCode) payload.partyCode = partyCode;
  if (batchCode) payload.batchCode = batchCode;
  if (expiryDate) payload.expiryDate = expiryDate;
  if (refNo) payload.refNo = refNo;
  if (remarks) payload.remarks = remarks;
  if (input.matchStatus) payload.matchStatus = input.matchStatus;
  if (soldRefInvoice) payload.soldRefInvoice = soldRefInvoice;
  if (typeof input.soldQtyRef === 'number' && input.soldQtyRef >= 0) payload.soldQtyRef = input.soldQtyRef;
  if (requiresAdminApproval) {
    payload.requiresAdminApproval = true;
    payload.adminExceptionApproved = false;
    if (exceptionReason) payload.exceptionReason = exceptionReason;
  }

  try {
    await setDoc(doc(db, 'pharmaReturns', id), payload);
    try {
      await logAudit(
        { ...actor, uid: user.uid },
        requiresAdminApproval ? 'pharma_return.exception_request' : 'pharma_return.pickup',
        'ReturnsHub',
        id,
        `${requiresAdminApproval ? 'Admin approval requested' : 'Pending pickup'} ${returnNumber} (${input.returnType}) ${partyName} ${prodName} x${qty} by ${collectedByName}`
      );
    } catch {
      // skip audit failure
    }
    return {
      id,
      orgId: ORG_ID,
      returnNumber,
      returnType: input.returnType,
      returnDate,
      company,
      partyName,
      partyCode: partyCode || undefined,
      prodCode,
      prodName,
      batchCode: batchCode || undefined,
      expiryDate: expiryDate || undefined,
      qty,
      rate,
      totalAmount,
      condition: input.condition,
      status: 'pending',
      erpAdjusted: false,
      collectedByName,
      refNo: refNo || undefined,
      remarks: remarks || undefined,
      matchStatus: input.matchStatus,
      soldRefInvoice: soldRefInvoice || undefined,
      soldQtyRef: input.soldQtyRef,
      requiresAdminApproval: requiresAdminApproval || undefined,
      adminExceptionApproved: requiresAdminApproval ? false : undefined,
      exceptionReason: exceptionReason || undefined,
      createdBy: user.uid,
      createdByName: actorName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pharmaReturns/${id}`);
  }
}

function normBatchKey(v?: string): string {
  return (v ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Warehouse Incharge / Admin verifies a pending return and automatically adjusts
 * ERP Stock (stockBatches) and Party Ledger (partyLedgerNotes credit note).
 * Guarded against double-posting via item.erpAdjusted.
 */
export async function approveAndAdjustPharmaReturn(
  actor: ActorContext,
  item: PharmaReturn,
  options: {
    verifiedQty: number;
    condition: PharmaReturnCondition;
    addToStock: boolean;
    postCreditNote: boolean;
    verificationNote?: string;
    refNo?: string;
    stockBatches: StockBatch[];
  }
): Promise<{ stockBatchId?: string; ledgerNoteId?: string; adjustedQty: number }> {
  assertPortalWritable('Approve Return');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  if (item.erpAdjusted) {
    throw new Error(`${item.returnNumber} is already adjusted in ERP.`);
  }
  if (item.requiresAdminApproval && !item.adminExceptionApproved && actor.role !== 'admin') {
    throw new Error('Admin approval is required before Warehouse can accept or adjust this unmatched return.');
  }
  const verifiedQty = Math.max(0, Number(options.verifiedQty) || 0);
  if (verifiedQty <= 0) {
    throw new Error('Verified quantity must be greater than zero.');
  }

  const approverName = clamp(actor.displayName || user.displayName || 'Warehouse', 100) || 'Warehouse';
  const today = new Date().toISOString().slice(0, 10);
  const adjustedAt = new Date().toISOString();
  const totalAmount = Math.round(verifiedQty * (Number(item.rate) || 0) * 100) / 100;
  const note = clamp(options.verificationNote, 300);
  const refNo = clamp(options.refNo ?? item.refNo, 80);

  let stockBatchId: string | undefined;
  let stockAdjustedQty = 0;

  if (options.addToStock) {
    const cleanProd = clamp(item.prodCode, 40) || 'ITEM';
    const cleanBatch = clamp(item.batchCode, 40).toUpperCase() || 'RET-VERIFY';
    const existingBatch = options.stockBatches.find(
      (b) =>
        normBatchKey(b.prodCode) === normBatchKey(cleanProd) &&
        normBatchKey(b.batchCode) === normBatchKey(cleanBatch)
    );
    const delta = item.returnType === 'sales_return' ? verifiedQty : -verifiedQty;

    if (existingBatch) {
      const nextUnits = Math.max(0, (Number(existingBatch.closingUnits) || 0) + delta);
      await updateDoc(doc(db, 'stockBatches', existingBatch.id), {
        closingUnits: nextUnits,
        date: today,
        updatedAt: serverTimestamp(),
      });
      stockBatchId = existingBatch.id;
      stockAdjustedQty = delta;
    } else if (item.returnType === 'sales_return') {
      const newStockId = makeId('retstk').replace(/[^a-zA-Z0-9_-]/g, '_');
      const batchPayload: Record<string, unknown> = {
        orgId: ORG_ID,
        company: clamp(item.company, 60) || 'GENERAL',
        prodCode: cleanProd,
        prodName: clamp(item.prodName, 140) || cleanProd,
        batchCode: cleanBatch,
        batchPrice: Math.max(0, Number(item.rate) || 0),
        tp: Math.max(0, Number(item.rate) || 0),
        closingUnits: verifiedQty,
        closingBonus: 0,
        date: today,
        supplier: `Return ${item.returnNumber}`,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (item.expiryDate) batchPayload.expiryDate = clamp(item.expiryDate, 20);
      await setDoc(doc(db, 'stockBatches', newStockId), batchPayload);
      stockBatchId = newStockId;
      stockAdjustedQty = verifiedQty;
    }
  }

  let ledgerNoteId: string | undefined;
  if (options.postCreditNote && item.returnType === 'sales_return' && totalAmount > 0) {
    const ledgerNote = await createPartyLedgerNote(actor, {
      voucherNo: item.returnNumber,
      noteDate: today,
      noteType: 'sales_return',
      custCode: item.partyCode || item.partyName,
      custName: item.partyName,
      amount: totalAmount,
      direction: 'credit',
      linkedInvoiceNo: refNo || item.returnNumber,
      remarks: clamp(
        `Verified return ${item.prodName} x${verifiedQty}${item.batchCode ? ` (Batch ${item.batchCode})` : ''}${note ? ` — ${note}` : ''}`,
        300
      ),
    });
    ledgerNoteId = ledgerNote.id;
  }

  const updatePayload: Record<string, unknown> = {
    status: 'approved',
    condition: options.condition,
    verifiedQty,
    totalAmount,
    approvedBy: user.uid,
    approvedByName: approverName,
    approvedDate: today,
    erpAdjusted: true,
    adjustedAt,
    stockAdjustedQty: Math.abs(stockAdjustedQty),
    addToStock: Boolean(options.addToStock),
    postCreditNote: Boolean(options.postCreditNote && item.returnType === 'sales_return'),
    updatedAt: serverTimestamp(),
  };
  if (refNo) updatePayload.refNo = refNo;
  if (note) updatePayload.verificationNote = note;
  if (stockBatchId) updatePayload.stockBatchId = stockBatchId;
  if (ledgerNoteId) updatePayload.ledgerNoteId = ledgerNoteId;
  if (item.requiresAdminApproval && !item.adminExceptionApproved && actor.role === 'admin') {
    updatePayload.adminExceptionApproved = true;
    updatePayload.adminApprovedBy = user.uid;
    updatePayload.adminApprovedByName = approverName;
    updatePayload.adminApprovedAt = adjustedAt;
  }

  try {
    await updateDoc(doc(db, 'pharmaReturns', item.id), updatePayload);
    try {
      await logAudit(
        { ...actor, uid: user.uid },
        'pharma_return.approve_adjust',
        'ReturnsHub',
        item.id,
        `Approved & uploaded ${item.returnNumber}: x${verifiedQty}${stockBatchId ? ' [stock updated]' : ''}${ledgerNoteId ? ' [credit note posted]' : ''}`
      );
    } catch {
      // ignore audit failure
    }
    return { stockBatchId, ledgerNoteId, adjustedQty: verifiedQty };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pharmaReturns/${item.id}`);
  }
}

export async function adminApproveReturnException(
  actor: ActorContext,
  item: PharmaReturn,
  note?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  if (actor.role !== 'admin') {
    throw new Error('Only Admin can approve unmatched / non-billed Sales Return exceptions.');
  }
  const approverName = clamp(actor.displayName || user.displayName || 'Admin', 100) || 'Admin';
  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    adminExceptionApproved: true,
    adminApprovedBy: user.uid,
    adminApprovedByName: approverName,
    adminApprovedAt: nowIso,
    updatedAt: serverTimestamp(),
  };
  if (note?.trim()) payload.verificationNote = clamp(note.trim(), 300);
  try {
    await updateDoc(doc(db, 'pharmaReturns', item.id), payload);
    try {
      await logAudit(
        { ...actor, uid: user.uid },
        'pharma_return.admin_exception_approve',
        'ReturnsHub',
        item.id,
        `Admin approved unmatched return exception ${item.returnNumber} (${item.partyName} / ${item.prodName} Batch ${item.batchCode || '—'})`
      );
    } catch {
      // ignore audit failure
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pharmaReturns/${item.id}`);
  }
}

export async function rejectPharmaReturn(
  actor: ActorContext,
  item: PharmaReturn,
  reason: string
): Promise<void> {
  assertPortalWritable('Reject Return');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const approverName = clamp(actor.displayName || user.displayName || 'Warehouse', 100) || 'Warehouse';
  const today = new Date().toISOString().slice(0, 10);
  try {
    await updateDoc(doc(db, 'pharmaReturns', item.id), {
      status: 'rejected',
      approvedBy: user.uid,
      approvedByName: approverName,
      approvedDate: today,
      verificationNote: clamp(reason, 300) || 'Rejected by warehouse',
      erpAdjusted: false,
      updatedAt: serverTimestamp(),
    });
    try {
      await logAudit({ ...actor, uid: user.uid }, 'pharma_return.reject', 'ReturnsHub', item.id, `Rejected ${item.returnNumber}: ${clamp(reason, 120)}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pharmaReturns/${item.id}`);
  }
}

export async function updatePharmaReturnStatus(
  actor: ActorContext,
  item: PharmaReturn,
  status: PharmaReturnStatus,
  refNo?: string
): Promise<void> {
  assertPortalWritable('Update Return');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const payload: Record<string, unknown> = { status, updatedAt: serverTimestamp() };
  if (refNo !== undefined) payload.refNo = clamp(refNo, 80);
  try {
    await updateDoc(doc(db, 'pharmaReturns', item.id), payload);
    try {
      await logAudit({ ...actor, uid: user.uid }, 'pharma_return.status', 'ReturnsHub', item.id, `${item.returnNumber} -> ${status}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pharmaReturns/${item.id}`);
  }
}

export async function deletePharmaReturn(actor: ActorContext, item: PharmaReturn): Promise<void> {
  assertPortalWritable('Delete Return');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  try {
    await deleteDoc(doc(db, 'pharmaReturns', item.id));
    try {
      await logAudit({ ...actor, uid: user.uid }, 'pharma_return.delete', 'ReturnsHub', item.id, `Deleted ${item.returnNumber}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pharmaReturns/${item.id}`);
  }
}

// ---------------------------------------------------------------------------
// Post-Dated Cheques (PDC) Tracker
// ---------------------------------------------------------------------------

export async function fetchPdcCheques(): Promise<PdcCheque[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'pdcCheques'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PdcCheque, 'id'>) }))
      .sort((a, b) => (a.clearingDate || '').localeCompare(b.clearingDate || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'pdcCheques');
  }
}

export async function createPdcCheque(
  actor: ActorContext,
  input: {
    direction: PdcDirection;
    chequeNo: string;
    bankName: string;
    partyName: string;
    company?: string;
    issueDate: string;
    clearingDate: string;
    amount: number;
    remarks?: string;
  }
): Promise<PdcCheque> {
  assertPortalWritable('PDC Cheque Entry');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const chequeNo = clamp(input.chequeNo, 40);
  const bankName = clamp(input.bankName, 100);
  const partyName = clamp(input.partyName, 140);
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!chequeNo || !bankName || !partyName || amount <= 0) {
    throw new Error('Cheque No, Bank, Party, and positive Amount are required.');
  }
  const id = makeId('pdc');
  const actorName = clamp(actor.displayName || user.displayName || 'Manager', 100) || 'Manager';
  const issueDate = clamp(input.issueDate, 20) || new Date().toISOString().slice(0, 10);
  const clearingDate = clamp(input.clearingDate, 20) || issueDate;
  const company = clamp(input.company, 60);
  const remarks = clamp(input.remarks, 400);

  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    direction: input.direction,
    chequeNo,
    bankName,
    partyName,
    issueDate,
    clearingDate,
    amount,
    status: 'pending',
    createdBy: user.uid,
    createdByName: actorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (company) payload.company = company;
  if (remarks) payload.remarks = remarks;

  try {
    await setDoc(doc(db, 'pdcCheques', id), payload);
    try {
      await logAudit({ ...actor, uid: user.uid }, 'pdc.create', 'PdcTracker', id, `${input.direction} cheque ${chequeNo} (${amount})`);
    } catch {
      // ignore
    }
    return {
      id,
      orgId: ORG_ID,
      direction: input.direction,
      chequeNo,
      bankName,
      partyName,
      company: company || undefined,
      issueDate,
      clearingDate,
      amount,
      status: 'pending',
      remarks: remarks || undefined,
      createdBy: user.uid,
      createdByName: actorName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pdcCheques/${id}`);
  }
}

export async function updatePdcChequeStatus(
  actor: ActorContext,
  cheque: PdcCheque,
  status: PdcStatus,
  clearingDate?: string
): Promise<void> {
  assertPortalWritable('PDC Cheque Update');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const payload: Record<string, unknown> = {
    status,
    clearingDate: clamp(clearingDate || cheque.clearingDate, 20) || cheque.clearingDate,
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'pdcCheques', cheque.id), payload);
    try {
      await logAudit({ ...actor, uid: user.uid }, 'pdc.status', 'PdcTracker', cheque.id, `Cheque ${cheque.chequeNo} -> ${status}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `pdcCheques/${cheque.id}`);
  }
}

export async function deletePdcCheque(actor: ActorContext, cheque: PdcCheque): Promise<void> {
  assertPortalWritable('Delete PDC Cheque');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  try {
    await deleteDoc(doc(db, 'pdcCheques', cheque.id));
    try {
      await logAudit({ ...actor, uid: user.uid }, 'pdc.delete', 'PdcTracker', cheque.id, `Deleted cheque ${cheque.chequeNo}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pdcCheques/${cheque.id}`);
  }
}

// ---------------------------------------------------------------------------
// Cold-Chain Temperature & Narcotics Compliance Register
// ---------------------------------------------------------------------------

export async function fetchComplianceLogs(): Promise<ComplianceLog[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'complianceLogs'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceLog, 'id'>) }))
      .sort((a, b) => (b.logDate || '').localeCompare(a.logDate || '') || (b.logTime || '').localeCompare(a.logTime || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'complianceLogs');
  }
}

export async function createComplianceLog(
  actor: ActorContext,
  input: {
    logType: ComplianceLogType;
    logDate: string;
    logTime?: string;
    unitOrItem: string;
    tempC?: number;
    batchCode?: string;
    qty?: number;
    actionType?: 'receipt' | 'issue' | 'check' | 'alert';
    partyOrRef?: string;
    checkedBy?: string;
    remarks?: string;
  }
): Promise<ComplianceLog> {
  assertPortalWritable('Compliance Log Entry');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const unitOrItem = clamp(input.unitOrItem, 140);
  if (!unitOrItem) throw new Error('Fridge / Unit or Item name is required.');
  const checkedBy = clamp(input.checkedBy || actor.displayName || user.displayName || 'Staff', 100) || 'Staff';
  const id = makeId('cmp');
  const logDate = clamp(input.logDate, 20) || new Date().toISOString().slice(0, 10);
  const logTime = clamp(input.logTime, 12) || new Date().toTimeString().slice(0, 5);

  const hasTemp = input.logType === 'cold_chain' && input.tempC !== undefined && Number.isFinite(Number(input.tempC));
  const tempC = hasTemp ? Math.max(-40, Math.min(60, Math.round(Number(input.tempC) * 10) / 10)) : undefined;
  const inRange = hasTemp ? (tempC as number) >= 2 && (tempC as number) <= 8 : undefined;
  const batchCode = clamp(input.batchCode, 40).toUpperCase();
  const qty = input.qty !== undefined && Number(input.qty) >= 0 ? Math.max(0, Number(input.qty)) : undefined;
  const partyOrRef = clamp(input.partyOrRef, 140);
  const remarks = clamp(input.remarks, 400);
  const actionType = input.actionType || (hasTemp ? (inRange ? 'check' : 'alert') : 'issue');

  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    logType: input.logType,
    logDate,
    logTime,
    unitOrItem,
    actionType,
    checkedBy,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (tempC !== undefined) payload.tempC = tempC;
  if (inRange !== undefined) payload.inRange = inRange;
  if (batchCode) payload.batchCode = batchCode;
  if (qty !== undefined) payload.qty = qty;
  if (partyOrRef) payload.partyOrRef = partyOrRef;
  if (remarks) payload.remarks = remarks;

  try {
    await setDoc(doc(db, 'complianceLogs', id), payload);
    try {
      await logAudit({ ...actor, uid: user.uid }, 'compliance.create', 'ComplianceLog', id, `${input.logType}: ${unitOrItem}`);
    } catch {
      // ignore
    }
    return {
      id,
      orgId: ORG_ID,
      logType: input.logType,
      logDate,
      logTime,
      unitOrItem,
      tempC,
      inRange,
      batchCode: batchCode || undefined,
      qty,
      actionType,
      partyOrRef: partyOrRef || undefined,
      checkedBy,
      remarks: remarks || undefined,
      createdBy: user.uid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `complianceLogs/${id}`);
  }
}

export async function deleteComplianceLog(actor: ActorContext, log: ComplianceLog): Promise<void> {
  assertPortalWritable('Delete Compliance Log');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  try {
    await deleteDoc(doc(db, 'complianceLogs', log.id));
    try {
      await logAudit({ ...actor, uid: user.uid }, 'compliance.delete', 'ComplianceLog', log.id, `Deleted ${log.logType} log`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `complianceLogs/${log.id}`);
  }
}

// ---------------------------------------------------------------------------
// Batch Recall & Quarantine Protocol
// ---------------------------------------------------------------------------

export async function fetchBatchRecalls(): Promise<BatchRecall[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'batchRecalls'), where('orgId', '==', ORG_ID), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BatchRecall, 'id'>) }))
      .sort((a, b) => {
        if (a.status === 'active' && b.status !== 'active') return -1;
        if (b.status === 'active' && a.status !== 'active') return 1;
        return (b.recallDate || '').localeCompare(a.recallDate || '');
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'batchRecalls');
  }
}

export async function createBatchRecall(
  actor: ActorContext,
  input: {
    recallDate: string;
    company: string;
    prodCode: string;
    prodName: string;
    batchCode: string;
    severity: BatchRecallSeverity;
    authorityRef?: string;
    reason: string;
  }
): Promise<BatchRecall> {
  assertPortalWritable('Batch Recall Entry');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const prodCode = clamp(input.prodCode, 40);
  const prodName = clamp(input.prodName, 140);
  const batchCode = clamp(input.batchCode, 40).toUpperCase();
  const reason = clamp(input.reason, 400);
  const company = clamp(input.company, 60) || 'GENERAL';
  if (!prodCode || !prodName || !batchCode || !reason) {
    throw new Error('Product, batch code, and recall reason are required.');
  }

  const id = makeId('rcl');
  const recallDate = clamp(input.recallDate, 20) || new Date().toISOString().slice(0, 10);
  const recallNumber = `RCL-${recallDate.slice(0, 4)}-${String(Date.now()).slice(-5)}`;
  const actorName = clamp(actor.displayName || user.displayName || 'Manager', 100) || 'Manager';
  const authorityRef = clamp(input.authorityRef, 100);

  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    recallNumber,
    recallDate,
    company,
    prodCode,
    prodName,
    batchCode,
    severity: input.severity,
    reason,
    status: 'active',
    createdBy: user.uid,
    createdByName: actorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (authorityRef) payload.authorityRef = authorityRef;

  try {
    await setDoc(doc(db, 'batchRecalls', id), payload);
    try {
      await logAudit({ ...actor, uid: user.uid }, 'batch_recall.create', 'BatchRecall', id, `Recall ${recallNumber}: ${prodName} batch ${batchCode}`);
    } catch {
      // ignore
    }
    return {
      id,
      orgId: ORG_ID,
      recallNumber,
      recallDate,
      company,
      prodCode,
      prodName,
      batchCode,
      severity: input.severity,
      authorityRef: authorityRef || undefined,
      reason,
      status: 'active',
      createdBy: user.uid,
      createdByName: actorName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `batchRecalls/${id}`);
  }
}

export async function updateBatchRecallStatus(
  actor: ActorContext,
  recall: BatchRecall,
  status: BatchRecallStatus,
  resolutionNote?: string
): Promise<void> {
  assertPortalWritable('Batch Recall Update');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const resolverName = clamp(actor.displayName || user.displayName || 'Manager', 100) || 'Manager';
  const today = new Date().toISOString().slice(0, 10);
  const payload: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (status !== 'active') {
    payload.resolvedBy = user.uid;
    payload.resolvedByName = resolverName;
    payload.resolvedDate = today;
  }
  if (resolutionNote !== undefined) {
    payload.resolutionNote = clamp(resolutionNote, 300);
  }
  try {
    await updateDoc(doc(db, 'batchRecalls', recall.id), payload);
    try {
      await logAudit({ ...actor, uid: user.uid }, 'batch_recall.status', 'BatchRecall', recall.id, `${recall.recallNumber} (${recall.batchCode}) -> ${status}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `batchRecalls/${recall.id}`);
  }
}

export async function deleteBatchRecall(actor: ActorContext, recall: BatchRecall): Promise<void> {
  assertPortalWritable('Delete Batch Recall');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  try {
    await deleteDoc(doc(db, 'batchRecalls', recall.id));
    try {
      await logAudit({ ...actor, uid: user.uid }, 'batch_recall.delete', 'BatchRecall', recall.id, `Deleted recall ${recall.recallNumber}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `batchRecalls/${recall.id}`);
  }
}

// ---------------------------------------------------------------------------
// Damage Stock Quarantine & Transfer Out
// ---------------------------------------------------------------------------

export async function fetchDamagedStock(): Promise<DamagedStockEntry[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'damagedStock'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DamagedStockEntry, 'id'>) }))
      .sort((a, b) => {
        const aOpen = a.status === 'in_damage' || a.status === 'partial_out';
        const bOpen = b.status === 'in_damage' || b.status === 'partial_out';
        if (aOpen && !bOpen) return -1;
        if (bOpen && !aOpen) return 1;
        return (b.damageDate || '').localeCompare(a.damageDate || '');
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'damagedStock');
  }
}

/**
 * Moves damaged quantity out of saleable stockBatches (if deductFromSaleable=true)
 * into damagedStock so Sales Invoices never pick it while Transfer Out can send it out.
 */
export async function moveStockToDamage(
  actor: ActorContext,
  input: {
    damageDate: string;
    company: string;
    prodCode: string;
    prodName: string;
    batchCode: string;
    expiryDate?: string;
    qty: number;
    rate: number;
    reason: DamageReason;
    deductFromSaleable: boolean;
    sourceStockBatchId?: string;
    sourceReturnId?: string;
    remarks?: string;
    stockBatches: StockBatch[];
  }
): Promise<DamagedStockEntry> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const qty = Math.max(0, Number(input.qty) || 0);
  const rate = Math.max(0, Math.round((Number(input.rate) || 0) * 100) / 100);
  if (qty <= 0) throw new Error('Damaged quantity must be greater than zero.');
  const prodCode = clamp(input.prodCode, 40);
  const prodName = clamp(input.prodName, 140);
  const batchCode = clamp(input.batchCode, 40).toUpperCase() || 'DAMAGE';
  const company = clamp(input.company, 60) || 'GENERAL';
  if (!prodCode || !prodName) throw new Error('Item code and name are required.');

  const today = clamp(input.damageDate, 20) || new Date().toISOString().slice(0, 10);
  let sourceStockBatchId = clamp(input.sourceStockBatchId, 128);

  if (input.deductFromSaleable) {
    const matched = sourceStockBatchId
      ? input.stockBatches.find((b) => b.id === sourceStockBatchId)
      : input.stockBatches.find(
          (b) =>
            normBatchKey(b.prodCode) === normBatchKey(prodCode) &&
            normBatchKey(b.batchCode) === normBatchKey(batchCode)
        );
    if (matched) {
      const avail = Math.max(0, Number(matched.closingUnits) || 0);
      if (qty > avail) {
        throw new Error(`Only ${avail} saleable units available in batch ${matched.batchCode}.`);
      }
      await updateDoc(doc(db, 'stockBatches', matched.id), {
        closingUnits: Math.max(0, avail - qty),
        date: today,
        updatedAt: serverTimestamp(),
      });
      sourceStockBatchId = matched.id;
    }
  }

  const id = makeId('dmg');
  const damageNumber = `DMG-${today.slice(0, 4)}-${String(Date.now()).slice(-5)}`;
  const totalValue = Math.round(qty * rate * 100) / 100;
  const actorName = clamp(actor.displayName || user.displayName || 'Warehouse', 100) || 'Warehouse';
  const expiryDate = clamp(input.expiryDate, 20);
  const sourceReturnId = clamp(input.sourceReturnId, 128);
  const remarks = clamp(input.remarks, 400);

  const payload: Record<string, unknown> = {
    orgId: ORG_ID,
    damageNumber,
    damageDate: today,
    company,
    prodCode,
    prodName,
    batchCode,
    qty,
    transferredQty: 0,
    remainingQty: qty,
    rate,
    totalValue,
    reason: input.reason,
    status: 'in_damage',
    createdBy: user.uid,
    createdByName: actorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (expiryDate) payload.expiryDate = expiryDate;
  if (sourceStockBatchId) payload.sourceStockBatchId = sourceStockBatchId;
  if (sourceReturnId) payload.sourceReturnId = sourceReturnId;
  if (remarks) payload.remarks = remarks;

  try {
    await setDoc(doc(db, 'damagedStock', id), payload);
    try {
      await logAudit(
        { ...actor, uid: user.uid },
        'damage_stock.create',
        'DamageStock',
        id,
        `Moved ${prodName} (${batchCode}) x${qty} to Damage Quarantine (${damageNumber})`
      );
    } catch {
      // ignore
    }
    return {
      id,
      orgId: ORG_ID,
      damageNumber,
      damageDate: today,
      company,
      prodCode,
      prodName,
      batchCode,
      expiryDate: expiryDate || undefined,
      qty,
      transferredQty: 0,
      remainingQty: qty,
      rate,
      totalValue,
      reason: input.reason,
      status: 'in_damage',
      sourceStockBatchId: sourceStockBatchId || undefined,
      sourceReturnId: sourceReturnId || undefined,
      remarks: remarks || undefined,
      createdBy: user.uid,
      createdByName: actorName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `damagedStock/${id}`);
  }
}

export async function transferOutDamagedStock(
  actor: ActorContext,
  entry: DamagedStockEntry,
  options: {
    transferQty: number;
    transferType: DamageTransferType;
    transferTo: string;
    transferRef?: string;
    transferDate: string;
    receiverName?: string;
    receiverMobile?: string;
    signatureDataUrl?: string;
    receivingPhotoDataUrl?: string;
    remarks?: string;
    createCompanyReturnNote?: boolean;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const transferQty = Math.max(0, Number(options.transferQty) || 0);
  if (transferQty <= 0) throw new Error('Transfer out quantity must be greater than zero.');
  if (transferQty > entry.remainingQty) {
    throw new Error(`Only ${entry.remainingQty} damaged units remain to transfer out.`);
  }
  const transferTo = clamp(options.transferTo, 140) || entry.company;
  const transferRef = clamp(options.transferRef, 80);
  const transferDate = clamp(options.transferDate, 20) || new Date().toISOString().slice(0, 10);
  const remarks = clamp(options.remarks, 400);

  const nextTransferred = (Number(entry.transferredQty) || 0) + transferQty;
  const nextRemaining = Math.max(0, (Number(entry.remainingQty) || 0) - transferQty);
  const nextStatus: DamageStatus =
    nextRemaining > 0
      ? 'partial_out'
      : options.transferType === 'disposal'
      ? 'disposed'
      : 'transferred_out';

  if (options.createCompanyReturnNote && options.transferType === 'company_return') {
    await createPharmaReturn(actor, {
      returnType: 'company_return',
      returnDate: transferDate,
      company: entry.company,
      partyName: transferTo,
      prodCode: entry.prodCode,
      prodName: entry.prodName,
      batchCode: entry.batchCode,
      expiryDate: entry.expiryDate,
      qty: transferQty,
      rate: entry.rate,
      condition: 'damaged',
      refNo: transferRef || entry.damageNumber,
      remarks: clamp(`Damage Transfer Out (${entry.damageNumber})${remarks ? ` — ${remarks}` : ''}`, 400),
      collectedByName: actor.displayName || user.displayName || 'Warehouse',
    });
  }

  const payload: Record<string, unknown> = {
    transferredQty: nextTransferred,
    remainingQty: nextRemaining,
    status: nextStatus,
    transferType: options.transferType,
    transferTo,
    transferDate,
    updatedAt: serverTimestamp(),
  };
  if (transferRef) payload.transferRef = transferRef;
  if (remarks) payload.remarks = remarks;
  const receiverName = clamp(options.receiverName, 120);
  const receiverMobile = clamp(options.receiverMobile, 40);
  if (receiverName) payload.receiverName = receiverName;
  if (receiverMobile) payload.receiverMobile = receiverMobile;
  if (options.signatureDataUrl?.trim()) {
    const sig = options.signatureDataUrl.trim();
    if (/^data:image\/(jpeg|jpg|png|webp);base64,/.test(sig) && sig.length <= 88000) {
      payload.signatureDataUrl = sig;
    }
  }
  if (options.receivingPhotoDataUrl?.trim()) {
    const photo = options.receivingPhotoDataUrl.trim();
    if (/^data:image\/(jpeg|jpg|png|webp);base64,/.test(photo) && photo.length <= 155000) {
      payload.receivingPhotoDataUrl = photo;
    }
  }

  try {
    await updateDoc(doc(db, 'damagedStock', entry.id), payload);
    try {
      await logAudit(
        { ...actor, uid: user.uid },
        'damage_stock.transfer_out',
        'DamageStock',
        entry.id,
        `Transfer Out ${entry.damageNumber}: x${transferQty} -> ${transferTo} (${options.transferType})`
      );
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `damagedStock/${entry.id}`);
  }
}

export async function restoreDamagedStockToSaleable(
  actor: ActorContext,
  entry: DamagedStockEntry,
  stockBatches: StockBatch[],
  note?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  const qtyToRestore = Math.max(0, Number(entry.remainingQty) || 0);
  if (qtyToRestore <= 0) throw new Error('No remaining damaged units to restore.');
  const today = new Date().toISOString().slice(0, 10);

  const matched = entry.sourceStockBatchId
    ? stockBatches.find((b) => b.id === entry.sourceStockBatchId)
    : stockBatches.find(
        (b) =>
          normBatchKey(b.prodCode) === normBatchKey(entry.prodCode) &&
          normBatchKey(b.batchCode) === normBatchKey(entry.batchCode)
      );
  if (matched) {
    await updateDoc(doc(db, 'stockBatches', matched.id), {
      closingUnits: Math.max(0, (Number(matched.closingUnits) || 0) + qtyToRestore),
      date: today,
      updatedAt: serverTimestamp(),
    });
  } else {
    const newStockId = makeId('rststk');
    const payload: Record<string, unknown> = {
      orgId: ORG_ID,
      company: entry.company,
      prodCode: entry.prodCode,
      prodName: entry.prodName,
      batchCode: entry.batchCode,
      batchPrice: entry.rate,
      tp: entry.rate,
      closingUnits: qtyToRestore,
      closingBonus: 0,
      date: today,
      supplier: `Restored ${entry.damageNumber}`,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (entry.expiryDate) payload.expiryDate = entry.expiryDate;
    await setDoc(doc(db, 'stockBatches', newStockId), payload);
  }

  try {
    await updateDoc(doc(db, 'damagedStock', entry.id), {
      remainingQty: 0,
      status: 'restored',
      remarks: clamp(note || `Restored ${qtyToRestore} units to saleable stock`, 400),
      updatedAt: serverTimestamp(),
    });
    try {
      await logAudit(
        { ...actor, uid: user.uid },
        'damage_stock.restore',
        'DamageStock',
        entry.id,
        `Restored ${entry.damageNumber} x${qtyToRestore} to saleable stock`
      );
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `damagedStock/${entry.id}`);
  }
}

export async function deleteDamagedStock(actor: ActorContext, entry: DamagedStockEntry): Promise<void> {
  assertPortalWritable('Delete Damaged Stock');
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');
  try {
    await deleteDoc(doc(db, 'damagedStock', entry.id));
    try {
      await logAudit({ ...actor, uid: user.uid }, 'damage_stock.delete', 'DamageStock', entry.id, `Deleted ${entry.damageNumber}`);
    } catch {
      // ignore
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `damagedStock/${entry.id}`);
  }
}


