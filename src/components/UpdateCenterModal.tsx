import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  CheckCircle2,
  DatabaseBackup,
  History,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { UpdateManagerState, updateManager } from '../lib/updateManager';

interface UpdateCenterModalProps {
  open: boolean;
  onClose: () => void;
  updateState: UpdateManagerState;
  softwareName: string;
  companyName: string;
  onRestoreCheckpoint?: (snapshotId: string) => Promise<void>;
  onOpenBackupCenter?: () => void;
}

const STATUS_LABEL: Record<UpdateManagerState['status'], { label: string; color: string }> = {
  idle: { label: 'Verified', color: 'bg-slate-100 text-slate-800 border-slate-200' },
  checking: { label: 'Checking...', color: 'bg-blue-50 text-blue-800 border-blue-200' },
  up_to_date: { label: 'Up to Date', color: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  available: { label: 'Update Available', color: 'bg-blue-50 text-blue-800 border-blue-200' },
  downloading: { label: 'Downloading...', color: 'bg-blue-50 text-blue-800 border-blue-200' },
  ready_to_apply: { label: 'Ready to Apply', color: 'bg-blue-50 text-blue-900 border-blue-300' },
  waiting_unsaved: { label: 'Waiting for Unsaved Work', color: 'bg-amber-50 text-amber-900 border-amber-300' },
  backing_up: { label: 'Backing Up Data...', color: 'bg-indigo-50 text-indigo-900 border-indigo-200' },
  applying: { label: 'Applying Update...', color: 'bg-indigo-50 text-indigo-900 border-indigo-200' },
  offline: { label: 'Offline Mode', color: 'bg-amber-50 text-amber-800 border-amber-200' },
  error: { label: 'Check Failed', color: 'bg-red-50 text-red-800 border-red-200' },
};

export const UpdateCenterModal: React.FC<UpdateCenterModalProps> = ({
  open,
  onClose,
  updateState,
  softwareName,
  companyName,
  onRestoreCheckpoint,
  onOpenBackupCenter,
}) => {
  const [restoring, setRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  if (!open) return null;

  const badge = STATUS_LABEL[updateState.status];
  const isBusy =
    updateState.status === 'checking' ||
    updateState.status === 'downloading' ||
    updateState.status === 'backing_up' ||
    updateState.status === 'applying';

  const hasDirty = updateState.unsavedScopes.length > 0;
  const checkpoint = updateState.previousCheckpoint;

  const handleRestore = async () => {
    if (!checkpoint?.snapshotId || !onRestoreCheckpoint || restoring) return;
    setRestoring(true);
    setRestoreMsg(null);
    try {
      await onRestoreCheckpoint(checkpoint.snapshotId);
      setRestoreMsg(`Restored pre-update checkpoint (${checkpoint.totalRecords.toLocaleString()} records).`);
    } catch {
      setRestoreMsg('Could not restore snapshot automatically. Open Backup Center to select a file.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              Software Version &amp; Safe Update Manager
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {softwareName} · {companyName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update manager"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Installed vs Latest Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Installed Version
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 font-mono">
                {updateState.currentRevision}
              </div>
              <div className="mt-1 text-xs text-slate-600 font-mono">
                Build #{updateState.currentBuildNumber} · {updateState.currentBuildDate}
              </div>
            </div>

            <div className="p-4 rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Latest Available
                </span>
                <span className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${badge.color}`}>
                  {badge.label}
                </span>
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 font-mono">
                {updateState.latestRevision}
              </div>
              <div className="mt-1 text-xs text-slate-600 font-mono">
                Build #{updateState.latestBuildNumber} · {updateState.latestBuildDate}
              </div>
            </div>
          </div>

          {/* Progress & Status Bar */}
          <div className="p-4 rounded-lg border border-slate-200 bg-white space-y-2.5">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-semibold text-slate-800 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{updateState.statusMessage}</span>
              </span>
              {updateState.lastCheckedAt && (
                <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                  Checked {new Date(updateState.lastCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            {(isBusy || updateState.progressPct > 0) && (
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-900 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(8, updateState.progressPct))}%` }}
                />
              </div>
            )}
          </div>

          {/* Unsaved Work Protection Banner */}
          {hasDirty && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Unsaved Data Entry Protection Active</div>
                <div className="text-amber-900 mt-0.5">
                  Active edits detected in: <strong>{updateState.unsavedScopes.join(', ')}</strong>. Automatic updates are paused and will never overwrite or reload your current form.
                </div>
              </div>
            </div>
          )}

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void updateManager.checkForUpdates(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${updateState.status === 'checking' ? 'animate-spin' : ''}`} />
              <span>Check for Updates</span>
            </button>

            {updateState.updateAvailable && updateState.isNativeApk && updateState.hasServerUpdate ? (
              <div className="w-full p-3.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-950 space-y-1">
                <div className="font-semibold">Bundled Android APK Update Required</div>
                <p className="text-blue-900">
                  Is phone mein installed APK <strong>{updateState.currentRevision} (Build #{updateState.currentBuildNumber})</strong> hai, jabke live server par <strong>{updateState.latestRevision} (Build #{updateState.latestBuildNumber})</strong> maujood hai. Offline APK ke andar naye features laane ke liye latest APK build install karein (GitHub Actions / Releases se).
                </p>
              </div>
            ) : updateState.updateAvailable ? (
              <button
                type="button"
                disabled={isBusy || hasDirty}
                onClick={() => void updateManager.applyUpdateSafely(false)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Backup &amp; Apply Update</span>
              </button>
            ) : null}

            {onOpenBackupCenter && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBackupCenter();
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg ml-auto"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>Open Backup Vault</span>
              </button>
            )}
          </div>

          {/* Pre-Update Rollback Checkpoint */}
          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <RotateCcw className="w-3.5 h-3.5 text-slate-600" />
                <span>Rollback &amp; Pre-Update Data Protection</span>
              </div>
              {checkpoint?.snapshotId && onRestoreCheckpoint && (
                <button
                  type="button"
                  disabled={restoring}
                  onClick={handleRestore}
                  className="px-3 py-1.5 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md disabled:opacity-50"
                >
                  {restoring ? 'Restoring...' : 'Restore Pre-Update Snapshot'}
                </button>
              )}
            </div>
            {checkpoint ? (
              <p className="text-xs text-slate-600">
                Last pre-update checkpoint: <strong>{checkpoint.revision}</strong> (Build #{checkpoint.buildNumber}) saved on{' '}
                {new Date(checkpoint.savedAt).toLocaleString()} with{' '}
                <strong>{checkpoint.totalRecords.toLocaleString()}</strong> protected records.
              </p>
            ) : (
              <p className="text-xs text-slate-500">
                An automatic database backup &amp; rollback checkpoint is created in IndexedDB and local server storage before any software update is applied. User records are never overwritten during updates.
              </p>
            )}
            {restoreMsg && (
              <p className="text-xs font-medium text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{restoreMsg}</span>
              </p>
            )}
          </div>

          {/* Version History & Release Notes */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <History className="w-3.5 h-3.5 text-slate-600" />
              <span>Version History &amp; Release Notes</span>
            </div>
            <div className="space-y-2.5">
              {updateState.history.map((entry) => (
                <div
                  key={`${entry.version}-${entry.buildNumber}`}
                  className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900 font-mono">
                      {entry.revision} · Build #{entry.buildNumber}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {entry.buildDate} · {entry.channel.toUpperCase()}
                    </div>
                  </div>
                  <div className="text-xs font-medium text-slate-700">{entry.summary}</div>
                  <ul className="list-disc list-inside text-[11px] text-slate-600 space-y-0.5">
                    {entry.notes.map((n, idx) => (
                      <li key={idx}>{n}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
