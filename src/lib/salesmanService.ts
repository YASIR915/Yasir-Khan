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
  ORG_ID,
  SalesmanDocument,
  SalesmanStatus,
  SalesmanType,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ActorContext, logAudit, shouldQueueOfflineLocally } from './erpService';
import {
  assertAutoCodeNotProvidedOnCreate,
  assertSalesmanCodeImmutable,
  formatSalesmanCode,
  SALESMAN_CODE_PREFIX,
  SALESMAN_COUNTER_DOC_ID,
} from './salesmanEngine';
import { assertPortalWritable } from './devotechPortalMode';

let smSeq = 0;
function makeSalesmanId(): string {
  smSeq = (smSeq + 1) % 10000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `sm_${Date.now()}_${smSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function clamp(v: string | undefined, max: number): string {
  return (v ?? '').trim().slice(0, max);
}

export async function fetchSalesmen(): Promise<SalesmanDocument[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'salesmen'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SalesmanDocument, 'id'>) }))
      .sort((a, b) => a.salesmanCode.localeCompare(b.salesmanCode));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'salesmen');
  }
}

export interface CreateSalesmanInput {
  /** Must remain undefined/empty — rejected if provided manually */
  salesmanCode?: string;
  name: string;
  mobile: string;
  cnic?: string;
  address?: string;
  areaRoute?: string;
  joiningDate: string;
  type: SalesmanType;
  status?: SalesmanStatus;
  remarks?: string;
  legacyRepId?: string;
}

export async function createSalesman(
  input: CreateSalesmanInput,
  actor: ActorContext
): Promise<SalesmanDocument> {
  assertPortalWritable('New Salesman');
  assertAutoCodeNotProvidedOnCreate(input.salesmanCode);

  const name = clamp(input.name, 100);
  const mobile = clamp(input.mobile, 40);
  if (!name) throw new Error('Salesman Name is required.');
  if (!mobile) throw new Error('Mobile number is required.');

  const joiningDate = clamp(input.joiningDate, 20) || new Date().toISOString().slice(0, 10);
  const type: SalesmanType = input.type || 'Salesman';
  const status: SalesmanStatus = input.status || 'active';

  const authUser = auth.currentUser;
  if (!authUser) {
    throw new Error('You must be signed in to create a salesman.');
  }
  const authUid = authUser.uid;
  const salesmanId = makeSalesmanId();
  const counterRef = doc(db, 'erpCounters', SALESMAN_COUNTER_DOC_ID);
  const salesmanRef = doc(db, 'salesmen', salesmanId);
  let debugContext: Record<string, unknown> = {
    step: 'init',
    salesmanId,
    counterId: SALESMAN_COUNTER_DOC_ID,
    authUid,
    actorUid: actor.uid,
    actorRole: actor.role,
  };

  try {
    const created = await runTransaction(db, async (tx) => {
      debugContext = { ...debugContext, step: 'tx_get_counter' };
      const counterSnap = await tx.get(counterRef);
      const prevSequence = counterSnap.exists()
        ? Math.max(0, Math.floor(Number(counterSnap.data().lastSequence || 0)))
        : 0;
      const nextSequence = prevSequence + 1;
      const salesmanCode = formatSalesmanCode(nextSequence);
      const lockRef = doc(db, 'salesmanCodeLocks', salesmanCode);
      debugContext = {
        ...debugContext,
        step: 'tx_get_lock',
        counterExists: counterSnap.exists(),
        prevSequence,
        nextSequence,
        salesmanCode,
      };
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        throw new Error(`Salesman code collision detected (${salesmanCode}). Please retry.`);
      }

      if (counterSnap.exists()) {
        tx.update(counterRef, {
          lastSequence: nextSequence,
          updatedBy: authUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          orgId: ORG_ID,
          counterKey: SALESMAN_COUNTER_DOC_ID,
          prefix: SALESMAN_CODE_PREFIX,
          lastSequence: nextSequence,
          updatedBy: authUid,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(lockRef, {
        orgId: ORG_ID,
        salesmanCode,
        salesmanId,
        lockedByUid: authUid,
        createdAt: serverTimestamp(),
      });

      const payload: Record<string, unknown> = {
        orgId: ORG_ID,
        salesmanCode,
        sequence: nextSequence,
        name,
        mobile,
        joiningDate,
        type,
        status,
        createdBy: authUid,
        createdByName: clamp(actor.displayName || authUser.displayName || 'Staff', 100),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (clamp(input.cnic, 30)) payload.cnic = clamp(input.cnic, 30);
      if (clamp(input.address, 240)) payload.address = clamp(input.address, 240);
      if (clamp(input.areaRoute, 120)) payload.areaRoute = clamp(input.areaRoute, 120);
      if (clamp(input.remarks, 500)) payload.remarks = clamp(input.remarks, 500);
      if (clamp(input.legacyRepId, 128)) payload.legacyRepId = clamp(input.legacyRepId, 128);

      debugContext = {
        ...debugContext,
        step: 'tx_commit_bundle',
        payloadKeys: Object.keys(payload),
      };
      tx.set(salesmanRef, payload);

      return {
        id: salesmanId,
        orgId: ORG_ID,
        salesmanCode,
        sequence: nextSequence,
        name,
        mobile,
        cnic: clamp(input.cnic, 30) || undefined,
        address: clamp(input.address, 240) || undefined,
        areaRoute: clamp(input.areaRoute, 120) || undefined,
        joiningDate,
        type,
        status,
        remarks: clamp(input.remarks, 500) || undefined,
        legacyRepId: clamp(input.legacyRepId, 128) || undefined,
        createdBy: authUid,
        createdByName: clamp(actor.displayName || authUser.displayName || 'Staff', 100),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as SalesmanDocument;
    });

    try {
      await logAudit(
        { ...actor, uid: authUid },
        'salesman.create',
        'Salesman',
        created.id,
        `Created ${created.salesmanCode} - ${created.name} (${created.type}, ${created.status})`
      );
    } catch (auditErr) {
      console.warn('Salesman audit log skipped:', auditErr);
    }

    return created;
  } catch (error) {
    if (error instanceof Error && /auto-generated|required|collision/i.test(error.message)) {
      throw error;
    }
    console.error('Salesman create debug context:', JSON.stringify(debugContext));
    handleFirestoreError(error, OperationType.WRITE, `salesmen/${salesmanId}`);
  }
}

export interface UpdateSalesmanInput {
  /** If sent and differs from stored code, update is strictly rejected */
  salesmanCode?: string;
  name: string;
  mobile: string;
  cnic?: string;
  address?: string;
  areaRoute?: string;
  joiningDate: string;
  type: SalesmanType;
  remarks?: string;
  legacyRepId?: string;
}

export async function updateSalesman(
  existing: SalesmanDocument,
  input: UpdateSalesmanInput,
  actor: ActorContext
): Promise<void> {
  assertPortalWritable('Update Salesman');
  assertSalesmanCodeImmutable(existing.salesmanCode, input.salesmanCode);

  const name = clamp(input.name, 100);
  const mobile = clamp(input.mobile, 40);
  if (!name) throw new Error('Salesman Name is required.');
  if (!mobile) throw new Error('Mobile number is required.');

  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to update a salesman.');
  const salesmanRef = doc(db, 'salesmen', existing.id);

  const changes: string[] = [];
  if (name !== existing.name) changes.push(`name: ${existing.name}->${name}`);
  if (mobile !== existing.mobile) changes.push(`mobile: ${existing.mobile}->${mobile}`);
  if (input.type !== existing.type) changes.push(`type: ${existing.type}->${input.type}`);
  if (clamp(input.areaRoute, 120) !== (existing.areaRoute || '')) {
    changes.push(`area: ${existing.areaRoute || '-'}->${clamp(input.areaRoute, 120) || '-'}`);
  }

  try {
    let savedCode = existing.salesmanCode;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(salesmanRef);
      if (!snap.exists()) throw new Error('Salesman record not found.');
      const current = snap.data() as SalesmanDocument;
      assertSalesmanCodeImmutable(current.salesmanCode, input.salesmanCode);
      savedCode = current.salesmanCode;

      const nextData: Record<string, unknown> = {
        name,
        mobile,
        joiningDate: clamp(input.joiningDate, 20) || current.joiningDate,
        type: input.type,
        cnic: clamp(input.cnic, 30),
        address: clamp(input.address, 240),
        areaRoute: clamp(input.areaRoute, 120),
        remarks: clamp(input.remarks, 500),
        updatedAt: serverTimestamp(),
      };
      if (clamp(input.legacyRepId, 128)) nextData.legacyRepId = clamp(input.legacyRepId, 128);

      tx.update(salesmanRef, nextData);
    });

    try {
      await logAudit(
        { ...actor, uid: authUser.uid },
        'salesman.update',
        'Salesman',
        existing.id,
        `Updated ${savedCode} (${changes.join('; ') || 'details refreshed'})`
      );
    } catch (auditErr) {
      console.warn('Salesman audit log skipped:', auditErr);
    }
  } catch (error) {
    if (error instanceof Error && /permanently locked|required|not found/i.test(error.message)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `salesmen/${existing.id}`);
  }
}

export async function setSalesmanStatus(
  existing: SalesmanDocument,
  nextStatus: SalesmanStatus,
  actor: ActorContext
): Promise<void> {
  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to update salesman status.');
  const salesmanRef = doc(db, 'salesmen', existing.id);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(salesmanRef);
      if (!snap.exists()) throw new Error('Salesman record not found.');
      tx.update(salesmanRef, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    });
    try {
      await logAudit(
        { ...actor, uid: authUser.uid },
        nextStatus === 'inactive' ? 'salesman.deactivate' : 'salesman.reactivate',
        'Salesman',
        existing.id,
        `${existing.salesmanCode} - ${existing.name}: ${existing.status} -> ${nextStatus}`
      );
    } catch (auditErr) {
      console.warn('Salesman audit log skipped:', auditErr);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `salesmen/${existing.id}`);
  }
}
