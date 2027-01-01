import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ClaimSettlement,
  ClaimSettlementType,
  ClaimStatus,
  ClaimType,
  CustomerClaim,
  ORG_ID,
  Product,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ActorContext, logAudit, shouldQueueOfflineLocally } from './erpService';
import {
  addDaysToIsoDate,
  applySettlementToClaim,
  formatAnnualClaimNumber,
} from './claimsEngine';
import { assertPortalWritable } from './devotechPortalMode';

let claimSeq = 0;
function makeId(prefix: string): string {
  claimSeq = (claimSeq + 1) % 10000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${claimSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function clamp(v: string | undefined, max: number): string {
  return (v ?? '').trim().slice(0, max);
}

function roundMoney(v: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function yearFromDate(isoDate: string): number {
  const m = /^(\d{4})-/.exec((isoDate || '').trim());
  const y = m ? Number(m[1]) : new Date().getFullYear();
  return y >= 2000 && y <= 2100 ? y : new Date().getFullYear();
}

export async function fetchClaims(): Promise<CustomerClaim[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  const path = 'claims';
  try {
    const q = query(collection(db, 'claims'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerClaim, 'id'>) }))
      .sort((a, b) => (b.claimDate || '').localeCompare(a.claimDate || '') || b.claimNumber.localeCompare(a.claimNumber));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchClaimSettlements(): Promise<ClaimSettlement[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  const path = 'claimSettlements';
  try {
    const q = query(collection(db, 'claimSettlements'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ClaimSettlement, 'id'>) }))
      .sort(
        (a, b) =>
          (b.settlementDate || '').localeCompare(a.settlementDate || '') ||
          b.settlementNumber.localeCompare(a.settlementNumber)
      );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CreateClaimInput {
  claimDate: string;
  waitingDays: number;
  expectedSettleDate?: string;
  customerId?: string;
  customerCode?: string;
  customerName: string;
  company: string;
  claimType: ClaimType;
  linkedInvoiceNo?: string;
  partyRefNo?: string;
  salesmanName?: string;
  itemCode?: string;
  itemName?: string;
  qty?: number;
  rate?: number;
  discountPct?: number;
  claimAmount: number;
  status?: 'pending' | 'sent_to_company';
  companyRefNo?: string;
  sentToCompanyDate?: string;
  remarks?: string;
}

export async function createCustomerClaim(
  actor: ActorContext,
  input: CreateClaimInput
): Promise<{ id: string; claimNumber: string }> {
  assertPortalWritable('New Claim');
  const claimDate = clamp(input.claimDate, 20) || new Date().toISOString().slice(0, 10);
  const waitingDays = Math.max(0, Math.min(365, Math.round(Number(input.waitingDays) || 25)));
  const expectedSettleDate =
    clamp(input.expectedSettleDate, 20) || addDaysToIsoDate(claimDate, waitingDays);
  const customerName = clamp(input.customerName, 140);
  const company = clamp(input.company, 60).toUpperCase() || 'GENERAL';
  const claimAmount = roundMoney(input.claimAmount);

  if (!customerName) {
    throw new Error('Customer / Party name is required.');
  }
  if (!Number.isFinite(claimAmount) || claimAmount <= 0) {
    throw new Error('Claim amount must be greater than zero.');
  }

  const year = yearFromDate(claimDate);
  const counterId = `claim_${year}`;
  const claimId = makeId('clm');
  const path = `claims/${claimId}`;

  try {
    const result = await runTransaction(db, async (tx) => {
      const counterRef = doc(db, 'erpCounters', counterId);
      const counterSnap = await tx.get(counterRef);
      const prevSeq = counterSnap.exists() ? Number(counterSnap.data().lastSequence || 0) : 0;
      const nextSeq = prevSeq + 1;
      const claimNumber = formatAnnualClaimNumber('CLM', year, nextSeq);

      if (counterSnap.exists()) {
        tx.update(counterRef, {
          lastSequence: nextSeq,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          orgId: ORG_ID,
          counterKey: counterId,
          prefix: `CLM-${year}`,
          lastSequence: nextSeq,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      }

      const payload: Record<string, unknown> = {
        orgId: ORG_ID,
        claimNumber,
        claimDate,
        expectedSettleDate,
        waitingDays,
        customerName,
        company,
        claimType: input.claimType,
        claimAmount,
        settledAmount: 0,
        remainingAmount: claimAmount,
        status: input.status === 'sent_to_company' ? 'sent_to_company' : 'pending',
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (input.customerId?.trim()) payload.customerId = clamp(input.customerId, 128);
      if (input.customerCode?.trim()) payload.customerCode = clamp(input.customerCode, 40);
      if (input.linkedInvoiceNo?.trim()) payload.linkedInvoiceNo = clamp(input.linkedInvoiceNo, 60);
      if (input.partyRefNo?.trim()) payload.partyRefNo = clamp(input.partyRefNo, 60);
      if (input.salesmanName?.trim()) payload.salesmanName = clamp(input.salesmanName, 120);
      if (input.itemCode?.trim()) payload.itemCode = clamp(input.itemCode, 40);
      if (input.itemName?.trim()) payload.itemName = clamp(input.itemName, 140);
      if (Number(input.qty) > 0) payload.qty = Number(input.qty);
      if (Number(input.rate) > 0) payload.rate = roundMoney(Number(input.rate));
      if (Number(input.discountPct) > 0) {
        payload.discountPct = Math.max(0, Math.min(100, roundMoney(Number(input.discountPct))));
      }
      if (input.companyRefNo?.trim()) payload.companyRefNo = clamp(input.companyRefNo, 60);
      if (input.status === 'sent_to_company') {
        payload.sentToCompanyDate = clamp(input.sentToCompanyDate, 20) || claimDate;
      }
      if (input.remarks?.trim()) payload.remarks = clamp(input.remarks, 400);

      tx.set(doc(db, 'claims', claimId), payload);
      return { id: claimId, claimNumber };
    });

    await logAudit(
      actor,
      'CREATE_CLAIM',
      'Claims',
      result.id,
      `Created claim ${result.claimNumber} for ${customerName} (${company}) — Rs. ${claimAmount}`
    );
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClaimTracking(
  actor: ActorContext,
  claim: CustomerClaim,
  updates: {
    status?: ClaimStatus;
    companyRefNo?: string;
    sentToCompanyDate?: string;
    expectedSettleDate?: string;
    waitingDays?: number;
    remarks?: string;
  }
): Promise<void> {
  assertPortalWritable('Claim Update');
  const path = `claims/${claim.id}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.status) payload.status = updates.status;
  if (updates.companyRefNo !== undefined) payload.companyRefNo = clamp(updates.companyRefNo, 60);
  if (updates.sentToCompanyDate !== undefined) payload.sentToCompanyDate = clamp(updates.sentToCompanyDate, 20);
  if (updates.expectedSettleDate !== undefined) {
    payload.expectedSettleDate = clamp(updates.expectedSettleDate, 20);
  }
  if (updates.waitingDays !== undefined) {
    payload.waitingDays = Math.max(0, Math.min(365, Math.round(Number(updates.waitingDays) || 25)));
  }
  if (updates.remarks !== undefined) payload.remarks = clamp(updates.remarks, 400);

  try {
    await updateDoc(doc(db, 'claims', claim.id), payload);
    await logAudit(
      actor,
      'UPDATE_CLAIM',
      'Claims',
      claim.id,
      `Updated claim ${claim.claimNumber}${updates.status ? ` → ${updates.status}` : ''}${updates.companyRefNo ? ` (Ref: ${updates.companyRefNo})` : ''}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomerClaim(actor: ActorContext, claim: CustomerClaim): Promise<void> {
  assertPortalWritable('Delete Claim');
  if (claim.settledAmount > 0) {
    throw new Error('Cannot delete a claim that already has settled payments/stock.');
  }
  const path = `claims/${claim.id}`;
  try {
    await deleteDoc(doc(db, 'claims', claim.id));
    await logAudit(actor, 'DELETE_CLAIM', 'Claims', claim.id, `Deleted claim ${claim.claimNumber} (${claim.customerName})`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface SettleClaimInput {
  claim: CustomerClaim;
  vendorId?: string;
  vendorName: string;
  settlementDate: string;
  settlementType: ClaimSettlementType;
  amount: number;
  refNo?: string;
  bankId?: string;
  bankName?: string;
  product?: Product;
  manualProductCode?: string;
  manualProductName?: string;
  batchCode?: string;
  expiryDate?: string;
  stockQty?: number;
  stockUnitRate?: number;
  remarks?: string;
}

export async function recordClaimSettlement(
  actor: ActorContext,
  input: SettleClaimInput
): Promise<{ settlementId: string; settlementNumber: string; nextStatus: ClaimStatus }> {
  const settlementDate = clamp(input.settlementDate, 20) || new Date().toISOString().slice(0, 10);
  const receivedCompany = clamp(input.vendorName, 140);
  if (!receivedCompany) {
    throw new Error('Please select the Company from whom the claim was received.');
  }
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Settlement amount must be greater than zero.');
  }
  if (input.settlementType === 'bank_refund' && !input.bankId) {
    throw new Error('Please select a Bank Account for Bank Transfer / Refund.');
  }
  if (input.settlementType === 'replacement_stock') {
    const prodCode = (input.product?.sku || input.manualProductCode || '').trim();
    const batchCode = (input.batchCode || '').trim();
    if (!prodCode || !batchCode || !(Number(input.stockQty) > 0)) {
      throw new Error('Product, Batch Code, and received Quantity are required for replacement stock.');
    }
  }

  const year = yearFromDate(settlementDate);
  const counterId = `stl_${year}`;
  const settlementId = makeId('stl');
  const cashBookEntryId =
    input.settlementType === 'cash_refund' || input.settlementType === 'bank_refund'
      ? makeId('cb')
      : undefined;
  const stockBatchId =
    input.settlementType === 'replacement_stock' ? makeId('stk') : undefined;
  const path = `claimSettlements/${settlementId}`;

  try {
    const result = await runTransaction(db, async (tx) => {
      // ALL READS FIRST
      const claimRef = doc(db, 'claims', input.claim.id);
      const claimSnap = await tx.get(claimRef);
      if (!claimSnap.exists()) {
        throw new Error('Claim record no longer exists.');
      }
      const liveClaim = claimSnap.data() as CustomerClaim;
      if (liveClaim.status === 'rejected') {
        throw new Error('Cannot settle a rejected claim.');
      }
      const updatedMath = applySettlementToClaim(liveClaim, amount);

      const counterRef = doc(db, 'erpCounters', counterId);
      const counterSnap = await tx.get(counterRef);
      const prevSeq = counterSnap.exists() ? Number(counterSnap.data().lastSequence || 0) : 0;
      const nextSeq = prevSeq + 1;
      const settlementNumber = formatAnnualClaimNumber('STL', year, nextSeq);

      let productRef = null as ReturnType<typeof doc> | null;
      let nextProductStock: number | null = null;
      if (input.settlementType === 'replacement_stock' && input.product?.id) {
        productRef = doc(db, 'products', input.product.id);
        const prodSnap = await tx.get(productRef);
        if (prodSnap.exists()) {
          const currStock = Number(prodSnap.data().stockQty || 0);
          nextProductStock = Math.max(0, Math.round(currStock + Number(input.stockQty || 0)));
        } else {
          productRef = null;
        }
      }

      // ALL WRITES AFTER READS
      if (counterSnap.exists()) {
        tx.update(counterRef, {
          lastSequence: nextSeq,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          orgId: ORG_ID,
          counterKey: counterId,
          prefix: `STL-${year}`,
          lastSequence: nextSeq,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      }

      const stlPayload: Record<string, unknown> = {
        orgId: ORG_ID,
        settlementNumber,
        claimId: input.claim.id,
        claimNumber: liveClaim.claimNumber,
        customerName: clamp(liveClaim.customerName, 140),
        company: clamp(receivedCompany || liveClaim.company, 60),
        vendorName: receivedCompany,
        settlementDate,
        settlementType: input.settlementType,
        amount,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (input.vendorId?.trim()) stlPayload.vendorId = clamp(input.vendorId, 128);
      if (input.refNo?.trim()) stlPayload.refNo = clamp(input.refNo, 80);
      if (input.remarks?.trim()) stlPayload.remarks = clamp(input.remarks, 400);
      if (input.settlementType === 'bank_refund' && input.bankId) {
        stlPayload.bankId = clamp(input.bankId, 128);
        if (input.bankName?.trim()) stlPayload.bankName = clamp(input.bankName, 140);
      }
      if (cashBookEntryId) stlPayload.cashBookEntryId = cashBookEntryId;

      if (input.settlementType === 'replacement_stock') {
        const prodCode = clamp(input.product?.sku || input.manualProductCode, 40);
        const prodName = clamp(input.product?.name || input.manualProductName || prodCode, 140);
        const batchCode = clamp(input.batchCode, 40);
        const qty = Math.max(0, Number(input.stockQty) || 0);
        const unitRate = roundMoney(Number(input.stockUnitRate) || 0);

        if (input.product?.id) stlPayload.productId = clamp(input.product.id, 128);
        stlPayload.productCode = prodCode;
        stlPayload.productName = prodName;
        stlPayload.batchCode = batchCode;
        if (input.expiryDate?.trim()) stlPayload.expiryDate = clamp(input.expiryDate, 20);
        stlPayload.stockQty = qty;
        stlPayload.stockUnitRate = unitRate;
        if (stockBatchId) stlPayload.stockBatchId = stockBatchId;

        if (stockBatchId) {
          const batchPayload: Record<string, unknown> = {
            orgId: ORG_ID,
            company: clamp(liveClaim.company, 60),
            prodCode,
            prodName,
            batchCode,
            batchPrice: unitRate,
            closingUnits: qty,
            closingBonus: 0,
            date: settlementDate,
            supplier: clamp(`Claim ${liveClaim.claimNumber} (${receivedCompany})`, 120),
            createdBy: actor.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (input.expiryDate?.trim()) batchPayload.expiryDate = clamp(input.expiryDate, 20);
          if (input.product?.mrp && input.product.mrp >= 0) batchPayload.mrp = input.product.mrp;
          if (input.product?.unitPrice && input.product.unitPrice >= 0) batchPayload.tp = input.product.unitPrice;
          tx.set(doc(db, 'stockBatches', stockBatchId), batchPayload);
        }

        if (productRef && nextProductStock !== null) {
          tx.update(productRef, {
            stockQty: nextProductStock,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (cashBookEntryId) {
        const isBank = input.settlementType === 'bank_refund';
        const cbPayload: Record<string, unknown> = {
          orgId: ORG_ID,
          entryDate: settlementDate,
          type: 'in',
          category: 'Other',
          partyName: clamp(`${receivedCompany} (Claim ${liveClaim.claimNumber})`, 140),
          company: clamp(receivedCompany || liveClaim.company, 60),
          amount,
          paymentMethod: isBank ? 'bank' : 'cash',
          notes: clamp(
            `Claim Settlement ${settlementNumber} for ${liveClaim.customerName}${input.remarks ? ` · ${input.remarks}` : ''}`,
            300
          ),
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (isBank && input.bankId) cbPayload.bankId = clamp(input.bankId, 128);
        if (isBank && input.bankName?.trim()) cbPayload.bankName = clamp(input.bankName, 140);
        if (input.refNo?.trim()) cbPayload.chequeOrRefNo = clamp(input.refNo, 80);
        tx.set(doc(db, 'cashBook', cashBookEntryId), cbPayload);
      }

      tx.set(doc(db, 'claimSettlements', settlementId), stlPayload);
      tx.update(claimRef, {
        settledAmount: updatedMath.settledAmount,
        remainingAmount: updatedMath.remainingAmount,
        status: updatedMath.status,
        lastSettledDate: settlementDate,
        updatedAt: serverTimestamp(),
      });

      return { settlementId, settlementNumber, nextStatus: updatedMath.status };
    });

    await logAudit(
      actor,
      'SETTLE_CLAIM',
      'Claims',
      result.settlementId,
      `Settled ${result.settlementNumber} from ${receivedCompany} on ${input.claim.claimNumber} (${input.settlementType}) — Rs. ${amount} → ${result.nextStatus}`
    );
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
