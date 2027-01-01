import type { CCVPermissionKey, ModuleId, UserRole } from '../types/erp';
import { getLiveClientId } from './liveSyncEngine';
import {
  APP_COMPANY_NAME,
  APP_SOFTWARE_NAME,
  type ReleaseHistoryEntry,
} from './version';
import type {
  GeofenceEvaluationResult,
  WorkplaceAttendanceRecord,
  WorkplaceAttendanceStatus,
  WorkplaceGeofenceZone,
  WorkplaceZoneType,
} from './workplaceGeofenceEngine';
import {
  loadLocalDiscountPoolCache,
  mergeDiscountPoolEntries,
  saveLocalDiscountPoolCache,
  type InvoiceDiscountPoolEntry,
} from './discountPoolEngine';
import {
  loadLocalCreditPolicyCache,
  saveLocalCreditPolicyCache,
  type CreditPolicyConfig,
} from './creditPolicyEngine';
import {
  loadLocalAutoMailCache,
  saveLocalAutoMailCache,
  type AutoMailDateScope,
  type AutoMailFrequency,
  type AutoMailRecipientRule,
  type AutoMailRecipientType,
  type AutoMailReportType,
  type AutoMailSendLog,
  type PreparedAutoMailPayload,
} from './autoMailEngine';
import type {
  RepoSyncDirection,
  RepoSyncPrResult,
  RepoSyncStatusPayload,
} from './repoSyncEngine';

export interface StaffVaultRecord extends StaffCredentialView {
  passwordSalt: string;
  passwordHash: string;
}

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
  const clean = (raw: string | null | undefined): string | null => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
      return null;
    }
    return trimmed;
  };
  const staffTok = clean(memoryBearerToken);
  if (staffTok) return staffTok;
  if (firebaseTokenProvider) {
    try {
      return clean(await firebaseTokenProvider());
    } catch {
      return null;
    }
  }
  return null;
}

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
const TRIMMED_API_BASE = RAW_API_BASE.trim().replace(/\/+$/, '');

function parseValidApiBaseUrl(value: string): string {
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return value;
  } catch {
    return '';
  }
}

// Safely ignore malformed/placeholder env values (e.g. non-URL text) so web builds use same-origin /api/*
const API_BASE_URL = parseValidApiBaseUrl(TRIMMED_API_BASE);

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

function getDisplayUrl(resolvedUrl: string): string {
  if (/^https?:\/\//i.test(resolvedUrl)) return resolvedUrl;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return origin ? `${origin}${resolvedUrl}` : resolvedUrl;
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
  const resolvedUrl = resolveApiUrl(url);
  const res = await fetch(resolvedUrl, { ...init, headers });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  let isJson = false;
  if (text) {
    try {
      const jsonVal = JSON.parse(text);
      if (jsonVal && typeof jsonVal === 'object') {
        parsed = jsonVal as Record<string, unknown>;
        isJson = true;
      }
    } catch {
      isJson = false;
    }
  }
  if (!res.ok) {
    if (typeof parsed.error === 'string') {
      throw new Error(parsed.error);
    }
    const targetDisplay = getDisplayUrl(resolvedUrl);
    if (!isJson && text.trim().startsWith('<')) {
      throw new Error(
        `Server returned an HTML error page (HTTP ${res.status}) at ${targetDisplay}. Make sure you are signed in online on the live ERP server URL.`
      );
    }
    throw new Error(`Request failed (HTTP ${res.status}) at ${targetDisplay}.`);
  }
  if (!isJson) {
    throw new Error(
      `Unexpected non-JSON response from server for ${getDisplayUrl(resolvedUrl)}. Verify the server is running properly.`
    );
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

export interface ServerLinkCheckResult {
  ok: boolean;
  targetUrl: string;
  isNativeApk: boolean;
  code: 'linked' | 'blank_url' | 'preview_url' | 'http_403' | 'not_backend' | 'network_error';
  message: string;
}

export function getConfiguredApiBaseUrl(): string {
  return API_BASE_URL;
}

export async function checkServerLink(): Promise<ServerLinkCheckResult> {
  const isNativeApk =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
  const targetUrl = API_BASE_URL
    ? `${API_BASE_URL}/api/branding`
    : typeof window !== 'undefined'
      ? `${window.location.origin}/api/branding`
      : '/api/branding';

  if (isNativeApk && !API_BASE_URL) {
    return {
      ok: false,
      targetUrl: TRIMMED_API_BASE || '(blank)',
      isNativeApk,
      code: 'blank_url',
      message: TRIMMED_API_BASE
        ? `APK api_base_url is invalid ("${TRIMMED_API_BASE}"). Rebuild APK with https://al-harram-erp.ai.studio (full https:// URL).`
        : 'APK is NOT linked: api_base_url was blank during build. Rebuild APK in GitHub Actions with your Published HTTPS URL (https://al-harram-erp.ai.studio).',
    };
  }

  if (API_BASE_URL && /ais-(dev|pre)-/i.test(API_BASE_URL)) {
    return {
      ok: false,
      targetUrl: API_BASE_URL,
      isNativeApk,
      code: 'preview_url',
      message:
        'APK uses a preview URL (ais-dev / ais-pre), which blocks APK requests with HTTP 403. Rebuild APK with the Published public .run.app URL.',
    };
  }

  try {
    const res = await fetch(resolveApiUrl('/api/branding'), { cache: 'no-store' });
    const rawText = await res.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const j = JSON.parse(rawText);
        if (j && typeof j === 'object') parsed = j as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
    if (res.status === 403 && !parsed) {
      return {
        ok: false,
        targetUrl,
        isNativeApk,
        code: 'http_403',
        message: 'Server blocked request (HTTP 403). Use your Published public .run.app URL instead of a preview link.',
      };
    }
    if (!res.ok || !parsed || typeof parsed.erpName !== 'string') {
      return {
        ok: false,
        targetUrl,
        isNativeApk,
        code: 'not_backend',
        message: `Backend not found (HTTP ${res.status}). Check that the server URL points to the live Node/Express ERP.`,
      };
    }
    return {
      ok: true,
      targetUrl: API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : ''),
      isNativeApk,
      code: 'linked',
      message: `Linked & reachable (${String(parsed.erpName)} ${String(parsed.version || '')}). Use Staff Username/Password to sign in.`,
    };
  } catch (err) {
    return {
      ok: false,
      targetUrl,
      isNativeApk,
      code: 'network_error',
      message: `Cannot reach server (${err instanceof Error ? err.message : 'network or CORS error'}). Check internet & server URL.`,
    };
  }
}

export async function staffUsernameLogin(
  username: string,
  password: string
): Promise<{ token: string; user: StaffCredentialView }> {
  const isNativeCapacitor =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
  if (isNativeCapacitor && !API_BASE_URL) {
    throw new Error(
      TRIMMED_API_BASE
        ? `This APK was built with an invalid server URL ("${TRIMMED_API_BASE}"). Rebuild the APK with https://al-harram-erp.ai.studio.`
        : 'This APK was built without a live server URL (api_base_url was blank). Rebuild the APK in GitHub Actions with your Published HTTPS URL (https://al-harram-erp.ai.studio).'
    );
  }

  const loginUrl = resolveApiUrl('/api/auth/login');
  const res = await fetch(loginUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

  const rawText = await res.text();
  let data: { token?: string; user?: StaffCredentialView; error?: string } = {};
  let isJson = false;
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        data = parsed as { token?: string; user?: StaffCredentialView; error?: string };
        isJson = true;
      }
    } catch {
      isJson = false;
    }
  }

  if (!res.ok) {
    if (res.status === 403 && !isJson) {
      throw new Error(
        'Server blocked this request (HTTP 403). Preview URLs (ais-pre / ais-dev) cannot be used in the APK — rebuild the APK with your Published public .run.app URL.'
      );
    }
    if (res.status === 404 || (!isJson && rawText.trim().startsWith('<'))) {
      const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
      const targetDisplay = API_BASE_URL ? loginUrl : `${currentOrigin}${loginUrl}`;
      throw new Error(
        `Login backend not found (HTTP ${res.status}) at ${targetDisplay}. This link is serving static frontend files only (no Node/Express server). Open the live Dev/Published server URL — or rebuild APK with VITE_API_BASE_URL.`
      );
    }
    throw new Error(data.error || `Login failed (HTTP ${res.status}).`);
  }

  if (!isJson || !data.token || !data.user) {
    throw new Error(
      !isJson
        ? 'Unexpected server response instead of login data. Verify VITE_API_BASE_URL points to your Published ERP server URL.'
        : data.error || 'Invalid username or password.'
    );
  }

  return { token: data.token, user: data.user };
}

export async function fetchStaffCredentials(): Promise<StaffCredentialView[]> {
  const data = await apiFetch<{ credentials: StaffCredentialView[] }>('/api/auth/credentials');
  return data.credentials || [];
}

export async function fetchStaffVaultRecords(): Promise<StaffVaultRecord[]> {
  const data = await apiFetch<{ records?: StaffVaultRecord[] }>('/api/auth/credentials/vault');
  return Array.isArray(data.records) ? data.records : [];
}

export async function restoreStaffVaultRecords(
  records: StaffVaultRecord[]
): Promise<{ restoredCount: number; credentials: StaffCredentialView[] }> {
  const data = await apiFetch<{ restoredCount?: number; credentials?: StaffCredentialView[] }>(
    '/api/auth/credentials/restore',
    {
      method: 'POST',
      body: JSON.stringify({ records }),
    }
  );
  return {
    restoredCount: typeof data.restoredCount === 'number' ? data.restoredCount : 0,
    credentials: Array.isArray(data.credentials) ? data.credentials : [],
  };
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
}): Promise<StaffCredentialView & { vaultRecord?: StaffVaultRecord }> {
  const data = await apiFetch<{
    credential?: StaffCredentialView;
    vaultRecord?: StaffVaultRecord;
  }>('/api/auth/credentials', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (!data.credential || !data.credential.id) {
    throw new Error('Server did not return the saved staff account.');
  }
  return Object.assign({}, data.credential, data.vaultRecord ? { vaultRecord: data.vaultRecord } : {});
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
  const timer = controller ? setTimeout(() => controller.abort(), 90000) : null;
  try {
    await apiFetch('/api/erp/sync', {
      method: 'POST',
      body: JSON.stringify({ dataset, sourceClientId: getLiveClientId() }),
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
  if (typeof DecompressionStream !== 'undefined') {
    const token = await getActiveBearerToken();
    if (token) {
      try {
        const res = await fetch(resolveApiUrl('/api/erp/workspace-gz'), {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          if (res.body) {
            const decompressed = res.body.pipeThrough(new DecompressionStream('gzip'));
            const text = await new Response(decompressed).text();
            return JSON.parse(text) as { dataset: T; lastSyncedAt: string | null };
          }
          const buf = await res.arrayBuffer();
          const decompressed = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
          const text = await new Response(decompressed).text();
          return JSON.parse(text) as { dataset: T; lastSyncedAt: string | null };
        }
      } catch {
        // Fall through to standard JSON endpoint
      }
    }
  }
  return apiFetch<{ dataset: T; lastSyncedAt: string | null }>('/api/erp/workspace');
}

export interface DevotechServerStatus {
  hasSnapshot: boolean;
  importedAt: string | null;
  replaceAll: boolean;
  portalReadOnly?: boolean;
  sourceFiles: string[];
  counts: Record<string, number>;
}

export async function fetchDevotechServerStatus(): Promise<DevotechServerStatus | null> {
  try {
    return await apiFetch<DevotechServerStatus>('/api/erp/devotech-status');
  } catch {
    return null;
  }
}

export async function fetchPortalReadOnlyMode(): Promise<boolean | null> {
  try {
    const res = await apiFetch<{ readOnly: boolean }>('/api/erp/portal-mode');
    return typeof res.readOnly === 'boolean' ? res.readOnly : null;
  } catch {
    return null;
  }
}

export async function updatePortalReadOnlyMode(readOnly: boolean): Promise<{ readOnly: boolean }> {
  return apiFetch<{ readOnly: boolean }>('/api/erp/portal-mode', {
    method: 'POST',
    body: JSON.stringify({ readOnly }),
  });
}

export async function syncDevotechWorkspaceGzip(
  dataset: unknown,
  forceDevotechReplace = true
): Promise<{ ok: boolean; error?: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Offline' };
  }
  const token = await getActiveBearerToken();
  if (!token) {
    return { ok: false, error: 'Auth session missing' };
  }
  try {
    const jsonText = JSON.stringify({
      dataset,
      sourceClientId: getLiveClientId(),
      forceDevotechReplace,
    });
    if (typeof CompressionStream !== 'undefined') {
      const stream = new Blob([jsonText]).stream().pipeThrough(new CompressionStream('gzip'));
      const gzBuffer = await new Response(stream).arrayBuffer();
      const res = await fetch(resolveApiUrl('/api/erp/sync-gzip'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/gzip',
        },
        body: gzBuffer,
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        return { ok: false, error: msg || `HTTP ${res.status}` };
      }
      return { ok: true };
    }
    const ok = await syncErpWorkspaceToServer(dataset);
    return ok ? { ok: true } : { ok: false, error: 'Sync failed' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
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

export type BookerRecoveryPaymentMethod =
  | 'Cash'
  | 'Cheque'
  | 'Online Transfer'
  | 'Bank Deposit'
  | 'JazzCash / EasyPaisa';

export interface BookerRecoveryRequest {
  id: string;
  requestNo: string;
  requestDate: string;
  bookerUid: string;
  bookerName: string;
  repId?: string;
  custCode: string;
  custName: string;
  area?: string;
  linkedInvoiceNo?: string;
  amount: number;
  paymentMethod: BookerRecoveryPaymentMethod;
  referenceNo?: string;
  remarks?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
  postedVoucherNo?: string;
  createdAt: string;
  updatedAt: string;
}

export async function fetchBookerRecoveryRequests(): Promise<BookerRecoveryRequest[]> {
  const data = await apiFetch<{ requests?: BookerRecoveryRequest[] }>('/api/erp/recovery-requests');
  return Array.isArray(data.requests) ? data.requests : [];
}

export async function submitBookerRecoveryRequest(input: {
  custCode?: string;
  custName: string;
  area?: string;
  linkedInvoiceNo?: string;
  amount: number;
  paymentMethod: BookerRecoveryPaymentMethod;
  referenceNo?: string;
  remarks?: string;
  requestDate?: string;
}): Promise<BookerRecoveryRequest> {
  const data = await apiFetch<{ request: BookerRecoveryRequest }>('/api/erp/recovery-requests', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.request;
}

export async function reviewBookerRecoveryRequest(
  id: string,
  input: {
    action: 'approve' | 'reject';
    reviewNote?: string;
    postedVoucherNo?: string;
  }
): Promise<BookerRecoveryRequest> {
  const data = await apiFetch<{ request: BookerRecoveryRequest }>(
    '/api/erp/recovery-requests/' + encodeURIComponent(id) + '/review',
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return data.request;
}

export async function fetchWorkplaceGeofenceData(): Promise<{
  zones: WorkplaceGeofenceZone[];
  records: WorkplaceAttendanceRecord[];
}> {
  const data = await apiFetch<{
    zones?: WorkplaceGeofenceZone[];
    records?: WorkplaceAttendanceRecord[];
  }>('/api/erp/workplace-geofence-data');
  return {
    zones: Array.isArray(data.zones) ? data.zones : [],
    records: Array.isArray(data.records) ? data.records : [],
  };
}

export async function createWorkplaceGeofence(input: {
  name: string;
  zoneType: WorkplaceZoneType;
  address?: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  shiftStart: string;
  shiftEnd: string;
  graceMinutes: number;
  active?: boolean;
}): Promise<WorkplaceGeofenceZone> {
  const data = await apiFetch<{ zone: WorkplaceGeofenceZone }>('/api/erp/workplace-geofences', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.zone;
}

export async function updateWorkplaceGeofence(
  id: string,
  input: Partial<{
    name: string;
    zoneType: WorkplaceZoneType;
    address: string;
    lat: number;
    lng: number;
    radiusMeters: number;
    shiftStart: string;
    shiftEnd: string;
    graceMinutes: number;
    active: boolean;
  }>
): Promise<WorkplaceGeofenceZone> {
  const data = await apiFetch<{ zone: WorkplaceGeofenceZone }>(
    '/api/erp/workplace-geofences/' + encodeURIComponent(id),
    {
      method: 'PUT',
      body: JSON.stringify(input),
    }
  );
  return data.zone;
}

export async function deleteWorkplaceGeofence(id: string): Promise<void> {
  await apiFetch('/api/erp/workplace-geofences/' + encodeURIComponent(id), {
    method: 'DELETE',
  });
}

export async function submitWorkplaceCheckIn(input: {
  lat: number;
  lng: number;
  accuracyMeters?: number;
  zoneId?: string;
  authMethod?: 'webauthn_fingerprint' | 'gps_verified';
  notes?: string;
  dateKey?: string;
  checkInTime?: string;
}): Promise<{
  record: WorkplaceAttendanceRecord;
  evaluation: GeofenceEvaluationResult;
  alreadyCheckedIn: boolean;
}> {
  return apiFetch('/api/erp/workplace-attendance/check-in', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function submitWorkplaceCheckOut(input: {
  lat: number;
  lng: number;
  accuracyMeters?: number;
  notes?: string;
  dateKey?: string;
  checkOutTime?: string;
}): Promise<{
  record: WorkplaceAttendanceRecord;
  evaluation: GeofenceEvaluationResult;
}> {
  return apiFetch('/api/erp/workplace-attendance/check-out', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function reviewWorkplaceAttendance(
  id: string,
  input: {
    status: WorkplaceAttendanceStatus;
    reviewNote?: string;
  }
): Promise<WorkplaceAttendanceRecord> {
  const data = await apiFetch<{ record: WorkplaceAttendanceRecord }>(
    '/api/erp/workplace-attendance/' + encodeURIComponent(id) + '/review',
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return data.record;
}

export async function fetchInvoiceDiscountAdjustments(): Promise<InvoiceDiscountPoolEntry[]> {
  const local = loadLocalDiscountPoolCache();
  try {
    const data = await apiFetch<{ entries?: InvoiceDiscountPoolEntry[] }>('/api/erp/invoice-discounts');
    const serverEntries = Array.isArray(data.entries) ? data.entries : [];
    const merged = mergeDiscountPoolEntries(serverEntries, local);
    saveLocalDiscountPoolCache(merged);
    return merged;
  } catch {
    return local;
  }
}

export async function saveInvoiceDiscountBreakdown(
  entry: InvoiceDiscountPoolEntry
): Promise<InvoiceDiscountPoolEntry> {
  const local = loadLocalDiscountPoolCache();
  const nextLocal = mergeDiscountPoolEntries([entry], local);
  saveLocalDiscountPoolCache(nextLocal);
  try {
    const data = await apiFetch<{ entry: InvoiceDiscountPoolEntry }>('/api/erp/invoice-discounts', {
      method: 'POST',
      body: JSON.stringify(entry),
    });
    if (data.entry) {
      saveLocalDiscountPoolCache(mergeDiscountPoolEntries([data.entry], nextLocal));
      return data.entry;
    }
  } catch {
    // Keep saved in local cache when offline or unauthenticated
  }
  return entry;
}

export async function setInvoiceDiscountPoolStatus(
  invoiceId: string,
  status: 'active' | 'void'
): Promise<void> {
  if (!invoiceId) return;
  const local = loadLocalDiscountPoolCache();
  const updated = local.map((e) =>
    e.invoiceId === invoiceId ? { ...e, status, updatedAt: new Date().toISOString() } : e
  );
  saveLocalDiscountPoolCache(updated);
  try {
    await apiFetch('/api/erp/invoice-discounts/' + encodeURIComponent(invoiceId) + '/status', {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
  } catch {
    // Best effort
  }
}

export async function deleteInvoiceDiscountBreakdown(invoiceId: string): Promise<void> {
  if (!invoiceId) return;
  const local = loadLocalDiscountPoolCache();
  saveLocalDiscountPoolCache(local.filter((e) => e.invoiceId !== invoiceId));
  try {
    await apiFetch('/api/erp/invoice-discounts/' + encodeURIComponent(invoiceId), {
      method: 'DELETE',
    });
  } catch {
    // Best effort
  }
}

export async function fetchCreditPolicy(): Promise<CreditPolicyConfig> {
  const local = loadLocalCreditPolicyCache();
  try {
    const data = await apiFetch<{ policy?: CreditPolicyConfig }>('/api/erp/credit-policy');
    if (data.policy) {
      saveLocalCreditPolicyCache(data.policy);
      return data.policy;
    }
  } catch {
    // Fallback to local cache offline
  }
  return local;
}

export async function saveCreditPolicy(policy: CreditPolicyConfig): Promise<CreditPolicyConfig> {
  saveLocalCreditPolicyCache(policy);
  const data = await apiFetch<{ policy: CreditPolicyConfig }>('/api/erp/credit-policy', {
    method: 'PUT',
    body: JSON.stringify(policy),
  });
  saveLocalCreditPolicyCache(data.policy);
  return data.policy;
}

export async function clearCreditPolicyLedger(input: {
  bucket: 'med_rep' | 'salesman' | 'party';
  key: string;
  name: string;
  monthKey?: string;
}): Promise<CreditPolicyConfig> {
  const data = await apiFetch<{ policy: CreditPolicyConfig }>('/api/erp/credit-policy/clear-ledger', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  saveLocalCreditPolicyCache(data.policy);
  return data.policy;
}

export async function fetchAutoMailData(): Promise<{
  rules: AutoMailRecipientRule[];
  logs: AutoMailSendLog[];
  smtpConfigured: boolean;
}> {
  const local = loadLocalAutoMailCache();
  try {
    const data = await apiFetch<{
      rules?: AutoMailRecipientRule[];
      logs?: AutoMailSendLog[];
      smtpConfigured?: boolean;
    }>('/api/erp/automail');
    const rules = Array.isArray(data.rules) ? data.rules : [];
    const logs = Array.isArray(data.logs) ? data.logs : [];
    saveLocalAutoMailCache({ rules, logs });
    return { rules, logs, smtpConfigured: Boolean(data.smtpConfigured) };
  } catch {
    return { ...local, smtpConfigured: false };
  }
}

export async function saveAutoMailRule(input: {
  id?: string;
  name: string;
  email: string;
  recipientType: AutoMailRecipientType;
  companyFilter: string;
  partyFilter?: string;
  reportType: AutoMailReportType;
  dateScope?: AutoMailDateScope;
  frequency: AutoMailFrequency;
  active: boolean;
  notes?: string;
}): Promise<AutoMailRecipientRule> {
  const data = await apiFetch<{ rule: AutoMailRecipientRule }>('/api/erp/automail/rules', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.rule;
}

export async function deleteAutoMailRule(id: string): Promise<void> {
  await apiFetch('/api/erp/automail/rules/' + encodeURIComponent(id), {
    method: 'DELETE',
  });
}

export async function sendAutoMailBatch(items: PreparedAutoMailPayload[]): Promise<{
  smtpConfigured: boolean;
  sentCount: number;
  failedCount: number;
  notConfiguredCount: number;
  logs: AutoMailSendLog[];
}> {
  return apiFetch('/api/erp/automail/send', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
}

export async function fetchRepoSyncStatus(): Promise<RepoSyncStatusPayload> {
  return apiFetch<RepoSyncStatusPayload>('/api/erp/repo-sync/status');
}

export async function createRepoSyncPr(direction: RepoSyncDirection): Promise<RepoSyncPrResult> {
  return apiFetch<RepoSyncPrResult>('/api/erp/repo-sync/create-pr', {
    method: 'POST',
    body: JSON.stringify({ direction }),
  });
}


