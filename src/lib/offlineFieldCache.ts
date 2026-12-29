export type FieldOutboxKind =
  | 'salesman_booking'
  | 'salesman_return'
  | 'salesman_recovery'
  | 'booker_recovery_request';

export interface FieldOutboxEntry {
  id: string;
  clientRef: string;
  kind: FieldOutboxKind;
  scopeKey: string;
  createdAt: string;
  label: string;
  payload: Record<string, unknown>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CachedSnapshot<T> {
  cachedAt: string;
  data: T;
}

export type FieldSyncOutcome =
  | { status: 'synced' }
  | { status: 'retry'; error: string }
  | { status: 'drop'; error: string };

export interface FieldFlushSummary {
  syncedCount: number;
  droppedCount: number;
  remainingCount: number;
  errors: string[];
}

export const FIELD_OUTBOX_STORAGE_KEY = 'alharram_field_outbox_v1';
export const SALESMAN_PORTAL_CACHE_PREFIX = 'alharram_salesman_portal_cache_v1:';
export const BOOKER_RECOVERY_CACHE_PREFIX = 'alharram_booker_recovery_reqs_v1:';

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function buildFieldScopeKey(parts: {
  role: string;
  actorName?: string;
  salesmanKey?: string;
}): string {
  const clean = (v?: string) =>
    (v || 'default')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .slice(0, 64) || 'default';
  return `${clean(parts.role)}:${clean(parts.actorName)}:${clean(parts.salesmanKey)}`;
}

export function isLikelyOfflineError(err: unknown, isOnline = true): boolean {
  if (!isOnline) return true;
  if (!err) return false;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('err_internet_disconnected') ||
    lower.includes('offline')
  );
}

export function saveCachedSnapshot<T>(
  key: string,
  data: T,
  storage: StorageLike | null = getBrowserStorage(),
  nowIso: string = new Date().toISOString()
): boolean {
  if (!storage) return false;
  try {
    const entry: CachedSnapshot<T> = { cachedAt: nowIso, data };
    storage.setItem(key, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

export function loadCachedSnapshot<T>(
  key: string,
  storage: StorageLike | null = getBrowserStorage()
): CachedSnapshot<T> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSnapshot<T>>;
    if (!parsed || typeof parsed.cachedAt !== 'string' || !('data' in parsed)) {
      return null;
    }
    return { cachedAt: parsed.cachedAt, data: parsed.data as T };
  } catch {
    return null;
  }
}

export function loadFieldOutbox(
  storage: StorageLike | null = getBrowserStorage()
): FieldOutboxEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FIELD_OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FieldOutboxEntry =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.clientRef === 'string' &&
          typeof item.kind === 'string' &&
          typeof item.scopeKey === 'string' &&
          typeof item.createdAt === 'string' &&
          typeof item.payload === 'object' &&
          item.payload !== null
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

function writeFieldOutbox(
  entries: FieldOutboxEntry[],
  storage: StorageLike | null = getBrowserStorage()
): void {
  if (!storage) return;
  try {
    if (entries.length === 0) {
      storage.removeItem(FIELD_OUTBOX_STORAGE_KEY);
    } else {
      storage.setItem(FIELD_OUTBOX_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function enqueueFieldOutbox(
  input: {
    clientRef: string;
    kind: FieldOutboxKind;
    scopeKey: string;
    label: string;
    payload: Record<string, unknown>;
    createdAt?: string;
  },
  storage: StorageLike | null = getBrowserStorage()
): FieldOutboxEntry {
  const existing = loadFieldOutbox(storage);
  const match = existing.find(
    (entry) => entry.kind === input.kind && entry.clientRef === input.clientRef
  );
  if (match) {
    return match;
  }
  const entry: FieldOutboxEntry = {
    id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    clientRef: input.clientRef,
    kind: input.kind,
    scopeKey: input.scopeKey,
    createdAt: input.createdAt || new Date().toISOString(),
    label: input.label,
    payload: input.payload,
  };
  writeFieldOutbox([...existing, entry], storage);
  return entry;
}

export function listFieldOutboxForScope(
  scopeKey: string,
  kinds?: FieldOutboxKind[],
  storage: StorageLike | null = getBrowserStorage()
): FieldOutboxEntry[] {
  return loadFieldOutbox(storage).filter((entry) => {
    if (entry.scopeKey !== scopeKey) return false;
    if (kinds && !kinds.includes(entry.kind)) return false;
    return true;
  });
}

export async function flushFieldOutbox(
  executor: (entry: FieldOutboxEntry) => Promise<FieldSyncOutcome>,
  options?: {
    kinds?: FieldOutboxKind[];
    scopeKey?: string;
    storage?: StorageLike | null;
  }
): Promise<FieldFlushSummary> {
  const storage = options?.storage !== undefined ? options.storage : getBrowserStorage();
  const current = loadFieldOutbox(storage);
  const remaining: FieldOutboxEntry[] = [];
  const errors: string[] = [];
  let syncedCount = 0;
  let droppedCount = 0;

  for (const entry of current) {
    const scopeMatches = !options?.scopeKey || entry.scopeKey === options.scopeKey;
    const kindMatches = !options?.kinds || options.kinds.includes(entry.kind);
    if (!scopeMatches || !kindMatches) {
      remaining.push(entry);
      continue;
    }

    try {
      const outcome = await executor(entry);
      if (outcome.status === 'synced') {
        syncedCount += 1;
      } else if (outcome.status === 'drop') {
        droppedCount += 1;
        errors.push(`${entry.label}: ${outcome.error}`);
      } else {
        remaining.push(entry);
        errors.push(`${entry.label}: ${outcome.error}`);
      }
    } catch (err) {
      remaining.push(entry);
      errors.push(`${entry.label}: ${err instanceof Error ? err.message : 'Sync failed'}`);
    }
  }

  writeFieldOutbox(remaining, storage);
  return {
    syncedCount,
    droppedCount,
    remainingCount: remaining.length,
    errors,
  };
}

export function formatCachedTime(iso: string | null): string {
  if (!iso) return 'unknown';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
