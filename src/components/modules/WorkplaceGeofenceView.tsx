import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Crosshair,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Fingerprint,
  LogIn,
  LogOut,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Store,
  Trash2,
  Warehouse,
  XCircle,
} from 'lucide-react';
import type { UserRole } from '../../types/erp';
import {
  createWorkplaceGeofence,
  deleteWorkplaceGeofence,
  fetchWorkplaceGeofenceData,
  reviewWorkplaceAttendance,
  submitWorkplaceCheckIn,
  submitWorkplaceCheckOut,
  updateWorkplaceGeofence,
} from '../../lib/serverAuthClient';
import { captureCurrentPosition, verifyDeviceFingerprint } from '../../lib/biometricAttendance';
import { exportRowsToExcel, exportRowsToPdf } from '../../lib/erpExtensionsStore';
import {
  evaluateWorkplaceGeofence,
  formatDistanceLabel,
  formatDurationMinutes,
  summarizeWorkplaceAttendance,
  type GeofenceEvaluationResult,
  type WorkplaceAttendanceRecord,
  type WorkplaceAttendanceStatus,
  type WorkplaceGeofenceZone,
  type WorkplaceZoneType,
} from '../../lib/workplaceGeofenceEngine';
import {
  buildFieldScopeKey,
  formatCachedTime,
  isLikelyOfflineError,
  loadCachedSnapshot,
  saveCachedSnapshot,
} from '../../lib/offlineFieldCache';

interface WorkplaceGeofenceViewProps {
  role: UserRole;
  actorUid: string;
  actorName: string;
  actorEmail?: string;
  companyName: string;
}

const CACHE_PREFIX = 'alharram_workplace_geofence_v1:';

const ZONE_TYPE_META: Record<
  WorkplaceZoneType,
  { label: string; badgeClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  office: {
    label: 'Office',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    Icon: Building2,
  },
  store: {
    label: 'Store',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Icon: Store,
  },
  warehouse: {
    label: 'Warehouse',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    Icon: Warehouse,
  },
};

const STATUS_META: Record<
  WorkplaceAttendanceStatus,
  { label: string; className: string }
> = {
  present: {
    label: 'Hazir (On Time)',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  late: {
    label: 'Hazir (Late)',
    className: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  outside_fence: {
    label: 'Outside Fence',
    className: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  excused: {
    label: 'Approved / Excused',
    className: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
};

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nowTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export const WorkplaceGeofenceView: React.FC<WorkplaceGeofenceViewProps> = ({
  role,
  actorUid,
  actorName,
  actorEmail = '',
  companyName,
}) => {
  const isAdminOrMgr = role === 'admin' || role === 'manager';
  const today = todayIso();
  const cacheKey = `${CACHE_PREFIX}${buildFieldScopeKey({ role, actorName: actorUid })}`;

  const [zones, setZones] = useState<WorkplaceGeofenceZone[]>([]);
  const [records, setRecords] = useState<WorkplaceAttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOfflineView, setIsOfflineView] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Check-in / out state
  const [selectedZoneId, setSelectedZoneId] = useState<string>('');
  const [useFingerprint, setUseFingerprint] = useState<boolean>(true);
  const [punchNotes, setPunchNotes] = useState('');
  const [punchBusy, setPunchBusy] = useState(false);
  const [livePreview, setLivePreview] = useState<{
    lat: number;
    lng: number;
    accuracyMeters: number;
    evaluation: GeofenceEvaluationResult;
    checkedAt: string;
  } | null>(null);

  // Admin zone form state
  const [showZoneForm, setShowZoneForm] = useState(false);
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [zoneName, setZoneName] = useState('');
  const [zoneType, setZoneType] = useState<WorkplaceZoneType>('office');
  const [zoneAddress, setZoneAddress] = useState('');
  const [zoneLat, setZoneLat] = useState('');
  const [zoneLng, setZoneLng] = useState('');
  const [zoneRadius, setZoneRadius] = useState('120');
  const [zoneShiftStart, setZoneShiftStart] = useState('09:00');
  const [zoneShiftEnd, setZoneShiftEnd] = useState('17:00');
  const [zoneGrace, setZoneGrace] = useState('15');
  const [zoneSaving, setZoneSaving] = useState(false);

  // Register filters
  const [filterFrom, setFilterFrom] = useState(today);
  const [filterTo, setFilterTo] = useState(today);
  const [filterZoneId, setFilterZoneId] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState<'ALL' | WorkplaceAttendanceStatus>('ALL');
  const [search, setSearch] = useState('');

  // Admin review state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  const showToast = useCallback((kind: 'ok' | 'err', msg: string) => {
    setFeedback({ kind, msg });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.msg === msg ? null : curr));
    }, 6000);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await fetchWorkplaceGeofenceData();
      const nowIso = new Date().toISOString();
      setZones(payload.zones);
      setRecords(payload.records);
      setIsOfflineView(false);
      setCachedAt(nowIso);
      saveCachedSnapshot(cacheKey, payload, undefined, nowIso);
    } catch (err) {
      const cached = loadCachedSnapshot<{
        zones: WorkplaceGeofenceZone[];
        records: WorkplaceAttendanceRecord[];
      }>(cacheKey);
      if (cached && isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        setZones(cached.data.zones);
        setRecords(cached.data.records);
        setIsOfflineView(true);
        setCachedAt(cached.cachedAt);
        showToast('ok', `Offline cache loaded (${formatCachedTime(cached.cachedAt)}).`);
      } else {
        showToast('err', err instanceof Error ? err.message : 'Unable to load geofence attendance.');
      }
    } finally {
      setLoading(false);
    }
  }, [cacheKey, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeZones = useMemo(() => zones.filter((z) => z.active), [zones]);

  const myTodayRecord = useMemo(
    () => records.find((r) => r.uid === actorUid && r.dateKey === today) || null,
    [records, actorUid, today]
  );

  const todaySummary = useMemo(
    () => summarizeWorkplaceAttendance(records, today),
    [records, today]
  );

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (filterFrom && r.dateKey < filterFrom) return false;
      if (filterTo && r.dateKey > filterTo) return false;
      if (filterZoneId !== 'ALL' && r.zoneId !== filterZoneId) return false;
      if (filterStatus !== 'ALL' && r.status !== filterStatus) return false;
      if (!q) return true;
      return `${r.staffName} ${r.department || ''} ${r.zoneName || ''} ${r.notes || ''} ${r.reviewNote || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [records, filterFrom, filterTo, filterZoneId, filterStatus, search]);

  const handlePreviewGps = async () => {
    setPunchBusy(true);
    try {
      const pos = await captureCurrentPosition();
      const evaluation = evaluateWorkplaceGeofence(
        pos.lat,
        pos.lng,
        activeZones,
        selectedZoneId || undefined
      );
      setLivePreview({
        lat: pos.lat,
        lng: pos.lng,
        accuracyMeters: pos.accuracyMeters,
        evaluation,
        checkedAt: nowTimeHHMM(),
      });
      if (activeZones.length === 0) {
        showToast('err', 'Abhi koi Store ya Office geofence save nahi hai.');
      } else if (evaluation.insideFence) {
        showToast(
          'ok',
          `Aap ${evaluation.matchedZone?.name} ke andar hain (${formatDistanceLabel(evaluation.distanceMeters)}). Hazri ready!`
        );
      } else {
        showToast(
          'err',
          `Aap ${evaluation.nearestZone?.name || 'fence'} se bahar hain (${formatDistanceLabel(evaluation.distanceMeters)}).`
        );
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'GPS location capture nahi ho saki.');
    } finally {
      setPunchBusy(false);
    }
  };

  const handleCheckIn = async () => {
    if (activeZones.length === 0) {
      showToast('err', 'Pehle Admin / Manager Store ya Office ki geofence location add karein.');
      return;
    }
    setPunchBusy(true);
    try {
      let authMethod: 'webauthn_fingerprint' | 'gps_verified' = 'gps_verified';
      if (useFingerprint) {
        const bio = await verifyDeviceFingerprint(actorUid, actorEmail, actorName);
        if (!bio.verified) {
          showToast('err', bio.note || 'Fingerprint verification cancel ho gayi.');
          setPunchBusy(false);
          return;
        }
        authMethod = bio.authMethod;
      }

      const pos = await captureCurrentPosition();
      const res = await submitWorkplaceCheckIn({
        lat: pos.lat,
        lng: pos.lng,
        accuracyMeters: pos.accuracyMeters,
        zoneId: selectedZoneId || undefined,
        authMethod,
        notes: punchNotes.trim() || undefined,
        dateKey: today,
        checkInTime: nowTimeHHMM(),
      });
      setLivePreview({
        lat: pos.lat,
        lng: pos.lng,
        accuracyMeters: pos.accuracyMeters,
        evaluation: res.evaluation,
        checkedAt: nowTimeHHMM(),
      });
      setPunchNotes('');
      if (res.alreadyCheckedIn) {
        showToast('ok', `Aaj ki Check-In pehle hi ${res.record.checkInTime} par darj hai.`);
      } else if (res.evaluation.insideFence) {
        showToast(
          'ok',
          `Check-In darj ho gaya (${res.record.zoneName} · ${formatDistanceLabel(res.evaluation.distanceMeters)}). Status: ${STATUS_META[res.record.status].label}.`
        );
      } else {
        showToast(
          'err',
          `Outside Fence Check-In darj hua (${formatDistanceLabel(res.evaluation.distanceMeters)} door ${res.record.zoneName || 'location'} se). Manager approval chahiye.`
        );
      }
      await loadData();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Check-In save nahi ho saka.');
    } finally {
      setPunchBusy(false);
    }
  };

  const handleCheckOut = async () => {
    setPunchBusy(true);
    try {
      const pos = await captureCurrentPosition();
      const res = await submitWorkplaceCheckOut({
        lat: pos.lat,
        lng: pos.lng,
        accuracyMeters: pos.accuracyMeters,
        notes: punchNotes.trim() || undefined,
        dateKey: today,
        checkOutTime: nowTimeHHMM(),
      });
      setLivePreview({
        lat: pos.lat,
        lng: pos.lng,
        accuracyMeters: pos.accuracyMeters,
        evaluation: res.evaluation,
        checkedAt: nowTimeHHMM(),
      });
      setPunchNotes('');
      showToast(
        'ok',
        `Check-Out darj ho gaya (${res.record.checkOutTime} · Total Shift: ${formatDurationMinutes(res.record.totalMinutes)}).`
      );
      await loadData();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Check-Out save nahi ho saka.');
    } finally {
      setPunchBusy(false);
    }
  };

  const resetZoneForm = () => {
    setEditingZoneId(null);
    setZoneName('');
    setZoneType('office');
    setZoneAddress('');
    setZoneLat('');
    setZoneLng('');
    setZoneRadius('120');
    setZoneShiftStart('09:00');
    setZoneShiftEnd('17:00');
    setZoneGrace('15');
    setShowZoneForm(false);
  };

  const openEditZone = (zone: WorkplaceGeofenceZone) => {
    setEditingZoneId(zone.id);
    setZoneName(zone.name);
    setZoneType(zone.zoneType);
    setZoneAddress(zone.address || '');
    setZoneLat(String(zone.lat));
    setZoneLng(String(zone.lng));
    setZoneRadius(String(zone.radiusMeters));
    setZoneShiftStart(zone.shiftStart);
    setZoneShiftEnd(zone.shiftEnd);
    setZoneGrace(String(zone.graceMinutes));
    setShowZoneForm(true);
  };

  const handleUseMyLocationForZone = async () => {
    setZoneSaving(true);
    try {
      const pos = await captureCurrentPosition();
      setZoneLat(pos.lat.toFixed(6));
      setZoneLng(pos.lng.toFixed(6));
      showToast('ok', `Current GPS set (${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} · ±${pos.accuracyMeters}m).`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Current GPS nahi mil saki.');
    } finally {
      setZoneSaving(false);
    }
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    setZoneSaving(true);
    try {
      const payload = {
        name: zoneName.trim(),
        zoneType,
        address: zoneAddress.trim() || undefined,
        lat: Number(zoneLat),
        lng: Number(zoneLng),
        radiusMeters: Number(zoneRadius),
        shiftStart: zoneShiftStart.trim(),
        shiftEnd: zoneShiftEnd.trim(),
        graceMinutes: Number(zoneGrace),
      };
      if (editingZoneId) {
        await updateWorkplaceGeofence(editingZoneId, payload);
        showToast('ok', `${payload.name} geofence update ho gaya.`);
      } else {
        await createWorkplaceGeofence({ ...payload, active: true });
        showToast('ok', `${payload.name} geofence save ho gaya.`);
      }
      resetZoneForm();
      await loadData();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Geofence save nahi ho saka.');
    } finally {
      setZoneSaving(false);
    }
  };

  const handleToggleZoneActive = async (zone: WorkplaceGeofenceZone) => {
    try {
      await updateWorkplaceGeofence(zone.id, { active: !zone.active });
      showToast('ok', `${zone.name} ${zone.active ? 'paused' : 'activated'}.`);
      await loadData();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleDeleteZone = async (zone: WorkplaceGeofenceZone) => {
    try {
      await deleteWorkplaceGeofence(zone.id);
      showToast('ok', `${zone.name} delete kar diya gaya.`);
      await loadData();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleReviewStatus = async (recordId: string, status: WorkplaceAttendanceStatus) => {
    setReviewBusy(true);
    try {
      await reviewWorkplaceAttendance(recordId, { status, reviewNote: reviewNote.trim() || undefined });
      setReviewingId(null);
      setReviewNote('');
      showToast('ok', `Attendance status updated to ${STATUS_META[status].label}.`);
      await loadData();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Review save nahi ho saka.');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleExportExcel = () => {
    const headers = [
      'Date',
      'Staff Name',
      'Role',
      'Zone',
      'Type',
      'Check-In',
      'In Distance',
      'Check-Out',
      'Duration',
      'Status',
      'Notes / Review',
    ];
    const rows = filteredRecords.map((r) => [
      r.dateKey,
      r.staffName,
      r.staffRole,
      r.zoneName || '—',
      r.zoneType || '—',
      r.checkInTime || '—',
      formatDistanceLabel(r.checkInDistanceMeters),
      r.checkOutTime || '—',
      formatDurationMinutes(r.totalMinutes),
      STATUS_META[r.status].label,
      [r.notes, r.reviewNote ? `Review: ${r.reviewNote}` : ''].filter(Boolean).join(' | '),
    ]);
    exportRowsToExcel(
      `store_office_geofence_hazri_${filterFrom}_to_${filterTo}`,
      'Geofence Hazri',
      headers,
      rows
    );
  };

  const handleExportPdf = () => {
    const headers = ['Date', 'Staff', 'Zone', 'In', 'Dist', 'Out', 'Hours', 'Status'];
    const rows = filteredRecords.map((r) => [
      r.dateKey,
      r.staffName,
      r.zoneName || '—',
      r.checkInTime || '—',
      formatDistanceLabel(r.checkInDistanceMeters),
      r.checkOutTime || '—',
      formatDurationMinutes(r.totalMinutes),
      STATUS_META[r.status].label,
    ]);
    exportRowsToPdf(
      `store_office_geofence_hazri_${filterFrom}_to_${filterTo}`,
      `${companyName} — Store & Office Geofence Hazri`,
      `Period: ${filterFrom} to ${filterTo} · Total Records: ${filteredRecords.length}`,
      headers,
      rows
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Store &amp; Office Geofence Hazri (Indoor Staff)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Store, Warehouse aur Office staff jab location ke radius ke <strong>andar</strong> hon to hazri <strong>Hazir</strong> lagegi; bahar se lagane par exact distance ke saath <strong>Outside Fence</strong> alert aayega.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdminOrMgr && (
            <button
              type="button"
              onClick={() => {
                if (showZoneForm) resetZoneForm();
                else setShowZoneForm(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showZoneForm ? 'Close Setup' : 'Add Store / Office Fence'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {isOfflineView && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950">
          Offline Mode Active — Saved locations aur pichli attendance cache ({formatCachedTime(cachedAt)}) dikhai ja rahi hai. Check-In / Out verify karne ke liye internet connect karein.
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          ) : (
            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-700" />
          )}
          <span>{feedback.msg}</span>
        </div>
      )}

      {/* Check-In / Check-Out Action Card */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Mark Today&apos;s Hazri — {actorName}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Date: <span className="font-mono font-semibold text-slate-700">{today}</span>
                {activeZones.length > 0 ? ` · ${activeZones.length} active location(s)` : ' · No location setup yet'}
              </p>
            </div>
            {myTodayRecord && (
              <span
                className={`inline-flex px-2.5 py-1 rounded-md text-xs font-semibold border ${
                  STATUS_META[myTodayRecord.status].className
                }`}
              >
                {STATUS_META[myTodayRecord.status].label}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Location (Auto-Nearest ya Select)
              </label>
              <select
                value={selectedZoneId}
                onChange={(e) => setSelectedZoneId(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">Auto-Detect Nearest Active Location</option>
                {activeZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name} ({ZONE_TYPE_META[z.zoneType].label} · {z.radiusMeters}m · {z.shiftStart})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Note / Reason (Optional)
              </label>
              <input
                type="text"
                value={punchNotes}
                onChange={(e) => setPunchNotes(e.target.value)}
                placeholder="e.g. Store opening / delivery duty..."
                className="w-full min-h-[40px] px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={useFingerprint}
                onChange={(e) => setUseFingerprint(e.target.checked)}
              />
              <Fingerprint className="w-3.5 h-3.5 text-blue-700" />
              <span>Phone Fingerprint Verify (if supported)</span>
            </label>

            <button
              type="button"
              disabled={punchBusy}
              onClick={() => void handlePreviewGps()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg disabled:opacity-50"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Check My GPS Distance</span>
            </button>
          </div>

          {livePreview && (
            <div
              className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                livePreview.evaluation.insideFence
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              <div>
                <div className="font-semibold">
                  {livePreview.evaluation.insideFence
                    ? `Inside Fence: ${livePreview.evaluation.matchedZone?.name}`
                    : `Outside Fence (Nearest: ${livePreview.evaluation.nearestZone?.name || 'None'})`}
                </div>
                <div className="text-[11px] font-mono mt-0.5">
                  Distance: {formatDistanceLabel(livePreview.evaluation.distanceMeters)} · Accuracy: ±{livePreview.accuracyMeters}m · Checked {livePreview.checkedAt}
                </div>
              </div>
              <a
                href={`https://maps.google.com/?q=${livePreview.lat},${livePreview.lng}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold underline"
              >
                <span>Open Pin</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              disabled={punchBusy || activeZones.length === 0 || Boolean(myTodayRecord?.checkInTime)}
              onClick={() => void handleCheckIn()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {myTodayRecord?.checkInTime
                  ? `Checked In (${myTodayRecord.checkInTime})`
                  : 'Mark Check-In (Hazri)'}
              </span>
            </button>
            <button
              type="button"
              disabled={punchBusy}
              onClick={() => void handleCheckOut()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
            >
              <LogOut className="w-4 h-4" />
              <span>
                {myTodayRecord?.checkOutTime
                  ? `Update Check-Out (${myTodayRecord.checkOutTime})`
                  : 'Mark Check-Out (Chutti)'}
              </span>
            </button>
          </div>
        </div>

        {/* Today's Personal Status Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
            <Clock className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">Aaj Ki Shift Detail</h3>
          </div>
          {myTodayRecord ? (
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Location</dt>
                <dd className="font-semibold text-slate-900 text-right">
                  {myTodayRecord.zoneName || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Check-In</dt>
                <dd className="font-mono font-bold text-emerald-800">
                  {myTodayRecord.checkInTime || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Check-In Distance</dt>
                <dd className="font-mono text-slate-800">
                  {formatDistanceLabel(myTodayRecord.checkInDistanceMeters)}
                  {myTodayRecord.checkInInsideFence === false ? ' (Outside)' : myTodayRecord.checkInInsideFence ? ' (Inside)' : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Check-Out</dt>
                <dd className="font-mono font-bold text-slate-900">
                  {myTodayRecord.checkOutTime || 'Pending'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 pt-2 border-t border-slate-100">
                <dt className="text-slate-500">Total Hours</dt>
                <dd className="font-mono font-bold text-blue-800">
                  {formatDurationMinutes(myTodayRecord.totalMinutes)}
                </dd>
              </div>
            </dl>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500">
              Aaj ki check-in hazri abhi tak nahi lagi.
            </div>
          )}
        </div>
      </section>

      {/* Admin / Manager Zone Setup Form */}
      {isAdminOrMgr && showZoneForm && (
        <section className="bg-white border border-blue-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {editingZoneId ? 'Edit Geofence Location' : 'Add New Store / Office / Warehouse Geofence'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Office ya Store ke andar khare hokar <strong>Use My Current GPS</strong> dabayein — exact coordinates auto fill ho jayenge.
              </p>
            </div>
            <button
              type="button"
              disabled={zoneSaving}
              onClick={() => void handleUseMyLocationForZone()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Use My Current GPS</span>
            </button>
          </div>

          <form onSubmit={handleSaveZone} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Location Name *
              </label>
              <input
                type="text"
                required
                value={zoneName}
                onChange={(e) => setZoneName(e.target.value)}
                placeholder="e.g. Main Office Kohat / Central Warehouse"
                className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Type</label>
              <select
                value={zoneType}
                onChange={(e) => setZoneType(e.target.value as WorkplaceZoneType)}
                className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="office">Office</option>
                <option value="store">Store</option>
                <option value="warehouse">Warehouse</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Radius (Meters, 20–2000) *
              </label>
              <input
                type="number"
                required
                min={20}
                max={2000}
                value={zoneRadius}
                onChange={(e) => setZoneRadius(e.target.value)}
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Latitude *</label>
              <input
                type="number"
                step="any"
                required
                value={zoneLat}
                onChange={(e) => setZoneLat(e.target.value)}
                placeholder="33.586900"
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Longitude *</label>
              <input
                type="number"
                step="any"
                required
                value={zoneLng}
                onChange={(e) => setZoneLng(e.target.value)}
                placeholder="71.441400"
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Shift Start / End (24h)
              </label>
              <div className="flex gap-2">
                <input
                  type="time"
                  required
                  value={zoneShiftStart}
                  onChange={(e) => setZoneShiftStart(e.target.value)}
                  className="w-1/2 min-h-[38px] px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <input
                  type="time"
                  required
                  value={zoneShiftEnd}
                  onChange={(e) => setZoneShiftEnd(e.target.value)}
                  className="w-1/2 min-h-[38px] px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Grace Minutes (Late After)
              </label>
              <input
                type="number"
                min={0}
                max={180}
                value={zoneGrace}
                onChange={(e) => setZoneGrace(e.target.value)}
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Address / Landmark (Optional)
              </label>
              <input
                type="text"
                value={zoneAddress}
                onChange={(e) => setZoneAddress(e.target.value)}
                placeholder="e.g. Main Bannu Road, Kohat"
                className="w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                disabled={zoneSaving}
                className="flex-1 min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                {zoneSaving ? 'Saving...' : editingZoneId ? 'Update Fence' : 'Save Fence'}
              </button>
              <button
                type="button"
                onClick={resetZoneForm}
                className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Saved Locations List */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">
          Configured Store &amp; Office Locations ({zones.length})
        </h3>
        {zones.length === 0 ? (
          <div className="p-6 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
            Abhi koi Store ya Office geofence set nahi hua.
            {isAdminOrMgr ? ' Upar "Add Store / Office Fence" button par click karke pehli location save karein.' : ''}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {zones.map((z) => {
              const meta = ZONE_TYPE_META[z.zoneType];
              const Icon = meta.Icon;
              return (
                <div
                  key={z.id}
                  className={`p-3.5 rounded-lg border space-y-2 ${
                    z.active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 text-slate-700 shrink-0" />
                      <div className="font-semibold text-xs text-slate-900 truncate">{z.name}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 space-y-0.5">
                    {z.address && <div className="truncate">{z.address}</div>}
                    <div className="font-mono">
                      Radius: <strong>{z.radiusMeters}m</strong> · Shift: {z.shiftStart}–{z.shiftEnd} (grace {z.graceMinutes}m)
                    </div>
                    <div className="font-mono text-slate-500">
                      {z.lat.toFixed(5)}, {z.lng.toFixed(5)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <a
                      href={`https://maps.google.com/?q=${z.lat},${z.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                    >
                      <span>View Map</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    {isAdminOrMgr && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggleZoneActive(z)}
                          className="px-2 py-1 text-[10px] font-semibold border border-slate-200 rounded hover:bg-slate-100"
                        >
                          {z.active ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditZone(z)}
                          title="Edit location"
                          className="p-1 text-slate-600 hover:text-slate-900 border border-slate-200 rounded"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteZone(z)}
                          title="Delete location"
                          className="p-1 text-rose-600 hover:text-rose-800 border border-rose-200 rounded"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Today's KPI Strip */}
      {isAdminOrMgr && (
        <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5">
            <div className="text-[11px] text-slate-500 font-medium">Today Total</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{todaySummary.total}</div>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5">
            <div className="text-[11px] text-emerald-800 font-medium">On Time</div>
            <div className="text-xl font-bold text-emerald-900 tabular-nums mt-0.5">{todaySummary.present}</div>
          </div>
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5">
            <div className="text-[11px] text-amber-800 font-medium">Late</div>
            <div className="text-xl font-bold text-amber-900 tabular-nums mt-0.5">{todaySummary.late}</div>
          </div>
          <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3.5">
            <div className="text-[11px] text-rose-800 font-medium">Outside Fence</div>
            <div className="text-xl font-bold text-rose-900 tabular-nums mt-0.5">{todaySummary.outsideFence}</div>
          </div>
          <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5">
            <div className="text-[11px] text-blue-800 font-medium">Checked Out</div>
            <div className="text-xl font-bold text-blue-900 tabular-nums mt-0.5">{todaySummary.checkedOut}</div>
          </div>
        </section>
      )}

      {/* Attendance Register Table */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            {isAdminOrMgr ? 'Store & Office Attendance Register' : 'My Attendance History'} ({filteredRecords.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            type="date"
            value={filterFrom}
            onChange={(e) => setFilterFrom(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={filterTo}
            onChange={(e) => setFilterTo(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <select
            value={filterZoneId}
            onChange={(e) => setFilterZoneId(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Locations</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>{z.name}</option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as 'ALL' | WorkplaceAttendanceStatus)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Statuses</option>
            <option value="present">Hazir (On Time)</option>
            <option value="late">Hazir (Late)</option>
            <option value="outside_fence">Outside Fence</option>
            <option value="excused">Approved / Excused</option>
          </select>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search staff, note..."
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>

        {filteredRecords.length === 0 ? (
          <div className="p-8 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
            Selected date range mein koi Store/Office geofence hazri record nahi mila.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Date</th>
                  <th className="px-3 py-2.5 font-semibold">Staff</th>
                  <th className="px-3 py-2.5 font-semibold">Location</th>
                  <th className="px-3 py-2.5 font-semibold">Check-In</th>
                  <th className="px-3 py-2.5 font-semibold">Distance</th>
                  <th className="px-3 py-2.5 font-semibold">Check-Out</th>
                  <th className="px-3 py-2.5 font-semibold">Hours</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  {isAdminOrMgr && <th className="px-3 py-2.5 font-semibold text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((r) => {
                  const st = STATUS_META[r.status];
                  const isReviewing = reviewingId === r.id;
                  return (
                    <React.Fragment key={r.id}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">{r.dateKey}</td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">{r.staffName}</div>
                          <div className="text-[11px] text-slate-500 capitalize">
                            {r.department || r.staffRole}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{r.zoneName || '—'}</td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {r.checkInTime || '—'}
                          {r.checkInAuthMethod === 'webauthn_fingerprint' && (
                            <span className="ml-1 text-[10px] text-blue-700" title="Fingerprint verified">FP</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {formatDistanceLabel(r.checkInDistanceMeters)}
                        </td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{r.checkOutTime || '—'}</td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {formatDurationMinutes(r.totalMinutes)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border ${st.className}`}>
                            {st.label}
                          </span>
                          {r.reviewNote && (
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {r.reviewNote} ({r.reviewedByName})
                            </div>
                          )}
                        </td>
                        {isAdminOrMgr && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setReviewingId(isReviewing ? null : r.id);
                                setReviewNote(r.reviewNote || '');
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 border border-slate-200 rounded hover:bg-slate-100"
                            >
                              {isReviewing ? 'Close' : 'Review'}
                            </button>
                          </td>
                        )}
                      </tr>
                      {isAdminOrMgr && isReviewing && (
                        <tr className="bg-slate-50">
                          <td colSpan={9} className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={reviewNote}
                                onChange={(e) => setReviewNote(e.target.value)}
                                placeholder="Override reason (e.g. bank duty / market visit)..."
                                className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                              />
                              <button
                                type="button"
                                disabled={reviewBusy}
                                onClick={() => void handleReviewStatus(r.id, 'present')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Mark Present
                              </button>
                              <button
                                type="button"
                                disabled={reviewBusy}
                                onClick={() => void handleReviewStatus(r.id, 'excused')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md"
                              >
                                Excuse Duty
                              </button>
                              <button
                                type="button"
                                disabled={reviewBusy}
                                onClick={() => void handleReviewStatus(r.id, 'outside_fence')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-md"
                              >
                                <XCircle className="w-3 h-3" />
                                Keep Outside
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
