import { useEffect, useState } from 'react';
import {
  readStoredMenuPeers,
  removeStoredMenuHeartbeat,
  writeStoredMenuHeartbeat,
  type MenuPresencePeer,
} from '../lib/multiUserSafetyEngine';

function createTabId(): string {
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Tracks other open tabs/sessions currently active in the exact same menu
 * on this browser/device using localStorage heartbeats + BroadcastChannel.
 * Works 100% offline with zero network calls.
 */
export function useMenuPresence(menuKey: string, userName: string): MenuPresencePeer[] {
  const [peers, setPeers] = useState<MenuPresencePeer[]>([]);

  useEffect(() => {
    if (typeof window === 'undefined' || !menuKey) return;
    const selfTabId = createTabId();
    const cleanName = (userName || 'Staff').trim().slice(0, 40) || 'Staff';
    const channelName = `alharram_presence_${menuKey}`;
    let bc: BroadcastChannel | null = null;

    const beat = () => {
      const active = writeStoredMenuHeartbeat({
        tabId: selfTabId,
        userName: cleanName,
        menuKey,
        updatedAt: Date.now(),
      });
      setPeers(active);
      try {
        bc?.postMessage({ type: 'beat', tabId: selfTabId });
      } catch {
        // ignore closed channel
      }
    };

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(channelName);
        bc.onmessage = () => {
          setPeers(readStoredMenuPeers(menuKey, selfTabId));
        };
      }
    } catch {
      bc = null;
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key && ev.key.includes(menuKey)) {
        setPeers(readStoredMenuPeers(menuKey, selfTabId));
      }
    };

    beat();
    const interval = window.setInterval(beat, 5_000);
    window.addEventListener('storage', onStorage);

    const onUnload = () => {
      removeStoredMenuHeartbeat(menuKey, selfTabId);
    };
    window.addEventListener('beforeunload', onUnload);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('beforeunload', onUnload);
      removeStoredMenuHeartbeat(menuKey, selfTabId);
      try {
        bc?.postMessage({ type: 'leave', tabId: selfTabId });
        bc?.close();
      } catch {
        // ignore
      }
    };
  }, [menuKey, userName]);

  return peers;
}
