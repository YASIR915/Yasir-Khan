import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  MapCameraChangedEvent,
  MapCameraProps,
  Pin,
  useAdvancedMarkerRef,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  BatteryCharging,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Coffee,
  Download,
  FileText,
  Fingerprint,
  Home,
  MapPin,
  MessageCircle,
  Navigation,
  RefreshCw,
  Save,
  UserCheck,
  Users,
  UserX,
  Wifi,
} from 'lucide-react';
import {
  AttendanceLog,
  BookerOrder,
  DistributionSale,
  RepLocationPing,
  SalesRep,
  UserRole,
  WeeklySchedule,
} from '../../types/erp';
import {
  ActorContext,
  WEEK_DAYS_LIST,
  getLocalDateKey,
  getScheduledAreaForDate,
  setRepAttendanceDayStatus,
  updateAttendanceHazriOverride,
  updateSalesRepHomeFence,
  updateSalesRepWeeklySchedule,
} from '../../lib/erpService';
import { formatMoney, rbac } from '../../lib/rbac';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { fetchStaffRoster, StaffRosterItem } from '../../lib/serverAuthClient';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { FieldTrackingHistoryPanel } from './FieldTrackingHistoryPanel';

interface FieldTrackingViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName?: string;
  salesReps: SalesRep[];
  repLocations: RepLocationPing[];
  attendanceLogs: AttendanceLog[];
  distributionSales: DistributionSale[];
  bookerOrders: BookerOrder[];
  quotaExceeded: boolean;
  onReload: () => Promise<void>;
  onOpenOfficeGeofence?: () => void;
}

function enumerateDatesInclusive(fromStr: string, toStr: string, maxDays = 62): string[] {
  if (!fromStr || !toStr || fromStr > toStr) return [];
  const start = new Date(`${fromStr}T00:00:00Z`);
  const end = new Date(`${toStr}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  const out: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && out.length < maxDays) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out.reverse();
}

function areasOverlap(plannedRaw: string, actualRaw: string): boolean {
  const cleanP = plannedRaw.trim().toLowerCase();
  const cleanA = actualRaw.trim().toLowerCase();
  if (!cleanP || !cleanA) return false;
  if (cleanA.includes(cleanP) || cleanP.includes(cleanA)) return true;
  const pTokens = cleanP.split(/[\s,/&+-]+/).filter((t) => t.length >= 3);
  return pTokens.some((tok) => cleanA.includes(tok));
}

const DEFAULT_CENTER = { lat: 33.5869, lng: 71.4414 }; // Kohat / Hangu KP
const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

function RepMarkerWithInfo({
  ping,
  isSelected,
  onSelect,
  onClose,
}: {
  ping: RepLocationPing;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const isAtHome = ping.isAtHome || ping.workStatus === 'at_home';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: ping.lat, lng: ping.lng }}
        onClick={onSelect}
        title={`${ping.repName} — ${isAtHome ? 'Ghair Hazir (At Home)' : 'Hazir (Field Work)'}`}
      >
        <Pin
          background={isAtHome ? '#dc2626' : '#15803d'}
          borderColor={isAtHome ? '#7f1d1d' : '#14532d'}
          glyphColor="#ffffff"
          scale={1.15}
        />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={onClose}>
          <div className="p-1 space-y-1 text-xs text-slate-900">
            <div className="font-bold text-sm">{ping.repName}</div>
            <div className={isAtHome ? 'font-semibold text-red-700' : 'font-semibold text-green-700'}>
              {isAtHome ? 'At Home — Ghair Hazir' : 'Field Work — Hazir (Live)'}
            </div>
            <div className="font-mono text-[11px] text-slate-600">
              {ping.lat.toFixed(5)}, {ping.lng.toFixed(5)} (±{ping.accuracyMeters}m)
            </div>
            {typeof ping.distanceFromHomeMeters === 'number' && (
              <div className="text-[11px] text-slate-600">
                Distance from Home: <strong>{ping.distanceFromHomeMeters}m</strong>
              </div>
            )}
            {(typeof ping.batteryPct === 'number' || ping.networkType) && (
              <div className="text-[11px] font-mono text-slate-700 pt-0.5">
                {typeof ping.batteryPct === 'number' && (
                  <span>
                    Battery: {ping.batteryPct}%{ping.batteryCharging ? '⚡' : ''}
                  </span>
                )}
                {typeof ping.batteryPct === 'number' && ping.networkType ? ' · ' : ''}
                {ping.networkType && (
                  <span>
                    Net: {ping.isOnline === false ? 'Offline' : ping.networkType}
                    {typeof ping.downlinkMbps === 'number' ? ` (${ping.downlinkMbps} Mbps)` : ''}
                  </span>
                )}
              </div>
            )}
            <div className="text-[11px] text-slate-500">
              Last Ping: {new Date(ping.lastPingAt).toLocaleTimeString()}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function HomeFenceMarker({
  rep,
  isSelected,
  onSelect,
  onClose,
}: {
  rep: SalesRep;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  if (typeof rep.homeLat !== 'number' || typeof rep.homeLng !== 'number') return null;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: rep.homeLat, lng: rep.homeLng }}
        onClick={onSelect}
        title={`${rep.repName} Home Geofence (${rep.homeRadiusMeters || 150}m)`}
      >
        <Pin background="#1d4ed8" borderColor="#1e3a8a" glyphColor="#ffffff" scale={0.95} />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={240} onCloseClick={onClose}>
          <div className="p-1 space-y-1 text-xs text-slate-900">
            <div className="font-bold">{rep.repName} — Home Fence</div>
            <div className="text-slate-600">{rep.homeLabel || 'Home Location'}</div>
            <div className="font-mono text-[11px] text-slate-600">
              Radius: {rep.homeRadiusMeters || 150}m (Inside = Ghair Hazir)
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export function FieldTrackingView({
  role,
  actor,
  companyName = 'Distribution ERP',
  salesReps,
  repLocations,
  attendanceLogs,
  distributionSales,
  bookerOrders,
  quotaExceeded,
  onReload,
  onOpenOfficeGeofence,
}: FieldTrackingViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canManage = rbac.canManageMRs(role);
  const todayStr = getLocalDateKey();

  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [reportFrom, setReportFrom] = useState(`${todayStr.slice(0, 7)}-01`);
  const [reportTo, setReportTo] = useState(todayStr);
  const [reportRepFilter, setReportRepFilter] = useState('ALL');
  const [showDeviationsOnly, setShowDeviationsOnly] = useState(false);

  const [showHomePins, setShowHomePins] = useState(true);
  const [selectedPinKey, setSelectedPinKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [staffRoster, setStaffRoster] = useState<StaffRosterItem[]>([]);

  // Attendance Sheet State (All Staff vs Individual)
  const [sheetTab, setSheetTab] = useState<'all' | 'individual'>('all');
  const [sheetFrom, setSheetFrom] = useState(`${todayStr.slice(0, 7)}-01`);
  const [sheetTo, setSheetTo] = useState(todayStr);
  const [selectedIndividualKey, setSelectedIndividualKey] = useState<string>('');

  const [cameraProps, setCameraProps] = useState<MapCameraProps>({
    center: DEFAULT_CENTER,
    zoom: 11,
  });

  // Home Geofence Editor Form
  const [editingRepId, setEditingRepId] = useState<string>(salesReps[0]?.id || '');
  const [homeLatInput, setHomeLatInput] = useState('');
  const [homeLngInput, setHomeLngInput] = useState('');
  const [homeRadiusInput, setHomeRadiusInput] = useState('150');
  const [homeLabelInput, setHomeLabelInput] = useState('');

  // Weekly Tour Plan Editor
  const [tourRepId, setTourRepId] = useState<string>(salesReps[0]?.id || '');
  const [scheduleDraft, setScheduleDraft] = useState<WeeklySchedule>({});

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    fetchStaffRoster()
      .then((roster) => {
        if (active && Array.isArray(roster)) setStaffRoster(roster);
      })
      .catch(() => {
        // Offline or server unavailable
      });
    return () => {
      active = false;
    };
  }, [canManage]);

  useEffect(() => {
    if (!editingRepId && salesReps.length > 0) {
      setEditingRepId(salesReps[0].id);
    }
    if (!tourRepId && salesReps.length > 0) {
      setTourRepId(salesReps[0].id);
    }
  }, [salesReps, editingRepId, tourRepId]);

  useEffect(() => {
    const rep = salesReps.find((r) => r.id === editingRepId);
    if (rep) {
      setHomeLatInput(typeof rep.homeLat === 'number' ? String(rep.homeLat) : '');
      setHomeLngInput(typeof rep.homeLng === 'number' ? String(rep.homeLng) : '');
      setHomeRadiusInput(String(rep.homeRadiusMeters || 150));
      setHomeLabelInput(rep.homeLabel || '');
    }
  }, [editingRepId, salesReps]);

  useEffect(() => {
    const rep = salesReps.find((r) => r.id === tourRepId);
    if (rep) {
      setScheduleDraft({ ...(rep.weeklySchedule || {}) });
    }
  }, [tourRepId, salesReps]);

  // Center map on first active live pin on mount
  useEffect(() => {
    if (repLocations.length > 0) {
      const first = repLocations[0];
      setCameraProps({ center: { lat: first.lat, lng: first.lng }, zoom: 13 });
    }
  }, [repLocations.length]);

  const handleCameraChanged = useCallback((ev: MapCameraChangedEvent) => {
    setCameraProps(ev.detail);
  }, []);

  const selectedMonth = selectedDate.slice(0, 7);

  const dayAttendance = useMemo(
    () => attendanceLogs.filter((l) => l.dateKey === selectedDate),
    [attendanceLogs, selectedDate]
  );

  const summary = useMemo(() => {
    const fieldLive = repLocations.filter((p) => !p.isAtHome && p.workStatus === 'field_work').length;
    const atHomeLive = repLocations.filter((p) => p.isAtHome || p.workStatus === 'at_home').length;
    const hazirToday = dayAttendance.filter((a) => a.hazriStatus === 'hazir').length;
    const offToday = dayAttendance.filter((a) => a.hazriStatus === 'off').length;
    const ghairHazirToday = dayAttendance.filter((a) => a.hazriStatus === 'ghair_hazir').length;
    return { fieldLive, atHomeLive, hazirToday, offToday, ghairHazirToday };
  }, [repLocations, dayAttendance]);

  // Helper to calculate confirmed & booked daily/monthly PKR per rep
  const getRepSalesForRange = useCallback(
    (rep: SalesRep, datePrefix: string) => {
      const companies = rep.companies.map((c) => c.toUpperCase());
      const distMatches = distributionSales.filter((s) => {
        const sDate = s.isoDate || s.date || '';
        if (!sDate.startsWith(datePrefix) && !(datePrefix.length === 7 && s.monthKey === datePrefix)) {
          return false;
        }
        const comp = (s.company || 'LISKO').toUpperCase();
        if (companies.length > 0 && !companies.includes(comp)) return false;
        if (rep.areas.length > 0 && !rep.areas.includes(s.custAdd1) && !rep.areas.includes(s.custAdd2)) {
          return false;
        }
        if (!rep.allItems && rep.selectedProdCodes.length > 0 && !rep.selectedProdCodes.includes(s.prodCode)) {
          return false;
        }
        return true;
      });
      const confirmedPkr = distMatches.reduce((sum, s) => sum + s.netValue, 0);
      const confirmedPacks = distMatches.reduce((sum, s) => sum + s.unit, 0);

      const orderMatches = bookerOrders.filter((o) => {
        if (o.status === 'cancelled') return false;
        if (!o.orderDate.startsWith(datePrefix)) return false;
        return (
          o.repId === rep.id ||
          o.bookerName.trim().toLowerCase() === rep.repName.trim().toLowerCase()
        );
      });
      const bookedPkr = orderMatches.reduce((sum, o) => sum + o.totalTpValue, 0);
      const bookedPacks = orderMatches.reduce((sum, o) => sum + o.totalPacks, 0);
      return { confirmedPkr, confirmedPacks, bookedPkr, bookedPacks, orderCount: orderMatches.length };
    },
    [distributionSales, bookerOrders]
  );

  // Unified Staff Subjects (MRs + Admin + Managers + Yasir + anyone who marked hazri/GPS)
  const unifiedStaffSubjects = useMemo(() => {
    interface SubjectItem {
      key: string;
      name: string;
      code: string;
      roleLabel: string;
      rep: SalesRep | null;
      uid?: string;
    }
    const list: SubjectItem[] = [];
    const seenRepIds = new Set<string>();
    const seenUids = new Set<string>();
    const seenNames = new Set<string>();

    salesReps.forEach((rep) => {
      seenRepIds.add(rep.id);
      seenNames.add(rep.repName.trim().toLowerCase());
      const rosterMatch = staffRoster.find(
        (s) => s.repId === rep.id || s.displayName.trim().toLowerCase() === rep.repName.trim().toLowerCase()
      );
      if (rosterMatch) seenUids.add(rosterMatch.id);
      list.push({
        key: `rep_${rep.id}`,
        name: rep.repName,
        code: rep.repCode,
        roleLabel: rosterMatch?.role ? rosterMatch.role.toUpperCase() : 'MR',
        rep,
        uid: rosterMatch?.id,
      });
    });

    staffRoster.forEach((st) => {
      if (st.repId && seenRepIds.has(st.repId)) return;
      if (seenUids.has(st.id) || seenNames.has(st.displayName.trim().toLowerCase())) return;
      seenUids.add(st.id);
      seenNames.add(st.displayName.trim().toLowerCase());
      list.push({
        key: `uid_${st.id}`,
        name: st.displayName,
        code: st.role.toUpperCase(),
        roleLabel: st.role.toUpperCase(),
        rep: null,
        uid: st.id,
      });
    });

    attendanceLogs.forEach((l) => {
      if (l.repId && seenRepIds.has(l.repId)) return;
      if (seenUids.has(l.uid) || seenNames.has(l.repName.trim().toLowerCase())) return;
      seenUids.add(l.uid);
      seenNames.add(l.repName.trim().toLowerCase());
      list.push({
        key: `uid_${l.uid}`,
        name: l.repName,
        code: (l.userRole || 'STAFF').toUpperCase(),
        roleLabel: (l.userRole || 'STAFF').toUpperCase(),
        rep: null,
        uid: l.uid,
      });
    });

    repLocations.forEach((p) => {
      if (p.repId && seenRepIds.has(p.repId)) return;
      if (seenUids.has(p.uid) || seenNames.has(p.repName.trim().toLowerCase())) return;
      seenUids.add(p.uid);
      seenNames.add(p.repName.trim().toLowerCase());
      list.push({
        key: `uid_${p.uid}`,
        name: p.repName,
        code: (p.userRole || 'STAFF').toUpperCase(),
        roleLabel: (p.userRole || 'STAFF').toUpperCase(),
        rep: null,
        uid: p.uid,
      });
    });

    if (actor.uid && !seenUids.has(actor.uid) && !seenNames.has(actor.displayName.trim().toLowerCase())) {
      list.push({
        key: `uid_${actor.uid}`,
        name: actor.displayName,
        code: actor.role.toUpperCase(),
        roleLabel: actor.role.toUpperCase(),
        rep: null,
        uid: actor.uid,
      });
    }

    return list;
  }, [salesReps, staffRoster, attendanceLogs, repLocations, actor.uid, actor.displayName, actor.role]);

  useEffect(() => {
    if (!selectedIndividualKey && unifiedStaffSubjects.length > 0) {
      setSelectedIndividualKey(unifiedStaffSubjects[0].key);
    }
  }, [unifiedStaffSubjects, selectedIndividualKey]);

  const sheetDates = useMemo(
    () => enumerateDatesInclusive(sheetFrom, sheetTo, 45).slice().reverse(),
    [sheetFrom, sheetTo]
  );

  // Attendance Sheet Computation for ALL Staff + Selected Individual
  const attendanceSheetData = useMemo(() => {
    const matchLog = (subject: (typeof unifiedStaffSubjects)[number], dateKey: string) =>
      attendanceLogs.find(
        (l) =>
          l.dateKey === dateKey &&
          ((subject.rep && l.repId === subject.rep.id) ||
            (subject.uid && l.uid === subject.uid) ||
            l.repName.trim().toLowerCase() === subject.name.trim().toLowerCase())
      ) || null;

    const matchPing = (subject: (typeof unifiedStaffSubjects)[number]) =>
      repLocations.find(
        (p) =>
          (subject.rep && p.repId === subject.rep.id) ||
          (subject.uid && p.uid === subject.uid) ||
          p.repName.trim().toLowerCase() === subject.name.trim().toLowerCase()
      ) || null;

    const allStaffRows = unifiedStaffSubjects.map((subject) => {
      let hazirDays = 0;
      let offDays = 0;
      let ghairHazirDays = 0;
      let cp9Count = 0;
      let cp5Count = 0;

      const dayCells = sheetDates.map((dateKey) => {
        const log = matchLog(subject, dateKey);
        const plannedArea = subject.rep ? getScheduledAreaForDate(subject.rep, dateKey) : '';
        const isPlannedOff = plannedArea.trim().toUpperCase() === 'OFF';
        const status: 'hazir' | 'off' | 'ghair_hazir' | 'none' = log
          ? log.hazriStatus
          : isPlannedOff
          ? 'off'
          : 'none';

        if (status === 'hazir') hazirDays += 1;
        else if (status === 'off') offDays += 1;
        else if (status === 'ghair_hazir') ghairHazirDays += 1;

        if (log && log.checkInTime && log.checkInTime !== 'OFF') cp9Count += 1;
        if (log?.cp5pmTime) cp5Count += 1;

        const locationShort =
          status === 'off'
            ? 'OFF'
            : log?.visitedArea || plannedArea || (status === 'hazir' ? 'Field' : '—');

        return {
          dateKey,
          log,
          plannedArea,
          status,
          locationShort,
        };
      });

      const latestPing = matchPing(subject);
      return {
        subject,
        latestPing,
        hazirDays,
        offDays,
        ghairHazirDays,
        cp9Count,
        cp5Count,
        dayCells,
      };
    });

    const activeSubject =
      unifiedStaffSubjects.find((s) => s.key === selectedIndividualKey) || unifiedStaffSubjects[0] || null;

    const individualRows = activeSubject
      ? sheetDates
          .slice()
          .reverse()
          .map((dateKey) => {
            const log = matchLog(activeSubject, dateKey);
            const plannedArea = activeSubject.rep ? getScheduledAreaForDate(activeSubject.rep, dateKey) : '';
            const isPlannedOff = plannedArea.trim().toUpperCase() === 'OFF';
            const daySales = activeSubject.rep
              ? getRepSalesForRange(activeSubject.rep, dateKey).confirmedPkr +
                getRepSalesForRange(activeSubject.rep, dateKey).bookedPkr
              : log?.dailyOrderValuePkr || 0;
            const status: 'hazir' | 'off' | 'ghair_hazir' | 'none' = log
              ? log.hazriStatus
              : isPlannedOff
              ? 'off'
              : 'none';
            return {
              dateKey,
              log,
              plannedArea: plannedArea || '—',
              visitedArea: log?.visitedArea || (status === 'off' ? 'OFF' : '—'),
              status,
              daySales,
            };
          })
      : [];

    return { allStaffRows, activeSubject, individualRows };
  }, [unifiedStaffSubjects, attendanceLogs, repLocations, sheetDates, selectedIndividualKey, getRepSalesForRange]);

  // Combined Roster for selectedDate (shows all active MRs + Yasir + Managers/Admin, scheduled route, log status, 5 PM CP & telemetry)
  const dailyRosterRows = useMemo(() => {
    return unifiedStaffSubjects.map((subject) => {
      const rep = subject.rep;
      const matchedPing =
        repLocations.find(
          (p) =>
            (rep && p.repId === rep.id) ||
            (subject.uid && p.uid === subject.uid) ||
            p.repName.trim().toLowerCase() === subject.name.trim().toLowerCase()
        ) || null;
      const log =
        dayAttendance.find(
          (a) =>
            (rep && a.repId === rep.id) ||
            (subject.uid && a.uid === subject.uid) ||
            (matchedPing && a.uid === matchedPing.uid) ||
            a.repName.trim().toLowerCase() === subject.name.trim().toLowerCase()
        ) || null;
      const scheduledArea = rep ? getScheduledAreaForDate(rep, selectedDate) : '';
      const isScheduledOff = scheduledArea.trim().toUpperCase() === 'OFF';
      const salesStats = rep
        ? getRepSalesForRange(rep, selectedDate)
        : {
            confirmedPkr: 0,
            confirmedPacks: 0,
            bookedPkr: log?.dailyOrderValuePkr || 0,
            bookedPacks: log?.dailyOrderPacks || 0,
            orderCount: 0,
          };

      return {
        subject,
        rep,
        matchedPing,
        log,
        scheduledArea,
        isScheduledOff,
        salesStats,
      };
    });
  }, [unifiedStaffSubjects, repLocations, dayAttendance, selectedDate, getRepSalesForRange]);

  // Custom Date Range Plan vs. Actual Daily Audit + Summary per MR
  const reportDates = useMemo(
    () => enumerateDatesInclusive(reportFrom, reportTo, 62),
    [reportFrom, reportTo]
  );

  const { customRangeSummaryRows, planVsActualAuditRows } = useMemo(() => {
    const targetReps =
      reportRepFilter === 'ALL'
        ? salesReps
        : salesReps.filter((r) => r.id === reportRepFilter);

    const auditRows: Array<{
      key: string;
      dateKey: string;
      rep: SalesRep;
      plannedArea: string;
      actualArea: string;
      statusLabel: string;
      hazriStatus: 'hazir' | 'off' | 'ghair_hazir' | 'none';
      isDeviation: boolean;
      deviationNote: string;
      calls: number;
      productive: number;
      dayPkr: number;
    }> = [];

    const summaryList = targetReps.map((rep) => {
      const matchedPing =
        repLocations.find((p) => p.repId === rep.id) ||
        repLocations.find((p) => p.repName.trim().toLowerCase() === rep.repName.trim().toLowerCase()) ||
        null;

      const repLogs = attendanceLogs.filter(
        (l) =>
          l.dateKey >= reportFrom &&
          l.dateKey <= reportTo &&
          (l.repId === rep.id ||
            (matchedPing && l.uid === matchedPing.uid) ||
            l.repName.trim().toLowerCase() === rep.repName.trim().toLowerCase())
      );

      let hazirDays = 0;
      let offDays = 0;
      let ghairHazirDays = 0;
      let deviationCount = 0;
      let totalCalls = 0;
      let productiveCalls = 0;

      reportDates.forEach((dateKey) => {
        const log = repLogs.find((l) => l.dateKey === dateKey) || null;
        const plannedArea = (log?.plannedArea || getScheduledAreaForDate(rep, dateKey) || '').trim();
        const isPlannedOff = plannedArea.toUpperCase() === 'OFF';

        // Match sales & mobile orders on this exact date for actual area verification
        const companies = rep.companies.map((c) => c.toUpperCase());
        const dayDist = distributionSales.filter((s) => {
          const sDate = s.isoDate || s.date || '';
          if (sDate !== dateKey) return false;
          const comp = (s.company || 'LISKO').toUpperCase();
          if (companies.length > 0 && !companies.includes(comp)) return false;
          const byBooker =
            (rep.repCode && s.bookerCode === rep.repCode) ||
            s.bookerName.trim().toLowerCase() === rep.repName.trim().toLowerCase();
          if (byBooker) return true;
          if (rep.areas.length > 0 && !rep.areas.includes(s.custAdd1) && !rep.areas.includes(s.custAdd2)) {
            return false;
          }
          return true;
        });

        const dayOrders = bookerOrders.filter((o) => {
          if (o.status === 'cancelled' || o.orderDate !== dateKey) return false;
          return (
            o.repId === rep.id ||
            o.bookerName.trim().toLowerCase() === rep.repName.trim().toLowerCase()
          );
        });

        const billedAreas = new Set<string>();
        if (log?.visitedArea?.trim()) billedAreas.add(log.visitedArea.trim());
        dayDist.forEach((s) => {
          if (s.custAdd1?.trim()) billedAreas.add(s.custAdd1.trim());
        });
        dayOrders.forEach((o) => {
          if (o.partyAddress?.trim()) billedAreas.add(o.partyAddress.trim());
        });

        const actualArea = Array.from(billedAreas).join(', ');
        const hazriStatus: 'hazir' | 'off' | 'ghair_hazir' | 'none' = log
          ? log.hazriStatus
          : isPlannedOff
            ? 'off'
            : 'none';

        if (hazriStatus === 'hazir') hazirDays += 1;
        else if (hazriStatus === 'off') offDays += 1;
        else if (hazriStatus === 'ghair_hazir') ghairHazirDays += 1;

        totalCalls += log?.callsCount || 0;
        productiveCalls += log?.productiveCalls || 0;

        const isDeviation =
          Boolean(plannedArea) &&
          !isPlannedOff &&
          hazriStatus !== 'off' &&
          Boolean(actualArea) &&
          !areasOverlap(plannedArea, actualArea);

        if (isDeviation) deviationCount += 1;

        const deviationNote = isDeviation ? `Plan: ${plannedArea} → Actual: ${actualArea}` : '';
        const statusLabel =
          hazriStatus === 'hazir'
            ? 'HAZIR'
            : hazriStatus === 'off'
              ? 'OFF'
              : hazriStatus === 'ghair_hazir'
                ? 'GHAIR HAZIR'
                : 'No Log';

        const dayPkr =
          dayDist.reduce((sum, s) => sum + s.netValue, 0) +
          dayOrders.reduce((sum, o) => sum + o.totalTpValue, 0);

        // Include row if it has activity, is logged, has a planned route, or showDeviationsOnly matches
        if (log || plannedArea || actualArea || dayPkr > 0) {
          auditRows.push({
            key: `${dateKey}_${rep.id}`,
            dateKey,
            rep,
            plannedArea: plannedArea || '—',
            actualArea: actualArea || (hazriStatus === 'off' ? 'OFF' : '—'),
            statusLabel,
            hazriStatus,
            isDeviation,
            deviationNote,
            calls: log?.callsCount || 0,
            productive: log?.productiveCalls || 0,
            dayPkr,
          });
        }
      });

      const rangeDistPkr = distributionSales
        .filter((s) => {
          const d = s.isoDate || s.date || '';
          if (!d || d < reportFrom || d > reportTo) return false;
          const companies = rep.companies.map((c) => c.toUpperCase());
          const comp = (s.company || 'LISKO').toUpperCase();
          if (companies.length > 0 && !companies.includes(comp)) return false;
          if (rep.areas.length > 0 && !rep.areas.includes(s.custAdd1) && !rep.areas.includes(s.custAdd2)) {
            return false;
          }
          if (!rep.allItems && rep.selectedProdCodes.length > 0 && !rep.selectedProdCodes.includes(s.prodCode)) {
            return false;
          }
          return true;
        })
        .reduce((sum, s) => sum + s.netValue, 0);

      const rangeBookedPkr = bookerOrders
        .filter(
          (o) =>
            o.status !== 'cancelled' &&
            o.orderDate >= reportFrom &&
            o.orderDate <= reportTo &&
            (o.repId === rep.id || o.bookerName.trim().toLowerCase() === rep.repName.trim().toLowerCase())
        )
        .reduce((sum, o) => sum + o.totalTpValue, 0);

      return {
        rep,
        todayRoute: getScheduledAreaForDate(rep, todayStr),
        hazirDays,
        offDays,
        ghairHazirDays,
        deviationCount,
        totalCalls,
        productiveCalls,
        bookedPkr: rangeBookedPkr,
        confirmedPkr: rangeDistPkr,
      };
    });

    return {
      customRangeSummaryRows: summaryList,
      planVsActualAuditRows: showDeviationsOnly ? auditRows.filter((r) => r.isDeviation) : auditRows,
    };
  }, [
    salesReps,
    repLocations,
    attendanceLogs,
    distributionSales,
    bookerOrders,
    reportFrom,
    reportTo,
    reportRepFilter,
    reportDates,
    todayStr,
    showDeviationsOnly,
  ]);

  const handleCenterOn = (lat: number, lng: number, key?: string) => {
    setCameraProps({ center: { lat, lng }, zoom: 15 });
    if (key) setSelectedPinKey(key);
  };

  const handleUsePingAsHome = (rep: SalesRep) => {
    const matchedPing =
      repLocations.find((p) => p.repId === rep.id) ||
      repLocations.find((p) => p.repName.toLowerCase() === rep.repName.toLowerCase());
    if (!matchedPing) {
      setFeedback({
        kind: 'error',
        text: `No live GPS ping found for ${rep.repName} yet. Ask them to share GPS from Mobile App or enter Lat/Lng manually.`,
      });
      return;
    }
    setHomeLatInput(String(matchedPing.lat));
    setHomeLngInput(String(matchedPing.lng));
    setFeedback({
      kind: 'success',
      text: `Loaded ${rep.repName}'s current GPS (${matchedPing.lat.toFixed(5)}, ${matchedPing.lng.toFixed(5)}). Click Save Home Fence to confirm.`,
    });
  };

  const handleSaveHomeFence = async (e: React.FormEvent) => {
    e.preventDefault();
    const rep = salesReps.find((r) => r.id === editingRepId);
    if (!rep) {
      setFeedback({ kind: 'error', text: 'Select a Sales Rep / MR first.' });
      return;
    }
    const lat = Number(homeLatInput);
    const lng = Number(homeLngInput);
    const radius = Number(homeRadiusInput) || 150;

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setFeedback({ kind: 'error', text: 'Enter valid Latitude (-90..90) and Longitude (-180..180).' });
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      await updateSalesRepHomeFence(actor, rep, {
        homeLat: lat,
        homeLng: lng,
        homeRadiusMeters: radius,
        homeLabel: homeLabelInput.trim() || `${rep.repName} Home`,
      });
      await onReload();
      setCameraProps({ center: { lat, lng }, zoom: 15 });
      setFeedback({
        kind: 'success',
        text: `Home Geofence saved for ${rep.repName} (${radius}m radius). Inside this zone = Ghair Hazir (At Home).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save home geofence.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTourPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const rep = salesReps.find((r) => r.id === tourRepId);
    if (!rep) {
      setFeedback({ kind: 'error', text: 'Select a Sales Rep / MR first.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await updateSalesRepWeeklySchedule(actor, rep, scheduleDraft);
      await onReload();
      setFeedback({
        kind: 'success',
        text: `Weekly Tour Plan updated for ${rep.repName}. Today's area route now shows automatically on their mobile & desktop screen.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save weekly tour plan.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOverrideHazri = async (
    log: AttendanceLog,
    nextStatus: 'hazir' | 'ghair_hazir' | 'off'
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateAttendanceHazriOverride(actor, log, nextStatus);
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update hazri status.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMarkRepStatus = async (
    rep: SalesRep,
    nextStatus: 'hazir' | 'ghair_hazir' | 'off',
    matchedUid?: string
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      await setRepAttendanceDayStatus(actor, rep, selectedDate, nextStatus, matchedUid);
      setFeedback({
        kind: 'success',
        text: `${rep.repName} (${selectedDate}) marked as ${
          nextStatus === 'off' ? 'OFF' : nextStatus === 'hazir' ? 'HAZIR' : 'GHAIR HAZIR'
        }.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update status.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Navigation className="w-4 h-4 text-blue-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Live Field GPS, Weekly Tour Plan &amp; Daily Working / 9 AM Hazri
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Har boy ka rozana working hisab, weekday area schedule (maslan Mon: Hangu, Wed: Thall / Doaba), OFF days aur 9:00 AM fingerprint hazri ek hi screen par.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={showHomePins}
              onChange={(e) => setShowHomePins(e.target.checked)}
            />
            <span>Show Home Geofences</span>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={onReload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Live Data</span>
          </button>
          {onOpenOfficeGeofence && (
            <button
              type="button"
              onClick={onOpenOfficeGeofence}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Store &amp; Office Hazri</span>
            </button>
          )}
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

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">In Field Work (Live)</div>
          <div className="font-mono text-2xl font-bold text-green-700 tabular-nums mt-1">
            {summary.fieldLive}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Outside home geofence</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">At Home · Ghair Hazir</div>
          <div className="font-mono text-2xl font-bold text-red-700 tabular-nums mt-1">
            {summary.atHomeLive}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Inside home GPS radius</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Hazir ({selectedDate})</div>
          <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {summary.hazirToday}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Fingerprint + field verified</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">OFF / Leave ({selectedDate})</div>
          <div className="font-mono text-2xl font-bold text-blue-700 tabular-nums mt-1">
            {summary.offToday}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Approved OFF day</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Ghair Hazir ({selectedDate})</div>
          <div className="font-mono text-2xl font-bold text-amber-700 tabular-nums mt-1">
            {summary.ghairHazirToday}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">At home / marked absent</div>
        </div>
      </div>

      {/* Interactive Google Map + Live Rep List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-700" />
              <span>Live Field Map</span>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-green-700 inline-block rounded-sm" />
                <span>Field Work (Hazir)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-red-600 inline-block rounded-sm" />
                <span>At Home (Ghair Hazir)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-blue-700 inline-block rounded-sm" />
                <span>Home Fence</span>
              </span>
            </div>
          </div>

          {!MAPS_API_KEY || quotaExceeded ? (
            <div className="p-8 text-center bg-slate-50 space-y-2 h-[420px] flex flex-col items-center justify-center">
              <MapPin className="w-8 h-8 text-slate-400" />
              <div className="text-sm font-semibold text-slate-800">
                {quotaExceeded
                  ? 'Google Maps Daily Free Demo Quota Reached'
                  : 'Google Maps API Key Not Found'}
              </div>
              <p className="text-xs text-slate-500 max-w-md">
                Live GPS coordinates, Home vs Field geofencing, Tour Plan, and 9 AM Fingerprint Attendance still continue working below in real time.
              </p>
            </div>
          ) : (
            <div className="w-full h-[440px]">
              <APIProvider apiKey={MAPS_API_KEY} libraries={['marker']}>
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  {...cameraProps}
                  onCameraChanged={handleCameraChanged}
                  gestureHandling="greedy"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  style={{ width: '100%', height: '100%' }}
                >
                  {repLocations.map((ping) => (
                    <RepMarkerWithInfo
                      key={`loc_${ping.uid}`}
                      ping={ping}
                      isSelected={selectedPinKey === `loc_${ping.uid}`}
                      onSelect={() => setSelectedPinKey(`loc_${ping.uid}`)}
                      onClose={() => setSelectedPinKey(null)}
                    />
                  ))}

                  {showHomePins &&
                    salesReps.map((rep) => (
                      <HomeFenceMarker
                        key={`home_${rep.id}`}
                        rep={rep}
                        isSelected={selectedPinKey === `home_${rep.id}`}
                        onSelect={() => setSelectedPinKey(`home_${rep.id}`)}
                        onClose={() => setSelectedPinKey(null)}
                      />
                    ))}
                </GoogleMap>
              </APIProvider>
            </div>
          )}
        </section>

        {/* Live Reps Status Panel */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Live Boys Status ({repLocations.length})
            </h3>
            <p className="text-xs text-slate-500">Click any boy to zoom to their GPS pin</p>
          </div>
          <div className="divide-y divide-slate-200 overflow-y-auto max-h-[440px]">
            {repLocations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No staff member has shared live GPS yet. Once staff tap <strong>9 AM / 5 PM Hazri &amp; Live GPS</strong> on their phone, they appear here immediately with Battery % and Network.
              </div>
            ) : (
              repLocations.map((ping) => {
                const isAtHome = ping.isAtHome || ping.workStatus === 'at_home';
                const matchedRep = salesReps.find((r) => r.id === ping.repId);
                const todayRoute = getScheduledAreaForDate(matchedRep, todayStr);
                return (
                  <button
                    key={ping.uid}
                    type="button"
                    onClick={() => handleCenterOn(ping.lat, ping.lng, `loc_${ping.uid}`)}
                    className="w-full text-left p-4 hover:bg-slate-50 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {ping.repName}
                        {ping.userRole ? (
                          <span className="ml-1.5 text-[10px] font-mono text-slate-400 uppercase">
                            [{ping.userRole}]
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          isAtHome ? 'text-red-700' : 'text-green-700'
                        }`}
                      >
                        {isAtHome ? 'At Home (Ghair Hazir)' : 'Field Work (Hazir)'}
                      </span>
                    </div>
                    {todayRoute && (
                      <div className="text-[11px] font-medium text-blue-700">
                        Today&apos;s Tour Route: {todayRoute}
                      </div>
                    )}
                    {(typeof ping.batteryPct === 'number' || ping.networkType) && (
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-700">
                        {typeof ping.batteryPct === 'number' && (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              ping.batteryPct <= 20 ? 'text-red-700 font-semibold' : 'text-slate-700'
                            }`}
                          >
                            <BatteryCharging className="w-3.5 h-3.5" />
                            <span>
                              {ping.batteryPct}%{ping.batteryCharging ? '⚡' : ''}
                            </span>
                          </span>
                        )}
                        {ping.networkType && (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              ping.isOnline === false ? 'text-red-700' : 'text-slate-700'
                            }`}
                          >
                            <Wifi className="w-3.5 h-3.5" />
                            <span>
                              {ping.isOnline === false ? 'Offline' : ping.networkType}
                              {typeof ping.downlinkMbps === 'number' ? ` · ${ping.downlinkMbps} Mbps` : ''}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                      <span>
                        {ping.lat.toFixed(4)}, {ping.lng.toFixed(4)}
                      </span>
                      <span>{new Date(ping.lastPingAt).toLocaleTimeString()}</span>
                    </div>
                    {typeof ping.distanceFromHomeMeters === 'number' && (
                      <div className="text-[11px] text-slate-600">
                        {ping.distanceFromHomeMeters}m from Home
                        {typeof ping.speedKmh === 'number' && ping.speedKmh > 0
                          ? ` · ${ping.speedKmh} km/h`
                          : ''}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Weekly Tour Plan Setup (Mon: Hangu, Wed: Thall / Doaba, etc.) */}
      {canManage && salesReps.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-blue-700" />
                <span>Weekly Area Tour Plan Setup (Monday Hangu · Budh Thall / Doaba · OFF Day)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Har din ka area set karein. Jis din koi MR off ho wahan <strong>OFF</strong> likhein ya OFF button dabayein; 9 AM reminder aur schedule khud update hoga.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={tourRepId}
                onChange={(e) => setTourRepId(e.target.value)}
                aria-label="Select MR for tour plan"
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
              >
                {salesReps.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.repName} ({r.repCode})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <form onSubmit={handleSaveTourPlan} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
              {WEEK_DAYS_LIST.map((day) => {
                const val = scheduleDraft[day.key] || '';
                const isOff = val.trim().toUpperCase() === 'OFF';
                return (
                  <div key={day.key} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <label className="text-[11px] font-semibold text-slate-700">{day.label}</label>
                      <button
                        type="button"
                        onClick={() =>
                          setScheduleDraft((prev) => ({
                            ...prev,
                            [day.key]: isOff ? '' : 'OFF',
                          }))
                        }
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                          isOff
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        OFF
                      </button>
                    </div>
                    <input
                      type="text"
                      value={val}
                      onChange={(e) =>
                        setScheduleDraft((prev) => ({ ...prev, [day.key]: e.target.value }))
                      }
                      placeholder={
                        day.key === 'mon'
                          ? 'Hangu'
                          : day.key === 'wed'
                          ? 'Thall / Doaba'
                          : day.key === 'sun'
                          ? 'OFF'
                          : 'Area name...'
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  setScheduleDraft((prev) => ({
                    ...prev,
                    mon: prev.mon || 'Hangu',
                    tue: prev.tue || 'Kohat',
                    wed: prev.wed || 'Thall / Doaba',
                    thu: prev.thu || 'Hangu / Lachi',
                    fri: prev.fri || 'Kohat Cantt',
                    sat: prev.sat || 'Bazar / Recovery',
                    sun: 'OFF',
                  }))
                }
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg"
              >
                Fill Sample Week (Mon: Hangu, Wed: Thall/Doaba, Sun: OFF)
              </button>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Weekly Tour Plan</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Configure Home Geofence per Rep */}
      {canManage && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Home className="w-4 h-4 text-blue-700" />
                <span>Home Geofence Setup (Ghar Py Ho Tu Ghair Hazir)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Har boy ke ghar ke GPS coordinates set karein. Jab boy is radius ke andar hoga, attendance aur live status khud <strong>Ghair Hazir (At Home)</strong> dikhayega.
              </p>
            </div>
            {editingRepId && (
              <button
                type="button"
                onClick={() => {
                  const rep = salesReps.find((r) => r.id === editingRepId);
                  if (rep) handleUsePingAsHome(rep);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg self-start"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Use Boy&apos;s Current GPS as Home</span>
              </button>
            )}
          </div>

          {salesReps.length === 0 ? (
            <div className="text-xs text-slate-500">
              Add your field boys / MRs under <strong>MR &amp; Rep Targets</strong> first to assign their Home Geofence coordinates.
            </div>
          ) : (
            <form onSubmit={handleSaveHomeFence} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Field Boy / MR</label>
                <select
                  value={editingRepId}
                  onChange={(e) => setEditingRepId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {salesReps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.repName} ({r.repCode}){typeof r.homeLat === 'number' ? ' · Home Set' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Home Latitude</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={homeLatInput}
                  onChange={(e) => setHomeLatInput(e.target.value)}
                  placeholder="33.586900"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Home Longitude</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={homeLngInput}
                  onChange={(e) => setHomeLngInput(e.target.value)}
                  placeholder="71.441400"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Radius (Meters)</label>
                <input
                  type="number"
                  min={30}
                  max={5000}
                  required
                  value={homeRadiusInput}
                  onChange={(e) => setHomeRadiusInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Home Fence</span>
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Daily Roster: Working Hisab, Scheduled Route, 9 AM Hazri & OFF Day Control */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Fingerprint className="w-4 h-4 text-blue-700" />
              <span>Daily Working Hisab &amp; 9:00 AM Hazri / OFF Register ({selectedDate})</span>
            </h3>
            <p className="text-xs text-slate-500">
              On Time ≤ 09:15 AM · Scheduled Area (Tour Plan) vs Visited Area · Calls, Orders, Sales &amp; OFF Days
            </p>
          </div>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            aria-label="Filter attendance date"
            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Boy / MR</th>
                <th className="py-2.5 px-4 font-medium">Tour Route</th>
                <th className="py-2.5 px-4 font-medium">Visited Area</th>
                <th className="py-2.5 px-4 font-medium">Check-In</th>
                <th className="py-2.5 px-4 font-medium text-right">Calls / Prod</th>
                <th className="py-2.5 px-4 font-medium text-right">Day Sales (PKR)</th>
                <th className="py-2.5 px-4 font-medium">Hazri / OFF</th>
                {canManage && <th className="py-2.5 px-4 font-medium text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {dailyRosterRows.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 8 : 7} className="py-8 text-center text-slate-500">
                    No staff attendance records available yet.
                  </td>
                </tr>
              ) : (
                dailyRosterRows.map(({ subject, rep, matchedPing, log, scheduledArea, isScheduledOff, salesStats }) => {
                  const statusLabel = log
                    ? log.hazriStatus === 'off'
                      ? 'OFF'
                      : log.hazriStatus === 'hazir'
                      ? 'HAZIR (Field)'
                      : 'GHAIR HAZIR'
                    : isScheduledOff
                    ? 'OFF (Scheduled)'
                    : 'Not Logged Yet';
                  const statusColor =
                    log?.hazriStatus === 'hazir'
                      ? 'text-green-700'
                      : log?.hazriStatus === 'off' || isScheduledOff
                      ? 'text-blue-700'
                      : log?.hazriStatus === 'ghair_hazir'
                      ? 'text-red-700'
                      : 'text-slate-400';

                  const daySalesPkr = salesStats.confirmedPkr + salesStats.bookedPkr;

                  return (
                    <tr key={subject.key} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{subject.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {subject.code} · {subject.roleLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-700">
                        {log?.plannedArea || scheduledArea || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">
                        <div>{log?.visitedArea || (log?.hazriStatus === 'off' ? 'OFF' : '—')}</div>
                        {log?.dailyWorkSummary && (
                          <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                            {log.dailyWorkSummary}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums">
                        {log ? (
                          <div className="space-y-0.5">
                            <div>
                              <span>9AM: {log.checkInTime}</span>
                              {log.windowStatus !== 'off' && (
                                <span
                                  className={`ml-1 text-[10px] font-semibold ${
                                    log.windowStatus === 'on_time' ? 'text-green-700' : 'text-amber-700'
                                  }`}
                                >
                                  ({log.windowStatus === 'on_time' ? 'On Time' : 'Late'})
                                </span>
                              )}
                            </div>
                            {log.cp5pmTime && (
                              <div className="text-[11px] text-blue-700 font-semibold">
                                5PM CP: {log.cp5pmTime}
                              </div>
                            )}
                            {(typeof log.batteryPct === 'number' || log.networkType) && (
                              <div className="text-[10px] text-slate-500">
                                {typeof log.batteryPct === 'number' ? `Bat ${log.batteryPct}%` : ''}
                                {typeof log.batteryPct === 'number' && log.networkType ? ' · ' : ''}
                                {log.networkType || ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {log && (log.callsCount || log.productiveCalls)
                          ? `${log.callsCount || 0} / ${log.productiveCalls || 0}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {daySalesPkr > 0 ? formatMoney(daySalesPkr, 'PKR') : '—'}
                      </td>
                      <td className={`py-2.5 px-4 font-semibold ${statusColor}`}>{statusLabel}</td>
                      {canManage && (
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            {log ? (
                              <>
                                {log.hazriStatus !== 'hazir' && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleOverrideHazri(log, 'hazir')}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-green-800 bg-green-50 border border-green-200 rounded hover:bg-green-100"
                                  >
                                    <UserCheck className="w-3 h-3" />
                                    <span>Hazir</span>
                                  </button>
                                )}
                                {log.hazriStatus !== 'off' && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleOverrideHazri(log, 'off')}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100"
                                  >
                                    <Coffee className="w-3 h-3" />
                                    <span>OFF</span>
                                  </button>
                                )}
                                {log.hazriStatus !== 'ghair_hazir' && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleOverrideHazri(log, 'ghair_hazir')}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                                  >
                                    <UserX className="w-3 h-3" />
                                    <span>Absent</span>
                                  </button>
                                )}
                                {typeof log.lat === 'number' && typeof log.lng === 'number' && (
                                  <button
                                    type="button"
                                    onClick={() => handleCenterOn(log.lat!, log.lng!)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>Map</span>
                                  </button>
                                )}
                              </>
                            ) : rep ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleMarkRepStatus(rep, 'hazir', matchedPing?.uid)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-green-800 bg-green-50 border border-green-200 rounded hover:bg-green-100"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  <span>Hazir</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleMarkRepStatus(rep, 'off', matchedPing?.uid)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100"
                                >
                                  <Coffee className="w-3 h-3" />
                                  <span>Mark OFF</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleMarkRepStatus(rep, 'ghair_hazir', matchedPing?.uid)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                                >
                                  <UserX className="w-3 h-3" />
                                  <span>Absent</span>
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-400">Mobile Check-In Only</span>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Complete Attendance Sheet: All Staff (Including Yasir, Admin, Managers & MRs) + Individual Sheet */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-700" />
                <span>Attendance Sheet — All Staff &amp; Individual ({sheetFrom} → {sheetTo})</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Har din ka record ke kaun kis din kidhar tha (Admin, Managers, Yasir aur tamam MRs · 9 AM &amp; 5 PM CP + Location + Battery/Net).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSheetTab('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    sheetTab === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Staff Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setSheetTab('individual')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    sheetTab === 'individual'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Individual Sheet
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
              <input
                type="date"
                value={sheetFrom}
                onChange={(e) => setSheetFrom(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
              <input
                type="date"
                value={sheetTo}
                onChange={(e) => setSheetTo(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            {sheetTab === 'individual' && (
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Select Staff / Boy</label>
                <select
                  value={selectedIndividualKey}
                  onChange={(e) => setSelectedIndividualKey(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {unifiedStaffSubjects.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name} ({s.roleLabel})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={`flex items-center justify-end gap-2 ${sheetTab === 'all' ? 'lg:col-span-3' : ''}`}>
              <button
                type="button"
                onClick={() => {
                  if (sheetTab === 'all') {
                    const headers = [
                      'Staff Name',
                      'Role',
                      'Hazir',
                      'OFF',
                      'Ghair Hazir',
                      '9 AM CP',
                      '5 PM CP',
                      ...sheetDates,
                    ];
                    const rows = attendanceSheetData.allStaffRows.map((row) => [
                      row.subject.name,
                      row.subject.roleLabel,
                      row.hazirDays,
                      row.offDays,
                      row.ghairHazirDays,
                      row.cp9Count,
                      row.cp5Count,
                      ...row.dayCells.map((c) => `${c.status.toUpperCase()} (${c.locationShort})`),
                    ]);
                    exportReportToExcel(`attendance_all_staff_${sheetFrom}_${sheetTo}`, 'All Staff Attendance', headers, rows);
                  } else if (attendanceSheetData.activeSubject) {
                    const headers = ['Date', 'Tour Plan', 'Visited / Billed Area', '9 AM CP', '5 PM CP', 'Battery', 'Network', 'Sales PKR', 'Status'];
                    const rows = attendanceSheetData.individualRows.map((r) => [
                      r.dateKey,
                      r.plannedArea,
                      r.visitedArea,
                      r.log?.checkInTime || '—',
                      r.log?.cp5pmTime || '—',
                      typeof r.log?.batteryPct === 'number' ? `${r.log.batteryPct}%` : '—',
                      r.log?.networkType || '—',
                      Math.round(r.daySales),
                      r.status.toUpperCase(),
                    ]);
                    exportReportToExcel(
                      `attendance_${attendanceSheetData.activeSubject.name.replace(/\s+/g, '_')}_${sheetFrom}_${sheetTo}`,
                      'Individual Attendance',
                      headers,
                      rows
                    );
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (sheetTab === 'all') {
                    const headers = ['Staff Name', 'Role', 'Hazir', 'OFF', 'Ghair Hazir', '9 AM CP', '5 PM CP'];
                    const rows = attendanceSheetData.allStaffRows.map((row) => [
                      row.subject.name,
                      row.subject.roleLabel,
                      row.hazirDays,
                      row.offDays,
                      row.ghairHazirDays,
                      row.cp9Count,
                      row.cp5Count,
                    ]);
                    exportReportToPdf(
                      `attendance_all_staff_${sheetFrom}_${sheetTo}`,
                      companyName,
                      'All-Staff Attendance Summary Sheet',
                      `Range: ${sheetFrom} to ${sheetTo}`,
                      headers,
                      rows
                    );
                  } else if (attendanceSheetData.activeSubject) {
                    const headers = ['Date', 'Planned', 'Visited Area', '9 AM', '5 PM CP', 'Status', 'Sales PKR'];
                    const rows = attendanceSheetData.individualRows.map((r) => [
                      r.dateKey,
                      r.plannedArea,
                      r.visitedArea,
                      r.log?.checkInTime || '—',
                      r.log?.cp5pmTime || '—',
                      r.status.toUpperCase(),
                      Math.round(r.daySales),
                    ]);
                    exportReportToPdf(
                      `attendance_${attendanceSheetData.activeSubject.name.replace(/\s+/g, '_')}_${sheetFrom}_${sheetTo}`,
                      companyName,
                      `Individual Attendance Sheet — ${attendanceSheetData.activeSubject.name}`,
                      `Range: ${sheetFrom} to ${sheetTo}`,
                      headers,
                      rows
                    );
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (sheetTab === 'all') {
                    const headers = ['Staff Name', 'Role', 'Hazir', 'OFF', 'Ghair Hazir', '9 AM CP', '5 PM CP'];
                    const rows = attendanceSheetData.allStaffRows.map((row) => [
                      row.subject.name,
                      row.subject.roleLabel,
                      row.hazirDays,
                      row.offDays,
                      row.ghairHazirDays,
                      row.cp9Count,
                      row.cp5Count,
                    ]);
                    const title = 'All-Staff Attendance Summary Sheet';
                    const subtitle = `Range: ${sheetFrom} to ${sheetTo}`;
                    openWhatsAppPdf({
                      title,
                      subtitle,
                      buildFile: () =>
                        createReportPdfFile(
                          `attendance_all_staff_${sheetFrom}_${sheetTo}`,
                          companyName,
                          title,
                          subtitle,
                          headers,
                          rows
                        ),
                    });
                  } else if (attendanceSheetData.activeSubject) {
                    const subj = attendanceSheetData.activeSubject;
                    const headers = ['Date', 'Planned', 'Visited Area', '9 AM', '5 PM CP', 'Status', 'Sales PKR'];
                    const rows = attendanceSheetData.individualRows.map((r) => [
                      r.dateKey,
                      r.plannedArea,
                      r.visitedArea,
                      r.log?.checkInTime || '—',
                      r.log?.cp5pmTime || '—',
                      r.status.toUpperCase(),
                      Math.round(r.daySales),
                    ]);
                    const title = `Individual Attendance Sheet — ${subj.name}`;
                    const subtitle = `Range: ${sheetFrom} to ${sheetTo}`;
                    const matchedRep = salesReps.find((r) => r.repName.toLowerCase() === subj.name.toLowerCase());
                    openWhatsAppPdf({
                      title,
                      subtitle,
                      suggestedRecipientName: subj.name,
                      suggestedPhone: matchedRep?.phone,
                      buildFile: () =>
                        createReportPdfFile(
                          `attendance_${subj.name.replace(/\s+/g, '_')}_${sheetFrom}_${sheetTo}`,
                          companyName,
                          title,
                          subtitle,
                          headers,
                          rows
                        ),
                    });
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>
        </div>

        {sheetTab === 'all' ? (
          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
                <tr>
                  <th className="py-2.5 px-4 font-medium sticky left-0 bg-slate-50 z-20 min-w-[160px]">Staff Name</th>
                  <th className="py-2.5 px-3 font-medium text-right">Hazir</th>
                  <th className="py-2.5 px-3 font-medium text-right">OFF</th>
                  <th className="py-2.5 px-3 font-medium text-right">Absent</th>
                  <th className="py-2.5 px-3 font-medium text-right">9AM / 5PM</th>
                  {sheetDates.map((d) => (
                    <th key={d} className="py-2 px-2 font-mono text-[10px] font-medium text-center min-w-[92px]">
                      {d.slice(5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {attendanceSheetData.allStaffRows.map((row) => (
                  <tr key={row.subject.key} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 sticky left-0 bg-white z-10 border-r border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedIndividualKey(row.subject.key);
                          setSheetTab('individual');
                        }}
                        className="text-left hover:underline"
                      >
                        <div className="font-semibold text-slate-900">{row.subject.name}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {row.subject.roleLabel}
                          {typeof row.latestPing?.batteryPct === 'number' ? ` · ${row.latestPing.batteryPct}%` : ''}
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-green-700 tabular-nums">
                      {row.hazirDays}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-blue-700 tabular-nums">
                      {row.offDays}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-red-700 tabular-nums">
                      {row.ghairHazirDays}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                      {row.cp9Count}/{row.cp5Count}
                    </td>
                    {row.dayCells.map((c) => {
                      const cls =
                        c.status === 'hazir'
                          ? 'bg-green-50 text-green-900'
                          : c.status === 'off'
                          ? 'bg-blue-50 text-blue-900'
                          : c.status === 'ghair_hazir'
                          ? 'bg-red-50 text-red-900'
                          : 'text-slate-400';
                      return (
                        <td key={c.dateKey} className={`py-1.5 px-2 text-center border-l border-slate-100 ${cls}`}>
                          <div className="text-[10px] font-bold uppercase">
                            {c.status === 'hazir'
                              ? 'Hazir'
                              : c.status === 'off'
                              ? 'OFF'
                              : c.status === 'ghair_hazir'
                              ? 'Absent'
                              : '—'}
                          </div>
                          <div className="text-[10px] truncate max-w-[84px]" title={c.locationShort}>
                            {c.locationShort}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Planned Route</th>
                  <th className="py-2.5 px-4 font-medium">Visited / Billed Location</th>
                  <th className="py-2.5 px-4 font-medium">9:00 AM CP</th>
                  <th className="py-2.5 px-4 font-medium">5:00 PM CP</th>
                  <th className="py-2.5 px-4 font-medium">Battery / Net</th>
                  <th className="py-2.5 px-4 font-medium text-right">Day Sales (PKR)</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {attendanceSheetData.individualRows.map((r) => {
                  const statusText =
                    r.status === 'hazir'
                      ? 'HAZIR'
                      : r.status === 'off'
                      ? 'OFF'
                      : r.status === 'ghair_hazir'
                      ? 'GHAIR HAZIR'
                      : 'Not Marked';
                  const statusCls =
                    r.status === 'hazir'
                      ? 'text-green-700 font-semibold'
                      : r.status === 'off'
                      ? 'text-blue-700 font-semibold'
                      : r.status === 'ghair_hazir'
                      ? 'text-red-700 font-semibold'
                      : 'text-slate-400';
                  return (
                    <tr key={r.dateKey} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-slate-700">{r.dateKey}</td>
                      <td className="py-2.5 px-4 text-slate-600">{r.plannedArea}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{r.visitedArea}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-700">
                        {r.log?.checkInTime || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-blue-700 font-semibold">
                        {r.log?.cp5pmTime || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                        {r.log
                          ? `${typeof r.log.batteryPct === 'number' ? `${r.log.batteryPct}%` : '—'} · ${
                              r.log.networkType || '—'
                            }`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {r.daySales > 0 ? formatMoney(r.daySales, 'PKR') : '—'}
                      </td>
                      <td className={`py-2.5 px-4 ${statusCls}`}>{statusText}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* MR Weekly / Monthly Plan vs. Actual Report (Custom Date Range) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-blue-700" />
                <span>MR Weekly / Monthly Working &amp; Plan vs. Actual Report ({reportFrom} → {reportTo})</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Custom date range working hisab with System Tour Plan vs. Actual visited/billed area deviation alerts (e.g. Plan: Hangu → Actual: Kohat).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  const day = now.getDay();
                  const diffToMon = day === 0 ? 6 : day - 1;
                  const mon = new Date(now);
                  mon.setDate(now.getDate() - diffToMon);
                  setReportFrom(getLocalDateKey(mon));
                  setReportTo(todayStr);
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
              >
                This Week
              </button>
              <button
                type="button"
                onClick={() => {
                  setReportFrom(`${todayStr.slice(0, 7)}-01`);
                  setReportTo(todayStr);
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(1);
                  d.setMonth(d.getMonth() - 1);
                  const y = d.getFullYear();
                  const m = d.getMonth();
                  const first = `${y}-${String(m + 1).padStart(2, '0')}-01`;
                  const lastDay = new Date(y, m + 1, 0).getDate();
                  const last = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
                  setReportFrom(first);
                  setReportTo(last);
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
              >
                Last Month
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
              <input
                type="date"
                value={reportFrom}
                onChange={(e) => setReportFrom(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
              <input
                type="date"
                value={reportTo}
                onChange={(e) => setReportTo(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Filter MR</label>
              <select
                value={reportRepFilter}
                onChange={(e) => setReportRepFilter(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All MRs</option>
                {salesReps.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.repName} ({r.repCode})
                  </option>
                ))}
              </select>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pb-1.5">
              <input
                type="checkbox"
                checked={showDeviationsOnly}
                onChange={(e) => setShowDeviationsOnly(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Plan Deviations Only</span>
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const headers = [
                    'Date',
                    'MR Name',
                    'MR Code',
                    'System Plan',
                    'Actual Area',
                    'Status',
                    'Route Deviation',
                    'Calls (Prod)',
                    'Day Sales (PKR)',
                  ];
                  const rows = planVsActualAuditRows.map((r) => [
                    r.dateKey,
                    r.rep.repName,
                    r.rep.repCode,
                    r.plannedArea,
                    r.actualArea,
                    r.statusLabel,
                    r.isDeviation ? r.deviationNote : 'On Plan',
                    `${r.calls} (${r.productive})`,
                    Math.round(r.dayPkr),
                  ]);
                  exportReportToExcel(`mr_plan_vs_actual_${reportFrom}_${reportTo}`, 'MR Plan vs Actual', headers, rows);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const headers = [
                    'Date',
                    'MR',
                    'System Plan',
                    'Actual Area',
                    'Status',
                    'Deviation',
                    'Day PKR',
                  ];
                  const rows = planVsActualAuditRows.map((r) => [
                    r.dateKey,
                    r.rep.repName,
                    r.plannedArea,
                    r.actualArea,
                    r.statusLabel,
                    r.isDeviation ? r.deviationNote : 'OK',
                    Math.round(r.dayPkr),
                  ]);
                  exportReportToPdf(
                    `mr_plan_vs_actual_${reportFrom}_${reportTo}`,
                    companyName,
                    'MR Weekly / Monthly Plan vs. Actual Route Report',
                    `Range: ${reportFrom} to ${reportTo}`,
                    headers,
                    rows
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const headers = [
                    'Date',
                    'MR',
                    'System Plan',
                    'Actual Area',
                    'Status',
                    'Deviation',
                    'Day PKR',
                  ];
                  const rows = planVsActualAuditRows.map((r) => [
                    r.dateKey,
                    r.rep.repName,
                    r.plannedArea,
                    r.actualArea,
                    r.statusLabel,
                    r.isDeviation ? r.deviationNote : 'OK',
                    Math.round(r.dayPkr),
                  ]);
                  const title = 'MR Weekly / Monthly Plan vs. Actual Route Report';
                  const subtitle = `Range: ${reportFrom} to ${reportTo}`;
                  openWhatsAppPdf({
                    title,
                    subtitle,
                    buildFile: () =>
                      createReportPdfFile(
                        `mr_plan_vs_actual_${reportFrom}_${reportTo}`,
                        companyName,
                        title,
                        subtitle,
                        headers,
                        rows
                      ),
                  });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>
        </div>

        {/* MR Summary Table for Selected Date Range */}
        <div className="overflow-x-auto border-b border-slate-200">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Boy / MR</th>
                <th className="py-2.5 px-4 font-medium">Today&apos;s Route</th>
                <th className="py-2.5 px-4 font-medium text-right">Hazir Days</th>
                <th className="py-2.5 px-4 font-medium text-right">OFF Days</th>
                <th className="py-2.5 px-4 font-medium text-right">Ghair Hazir</th>
                <th className="py-2.5 px-4 font-medium text-right">Plan Deviations</th>
                <th className="py-2.5 px-4 font-medium text-right">Calls (Prod)</th>
                <th className="py-2.5 px-4 font-medium text-right">Mobile Orders</th>
                <th className="py-2.5 px-4 font-medium text-right">Confirmed Sales</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {customRangeSummaryRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-slate-500">
                    No Sales Reps / MRs configured yet.
                  </td>
                </tr>
              ) : (
                customRangeSummaryRows.map((row) => (
                  <tr key={row.rep.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {row.rep.repName}{' '}
                      <span className="font-mono text-slate-400">({row.rep.repCode})</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{row.todayRoute || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-green-700 tabular-nums">
                      {row.hazirDays}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-blue-700 tabular-nums">
                      {row.offDays}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-red-700 tabular-nums">
                      {row.ghairHazirDays}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                      <span className={row.deviationCount > 0 ? 'text-amber-700' : 'text-slate-500'}>
                        {row.deviationCount}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {row.totalCalls} ({row.productiveCalls})
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatMoney(row.bookedPkr, 'PKR')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {formatMoney(row.confirmedPkr, 'PKR')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Date-by-Date Plan vs Actual Deviation Log */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
          Daily Plan vs. Actual Area Log ({planVsActualAuditRows.length} entries)
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 px-4 font-medium">Date</th>
                <th className="py-2 px-4 font-medium">MR</th>
                <th className="py-2 px-4 font-medium">System Weekly Plan</th>
                <th className="py-2 px-4 font-medium">Actual Visited / Billed</th>
                <th className="py-2 px-4 font-medium">Status</th>
                <th className="py-2 px-4 font-medium">Plan Check</th>
                <th className="py-2 px-4 font-medium text-right">Day Sales (PKR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {planVsActualAuditRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No records or deviations found in {reportFrom} → {reportTo}.
                  </td>
                </tr>
              ) : (
                planVsActualAuditRows.map((row) => (
                  <tr key={row.key} className={row.isDeviation ? 'bg-amber-50/60' : 'hover:bg-slate-50'}>
                    <td className="py-2 px-4 font-mono text-slate-700">{row.dateKey}</td>
                    <td className="py-2 px-4 font-medium text-slate-900">{row.rep.repName}</td>
                    <td className="py-2 px-4 text-slate-700">{row.plannedArea}</td>
                    <td className="py-2 px-4 text-slate-900 font-medium">{row.actualArea}</td>
                    <td className="py-2 px-4 font-mono text-[11px] font-semibold text-slate-700">
                      {row.statusLabel}
                    </td>
                    <td className="py-2 px-4">
                      {row.isDeviation ? (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>{row.deviationNote}</span>
                        </span>
                      ) : (
                        <span className="text-slate-500">On Plan</span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {row.dayPkr > 0 ? formatMoney(row.dayPkr, 'PKR') : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <FieldTrackingHistoryPanel
        role={role}
        companyName={companyName || 'Al-Harram'}
        selectedDate={selectedDate}
        bookerOrders={bookerOrders}
        mapsApiKey={MAPS_API_KEY}
        quotaExceeded={quotaExceeded}
      />
    </div>
  );
}
