// Pure multi-user offline + online data-safety helpers.
// Prevents duplicate offline invoice numbers across devices, preserves
// concurrent stock adjustments via delta merges, and tracks same-menu peers.

const DEVICE_CODE_STORAGE_KEY = 'alharram_device_code_v1';
const OFFLINE_SEQ_STORAGE_KEY = 'alharram_offline_inv_seq_v1';
const PRESENCE_STORAGE_PREFIX = 'alharram_menu_presence_v1:';

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

export function sanitizeDeviceCode(raw?: string | null): string {
  const cleaned = (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  return cleaned.length >= 2 ? cleaned : 'DV01';
}

/**
 * Generates or retrieves a persistent short device/terminal identifier
 * (e.g. "7F3A") so every phone or PC produces globally distinct offline
 * provisional document numbers before syncing with the server counter.
 */
export function getOrCreateDeviceCode(): string {
  if (!hasStorage()) return 'DV01';
  try {
    const existing = localStorage.getItem(DEVICE_CODE_STORAGE_KEY);
    if (existing && /^[A-Z0-9]{2,6}$/.test(existing.trim().toUpperCase())) {
      return existing.trim().toUpperCase();
    }
    let rand = '';
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
      const bytes = new Uint8Array(2);
      globalThis.crypto.getRandomValues(bytes);
      rand = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    } else {
      rand = Math.floor(0x1000 + Math.random() * 0xefff)
        .toString(16)
        .toUpperCase()
        .slice(0, 4);
    }
    localStorage.setItem(DEVICE_CODE_STORAGE_KEY, rand);
    return rand;
  } catch {
    return 'DV01';
  }
}

export function formatOfflineProvisionalInvoiceNumber(
  deviceCode: string,
  year: number,
  localSequence: number
): string {
  const safeCode = sanitizeDeviceCode(deviceCode);
  const safeYear = Number.isInteger(year) && year >= 2000 && year <= 2100 ? String(year).slice(-2) : '26';
  const safeSeq = Math.max(1, Math.floor(Number(localSequence) || 1));
  return `OFF-${safeCode}${safeYear}-${String(safeSeq).padStart(4, '0')}`;
}

export function isOfflineProvisionalNumber(value?: string | null): boolean {
  const trimmed = (value || '').trim().toUpperCase();
  return /^OFF-[A-Z0-9]{4,8}-\d{4,}$/.test(trimmed);
}

/**
 * Reserves the next local offline sequence for this specific device + year
 * so repeated offline bills on the same phone/PC never collide with each other.
 */
export function reserveNextDeviceOfflineSequence(year: number): number {
  const key = `${OFFLINE_SEQ_STORAGE_KEY}_${year}`;
  if (!hasStorage()) return Math.floor(Date.now() / 1000) % 9000 + 1000;
  try {
    const prev = Math.max(0, Number(localStorage.getItem(key)) || 0);
    const next = prev + 1;
    localStorage.setItem(key, String(next));
    return next;
  } catch {
    return Math.floor(Date.now() / 1000) % 9000 + 1000;
  }
}

export interface StockDeltaMergeInput {
  serverStock: number;
  prevLocalStock: number;
  nextLocalStock: number;
  explicitDelta?: number;
}

export interface StockDeltaMergeResult {
  delta: number;
  mergedStock: number;
  hadConflict: boolean;
  note: string;
}

/**
 * Computes a conflict-safe stock quantity merge for concurrent offline edits.
 * Instead of overwriting the server stock with a stale absolute number, it
 * applies the user's relative change (delta) on top of the latest live stock.
 */
export function computeSafeStockDeltaMerge(
  input: StockDeltaMergeInput
): StockDeltaMergeResult {
  const server = Math.max(0, Math.round(Number(input.serverStock) || 0));
  const prevLocal = Math.max(0, Math.round(Number(input.prevLocalStock) || 0));
  const nextLocal = Math.max(0, Math.round(Number(input.nextLocalStock) || 0));
  const delta =
    typeof input.explicitDelta === 'number' && Number.isFinite(input.explicitDelta)
      ? Math.round(input.explicitDelta)
      : nextLocal - prevLocal;
  const mergedStock = Math.max(0, server + delta);
  const hadConflict = server !== prevLocal;
  const deltaLabel = delta >= 0 ? `+${delta}` : String(delta);
  const note = hadConflict
    ? `Concurrent stock edit merged: live was ${server} (offline base ${prevLocal}), applied delta ${deltaLabel} -> ${mergedStock}`
    : `Applied stock delta ${deltaLabel} -> ${mergedStock}`;
  return { delta, mergedStock, hadConflict, note };
}

export interface MenuPresencePeer {
  tabId: string;
  userName: string;
  menuKey: string;
  updatedAt: number;
}

export function pruneAndListMenuPeers(
  rawEntries: Record<string, MenuPresencePeer>,
  menuKey: string,
  selfTabId: string,
  nowMs: number,
  ttlMs = 15_000
): MenuPresencePeer[] {
  const active: MenuPresencePeer[] = [];
  for (const peer of Object.values(rawEntries)) {
    if (!peer || peer.menuKey !== menuKey) continue;
    if (nowMs - peer.updatedAt > ttlMs) continue;
    if (peer.tabId === selfTabId) continue;
    active.push(peer);
  }
  return active.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function readStoredMenuPeers(
  menuKey: string,
  selfTabId: string,
  nowMs = Date.now()
): MenuPresencePeer[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(`${PRESENCE_STORAGE_PREFIX}${menuKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, MenuPresencePeer>;
    if (!parsed || typeof parsed !== 'object') return [];
    return pruneAndListMenuPeers(parsed, menuKey, selfTabId, nowMs);
  } catch {
    return [];
  }
}

export function writeStoredMenuHeartbeat(
  peer: MenuPresencePeer,
  nowMs = Date.now(),
  ttlMs = 15_000
): MenuPresencePeer[] {
  if (!hasStorage()) return [];
  const storageKey = `${PRESENCE_STORAGE_PREFIX}${peer.menuKey}`;
  try {
    const raw = localStorage.getItem(storageKey);
    const current = raw ? (JSON.parse(raw) as Record<string, MenuPresencePeer>) : {};
    const next: Record<string, MenuPresencePeer> = {};
    for (const [k, v] of Object.entries(current)) {
      if (v && nowMs - v.updatedAt <= ttlMs) {
        next[k] = v;
      }
    }
    next[peer.tabId] = { ...peer, updatedAt: nowMs };
    localStorage.setItem(storageKey, JSON.stringify(next));
    return pruneAndListMenuPeers(next, peer.menuKey, peer.tabId, nowMs, ttlMs);
  } catch {
    return [];
  }
}

export function removeStoredMenuHeartbeat(menuKey: string, selfTabId: string): void {
  if (!hasStorage()) return;
  const storageKey = `${PRESENCE_STORAGE_PREFIX}${menuKey}`;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const current = JSON.parse(raw) as Record<string, MenuPresencePeer>;
    delete current[selfTabId];
    localStorage.setItem(storageKey, JSON.stringify(current));
  } catch {
    // ignore storage errors
  }
}
