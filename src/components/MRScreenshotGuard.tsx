import React, { useEffect, useState } from 'react';
import { EyeOff, ShieldAlert } from 'lucide-react';

interface MRScreenshotGuardProps {
  active: boolean;
  userLabel: string;
  brandName: string;
  children: React.ReactNode;
}

export const MRScreenshotGuard: React.FC<MRScreenshotGuardProps> = ({
  active,
  userLabel,
  brandName,
  children,
}) => {
  const [privacyShield, setPrivacyShield] = useState(false);
  const [captureWarning, setCaptureWarning] = useState('');
  const [stamp, setStamp] = useState(() => new Date().toLocaleTimeString());

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      setStamp(new Date().toLocaleTimeString());
    }, 30000);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!active) {
      setPrivacyShield(false);
      setCaptureWarning('');
      return;
    }

    const triggerCaptureShield = (reason: string) => {
      setPrivacyShield(true);
      setCaptureWarning(reason);
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText('').catch(() => {});
        }
      } catch {
        // Ignore clipboard errors
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        setPrivacyShield(true);
      }
    };

    const handleBlur = () => {
      setPrivacyShield(true);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      const isPrintScreen = e.key === 'PrintScreen' || e.keyCode === 44;
      const isScreenCombo =
        isPrintScreen ||
        (ctrlOrMeta && (key === 'p' || key === 's' || key === 'u')) ||
        (ctrlOrMeta && e.shiftKey && (key === 's' || key === 'i' || key === 'j' || key === 'c')) ||
        e.key === 'F12';

      if (isScreenCombo) {
        e.preventDefault();
        e.stopPropagation();
        triggerCaptureShield('Screen capture, printing, and saving are restricted for MR accounts.');
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen' || e.keyCode === 44) {
        triggerCaptureShield('Screenshot key detected — screen hidden for security.');
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleCopyOrCut = (e: ClipboardEvent) => {
      e.preventDefault();
      setCaptureWarning('Copying company data is disabled on MR accounts.');
    };

    const handleDragStart = (e: DragEvent) => {
      e.preventDefault();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('copy', handleCopyOrCut, true);
    document.addEventListener('cut', handleCopyOrCut, true);
    document.addEventListener('dragstart', handleDragStart, true);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('copy', handleCopyOrCut, true);
      document.removeEventListener('cut', handleCopyOrCut, true);
      document.removeEventListener('dragstart', handleDragStart, true);
    };
  }, [active]);

  if (!active) {
    return <>{children}</>;
  }

  const watermarkText = `${brandName} · ${userLabel} · ${stamp}`;

  return (
    <div className="relative select-none [&_*]:select-none mr-protected-shell">
      <style>{`
        @media print {
          .mr-protected-shell, body { display: none !important; visibility: hidden !important; }
        }
      `}</style>

      {/* Subtle diagonal anti-leak watermark overlay */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-30 overflow-hidden opacity-[0.045]"
      >
        <div className="grid grid-cols-2 gap-16 -rotate-24 scale-125 py-10">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div
              key={idx}
              className="text-xs font-mono font-bold tracking-wider text-slate-900 whitespace-nowrap"
            >
              {watermarkText}
            </div>
          ))}
        </div>
      </div>

      {/* Protected App Content */}
      <div className={privacyShield ? 'blur-2xl pointer-events-none transition-all duration-150' : ''}>
        {children}
      </div>

      {/* Warning Toast when copy/print blocked */}
      {captureWarning && !privacyShield && (
        <div className="fixed bottom-4 right-4 z-50 max-w-xs bg-red-900 text-white text-xs px-3.5 py-2.5 rounded-xl shadow-lg flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-red-200" />
          <span className="flex-1">{captureWarning}</span>
          <button
            type="button"
            onClick={() => setCaptureWarning('')}
            className="text-red-200 hover:text-white font-semibold"
          >
            OK
          </button>
        </div>
      )}

      {/* Privacy / App-Switcher Shield */}
      {privacyShield && (
        <div className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-xl flex items-center justify-center p-6">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-700 mx-auto flex items-center justify-center">
              <EyeOff className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">Protected Field View</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {captureWarning ||
                  'Screen preview was hidden when switching apps or capturing to protect confidential sales data.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPrivacyShield(false);
                setCaptureWarning('');
              }}
              className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl transition-colors"
            >
              Resume Work
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
