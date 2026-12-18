import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, MonitorSmartphone, RefreshCw, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';
import { getOfflineQueue, OFFLINE_QUEUE_EVENT } from '../lib/offlineQueue';
import { APP_SOFTWARE_NAME } from '../lib/version';

interface PWAInstallButtonProps {
  erpName?: string;
  onCacheOfflineNow?: () => Promise<number>;
  variant?: 'header' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  erpName,
  onCacheOfflineNow,
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [caching, setCaching] = useState(false);
  const [cachedMsg, setCachedMsg] = useState<string | null>(null);
  const brandLabel = (erpName && erpName.trim()) || APP_SOFTWARE_NAME;

  const handleSaveOffline = async () => {
    if (!onCacheOfflineNow || caching) return;
    setCaching(true);
    setCachedMsg(null);
    try {
      const count = await onCacheOfflineNow();
      setCachedMsg(`Saved ${count.toLocaleString()} records on this device for offline use.`);
    } finally {
      setCaching(false);
    }
  };

  if (variant === 'card') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Install App &amp; Offline Device Setup
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Install {brandLabel} on Android, iPhone/iPad, or Windows/Mac Desktop for instant launch and full offline use.
              </p>
            </div>
          </div>

          {isInstalled ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg whitespace-nowrap shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Installed App Mode</span>
            </span>
          ) : isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Install App</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCachedMsg(null);
                setShowGuide(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <MonitorSmartphone className="w-3.5 h-3.5" />
              <span>{isIOS ? 'Install on iOS' : 'Install Instructions'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="font-semibold text-slate-900">iPhone / iPad (Safari)</div>
            <p>1. Open in Safari browser.</p>
            <p>2. Tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong>.</p>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="font-semibold text-slate-900">Android (Chrome)</div>
            <p>1. Tap <strong>Install App</strong> or Chrome menu (⋮).</p>
            <p>2. Choose <strong>Install App / Add to Home screen</strong>.</p>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <div className="font-semibold text-slate-900">Desktop (Chrome / Edge)</div>
            <p>Click the <strong>Install</strong> icon in the address bar or button above.</p>
          </div>
        </div>

        {onCacheOfflineNow && (
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleSaveOffline}
              disabled={caching}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{caching ? 'Caching Offline Data...' : 'Save App Data for Offline Mode Now'}</span>
            </button>
            {cachedMsg && (
              <span className="text-xs font-medium text-emerald-700">{cachedMsg}</span>
            )}
          </div>
        )}

        {showGuide && (
          <InstallGuideModal
            brandLabel={brandLabel}
            isIOS={isIOS}
            caching={caching}
            cachedMsg={cachedMsg}
            onSaveOffline={onCacheOfflineNow ? handleSaveOffline : undefined}
            onClose={() => setShowGuide(false)}
          />
        )}
      </div>
    );
  }

  // In standalone installed mode, hide the header install button
  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCachedMsg(null);
          setShowGuide(true);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        <MonitorSmartphone className="w-3.5 h-3.5" />
        <span>{isIOS ? 'Install on iOS' : 'Install App'}</span>
      </button>

      {showGuide && (
        <InstallGuideModal
          brandLabel={brandLabel}
          isIOS={isIOS}
          caching={caching}
          cachedMsg={cachedMsg}
          onSaveOffline={onCacheOfflineNow ? handleSaveOffline : undefined}
          onClose={() => setShowGuide(false)}
        />
      )}
    </>
  );
};

interface InstallGuideModalProps {
  brandLabel: string;
  isIOS: boolean;
  caching: boolean;
  cachedMsg: string | null;
  onSaveOffline?: () => void;
  onClose: () => void;
}

const InstallGuideModal: React.FC<InstallGuideModalProps> = ({
  brandLabel,
  isIOS,
  caching,
  cachedMsg,
  onSaveOffline,
  onClose,
}) => (
  <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
    <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-slate-200">
        <h3 className="text-base font-semibold text-slate-900">
          Install {brandLabel} (Mobile &amp; Desktop Offline App)
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close install instructions"
          className="p-1 text-slate-400 hover:text-slate-700"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="text-xs text-slate-600 space-y-2.5 leading-relaxed">
        {isIOS ? (
          <>
            <p className="font-semibold text-slate-900">iPhone / iPad (Safari):</p>
            <p>1. Open this link in <strong>Safari</strong> on your iPhone or iPad.</p>
            <p>2. Tap the <strong>Share</strong> button in the Safari toolbar.</p>
            <p>3. Scroll down and tap <strong>Add to Home Screen</strong>, then confirm.</p>
          </>
        ) : (
          <>
            <p>
              <strong>Android Mobile:</strong> Open in Chrome, tap menu (⋮) &rarr;{' '}
              <strong>Install App</strong> or <strong>Add to Home screen</strong>.
            </p>
            <p>
              <strong>iPhone / iPad (Safari):</strong> Tap <strong>Share</strong> &rarr;{' '}
              <strong>Add to Home Screen</strong>.
            </p>
            <p>
              <strong>Windows / Mac Desktop:</strong> Click the{' '}
              <strong>Install {brandLabel}</strong> icon in Chrome or Edge address bar (top-right).
            </p>
            <p>
              Once installed, invoices, sales orders, stock updates, recoveries, and reports work{' '}
              <strong>offline</strong> and auto-sync to the cloud when internet returns.
            </p>
          </>
        )}
      </div>
      {onSaveOffline && (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
          <button
            type="button"
            onClick={onSaveOffline}
            disabled={caching}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{caching ? 'Caching Offline Data...' : 'Save App Data for Offline Mode Now'}</span>
          </button>
          {cachedMsg && (
            <p className="text-[11px] font-medium text-emerald-700 text-center">{cachedMsg}</p>
          )}
        </div>
      )}
      <button
        type="button"
        onClick={onClose}
        className="w-full py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
      >
        Got It
      </button>
    </div>
  </div>
);

interface OfflineIndicatorProps {
  onSyncNow?: () => Promise<void> | void;
  syncing?: boolean;
  syncError?: string | null;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  onSyncNow,
  syncing: externalSyncing = false,
  syncError = null,
}) => {
  const isOnline = useOnlineStatus();
  const [pendingCount, setPendingCount] = useState(0);
  const [localSyncing, setLocalSyncing] = useState(false);

  const isSyncing = externalSyncing || localSyncing;

  useEffect(() => {
    let active = true;
    const refresh = () => {
      getOfflineQueue().then((items) => {
        if (active) setPendingCount(items.length);
      });
    };
    refresh();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, []);

  if (isOnline && pendingCount === 0 && !isSyncing && !syncError) return null;

  const handleSync = async () => {
    if (!onSyncNow || isSyncing) return;
    setLocalSyncing(true);
    try {
      await onSyncNow();
    } finally {
      setLocalSyncing(false);
    }
  };

  if (!isOnline) {
    return (
      <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-medium text-white shadow-md">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>
          Offline Mode · Cached Data Active
          {pendingCount > 0 ? ` (${pendingCount} pending)` : ''}
        </span>
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 left-4 z-50 flex flex-wrap items-center gap-2.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white shadow-md max-w-[calc(100vw-2rem)]">
      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
      <span>
        {isSyncing
          ? `Syncing ${pendingCount > 0 ? `${pendingCount} offline record(s)` : 'cloud workspace'}...`
          : syncError
          ? syncError
          : `${pendingCount} offline record(s) ready to sync`}
      </span>
      {onSyncNow && (
        <button
          type="button"
          onClick={() => void handleSync()}
          disabled={isSyncing}
          className="px-2.5 py-0.5 bg-white text-blue-800 font-semibold rounded text-[11px] hover:bg-blue-50 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {isSyncing ? 'Syncing...' : 'Sync Now'}
        </button>
      )}
    </div>
  );
};
