import type {
  RouteBreadcrumb,
  ShopCheckIn,
  TrackingAlert,
} from '../types/erp';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export interface RouteStats {
  pointCount: number;
  totalKm: number;
  startTime: string | null;
  endTime: string | null;
  activeMinutes: number;
  maxSpeedKmh: number;
  offlineSyncedCount: number;
  mockSuspectedCount: number;
  outOfAreaCount: number;
}

export function sortBreadcrumbsChronologically(
  points: RouteBreadcrumb[]
): RouteBreadcrumb[] {
  return [...points].sort((a, b) =>
    String(a.recordedAt || '').localeCompare(String(b.recordedAt || ''))
  );
}

export function computeRouteStats(points: RouteBreadcrumb[]): RouteStats {
  const sorted = sortBreadcrumbsChronologically(points);
  if (sorted.length === 0) {
    return {
      pointCount: 0,
      totalKm: 0,
      startTime: null,
      endTime: null,
      activeMinutes: 0,
      maxSpeedKmh: 0,
      offlineSyncedCount: 0,
      mockSuspectedCount: 0,
      outOfAreaCount: 0,
    };
  }

  let totalMeters = 0;
  let maxSpeedKmh = 0;
  let offlineSyncedCount = 0;
  let mockSuspectedCount = 0;
  let outOfAreaCount = 0;

  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    if (p.source === 'offline_sync' || !p.isOnline) offlineSyncedCount++;
    if (p.isMockSuspected) mockSuspectedCount++;
    if (p.isOutOfAssignedArea) outOfAreaCount++;
    if (typeof p.speedKmh === 'number' && Number.isFinite(p.speedKmh)) {
      maxSpeedKmh = Math.max(maxSpeedKmh, p.speedKmh);
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      const dist = haversineMeters(prev.lat, prev.lng, p.lat, p.lng);
      const dtSec =
        (Date.parse(p.recordedAt) - Date.parse(prev.recordedAt)) / 1000;
      // Ignore GPS jitter (<10m) and unrealistic teleport jumps (>200 km/h)
      const impliedKmh = dtSec > 0 ? (dist / dtSec) * 3.6 : 0;
      if (dist >= 10 && (dtSec <= 0 || impliedKmh <= 200)) {
        totalMeters += dist;
      }
      if (dtSec > 0 && impliedKmh > 0 && impliedKmh <= 200) {
        maxSpeedKmh = Math.max(maxSpeedKmh, impliedKmh);
      }
    }
  }

  const startMs = Date.parse(sorted[0].recordedAt);
  const endMs = Date.parse(sorted[sorted.length - 1].recordedAt);
  const activeMinutes =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
      ? Math.round((endMs - startMs) / 60000)
      : 0;

  return {
    pointCount: sorted.length,
    totalKm: Math.round((totalMeters / 1000) * 100) / 100,
    startTime: sorted[0].recordedAt,
    endTime: sorted[sorted.length - 1].recordedAt,
    activeMinutes,
    maxSpeedKmh: Math.round(maxSpeedKmh * 10) / 10,
    offlineSyncedCount,
    mockSuspectedCount,
    outOfAreaCount,
  };
}

export interface DetectedRouteStop {
  lat: number;
  lng: number;
  arriveAt: string;
  departAt: string;
  durationMinutes: number;
  pointCount: number;
}

export function detectRouteStops(
  points: RouteBreadcrumb[],
  radiusMeters = 80,
  minStopMinutes = 10
): DetectedRouteStop[] {
  const sorted = sortBreadcrumbsChronologically(points);
  if (sorted.length < 2) return [];

  const stops: DetectedRouteStop[] = [];
  let cluster: RouteBreadcrumb[] = [sorted[0]];

  const flushCluster = () => {
    if (cluster.length < 2) return;
    const arriveMs = Date.parse(cluster[0].recordedAt);
    const departMs = Date.parse(cluster[cluster.length - 1].recordedAt);
    if (!Number.isFinite(arriveMs) || !Number.isFinite(departMs)) return;
    const durationMinutes = Math.round((departMs - arriveMs) / 60000);
    if (durationMinutes < minStopMinutes) return;

    const avgLat =
      cluster.reduce((sum, p) => sum + p.lat, 0) / cluster.length;
    const avgLng =
      cluster.reduce((sum, p) => sum + p.lng, 0) / cluster.length;
    stops.push({
      lat: Number(avgLat.toFixed(6)),
      lng: Number(avgLng.toFixed(6)),
      arriveAt: cluster[0].recordedAt,
      departAt: cluster[cluster.length - 1].recordedAt,
      durationMinutes,
      pointCount: cluster.length,
    });
  };

  for (let i = 1; i < sorted.length; i++) {
    const anchor = cluster[0];
    const curr = sorted[i];
    const dist = haversineMeters(anchor.lat, anchor.lng, curr.lat, curr.lng);
    if (dist <= radiusMeters) {
      cluster.push(curr);
    } else {
      flushCluster();
      cluster = [curr];
    }
  }
  flushCluster();

  return stops;
}

export function detectFakeGpsRisk(
  prev: Pick<RouteBreadcrumb, 'lat' | 'lng' | 'recordedAt'> | null | undefined,
  next: Pick<RouteBreadcrumb, 'lat' | 'lng' | 'recordedAt' | 'accuracyMeters'>
): { suspected: boolean; reason?: string } {
  if (next.accuracyMeters === 0) {
    return {
      suspected: true,
      reason: 'Zero GPS accuracy reported (typical of mock location apps).',
    };
  }
  if (!prev) return { suspected: false };

  const prevMs = Date.parse(prev.recordedAt);
  const nextMs = Date.parse(next.recordedAt);
  if (!Number.isFinite(prevMs) || !Number.isFinite(nextMs) || nextMs <= prevMs) {
    return { suspected: false };
  }

  const distM = haversineMeters(prev.lat, prev.lng, next.lat, next.lng);
  const dtSec = (nextMs - prevMs) / 1000;
  const speedKmh = (distM / dtSec) * 3.6;
  if (distM >= 500 && speedKmh > 160) {
    return {
      suspected: true,
      reason: `Unrealistic jump: ${Math.round(distM)}m in ${Math.round(dtSec)}s (${Math.round(speedKmh)} km/h).`,
    };
  }
  return { suspected: false };
}

export function isWithinDutyHours(
  date: Date = new Date(),
  options?: {
    startHour?: number;
    endHour?: number;
    checkedInToday?: boolean;
    checkedOutToday?: boolean;
  }
): boolean {
  if (options?.checkedOutToday) return false;
  if (options?.checkedInToday) return true;
  const startHour = options?.startHour ?? 9;
  const endHour = options?.endHour ?? 17;
  const hour = date.getHours();
  return hour >= startHour && hour < endHour;
}

export function evaluateRouteCompliance(
  checkIns: ShopCheckIn[],
  assignedAreas: string[]
): {
  totalVisits: number;
  orderedVisits: number;
  recoveryVisits: number;
  noOrderVisits: number;
  outOfAreaVisits: number;
  avgDurationMinutes: number;
  assignedAreaCount: number;
} {
  let orderedVisits = 0;
  let recoveryVisits = 0;
  let noOrderVisits = 0;
  let outOfAreaVisits = 0;
  let durationSum = 0;
  let durationCount = 0;

  for (const c of checkIns) {
    if (c.outcome === 'ordered') orderedVisits++;
    else if (c.outcome === 'recovery') recoveryVisits++;
    else if (c.outcome === 'no_order') noOrderVisits++;
    if (c.isOutOfAssignedArea) outOfAreaVisits++;
    if (typeof c.durationMinutes === 'number' && c.durationMinutes > 0) {
      durationSum += c.durationMinutes;
      durationCount++;
    }
  }

  return {
    totalVisits: checkIns.length,
    orderedVisits,
    recoveryVisits,
    noOrderVisits,
    outOfAreaVisits,
    avgDurationMinutes:
      durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
    assignedAreaCount: assignedAreas.length,
  };
}

export const NO_ORDER_REASONS = [
  'Stock available',
  'Owner not present',
  'Rate / scheme issue',
  'Shop closed',
  'Payment pending',
  'Asked for next visit',
] as const;

// ---------------------------------------------------------------------------
// Offline Queue (IndexedDB with localStorage fallback) for Route Breadcrumbs,
// Shop Check-Ins & Tracking Alerts
// ---------------------------------------------------------------------------

const TRACKING_DB_NAME = 'alharram_field_tracking_v1';
const TRACKING_DB_VERSION = 1;
const STORE_BREADCRUMBS = 'breadcrumbs';
const STORE_CHECKINS = 'checkins';
const STORE_ALERTS = 'alerts';

const LS_BREADCRUMBS = 'alharram_ft_breadcrumbs_v1';
const LS_CHECKINS = 'alharram_ft_checkins_v1';
const LS_ALERTS = 'alharram_ft_alerts_v1';

export const TRACKING_QUEUE_EVENT = 'alharram-tracking-queue-changed';

function emitQueueChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TRACKING_QUEUE_EVENT));
  }
}

function openTrackingDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(TRACKING_DB_NAME, TRACKING_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_BREADCRUMBS)) {
          db.createObjectStore(STORE_BREADCRUMBS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_CHECKINS)) {
          db.createObjectStore(STORE_CHECKINS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_ALERTS)) {
          db.createObjectStore(STORE_ALERTS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLsArray<T>(key: string): T[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLsArray<T>(key: string, items: T[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

async function putStoreItem<T extends { id: string }>(
  storeName: string,
  lsKey: string,
  item: T,
  maxItems = 1500
): Promise<void> {
  const db = await openTrackingDb();
  if (!db) {
    const curr = readLsArray<T>(lsKey).filter((x) => x.id !== item.id);
    curr.push(item);
    writeLsArray(lsKey, curr.slice(-maxItems));
    emitQueueChange();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitQueueChange();
}

async function getStoreItems<T>(storeName: string, lsKey: string): Promise<T[]> {
  const db = await openTrackingDb();
  if (!db) return readLsArray<T>(lsKey);
  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve(readLsArray<T>(lsKey));
    } catch {
      resolve(readLsArray<T>(lsKey));
    }
  });
}

async function deleteStoreIds<T extends { id: string }>(
  storeName: string,
  lsKey: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  const db = await openTrackingDb();
  if (!db) {
    writeLsArray(
      lsKey,
      readLsArray<T>(lsKey).filter((x) => !idSet.has(x.id))
    );
    emitQueueChange();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitQueueChange();
}

export function saveOfflineBreadcrumb(point: RouteBreadcrumb): Promise<void> {
  return putStoreItem(STORE_BREADCRUMBS, LS_BREADCRUMBS, point, 2000);
}

export function getOfflineBreadcrumbs(): Promise<RouteBreadcrumb[]> {
  return getStoreItems<RouteBreadcrumb>(STORE_BREADCRUMBS, LS_BREADCRUMBS);
}

export function saveOfflineCheckIn(checkIn: ShopCheckIn): Promise<void> {
  return putStoreItem(STORE_CHECKINS, LS_CHECKINS, checkIn, 500);
}

export function getOfflineCheckIns(): Promise<ShopCheckIn[]> {
  return getStoreItems<ShopCheckIn>(STORE_CHECKINS, LS_CHECKINS);
}

export function saveOfflineAlert(alert: TrackingAlert): Promise<void> {
  return putStoreItem(STORE_ALERTS, LS_ALERTS, alert, 300);
}

export function getOfflineAlerts(): Promise<TrackingAlert[]> {
  return getStoreItems<TrackingAlert>(STORE_ALERTS, LS_ALERTS);
}

export async function getOfflineTrackingQueueCounts(): Promise<{
  breadcrumbs: number;
  checkIns: number;
  alerts: number;
  total: number;
}> {
  const [b, c, a] = await Promise.all([
    getOfflineBreadcrumbs(),
    getOfflineCheckIns(),
    getOfflineAlerts(),
  ]);
  return {
    breadcrumbs: b.length,
    checkIns: c.length,
    alerts: a.length,
    total: b.length + c.length + a.length,
  };
}

let activeSyncPromise: Promise<{
  syncedBreadcrumbs: number;
  syncedCheckIns: number;
  syncedAlerts: number;
  remaining: number;
}> | null = null;

export async function syncOfflineTrackingToServer(): Promise<{
  syncedBreadcrumbs: number;
  syncedCheckIns: number;
  syncedAlerts: number;
  remaining: number;
}> {
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const [breadcrumbs, checkIns, alerts] = await Promise.all([
      getOfflineBreadcrumbs(),
      getOfflineCheckIns(),
      getOfflineAlerts(),
    ]);
    const total = breadcrumbs.length + checkIns.length + alerts.length;
    if (total === 0) {
      return { syncedBreadcrumbs: 0, syncedCheckIns: 0, syncedAlerts: 0, remaining: 0 };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { syncedBreadcrumbs: 0, syncedCheckIns: 0, syncedAlerts: 0, remaining: total };
    }
    const token = await getActiveBearerToken();
    if (!token) {
      return { syncedBreadcrumbs: 0, syncedCheckIns: 0, syncedAlerts: 0, remaining: total };
    }

    const batchBreadcrumbs = breadcrumbs.slice(0, 200).map((b) => ({
      ...b,
      source: b.source === 'live_watch' ? 'offline_sync' : b.source,
    }));
    const batchCheckIns = checkIns.slice(0, 100);
    const batchAlerts = alerts.slice(0, 100);

    try {
      const res = await fetch(resolveApiUrl('/api/erp/tracking/sync'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          breadcrumbs: batchBreadcrumbs,
          checkIns: batchCheckIns,
          alerts: batchAlerts,
        }),
      });
      if (!res.ok) {
        return { syncedBreadcrumbs: 0, syncedCheckIns: 0, syncedAlerts: 0, remaining: total };
      }

      await Promise.all([
        deleteStoreIds<RouteBreadcrumb>(
          STORE_BREADCRUMBS,
          LS_BREADCRUMBS,
          batchBreadcrumbs.map((x) => x.id)
        ),
        deleteStoreIds<ShopCheckIn>(
          STORE_CHECKINS,
          LS_CHECKINS,
          batchCheckIns.map((x) => x.id)
        ),
        deleteStoreIds<TrackingAlert>(
          STORE_ALERTS,
          LS_ALERTS,
          batchAlerts.map((x) => x.id)
        ),
      ]);

      const counts = await getOfflineTrackingQueueCounts();
      return {
        syncedBreadcrumbs: batchBreadcrumbs.length,
        syncedCheckIns: batchCheckIns.length,
        syncedAlerts: batchAlerts.length,
        remaining: counts.total,
      };
    } catch {
      return { syncedBreadcrumbs: 0, syncedCheckIns: 0, syncedAlerts: 0, remaining: total };
    }
  })().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

export async function fetchTrackingSummary(params: {
  date?: string;
  uid?: string;
}): Promise<{
  breadcrumbs: RouteBreadcrumb[];
  checkIns: ShopCheckIn[];
  alerts: TrackingAlert[];
} | null> {
  const token = await getActiveBearerToken();
  if (!token) return null;
  const qs = new URLSearchParams();
  if (params.date) qs.set('date', params.date);
  if (params.uid && params.uid !== 'ALL') qs.set('uid', params.uid);
  const res = await fetch(
    resolveApiUrl(`/api/erp/tracking/summary${qs.toString() ? `?${qs.toString()}` : ''}`),
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) return null;
  return (await res.json()) as {
    breadcrumbs: RouteBreadcrumb[];
    checkIns: ShopCheckIn[];
    alerts: TrackingAlert[];
  };
}

export async function resolveTrackingAlertOnServer(alertId: string): Promise<boolean> {
  const token = await getActiveBearerToken();
  if (!token) return false;
  const res = await fetch(
    resolveApiUrl(`/api/erp/tracking/alerts/${encodeURIComponent(alertId)}/resolve`),
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  return res.ok;
}
