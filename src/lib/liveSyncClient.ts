import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';
import {
  createLiveEventId,
  getLiveClientId,
  normalizeLiveSyncEvent,
  parseSseChunk,
  shouldApplyLiveEvent,
  type LiveSyncEvent,
} from './liveSyncEngine';

const LIVE_SYNC_CHANNEL_NAME = 'alharram_live_sync_v1';

export type LiveSyncConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

function getBroadcastChannel(): BroadcastChannel | null {
  try {
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      return new BroadcastChannel(LIVE_SYNC_CHANNEL_NAME);
    }
  } catch {
    // BroadcastChannel unavailable in older/restricted WebViews
  }
  return null;
}

/**
 * Notify all same-browser tabs (via BroadcastChannel) and all other devices
 * connected to the same server/LAN IP (via authenticated POST /api/erp/live-emit).
 * Never throws or blocks offline workflows.
 */
export async function emitLiveSyncEvent(params: {
  module: string;
  action: string;
  targetId?: string;
}): Promise<void> {
  const sourceClientId = getLiveClientId();
  const evt: LiveSyncEvent = {
    id: createLiveEventId(),
    module: String(params.module || 'erp').slice(0, 40),
    action: String(params.action || 'change').slice(0, 80),
    targetId: params.targetId ? String(params.targetId).slice(0, 120) : undefined,
    sourceClientId,
    ts: new Date().toISOString(),
  };

  // Instant (<5ms) same-device tab broadcast
  const ch = getBroadcastChannel();
  if (ch) {
    try {
      ch.postMessage(evt);
    } catch {
      // Ignore closed channel
    } finally {
      try {
        ch.close();
      } catch {
        // Ignore
      }
    }
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }

  try {
    const token = await getActiveBearerToken();
    if (!token) return;
    await fetch(resolveApiUrl('/api/erp/live-emit'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: evt.id,
        module: evt.module,
        action: evt.action,
        targetId: evt.targetId,
        sourceClientId,
      }),
    });
  } catch {
    // Best-effort real-time hint; offline queue & next reload remain authoritative
  }
}

export interface LiveSyncSubscriptionOptions {
  onRemoteChange: (event: LiveSyncEvent) => void;
  onReconnect?: () => void;
  onStatusChange?: (status: LiveSyncConnectionState) => void;
}

/**
 * Opens an authenticated Server-Sent Events stream (via fetch ReadableStream so
 * Bearer tokens stay in headers, never URLs) plus a same-browser BroadcastChannel.
 */
export function startLiveSyncSubscription(options: LiveSyncSubscriptionOptions): () => void {
  let stopped = false;
  let retryDelayMs = 500;
  let hasConnectedOnce = false;
  let abortController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const selfClientId = getLiveClientId();
  const seenIds = new Set<string>();

  const deliver = (raw: unknown) => {
    const evt = normalizeLiveSyncEvent(raw);
    if (!evt) return;
    if (!shouldApplyLiveEvent(evt, selfClientId, seenIds)) return;
    options.onRemoteChange(evt);
  };

  // 1. Instant same-browser tab sync
  const bc = getBroadcastChannel();
  if (bc) {
    bc.onmessage = (msg) => {
      if (stopped) return;
      deliver(msg.data);
    };
  }

  // 2. Cross-device server push stream (SSE over authenticated fetch)
  const scheduleReconnect = () => {
    if (stopped) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      options.onStatusChange?.('offline');
      return;
    }
    options.onStatusChange?.('reconnecting');
    const wait = retryDelayMs;
    retryDelayMs = Math.min(10000, Math.round(retryDelayMs * 1.8));
    retryTimer = setTimeout(() => {
      void connect();
    }, wait);
  };

  const connect = async () => {
    if (stopped) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      options.onStatusChange?.('offline');
      return;
    }

    const token = await getActiveBearerToken();
    if (!token || stopped) {
      scheduleReconnect();
      return;
    }

    abortController = new AbortController();
    options.onStatusChange?.(hasConnectedOnce ? 'reconnecting' : 'connecting');

    try {
      const res = await fetch(resolveApiUrl('/api/erp/live-events'), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
        cache: 'no-store',
        signal: abortController.signal,
      });

      if (!res.ok || !res.body) {
        scheduleReconnect();
        return;
      }

      const wasReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      retryDelayMs = 500;
      options.onStatusChange?.('live');
      if (wasReconnect) {
        options.onReconnect?.();
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseChunk(buffer);
        buffer = parsed.remainder;
        for (const evt of parsed.events) {
          deliver(evt);
        }
      }

      if (!stopped) {
        scheduleReconnect();
      }
    } catch {
      if (!stopped) {
        scheduleReconnect();
      }
    }
  };

  const handleOnline = () => {
    if (stopped) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    retryDelayMs = 500;
    abortController?.abort();
    void connect();
  };

  const handleOffline = () => {
    if (stopped) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    abortController?.abort();
    options.onStatusChange?.('offline');
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  void connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    abortController?.abort();
    if (bc) {
      try {
        bc.close();
      } catch {
        // Ignore
      }
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
  };
}
