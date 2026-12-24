import React, { useEffect, useState } from 'react';
import {
  Clock,
  Database,
  Download,
  FileSpreadsheet,
  HardDrive,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BackupPreferences,
  ErpBackupBundle,
  ErpBackupDataset,
  StoredBackupSnapshot,
  buildBackupBundle,
  clearBackupVault,
  deleteBackupSnapshot,
  downloadBackupExcel,
  downloadBackupJson,
  listBackupSnapshots,
  parseBackupJsonFile,
  saveBackupSnapshotToVault,
} from '../../lib/backupService';
import {
  OFFLINE_QUEUE_EVENT,
  OfflineOutboxAction,
  SyncHealthInfo,
  clearSyncConflicts,
  getOfflineQueue,
  getSyncHealth,
} from '../../lib/offlineQueue';
import { getOrCreateDeviceCode } from '../../lib/multiUserSafetyEngine';
import {
  ServerBackupInfo,
  deleteServerBackupFile,
  downloadServerBackupJson,
  listServerBackups,
  saveBackupToServer,
} from '../../lib/serverAuthClient';
import { UserRole } from '../../types/erp';

interface BackupCenterViewProps {
  role: UserRole;
  actorName: string;
  dataset: ErpBackupDataset;
  preferences: BackupPreferences;
  nextAutoBackupAt: number | null;
  lastSyncedAt?: string | null;
  onSyncNow?: () => Promise<void>;
  onUpdatePreferences: (next: BackupPreferences) => void;
  onManualVaultSaved: (snapshotTimeIso: string) => void;
  onLoadOfflineBundle?: (bundle: ErpBackupBundle) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function BackupCenterView({
  role,
  actorName,
  dataset,
  preferences,
  nextAutoBackupAt,
  lastSyncedAt,
  onSyncNow,
  onUpdatePreferences,
  onManualVaultSaved,
  onLoadOfflineBundle,
}: BackupCenterViewProps) {
  const [snapshots, setSnapshots] = useState<StoredBackupSnapshot[]>([]);
  const [serverBackups, setServerBackups] = useState<ServerBackupInfo[]>([]);
  const [outboxItems, setOutboxItems] = useState<OfflineOutboxAction[]>([]);
  const [syncHealth, setSyncHealth] = useState<SyncHealthInfo>(() => getSyncHealth());
  const [loading, setLoading] = useState(true);
  const [loadingServer, setLoadingServer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [inspectedBundle, setInspectedBundle] = useState<ErpBackupBundle | null>(null);
  const [remainingText, setRemainingText] = useState('30:00');

  const refreshAllBackups = async () => {
    setLoading(true);
    setLoadingServer(true);
    const [vaultList, srvList, queueList] = await Promise.all([
      listBackupSnapshots(),
      listServerBackups(),
      getOfflineQueue(),
    ]);
    setSnapshots(vaultList);
    setServerBackups(srvList);
    setOutboxItems(queueList);
    setSyncHealth(getSyncHealth());
    setLoading(false);
    setLoadingServer(false);
  };

  useEffect(() => {
    void refreshAllBackups();
  }, [preferences.lastBackupAt]);

  useEffect(() => {
    const onQueue = () => {
      void getOfflineQueue().then(setOutboxItems);
      setSyncHealth(getSyncHealth());
    };
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueue);
    return () => window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueue);
  }, []);

  useEffect(() => {
    const tick = () => {
      if (!preferences.autoVault15m || !nextAutoBackupAt) {
        setRemainingText('Paused');
        return;
      }
      const diffMs = Math.max(0, nextAutoBackupAt - Date.now());
      const mins = Math.floor(diffMs / 60000);
      const secs = Math.floor((diffMs % 60000) / 1000);
      setRemainingText(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [preferences.autoVault15m, nextAutoBackupAt]);

  const handleSaveSnapshotNow = async (alsoDownloadJson: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      const bundle = buildBackupBundle(dataset, actorName, 'manual');
      const [savedVault, savedSrv] = await Promise.all([
        saveBackupSnapshotToVault(bundle),
        saveBackupToServer(bundle),
      ]);
      if (alsoDownloadJson) {
        downloadBackupJson(bundle);
      }
      if (savedVault) {
        onManualVaultSaved(savedVault.createdAt);
      }
      await refreshAllBackups();
      setFeedback({
        kind: 'success',
        text: alsoDownloadJson
          ? `Full backup (${bundle.totalRecords} records) saved to local server${savedSrv ? ` (${savedSrv.fileName})` : ''}, browser vault, and downloaded.`
          : `Backup (${bundle.totalRecords} records) saved to Local Server (.data/backups) & Browser Vault.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to create backup.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadExcelNow = () => {
    const bundle = buildBackupBundle(dataset, actorName, 'manual');
    downloadBackupExcel(bundle);
    setFeedback({
      kind: 'success',
      text: `Multi-sheet Excel backup downloaded (${bundle.totalRecords} records across 15 ERP sheets).`,
    });
  };

  const handleInspectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const parsed = await parseBackupJsonFile(file);
      setInspectedBundle(parsed);
      setFeedback({
        kind: 'success',
        text: `Loaded backup file from ${formatDateTime(parsed.createdAt)} (${parsed.totalRecords} records). You can export it to Excel below.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not read backup JSON file.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const liveBundle = buildBackupBundle(dataset, actorName, 'manual');

  return (
    <div className="space-y-6">
      {/* Header & Instant Downloads */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-blue-700" />
            <h2 className="text-base font-semibold text-slate-900">
              30-Minute Auto-Backup &amp; Local Server Save
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            While software is working, an automatic backup is saved every <strong>30 minutes</strong> onto the local server disk (<span className="font-mono">.data/backups/</span>) and browser vault.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveSnapshotNow(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>Save &amp; Download Full JSON</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleDownloadExcelNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-green-800 bg-green-50 hover:bg-green-100 border border-green-200 rounded-lg disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Download Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSaveSnapshotNow(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Backup to Server Now</span>
          </button>
        </div>
      </section>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* 30-Minute Scheduler Settings & Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="text-xs text-slate-500">Next 30-Min Server Auto-Backup</div>
          <div className="flex items-center gap-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            <Clock className="w-5 h-5 text-blue-700" />
            <span>{remainingText}</span>
          </div>
          <div className="text-xs text-slate-500">
            Last Saved: <span className="font-mono text-slate-700">{formatDateTime(preferences.lastBackupAt)}</span>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="text-xs text-slate-500">Live ERP Dataset Coverage</div>
          <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {liveBundle.totalRecords.toLocaleString()} <span className="text-xs font-normal text-slate-500">records</span>
          </div>
          <div className="text-xs text-slate-500">
            Sales ({dataset.distributionSales.length}) · Stock ({dataset.stockBatches.length}) · CashBook ({dataset.cashBookEntries.length}) · Attendance ({dataset.attendanceLogs.length})
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-800">30-Minute Automation Switches</div>
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.autoVault15m}
              onChange={(e) =>
                onUpdatePreferences({ ...preferences, autoVault15m: e.target.checked })
              }
              className="mt-0.5"
            />
            <span>
              <strong>Auto-Backup Every 30 Min to Local Server &amp; Vault</strong> (while software is working)
            </span>
          </label>
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.autoDownload15m}
              onChange={(e) =>
                onUpdatePreferences({ ...preferences, autoDownload15m: e.target.checked })
              }
              className="mt-0.5"
            />
            <span>
              <strong>Also Auto-Download JSON to Browser Every 30 Min</strong>
            </span>
          </label>
        </section>
      </div>

      {/* Synchronization & Conflict Safety Status */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Offline Sync Queue &amp; Conflict Protection</span>
            </div>
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Terminal ID: <strong className="font-mono text-slate-900">{getOrCreateDeviceCode()}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Pending Local Records: <strong className="font-mono text-slate-900">{outboxItems.length}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Last Cloud Sync:{' '}
                <strong className="font-mono text-slate-900">
                  {formatDateTime(syncHealth.lastSyncedAt || lastSyncedAt || undefined)}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Duplicates Prevented: <strong className="font-mono text-slate-900">{syncHealth.duplicatesPrevented}</strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Conflict Merges: <strong className="font-mono text-slate-900">{syncHealth.conflicts.length}</strong>
              </span>
            </div>
          </div>
          {onSyncNow && (
            <button
              type="button"
              disabled={syncing || outboxItems.length === 0}
              onClick={async () => {
                setSyncing(true);
                try {
                  await onSyncNow();
                  await refreshAllBackups();
                } finally {
                  setSyncing(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-40 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing...' : `Sync Queued Records (${outboxItems.length})`}</span>
            </button>
          )}
        </div>

        {syncHealth.conflicts.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70">
            <div className="px-4 py-2.5 flex items-center justify-between gap-3 border-b border-slate-200/80">
              <div className="text-xs font-semibold text-slate-800">
                Recent Offline Renumbering &amp; Conflict Merge Log ({syncHealth.conflicts.length})
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = clearSyncConflicts();
                  setSyncHealth(next);
                }}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
              >
                Clear Log
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="text-slate-500 border-b border-slate-200/70">
                    <th className="py-2 px-4 font-medium">Event</th>
                    <th className="py-2 px-4 font-medium">Safe Resolution</th>
                    <th className="py-2 px-4 font-medium text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60">
                  {syncHealth.conflicts.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 px-4 font-medium text-slate-900 whitespace-nowrap">{c.label}</td>
                      <td className="py-2 px-4 text-slate-700 font-mono text-[11px]">{c.resolution}</td>
                      <td className="py-2 px-4 text-slate-500 text-right font-mono whitespace-nowrap">
                        {formatDateTime(c.detectedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Local Server Disk Backups Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-emerald-700" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Local Server Disk Backups ({serverBackups.length})
              </h3>
              <p className="text-xs text-slate-500">
                Saved directly in <span className="font-mono">.data/backups/</span> on your local ERP server every 30 minutes (up to 48 latest files kept).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshAllBackups()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg self-start"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh List</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4 font-medium">File Name</th>
                <th className="py-2.5 px-4 font-medium">Saved At</th>
                <th className="py-2.5 px-4 font-medium">Trigger</th>
                <th className="py-2.5 px-4 font-medium">Saved By</th>
                <th className="py-2.5 px-4 font-medium text-right">Records</th>
                <th className="py-2.5 px-4 font-medium text-right">Size</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loadingServer ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Loading local server backups...
                  </td>
                </tr>
              ) : serverBackups.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No server backup files saved yet. Click <strong>Backup to Server Now</strong> or wait for the 30-minute auto-backup.
                  </td>
                </tr>
              ) : (
                serverBackups.map((srv) => (
                  <tr key={srv.fileName} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-900">
                      <span className="inline-flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5 text-emerald-600" />
                        {srv.fileName}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">
                      {formatDateTime(srv.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-700">
                      {srv.trigger === 'manual'
                        ? 'Manual'
                        : srv.trigger === 'pre_update'
                        ? 'Pre-Update Checkpoint'
                        : 'Auto (30 Min)'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{srv.createdBy}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {srv.totalRecords.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {formatBytes(srv.sizeBytes)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadServerBackupJson(srv.fileName);
                            } catch (err) {
                              setFeedback({
                                kind: 'error',
                                text: err instanceof Error ? err.message : 'Download failed.',
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded"
                        >
                          <Download className="w-3 h-3" />
                          <span>JSON</span>
                        </button>
                        {role === 'admin' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteServerBackupFile(srv.fileName);
                              await refreshAllBackups();
                            }}
                            className="p-1 text-slate-400 hover:text-red-700"
                            aria-label="Delete server backup"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Saved Browser Vault Snapshots Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Browser Offline Vault Snapshots ({snapshots.length})
            </h3>
            <p className="text-xs text-slate-500">
              Automatic 30-minute snapshots &amp; manual saves cached locally in browser IndexedDB for offline recovery.
            </p>
          </div>
          {snapshots.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                await clearBackupVault();
                await refreshAllBackups();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-lg self-start"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Browser Vault</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Saved At</th>
                <th className="py-2.5 px-4 font-medium">Trigger</th>
                <th className="py-2.5 px-4 font-medium">Saved By</th>
                <th className="py-2.5 px-4 font-medium text-right">Records</th>
                <th className="py-2.5 px-4 font-medium text-right">File Size</th>
                <th className="py-2.5 px-4 font-medium text-right">Download / Delete</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Loading local backup snapshots...
                  </td>
                </tr>
              ) : snapshots.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No browser snapshots saved yet. Click <strong>Backup to Server Now</strong> or wait for the 30-minute auto-backup cycle.
                  </td>
                </tr>
              ) : (
                snapshots.map((snap) => (
                  <tr key={snap.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-900">
                      {formatDateTime(snap.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-700">
                      {snap.trigger === 'auto_30m'
                        ? 'Auto (30 Min)'
                        : snap.trigger === 'auto_15m'
                        ? 'Auto (Legacy)'
                        : snap.trigger === 'pre_update'
                        ? 'Pre-Update Checkpoint'
                        : 'Manual'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{snap.createdBy}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {snap.totalRecords.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {formatBytes(snap.sizeBytes)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {onLoadOfflineBundle && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await onLoadOfflineBundle(snap.bundle);
                                setFeedback({
                                  kind: 'success',
                                  text: `Restored ${snap.totalRecords.toLocaleString()} records from snapshot (${formatDateTime(snap.createdAt)}).`,
                                });
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadBackupJson(snap.bundle)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded"
                        >
                          <Download className="w-3 h-3" />
                          <span>JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadBackupExcel(snap.bundle)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-green-800 bg-green-50 border border-green-200 hover:bg-green-100 rounded"
                        >
                          <FileSpreadsheet className="w-3 h-3" />
                          <span>Excel</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteBackupSnapshot(snap.id);
                            await refreshAllBackups();
                          }}
                          className="p-1 text-slate-400 hover:text-red-700"
                          aria-label="Delete snapshot"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Inspect / Convert Old JSON Backup to Excel */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Inspect Any Downloaded Backup File
            </h3>
            <p className="text-xs text-slate-500">
              Select any previously downloaded <span className="font-mono">.json</span> backup file to verify its record counts or convert it to an Excel workbook.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Open Backup JSON</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleInspectFile}
              className="hidden"
            />
          </label>
        </div>

        {inspectedBundle && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="font-semibold text-slate-900">
                {inspectedBundle.companyName} · Saved {formatDateTime(inspectedBundle.createdAt)}
              </div>
              <div className="text-slate-600 font-mono">
                Sales: {inspectedBundle.data.distributionSales.length} · Stock: {inspectedBundle.data.stockBatches.length} · Investments: {inspectedBundle.data.investments.length} · CashBook: {inspectedBundle.data.cashBookEntries.length} · MRs: {inspectedBundle.data.salesReps.length} · Attendance: {inspectedBundle.data.attendanceLogs.length}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onLoadOfflineBundle && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onLoadOfflineBundle(inspectedBundle);
                      setFeedback({
                        kind: 'success',
                        text: `Loaded ${inspectedBundle.totalRecords} records into this device's offline workspace cache.`,
                      });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>Load for Offline Work</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => downloadBackupExcel(inspectedBundle)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-green-800 bg-white border border-green-300 rounded-lg hover:bg-green-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Export Inspected File to Excel</span>
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

