export interface LiveSyncEvent {
  id: string;
  serverSeq?: number;
  module: string;
  action: string;
  targetId?: string;
  actorUid?: string;
  actorName?: string;
  sourceClientId?: string;
  ts: string;
}

export interface LiveSyncParseResult {
  events: LiveSyncEvent[];
  remainder: string;
}

const MAX_SEEN_EVENT_IDS = 300;
const LIVE_CLIENT_ID_KEY = 'alharram_live_client_id_v1';

let fallbackClientId: string | null = null;

function randomHex(len: number): string {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len);
}

export function createLiveEventId(): string {
  return `evt_${Date.now()}_${randomHex(8)}`;
}

export function getLiveClientId(): string {
  if (fallbackClientId) return fallbackClientId;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const existing = window.sessionStorage.getItem(LIVE_CLIENT_ID_KEY);
      if (existing && /^[a-z0-9_-]{6,32}$/i.test(existing)) {
        fallbackClientId = existing;
        return existing;
      }
      const created = `tab_${randomHex(12)}`;
      window.sessionStorage.setItem(LIVE_CLIENT_ID_KEY, created);
      fallbackClientId = created;
      return created;
    }
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
  fallbackClientId = `tab_${randomHex(12)}`;
  return fallbackClientId;
}

export function normalizeLiveSyncEvent(raw: unknown): LiveSyncEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 80) : '';
  const moduleName = typeof obj.module === 'string' && obj.module.trim() ? obj.module.trim().slice(0, 40) : '';
  const action = typeof obj.action === 'string' && obj.action.trim() ? obj.action.trim().slice(0, 80) : '';
  if (!id || !moduleName || !action) return null;

  return {
    id,
    serverSeq: typeof obj.serverSeq === 'number' && Number.isFinite(obj.serverSeq) ? obj.serverSeq : undefined,
    module: moduleName,
    action,
    targetId: typeof obj.targetId === 'string' ? obj.targetId.slice(0, 120) : undefined,
    actorUid: typeof obj.actorUid === 'string' ? obj.actorUid.slice(0, 120) : undefined,
    actorName: typeof obj.actorName === 'string' ? obj.actorName.slice(0, 80) : undefined,
    sourceClientId: typeof obj.sourceClientId === 'string' ? obj.sourceClientId.slice(0, 40) : undefined,
    ts: typeof obj.ts === 'string' && obj.ts.trim() ? obj.ts.trim() : new Date().toISOString(),
  };
}

/**
 * Idempotency & self-echo guard: skips duplicate event IDs and events
 * originated by the exact same tab (whose UI already reloads locally).
 */
export function shouldApplyLiveEvent(
  event: LiveSyncEvent,
  selfClientId: string,
  seenIds: Set<string>
): boolean {
  if (!event.id || seenIds.has(event.id)) {
    return false;
  }
  seenIds.add(event.id);
  if (seenIds.size > MAX_SEEN_EVENT_IDS) {
    const oldest = seenIds.values().next().value;
    if (oldest) seenIds.delete(oldest);
  }
  if (event.sourceClientId && event.sourceClientId === selfClientId) {
    return false;
  }
  return true;
}

/**
 * Incremental Server-Sent Events (SSE) parser supporting arbitrary TCP chunk
 * boundaries, multi-line data fields, and heartbeat comment lines.
 */
export function parseSseChunk(buffer: string): LiveSyncParseResult {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const events: LiveSyncEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (eventName !== 'erp_change' && eventName !== 'message') continue;
    if (dataLines.length === 0) continue;

    try {
      const parsed = JSON.parse(dataLines.join('\n')) as unknown;
      const evt = normalizeLiveSyncEvent(parsed);
      if (evt) events.push(evt);
    } catch {
      // Ignore malformed SSE payload safely
    }
  }

  return { events, remainder };
}
