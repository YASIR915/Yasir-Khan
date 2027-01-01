import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  ShoppingBag,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { ShopCheckIn, ShopVisitOutcome } from '../../types/erp';
import {
  NO_ORDER_REASONS,
  saveOfflineAlert,
  saveOfflineBreadcrumb,
  saveOfflineCheckIn,
  syncOfflineTrackingToServer,
} from '../../lib/fieldTrackingEngine';
import { matchesAssignedAreas } from '../../lib/salesmanPortalEngine';
import { captureCurrentPosition } from '../../lib/biometricAttendance';
import { getLocalDateKey } from '../../lib/erpService';

interface BookerShopCheckInCardProps {
  actorUid: string;
  actorName: string;
  repId?: string;
  partyOptions: Array<{ custCode: string; custName: string; address: string }>;
  assignedAreas: string[];
  isBookerRestricted: boolean;
  isOnline: boolean;
  onSynced?: () => void;
}

const ACTIVE_CHECKIN_KEY = 'alharram_active_shop_checkin_v1';

export function BookerShopCheckInCard({
  actorUid,
  actorName,
  repId,
  partyOptions,
  assignedAreas,
  isBookerRestricted,
  isOnline,
  onSynced,
}: BookerShopCheckInCardProps) {
  const [selectedPartyCode, setSelectedPartyCode] = useState('');
  const [activeVisit, setActiveVisit] = useState<ShopCheckIn | null>(() => {
    try {
      const raw = localStorage.getItem(ACTIVE_CHECKIN_KEY);
      return raw ? (JSON.parse(raw) as ShopCheckIn) : null;
    } catch {
      return null;
    }
  });
  const [outcome, setOutcome] = useState<Exclude<ShopVisitOutcome, 'in_progress'>>('ordered');
  const [noOrderReason, setNoOrderReason] = useState<string>(NO_ORDER_REASONS[0]);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [elapsedMin, setElapsedMin] = useState(0);

  useEffect(() => {
    if (!activeVisit) {
      setElapsedMin(0);
      return;
    }
    const update = () => {
      const ms = Date.now() - Date.parse(activeVisit.checkInAt);
      setElapsedMin(Math.max(0, Math.floor(ms / 60000)));
    };
    update();
    const timer = window.setInterval(update, 30000);
    return () => window.clearInterval(timer);
  }, [activeVisit]);

  const persistActive = (visit: ShopCheckIn | null) => {
    setActiveVisit(visit);
    try {
      if (visit) localStorage.setItem(ACTIVE_CHECKIN_KEY, JSON.stringify(visit));
      else localStorage.removeItem(ACTIVE_CHECKIN_KEY);
    } catch {
      // ignore storage errors
    }
  };

  const handleCheckIn = async () => {
    const party = partyOptions.find((p) => p.custCode === selectedPartyCode);
    if (!party) {
      setStatusMsg({ kind: 'error', text: 'Check-In se pehle customer/pharmacy select karein.' });
      return;
    }

    setBusy(true);
    setStatusMsg(null);
    try {
      const pos = await captureCurrentPosition();
      const nowIso = new Date().toISOString();
      const dateKey = getLocalDateKey();
      const outOfArea =
        isBookerRestricted &&
        assignedAreas.length > 0 &&
        !matchesAssignedAreas(party.address, assignedAreas);

      const visit: ShopCheckIn = {
        id: `ci_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        uid: actorUid,
        repId,
        repName: actorName,
        dateKey,
        custCode: party.custCode,
        custName: party.custName,
        partyAddress: party.address || undefined,
        checkInAt: nowIso,
        lat: Number(pos.lat.toFixed(6)),
        lng: Number(pos.lng.toFixed(6)),
        accuracyMeters: Math.max(0, Math.round(pos.accuracyMeters || 15)),
        outcome: 'in_progress',
        isOutOfAssignedArea: outOfArea,
        syncedFromOffline: !isOnline,
      };

      await saveOfflineCheckIn(visit);
      await saveOfflineBreadcrumb({
        id: `bc_ci_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        uid: actorUid,
        repId,
        repName: actorName,
        dateKey,
        recordedAt: nowIso,
        lat: visit.lat,
        lng: visit.lng,
        accuracyMeters: visit.accuracyMeters,
        isOnline,
        isOutOfAssignedArea: outOfArea,
        source: 'checkin',
      });

      if (outOfArea) {
        await saveOfflineAlert({
          id: `al_area_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          uid: actorUid,
          repId,
          repName: actorName,
          dateKey,
          createdAt: nowIso,
          alertType: 'area_breach',
          severity: 'warning',
          message: `Check-In outside assigned areas at ${party.custName} (${party.address || 'Unknown area'}).`,
          lat: visit.lat,
          lng: visit.lng,
        });
      }

      persistActive(visit);
      if (isOnline) {
        await syncOfflineTrackingToServer();
        onSynced?.();
      }
      setStatusMsg({
        kind: 'success',
        text: `Checked in at ${party.custName} (GPS ±${visit.accuracyMeters}m)${isOnline ? ' · Synced' : ' · Saved Offline'}.`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'GPS location capture nahi ho saki. Location ON karein.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckOut = async () => {
    if (!activeVisit) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const checkOutAt = new Date().toISOString();
      const durationMinutes = Math.max(
        1,
        Math.round((Date.parse(checkOutAt) - Date.parse(activeVisit.checkInAt)) / 60000)
      );
      const completed: ShopCheckIn = {
        ...activeVisit,
        checkOutAt,
        durationMinutes,
        outcome,
        noOrderReason: outcome === 'no_order' ? noOrderReason : undefined,
        notes: notes.trim() || undefined,
        syncedFromOffline: !isOnline || activeVisit.syncedFromOffline,
      };
      await saveOfflineCheckIn(completed);
      if (isOnline) {
        await syncOfflineTrackingToServer();
        onSynced?.();
      }
      persistActive(null);
      setNotes('');
      setSelectedPartyCode('');
      setStatusMsg({
        kind: 'success',
        text: `Checked out from ${completed.custName} (${durationMinutes} min · ${
          outcome === 'ordered'
            ? 'Ordered'
            : outcome === 'recovery'
              ? 'Recovery'
              : `No Order: ${noOrderReason}`
        })${isOnline ? ' · Synced' : ' · Saved Offline'}.`,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <MapPin className="w-4 h-4 text-blue-700" />
          <span>Shop Check-In / Check-Out (GPS Verified)</span>
        </div>
        {!isOnline && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-semibold">
            <WifiOff className="w-3 h-3" />
            Offline Queue Active
          </span>
        )}
      </div>

      {statusMsg && (
        <div
          className={`px-3 py-2 rounded-lg text-xs border ${
            statusMsg.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {!activeVisit ? (
        <div className="flex flex-col sm:flex-row gap-2">
          <select
            value={selectedPartyCode}
            onChange={(e) => setSelectedPartyCode(e.target.value)}
            className="flex-1 min-h-[42px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
          >
            <option value="">Select pharmacy/customer for GPS check-in...</option>
            {partyOptions.map((p) => (
              <option key={p.custCode} value={p.custCode}>
                {p.custName} ({p.custCode})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !selectedPartyCode}
            onClick={handleCheckIn}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{busy ? 'Capturing GPS...' : 'Check In (GPS)'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3 bg-white border border-blue-200 rounded-xl p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900">{activeVisit.custName}</div>
              <div className="text-[11px] text-slate-500 font-mono">
                GPS: {activeVisit.lat.toFixed(5)}, {activeVisit.lng.toFixed(5)} (±
                {activeVisit.accuracyMeters}m)
              </div>
            </div>
            <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 text-[11px] font-semibold font-mono">
              <Clock className="w-3 h-3" />
              <span>{elapsedMin} min</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setOutcome('ordered')}
              className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 ${
                outcome === 'ordered'
                  ? 'bg-green-700 text-white border-green-700'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Ordered</span>
            </button>
            <button
              type="button"
              onClick={() => setOutcome('recovery')}
              className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 ${
                outcome === 'recovery'
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Recovery</span>
            </button>
            <button
              type="button"
              onClick={() => setOutcome('no_order')}
              className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center justify-center gap-1 ${
                outcome === 'no_order'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>No Order</span>
            </button>
          </div>

          {outcome === 'no_order' && (
            <div className="flex flex-wrap gap-1.5">
              {NO_ORDER_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setNoOrderReason(reason)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    noOrderReason === reason
                      ? 'bg-amber-100 border-amber-400 text-amber-900'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {reason}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional visit note..."
              className="flex-1 min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleCheckOut}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{busy ? 'Saving...' : 'Check Out & Save Visit'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
