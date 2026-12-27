import { collection, deleteDoc, doc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { db } from './firebase';
import {
  fetchStaffVaultRecords,
  restoreStaffVaultRecords,
  type StaffVaultRecord,
} from './serverAuthClient';

const COLLECTION = 'staffAuthVault';

function toFirestoreVaultDoc(record: StaffVaultRecord): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    orgId: 'atlas-hq',
    id: record.id,
    username: record.username,
    displayName: record.displayName,
    role: record.role,
    department: record.department || 'Operations',
    jobTitle: record.jobTitle || 'Field Staff',
    status: record.status === 'suspended' ? 'suspended' : 'active',
    passwordSalt: record.passwordSalt,
    passwordHash: record.passwordHash,
    createdBy: record.createdBy || '',
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: record.updatedAt || new Date().toISOString(),
  };
  if (record.repId) payload.repId = record.repId;
  if (Array.isArray(record.allowedModules)) payload.allowedModules = record.allowedModules;
  if (Array.isArray(record.ccvPermissions)) payload.ccvPermissions = record.ccvPermissions;
  return payload;
}

export async function saveStaffVaultRecordToCloud(record: StaffVaultRecord): Promise<void> {
  if (!record?.id || !record.passwordSalt || !record.passwordHash) return;
  await setDoc(doc(db, COLLECTION, record.id), toFirestoreVaultDoc(record));
}

export async function deleteStaffVaultRecordFromCloud(id: string): Promise<void> {
  if (!id) return;
  await deleteDoc(doc(db, COLLECTION, id));
}

function isValidVaultRecord(raw: unknown): raw is StaffVaultRecord {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.username === 'string' &&
    r.username.length >= 3 &&
    typeof r.displayName === 'string' &&
    r.displayName.length > 0 &&
    (r.role === 'admin' || r.role === 'manager' || r.role === 'employee') &&
    (r.status === 'active' || r.status === 'suspended') &&
    typeof r.passwordSalt === 'string' &&
    r.passwordSalt.length >= 16 &&
    typeof r.passwordHash === 'string' &&
    r.passwordHash.length >= 64
  );
}

/**
 * Two-way Admin-only reconciliation between Firestore staffAuthVault (permanent)
 * and the running server's ephemeral .data/erp-state.json mirror:
 * - Restores any cloud vault accounts missing (or newer) on the server after a restart/redeploy.
 * - Backs up any server-only accounts (or newer edits) into Firestore so they are never lost.
 */
export async function reconcileStaffVaultWithServer(): Promise<{
  restoredToServer: number;
  backedUpToCloud: number;
  cloudTotal: number;
  serverTotal: number;
}> {
  const [cloudSnap, serverRecords] = await Promise.all([
    getDocs(query(collection(db, COLLECTION), where('orgId', '==', 'atlas-hq'), limit(200))),
    fetchStaffVaultRecords(),
  ]);

  const cloudById = new Map<string, StaffVaultRecord>();
  for (const d of cloudSnap.docs) {
    const data = d.data();
    if (isValidVaultRecord(data)) {
      cloudById.set(data.id, data);
    }
  }

  const serverById = new Map<string, StaffVaultRecord>();
  for (const rec of serverRecords) {
    if (isValidVaultRecord(rec)) {
      serverById.set(rec.id, rec);
    }
  }

  const toRestoreOnServer: StaffVaultRecord[] = [];
  for (const [id, cloudRec] of cloudById.entries()) {
    const srvRec = serverById.get(id);
    if (!srvRec || String(cloudRec.updatedAt || '') > String(srvRec.updatedAt || '')) {
      toRestoreOnServer.push(cloudRec);
    }
  }

  let restoredToServer = 0;
  if (toRestoreOnServer.length > 0) {
    const res = await restoreStaffVaultRecords(toRestoreOnServer);
    restoredToServer = res.restoredCount;
  }

  const toBackupInCloud: StaffVaultRecord[] = [];
  for (const [id, srvRec] of serverById.entries()) {
    const cloudRec = cloudById.get(id);
    if (!cloudRec || String(srvRec.updatedAt || '') > String(cloudRec.updatedAt || '')) {
      toBackupInCloud.push(srvRec);
    }
  }

  let backedUpToCloud = 0;
  for (const rec of toBackupInCloud) {
    await saveStaffVaultRecordToCloud(rec);
    backedUpToCloud += 1;
  }

  return {
    restoredToServer,
    backedUpToCloud,
    cloudTotal: cloudById.size,
    serverTotal: serverById.size,
  };
}
