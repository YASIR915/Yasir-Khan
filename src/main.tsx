import {createRoot} from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { updateManager } from './lib/updateManager';

// Two-Tier Google Maps Quota Handling (Demo GHP Key)
declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

window.gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

// Clear one-shot recovery flag once the bundle boots cleanly
try {
  sessionStorage.removeItem('atlas_sw_recovered');
} catch {
  // ignore storage access issues
}

// Recover cleanly if a lazy/preloaded chunk is superseded after a new deployment
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  if (!updateManager.hasActiveUnsavedWork().dirty) {
    void updateManager.applyUpdateSafely(false);
  }
});

const isNativeCapacitorApp =
  typeof window !== 'undefined' &&
  Boolean(
    (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
  );

// In dev preview, clear any previously registered dev-dist SW so new features appear immediately.
// In production, register PWA Service Worker with safe prompt-based update control.
// Skipped inside native Capacitor APK WebViews where assets are already bundled locally.
if ('serviceWorker' in navigator && !isNativeCapacitorApp) {
  if (import.meta.env.DEV) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => {
        void r.unregister();
      });
    }).catch(() => {});
    if ('caches' in window) {
      caches.keys().then((keys) => {
        keys.filter((k) => k.startsWith('workbox-')).forEach((k) => {
          void caches.delete(k);
        });
      }).catch(() => {});
    }
  } else {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        updateManager.notifySwNeedRefresh(updateSW);
      },
      onOfflineReady() {
        updateManager.notifySwOfflineReady();
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        updateManager.setSwRegistration(registration);
        const checkSwUpdate = () => {
          if (navigator.onLine) {
            void registration.update().catch(() => {});
          }
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkSwUpdate();
          }
        });
        window.addEventListener('online', checkSwUpdate);
        window.setInterval(checkSwUpdate, 10 * 60 * 1000);
      },
    });
  }
}

// Start non-destructive background version checks
updateManager.startAutoChecks();

createRoot(document.getElementById('root')!).render(<App />);

