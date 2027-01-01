import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Smartphone,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  Copy,
  Check,
  FileCheck2,
  XCircle,
  Search,
  ShoppingBag,
  BarChart2,
  ClipboardList,
  Mail,
  Send,
  Clock,
  Fingerprint,
  MapPin,
  Navigation,
  Bell,
  BellRing,
  CalendarDays,
  Coffee,
  Briefcase,
  WifiOff,
  BatteryCharging,
  Wifi,
  Download,
  TrendingUp,
  Users,
  X,
  RotateCcw,
  Layers,
  GitMerge,
  Lock,
  BookOpen,
  Wallet,
} from 'lucide-react';
import {
  AccountOnMode,
  AttendanceLog,
  BookerOrder,
  BookerOrderLine,
  CCVDocument,
  CCVInvoiceLock,
  Customer,
  DistributionSale,
  Invoice,
  ItemNetRate,
  ORG_ID,
  OrgSettings,
  PartyLedgerNote,
  PharmaReturn,
  PRINCIPAL_COMPANIES,
  Product,
  RecoveryVoucher,
  RepLocationPing,
  SalesRep,
  SalesRepTarget,
  UserRole,
  getEffectiveCompanies,
} from '../../types/erp';
import { calcMrpFromTp, calcTpFromMrp, formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  findPartyInDirectory,
  matchesPartyFilter,
  resolveDualAccountSelection,
} from '../../lib/dualAccount';
import {
  ActorContext,
  WEEK_DAYS_LIST,
  convertBookerOrderToInvoice,
  createBookerOrder,
  deleteBookerOrder,
  evaluateHomeVsField,
  evaluateOrdersMergeEligibility,
  getBookerOrderClosedCcv,
  getLocalDateKey,
  getScheduledAreaForDate,
  getWeekdayKeyForDate,
  markDailyWorkOrOff,
  markRepEmailDispatched,
  mergeBookerOrders,
  recordEveningCpAttendance,
  recordFingerprintAttendance,
  updateBookerOrderStatus,
  upsertRepLocationPing,
} from '../../lib/erpService';
import {
  checkStockBatchExpiryLines,
  validateStockLine,
} from '../../lib/batchExpiryGuard';
import {
  captureCurrentPosition,
  checkBiometricSupport,
  enrollDeviceFingerprint,
  verifyDeviceFingerprint,
} from '../../lib/biometricAttendance';
import {
  getNotificationPermission,
  isFivePmReminderDue,
  isNineAmReminderDue,
  isNotificationSupported,
  requestAttendanceNotificationPermission,
  sendAttendanceNotification,
} from '../../lib/attendanceReminder';
import { readDeviceTelemetry, DeviceTelemetry } from '../../lib/deviceTelemetry';
import { exportAutoMailStyledExcel, getPerformanceGrade } from '../../lib/importExport';
import { enqueueOfflineAction, isLikelyOfflineError } from '../../lib/offlineQueue';
import { useOnlineStatus } from '../../lib/usePWAInstall';
import { PWAInstallButton } from '../PWAInstallButton';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useMenuPresence } from '../../hooks/useMenuPresence';
import { getOrCreateDeviceCode } from '../../lib/multiUserSafetyEngine';
import { calcDiscountAmountFromPct } from '../../lib/opsEnhancementsEngine';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesItemMatchRepScope,
  doesSaleMatchGroupFilter,
  formatAssignedGroupsLabel,
  resolveItemGroup,
} from '../../lib/itemGroups';
import {
  BookerMultipleReceiptsTab,
  BookerReturnsCreditNotesTab,
} from './BookerReadOnlyViews';
import { BookerLedgerBalanceTab } from './BookerLedgerBalanceTab';
import { BookerShopCheckInCard } from './BookerShopCheckInCard';
import { BookerMobileKpiStrip } from './BookerMobileKpiStrip';
import {
  TRACKING_QUEUE_EVENT,
  detectFakeGpsRisk,
  getOfflineTrackingQueueCounts,
  isWithinDutyHours,
  saveOfflineAlert,
  saveOfflineBreadcrumb,
  syncOfflineTrackingToServer,
} from '../../lib/fieldTrackingEngine';
import {
  collectAvailableAreas,
  computeSalesmanAreaSnapshot,
  matchesAssignedAreas,
  parseAreaList,
} from '../../lib/salesmanPortalEngine';
import { getActiveBearerToken, resolveApiUrl } from '../../lib/serverAuthClient';
import { exportOrdersAsHaramkhtTxt } from '../../lib/bookerTxtExport';

interface MobileBookerViewProps {
  role: UserRole;
  actor: ActorContext;
  userEmail?: string;
  staffRepId?: string;
  settings: OrgSettings;
  customers: Customer[];
  products: Product[];
  distributionSales: DistributionSale[];
  itemRates: ItemNetRate[];
  salesReps: SalesRep[];
  salesRepTargets: SalesRepTarget[];
  bookerOrders: BookerOrder[];
  attendanceLogs: AttendanceLog[];
  repLocations: RepLocationPing[];
  partyLedgerNotes?: PartyLedgerNote[];
  recoveryVouchers?: RecoveryVoucher[];
  pharmaReturns?: PharmaReturn[];
  invoices?: Invoice[];
  ccvs?: CCVDocument[];
  ccvInvoiceLocks?: CCVInvoiceLock[];
  onReload: () => Promise<void>;
  onOpenMrSales?: () => void;
}

interface PartyOption {
  custCode: string;
  custName: string;
  address: string;
}

interface CatalogOption {
  prodCode: string;
  prodName: string;
  company: string;
  itemGroup?: string;
  mrp: number;
  tpRate: number;
}

type BookerTab = 'dashboard' | 'order' | 'ledger' | 'queue' | 'returns' | 'receipts';

function getMonthPacing(monthKey: string) {
  const [yStr, mStr] = (monthKey || new Date().toISOString().slice(0, 7)).split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();

  const now = new Date();
  const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let elapsedDays = daysInMonth;
  if (monthKey === currentKey) elapsedDays = Math.max(1, now.getDate());
  else if (monthKey > currentKey) elapsedDays = 1;

  const remainingDays = Math.max(0, daysInMonth - elapsedDays);
  const elapsedPct = Number(((elapsedDays / daysInMonth) * 100).toFixed(1));
  return { daysInMonth, elapsedDays, remainingDays, elapsedPct };
}

function getRemark(pct: number): {
  label: string;
  tone: 'green' | 'amber' | 'red';
} {
  const grade = getPerformanceGrade(pct);
  const tone: 'green' | 'amber' | 'red' =
    grade.label === 'Very Good' || grade.label === 'Good'
      ? 'green'
      : grade.label === 'Average'
      ? 'amber'
      : 'red';
  return { label: grade.label, tone };
}

function ProgressRing({ pct, colorClass }: { pct: number; colorClass: string }) {
  const clamped = Math.min(100, Math.max(0, pct));
  const r = 30;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;

  return (
    <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
      <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
          className="text-slate-100"
        />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
          strokeLinecap="butt"
          strokeDasharray={c}
          strokeDashoffset={offset}
          className={colorClass}
        />
      </svg>
      <span className="absolute font-mono text-sm font-bold text-slate-900 tabular-nums">
        {pct.toFixed(0)}%
      </span>
    </div>
  );
}

export function MobileBookerView({
  role,
  actor,
  userEmail = '',
  staffRepId = '',
  settings,
  customers,
  products,
  distributionSales,
  itemRates,
  salesReps,
  salesRepTargets,
  bookerOrders,
  attendanceLogs,
  repLocations,
  partyLedgerNotes = [],
  recoveryVouchers = [],
  pharmaReturns = [],
  invoices = [],
  ccvs = [],
  ccvInvoiceLocks = [],
  onReload,
  onOpenMrSales,
}: MobileBookerViewProps) {
  const canConvert = rbac.canConvertBookerOrder(role);
  const canDelete = rbac.canDeleteRecord(role);
  const canOverrideSettlement = rbac.canChangeInvoiceSettlementAccount(role);
  const isTargetOnlyMode = role === 'employee';
  const isOnline = useOnlineStatus();
  const menuPeers = useMenuPresence('booker', actor.displayName);
  const [selectedMergeIds, setSelectedMergeIds] = useState<string[]>([]);
  const [confirmingMerge, setConfirmingMerge] = useState(false);
  const [convertModalOrder, setConvertModalOrder] = useState<BookerOrder | null>(null);
  const [convertSalesman, setConvertSalesman] = useState('');
  const [convertLines, setConvertLines] = useState<
    Array<{
      prodCode: string;
      prodName: string;
      qty: number;
      tpRate: number;
      batchExp: string;
      bonus: number;
      discPct: number;
    }>
  >([]);
  const todayStr = getLocalDateKey();
  const todayWeekdayKey = getWeekdayKeyForDate(todayStr);
  const defaultMonth = todayStr.slice(0, 7);

  const [activeTab, setActiveTab] = useState<BookerTab>('dashboard');
  const [ledgerInitialSubTab, setLedgerInitialSubTab] = useState<
    'balances' | 'party_ledger' | 'total_ledger'
  >('balances');
  const [serverAssignedAreas, setServerAssignedAreas] = useState<string[]>([]);
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [reportFromDate, setReportFromDate] = useState('');
  const [reportToDate, setReportToDate] = useState('');
  const [reportGroupFilter, setReportGroupFilter] = useState('ALL');
  const [busy, setBusy] = useState(false);
  const [attendanceBusy, setAttendanceBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [graphMode, setGraphMode] = useState<'overview' | 'items'>('overview');

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );
  const isCustomDateRange = Boolean(reportFromDate || reportToDate);
  const reportPeriodLabel = isCustomDateRange
    ? `${reportFromDate || 'Start'} to ${reportToDate || 'Latest'}`
    : selectedMonth;

  // 9 AM & 5 PM CP Notification Permission + Optimistic Offline Log State
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [optimisticTodayLog, setOptimisticTodayLog] = useState<AttendanceLog | null>(null);

  // Daily Working / OFF Form State
  const [visitedAreaInput, setVisitedAreaInput] = useState('');
  const [callsCountInput, setCallsCountInput] = useState('0');
  const [productiveCallsInput, setProductiveCallsInput] = useState('0');
  const [workSummaryInput, setWorkSummaryInput] = useState('');

  useUnsavedWorkGuard(
    'mobile_booker_view',
    'Daily Work / Mobile Booker',
    Boolean(visitedAreaInput.trim() || workSummaryInput.trim())
  );

  // Biometric fingerprint, device battery/network telemetry & live GPS tracking state
  const [biometricEnrolled, setBiometricEnrolled] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [liveGpsEnabled, setLiveGpsEnabled] = useState(false);
  const [liveGpsReading, setLiveGpsReading] = useState<RepLocationPing | null>(null);
  const [deviceTelemetry, setDeviceTelemetry] = useState<DeviceTelemetry>({ isOnline: true });
  const [pendingTrackingCount, setPendingTrackingCount] = useState(0);
  const [syncingTracking, setSyncingTracking] = useState(false);
  const lastPingWriteRef = useRef<{ ts: number; lat: number; lng: number } | null>(null);
  const lastBreadcrumbRef = useRef<{ lat: number; lng: number; recordedAt: string } | null>(null);
  const lastLowBatteryAlertRef = useRef<number>(0);
  const lastGpsOffAlertRef = useRef<number>(0);

  // Matched MR profile for logged-in user (prioritize explicit staffRepId link)
  const matchedOwnRep = useMemo(() => {
    if (staffRepId) {
      const byId = salesReps.find((r) => r.id === staffRepId);
      if (byId) return byId;
    }
    const cleanEmail = userEmail.trim().toLowerCase();
    const cleanName = actor.displayName.trim().toLowerCase();
    return (
      salesReps.find(
        (r) =>
          (cleanEmail && r.email.trim().toLowerCase() === cleanEmail) ||
          (cleanName && r.repName.trim().toLowerCase() === cleanName)
      ) || null
    );
  }, [salesReps, staffRepId, userEmail, actor.displayName]);

  const [dashboardRepId, setDashboardRepId] = useState<string>('');
  const activeDashboardRep = useMemo(() => {
    if (dashboardRepId) {
      return salesReps.find((r) => r.id === dashboardRepId) || matchedOwnRep || salesReps[0] || null;
    }
    return matchedOwnRep || salesReps[0] || null;
  }, [dashboardRepId, salesReps, matchedOwnRep]);

  useEffect(() => {
    if (!isTargetOnlyMode) {
      setServerAssignedAreas([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const token = await getActiveBearerToken();
        if (!token || cancelled) return;
        const res = await fetch(resolveApiUrl('/api/erp/salesman-portal-data'), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { assignedAreas?: unknown };
        if (Array.isArray(json.assignedAreas) && !cancelled) {
          setServerAssignedAreas(parseAreaList(json.assignedAreas as string[]));
        }
      } catch {
        // Offline or unreachable: fallback to rep.areas below.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isTargetOnlyMode, actor.uid, userEmail]);

  const bookerAssignedAreas = useMemo(() => {
    if (serverAssignedAreas.length > 0) return serverAssignedAreas;
    return parseAreaList(activeDashboardRep?.areas || []);
  }, [serverAssignedAreas, activeDashboardRep]);

  const effectiveSnapshotAreas = useMemo(() => {
    if (isTargetOnlyMode) return bookerAssignedAreas;
    const repAreas = parseAreaList(activeDashboardRep?.areas || []);
    if (repAreas.length > 0) return repAreas;
    return collectAvailableAreas(customers, distributionSales, salesReps);
  }, [isTargetOnlyMode, bookerAssignedAreas, activeDashboardRep, customers, distributionSales, salesReps]);

  const areaBalanceSnapshot = useMemo(
    () =>
      computeSalesmanAreaSnapshot({
        assignedAreas: effectiveSnapshotAreas,
        customers,
        distributionSales,
        recoveryVouchers,
        partyLedgerNotes,
      }),
    [effectiveSnapshotAreas, customers, distributionSales, recoveryVouchers, partyLedgerNotes]
  );

  const openLedgerTab = (subTab: 'balances' | 'party_ledger' | 'total_ledger') => {
    setLedgerInitialSubTab(subTab);
    setActiveTab('ledger');
  };

  const reportGroupOptions = useMemo(() => {
    const repGroups = activeDashboardRep?.assignedGroups || [];
    if (repGroups.length > 0) {
      return repGroups;
    }
    return groupLookup.allGroupKeys;
  }, [activeDashboardRep, groupLookup.allGroupKeys]);

  useEffect(() => {
    if (isTargetOnlyMode && activeTab === 'queue') {
      setActiveTab('dashboard');
    }
  }, [isTargetOnlyMode, activeTab]);

  useEffect(() => {
    let active = true;
    checkBiometricSupport(actor.uid).then((info) => {
      if (!active) return;
      setBiometricAvailable(info.platformAvailable);
      setBiometricEnrolled(Boolean(info.enrolledCredentialId));
    });
    return () => {
      active = false;
    };
  }, [actor.uid]);

  const todayOwnAttendance = useMemo(() => {
    const serverLog =
      attendanceLogs.find(
        (l) =>
          (l.uid === actor.uid || (matchedOwnRep && l.repId === matchedOwnRep.id)) &&
          l.dateKey === todayStr
      ) || null;
    return serverLog || optimisticTodayLog;
  }, [attendanceLogs, actor.uid, matchedOwnRep, todayStr, optimisticTodayLog]);

  const scheduledAreaToday = useMemo(
    () => getScheduledAreaForDate(matchedOwnRep, todayStr),
    [matchedOwnRep, todayStr]
  );

  const isNineAmDue = useMemo(
    () =>
      isNineAmReminderDue({
        todayLog: todayOwnAttendance,
        scheduledAreaToday,
      }),
    [todayOwnAttendance, scheduledAreaToday]
  );

  const isFivePmDue = useMemo(
    () =>
      isFivePmReminderDue({
        todayLog: todayOwnAttendance,
        scheduledAreaToday,
      }),
    [todayOwnAttendance, scheduledAreaToday]
  );

  // Periodically sample Battery % and Network state + auto-enable live GPS if MR already granted permission
  useEffect(() => {
    let active = true;
    const refreshTel = async () => {
      const tel = await readDeviceTelemetry();
      if (active) setDeviceTelemetry(tel);
    };
    void refreshTel();
    const timer = setInterval(() => void refreshTel(), 30000);

    if (
      isTargetOnlyMode &&
      typeof navigator !== 'undefined' &&
      'permissions' in navigator &&
      typeof navigator.permissions.query === 'function'
    ) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((perm) => {
          if (active && perm.state === 'granted') {
            setLiveGpsEnabled(true);
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isTargetOnlyMode]);

  useEffect(() => {
    if (todayOwnAttendance) {
      setVisitedAreaInput(todayOwnAttendance.visitedArea || scheduledAreaToday || '');
      if (typeof todayOwnAttendance.callsCount === 'number') {
        setCallsCountInput(String(todayOwnAttendance.callsCount));
      }
      if (typeof todayOwnAttendance.productiveCalls === 'number') {
        setProductiveCallsInput(String(todayOwnAttendance.productiveCalls));
      }
      if (todayOwnAttendance.dailyWorkSummary) {
        setWorkSummaryInput(todayOwnAttendance.dailyWorkSummary);
      }
    } else if (!visitedAreaInput && scheduledAreaToday) {
      setVisitedAreaInput(scheduledAreaToday);
    }
  }, [todayOwnAttendance, scheduledAreaToday]);

  const ownLatestPing = useMemo(
    () => liveGpsReading || repLocations.find((p) => p.uid === actor.uid) || null,
    [liveGpsReading, repLocations, actor.uid]
  );

  // Keep offline tracking queue counter in sync & auto-flush when online
  useEffect(() => {
    let active = true;
    const refreshCounts = async () => {
      const counts = await getOfflineTrackingQueueCounts();
      if (active) setPendingTrackingCount(counts.total);
    };
    void refreshCounts();
    const onQueueChange = () => {
      void refreshCounts();
    };
    const onOnlineFlush = () => {
      void syncOfflineTrackingToServer().then(() => refreshCounts());
    };
    window.addEventListener(TRACKING_QUEUE_EVENT, onQueueChange);
    window.addEventListener('online', onOnlineFlush);
    const interval = window.setInterval(() => {
      if (navigator.onLine) {
        void syncOfflineTrackingToServer().then(() => refreshCounts());
      }
    }, 60000);
    return () => {
      active = false;
      window.removeEventListener(TRACKING_QUEUE_EVENT, onQueueChange);
      window.removeEventListener('online', onOnlineFlush);
      window.clearInterval(interval);
    };
  }, []);

  // Bridge listener for native Android Capacitor background geolocation events (future APK plugin)
  useEffect(() => {
    const onNativeLocation = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        lat?: number;
        lng?: number;
        accuracyMeters?: number;
        speedKmh?: number;
        recordedAt?: string;
        isMock?: boolean;
      }>).detail;
      if (!detail || typeof detail.lat !== 'number' || typeof detail.lng !== 'number') return;
      const recordedAt = detail.recordedAt || new Date().toISOString();
      const dateKey = getLocalDateKey(new Date(recordedAt));
      void saveOfflineBreadcrumb({
        id: `bc_bg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        uid: actor.uid,
        repId: matchedOwnRep?.id,
        repName: matchedOwnRep?.repName || actor.displayName,
        dateKey,
        recordedAt,
        lat: Number(detail.lat.toFixed(6)),
        lng: Number(detail.lng.toFixed(6)),
        accuracyMeters: Math.max(0, Math.round(detail.accuracyMeters || 15)),
        speedKmh: detail.speedKmh,
        isOnline: navigator.onLine,
        isMockSuspected: Boolean(detail.isMock),
        source: 'bg_native',
      }).then(() => {
        if (navigator.onLine) void syncOfflineTrackingToServer();
      });
    };
    window.addEventListener('alharram-native-location', onNativeLocation);
    return () => window.removeEventListener('alharram-native-location', onNativeLocation);
  }, [actor.uid, actor.displayName, matchedOwnRep]);

  // Live Field GPS Watch + Offline Route Breadcrumbs + Telemetry + Tamper/Battery Alerts
  useEffect(() => {
    if (!liveGpsEnabled || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracyMeters = Math.round(pos.coords.accuracy || 15);
        const speedKmh =
          typeof pos.coords.speed === 'number' && pos.coords.speed >= 0
            ? Number((pos.coords.speed * 3.6).toFixed(1))
            : undefined;

        const now = Date.now();
        const prev = lastPingWriteRef.current;
        const movedEnough =
          !prev ||
          Math.abs(lat - prev.lat) > 0.00032 ||
          Math.abs(lng - prev.lng) > 0.00032;
        const timeElapsed = !prev || now - prev.ts >= 30000;

        if (movedEnough || timeElapsed) {
          lastPingWriteRef.current = { ts: now, lat, lng };
          const recordedAt = new Date(now).toISOString();
          const dateKey = getLocalDateKey(new Date(now));
          const tel = await readDeviceTelemetry().catch(() => ({ isOnline: navigator.onLine } as DeviceTelemetry));
          setDeviceTelemetry(tel);

          const risk = detectFakeGpsRisk(lastBreadcrumbRef.current, {
            lat,
            lng,
            recordedAt,
            accuracyMeters,
          });
          lastBreadcrumbRef.current = { lat, lng, recordedAt };

          await saveOfflineBreadcrumb({
            id: `bc_${now}_${Math.random().toString(36).slice(2, 6)}`,
            uid: actor.uid,
            repId: matchedOwnRep?.id,
            repName: matchedOwnRep?.repName || actor.displayName,
            dateKey,
            recordedAt,
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            accuracyMeters,
            speedKmh,
            batteryPct: tel.batteryPct,
            batteryCharging: tel.batteryCharging,
            networkType: tel.networkType,
            isOnline: tel.isOnline,
            isMockSuspected: risk.suspected,
            source: tel.isOnline ? 'live_watch' : 'offline_sync',
          });

          if (risk.suspected) {
            await saveOfflineAlert({
              id: `al_mock_${now}_${Math.random().toString(36).slice(2, 5)}`,
              uid: actor.uid,
              repId: matchedOwnRep?.id,
              repName: matchedOwnRep?.repName || actor.displayName,
              dateKey,
              createdAt: recordedAt,
              alertType: 'fake_gps_suspected',
              severity: 'critical',
              message: risk.reason || 'Suspicious GPS jump detected.',
              lat,
              lng,
              batteryPct: tel.batteryPct,
            });
          }

          if (
            typeof tel.batteryPct === 'number' &&
            tel.batteryPct <= 15 &&
            !tel.batteryCharging &&
            now - lastLowBatteryAlertRef.current > 30 * 60 * 1000
          ) {
            lastLowBatteryAlertRef.current = now;
            await saveOfflineAlert({
              id: `al_bat_${now}_${Math.random().toString(36).slice(2, 5)}`,
              uid: actor.uid,
              repId: matchedOwnRep?.id,
              repName: matchedOwnRep?.repName || actor.displayName,
              dateKey,
              createdAt: recordedAt,
              alertType: 'low_battery',
              severity: 'warning',
              message: `Phone battery critically low (${tel.batteryPct}%).`,
              lat,
              lng,
              batteryPct: tel.batteryPct,
            });
          }

          if (tel.isOnline) {
            void syncOfflineTrackingToServer();
            try {
              const ping = await upsertRepLocationPing(actor, {
                rep: matchedOwnRep,
                lat,
                lng,
                accuracyMeters,
                speedKmh,
                batteryPct: tel.batteryPct,
                batteryCharging: tel.batteryCharging,
                networkType: tel.networkType,
                downlinkMbps: tel.downlinkMbps,
                isOnline: tel.isOnline,
              });
              setLiveGpsReading(ping);
            } catch {
              // breadcrumb already safely queued offline
            }
          }
        }
      },
      (err) => {
        const now = Date.now();
        if (now - lastGpsOffAlertRef.current > 10 * 60 * 1000) {
          lastGpsOffAlertRef.current = now;
          void saveOfflineAlert({
            id: `al_gpsoff_${now}_${Math.random().toString(36).slice(2, 5)}`,
            uid: actor.uid,
            repId: matchedOwnRep?.id,
            repName: matchedOwnRep?.repName || actor.displayName,
            dateKey: getLocalDateKey(new Date(now)),
            createdAt: new Date(now).toISOString(),
            alertType: 'gps_off',
            severity: 'critical',
            message: err.message || 'GPS tracking stopped or permission denied on device.',
          }).then(() => {
            if (navigator.onLine) void syncOfflineTrackingToServer();
          });
        }
        setFeedback({
          kind: 'error',
          text: err.message || 'GPS tracking stopped. Allow location access on phone.',
        });
        setLiveGpsEnabled(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [liveGpsEnabled, actor.uid, actor.displayName, actor.role, matchedOwnRep]);

  const handleEnrollFingerprint = async () => {
    setAttendanceBusy(true);
    setFeedback(null);
    try {
      const res = await enrollDeviceFingerprint(actor.uid, userEmail, actor.displayName);
      if (res.ok) {
        setBiometricEnrolled(true);
        setFeedback({
          kind: 'success',
          text: 'Phone fingerprint enrolled successfully. Now tap "Mark 9:00 AM Fingerprint Hazri" daily.',
        });
      } else {
        setFeedback({ kind: 'error', text: res.message });
      }
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleEnableNineAmNotification = async () => {
    const res = await requestAttendanceNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      await sendAttendanceNotification({
        title: '9:00 AM Fingerprint Notification Active',
        body: `Rozana subah 9:00 AM aapko fingerprint hazri lagwane ki yaad-dihani milay gi.${
          scheduledAreaToday ? ` Today's Route: ${scheduledAreaToday}` : ''
        }`,
        tag: 'atlas-9am-test',
      });
      setFeedback({
        kind: 'success',
        text: '9:00 AM Fingerprint Notification enabled on this device.',
      });
    } else if (res === 'denied') {
      setFeedback({
        kind: 'error',
        text: 'Browser notifications blocked hain. Browser site settings mein Notification Allow karein.',
      });
    }
  };

  const handleMarkFingerprintHazri = async () => {
    setAttendanceBusy(true);
    setFeedback(null);
    const targetRep = matchedOwnRep;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const checkInTime = `${hh}:${mm}`;
    const plannedArea = getScheduledAreaForDate(targetRep, todayStr);

    try {
      const bio = await verifyDeviceFingerprint(actor.uid, userEmail, actor.displayName);
      if (!bio.verified) {
        setFeedback({ kind: 'error', text: bio.note || 'Fingerprint verification cancelled.' });
        return;
      }
      if (bio.credentialId) {
        setBiometricEnrolled(true);
      }

      const [gps, tel] = await Promise.all([captureCurrentPosition(), readDeviceTelemetry()]);
      setDeviceTelemetry(tel);
      const geoCheck = evaluateHomeVsField(gps.lat, gps.lng, targetRep);

      if (!isOnline) {
        await enqueueOfflineAction({
          kind: 'attendance_hazri',
          payload: {
            repId: targetRep?.id,
            repName: targetRep?.repName || actor.displayName,
            authMethod: bio.authMethod,
            credentialId: bio.credentialId,
            lat: gps.lat,
            lng: gps.lng,
            accuracyMeters: gps.accuracyMeters,
            notes: bio.note,
            dateKey: todayStr,
            checkInTime,
            plannedArea: plannedArea || undefined,
          },
        });
        setOptimisticTodayLog({
          id: `offline_att_${todayStr}`,
          orgId: ORG_ID,
          uid: actor.uid,
          userRole: actor.role,
          repId: targetRep?.id,
          repName: targetRep?.repName || actor.displayName,
          dateKey: todayStr,
          checkInTime,
          windowStatus: checkInTime <= '09:15' ? 'on_time' : 'late',
          authMethod: bio.authMethod,
          lat: gps.lat,
          lng: gps.lng,
          locationStatus: geoCheck.locationStatus,
          hazriStatus: geoCheck.hazriStatus,
          batteryPct: tel.batteryPct,
          networkType: tel.networkType,
          plannedArea: plannedArea || undefined,
        });
        setFeedback({
          kind: geoCheck.isAtHome ? 'error' : 'success',
          text: `Offline Mode: 9 AM Fingerprint Hazri (${checkInTime}) saved locally. Internet aate hi auto-sync ho jayegi.`,
        });
        return;
      }

      try {
        const logged = await recordFingerprintAttendance(actor, {
          rep: targetRep,
          authMethod: bio.authMethod,
          credentialId: bio.credentialId,
          lat: gps.lat,
          lng: gps.lng,
          accuracyMeters: gps.accuracyMeters,
          notes: bio.note,
          dateKey: todayStr,
          checkInTime,
          plannedArea: plannedArea || undefined,
          batteryPct: tel.batteryPct,
          batteryCharging: tel.batteryCharging,
          networkType: tel.networkType,
          downlinkMbps: tel.downlinkMbps,
          isOnline: tel.isOnline,
        });

        setLiveGpsEnabled(true);
        setFeedback({
          kind: geoCheck.isAtHome ? 'error' : 'success',
          text: geoCheck.isAtHome
            ? `Recorded at ${logged.checkInTime}, lekin aap Ghar par hain (${geoCheck.distanceMeters}m from Home) — Status: GHAIR HAZIR (At Home).`
            : `9:00 AM Hazri Done at ${logged.checkInTime} (${logged.windowStatus === 'on_time' ? 'On Time' : 'Late'}) — Status: HAZIR (Field Work Live).`,
        });
        await onReload();
      } catch (err) {
        if (isLikelyOfflineError(err)) {
          await enqueueOfflineAction({
            kind: 'attendance_hazri',
            payload: {
              repId: targetRep?.id,
              repName: targetRep?.repName || actor.displayName,
              authMethod: bio.authMethod,
              credentialId: bio.credentialId,
              lat: gps.lat,
              lng: gps.lng,
              accuracyMeters: gps.accuracyMeters,
              notes: bio.note,
              dateKey: todayStr,
              checkInTime,
              plannedArea: plannedArea || undefined,
            },
          });
          setOptimisticTodayLog({
            id: `offline_att_${todayStr}`,
            orgId: ORG_ID,
            uid: actor.uid,
            userRole: actor.role,
            repId: targetRep?.id,
            repName: targetRep?.repName || actor.displayName,
            dateKey: todayStr,
            checkInTime,
            windowStatus: checkInTime <= '09:15' ? 'on_time' : 'late',
            authMethod: bio.authMethod,
            lat: gps.lat,
            lng: gps.lng,
            locationStatus: geoCheck.locationStatus,
            hazriStatus: geoCheck.hazriStatus,
            batteryPct: tel.batteryPct,
            networkType: tel.networkType,
            plannedArea: plannedArea || undefined,
          });
          setFeedback({
            kind: 'success',
            text: `Offline Mode: 9 AM Fingerprint Hazri saved locally for auto-sync.`,
          });
        } else {
          throw err;
        }
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not record 9 AM attendance.',
      });
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleMarkEveningCp = async () => {
    setAttendanceBusy(true);
    setFeedback(null);
    const targetRep = matchedOwnRep;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const cp5pmTime = `${hh}:${mm}`;
    const callsCount = Math.max(0, Math.round(Number(callsCountInput) || 0));
    const productiveCalls = Math.max(0, Math.round(Number(productiveCallsInput) || 0));

    try {
      const [gps, tel] = await Promise.all([
        captureCurrentPosition().catch(() => ({ lat: undefined, lng: undefined, accuracyMeters: undefined })),
        readDeviceTelemetry(),
      ]);
      setDeviceTelemetry(tel);

      const logged = await recordEveningCpAttendance(actor, {
        rep: targetRep,
        lat: gps.lat,
        lng: gps.lng,
        accuracyMeters: gps.accuracyMeters,
        visitedArea: visitedAreaInput.trim() || scheduledAreaToday || 'Field Closing',
        callsCount,
        productiveCalls,
        dailyOrderPacks: dashboardEval.todayBookedPacks,
        dailyOrderValuePkr: dashboardEval.todayBookedValue,
        dailyWorkSummary: workSummaryInput.trim() || undefined,
        dateKey: todayStr,
        cp5pmTime,
        batteryPct: tel.batteryPct,
        batteryCharging: tel.batteryCharging,
        networkType: tel.networkType,
        downlinkMbps: tel.downlinkMbps,
        isOnline: tel.isOnline,
      });

      setOptimisticTodayLog(logged);
      // Duty-hours auto tracking: pause Live GPS once 5 PM CP / Day Closing is recorded
      setLiveGpsEnabled(false);
      if (gps.lat && gps.lng) {
        void saveOfflineBreadcrumb({
          id: `bc_cp5_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          uid: actor.uid,
          repId: targetRep?.id,
          repName: targetRep?.repName || actor.displayName,
          dateKey: todayStr,
          recordedAt: new Date().toISOString(),
          lat: Number(gps.lat.toFixed(6)),
          lng: Number(gps.lng.toFixed(6)),
          accuracyMeters: Math.max(0, Math.round(gps.accuracyMeters || 15)),
          batteryPct: tel.batteryPct,
          networkType: tel.networkType,
          isOnline: tel.isOnline,
          source: tel.isOnline ? 'live_watch' : 'offline_sync',
        }).then(() => {
          if (tel.isOnline) void syncOfflineTrackingToServer();
        });
      }
      setFeedback({
        kind: 'success',
        text: `5:00 PM CP Done at ${cp5pmTime} (${logged.visitedArea || 'Recorded'}) · Duty Tracking Stopped · Battery ${tel.batteryPct ?? '—'}% · ${tel.networkType || 'Online'}.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not record 5:00 PM CP check-in.',
      });
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleSaveDailyWorkOrOff = async (mode: 'working' | 'off') => {
    setAttendanceBusy(true);
    setFeedback(null);
    const targetRep = matchedOwnRep;
    const plannedArea = getScheduledAreaForDate(targetRep, todayStr);
    const visitedArea =
      mode === 'off' ? 'OFF' : visitedAreaInput.trim() || plannedArea || 'Field Visit';
    const callsCount = Math.max(0, Math.round(Number(callsCountInput) || 0));
    const productiveCalls = Math.max(0, Math.round(Number(productiveCallsInput) || 0));
    const dailyWorkSummary =
      mode === 'off' ? workSummaryInput.trim() || 'Day Marked OFF' : workSummaryInput.trim();

    try {
      const tel = await readDeviceTelemetry();
      setDeviceTelemetry(tel);

      if (!isOnline) {
        await enqueueOfflineAction({
          kind: 'daily_work',
          payload: {
            mode,
            dateKey: todayStr,
            repId: targetRep?.id,
            repName: targetRep?.repName || actor.displayName,
            plannedArea: plannedArea || undefined,
            visitedArea,
            callsCount,
            productiveCalls,
            dailyOrderPacks: dashboardEval.todayBookedPacks,
            dailyOrderValuePkr: dashboardEval.todayBookedValue,
            dailyWorkSummary: dailyWorkSummary || undefined,
          },
        });
        setOptimisticTodayLog({
          id: `offline_work_${todayStr}`,
          orgId: ORG_ID,
          uid: actor.uid,
          userRole: actor.role,
          repId: targetRep?.id,
          repName: targetRep?.repName || actor.displayName,
          dateKey: todayStr,
          checkInTime: mode === 'off' ? 'OFF' : todayOwnAttendance?.checkInTime || '09:00',
          windowStatus: mode === 'off' ? 'off' : todayOwnAttendance?.windowStatus || 'on_time',
          authMethod: todayOwnAttendance?.authMethod || 'gps_verified',
          locationStatus: todayOwnAttendance?.locationStatus || 'field_work',
          hazriStatus: mode === 'off' ? 'off' : todayOwnAttendance?.hazriStatus || 'hazir',
          batteryPct: tel.batteryPct,
          networkType: tel.networkType,
          plannedArea: plannedArea || undefined,
          visitedArea,
          callsCount,
          productiveCalls,
          dailyOrderPacks: dashboardEval.todayBookedPacks,
          dailyOrderValuePkr: dashboardEval.todayBookedValue,
          dailyWorkSummary: dailyWorkSummary || undefined,
        });
        setFeedback({
          kind: 'success',
          text:
            mode === 'off'
              ? 'Offline Mode: Today marked as OFF locally. Will sync automatically online.'
              : `Offline Mode: Daily work (${visitedArea}, ${callsCount} calls) saved locally for sync.`,
        });
        return;
      }

      try {
        const logged = await markDailyWorkOrOff(actor, {
          rep: targetRep,
          mode,
          dateKey: todayStr,
          plannedArea: plannedArea || undefined,
          visitedArea,
          callsCount,
          productiveCalls,
          dailyOrderPacks: dashboardEval.todayBookedPacks,
          dailyOrderValuePkr: dashboardEval.todayBookedValue,
          dailyWorkSummary: dailyWorkSummary || undefined,
          batteryPct: tel.batteryPct,
          networkType: tel.networkType,
        });
        setOptimisticTodayLog(logged);
        setFeedback({
          kind: 'success',
          text:
            mode === 'off'
              ? `Today (${todayStr}) marked as OFF cleanly.`
              : `Daily working hisab saved: Area ${visitedArea}, Calls ${callsCount} (${productiveCalls} productive).`,
        });
        await onReload();
      } catch (err) {
        if (isLikelyOfflineError(err)) {
          await enqueueOfflineAction({
            kind: 'daily_work',
            payload: {
              mode,
              dateKey: todayStr,
              repId: targetRep?.id,
              repName: targetRep?.repName || actor.displayName,
              plannedArea: plannedArea || undefined,
              visitedArea,
              callsCount,
              productiveCalls,
              dailyOrderPacks: dashboardEval.todayBookedPacks,
              dailyOrderValuePkr: dashboardEval.todayBookedValue,
              dailyWorkSummary: dailyWorkSummary || undefined,
            },
          });
          setFeedback({
            kind: 'success',
            text: 'Saved offline — will auto-sync when internet connects.',
          });
        } else {
          throw err;
        }
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save daily working status.',
      });
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handlePingGpsNow = async () => {
    setAttendanceBusy(true);
    setFeedback(null);
    try {
      const [gps, tel] = await Promise.all([captureCurrentPosition(), readDeviceTelemetry()]);
      setDeviceTelemetry(tel);
      const ping = await upsertRepLocationPing(actor, {
        rep: matchedOwnRep,
        lat: gps.lat,
        lng: gps.lng,
        accuracyMeters: gps.accuracyMeters,
        speedKmh: gps.speedKmh,
        batteryPct: tel.batteryPct,
        batteryCharging: tel.batteryCharging,
        networkType: tel.networkType,
        downlinkMbps: tel.downlinkMbps,
        isOnline: tel.isOnline,
      });
      setLiveGpsReading(ping);
      setLiveGpsEnabled(true);
      setFeedback({
        kind: ping.isAtHome ? 'error' : 'success',
        text: ping.isAtHome
          ? `GPS Updated — At Home (${ping.distanceFromHomeMeters ?? 0}m) · Status: GHAIR HAZIR.`
          : `GPS Live — Field Work (${ping.lat.toFixed(4)}, ${ping.lng.toFixed(4)}) · Status: HAZIR.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not fetch GPS position.',
      });
    } finally {
      setAttendanceBusy(false);
    }
  };

  // Booking form state
  const [selectedPartyKey, setSelectedPartyKey] = useState('');
  const [manualPartyName, setManualPartyName] = useState('');
  const [manualPartyAddress, setManualPartyAddress] = useState('');
  const [orderAccountOn, setOrderAccountOn] = useState<AccountOnMode>('normal');
  const [orderSettlementPartyId, setOrderSettlementPartyId] = useState('');
  const [selectedRepId, setSelectedRepId] = useState('');
  const [orderDate, setOrderDate] = useState(todayStr);
  const [selectedCompanies, setSelectedCompanies] = useState<string[]>(['LISKO']);
  const [notes, setNotes] = useState('');

  const [itemSearch, setItemSearch] = useState('');
  const [bookingGroupFilter, setBookingGroupFilter] = useState('ALL');
  const [selectedCatalogCode, setSelectedCatalogCode] = useState('');
  const [lines, setLines] = useState<BookerOrderLine[]>([]);

  // Queue filter state
  const [statusFilter, setStatusFilter] = useState<'all' | 'submitted' | 'merged' | 'converted' | 'cancelled'>('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [queueAccountOnFilter, setQueueAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [queueOriginalFilter, setQueueOriginalFilter] = useState('');
  const [queueSettlementFilter, setQueueSettlementFilter] = useState('');

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, distributionSales),
    [customers, distributionSales]
  );

  const liveAppUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const monthOptions = useMemo(() => {
    const set = new Set<string>([defaultMonth]);
    distributionSales.forEach((s) => {
      if (s.monthKey) set.add(s.monthKey);
    });
    salesRepTargets.forEach((t) => {
      if (t.monthKey) set.add(t.monthKey);
    });
    return Array.from(set).sort().reverse();
  }, [distributionSales, salesRepTargets, defaultMonth]);

  const pacing = useMemo(() => getMonthPacing(selectedMonth), [selectedMonth]);

  // Dashboard Metrics for activeDashboardRep + own mobile booking totals
  const dashboardEval = useMemo(() => {
    const rep = activeDashboardRep;
    const target = rep
      ? salesRepTargets.find((t) => t.repId === rep.id && t.monthKey === selectedMonth) || null
      : null;

    const companies = (target?.companies?.length ? target.companies : rep?.companies || []).map((c) =>
      c.toUpperCase()
    );
    const areas = target?.areas?.length ? target.areas : rep?.areas || [];

    // Confirmed sales from CSV / Distribution Invoices for this MR (strictly scoped by assignedGroups + optional custom date)
    const matchingSales = rep
      ? distributionSales.filter((s) => {
          if (isCustomDateRange) {
            const d = s.isoDate || s.date || '';
            if (reportFromDate && d < reportFromDate) return false;
            if (reportToDate && d > reportToDate) return false;
          } else if (s.monthKey !== selectedMonth) {
            return false;
          }
          const comp = (s.company || 'LISKO').toUpperCase();
          if (companies.length > 0 && !companies.includes(comp)) return false;
          if (areas.length > 0 && !areas.includes(s.custAdd1) && !areas.includes(s.custAdd2)) return false;
          if (!doesItemMatchRepScope(s.prodCode, s.company, rep, groupLookup)) return false;
          if (!doesSaleMatchGroupFilter(s, reportGroupFilter, groupLookup)) return false;
          return true;
        })
      : [];

    const soldByProd = new Map<string, { packs: number; valuePkr: number; prodName: string }>();
    const groupStatsMap = new Map<
      string,
      { groupKey: string; company: string; itemGroup: string; packs: number; valuePkr: number; itemCodes: Set<string> }
    >();
    let totalSoldValuePkr = 0;
    let totalSoldPacks = 0;

    matchingSales.forEach((s) => {
      totalSoldValuePkr += s.netValue;
      totalSoldPacks += s.unit;
      const prev = soldByProd.get(s.prodCode) || { packs: 0, valuePkr: 0, prodName: s.prodName };
      prev.packs += s.unit;
      prev.valuePkr += s.netValue;
      soldByProd.set(s.prodCode, prev);

      const resolved = resolveItemGroup(s.prodCode, s.company, groupLookup);
      const grpName = resolved.itemGroup || 'Unassigned';
      const gKey = `${resolved.company}::${grpName}`;
      const grpPrev = groupStatsMap.get(gKey) || {
        groupKey: gKey,
        company: resolved.company,
        itemGroup: grpName,
        packs: 0,
        valuePkr: 0,
        itemCodes: new Set<string>(),
      };
      grpPrev.packs += s.unit;
      grpPrev.valuePkr += s.netValue;
      if (s.prodCode) grpPrev.itemCodes.add(s.prodCode);
      groupStatsMap.set(gKey, grpPrev);
    });

    const groupBreakdown = Array.from(groupStatsMap.values())
      .map((g) => ({
        groupKey: g.groupKey,
        company: g.company,
        itemGroup: g.itemGroup,
        packs: g.packs,
        valuePkr: g.valuePkr,
        itemCount: g.itemCodes.size,
      }))
      .sort((a, b) => b.valuePkr - a.valuePkr);

    // Also tally Mobile Booked Orders for this rep / current user
    const relevantOrders = bookerOrders.filter((o) => {
      if (o.status === 'cancelled') return false;
      if (isCustomDateRange) {
        if (reportFromDate && o.orderDate < reportFromDate) return false;
        if (reportToDate && o.orderDate > reportToDate) return false;
      } else if (!o.orderDate.startsWith(selectedMonth)) {
        return false;
      }
      if (rep) {
        return o.repId === rep.id || o.bookerUid === actor.uid || o.bookerName.toLowerCase() === rep.repName.toLowerCase();
      }
      return o.bookerUid === actor.uid;
    });

    const todayOrders = relevantOrders.filter((o) => o.orderDate === todayStr);
    const monthBookedValue = relevantOrders.reduce((s, o) => s + o.totalTpValue, 0);
    const monthBookedPacks = relevantOrders.reduce((s, o) => s + o.totalPacks, 0);
    const todayBookedValue = todayOrders.reduce((s, o) => s + o.totalTpValue, 0);
    const todayBookedPacks = todayOrders.reduce((s, o) => s + o.totalPacks, 0);

    const itemTargets = (target?.itemTargets || []).filter((it) => {
      if (rep && !doesItemMatchRepScope(it.prodCode, it.company, rep, groupLookup)) {
        return false;
      }
      if (
        reportGroupFilter !== 'ALL' &&
        !doesSaleMatchGroupFilter({ prodCode: it.prodCode, company: it.company }, reportGroupFilter, groupLookup)
      ) {
        return false;
      }
      return true;
    });

    const itemRows = itemTargets.map((it) => {
      const ach = soldByProd.get(it.prodCode) || { packs: 0, valuePkr: 0, prodName: it.prodName };
      const unitPct = it.targetPacks > 0 ? Number(((ach.packs / it.targetPacks) * 100).toFixed(1)) : 0;
      const valPct =
        it.targetValuePkr > 0
          ? Number(((ach.valuePkr / it.targetValuePkr) * 100).toFixed(1))
          : unitPct;
      const remark = getRemark(it.targetPacks > 0 ? unitPct : valPct);
      const resolved = resolveItemGroup(it.prodCode, it.company, groupLookup);
      return {
        ...it,
        company: resolved.company,
        itemGroup: resolved.itemGroup || 'Unassigned',
        achievedPacks: ach.packs,
        achievedValuePkr: ach.valuePkr,
        unitPct,
        valPct,
        remark,
      };
    });

    const totalTargetPacks = itemTargets.reduce((s, it) => s + it.targetPacks, 0);
    const sumItemTargetsPkr = itemTargets.reduce((s, it) => s + it.targetValuePkr, 0);
    const hasScopedGroupRestriction = Boolean(rep?.assignedGroups?.length) || reportGroupFilter !== 'ALL';
    const effectiveValueTarget = hasScopedGroupRestriction
      ? sumItemTargetsPkr > 0
        ? sumItemTargetsPkr
        : target?.valueTargetPkr || 0
      : (target?.valueTargetPkr || 0) > 0
      ? target!.valueTargetPkr
      : sumItemTargetsPkr;

    const valuePct =
      effectiveValueTarget > 0
        ? Number(((totalSoldValuePkr / effectiveValueTarget) * 100).toFixed(1))
        : 0;
    const unitPct =
      totalTargetPacks > 0
        ? Number(((totalSoldPacks / totalTargetPacks) * 100).toFixed(1))
        : 0;

    const valueRemark = getRemark(valuePct);
    const unitRemark = getRemark(unitPct);

    const nowHourMin = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;
    const isDue5Pm =
      Boolean(rep && rep.status === 'active' && rep.autoEmailEnabled && rep.email) &&
      nowHourMin >= (rep?.dailyEmailTime || '17:00') &&
      rep?.lastEmailSentDate !== todayStr;

    return {
      rep,
      target,
      companies,
      areas,
      totalSoldValuePkr,
      totalSoldPacks,
      effectiveValueTarget,
      totalTargetPacks,
      valuePct,
      unitPct,
      valueRemark,
      unitRemark,
      itemRows,
      groupBreakdown,
      monthBookedValue,
      monthBookedPacks,
      todayBookedValue,
      todayBookedPacks,
      todayOrderCount: todayOrders.length,
      isDue5Pm,
    };
  }, [
    activeDashboardRep,
    salesRepTargets,
    distributionSales,
    bookerOrders,
    selectedMonth,
    isCustomDateRange,
    reportFromDate,
    reportToDate,
    reportGroupFilter,
    groupLookup,
    todayStr,
    actor.uid,
  ]);

  const dailyReportText = useMemo(() => {
    const repName = dashboardEval.rep?.repName || actor.displayName;
    const groupScopeText = formatAssignedGroupsLabel(dashboardEval.rep?.assignedGroups);
    const linesText = [
      `${settings.companyName} — Daily 5:00 PM Mobile Sales & Target Report`,
      `Date: ${todayStr} | Period: ${reportPeriodLabel} (Day ${pacing.elapsedDays}/${pacing.daysInMonth})`,
      `Boy / MR: ${repName} | Assigned Groups: ${groupScopeText}`,
      `Value Target: ${formatMoney(dashboardEval.totalSoldValuePkr, 'PKR')} / ${formatMoney(dashboardEval.effectiveValueTarget, 'PKR')} (${dashboardEval.valuePct}%) — ${dashboardEval.valueRemark.label}`,
      `Unit Target: ${dashboardEval.totalSoldPacks} / ${dashboardEval.totalTargetPacks} packs (${dashboardEval.unitPct}%) — ${dashboardEval.unitRemark.label}`,
      `Today's Mobile Orders: ${dashboardEval.todayOrderCount} orders (${dashboardEval.todayBookedPacks} packs, ${formatMoney(dashboardEval.todayBookedValue, 'PKR')})`,
      '',
      'Item Breakdown (Item / Group / Company — Units % & Value %):',
    ];
    if (dashboardEval.itemRows.length === 0) {
      linesText.push('- No item-wise targets assigned for this period/group yet.');
    } else {
      dashboardEval.itemRows.forEach((it, idx) => {
        linesText.push(
          `${idx + 1}. ${it.prodName} [${it.company} / ${it.itemGroup}]: ${it.achievedPacks}/${it.targetPacks} units (${it.unitPct}%) | ${formatMoney(it.achievedValuePkr, 'PKR')}/${formatMoney(it.targetValuePkr, 'PKR')} (${it.valPct}%) — ${it.remark.label}`
        );
      });
    }
    return linesText.join('\n');
  }, [dashboardEval, actor.displayName, settings.companyName, todayStr, reportPeriodLabel, pacing]);

  const partyOptions = useMemo<PartyOption[]>(() => {
    if (isTargetOnlyMode && bookerAssignedAreas.length === 0) {
      return [];
    }
    const allowedCodes = new Set<string>();
    const allowedNames = new Set<string>();
    const map = new Map<string, PartyOption>();
    customers.forEach((c) => {
      const code = (c.custCode || c.id).trim();
      const name = (c.company || c.name).trim();
      if (!name) return;
      const addr = c.address || '';
      if (isTargetOnlyMode && !matchesAssignedAreas(addr, bookerAssignedAreas)) {
        return;
      }
      allowedCodes.add(code.toLowerCase());
      allowedNames.add(name.toLowerCase());
      map.set(code.toLowerCase(), {
        custCode: code,
        custName: name,
        address: addr,
      });
    });
    distributionSales.forEach((s) => {
      const code = (s.custCode || s.custName).trim();
      const name = (s.custName || '').trim();
      if (!name) return;
      const addr = [s.custAdd1, s.custAdd2].filter(Boolean).join(', ');
      if (isTargetOnlyMode) {
        const matchesArea = matchesAssignedAreas(`${s.custAdd2 || ''} ${s.custAdd1 || ''}`, bookerAssignedAreas);
        const matchesKnownParty =
          allowedCodes.has(code.toLowerCase()) || allowedNames.has(name.toLowerCase());
        if (!matchesArea && !matchesKnownParty) return;
      }
      const key = code.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          custCode: code,
          custName: name,
          address: addr,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.custName.localeCompare(b.custName));
  }, [customers, distributionSales, isTargetOnlyMode, bookerAssignedAreas]);

  const catalogOptions = useMemo<CatalogOption[]>(() => {
    const map = new Map<string, CatalogOption>();

    products.forEach((p) => {
      const code = p.sku.toUpperCase();
      const tp = Number(p.unitPrice) || (Number(p.mrp) > 0 ? calcTpFromMrp(Number(p.mrp)) : 0);
      const mrp = Number(p.mrp) > 0 ? Number(p.mrp) : tp > 0 ? calcMrpFromTp(tp) : 0;
      const comp = (p.category || 'LISKO').toUpperCase();
      const resolved = resolveItemGroup(code, comp, groupLookup);
      map.set(code, {
        prodCode: code,
        prodName: p.name,
        company: resolved.company,
        itemGroup: resolved.itemGroup || 'Unassigned',
        mrp,
        tpRate: tp,
      });
    });

    itemRates.forEach((r) => {
      const code = r.prodCode.toUpperCase();
      const existing = map.get(code);
      const tp = Number(r.tpRate) || (Number(r.mrp) > 0 ? calcTpFromMrp(Number(r.mrp)) : existing?.tpRate || 0);
      const mrp = Number(r.mrp) > 0 ? Number(r.mrp) : tp > 0 ? calcMrpFromTp(tp) : existing?.mrp || 0;
      const comp = (r.company || existing?.company || 'LISKO').toUpperCase();
      const resolved = resolveItemGroup(code, comp, groupLookup);
      map.set(code, {
        prodCode: code,
        prodName: r.prodName || existing?.prodName || code,
        company: resolved.company,
        itemGroup: resolved.itemGroup || 'Unassigned',
        mrp,
        tpRate: tp,
      });
    });

    distributionSales.forEach((s) => {
      const code = (s.prodCode || '').toUpperCase();
      if (!code) return;
      const existing = map.get(code);
      const tp = Number(s.tradePrice) || Number(s.price) || 0;
      const mrp = tp > 0 ? calcMrpFromTp(tp) : 0;
      if (!existing) {
        const comp = (s.company || 'LISKO').toUpperCase();
        const resolved = resolveItemGroup(code, comp, groupLookup);
        map.set(code, {
          prodCode: code,
          prodName: s.prodName || code,
          company: resolved.company,
          itemGroup: resolved.itemGroup || 'Unassigned',
          mrp,
          tpRate: tp,
        });
      } else if (existing.tpRate === 0 && tp > 0) {
        existing.tpRate = tp;
        existing.mrp = mrp;
      }
    });

    return Array.from(map.values()).sort((a, b) => a.prodName.localeCompare(b.prodName));
  }, [products, itemRates, distributionSales, groupLookup]);

  const availableCompanies = useMemo(
    () => getEffectiveCompanies(settings.principalCompanies, distributionSales, itemRates),
    [settings.principalCompanies, distributionSales, itemRates]
  );

  const activeBookingRep = useMemo(
    () => salesReps.find((r) => r.id === selectedRepId) || activeDashboardRep || null,
    [salesReps, selectedRepId, activeDashboardRep]
  );

  const bookingGroupOptions = useMemo(() => {
    if (activeBookingRep?.assignedGroups?.length) {
      return activeBookingRep.assignedGroups;
    }
    if (selectedCompanies.length === 0) return groupLookup.allGroupKeys;
    return groupLookup.allGroupKeys.filter((gk) => {
      const dec = decodeGroupKey(gk);
      return dec ? selectedCompanies.includes(dec.company) : false;
    });
  }, [activeBookingRep, selectedCompanies, groupLookup.allGroupKeys]);

  const filteredCatalog = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return catalogOptions.filter((c) => {
      if (activeBookingRep && !doesItemMatchRepScope(c.prodCode, c.company, activeBookingRep, groupLookup)) {
        return false;
      }
      if (selectedCompanies.length > 0 && availableCompanies.some((pc) => c.company.includes(pc))) {
        const matchesCompany = selectedCompanies.some((sc) => c.company.includes(sc));
        if (!matchesCompany) return false;
      }
      if (
        bookingGroupFilter !== 'ALL' &&
        !doesSaleMatchGroupFilter({ prodCode: c.prodCode, company: c.company }, bookingGroupFilter, groupLookup)
      ) {
        return false;
      }
      if (!q) return true;
      return `${c.prodCode} ${c.prodName} ${c.company} ${c.itemGroup || ''}`.toLowerCase().includes(q);
    });
  }, [
    catalogOptions,
    availableCompanies,
    selectedCompanies,
    activeBookingRep,
    bookingGroupFilter,
    groupLookup,
    itemSearch,
  ]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setFeedback({ kind: 'error', text: 'Clipboard copy not supported on this browser.' });
    }
  };

  const handleAddLine = (catalogItem?: CatalogOption) => {
    const target =
      catalogItem ||
      filteredCatalog.find((c) => c.prodCode === selectedCatalogCode) ||
      filteredCatalog[0];
    if (!target) {
      setFeedback({ kind: 'error', text: 'No matching item found in catalog.' });
      return;
    }

    const existingIdx = lines.findIndex((l) => l.prodCode === target.prodCode);
    if (existingIdx >= 0) {
      const updated = lines.map((l, idx) =>
        idx === existingIdx
          ? {
              ...l,
              qty: l.qty + 1,
              lineTotalTp: Number(((l.qty + 1) * l.tpRate).toFixed(2)),
            }
          : l
      );
      setLines(updated);
      return;
    }

    const tpRate = target.tpRate > 0 ? target.tpRate : 100;
    const mrp = target.mrp > 0 ? target.mrp : calcMrpFromTp(tpRate);
    setLines((prev) => [
      ...prev,
      {
        prodCode: target.prodCode,
        prodName: target.prodName,
        company: target.company,
        mrp,
        tpRate,
        qty: 10,
        bonus: 0,
        lineTotalTp: Number((10 * tpRate).toFixed(2)),
      },
    ]);
    setFeedback(null);
  };

  const updateLine = (idx: number, patch: Partial<BookerOrderLine>) => {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        const next = { ...line, ...patch };
        next.qty = Math.max(1, Number(next.qty) || 1);
        next.bonus = isTargetOnlyMode ? 0 : Math.max(0, Number(next.bonus) || 0);
        next.tpRate = Math.max(0, Number(next.tpRate) || 0);
        next.mrp = Math.max(0, Number(next.mrp) || 0);
        next.lineTotalTp = Number((next.qty * next.tpRate).toFixed(2));
        return next;
      })
    );
  };

  const totals = useMemo(() => {
    const totalPacks = lines.reduce((s, l) => s + l.qty, 0);
    const totalBonus = lines.reduce((s, l) => s + l.bonus, 0);
    const totalTpValue = Number(lines.reduce((s, l) => s + l.lineTotalTp, 0).toFixed(2));
    return { totalPacks, totalBonus, totalTpValue };
  }, [lines]);

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const matchedParty = partyOptions.find((p) => p.custCode === selectedPartyKey);
    const custName = matchedParty ? matchedParty.custName : manualPartyName.trim();
    const custCode = matchedParty
      ? matchedParty.custCode
      : `CUST-${Date.now().toString().slice(-4)}`;
    const partyAddress = matchedParty ? matchedParty.address : manualPartyAddress.trim();

    if (!custName) {
      setFeedback({ kind: 'error', text: 'Select a pharmacy/customer or enter a party name.' });
      return;
    }
    if (isTargetOnlyMode) {
      if (bookerAssignedAreas.length === 0) {
        setFeedback({
          kind: 'error',
          text: 'Aapko abhi koi area assign nahi hai. Admin se area assign karwayein.',
        });
        return;
      }
      if (!matchedParty && !matchesAssignedAreas(partyAddress, bookerAssignedAreas)) {
        setFeedback({
          kind: 'error',
          text: `Sirf apne assigned areas (${bookerAssignedAreas.join(', ')}) ki party ka order book kar sakte hain.`,
        });
        return;
      }
    }
    if (lines.length === 0) {
      setFeedback({ kind: 'error', text: 'Add at least one item to book this order.' });
      return;
    }

    const baseParty = matchedParty
      ? findPartyInDirectory(unifiedParties, { custCode: matchedParty.custCode, name: matchedParty.custName })
      : undefined;
    const dualSelection = resolveDualAccountSelection(baseParty, unifiedParties, {
      accountOn: orderAccountOn,
      settlementPartyId: orderAccountOn === 'fake' ? orderSettlementPartyId : undefined,
    });
    if (orderAccountOn === 'fake' && !dualSelection.settlementPartyName) {
      setFeedback({
        kind: 'error',
        text: 'Select a Payment / Settlement Account when Account On = Fake.',
      });
      return;
    }

    setBusy(true);
    setFeedback(null);

    // Attach non-blocking GPS pin (prefer fresh live reading, fallback to 3.5s capture)
    let gpsLat: number | undefined;
    let gpsLng: number | undefined;
    let gpsAccuracyMeters: number | undefined;
    let gpsCapturedAt: string | undefined;
    let gpsSource: 'live' | 'last_known' | 'unavailable' = 'unavailable';

    if (ownLatestPing && Number.isFinite(ownLatestPing.lat) && Number.isFinite(ownLatestPing.lng)) {
      gpsLat = Number(ownLatestPing.lat.toFixed(6));
      gpsLng = Number(ownLatestPing.lng.toFixed(6));
      gpsAccuracyMeters = ownLatestPing.accuracyMeters;
      gpsCapturedAt = ownLatestPing.lastPingAt;
      gpsSource = 'last_known';
    } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
      const quickFix = await Promise.race([
        captureCurrentPosition().catch(() => null),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
      ]);
      if (quickFix) {
        gpsLat = Number(quickFix.lat.toFixed(6));
        gpsLng = Number(quickFix.lng.toFixed(6));
        gpsAccuracyMeters = Math.max(0, Math.round(quickFix.accuracyMeters || 15));
        gpsCapturedAt = new Date().toISOString();
        gpsSource = 'live';
      }
    }

    if (typeof gpsLat === 'number' && typeof gpsLng === 'number') {
      void saveOfflineBreadcrumb({
        id: `bc_ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid: actor.uid,
        repId: selectedRepId || activeDashboardRep?.id,
        repName: actor.displayName,
        dateKey: getLocalDateKey(),
        recordedAt: gpsCapturedAt || new Date().toISOString(),
        lat: gpsLat,
        lng: gpsLng,
        accuracyMeters: gpsAccuracyMeters || 15,
        isOnline,
        source: 'order',
      }).then(() => {
        if (isOnline) void syncOfflineTrackingToServer();
      });
    }

    const orderPayload = {
      repId: selectedRepId || activeDashboardRep?.id || undefined,
      custCode,
      custName,
      partyAddress: partyAddress || undefined,
      companies: selectedCompanies.length > 0 ? selectedCompanies : ['LISKO'],
      orderDate,
      items: isTargetOnlyMode ? lines.map((l) => ({ ...l, bonus: 0 })) : lines,
      notes: notes.trim() || undefined,
      accountOn: dualSelection.accountOn,
      settlementPartyId: dualSelection.isFake ? dualSelection.settlementPartyId : undefined,
      settlementPartyCode: dualSelection.isFake ? dualSelection.settlementPartyCode : undefined,
      settlementPartyName: dualSelection.isFake ? dualSelection.settlementPartyName : undefined,
      gpsLat,
      gpsLng,
      gpsAccuracyMeters,
      gpsCapturedAt,
      gpsSource,
    };

    try {
      if (!isOnline) {
        await enqueueOfflineAction({
          kind: 'booker_order',
          payload: orderPayload,
        });
        setLines([]);
        setNotes('');
        setManualPartyName('');
        setManualPartyAddress('');
        setOrderAccountOn('normal');
        setOrderSettlementPartyId('');
        setFeedback({
          kind: 'success',
          text: `Offline Mode (Terminal ${getOrCreateDeviceCode()}): Order for ${custName} (${totals.totalPacks} packs, ${formatMoney(totals.totalTpValue, 'PKR')}) saved offline and will auto-sync online.`,
        });
        return;
      }

      try {
        await createBookerOrder(actor, orderPayload);
        setLines([]);
        setNotes('');
        setManualPartyName('');
        setManualPartyAddress('');
        setOrderAccountOn('normal');
        setOrderSettlementPartyId('');
        setFeedback({
          kind: 'success',
          text: isTargetOnlyMode
            ? `Order submitted for ${custName} (${totals.totalPacks} packs, TP ${formatMoney(totals.totalTpValue, 'PKR')}). Computer Operator will assign Batch, Bonus & Disc %.`
            : `Order submitted for ${custName} (${totals.totalPacks}+${totals.totalBonus} packs, TP ${formatMoney(totals.totalTpValue, 'PKR')}).`,
        });
        if (!isTargetOnlyMode) {
          setActiveTab('queue');
        }
        await onReload();
      } catch (err) {
        if (isLikelyOfflineError(err)) {
          await enqueueOfflineAction({
            kind: 'booker_order',
            payload: orderPayload,
          });
          setLines([]);
          setNotes('');
          setManualPartyName('');
          setManualPartyAddress('');
          setOrderAccountOn('normal');
          setOrderSettlementPartyId('');
          setFeedback({
            kind: 'success',
            text: `Offline Mode: Order for ${custName} saved locally and queued for auto-sync.`,
          });
        } else {
          throw err;
        }
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not submit mobile order.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConvertOrder = (order: BookerOrder) => {
    const matchedRep = order.repId ? salesReps.find((r) => r.id === order.repId) : undefined;
    setConvertSalesman(matchedRep?.repName || order.bookerName || '');
    setConvertLines(
      order.items.map((line) => {
        const matchedProd = products.find(
          (p) =>
            p.sku.toUpperCase() === line.prodCode.toUpperCase() ||
            p.name.toLowerCase() === line.prodName.toLowerCase()
        );
        const defaultBatchExp = [matchedProd?.batchNo, matchedProd?.expiryDate]
          .filter(Boolean)
          .join(' / ');
        return {
          prodCode: line.prodCode,
          prodName: line.prodName,
          qty: line.qty,
          tpRate: line.tpRate,
          batchExp: defaultBatchExp,
          bonus: line.bonus || 0,
          discPct: 0,
        };
      })
    );
    setConvertModalOrder(order);
  };

  const handleConfirmConvertOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertModalOrder) return;
    if (!convertSalesman.trim()) {
      setFeedback({
        kind: 'error',
        text: 'Select a Salesman / MR before converting this order to an invoice.',
      });
      return;
    }
    const batchCheck = checkStockBatchExpiryLines(
      'BOOKER_TO_INVOICE',
      convertLines.map((line) => ({
        itemName: line.prodName || line.prodCode,
        batchExp: line.batchExp,
        qty: line.qty,
      })),
    );
    if (!batchCheck.valid) {
      setFeedback({
        kind: 'error',
        text: batchCheck.firstError || 'Valid Batch No & Expiry Date zaroori hai (NIL / 0 allowed nahi).',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const lineOverrides = convertLines.map((line) => ({
        prodCode: line.prodCode,
        batchExp: line.batchExp.trim() || undefined,
        bonus: Math.max(0, Math.round(Number(line.bonus) || 0)),
        discountAmount: calcDiscountAmountFromPct(
          Math.max(0, Number(line.discPct) || 0),
          line.qty * line.tpRate
        ),
      }));
      await convertBookerOrderToInvoice(
        actor,
        convertModalOrder,
        customers,
        products,
        settings.invoicePrefix,
        salesReps,
        convertSalesman.trim(),
        lineOverrides
      );
      const orderNo = convertModalOrder.orderNumber;
      setConvertModalOrder(null);
      setConvertLines([]);
      setFeedback({
        kind: 'success',
        text: `Order ${orderNo} converted into an issued Distribution Invoice with operator Batch, Bonus & Disc %.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to convert order to invoice.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async (order: BookerOrder) => {
    setBusy(true);
    setFeedback(null);
    try {
      await updateBookerOrderStatus(actor, order, 'cancelled');
      setFeedback({ kind: 'success', text: `Order ${order.orderNumber} marked cancelled.` });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to cancel order.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOrder = async (order: BookerOrder) => {
    setBusy(true);
    setFeedback(null);
    try {
      await deleteBookerOrder(actor, order);
      setFeedback({ kind: 'success', text: `Deleted order ${order.orderNumber}.` });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete order.',
      });
    } finally {
      setBusy(false);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    const hasDualFilter =
      queueAccountOnFilter !== 'ALL' ||
      Boolean(queueOriginalFilter.trim()) ||
      Boolean(queueSettlementFilter.trim());
    return bookerOrders.filter((o) => {
      if (statusFilter === 'merged') {
        if (!o.notes?.startsWith('Merged from ')) return false;
      } else if (statusFilter !== 'all' && o.status !== statusFilter) {
        return false;
      }
      if (hasDualFilter) {
        const isFake = o.accountOn === 'fake' && Boolean(o.settlementPartyName);
        if (
          !matchesPartyFilter(
            {
              accountOn: isFake ? 'fake' : 'normal',
              originalCode: o.custCode,
              originalName: o.custName,
              settlementCode: isFake ? o.settlementPartyCode : o.custCode,
              settlementName: isFake ? o.settlementPartyName : o.custName,
            },
            {
              accountOnFilter: queueAccountOnFilter,
              originalQuery: queueOriginalFilter,
              settlementQuery: queueSettlementFilter,
            }
          )
        ) {
          return false;
        }
      }
      if (!q) return true;
      return `${o.orderNumber} ${o.custName} ${o.custCode} ${o.settlementPartyName || ''} ${o.bookerName} ${o.companies.join(' ')} ${o.notes || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [
    bookerOrders,
    statusFilter,
    queueSearch,
    queueAccountOnFilter,
    queueOriginalFilter,
    queueSettlementFilter,
  ]);

  const pendingOrdersCount = useMemo(
    () => bookerOrders.filter((o) => o.status === 'submitted').length,
    [bookerOrders]
  );

  const selectedMergeOrders = useMemo(
    () => bookerOrders.filter((o) => selectedMergeIds.includes(o.id)),
    [bookerOrders, selectedMergeIds]
  );

  const mergeEligibility = useMemo(
    () => evaluateOrdersMergeEligibility(selectedMergeOrders, invoices, ccvs, ccvInvoiceLocks),
    [selectedMergeOrders, invoices, ccvs, ccvInvoiceLocks]
  );

  const toggleMergeSelect = (orderId: string) => {
    setConfirmingMerge(false);
    setSelectedMergeIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const handleConfirmMerge = async () => {
    if (!mergeEligibility.eligible) {
      setFeedback({
        kind: 'error',
        text: mergeEligibility.reason || 'Selected orders merge nahi ho sakte.',
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await mergeBookerOrders(
        actor,
        selectedMergeOrders,
        invoices,
        ccvs,
        ccvInvoiceLocks
      );
      setSelectedMergeIds([]);
      setConfirmingMerge(false);
      setStatusFilter('merged');
      setFeedback({
        kind: 'success',
        text: `Successfully merged ${result.mergedFromNumbers.join(', ')} into 1 order (Customer Code: ${mergeEligibility.custCode}). Source orders cancelled — ab merged order ko Approve & Create Invoice karein.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Orders merge nahi ho sake.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExportTxt = (targetOrders: BookerOrder[], explicitBookerName?: string) => {
    const files = exportOrdersAsHaramkhtTxt(targetOrders, {
      filePrefix: 'haramkht',
      bookerName: explicitBookerName,
      uploadedAt: new Date(),
    });
    if (files.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'Export karne ke liye koi active (non-cancelled) order items nahi mile.',
      });
      return;
    }
    const summary = files.map((f) => `${f.fileName} (${f.rowCount} lines)`).join(', ');
    setFeedback({
      kind: 'success',
      text: `Order sync TXT file downloaded: ${summary}`,
    });
  };

  const recipientEmail = dashboardEval.rep?.email || userEmail || '';
  const mailtoHref = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(
    `${settings.companyName} — Daily 5 PM Sales & Target Report (${todayStr})`
  )}&body=${encodeURIComponent(dailyReportText)}`;

  return (
    <div className="space-y-5 pb-20 md:pb-6">
      {/* Compact Top App Header */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-blue-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900 truncate">
              {isTargetOnlyMode
                ? 'My Targets, Hazri & QTY-Only Order Booking'
                : 'Mobile App · Targets, 9 AM Hazri & Field Orders'}
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isTargetOnlyMode
              ? `${actor.displayName} · Value % & Unit % Targets · QTY-Only Orders (Batch/Bonus/Disc by Operator)`
              : `${actor.displayName} · Value & Unit Target Progress · TP (-15%) Field Orders · 5:00 PM Report`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            disabled={isCustomDateRange}
            aria-label="Month"
            className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg disabled:opacity-50"
          >
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                Month: {m}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={reportFromDate}
            onChange={(e) => setReportFromDate(e.target.value)}
            aria-label="From date"
            title="Custom From Date"
            className="min-h-[40px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={reportToDate}
            onChange={(e) => setReportToDate(e.target.value)}
            aria-label="To date"
            title="Custom To Date"
            className="min-h-[40px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          {isCustomDateRange && (
            <button
              type="button"
              onClick={() => {
                setReportFromDate('');
                setReportToDate('');
              }}
              className="min-h-[40px] px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
            >
              Clear
            </button>
          )}

          <select
            value={reportGroupFilter}
            onChange={(e) => setReportGroupFilter(e.target.value)}
            aria-label="Filter by Item Group"
            className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Item Groups</option>
            {reportGroupOptions.map((gk) => {
              const dec = decodeGroupKey(gk);
              return (
                <option key={gk} value={gk}>
                  {dec ? `${dec.company}: ${dec.groupName}` : gk}
                </option>
              );
            })}
            {!activeDashboardRep?.assignedGroups?.length && (
              <option value="UNASSIGNED">Unassigned Group</option>
            )}
          </select>

          {isTargetOnlyMode && onOpenMrSales && (
            <button
              type="button"
              onClick={onOpenMrSales}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Area &amp; Party Sales</span>
            </button>
          )}

          {!isTargetOnlyMode && liveAppUrl && (
            <button
              type="button"
              onClick={() => copyText(liveAppUrl, 'url')}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap shrink-0"
            >
              {copiedKey === 'url' ? <Check className="w-3.5 h-3.5 text-green-700" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'url' ? 'Link Copied' : 'Copy App Link'}</span>
            </button>
          )}
          <PWAInstallButton />
        </div>
      </section>

      {/* Desktop / Tablet Segmented Tab Bar (Bookers see Targets + QTY-Only Order Entry + Read-Only Returns/Credit Notes & Multiple Receipts) */}
      <div className="hidden md:flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-xl w-fit max-w-full">
        <button
          type="button"
          onClick={() => setActiveTab('dashboard')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'dashboard' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>Mobile Dashboard (Target %)</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('order')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'order' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShoppingBag className="w-4 h-4" />
          <span>{isTargetOnlyMode ? 'Book Order (QTY Only)' : 'Book New Order (TP)'}</span>
        </button>
        <button
          type="button"
          onClick={() => openLedgerTab('balances')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          <span>Ledger &amp; Balance Report</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('returns')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'returns' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <RotateCcw className="w-4 h-4" />
          <span>Sales Return / Credit Note</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('receipts')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'receipts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Payment Receipt (Multiple)</span>
        </button>
        {!isTargetOnlyMode && (
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'queue' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Orders Queue ({pendingOrdersCount})</span>
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-sm ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: MOBILE DASHBOARD (VALUE % & UNIT % + GRAPH + 9 AM REMINDER + TOUR SCHEDULE) */}
      {activeTab === 'dashboard' && (
        <div className="space-y-5">
          {/* Mobile Booker KPI Summary (Total Sales, Recovery/Payment, Market Debit, Return Ratio %) */}
          <BookerMobileKpiStrip
            snapshot={areaBalanceSnapshot}
            distributionSales={distributionSales}
            recoveryVouchers={recoveryVouchers}
            pharmaReturns={pharmaReturns}
            currency={settings.currency}
            title={
              isTargetOnlyMode
                ? 'My Area Dashboard (Sales, Recovery, Debit & Return %)'
                : 'Booker Dashboard (Sales, Recovery, Debit & Return %)'
            }
            onTapRecovery={() => setActiveTab('receipts')}
            onTapMarketDebit={() => openLedgerTab('balances')}
            onTapReturns={() => setActiveTab('returns')}
          />

          {/* Urgent 9:00 AM Fingerprint Reminder Banner (when >= 9 AM and not marked today & not OFF) */}
          {isNineAmDue && (
            <section className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <BellRing className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold text-amber-950">
                    9:00 AM Fingerprint Hazri Reminder ({todayStr})
                  </div>
                  <p className="text-xs text-amber-900 mt-0.5">
                    Aaj ki fingerprint hazri abhi tak nahi lagi. Agar aaj chhutti / leave hai to{' '}
                    <strong>Mark Today OFF</strong> dabayein.
                    {scheduledAreaToday ? ` Aaj ka scheduled area: ${scheduledAreaToday}.` : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={attendanceBusy}
                  onClick={handleMarkFingerprintHazri}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-xl"
                >
                  <Fingerprint className="w-4 h-4" />
                  <span>Mark 9 AM Hazri</span>
                </button>
                <button
                  type="button"
                  disabled={attendanceBusy}
                  onClick={() => void handleSaveDailyWorkOrOff('off')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-xl"
                >
                  <Coffee className="w-4 h-4" />
                  <span>Mark Today OFF</span>
                </button>
              </div>
            </section>
          )}

          {/* Urgent 5:00 PM Mandatory CP Reminder Banner */}
          {isFivePmDue && (
            <section className="bg-blue-50 border border-blue-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <BellRing className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold text-blue-950">
                    5:00 PM Mandatory Closing CP Alert ({todayStr})
                  </div>
                  <p className="text-xs text-blue-900 mt-0.5">
                    Shaam 5:00 PM ki CP (closing check-in + location) lazmi lagwayein taake aaj ki hazri complete ho.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={attendanceBusy}
                onClick={handleMarkEveningCp}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shrink-0"
              >
                <Clock className="w-4 h-4" />
                <span>Mark 5:00 PM CP Now</span>
              </button>
            </section>
          )}

          {/* MR Switcher for Manager/Admin + Pacing Strip + Notification Bell */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                <span>
                  Active Rep Dashboard · Day {pacing.elapsedDays} of {pacing.daysInMonth} ({pacing.elapsedPct}% month elapsed)
                </span>
                {!isOnline && (
                  <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                    <WifiOff className="w-3 h-3" />
                    <span>Offline Mode Ready · Terminal: {getOrCreateDeviceCode()}</span>
                  </span>
                )}
                {menuPeers.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-teal-700 font-medium">
                    <Users className="w-3 h-3" />
                    <span>{menuPeers.length + 1} tabs active in this menu</span>
                  </span>
                )}
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5">
                {dashboardEval.rep
                  ? `${dashboardEval.rep.repName} (${dashboardEval.rep.repCode}) · ${dashboardEval.companies.join(', ') || 'All Companies'}`
                  : `${actor.displayName} (${role.toUpperCase()})`}
              </div>
              {dashboardEval.rep && (
                <div className="text-[11px] font-medium text-teal-800 mt-0.5">
                  Assigned Groups: {formatAssignedGroupsLabel(dashboardEval.rep.assignedGroups)} · Period: {reportPeriodLabel}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isNotificationSupported() && (
                <button
                  type="button"
                  onClick={handleEnableNineAmNotification}
                  className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border ${
                    notifPerm === 'granted'
                      ? 'bg-green-50 text-green-800 border-green-200'
                      : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>{notifPerm === 'granted' ? '9 AM / 5 PM Alert ON' : 'Enable CP Alerts'}</span>
                </button>
              )}

              {salesReps.length > 0 && (canConvert || !matchedOwnRep) && (
                <select
                  value={activeDashboardRep?.id || ''}
                  onChange={(e) => setDashboardRepId(e.target.value)}
                  aria-label="Select MR dashboard"
                  className="min-h-[44px] px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-xl"
                >
                  {salesReps.map((r) => (
                    <option key={r.id} value={r.id}>
                      MR: {r.repName} ({r.repCode})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </section>

          {/* 9:00 AM & 5:00 PM CP Fingerprint Attendance + Live GPS & Battery/Network Bar */}
          <section className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <Fingerprint className="w-4 h-4 text-blue-400" />
                  <span>Daily 9:00 AM Hazri &amp; 5:00 PM CP · {actor.displayName}</span>
                </div>
                <div className="text-xs text-slate-300">
                  {todayOwnAttendance ? (
                    todayOwnAttendance.hazriStatus === 'off' ? (
                      <span>
                        Today ({todayStr}): <strong className="text-blue-300">OFF (Day Marked Off)</strong>
                      </span>
                    ) : (
                      <span>
                        9 AM:{' '}
                        <strong className={todayOwnAttendance.hazriStatus === 'hazir' ? 'text-green-400' : 'text-red-400'}>
                          {todayOwnAttendance.hazriStatus === 'hazir' ? 'HAZIR' : 'GHAIR HAZIR'}
                        </strong>{' '}
                        at {todayOwnAttendance.checkInTime} · 5 PM CP:{' '}
                        <strong className={todayOwnAttendance.cp5pmTime ? 'text-green-400' : 'text-amber-300'}>
                          {todayOwnAttendance.cp5pmTime || 'Pending'}
                        </strong>
                      </span>
                    )
                  ) : (
                    <span>Rozana subah 9:00 AM aur shaam 5:00 PM CP lagayein (Admin, Manager, MR sab ke liye lazmi).</span>
                  )}
                </div>
                {scheduledAreaToday && (
                  <div className="text-xs text-blue-300 font-medium">
                    Today&apos;s Tour Route ({WEEK_DAYS_LIST.find((d) => d.key === todayWeekdayKey)?.label}):{' '}
                    <strong className="text-white">{scheduledAreaToday}</strong>
                  </div>
                )}
                <div className="text-[11px] font-mono text-slate-300 flex flex-wrap items-center gap-3">
                  {ownLatestPing && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>
                        {ownLatestPing.isAtHome ? 'At Home (Ghair Hazir)' : 'Field Work (Hazir)'} ·{' '}
                        {ownLatestPing.lat.toFixed(4)}, {ownLatestPing.lng.toFixed(4)}
                      </span>
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                    <span>
                      Battery: {typeof deviceTelemetry.batteryPct === 'number' ? `${deviceTelemetry.batteryPct}%` : '—'}
                      {deviceTelemetry.batteryCharging ? '⚡' : ''}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <Wifi className="w-3.5 h-3.5 text-sky-400" />
                    <span>
                      {deviceTelemetry.isOnline ? deviceTelemetry.networkType || 'Online' : 'Offline'}
                      {typeof deviceTelemetry.downlinkMbps === 'number' ? ` (${deviceTelemetry.downlinkMbps} Mbps)` : ''}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <Clock className="w-3.5 h-3.5 text-amber-300" />
                    <span>
                      Duty:{' '}
                      {isWithinDutyHours(new Date(), {
                        checkedInToday: Boolean(todayOwnAttendance && todayOwnAttendance.hazriStatus !== 'off'),
                        checkedOutToday: Boolean(todayOwnAttendance?.cp5pmTime),
                      })
                        ? 'Active (9 AM–5 PM)'
                        : 'Off Hours'}
                    </span>
                  </span>
                  {pendingTrackingCount > 0 && (
                    <button
                      type="button"
                      disabled={syncingTracking || !isOnline}
                      onClick={() => {
                        setSyncingTracking(true);
                        void syncOfflineTrackingToServer()
                          .then((res) => {
                            setPendingTrackingCount(res.remaining);
                            if (res.syncedBreadcrumbs + res.syncedCheckIns + res.syncedAlerts > 0) {
                              setFeedback({
                                kind: 'success',
                                text: `Tracking Synced: ${res.syncedBreadcrumbs} route pts, ${res.syncedCheckIns} visits, ${res.syncedAlerts} alerts.`,
                              });
                            }
                          })
                          .finally(() => setSyncingTracking(false));
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      <span>
                        {syncingTracking
                          ? 'Syncing...'
                          : `${pendingTrackingCount} offline pts · Sync Now`}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!biometricEnrolled && biometricAvailable && (
                  <button
                    type="button"
                    disabled={attendanceBusy}
                    onClick={handleEnrollFingerprint}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white rounded-xl disabled:opacity-50"
                  >
                    <Fingerprint className="w-4 h-4" />
                    <span>Enroll Finger</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={attendanceBusy}
                  onClick={handleMarkFingerprintHazri}
                  className="min-h-[46px] inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-xl disabled:opacity-50"
                >
                  <Fingerprint className="w-4 h-4" />
                  <span>
                    {attendanceBusy
                      ? 'Verifying...'
                      : todayOwnAttendance && todayOwnAttendance.hazriStatus !== 'off'
                      ? '9 AM Done (Re-Verify)'
                      : '9:00 AM Hazri'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={attendanceBusy}
                  onClick={handleMarkEveningCp}
                  className={`min-h-[46px] inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl border disabled:opacity-50 ${
                    todayOwnAttendance?.cp5pmTime
                      ? 'bg-emerald-700 border-emerald-500 text-white'
                      : 'bg-amber-600 hover:bg-amber-500 border-amber-400 text-white'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                  <span>{todayOwnAttendance?.cp5pmTime ? `5 PM CP: ${todayOwnAttendance.cp5pmTime}` : '5:00 PM CP'}</span>
                </button>

                <button
                  type="button"
                  disabled={attendanceBusy}
                  onClick={() => {
                    if (liveGpsEnabled) {
                      setLiveGpsEnabled(false);
                    } else {
                      void handlePingGpsNow();
                    }
                  }}
                  className={`min-h-[46px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border ${
                    liveGpsEnabled
                      ? 'bg-green-700 border-green-500 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Navigation className="w-4 h-4" />
                  <span>{liveGpsEnabled ? 'Live GPS: ON' : 'Share GPS'}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Weekly Tour Plan & Daily Working Hisab / OFF Day Log */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Weekly Tour Schedule &amp; Daily Working Hisab ({todayStr})
                </h3>
              </div>
              <div className="text-xs font-mono text-slate-600">
                Today&apos;s Orders: {dashboardEval.todayOrderCount} · {dashboardEval.todayBookedPacks} packs (
                {formatMoney(dashboardEval.todayBookedValue, 'PKR')})
              </div>
            </div>

            {/* 7-Day Route Strip */}
            {activeDashboardRep?.weeklySchedule &&
              Object.keys(activeDashboardRep.weeklySchedule).length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                  {WEEK_DAYS_LIST.map((day) => {
                    const area = activeDashboardRep.weeklySchedule?.[day.key] || '—';
                    const isToday = day.key === todayWeekdayKey;
                    const isOff = area.trim().toUpperCase() === 'OFF';
                    return (
                      <div
                        key={day.key}
                        className={`p-2.5 rounded-xl border text-xs ${
                          isToday
                            ? 'bg-slate-900 text-white border-slate-900'
                            : isOff
                            ? 'bg-blue-50 text-blue-900 border-blue-200'
                            : 'bg-slate-50 text-slate-800 border-slate-200'
                        }`}
                      >
                        <div className={`text-[10px] font-semibold uppercase ${isToday ? 'text-blue-300' : 'text-slate-500'}`}>
                          {day.short} {isToday ? '· TODAY' : ''}
                        </div>
                        <div className="font-semibold truncate mt-0.5">{area}</div>
                      </div>
                    );
                  })}
                </div>
              )}

            {/* Daily Working / OFF Form (Works Offline & Online) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Visited Area Today
                </label>
                <input
                  type="text"
                  value={visitedAreaInput}
                  onChange={(e) => setVisitedAreaInput(e.target.value)}
                  placeholder={scheduledAreaToday || 'e.g. Hangu / Thall Doaba'}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Total Doctor/Shop Calls
                </label>
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={callsCountInput}
                  onChange={(e) => setCallsCountInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Productive Calls (Orders)
                </label>
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={productiveCallsInput}
                  onChange={(e) => setProductiveCallsInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-xl"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Daily Working Notes (Optional)
                </label>
                <input
                  type="text"
                  value={workSummaryInput}
                  onChange={(e) => setWorkSummaryInput(e.target.value)}
                  placeholder="Market visits, recovery or leave reason..."
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={attendanceBusy}
                onClick={() => void handleSaveDailyWorkOrOff('off')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl disabled:opacity-50"
              >
                <Coffee className="w-4 h-4" />
                <span>Mark Today OFF</span>
              </button>
              <button
                type="button"
                disabled={attendanceBusy}
                onClick={() => void handleSaveDailyWorkOrOff('working')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50"
              >
                <Briefcase className="w-4 h-4" />
                <span>{isOnline ? 'Save Daily Working' : 'Save Daily Working (Offline)'}</span>
              </button>
            </div>
          </section>

          {/* Value-Wise & Unit-Wise Progress Rings + Assigned Area Outstanding */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Value Target % Card */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-medium text-slate-500">Value Target Achievement (PKR)</div>
                <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {formatMoney(dashboardEval.totalSoldValuePkr, 'PKR')}
                </div>
                <div className="text-xs text-slate-600 font-mono tabular-nums">
                  Target: {formatMoney(dashboardEval.effectiveValueTarget, 'PKR')}
                </div>
                <div
                  className={`text-xs font-semibold pt-1 ${
                    dashboardEval.valueRemark.tone === 'green'
                      ? 'text-green-700'
                      : dashboardEval.valueRemark.tone === 'amber'
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }`}
                >
                  {dashboardEval.valuePct}% · {dashboardEval.valueRemark.label}
                </div>
              </div>
              <ProgressRing
                pct={dashboardEval.valuePct}
                colorClass={
                  dashboardEval.valueRemark.tone === 'green'
                    ? 'text-green-600'
                    : dashboardEval.valueRemark.tone === 'amber'
                    ? 'text-amber-500'
                    : 'text-red-600'
                }
              />
            </section>

            {/* Unit / Pack Target % Card */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-medium text-slate-500">Unit / Pack Target Achievement</div>
                <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {dashboardEval.totalSoldPacks} <span className="text-sm font-normal text-slate-500">packs</span>
                </div>
                <div className="text-xs text-slate-600 font-mono tabular-nums">
                  Target: {dashboardEval.totalTargetPacks} packs
                </div>
                <div
                  className={`text-xs font-semibold pt-1 ${
                    dashboardEval.unitRemark.tone === 'green'
                      ? 'text-green-700'
                      : dashboardEval.unitRemark.tone === 'amber'
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }`}
                >
                  {dashboardEval.unitPct}% · {dashboardEval.unitRemark.label}
                </div>
              </div>
              <ProgressRing
                pct={dashboardEval.unitPct}
                colorClass={
                  dashboardEval.unitRemark.tone === 'green'
                    ? 'text-green-600'
                    : dashboardEval.unitRemark.tone === 'amber'
                    ? 'text-amber-500'
                    : 'text-red-600'
                }
              />
            </section>

            {/* Total Assigned Area Outstanding + Quick Booking / Ledger Card */}
            <section className="bg-slate-900 text-white rounded-2xl p-5 flex flex-col justify-between gap-3.5 md:col-span-2 lg:col-span-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Wallet className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {isTargetOnlyMode
                        ? 'Assigned Area Outstanding'
                        : 'Total Area Outstanding'}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {areaBalanceSnapshot.summary.partyCount} parties
                  </span>
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-amber-300">
                  {formatMoney(areaBalanceSnapshot.summary.totalOutstandingBalance, settings.currency)}
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {effectiveSnapshotAreas.length === 0 ? (
                    <span className="text-[11px] text-amber-300/90">
                      No areas assigned yet
                    </span>
                  ) : (
                    <>
                      {effectiveSnapshotAreas.slice(0, 4).map((area) => (
                        <span
                          key={area}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 text-[10px] font-medium text-slate-200"
                        >
                          <MapPin className="w-2.5 h-2.5" />
                          {area}
                        </span>
                      ))}
                      {effectiveSnapshotAreas.length > 4 && (
                        <span className="text-[10px] text-slate-400 px-1 py-0.5">
                          +{effectiveSnapshotAreas.length - 4} more
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('order')}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-2 bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold rounded-xl transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Book</span>
                </button>
                <button
                  type="button"
                  onClick={() => openLedgerTab('balances')}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-2 bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold rounded-xl transition-colors"
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span>Balances</span>
                </button>
                <button
                  type="button"
                  onClick={() => openLedgerTab('party_ledger')}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1 px-2 py-2 bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold rounded-xl transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span>Ledger</span>
                </button>
              </div>
            </section>
          </div>

          {/* Target vs Achievement Graph (Responsive SVG Comparison for Mobile & Desktop) */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <BarChart2 className="w-4 h-4 text-blue-700" />
                  <span>Target vs. Achievement Graph ({selectedMonth})</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Visual comparison of assigned Target vs achieved Sales across Value (PKR) and Units (Packs)
                </p>
              </div>

              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
                <button
                  type="button"
                  onClick={() => setGraphMode('overview')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    graphMode === 'overview'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Value &amp; Units
                </button>
                <button
                  type="button"
                  onClick={() => setGraphMode('items')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    graphMode === 'items'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Item-Wise Chart
                </button>
              </div>
            </div>

            {graphMode === 'overview' ? (
              <div className="space-y-4">
                {[
                  {
                    label: 'Sales Value (PKR)',
                    targetVal: dashboardEval.effectiveValueTarget,
                    achievedVal: dashboardEval.totalSoldValuePkr,
                    pct: dashboardEval.valuePct,
                    targetFmt: formatMoney(dashboardEval.effectiveValueTarget, 'PKR'),
                    achievedFmt: formatMoney(dashboardEval.totalSoldValuePkr, 'PKR'),
                    barColor: dashboardEval.valuePct >= 100 ? '#16a34a' : '#2563eb',
                  },
                  {
                    label: 'Unit Volume (Packs)',
                    targetVal: dashboardEval.totalTargetPacks,
                    achievedVal: dashboardEval.totalSoldPacks,
                    pct: dashboardEval.unitPct,
                    targetFmt: `${dashboardEval.totalTargetPacks} packs`,
                    achievedFmt: `${dashboardEval.totalSoldPacks} packs`,
                    barColor: dashboardEval.unitPct >= 100 ? '#16a34a' : '#0284c7',
                  },
                ].map((metric) => {
                  const maxScale = Math.max(metric.targetVal, metric.achievedVal, 1);
                  const targetW = Math.round((metric.targetVal / maxScale) * 100);
                  const achW = Math.round((metric.achievedVal / maxScale) * 100);
                  return (
                    <div key={metric.label} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800">{metric.label}</span>
                        <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                          {metric.pct}% Achieved
                        </span>
                      </div>
                      <svg viewBox="0 0 600 54" className="w-full h-14 overflow-visible" role="img" aria-label={metric.label}>
                        <text x="0" y="14" className="fill-slate-500 text-[11px] font-medium">
                          Target
                        </text>
                        <rect x="65" y="4" width="420" height="14" rx="3" fill="#e2e8f0" />
                        <rect
                          x="65"
                          y="4"
                          width={Math.max(4, (420 * targetW) / 100)}
                          height="14"
                          rx="3"
                          fill="#1e293b"
                        />
                        <text x="495" y="15" className="fill-slate-800 text-[11px] font-mono font-semibold">
                          {metric.targetFmt}
                        </text>

                        <text x="0" y="42" className="fill-slate-500 text-[11px] font-medium">
                          Achieved
                        </text>
                        <rect x="65" y="32" width="420" height="14" rx="3" fill="#e2e8f0" />
                        <rect
                          x="65"
                          y="32"
                          width={Math.max(metric.achievedVal > 0 ? 4 : 0, (420 * achW) / 100)}
                          height="14"
                          rx="3"
                          fill={metric.barColor}
                        />
                        <text x="495" y="43" className="fill-blue-700 text-[11px] font-mono font-bold">
                          {metric.achievedFmt}
                        </text>
                      </svg>
                    </div>
                  );
                })}

                <div className="flex items-center gap-5 text-[11px] text-slate-600 pt-1">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-slate-800 inline-block rounded-sm" />
                    <span>Assigned Target</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-blue-600 inline-block rounded-sm" />
                    <span>Achieved Sales</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-green-600 inline-block rounded-sm" />
                    <span>100%+ Completed</span>
                  </span>
                </div>
              </div>
            ) : dashboardEval.itemRows.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No item-wise targets assigned for {selectedMonth} yet.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="overflow-x-auto">
                  {(() => {
                    const chartItems = dashboardEval.itemRows.slice(0, 8);
                    const maxPacks = Math.max(
                      1,
                      ...chartItems.map((it) => Math.max(it.targetPacks, it.achievedPacks))
                    );
                    const barGroupW = 74;
                    const svgW = Math.max(480, chartItems.length * barGroupW + 40);
                    return (
                      <svg
                        viewBox={`0 0 ${svgW} 210`}
                        className="min-w-[480px] w-full h-56"
                        role="img"
                        aria-label="Item-wise target versus achievement chart"
                      >
                        <line x1="20" y1="160" x2={svgW - 10} y2="160" stroke="#cbd5e1" strokeWidth="1" />
                        {chartItems.map((it, idx) => {
                          const x = 32 + idx * barGroupW;
                          const targetH = Math.round((it.targetPacks / maxPacks) * 125);
                          const achH = Math.round((it.achievedPacks / maxPacks) * 125);
                          const barColor = it.unitPct >= 100 ? '#16a34a' : '#2563eb';
                          const shortName =
                            it.prodName.length > 10 ? `${it.prodName.slice(0, 9)}…` : it.prodName;
                          return (
                            <g key={it.prodCode}>
                              <text
                                x={x + 22}
                                y={154 - Math.max(targetH, achH) - 6}
                                textAnchor="middle"
                                className="fill-slate-700 text-[10px] font-mono font-bold"
                              >
                                {it.unitPct}%
                              </text>
                              <rect
                                x={x}
                                y={160 - targetH}
                                width="20"
                                height={Math.max(2, targetH)}
                                rx="3"
                                fill="#1e293b"
                              />
                              <rect
                                x={x + 24}
                                y={160 - achH}
                                width="20"
                                height={achH > 0 ? Math.max(2, achH) : 0}
                                rx="3"
                                fill={barColor}
                              />
                              <text
                                x={x + 22}
                                y="176"
                                textAnchor="middle"
                                className="fill-slate-800 text-[10px] font-medium"
                              >
                                {shortName}
                              </text>
                              <text
                                x={x + 22}
                                y="191"
                                textAnchor="middle"
                                className="fill-slate-500 text-[9px] font-mono"
                              >
                                {it.achievedPacks}/{it.targetPacks}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-5 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-slate-800 inline-block rounded-sm" />
                    <span>Target Packs</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-blue-600 inline-block rounded-sm" />
                    <span>Sold Packs</span>
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* Daily 5:00 PM Sales Auto-Mail Card */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Daily 5:00 PM Sales &amp; Target Email Summary
                  </h3>
                  {dashboardEval.isDue5Pm && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                      <Clock className="w-3.5 h-3.5" />
                      <span>5 PM Due Today</span>
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  Recipient: <span className="font-mono text-slate-800">{recipientEmail || 'Set email in MR Targets'}</span> · Schedule:{' '}
                  <span className="font-mono">{dashboardEval.rep?.dailyEmailTime || '17:00'}</span>
                  {dashboardEval.rep?.lastEmailSentDate === todayStr && ' · Sent Today'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!dashboardEval.rep}
                  onClick={() => {
                    if (!dashboardEval.rep) return;
                    void exportAutoMailStyledExcel({
                      filename: `automail_${dashboardEval.rep.repCode}_${isCustomDateRange ? `${reportFromDate || 'start'}_to_${reportToDate || 'end'}` : selectedMonth}`,
                      title: `${settings.companyName} — Auto-Mail Target & Performance Report`,
                      periodLabel: `Period: ${reportPeriodLabel} (As of ${todayStr})`,
                      summaryRows: [
                        {
                          repCode: dashboardEval.rep.repCode,
                          repName: dashboardEval.rep.repName,
                          email: recipientEmail || '—',
                          companies: dashboardEval.companies.join(', ') || 'All',
                          areas: dashboardEval.areas.join(', ') || 'All Areas',
                          plannedAreaToday: scheduledAreaToday || '—',
                          valueTargetPkr: dashboardEval.effectiveValueTarget,
                          achievedValuePkr: dashboardEval.totalSoldValuePkr,
                          valuePct: dashboardEval.valuePct,
                          unitTargetPacks: dashboardEval.totalTargetPacks,
                          achievedPacks: dashboardEval.totalSoldPacks,
                          unitPct: dashboardEval.unitPct,
                          todaySalesPkr: 0,
                        },
                      ],
                      itemRows: dashboardEval.itemRows.map((it) => ({
                        repName: dashboardEval.rep!.repName,
                        prodCode: it.prodCode,
                        prodName: it.prodName,
                        company: it.company || 'LISKO',
                        itemGroup: it.itemGroup || 'Unassigned',
                        targetPacks: it.targetPacks,
                        achievedPacks: it.achievedPacks,
                        unitPct: it.unitPct,
                        targetValuePkr: it.targetValuePkr,
                        achievedValuePkr: it.achievedValuePkr,
                        valuePct: it.valPct,
                      })),
                    });
                  }}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-green-900 bg-green-100 hover:bg-green-200 border border-green-300 rounded-xl disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Auto-Mail Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyText(dailyReportText, 'report')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-xl"
                >
                  {copiedKey === 'report' ? <Check className="w-3.5 h-3.5 text-green-700" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'report' ? 'Report Copied' : 'Copy Summary'}</span>
                </button>
                <a
                  href={mailtoHref}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send 5 PM Email</span>
                </a>
                {canConvert && dashboardEval.rep && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (!dashboardEval.rep) return;
                      setBusy(true);
                      await markRepEmailDispatched(actor, dashboardEval.rep, todayStr);
                      await onReload();
                      setBusy(false);
                    }}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-green-800 bg-green-50 hover:bg-green-100 border border-green-200 rounded-xl"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Sent</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Group-Wise Sales Summary inside Mobile Dashboard */}
          {dashboardEval.groupBreakdown.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Group-Wise Performance ({reportPeriodLabel})
                </h3>
                <span className="text-xs text-slate-500">
                  {dashboardEval.groupBreakdown.length} group(s)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {dashboardEval.groupBreakdown.map((g) => (
                  <div
                    key={g.groupKey}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{g.itemGroup}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {g.company} · {g.itemCount} items
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono font-bold text-slate-900 tabular-nums">
                        {formatMoney(g.valuePkr, 'PKR')}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                        {g.packs} units
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Item-Wise Target vs Sales (Units % & Value %) */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Item-Wise Target vs Sales ({reportPeriodLabel})
                </h3>
                <p className="text-xs text-slate-500">
                  Strictly scoped to MR Assigned Groups · Both Unit % (Packs) and Value % (PKR) tracked automatically
                </p>
              </div>
            </div>

            {dashboardEval.itemRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No item-wise targets assigned to this MR (or matching the selected Item Group) for {reportPeriodLabel}. Ask Admin/Manager to assign targets under <strong>MR &amp; Rep Targets</strong>.
              </div>
            ) : (
              <>
                {/* Mobile Touch Cards */}
                <div className="sm:hidden divide-y divide-slate-200">
                  {dashboardEval.itemRows.map((it) => {
                    const toneCls =
                      it.remark.tone === 'green'
                        ? 'text-green-700'
                        : it.remark.tone === 'amber'
                        ? 'text-amber-700'
                        : 'text-red-700';
                    return (
                      <div key={it.prodCode} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-slate-900">{it.prodName}</div>
                            <div className="text-xs font-mono text-slate-500">
                              {it.prodCode} · {it.company || 'LISKO'} · Group: {it.itemGroup || 'Unassigned'}
                            </div>
                          </div>
                          <span className={`text-xs font-semibold ${toneCls}`}>{it.remark.label}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="p-2.5 bg-slate-50 rounded-xl">
                            <div className="text-slate-500">Units (Packs)</div>
                            <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {it.achievedPacks} / {it.targetPacks} ({it.unitPct}%)
                            </div>
                          </div>
                          <div className="p-2.5 bg-slate-50 rounded-xl">
                            <div className="text-slate-500">Value (PKR)</div>
                            <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {formatMoney(it.achievedValuePkr, 'PKR')} ({it.valPct}%)
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Item</th>
                        <th className="py-2.5 px-4 font-medium">Company</th>
                        <th className="py-2.5 px-4 font-medium">Item Group</th>
                        <th className="py-2.5 px-4 font-medium text-right">Target Units</th>
                        <th className="py-2.5 px-4 font-medium text-right">Sold Units</th>
                        <th className="py-2.5 px-4 font-medium text-right">Unit %</th>
                        <th className="py-2.5 px-4 font-medium text-right">Target Value</th>
                        <th className="py-2.5 px-4 font-medium text-right">Sold Value</th>
                        <th className="py-2.5 px-4 font-medium text-right">Value %</th>
                        <th className="py-2.5 px-4 font-medium">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {dashboardEval.itemRows.map((it) => {
                        const cls =
                          it.remark.tone === 'green'
                            ? 'text-green-700 font-semibold'
                            : it.remark.tone === 'amber'
                            ? 'text-amber-700 font-medium'
                            : 'text-red-700 font-semibold';
                        return (
                          <tr key={it.prodCode} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-medium text-slate-900">
                              {it.prodName} <span className="font-mono text-slate-400">({it.prodCode})</span>
                            </td>
                            <td className="py-2.5 px-4 font-mono text-slate-600">{it.company || '—'}</td>
                            <td className="py-2.5 px-4 text-slate-700">{it.itemGroup || 'Unassigned'}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">{it.targetPacks}</td>
                            <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">{it.achievedPacks}</td>
                            <td className={`py-2.5 px-4 text-right font-mono tabular-nums ${cls}`}>{it.unitPct}%</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                              {formatMoney(it.targetValuePkr, 'PKR')}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                              {formatMoney(it.achievedValuePkr, 'PKR')}
                            </td>
                            <td className={`py-2.5 px-4 text-right font-mono tabular-nums ${cls}`}>{it.valPct}%</td>
                            <td className={`py-2.5 px-4 ${cls}`}>{it.remark.label}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: MOBILE ORDER BOOKING (Bookers enter QTY-only; Operator sets Batch/Bonus/Disc% at invoice conversion) */}
      {activeTab === 'order' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 max-w-3xl mx-auto w-full space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                {isTargetOnlyMode ? 'New Booking Order (QTY Only)' : 'New Field Order (Trade Price -15%)'}
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">{actor.displayName}</span>
          </div>
          {isTargetOnlyMode && (
            <div className="space-y-2">
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                <strong>Order Booking Only:</strong> Invoice yahan se nahi banegi. Computer Operator aapka order approve karke official invoice banayega (Batch, Bonus &amp; Disc % ke saath).
              </div>
              {bookerAssignedAreas.length === 0 ? (
                <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
                  <strong>No Areas Assigned:</strong> Admin se apna area assign karwayein taa-ke sirf aapke area ke customers show hon aur aap order book kar sakein.
                </div>
              ) : (
                <div className="text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 flex flex-wrap items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-semibold">Assigned Area Customers Only ({partyOptions.length}):</span>
                  <span>{bookerAssignedAreas.join(', ')}</span>
                </div>
              )}
            </div>
          )}

          <BookerShopCheckInCard
            actorUid={actor.uid}
            actorName={actor.displayName}
            repId={activeDashboardRep?.id}
            partyOptions={partyOptions}
            assignedAreas={bookerAssignedAreas}
            isBookerRestricted={isTargetOnlyMode}
            isOnline={isOnline}
            onSynced={() => {
              void getOfflineTrackingQueueCounts().then((c) => setPendingTrackingCount(c.total));
            }}
          />

          <form onSubmit={handleSubmitOrder} className="space-y-4">
            {/* Party Selection */}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Original Party (Sales + Approval)
              </label>
              <select
                value={selectedPartyKey}
                onChange={(e) => {
                  const key = e.target.value;
                  setSelectedPartyKey(key);
                  const matched = key
                    ? findPartyInDirectory(unifiedParties, { custCode: key })
                    : undefined;
                  if (matched && matched.accountOn === 'fake' && matched.settlementPartyId) {
                    setOrderAccountOn('fake');
                    setOrderSettlementPartyId(matched.settlementPartyId);
                  } else {
                    setOrderAccountOn('normal');
                    setOrderSettlementPartyId('');
                  }
                }}
                className="w-full min-h-[44px] px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl"
              >
                <option value="">— Enter New Party Below —</option>
                {partyOptions.map((p) => (
                  <option key={p.custCode} value={p.custCode}>
                    {p.custName} ({p.custCode})
                  </option>
                ))}
              </select>
            </div>

            {!selectedPartyKey && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    New Party Name
                  </label>
                  <input
                    value={manualPartyName}
                    onChange={(e) => setManualPartyName(e.target.value)}
                    placeholder="e.g. Medask Pharmacy Kohat"
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Area / Address
                  </label>
                  <input
                    value={manualPartyAddress}
                    onChange={(e) => setManualPartyAddress(e.target.value)}
                    placeholder="e.g. Kohat Cantt / Hangu"
                    className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                  />
                </div>
              </div>
            )}

            {/* Global Dual Account Setup (Account On + Dynamic Settlement Party) */}
            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800">
                  Account On
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canOverrideSettlement}
                    onClick={() => {
                      setOrderAccountOn('normal');
                      setOrderSettlementPartyId('');
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-60 ${
                      orderAccountOn === 'normal'
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    disabled={!canOverrideSettlement}
                    onClick={() => setOrderAccountOn('fake')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-60 ${
                      orderAccountOn === 'fake'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Fake (Dual Account)
                  </button>
                </div>
              </div>

              {orderAccountOn === 'fake' && (
                <div>
                  <label className="block text-xs font-semibold text-amber-950 mb-1">
                    Payment / Settlement Account (Printed Invoice Party) *
                  </label>
                  <select
                    value={orderSettlementPartyId}
                    disabled={!canOverrideSettlement}
                    onChange={(e) => setOrderSettlementPartyId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs bg-white border border-amber-300 rounded-xl disabled:opacity-60"
                  >
                    <option value="">— Select Settlement / Printed Party —</option>
                    {unifiedParties.map((up) => (
                      <option key={up.id} value={up.id}>
                        {up.custCode ? `[${up.custCode}] ` : ''}
                        {up.company}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Order Date</label>
                <input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">MR / Rep (Optional)</label>
                <select
                  value={selectedRepId || activeDashboardRep?.id || ''}
                  onChange={(e) => setSelectedRepId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl"
                >
                  <option value="">Self ({actor.displayName})</option>
                  {salesReps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.repName} ({r.repCode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Companies */}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Companies</label>
              <div className="flex flex-wrap gap-2">
                {availableCompanies.map((comp) => {
                  const active = selectedCompanies.includes(comp);
                  return (
                    <button
                      key={comp}
                      type="button"
                      onClick={() =>
                        setSelectedCompanies((prev) =>
                          active ? prev.filter((c) => c !== comp) : [...prev, comp]
                        )
                      }
                      className={`min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {comp}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Item Picker */}
            <div className="p-3.5 bg-slate-50 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800">Add Product (MRP ↔ TP -15%)</div>
                {activeBookingRep && (activeBookingRep.assignedGroups?.length || 0) > 0 && (
                  <span className="text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                    MR Group Scope: {formatAssignedGroupsLabel(activeBookingRep.assignedGroups)}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  placeholder="Search item name, code, or group..."
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                />
                <select
                  value={bookingGroupFilter}
                  onChange={(e) => setBookingGroupFilter(e.target.value)}
                  aria-label="Filter items by group"
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  <option value="ALL">All Allowed Item Groups</option>
                  {bookingGroupOptions.map((gk) => {
                    const dec = decodeGroupKey(gk);
                    return (
                      <option key={gk} value={gk}>
                        {dec ? `${dec.company}: ${dec.groupName}` : gk}
                      </option>
                    );
                  })}
                  {!activeBookingRep?.assignedGroups?.length && (
                    <option value="UNASSIGNED">Unassigned Group</option>
                  )}
                </select>
              </div>
              <div className="flex gap-2">
                <select
                  value={selectedCatalogCode || filteredCatalog[0]?.prodCode || ''}
                  onChange={(e) => setSelectedCatalogCode(e.target.value)}
                  className="flex-1 min-h-[44px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  {filteredCatalog.map((item) => (
                    <option key={item.prodCode} value={item.prodCode}>
                      {item.prodName} ({item.prodCode}) [{item.company} / {item.itemGroup || 'Unassigned'}] — TP Rs.{item.tpRate}
                    </option>
                  ))}
                  {filteredCatalog.length === 0 && (
                    <option value="">No items available for selected MR / Group</option>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => handleAddLine()}
                  disabled={filteredCatalog.length === 0}
                  className="min-h-[44px] min-w-[84px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shrink-0 disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            {/* Tactile Order Lines */}
            {lines.length > 0 && (
              <div className="space-y-3">
                {lines.map((line, idx) => (
                  <div key={line.prodCode} className="p-3.5 border border-slate-200 rounded-xl space-y-3 bg-white">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{line.prodName}</div>
                        <div className="text-xs font-mono text-slate-500">
                          {line.prodCode} · {line.company}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-red-700"
                        aria-label={`Remove ${line.prodName}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className={`grid grid-cols-2 ${isTargetOnlyMode ? 'sm:grid-cols-3' : 'sm:grid-cols-4'} gap-2.5`}>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">MRP</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={isTargetOnlyMode}
                          value={line.mrp}
                          onChange={(e) => {
                            const mrp = Number(e.target.value) || 0;
                            updateLine(idx, { mrp, tpRate: calcTpFromMrp(mrp) });
                          }}
                          className="w-full min-h-[44px] px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-50 disabled:text-slate-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">TP (-15%)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={isTargetOnlyMode}
                          value={line.tpRate}
                          onChange={(e) => {
                            const tpRate = Number(e.target.value) || 0;
                            updateLine(idx, { tpRate, mrp: calcMrpFromTp(tpRate) });
                          }}
                          className="w-full min-h-[44px] px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-50 disabled:text-slate-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Qty (Packs)</label>
                        <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden">
                          <button
                            type="button"
                            onClick={() => updateLine(idx, { qty: Math.max(1, line.qty - 1) })}
                            className="min-h-[44px] min-w-[38px] flex items-center justify-center bg-slate-50 hover:bg-slate-100 text-slate-700"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={line.qty}
                            onChange={(e) => updateLine(idx, { qty: Number(e.target.value) || 1 })}
                            className="w-full min-h-[44px] px-1 py-2 text-center text-xs font-mono border-x border-slate-200"
                          />
                          <button
                            type="button"
                            onClick={() => updateLine(idx, { qty: line.qty + 1 })}
                            className="min-h-[44px] min-w-[38px] flex items-center justify-center bg-slate-50 hover:bg-slate-100 text-slate-700"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {!isTargetOnlyMode && (
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Bonus</label>
                          <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden">
                            <button
                              type="button"
                              onClick={() => updateLine(idx, { bonus: Math.max(0, line.bonus - 1) })}
                              className="min-h-[44px] min-w-[38px] flex items-center justify-center bg-slate-50 hover:bg-slate-100 text-slate-700"
                              aria-label="Decrease bonus"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min="0"
                              value={line.bonus}
                              onChange={(e) => updateLine(idx, { bonus: Number(e.target.value) || 0 })}
                              className="w-full min-h-[44px] px-1 py-2 text-center text-xs font-mono border-x border-slate-200"
                            />
                            <button
                              type="button"
                              onClick={() => updateLine(idx, { bonus: line.bonus + 1 })}
                              className="min-h-[44px] min-w-[38px] flex items-center justify-center bg-slate-50 hover:bg-slate-100 text-slate-700"
                              aria-label="Increase bonus"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {isTargetOnlyMode && (
                      <p className="text-[11px] text-slate-500">
                        Batch, Bonus &amp; Disc % will be assigned by Computer Operator during invoice creation.
                      </p>
                    )}

                    <div className="flex justify-between items-center text-xs pt-2 border-t border-slate-100">
                      <span className="text-slate-500">
                        {isTargetOnlyMode ? `Qty: ${line.qty} Packs` : `Total Packs: ${line.qty + line.bonus}`}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatMoney(line.lineTotalTp, 'PKR')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Order Notes (Optional)</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={isTargetOnlyMode ? 'Delivery instructions...' : 'Delivery instructions or bonus scheme...'}
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>

            <div className="p-4 bg-slate-900 text-white rounded-xl flex items-center justify-between">
              <div className="text-xs">
                <div>
                  Packs:{' '}
                  <strong className="font-mono">
                    {isTargetOnlyMode ? totals.totalPacks : `${totals.totalPacks} + ${totals.totalBonus} Bon`}
                  </strong>
                </div>
                <div className="text-slate-300">{lines.length} items selected</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-300">Order TP Total</div>
                <div className="font-mono text-lg font-bold tabular-nums">
                  {formatMoney(totals.totalTpValue, 'PKR')}
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy || lines.length === 0}
              className="w-full min-h-[48px] py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl disabled:opacity-50 transition-colors"
            >
              {busy
                ? 'Submitting Order...'
                : isTargetOnlyMode
                ? 'Submit Order for Operator Approval'
                : 'Submit Mobile Booking Order'}
            </button>
          </form>

          {isTargetOnlyMode && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-slate-900">
                    My Submitted Orders — Approval Status ({bookerOrders.length})
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Invoice sirf Computer Operator banayega
                  </span>
                </div>
                <button
                  type="button"
                  disabled={bookerOrders.filter((o) => o.status !== 'cancelled').length === 0}
                  onClick={() => handleExportTxt(bookerOrders, actor.displayName)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .TXT</span>
                </button>
              </div>
              {bookerOrders.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-500">
                  Abhi aapka koi order submit nahi hua.
                </div>
              ) : (
                <div className="space-y-2">
                  {[...bookerOrders]
                    .sort((a, b) => (b.orderDate || '').localeCompare(a.orderDate || ''))
                    .slice(0, 25)
                    .map((ord) => {
                      const badgeClass =
                        ord.status === 'converted'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : ord.status === 'cancelled'
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-amber-50 text-amber-900 border-amber-200';
                      const badgeLabel =
                        ord.status === 'converted'
                          ? 'Approved & Invoiced'
                          : ord.status === 'cancelled'
                          ? 'Cancelled'
                          : 'Pending Operator Approval';
                      return (
                        <div
                          key={ord.id}
                          className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-slate-900">
                                {ord.orderNumber}
                              </span>
                              {ord.notes?.startsWith('Merged from ') && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                  <GitMerge className="w-2.5 h-2.5" />
                                  <span>Merged</span>
                                </span>
                              )}
                              <span className="font-mono text-[11px] text-slate-500">
                                {ord.orderDate}
                              </span>
                            </div>
                            <div className="text-xs font-semibold text-slate-800 truncate mt-0.5">
                              {ord.custName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {ord.totalPacks} Qty ({ord.items.length} items)
                            </div>
                          </div>
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-md text-[10px] font-semibold border shrink-0 ${badgeClass}`}
                          >
                            {badgeLabel}
                          </span>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: BOOKER ORDERS QUEUE (Manager/Admin only; hidden from Field Boys) */}
      {!isTargetOnlyMode && activeTab === 'queue' && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Booker Order Approvals (Convert to Invoice) — {filteredOrders.length}
                </h3>
                <p className="text-xs text-slate-500">
                  Bookers cannot issue invoices. Only Computer Operator approves orders to create invoices. Same Customer Code wale orders select karke merge bhi kar sakte hain (CCV mein closed invoices merge nahi hongi).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                    placeholder="Search order / party..."
                    className="min-h-[40px] pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl w-44"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'all' | 'submitted' | 'merged' | 'converted' | 'cancelled')
                  }
                  aria-label="Filter order status"
                  className="min-h-[40px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  <option value="all">All Status</option>
                  <option value="submitted">Submitted</option>
                  <option value="merged">
                    Merged Orders ({bookerOrders.filter((o) => o.notes?.startsWith('Merged from ')).length})
                  </option>
                  <option value="converted">Converted</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <button
                  type="button"
                  disabled={filteredOrders.filter((o) => o.status !== 'cancelled').length === 0}
                  onClick={() => handleExportTxt(filteredOrders)}
                  title="Download haramkht_<booker>_orders_YYYYMMDDHHmm.txt"
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Sync .TXT</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={queueAccountOnFilter}
                onChange={(e) => setQueueAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
                aria-label="Filter orders by Account On"
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
              >
                <option value="ALL">Account On: All Parties</option>
                <option value="normal">Normal Account Only</option>
                <option value="fake">Fake (Dual Account) Only</option>
              </select>
              <input
                type="text"
                value={queueOriginalFilter}
                onChange={(e) => setQueueOriginalFilter(e.target.value)}
                placeholder="Filter Original Party..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
              />
              <input
                type="text"
                value={queueSettlementFilter}
                onChange={(e) => setQueueSettlementFilter(e.target.value)}
                placeholder="Filter Settlement Party..."
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
              />
            </div>

            {canConvert && selectedMergeOrders.length > 0 && (
              <div
                className={`p-3.5 rounded-xl border space-y-2.5 ${
                  mergeEligibility.eligible
                    ? 'bg-blue-50 border-blue-200'
                    : 'bg-rose-50 border-rose-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <GitMerge
                      className={`w-4 h-4 shrink-0 ${
                        mergeEligibility.eligible ? 'text-blue-700' : 'text-rose-700'
                      }`}
                    />
                    <span className="font-semibold text-slate-900">
                      {selectedMergeOrders.length} Orders Selected
                      {mergeEligibility.custCode ? (
                        <span className="font-mono text-slate-600 ml-1.5">
                          ({mergeEligibility.custCode})
                        </span>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportTxt(selectedMergeOrders)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>.TXT</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMergeIds([]);
                        setConfirmingMerge(false);
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      Clear
                    </button>
                    {!confirmingMerge ? (
                      <button
                        type="button"
                        disabled={!mergeEligibility.eligible || busy}
                        onClick={() => setConfirmingMerge(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        <span>Merge {selectedMergeOrders.length} Orders → 1 Order</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmMerge()}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{busy ? 'Merging...' : 'Confirm Merge'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingMerge(false)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {!mergeEligibility.eligible && mergeEligibility.reason && (
                  <div className="text-xs text-rose-800 font-medium">
                    {mergeEligibility.reason}
                  </div>
                )}

                {mergeEligibility.eligible && (
                  <div className="text-xs text-blue-900 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>
                      Merged Preview: <strong>{mergeEligibility.mergedLineCount} items</strong> ·{' '}
                      <strong className="font-mono">{mergeEligibility.totalPacks} Qty</strong>
                      {mergeEligibility.totalBonus > 0 ? ` + ${mergeEligibility.totalBonus} Bon` : ''} ·{' '}
                      <strong className="font-mono">
                        {formatMoney(mergeEligibility.totalTpValue, 'PKR')}
                      </strong>
                    </span>
                    {mergeEligibility.hasConvertedOrders && (
                      <span className="text-amber-900 font-medium">
                        Note: Selected order(s) already converted hain (CCV mein closed nahi) — source orders cancel ho jayenge; purani unclosed invoice khud review kar lein.
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {filteredOrders.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 space-y-3">
              <div>No mobile booking orders match your filter yet.</div>
              <button
                type="button"
                onClick={() => setActiveTab('order')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-xl"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create New Booking Order</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredOrders.map((order) => {
                const statusColor =
                  order.status === 'converted'
                    ? 'text-green-700'
                    : order.status === 'cancelled'
                    ? 'text-slate-500'
                    : 'text-amber-700';
                const canOwnerCancel = order.status === 'submitted' && (canConvert || order.bookerUid === actor.uid);
                const ccvBlocker = getBookerOrderClosedCcv(order, invoices, ccvs, ccvInvoiceLocks);
                const isSelectedForMerge = selectedMergeIds.includes(order.id);
                const canCheckForMerge = canConvert && order.status !== 'cancelled' && !ccvBlocker;

                return (
                  <div
                    key={order.id}
                    className={`p-4 sm:p-5 space-y-3 transition-colors ${
                      isSelectedForMerge ? 'bg-blue-50/50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {canConvert && order.status !== 'cancelled' && (
                          <input
                            type="checkbox"
                            checked={isSelectedForMerge}
                            disabled={!canCheckForMerge}
                            onChange={() => toggleMergeSelect(order.id)}
                            aria-label={`Select order ${order.orderNumber} to merge`}
                            title={
                              ccvBlocker
                                ? `Locked in ${ccvBlocker.ccvNumber} (${ccvBlocker.ccvStatus}) — merge disabled`
                                : 'Select to merge orders with same Customer Code'
                            }
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                          />
                        )}
                        <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono font-bold text-slate-900">{order.orderNumber}</span>
                          {order.notes?.startsWith('Merged from ') && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                              <GitMerge className="w-3 h-3" />
                              <span>Merged Order</span>
                            </span>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className={`font-semibold uppercase ${statusColor}`}>{order.status}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{order.orderDate}</span>
                          <span aria-hidden="true">·</span>
                          <span>{order.companies.join(', ')}</span>
                          {ccvBlocker && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-800 border border-rose-200">
                              <Lock className="w-3 h-3" />
                              <span>CCV Closed: {ccvBlocker.ccvNumber}</span>
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 mt-1">
                          {order.custName}{' '}
                          <span className="text-xs font-mono font-normal text-slate-500">
                            ({order.custCode})
                          </span>
                        </div>
                        {order.accountOn === 'fake' && order.settlementPartyName && (
                          <div className="text-xs font-medium text-amber-800 mt-0.5">
                            Account On: Fake · Payment / Printed Party: {order.settlementPartyName}
                            {order.settlementPartyCode ? ` (${order.settlementPartyCode})` : ''}
                          </div>
                        )}
                        <div className="text-xs text-slate-500">
                          Booker: <strong className="text-slate-700">{order.bookerName}</strong>
                          {order.partyAddress ? ` · ${order.partyAddress}` : ''}
                        </div>
                        </div>
                      </div>

                      <div className="text-left sm:text-right shrink-0">
                        <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                          {formatMoney(order.totalTpValue, 'PKR')}
                        </div>
                        <div className="text-xs font-mono text-slate-500 tabular-nums">
                          {order.totalPacks} Qty + {order.totalBonus} Bon ({order.items.length} items)
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto bg-slate-50 rounded-xl">
                      <table className="w-full text-left text-[11px]">
                        <thead className="border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 px-3 font-medium">Item</th>
                            <th className="py-2 px-3 font-medium text-right">MRP</th>
                            <th className="py-2 px-3 font-medium text-right">TP (-15%)</th>
                            <th className="py-2 px-3 font-medium text-right">Qty</th>
                            <th className="py-2 px-3 font-medium text-right">Bon</th>
                            <th className="py-2 px-3 font-medium text-right">TP Amt</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {order.items.map((it, idx) => (
                            <tr key={`${order.id}_${it.prodCode}_${idx}`}>
                              <td className="py-2 px-3 font-medium text-slate-800">
                                {it.prodName} <span className="font-mono text-slate-400">({it.prodCode})</span>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">{it.mrp.toFixed(2)}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">{it.tpRate.toFixed(2)}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">{it.qty}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">{it.bonus}</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                                {formatMoney(it.lineTotalTp, 'PKR')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {order.notes && <div className="text-xs text-slate-600">Note: {order.notes}</div>}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {order.status === 'converted' && (
                        <span className="inline-flex items-center gap-1 text-xs text-green-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Invoice Issued</span>
                        </span>
                      )}

                      {order.status !== 'cancelled' && (
                        <button
                          type="button"
                          onClick={() => handleExportTxt([order], order.bookerName)}
                          title={`Download .TXT for ${order.orderNumber}`}
                          className="min-h-[44px] inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>.TXT</span>
                        </button>
                      )}

                      {canConvert && order.status === 'submitted' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleConvertOrder(order)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50"
                        >
                          <FileCheck2 className="w-4 h-4" />
                          <span>Approve &amp; Create Invoice</span>
                        </button>
                      )}

                      {canOwnerCancel && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCancelOrder(order)}
                          className="min-h-[44px] inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-100 rounded-xl"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Cancel</span>
                        </button>
                      )}

                      {canDelete && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteOrder(order)}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-400 hover:text-red-700 rounded-xl"
                          aria-label={`Delete order ${order.orderNumber}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === 'ledger' && (
        <BookerLedgerBalanceTab
          key={ledgerInitialSubTab}
          companyName={settings.companyName}
          currency={settings.currency}
          actorName={actor.displayName}
          assignedAreas={effectiveSnapshotAreas}
          isBookerRestricted={isTargetOnlyMode}
          snapshot={areaBalanceSnapshot}
          distributionSales={distributionSales}
          recoveryVouchers={recoveryVouchers}
          partyLedgerNotes={partyLedgerNotes}
          bookerOrders={bookerOrders}
          pharmaReturns={pharmaReturns}
          initialSubTab={ledgerInitialSubTab}
        />
      )}

      {activeTab === 'returns' && (
        <BookerReturnsCreditNotesTab
          currency={settings.currency}
          partyLedgerNotes={partyLedgerNotes}
          pharmaReturns={pharmaReturns}
        />
      )}

      {activeTab === 'receipts' && (
        <BookerMultipleReceiptsTab
          currency={settings.currency}
          recoveryVouchers={recoveryVouchers}
          customers={customers}
          role={role}
        />
      )}

      {/* Mobile Sticky Bottom Thumb Bar */}
      <nav
        aria-label="Mobile Booker navigation"
        className={`md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid ${
          isTargetOnlyMode ? 'grid-cols-5' : 'grid-cols-6'
        } h-16`}
      >
        <button
          type="button"
          onClick={() => setActiveTab('dashboard')}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
            activeTab === 'dashboard' ? 'text-blue-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>Target %</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('order')}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
            activeTab === 'order' ? 'text-blue-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Order</span>
        </button>
        <button
          type="button"
          onClick={() => openLedgerTab('balances')}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
            activeTab === 'ledger' ? 'text-blue-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          <span>Ledger</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('returns')}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
            activeTab === 'returns' ? 'text-blue-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <RotateCcw className="w-4 h-4" />
          <span>Returns</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('receipts')}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
            activeTab === 'receipts' ? 'text-blue-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Receipts</span>
        </button>
        {!isTargetOnlyMode && (
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
              activeTab === 'queue' ? 'text-blue-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Queue ({pendingOrdersCount})</span>
          </button>
        )}
      </nav>

      {/* Operator Convert-to-Invoice Modal (Assign Batch & Exp, Bonus, Disc %, Salesman) */}
      {convertModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmConvertOrder}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Convert Order {convertModalOrder.orderNumber} to Official Invoice
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Party: <strong className="text-slate-800">{convertModalOrder.custName}</strong> · Booker:{' '}
                  {convertModalOrder.bookerName} · Assign Batch, Bonus, Disc % &amp; Salesman
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConvertModalOrder(null)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close convert modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="max-w-sm">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Salesman / MR (Required)
                </label>
                {salesReps.length > 0 ? (
                  <select
                    value={convertSalesman}
                    onChange={(e) => setConvertSalesman(e.target.value)}
                    required
                    className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">Select Salesman / MR...</option>
                    {salesReps.map((rep) => (
                      <option key={rep.id} value={rep.repName}>
                        {rep.repName} ({rep.repCode})
                      </option>
                    ))}
                    {convertSalesman && !salesReps.some((r) => r.repName === convertSalesman) && (
                      <option value={convertSalesman}>{convertSalesman}</option>
                    )}
                  </select>
                ) : (
                  <input
                    value={convertSalesman}
                    onChange={(e) => setConvertSalesman(e.target.value)}
                    required
                    placeholder="Enter Salesman / MR name"
                    className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                )}
              </div>

              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="text-left px-3 py-2.5 font-medium">Product</th>
                      <th className="text-right px-3 py-2.5 font-medium">Qty</th>
                      <th className="text-right px-3 py-2.5 font-medium">TP Rate</th>
                      <th className="text-left px-3 py-2.5 font-medium min-w-[160px]">Batch &amp; Exp <span className="text-rose-400">*</span></th>
                      <th className="text-right px-3 py-2.5 font-medium w-24">Bonus</th>
                      <th className="text-right px-3 py-2.5 font-medium w-24">Disc %</th>
                      <th className="text-right px-3 py-2.5 font-medium">Net Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {convertLines.map((line, idx) => {
                      const gross = line.qty * line.tpRate;
                      const discVal = calcDiscountAmountFromPct(line.discPct, gross);
                      const net = Math.max(0, gross - discVal);
                      return (
                        <tr key={`${line.prodCode}-${idx}`} className="bg-white">
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-slate-900">{line.prodName}</div>
                            <div className="text-[11px] font-mono text-slate-500">{line.prodCode}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">{line.qty}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {line.tpRate.toFixed(2)}
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="text"
                              required
                              value={line.batchExp}
                              onChange={(e) =>
                                setConvertLines((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, batchExp: e.target.value } : row
                                  )
                                )
                              }
                              placeholder="e.g. B-104 12/27 *"
                              className={`w-full px-2.5 py-1.5 text-xs font-mono border rounded-lg ${
                                validateStockLine({ itemName: line.prodName, batchExp: line.batchExp }).valid
                                  ? 'border-emerald-300 bg-emerald-50/30'
                                  : 'border-rose-400 bg-rose-50/40'
                              }`}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={line.bonus}
                              onChange={(e) =>
                                setConvertLines((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, bonus: Math.max(0, Number(e.target.value) || 0) } : row
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.1"
                              value={line.discPct}
                              onChange={(e) =>
                                setConvertLines((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, discPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) }
                                      : row
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {formatMoney(net, 'PKR')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                Estimated Invoice Net:{' '}
                <strong className="font-mono text-slate-900 tabular-nums">
                  {formatMoney(
                    convertLines.reduce((sum, l) => {
                      const gross = l.qty * l.tpRate;
                      return sum + Math.max(0, gross - calcDiscountAmountFromPct(l.discPct, gross));
                    }, 0),
                    'PKR'
                  )}
                </strong>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConvertModalOrder(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                >
                  <FileCheck2 className="w-4 h-4" />
                  <span>{busy ? 'Issuing Invoice...' : 'Confirm & Issue Invoice'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
