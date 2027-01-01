import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { ORG_ID } from '../types/erp';
import type { InvestorLedgerEntry, InvestorProfile } from '../types/extensions';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { assertPortalWritable } from './devotechPortalMode';

const PROFILES_COL = 'investorProfiles';
const ENTRIES_COL = 'investorEntries';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function fetchInvestorDataFromCloud(): Promise<{
  profiles: InvestorProfile[];
  entries: InvestorLedgerEntry[];
} | null> {
  if (!auth.currentUser) return null;
  try {
    const [pSnap, eSnap] = await Promise.all([
      getDocs(query(collection(db, PROFILES_COL), where('orgId', '==', ORG_ID), limit(500))),
      getDocs(query(collection(db, ENTRIES_COL), where('orgId', '==', ORG_ID), limit(1500))),
    ]);
    const profiles = pSnap.docs.map((d) => d.data() as InvestorProfile);
    const entries = eSnap.docs.map((d) => d.data() as InvestorLedgerEntry);
    return { profiles, entries };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${PROFILES_COL}/${ENTRIES_COL}`);
  }
}

export async function saveInvestorProfileToCloud(profile: InvestorProfile): Promise<void> {
  assertPortalWritable('Investor Profile');
  if (!auth.currentUser) return;
  const payload = stripUndefined({
    orgId: ORG_ID,
    id: profile.id,
    investorCode: profile.investorCode.trim().slice(0, 40),
    fullName: profile.fullName.trim().slice(0, 120),
    guardianName: profile.guardianName?.trim().slice(0, 120) || '',
    cnic: profile.cnic?.trim().slice(0, 40) || '',
    phone: profile.phone?.trim().slice(0, 40) || '',
    email: profile.email?.trim().slice(0, 120) || '',
    address: profile.address?.trim().slice(0, 240) || '',
    partnerHead: profile.partnerHead,
    profitRatePct: Number(profile.profitRatePct) || 0,
    profitFrequency: profile.profitFrequency,
    bankName: profile.bankName?.trim().slice(0, 100) || '',
    bankAccountNo: profile.bankAccountNo?.trim().slice(0, 80) || '',
    bankAccountTitle: profile.bankAccountTitle?.trim().slice(0, 120) || '',
    openingBalance: Number(profile.openingBalance) || 0,
    joiningDate: (profile.joiningDate || '').slice(0, 10),
    status: profile.status,
    notes: profile.notes?.trim().slice(0, 500) || '',
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  });
  try {
    await setDoc(doc(db, PROFILES_COL, profile.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${PROFILES_COL}/${profile.id}`);
  }
}

export async function deleteInvestorProfileFromCloud(investorId: string): Promise<void> {
  assertPortalWritable('Delete Investor');
  if (!auth.currentUser) return;
  try {
    await deleteDoc(doc(db, PROFILES_COL, investorId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PROFILES_COL}/${investorId}`);
  }
}

export async function saveInvestorEntryToCloud(entry: InvestorLedgerEntry): Promise<void> {
  assertPortalWritable('Investor Ledger Entry');
  if (!auth.currentUser) return;
  const payload = stripUndefined({
    orgId: ORG_ID,
    id: entry.id,
    voucherNo: entry.voucherNo.trim().slice(0, 50),
    investorId: entry.investorId.trim().slice(0, 80),
    investorName: entry.investorName.trim().slice(0, 120),
    investorCode: entry.investorCode.trim().slice(0, 40),
    entryType: entry.entryType,
    partnerHead: entry.partnerHead,
    date: (entry.date || '').slice(0, 10),
    amount: Number(entry.amount) || 0,
    paymentMode: entry.paymentMode || 'cash',
    bankOrRef: entry.bankOrRef?.trim().slice(0, 120) || '',
    profitMonth: entry.profitMonth?.trim().slice(0, 10) || '',
    profitRatePct: Number(entry.profitRatePct) || 0,
    payoutType: entry.payoutType || 'paid_out',
    expectedDate: entry.expectedDate?.trim().slice(0, 10) || '',
    intimationStatus: entry.intimationStatus || 'pending',
    linkedWithdrawalId: entry.linkedWithdrawalId?.trim().slice(0, 80) || '',
    linkedIntimationId: entry.linkedIntimationId?.trim().slice(0, 80) || '',
    notes: entry.notes?.trim().slice(0, 500) || '',
    createdBy: entry.createdBy.trim().slice(0, 120),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  });
  try {
    await setDoc(doc(db, ENTRIES_COL, entry.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${ENTRIES_COL}/${entry.id}`);
  }
}

export async function deleteInvestorEntryFromCloud(entryId: string): Promise<void> {
  assertPortalWritable('Delete Investor Entry');
  if (!auth.currentUser) return;
  try {
    await deleteDoc(doc(db, ENTRIES_COL, entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${ENTRIES_COL}/${entryId}`);
  }
}

/**
 * Merges cloud and local records keeping the newest updatedAt copy per id.
 */
export function mergeByIdNewest<T extends { id: string; updatedAt?: string }>(
  primary: T[],
  secondary: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of secondary) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of primary) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id);
    if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}
