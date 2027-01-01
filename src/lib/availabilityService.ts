import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AvailabilityDocument,
  AvailabilityLineItem,
  AvailabilityStatus,
  Customer,
  ORG_ID,
  Product,
} from '../types/erp';
import { db, handleFirestoreError, OperationType } from './firebase';
import { ActorContext } from './erpService';
import {
  applyAvailabilityConversion,
  calculateAvailabilityTotals,
  computeNextAvailSequence,
  formatAvailNumber,
} from './availabilityEngine';
import { makeCcvLockDocId } from './ccvEngine';
import { assertValidBatchExpiryLines } from './batchExpiryGuard';
import { assertPortalWritable } from './devotechPortalMode';

function clampStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function makeAvailId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export async function fetchAvailabilities(): Promise<AvailabilityDocument[]> {
  try {
    const q = query(
      collection(db, 'availabilities'),
      where('orgId', '==', ORG_ID),
      orderBy('createdAt', 'desc'),
      limit(500)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AvailabilityDocument, 'id'>),
    }));
  } catch (err) {
    // Fallback without orderBy if composite index isn't present yet
    try {
      const qFallback = query(
        collection(db, 'availabilities'),
        where('orgId', '==', ORG_ID),
        limit(500)
      );
      const snap = await getDocs(qFallback);
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AvailabilityDocument, 'id'>),
      }));
      return list.sort((a, b) => (b.sequence || 0) - (a.sequence || 0));
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.LIST, 'availabilities');
    }
  }
}

export interface CreateAvailabilityInput {
  customer: Customer;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName: string;
  bookerId?: string;
  bookerCode?: string;
  bookerName?: string;
  issueDate: string;
  taxRate: number;
  notes?: string;
  accountOn?: 'normal' | 'fake';
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  existingDocs: AvailabilityDocument[];
  items: Array<{
    product: Product;
    batchNo?: string;
    expiryDate?: string;
    batchExp?: string;
    mrp?: number;
    unitPrice: number;
    quantity: number;
    bonus?: number;
    cartons?: number;
    discountAmount?: number;
  }>;
}

export async function createAvailabilityDoc(
  actor: ActorContext,
  input: CreateAvailabilityInput
): Promise<AvailabilityDocument> {
  assertPortalWritable('Availability Entry');
  if (!input.salesmanName.trim()) {
    throw new Error('Please select a Salesman before saving Availability.');
  }
  if (!input.items.length) {
    throw new Error('Add at least one item.');
  }

  // Mandatory Batch & Expiry guard — rejects blank, NIL, N/A, 0, DEFAULT, and missing expiry
  assertValidBatchExpiryLines(
    'AVAILABILITY',
    input.items.map((it) => ({
      itemName: it.product.name,
      batchNo: it.batchNo,
      expiryDate: it.expiryDate,
      batchExp: it.batchExp,
      qty: it.quantity,
    })),
  );

  const lines: AvailabilityLineItem[] = input.items.map((it) => {
    const qty = Math.max(1, Number(it.quantity) || 1);
    const bonus = Math.max(0, Number(it.bonus) || 0);
    const cartons = Math.max(0, Number(it.cartons) || 0);
    const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
    const disc = Math.max(0, Number(it.discountAmount) || 0);
    const lineTotal = Math.max(0, qty * unitPrice - disc);
    const line: AvailabilityLineItem = {
      productId: clampStr(it.product.id, 128),
      sku: clampStr(it.product.sku, 60),
      productName: clampStr(it.product.name, 160),
      unitPrice,
      quantity: qty,
      bonus,
      cartons,
      discountAmount: disc,
      convertedQty: 0,
      lineTotal: Number(lineTotal.toFixed(2)),
    };
    if (it.batchNo) line.batchNo = clampStr(it.batchNo, 60);
    if (it.expiryDate) line.expiryDate = clampStr(it.expiryDate, 30);
    if (it.batchExp) line.batchExp = clampStr(it.batchExp, 80);
    if (it.mrp !== undefined) line.mrp = Math.max(0, Number(it.mrp) || 0);
    return line;
  });

  const totals = calculateAvailabilityTotals(lines, input.taxRate);
  const availId = makeAvailId('avail');
  const year = parseInt((input.issueDate || new Date().toISOString()).slice(0, 4), 10) || new Date().getFullYear();
  const fallbackNextSeq = computeNextAvailSequence(input.existingDocs);

  let createdDoc!: AvailabilityDocument;

  try {
    await runTransaction(db, async (tx) => {
      const counterRef = doc(db, 'erpCounters', 'avail');
      const counterSnap = await tx.get(counterRef);
      const exists = counterSnap.exists();
      const prevSeq = exists ? Number(counterSnap.data().lastSequence) || 0 : 0;
      const nextSeq = exists ? prevSeq + 1 : 1;
      const availNumber = formatAvailNumber(Math.max(nextSeq, fallbackNextSeq));
      const finalSeq = Math.max(nextSeq, fallbackNextSeq);

      const payload: Record<string, unknown> = {
        orgId: ORG_ID,
        availNumber,
        year,
        sequence: finalSeq,
        customerId: clampStr(input.customer.id, 128),
        customerName: clampStr(input.customer.company || input.customer.name, 120),
        salesmanName: clampStr(input.salesmanName, 100),
        status: 'pending' as AvailabilityStatus,
        issueDate: clampStr(input.issueDate, 20),
        subtotal: totals.subtotal,
        taxRate: Math.max(0, Math.min(100, Number(input.taxRate) || 0)),
        taxAmount: totals.taxAmount,
        discountTotal: totals.discountTotal,
        totalUnits: totals.totalUnits,
        totalBonus: totals.totalBonus,
        totalCartons: totals.totalCartons,
        totalAmount: totals.totalAmount,
        convertedUnits: 0,
        convertedAmount: 0,
        convertedInvoiceIds: [],
        convertedInvoiceNumbers: [],
        items: lines.slice(0, 100),
        createdBy: actor.uid,
        createdByName: clampStr(actor.displayName || 'Admin', 100),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const optStr = (key: string, val: string | undefined, max: number) => {
        const clean = clampStr(val, max);
        if (clean) payload[key] = clean;
      };
      optStr('partyCode', input.customer.custCode, 40);
      optStr('partyAddress', input.customer.address, 240);
      optStr('partyNtn', input.customer.ntn, 40);
      optStr('partyType', input.customer.custType, 60);
      optStr('licenseNo', input.customer.licenseNo, 80);
      optStr('licenseExpiry', input.customer.licenseExpiry, 30);
      optStr('form9No', input.customer.form9No, 80);
      optStr('form9Expiry', input.customer.form9Expiry, 30);
      optStr('bookerId', input.bookerId, 128);
      optStr('bookerCode', input.bookerCode, 40);
      optStr('bookerName', input.bookerName, 100);
      optStr('salesmanId', input.salesmanId, 128);
      optStr('salesmanCode', input.salesmanCode, 40);
      optStr('notes', input.notes, 500);
      if (input.accountOn) payload.accountOn = input.accountOn;
      optStr('settlementPartyId', input.settlementPartyId, 128);
      optStr('settlementPartyCode', input.settlementPartyCode, 40);
      optStr('settlementPartyName', input.settlementPartyName, 120);

      if (exists) {
        tx.update(counterRef, {
          lastSequence: prevSeq + 1,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          orgId: ORG_ID,
          counterKey: 'avail',
          prefix: 'AVAIL',
          lastSequence: 1,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      }
      tx.set(doc(db, 'availabilities', availId), payload);

      createdDoc = {
        id: availId,
        ...(payload as Omit<AvailabilityDocument, 'id'>),
      };
    });

    return createdDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `availabilities/${availId}`);
  }
}

export async function updateAvailabilityCcvRef(
  availId: string,
  ccvNumber: string
): Promise<void> {
  assertPortalWritable('Availability Update');
  try {
    await updateDoc(doc(db, 'availabilities', availId), {
      ccv: clampStr(ccvNumber, 40),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `availabilities/${availId}`);
  }
}

export async function recordAvailabilityConversion(
  availDoc: AvailabilityDocument,
  soldLines: Array<{ lineIndex: number; soldQty: number }>,
  invoiceId: string,
  invoiceNumber: string
): Promise<void> {
  const next = applyAvailabilityConversion(availDoc, soldLines, invoiceId, invoiceNumber);
  try {
    await updateDoc(doc(db, 'availabilities', availDoc.id), {
      status: next.status,
      items: next.items,
      convertedUnits: next.convertedUnits,
      convertedAmount: next.convertedAmount,
      convertedInvoiceIds: next.convertedInvoiceIds,
      convertedInvoiceNumbers: next.convertedInvoiceNumbers,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `availabilities/${availDoc.id}`);
  }
}

export async function cancelAvailabilityDoc(availId: string): Promise<void> {
  assertPortalWritable('Cancel Availability');
  try {
    const lockSnap = await getDoc(doc(db, 'ccvInvoiceLocks', makeCcvLockDocId(`avail:${availId}`)));
    if (lockSnap.exists()) {
      const lock = lockSnap.data() as { ccvNumber?: string; ccvStatus?: string };
      if ((lock.ccvStatus || '').trim().toLowerCase() !== 'cancelled') {
        const num = lock.ccvNumber || 'CCV Summary';
        throw new Error(
          `Ye Availability slip Summary (${num}) mein closed/shamil hai. Cancel/Delete karne se pehle isay Summary (${num}) se nikalna hoga.`
        );
      }
    }
    await updateDoc(doc(db, 'availabilities', availId), {
      status: 'cancelled' as AvailabilityStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Summary (')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `availabilities/${availId}`);
  }
}
