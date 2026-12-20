import type { CCVPermissionKey, ModuleId, UserRole } from '../types/erp';
import {
  APP_COMPANY_NAME,
  APP_SOFTWARE_NAME,
  type ReleaseHistoryEntry,
} from './version';

export interface StaffCredentialView {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  department: string;
  jobTitle: string;
  repId?: string;
  allowedModules?: ModuleId[];
  ccvPermissions?: CCVPermissionKey[];
  status: 'active' | 'suspended';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServerBranding {
  erpName: string;
  companyName: string;
  version?: string;
  revision?: string;
  buildNumber?: string;
  buildDate?: string;
}

export interface ServerAppVersionInfo {
  buildId: string;
  startedAt: string;
  softwareName?: string;
  version?: string;
  revision?: string;
  buildNumber?: string;
  buildDate?: string;
  history?: ReleaseHistoryEntry[];
}

export interface ServerPendingMutation {
  id: string;
  collection:
    | 'bookerOrders'
    | 'attendanceLogs'
    | 'repLocations'
    | 'itemRates'
    | 'investments'
    | 'salesReps'
    | 'salesRepTargets';
  docId: string;
  op: 'set' | 'update';
  data: Record<string, unknown>;
  actorUid: string;
  actorName: string;
  createdAt: string;
}

// In-memory only token store (never written to localStorage or sessionStorage)
let memoryBearerToken: string | null = null;
let firebaseTokenProvider: (() => Promise<string | null>) | null = null;

export function setMemoryStaffToken(token: string | null): void {
  memoryBearerToken = token;
}

export function getMemoryStaffToken(): string | null {
  return memoryBearerToken;
}

export function setFirebaseTokenProvider(provider: (() => Promise<string | null>) | null): void {
  firebaseTokenProvider = provider;
}

export async function getActiveBearerToken(): Promise<string | null> {
  if (memoryBearerToken) return memoryBearerToken;
  if (firebaseTokenProvider) {
    try {
      return await firebaseTokenProvider();
    } catch {
      return null;
    }
  }
  return null;
}

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
const API_BASE_URL = RAW_API_BASE.trim().replace(/\/+$/, '');

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await getActiveBearerToken();
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(resolveApiUrl(url), { ...init, headers });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }
  if (!res.ok) {
    throw new Error(typeof parsed.error === 'string' ? parsed.error : `Request failed (${res.status})`);
  }
  return parsed as T;
}

export async function fetchPublicBranding(): Promise<ServerBranding> {
  try {
    const res = await fetch(resolveApiUrl('/api/branding'));
    if (!res.ok) return { erpName: APP_SOFTWARE_NAME, companyName: APP_COMPANY_NAME };
    return (await res.json()) as ServerBranding;
  } catch {
    return { erpName: APP_SOFTWARE_NAME, companyName: APP_COMPANY_NAME };
  }
}

export async function staffUsernameLogin(
  username: string,
  password: string
): Promise<{ token: string; user: StaffCredentialView }> {
  const res = await fetch(resolveApiUrl('/api/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = (await res.json()) as { token?: string; user?: StaffCredentialView; error?: string };
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || 'Invalid username or password.');
  }
  return { token: data.token, user: data.user };
}

export async function fetchStaffCredentials(): Promise<StaffCredentialView[]> {
  const data = await apiFetch<{ credentials: StaffCredentialView[] }>('/api/auth/credentials');
  return data.credentials || [];
}

export async function saveStaffCredential(input: {
  id?: string;
  username: string;
  password?: string;
  displayName: string;
  role: UserRole;
  department: string;
  jobTitle: string;
  repId?: string;
  allowedModules?: ModuleId[];
  ccvPermissions?: CCVPermissionKey[];
  status: 'active' | 'suspended';
}): Promise<StaffCredentialView> {
  const data = await apiFetch<{ credential: StaffCredentialView }>('/api/auth/credentials', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.credential;
}

export async function deleteStaffCredential(id: string): Promise<void> {
  await apiFetch('/api/auth/credentials/' + encodeURIComponent(id), {
    method: 'DELETE',
  });
}

export async function syncErpWorkspaceToServer(dataset: unknown): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  const token = await getActiveBearerToken();
  if (!token) {
    return false;
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 30000) : null;
  try {
    await apiFetch('/api/erp/sync', {
      method: 'POST',
      body: JSON.stringify({ dataset }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    return true;
  } catch {
    // Non-fatal background mirror sync: never crash UI with unhandled TypeError: Failed to fetch
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchWorkspaceFromServer<T>(): Promise<{ dataset: T; lastSyncedAt: string | null }> {
  return apiFetch<{ dataset: T; lastSyncedAt: string | null }>('/api/erp/workspace');
}

export async function queueStaffServerMutation(input: {
  collection: ServerPendingMutation['collection'];
  docId: string;
  op: 'set' | 'update';
  data: Record<string, unknown>;
}): Promise<void> {
  await apiFetch('/api/erp/mutate', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchServerPendingMutations(): Promise<ServerPendingMutation[]> {
  const data = await apiFetch<{ mutations: ServerPendingMutation[] }>('/api/erp/pending-mutations');
  return data.mutations || [];
}

export async function ackServerPendingMutations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await apiFetch('/api/erp/ack-mutations', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export interface StaffRosterItem {
  id: string;
  displayName: string;
  role: UserRole;
  department: string;
  jobTitle: string;
  repId?: string;
}

export interface ServerBackupInfo {
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  totalRecords: number;
  trigger: string;
  createdBy: string;
}

export async function fetchAppVersion(): Promise<ServerAppVersionInfo | null> {
  try {
    const res = await fetch(resolveApiUrl('/api/app-version'), { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ServerAppVersionInfo;
  } catch {
    return null;
  }
}

export async function fetchStaffRoster(): Promise<StaffRosterItem[]> {
  try {
    const data = await apiFetch<{ roster: StaffRosterItem[] }>('/api/erp/staff-roster');
    return data.roster || [];
  } catch {
    return [];
  }
}

export async function saveBackupToServer(bundle: unknown): Promise<ServerBackupInfo | null> {
  try {
    const data = await apiFetch<{ saved: boolean; backup: ServerBackupInfo }>('/api/erp/backup', {
      method: 'POST',
      body: JSON.stringify({ bundle }),
    });
    return data.backup || null;
  } catch {
    return null;
  }
}

export async function listServerBackups(): Promise<ServerBackupInfo[]> {
  try {
    const data = await apiFetch<{ backups: ServerBackupInfo[] }>('/api/erp/backups');
    return data.backups || [];
  } catch {
    return [];
  }
}

export async function downloadServerBackupJson(fileName: string): Promise<void> {
  const token = await getActiveBearerToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(resolveApiUrl('/api/erp/backups/' + encodeURIComponent(fileName)), { headers });
  if (!res.ok) {
    throw new Error('Failed to download server backup file.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function deleteServerBackupFile(fileName: string): Promise<void> {
  await apiFetch('/api/erp/backups/' + encodeURIComponent(fileName), {
    method: 'DELETE',
  });
}

