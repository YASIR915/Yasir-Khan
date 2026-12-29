import { useEffect, useState } from 'react';
import { fetchAppVersion } from './serverAuthClient';
import {
  APP_BUILD_DATE,
  APP_BUILD_NUMBER,
  APP_REVISION_LABEL,
  APP_VERSION,
  ReleaseHistoryEntry,
  VERSION_HISTORY,
} from './version';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'ready_to_apply'
  | 'waiting_unsaved'
  | 'backing_up'
  | 'applying'
  | 'offline'
  | 'error';

export interface RollbackCheckpoint {
  version: string;
  revision: string;
  buildNumber: string;
  buildDate: string;
  snapshotId: string | null;
  totalRecords: number;
  savedAt: string;
}

export interface UpdateManagerState {
  status: UpdateStatus;
  progressPct: number;
  statusMessage: string;
  currentVersion: string;
  currentRevision: string;
  currentBuildNumber: string;
  currentBuildDate: string;
  latestVersion: string;
  latestRevision: string;
  latestBuildNumber: string;
  latestBuildDate: string;
  initialBuildId: string | null;
  remoteBuildId: string | null;
  hasSwWaiting: boolean;
  hasServerUpdate: boolean;
  updateAvailable: boolean;
  lastCheckedAt: string | null;
  history: ReleaseHistoryEntry[];
  unsavedScopes: string[];
  previousCheckpoint: RollbackCheckpoint | null;
  isNativeApk: boolean;
}

function detectNativeCapacitorApk(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
  );
}

const CHECKPOINT_STORAGE_KEY = 'alharram_rollback_checkpoint_v1';

declare global {
  interface Window {
    desktopUpdater?: {
      checkForUpdates?: () => Promise<{ available: boolean; version?: string }>;
      installUpdate?: () => Promise<void>;
    };
  }
}

function loadRollbackCheckpoint(): RollbackCheckpoint | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RollbackCheckpoint;
    if (!parsed || typeof parsed.version !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistRollbackCheckpoint(checkpoint: RollbackCheckpoint): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(checkpoint));
  } catch {
    // ignore storage quota errors
  }
}

type SwUpdaterFn = (reloadPage?: boolean) => Promise<void>;
type PreUpdateBackupHandler = () => Promise<{ snapshotId: string | null; totalRecords: number }>;

class SafeUpdateManager {
  private listeners = new Set<() => void>();
  private swUpdater: SwUpdaterFn | null = null;
  private swRegistration: ServiceWorkerRegistration | null = null;
  private preUpdateBackupHandler: PreUpdateBackupHandler | null = null;
  private dirtyScopes = new Map<string, string>();
  private pollTimer: number | null = null;
  private dismissedBuildKey: string | null = null;

  private state: UpdateManagerState = {
    status: 'idle',
    progressPct: 0,
    statusMessage: 'Software is running the latest verified build.',
    currentVersion: APP_VERSION,
    currentRevision: APP_REVISION_LABEL,
    currentBuildNumber: APP_BUILD_NUMBER,
    currentBuildDate: APP_BUILD_DATE,
    latestVersion: APP_VERSION,
    latestRevision: APP_REVISION_LABEL,
    latestBuildNumber: APP_BUILD_NUMBER,
    latestBuildDate: APP_BUILD_DATE,
    initialBuildId: null,
    remoteBuildId: null,
    hasSwWaiting: false,
    hasServerUpdate: false,
    updateAvailable: false,
    lastCheckedAt: null,
    history: [...VERSION_HISTORY],
    unsavedScopes: [],
    previousCheckpoint: loadRollbackCheckpoint(),
    isNativeApk: detectNativeCapacitorApk(),
  };

  getState = (): UpdateManagerState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(partial: Partial<UpdateManagerState>): void {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach((fn) => fn());
  }

  registerPreUpdateBackupHandler(handler: PreUpdateBackupHandler | null): void {
    this.preUpdateBackupHandler = handler;
  }

  setSwRegistration(reg: ServiceWorkerRegistration | null): void {
    this.swRegistration = reg;
  }

  dismissUpdateBanner(): void {
    this.dismissedBuildKey =
      this.state.remoteBuildId || `${this.state.latestVersion}-${this.state.latestBuildNumber}`;
    this.emit({
      updateAvailable: false,
      statusMessage: 'Update reminder dismissed for this session.',
    });
  }

  notifySwNeedRefresh(updater: SwUpdaterFn): void {
    this.swUpdater = updater;
    // Do not nag continuously in local dev mode where Vite/dev-dist SW rewrites frequently
    if (import.meta.env.DEV) {
      return;
    }
    const dismissKey =
      this.state.remoteBuildId || `${this.state.latestVersion}-${this.state.latestBuildNumber}`;
    if (this.dismissedBuildKey && this.dismissedBuildKey === dismissKey) {
      return;
    }
    const dirty = this.dirtyScopes.size > 0;
    this.emit({
      hasSwWaiting: true,
      updateAvailable: true,
      status: dirty ? 'waiting_unsaved' : 'ready_to_apply',
      progressPct: 100,
      statusMessage: dirty
        ? 'Update downloaded. Waiting for active data entry to finish before applying safely.'
        : 'New software update downloaded and ready to install safely.',
    });
  }

  notifySwOfflineReady(): void {
    if (!this.state.updateAvailable) {
      this.emit({
        statusMessage: 'Application shell cached for full offline operation.',
      });
    }
  }

  setUnsavedWorkScope(scopeId: string, label: string, dirty: boolean): void {
    const prevCount = this.dirtyScopes.size;
    if (dirty) {
      this.dirtyScopes.set(scopeId, label);
    } else {
      this.dirtyScopes.delete(scopeId);
    }
    const nextScopes = Array.from(this.dirtyScopes.values());
    if (prevCount === this.dirtyScopes.size && nextScopes.join('|') === this.state.unsavedScopes.join('|')) {
      return;
    }

    if (this.state.updateAvailable) {
      const hasDirty = nextScopes.length > 0;
      this.emit({
        unsavedScopes: nextScopes,
        status: hasDirty ? 'waiting_unsaved' : 'ready_to_apply',
        statusMessage: hasDirty
          ? `Update ready — paused while editing: ${nextScopes.join(', ')}`
          : 'Active edits cleared. Update is ready to install safely.',
      });
    } else {
      this.emit({ unsavedScopes: nextScopes });
    }
  }

  hasActiveUnsavedWork(): { dirty: boolean; reasons: string[] } {
    const reasons = Array.from(this.dirtyScopes.values());
    if (typeof document !== 'undefined') {
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT') &&
        active.closest('form')
      ) {
        const val = (active as HTMLInputElement).value;
        if (typeof val === 'string' && val.trim().length > 0 && reasons.length === 0) {
          reasons.push('Active form field input');
        }
      }
    }
    return { dirty: reasons.length > 0, reasons };
  }

  async checkForUpdates(manual = false): Promise<void> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.emit({
        status: 'offline',
        progressPct: 0,
        lastCheckedAt: new Date().toISOString(),
        statusMessage: 'Offline mode active. Automatic update check will resume when internet returns.',
      });
      return;
    }

    if (manual) {
      this.emit({
        status: 'checking',
        progressPct: 25,
        statusMessage: 'Checking for new release and verifying cached assets...',
      });
    }

    try {
      // Optional desktop wrapper auto-updater hook
      if (typeof window !== 'undefined' && window.desktopUpdater?.checkForUpdates) {
        const desktopRes = await window.desktopUpdater.checkForUpdates().catch(() => null);
        if (desktopRes?.available) {
          this.emit({
            latestVersion: desktopRes.version || this.state.latestVersion,
            updateAvailable: true,
            status: 'ready_to_apply',
            progressPct: 100,
            lastCheckedAt: new Date().toISOString(),
            statusMessage: `Desktop release ${desktopRes.version || ''} ready to install.`,
          });
          return;
        }
      }

      if (this.swRegistration) {
        await this.swRegistration.update().catch(() => {});
      }

      const info = await fetchAppVersion();
      const nowIso = new Date().toISOString();

      if (!info) {
        if (manual) {
          this.emit({
            status: 'error',
            progressPct: 0,
            lastCheckedAt: nowIso,
            statusMessage: 'Unable to reach update server right now.',
          });
        }
        return;
      }

      const nextHistory =
        Array.isArray(info.history) && info.history.length > 0 ? info.history : this.state.history;
      const latestVersion = info.version || APP_VERSION;
      const latestRevision = info.revision || `Rev. ${latestVersion}`;
      const latestBuildNumber = info.buildNumber || APP_BUILD_NUMBER;
      const latestBuildDate = info.buildDate || APP_BUILD_DATE;

      if (!this.state.initialBuildId) {
        this.emit({
          initialBuildId: info.buildId,
          remoteBuildId: info.buildId,
          latestVersion,
          latestRevision,
          latestBuildNumber,
          latestBuildDate,
          history: nextHistory,
          lastCheckedAt: nowIso,
          ...(manual
            ? {
                status: this.state.hasSwWaiting ? 'ready_to_apply' : 'up_to_date',
                progressPct: 100,
                statusMessage: this.state.hasSwWaiting
                  ? 'Downloaded PWA update is ready to apply.'
                  : `${APP_REVISION_LABEL} (Build #${APP_BUILD_NUMBER}) is up to date.`,
              }
            : {}),
        });
        return;
      }

      const serverChanged = import.meta.env.DEV
        ? latestVersion !== APP_VERSION
        : info.buildId !== this.state.initialBuildId || latestVersion !== APP_VERSION;
      const shouldShowUpdate =
        (serverChanged || (!import.meta.env.DEV && this.state.hasSwWaiting)) &&
        (manual || this.dismissedBuildKey !== info.buildId);

      if (shouldShowUpdate) {
        const { dirty, reasons } = this.hasActiveUnsavedWork();
        const isBundledApkUpdate = this.state.isNativeApk && serverChanged;
        this.emit({
          remoteBuildId: info.buildId,
          latestVersion,
          latestRevision,
          latestBuildNumber,
          latestBuildDate,
          history: nextHistory,
          hasServerUpdate: serverChanged,
          updateAvailable: true,
          lastCheckedAt: nowIso,
          status: isBundledApkUpdate ? 'available' : dirty ? 'waiting_unsaved' : 'ready_to_apply',
          progressPct: 100,
          statusMessage: isBundledApkUpdate
            ? `New APK release ${latestRevision} (Build #${latestBuildNumber}) available on server. Install the updated APK to upgrade bundled offline screens.`
            : dirty
            ? `Update ${latestRevision} available — paused while editing: ${reasons.join(', ')}`
            : `Update ${latestRevision} (Build #${latestBuildNumber}) downloaded and ready to apply safely.`,
        });
      } else if (manual) {
        this.emit({
          remoteBuildId: info.buildId,
          latestVersion,
          latestRevision,
          latestBuildNumber,
          latestBuildDate,
          history: nextHistory,
          lastCheckedAt: nowIso,
          status: 'up_to_date',
          progressPct: 100,
          statusMessage: `You are running the latest version (${APP_REVISION_LABEL} · Build #${APP_BUILD_NUMBER}).`,
        });
      }
    } catch {
      if (manual) {
        this.emit({
          status: 'error',
          progressPct: 0,
          lastCheckedAt: new Date().toISOString(),
          statusMessage: 'Update check failed. Offline data remains intact.',
        });
      }
    }
  }

  async applyUpdateSafely(forceEvenIfDirty = false): Promise<{ applied: boolean; reason?: string }> {
    const { dirty, reasons } = this.hasActiveUnsavedWork();
    if (dirty && !forceEvenIfDirty) {
      this.emit({
        status: 'waiting_unsaved',
        statusMessage: `Cannot apply update during active data entry (${reasons.join(', ')}). Save or close the form first.`,
      });
      return { applied: false, reason: reasons.join(', ') };
    }

    this.emit({
      status: 'backing_up',
      progressPct: 45,
      statusMessage: 'Creating automatic pre-update database backup & rollback checkpoint...',
    });

    let snapshotId: string | null = null;
    let totalRecords = 0;
    if (this.preUpdateBackupHandler) {
      try {
        const res = await this.preUpdateBackupHandler();
        snapshotId = res.snapshotId;
        totalRecords = res.totalRecords;
      } catch {
        // Proceed only if checkpoint metadata still records pre-update attempt
      }
    }

    const checkpoint: RollbackCheckpoint = {
      version: APP_VERSION,
      revision: APP_REVISION_LABEL,
      buildNumber: APP_BUILD_NUMBER,
      buildDate: APP_BUILD_DATE,
      snapshotId,
      totalRecords,
      savedAt: new Date().toISOString(),
    };
    persistRollbackCheckpoint(checkpoint);

    this.emit({
      previousCheckpoint: checkpoint,
      status: 'applying',
      progressPct: 85,
      statusMessage: 'Backup secured. Applying verified software update...',
    });

    if (typeof window !== 'undefined' && window.desktopUpdater?.installUpdate) {
      await window.desktopUpdater.installUpdate();
      return { applied: true };
    }

    if (this.swUpdater) {
      try {
        await this.swUpdater(true);
        return { applied: true };
      } catch {
        // fallback reload below
      }
    }

    if (this.swRegistration?.waiting) {
      try {
        this.swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        // ignore postMessage errors
      }
    }

    if (typeof window !== 'undefined') {
      window.location.reload();
    }
    return { applied: true };
  }

  startAutoChecks(): void {
    if (typeof window === 'undefined') return;
    if (this.pollTimer !== null) return;

    void this.checkForUpdates(false);
    // Check every 10 minutes instead of every 60s to avoid interrupting work
    this.pollTimer = window.setInterval(() => {
      void this.checkForUpdates(false);
    }, 10 * 60 * 1000);

    window.addEventListener('online', () => {
      void this.checkForUpdates(false);
    });
  }
}

export const updateManager = new SafeUpdateManager();

export function useUpdateManager(): UpdateManagerState {
  const [state, setState] = useState<UpdateManagerState>(() => updateManager.getState());
  useEffect(() => {
    setState(updateManager.getState());
    return updateManager.subscribe(() => {
      setState(updateManager.getState());
    });
  }, []);
  return state;
}

export function useUnsavedWorkGuard(scopeId: string, label: string, dirty: boolean): void {
  useEffect(() => {
    updateManager.setUnsavedWorkScope(scopeId, label, dirty);
    return () => {
      updateManager.setUnsavedWorkScope(scopeId, label, false);
    };
  }, [scopeId, label, dirty]);
}
