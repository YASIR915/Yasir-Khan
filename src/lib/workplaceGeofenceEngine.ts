export type WorkplaceZoneType = 'store' | 'office' | 'warehouse';

export interface WorkplaceGeofenceZone {
  id: string;
  name: string;
  zoneType: WorkplaceZoneType;
  address?: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  shiftStart: string;
  shiftEnd: string;
  graceMinutes: number;
  active: boolean;
  createdByUid?: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export type WorkplaceAttendanceStatus = 'present' | 'late' | 'outside_fence' | 'excused';

export interface WorkplaceAttendanceRecord {
  id: string;
  uid: string;
  staffName: string;
  staffRole: string;
  department?: string;
  dateKey: string;
  zoneId?: string;
  zoneName?: string;
  zoneType?: WorkplaceZoneType;
  checkInTime?: string;
  checkInLat?: number;
  checkInLng?: number;
  checkInAccuracyMeters?: number;
  checkInDistanceMeters?: number;
  checkInInsideFence?: boolean;
  checkInAuthMethod?: 'webauthn_fingerprint' | 'gps_verified';
  checkOutTime?: string;
  checkOutLat?: number;
  checkOutLng?: number;
  checkOutAccuracyMeters?: number;
  checkOutDistanceMeters?: number;
  checkOutInsideFence?: boolean;
  totalMinutes?: number;
  status: WorkplaceAttendanceStatus;
  notes?: string;
  reviewNote?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GeofenceEvaluationResult {
  matchedZone: WorkplaceGeofenceZone | null;
  nearestZone: WorkplaceGeofenceZone | null;
  distanceMeters: number | null;
  insideFence: boolean;
}

export function computeHaversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

export function evaluateWorkplaceGeofence(
  lat: number,
  lng: number,
  zones: WorkplaceGeofenceZone[],
  preferredZoneId?: string
): GeofenceEvaluationResult {
  const activeZones = zones.filter(
    (z) => z.active && isValidLatLng(z.lat, z.lng) && z.radiusMeters > 0
  );
  if (!isValidLatLng(lat, lng) || activeZones.length === 0) {
    return {
      matchedZone: null,
      nearestZone: null,
      distanceMeters: null,
      insideFence: false,
    };
  }

  if (preferredZoneId) {
    const preferred = activeZones.find((z) => z.id === preferredZoneId);
    if (preferred) {
      const dist = computeHaversineMeters(lat, lng, preferred.lat, preferred.lng);
      const inside = dist <= preferred.radiusMeters;
      return {
        matchedZone: inside ? preferred : null,
        nearestZone: preferred,
        distanceMeters: dist,
        insideFence: inside,
      };
    }
  }

  let nearestZone: WorkplaceGeofenceZone | null = null;
  let nearestDist = Number.POSITIVE_INFINITY;
  let matchedZone: WorkplaceGeofenceZone | null = null;
  let matchedDist = Number.POSITIVE_INFINITY;

  for (const zone of activeZones) {
    const dist = computeHaversineMeters(lat, lng, zone.lat, zone.lng);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestZone = zone;
    }
    if (dist <= zone.radiusMeters && dist < matchedDist) {
      matchedDist = dist;
      matchedZone = zone;
    }
  }

  if (matchedZone) {
    return {
      matchedZone,
      nearestZone: matchedZone,
      distanceMeters: matchedDist,
      insideFence: true,
    };
  }

  return {
    matchedZone: null,
    nearestZone,
    distanceMeters: Number.isFinite(nearestDist) ? nearestDist : null,
    insideFence: false,
  };
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function computeWorkplaceCheckInStatus(
  checkInTime: string,
  shiftStart: string,
  graceMinutes: number,
  insideFence: boolean
): WorkplaceAttendanceStatus {
  if (!insideFence) return 'outside_fence';
  const checkMins = parseTimeToMinutes(checkInTime);
  const startMins = parseTimeToMinutes(shiftStart);
  if (checkMins === null || startMins === null) return 'present';
  const safeGrace = Math.max(0, Math.min(180, Math.round(Number(graceMinutes) || 0)));
  return checkMins <= startMins + safeGrace ? 'present' : 'late';
}

export function computeShiftDurationMinutes(
  checkInTime?: string,
  checkOutTime?: string
): number | null {
  if (!checkInTime || !checkOutTime) return null;
  const start = parseTimeToMinutes(checkInTime);
  const end = parseTimeToMinutes(checkOutTime);
  if (start === null || end === null) return null;
  let diff = end - start;
  if (diff < 0) {
    // Handle overnight shift crossing midnight
    diff += 24 * 60;
  }
  return diff;
}

export function formatDurationMinutes(totalMinutes?: number | null): string {
  if (typeof totalMinutes !== 'number' || !Number.isFinite(totalMinutes) || totalMinutes < 0) {
    return '—';
  }
  const hrs = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

export interface WorkplaceAttendanceSummary {
  total: number;
  present: number;
  late: number;
  outsideFence: number;
  excused: number;
  checkedOut: number;
}

export function summarizeWorkplaceAttendance(
  records: WorkplaceAttendanceRecord[],
  dateKey?: string
): WorkplaceAttendanceSummary {
  const scoped = dateKey ? records.filter((r) => r.dateKey === dateKey) : records;
  const out: WorkplaceAttendanceSummary = {
    total: scoped.length,
    present: 0,
    late: 0,
    outsideFence: 0,
    excused: 0,
    checkedOut: 0,
  };
  for (const r of scoped) {
    if (r.status === 'present') out.present += 1;
    else if (r.status === 'late') out.late += 1;
    else if (r.status === 'outside_fence') out.outsideFence += 1;
    else if (r.status === 'excused') out.excused += 1;
    if (r.checkOutTime) out.checkedOut += 1;
  }
  return out;
}

export function formatDistanceLabel(meters?: number | null): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}
