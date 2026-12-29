import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHaversineMeters,
  computeShiftDurationMinutes,
  computeWorkplaceCheckInStatus,
  evaluateWorkplaceGeofence,
  formatDistanceLabel,
  formatDurationMinutes,
  summarizeWorkplaceAttendance,
  type WorkplaceAttendanceRecord,
  type WorkplaceGeofenceZone,
} from './workplaceGeofenceEngine.ts';

const officeZone: WorkplaceGeofenceZone = {
  id: 'zone_office',
  name: 'Main Office Kohat',
  zoneType: 'office',
  lat: 33.5869,
  lng: 71.4414,
  radiusMeters: 100,
  shiftStart: '09:00',
  shiftEnd: '17:00',
  graceMinutes: 15,
  active: true,
  createdAt: '2026-12-29T00:00:00.000Z',
  updatedAt: '2026-12-29T00:00:00.000Z',
};

const storeZone: WorkplaceGeofenceZone = {
  id: 'zone_store',
  name: 'Main Store / Warehouse',
  zoneType: 'store',
  lat: 33.591,
  lng: 71.445,
  radiusMeters: 150,
  shiftStart: '08:30',
  shiftEnd: '18:00',
  graceMinutes: 10,
  active: true,
  createdAt: '2026-12-29T00:00:00.000Z',
  updatedAt: '2026-12-29T00:00:00.000Z',
};

const inactiveZone: WorkplaceGeofenceZone = {
  ...officeZone,
  id: 'zone_old',
  name: 'Old Store',
  active: false,
  lat: 33.587,
  lng: 71.4415,
};

test('computeHaversineMeters returns near zero for identical coordinates and accurate offset', () => {
  assert.equal(computeHaversineMeters(33.5869, 71.4414, 33.5869, 71.4414), 0);
  const d = computeHaversineMeters(33.5869, 71.4414, 33.5878, 71.4414);
  assert.ok(d >= 95 && d <= 105, `Expected ~100m, got ${d}`);
});

test('evaluateWorkplaceGeofence detects inside active store/office zone and ignores inactive zones', () => {
  const insideOffice = evaluateWorkplaceGeofence(33.5872, 71.4414, [inactiveZone, officeZone, storeZone]);
  assert.equal(insideOffice.insideFence, true);
  assert.equal(insideOffice.matchedZone?.id, 'zone_office');
  assert.ok((insideOffice.distanceMeters ?? 999) <= 100);

  const insideStore = evaluateWorkplaceGeofence(33.5912, 71.4451, [officeZone, storeZone]);
  assert.equal(insideStore.insideFence, true);
  assert.equal(insideStore.matchedZone?.id, 'zone_store');

  const outsideAll = evaluateWorkplaceGeofence(33.6000, 71.4600, [officeZone, storeZone]);
  assert.equal(outsideAll.insideFence, false);
  assert.equal(outsideAll.matchedZone, null);
  assert.equal(outsideAll.nearestZone?.id, 'zone_store');
  assert.ok((outsideAll.distanceMeters ?? 0) > 1000);
});

test('evaluateWorkplaceGeofence honors preferredZoneId when specified', () => {
  const wrongPreferred = evaluateWorkplaceGeofence(33.591, 71.445, [officeZone, storeZone], 'zone_office');
  assert.equal(wrongPreferred.insideFence, false);
  assert.equal(wrongPreferred.nearestZone?.id, 'zone_office');
  assert.ok((wrongPreferred.distanceMeters ?? 0) > 400);
});

test('computeWorkplaceCheckInStatus classifies on-time, late, and outside-fence correctly', () => {
  assert.equal(computeWorkplaceCheckInStatus('09:15', '09:00', 15, true), 'present');
  assert.equal(computeWorkplaceCheckInStatus('09:16', '09:00', 15, true), 'late');
  assert.equal(computeWorkplaceCheckInStatus('08:50', '09:00', 15, false), 'outside_fence');
});

test('computeShiftDurationMinutes and formatters handle standard and overnight shifts', () => {
  assert.equal(computeShiftDurationMinutes('09:00', '17:30'), 510);
  assert.equal(formatDurationMinutes(510), '8h 30m');
  assert.equal(computeShiftDurationMinutes('22:00', '06:00'), 480);
  assert.equal(formatDistanceLabel(85), '85 m');
  assert.equal(formatDistanceLabel(1450), '1.45 km');
});

test('summarizeWorkplaceAttendance counts statuses per day', () => {
  const records: WorkplaceAttendanceRecord[] = [
    {
      id: '1', uid: 'u1', staffName: 'Ali', staffRole: 'employee', dateKey: '2026-12-29',
      checkInTime: '08:55', checkOutTime: '17:00', status: 'present', createdAt: '', updatedAt: '',
    },
    {
      id: '2', uid: 'u2', staffName: 'Bilal', staffRole: 'employee', dateKey: '2026-12-29',
      checkInTime: '09:30', status: 'late', createdAt: '', updatedAt: '',
    },
    {
      id: '3', uid: 'u3', staffName: 'Usman', staffRole: 'employee', dateKey: '2026-12-29',
      checkInTime: '09:00', status: 'outside_fence', createdAt: '', updatedAt: '',
    },
    {
      id: '4', uid: 'u4', staffName: 'Old', staffRole: 'employee', dateKey: '2026-12-28',
      checkInTime: '09:00', status: 'present', createdAt: '', updatedAt: '',
    },
  ];
  assert.deepEqual(summarizeWorkplaceAttendance(records, '2026-12-29'), {
    total: 3,
    present: 1,
    late: 1,
    outsideFence: 1,
    excused: 0,
    checkedOut: 1,
  });
});
