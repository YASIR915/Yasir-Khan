import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  Store,
} from 'lucide-react';
import type {
  BookerOrder,
  RouteBreadcrumb,
  ShopCheckIn,
  TrackingAlert,
  UserRole,
} from '../../types/erp';
import {
  computeRouteStats,
  detectRouteStops,
  evaluateRouteCompliance,
  fetchTrackingSummary,
  resolveTrackingAlertOnServer,
  sortBreadcrumbsChronologically,
} from '../../lib/fieldTrackingEngine';
import { exportRowsToExcel } from '../../lib/erpExtensionsStore';

interface FieldTrackingHistoryPanelProps {
  role: UserRole;
  companyName: string;
  selectedDate: string;
  bookerOrders: BookerOrder[];
  mapsApiKey: string;
  quotaExceeded: boolean;
}

function RoutePolylineOverlay({ points }: { points: RouteBreadcrumb[] }) {
  const map = useMap();
  useEffect(() => {
    if (!map || points.length < 2) return;
    const g = (
      window as unknown as {
        google?: {
          maps?: {
            Polyline: new (opts: {
              path: Array<{ lat: number; lng: number }>;
              geodesic: boolean;
              strokeColor: string;
              strokeOpacity: number;
              strokeWeight: number;
              map: unknown;
            }) => { setMap: (m: unknown) => void };
            LatLngBounds: new () => { extend: (pt: { lat: number; lng: number }) => void };
          };
        };
      }
    ).google;
    if (!g?.maps?.Polyline) return;

    const path = points.map((p) => ({ lat: p.lat, lng: p.lng }));
    const poly = new g.maps.Polyline({
      path,
      geodesic: true,
      strokeColor: '#1d4ed8',
      strokeOpacity: 0.9,
      strokeWeight: 4,
      map,
    });
    const bounds = new g.maps.LatLngBounds();
    path.forEach((pt) => bounds.extend(pt));
    (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(bounds, 48);

    return () => {
      poly.setMap(null);
    };
  }, [map, points]);
  return null;
}

function fmtTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16) || iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function FieldTrackingHistoryPanel({
  role,
  companyName,
  selectedDate,
  bookerOrders,
  mapsApiKey,
  quotaExceeded,
}: FieldTrackingHistoryPanelProps) {
  const isAdminOrMgr = role === 'admin' || role === 'manager';
  const [dateFilter, setDateFilter] = useState(selectedDate);
  const [repFilter, setRepFilter] = useState('ALL');
  const [subTab, setSubTab] = useState<'route' | 'stops' | 'visits' | 'alerts'>('route');
  const [loading, setLoading] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<RouteBreadcrumb[]>([]);
  const [checkIns, setCheckIns] = useState<ShopCheckIn[]>([]);
  const [alerts, setAlerts] = useState<TrackingAlert[]>([]);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    setDateFilter(selectedDate);
  }, [selectedDate]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchTrackingSummary({ date: dateFilter, uid: 'ALL' });
      if (data) {
        setBreadcrumbs(Array.isArray(data.breadcrumbs) ? data.breadcrumbs : []);
        setCheckIns(Array.isArray(data.checkIns) ? data.checkIns : []);
        setAlerts(Array.isArray(data.alerts) ? data.alerts : []);
      }
    } finally {
      setLoading(false);
    }
  }, [dateFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const repOptions = useMemo(() => {
    const map = new Map<string, string>();
    breadcrumbs.forEach((b) => map.set(b.uid, b.repName));
    checkIns.forEach((c) => map.set(c.uid, c.repName));
    alerts.forEach((a) => map.set(a.uid, a.repName));
    return Array.from(map.entries())
      .map(([uid, name]) => ({ uid, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [breadcrumbs, checkIns, alerts]);

  const scopedBreadcrumbs = useMemo(() => {
    const list =
      repFilter === 'ALL'
        ? breadcrumbs
        : breadcrumbs.filter((b) => b.uid === repFilter);
    return sortBreadcrumbsChronologically(list);
  }, [breadcrumbs, repFilter]);

  const scopedCheckIns = useMemo(
    () => (repFilter === 'ALL' ? checkIns : checkIns.filter((c) => c.uid === repFilter)),
    [checkIns, repFilter]
  );

  const scopedAlerts = useMemo(
    () => (repFilter === 'ALL' ? alerts : alerts.filter((a) => a.uid === repFilter)),
    [alerts, repFilter]
  );

  const orderPinsForDate = useMemo(
    () =>
      bookerOrders.filter(
        (o) =>
          o.orderDate === dateFilter &&
          typeof o.gpsLat === 'number' &&
          typeof o.gpsLng === 'number' &&
          (repFilter === 'ALL' || o.bookerUid === repFilter)
      ),
    [bookerOrders, dateFilter, repFilter]
  );

  const routeStats = useMemo(
    () => computeRouteStats(scopedBreadcrumbs),
    [scopedBreadcrumbs]
  );

  const detectedStops = useMemo(
    () => detectRouteStops(scopedBreadcrumbs, 80, 10),
    [scopedBreadcrumbs]
  );

  const compliance = useMemo(
    () => evaluateRouteCompliance(scopedCheckIns, []),
    [scopedCheckIns]
  );

  const openAlertsCount = useMemo(
    () => scopedAlerts.filter((a) => !a.resolved).length,
    [scopedAlerts]
  );

  const mapCenter = useMemo(() => {
    if (scopedBreadcrumbs.length > 0) {
      return {
        lat: scopedBreadcrumbs[scopedBreadcrumbs.length - 1].lat,
        lng: scopedBreadcrumbs[scopedBreadcrumbs.length - 1].lng,
      };
    }
    if (scopedCheckIns.length > 0) {
      return { lat: scopedCheckIns[0].lat, lng: scopedCheckIns[0].lng };
    }
    if (orderPinsForDate.length > 0 && orderPinsForDate[0].gpsLat && orderPinsForDate[0].gpsLng) {
      return { lat: orderPinsForDate[0].gpsLat, lng: orderPinsForDate[0].gpsLng };
    }
    return { lat: 33.5869, lng: 71.4414 };
  }, [scopedBreadcrumbs, scopedCheckIns, orderPinsForDate]);

  const handleResolveAlert = async (alertId: string) => {
    setResolvingId(alertId);
    try {
      const ok = await resolveTrackingAlertOnServer(alertId);
      if (ok) {
        setAlerts((prev) =>
          prev.map((a) =>
            a.id === alertId ? { ...a, resolved: true, resolvedAt: new Date().toISOString() } : a
          )
        );
      }
    } finally {
      setResolvingId(null);
    }
  };

  const handleExportRouteExcel = () => {
    const headers = [
      '#',
      'Rep',
      'Date',
      'Time',
      'Latitude',
      'Longitude',
      'Accuracy (m)',
      'Speed (km/h)',
      'Battery %',
      'Network',
      'Source',
      'Fake GPS Risk',
    ];
    const rows = scopedBreadcrumbs.map((b, i) => [
      i + 1,
      b.repName,
      b.dateKey,
      fmtTime(b.recordedAt),
      b.lat,
      b.lng,
      b.accuracyMeters,
      b.speedKmh ?? '',
      b.batteryPct ?? '',
      b.isOnline ? b.networkType || 'Online' : 'Offline',
      b.source,
      b.isMockSuspected ? 'YES' : 'NO',
    ]);
    exportRowsToExcel(
      `${companyName}_Route_History_${dateFilter}.xlsx`,
      `Route_${dateFilter}`,
      headers,
      rows
    );
  };

  const handleExportVisitsExcel = () => {
    const headers = [
      '#',
      'Rep',
      'Party',
      'Code',
      'Address',
      'Check In',
      'Check Out',
      'Duration (min)',
      'Outcome',
      'No-Order Reason',
      'Notes',
      'Out of Area',
      'GPS',
    ];
    const rows = scopedCheckIns.map((c, i) => [
      i + 1,
      c.repName,
      c.custName,
      c.custCode || '',
      c.partyAddress || '',
      fmtTime(c.checkInAt),
      fmtTime(c.checkOutAt),
      c.durationMinutes ?? '',
      c.outcome,
      c.noOrderReason || '',
      c.notes || '',
      c.isOutOfAssignedArea ? 'YES' : 'NO',
      `${c.lat}, ${c.lng}`,
    ]);
    exportRowsToExcel(
      `${companyName}_Shop_Visits_${dateFilter}.xlsx`,
      `Visits_${dateFilter}`,
      headers,
      rows
    );
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Route className="w-4 h-4 text-blue-700" />
            <span>Route Replay, Total KM, Shop Visits &amp; Tamper Alerts</span>
          </h3>
          <p className="text-xs text-slate-500">
            Includes offline-synced GPS points, stops (≥10 min), check-ins with no-order reasons, and GPS/battery/fake-GPS alerts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
          />
          <select
            value={repFilter}
            onChange={(e) => setRepFilter(e.target.value)}
            className="min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
          >
            <option value="ALL">All Staff / Bookers</option>
            {repOptions.map((r) => (
              <option key={r.uid} value={r.uid}>
                {r.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-300 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 p-4 bg-slate-50 border-b border-slate-200">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Total Distance</div>
          <div className="font-mono text-lg font-bold text-blue-700 mt-0.5">
            {routeStats.totalKm} km
          </div>
          <div className="text-[10px] text-slate-400">{routeStats.pointCount} GPS pts</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Start – End</div>
          <div className="font-mono text-xs font-bold text-slate-900 mt-1">
            {fmtTime(routeStats.startTime)} – {fmtTime(routeStats.endTime)}
          </div>
          <div className="text-[10px] text-slate-400">{routeStats.activeMinutes} min span</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Stops (≥10 min)</div>
          <div className="font-mono text-lg font-bold text-slate-900 mt-0.5">
            {detectedStops.length}
          </div>
          <div className="text-[10px] text-slate-400">Idle / shop stays</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Shop Visits</div>
          <div className="font-mono text-lg font-bold text-emerald-700 mt-0.5">
            {compliance.totalVisits}
          </div>
          <div className="text-[10px] text-slate-500">
            Ord: {compliance.orderedVisits} · No: {compliance.noOrderVisits}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Offline Synced</div>
          <div className="font-mono text-lg font-bold text-amber-700 mt-0.5">
            {routeStats.offlineSyncedCount}
          </div>
          <div className="text-[10px] text-slate-400">Order pins: {orderPinsForDate.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] text-slate-500">Open Alerts</div>
          <div
            className={`font-mono text-lg font-bold mt-0.5 ${
              openAlertsCount > 0 ? 'text-red-700' : 'text-green-700'
            }`}
          >
            {openAlertsCount}
          </div>
          <div className="text-[10px] text-slate-400">
            Fake GPS: {routeStats.mockSuspectedCount}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'route', label: `Route Map (${scopedBreadcrumbs.length})`, icon: Navigation },
            { id: 'stops', label: `Stops (${detectedStops.length})`, icon: Clock },
            { id: 'visits', label: `Shop Visits (${scopedCheckIns.length})`, icon: Store },
            { id: 'alerts', label: `Alerts (${openAlertsCount})`, icon: AlertTriangle },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as typeof subTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  subTab === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {subTab === 'route' && scopedBreadcrumbs.length > 0 && (
            <button
              type="button"
              onClick={handleExportRouteExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Route Excel</span>
            </button>
          )}
          {subTab === 'visits' && scopedCheckIns.length > 0 && (
            <button
              type="button"
              onClick={handleExportVisitsExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Visits Excel</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tab Body */}
      <div className="p-4">
        {subTab === 'route' && (
          <div className="space-y-4">
            {mapsApiKey && !quotaExceeded && (scopedBreadcrumbs.length > 0 || scopedCheckIns.length > 0 || orderPinsForDate.length > 0) ? (
              <div className="w-full h-[380px] rounded-xl overflow-hidden border border-slate-200">
                <APIProvider apiKey={mapsApiKey} libraries={['marker']}>
                  <GoogleMap
                    mapId="DEMO_MAP_ID"
                    defaultCenter={mapCenter}
                    defaultZoom={13}
                    gestureHandling="greedy"
                    style={{ width: '100%', height: '100%' }}
                  >
                    <RoutePolylineOverlay points={scopedBreadcrumbs} />
                    {detectedStops.map((s, idx) => (
                      <AdvancedMarker
                        key={`stop_${idx}`}
                        position={{ lat: s.lat, lng: s.lng }}
                        title={`Stop #${idx + 1}: ${s.durationMinutes} min (${fmtTime(s.arriveAt)}–${fmtTime(s.departAt)})`}
                      >
                        <Pin background="#d97706" borderColor="#92400e" glyphColor="#ffffff" scale={0.95} />
                      </AdvancedMarker>
                    ))}
                    {scopedCheckIns.map((c) => (
                      <AdvancedMarker
                        key={c.id}
                        position={{ lat: c.lat, lng: c.lng }}
                        title={`Visit: ${c.custName} (${c.outcome})`}
                      >
                        <Pin background="#15803d" borderColor="#14532d" glyphColor="#ffffff" scale={0.9} />
                      </AdvancedMarker>
                    ))}
                    {orderPinsForDate.map((o) =>
                      typeof o.gpsLat === 'number' && typeof o.gpsLng === 'number' ? (
                        <AdvancedMarker
                          key={`ord_${o.id}`}
                          position={{ lat: o.gpsLat, lng: o.gpsLng }}
                          title={`Order ${o.orderNumber}: ${o.custName}`}
                        >
                          <Pin background="#1d4ed8" borderColor="#1e3a8a" glyphColor="#ffffff" scale={0.85} />
                        </AdvancedMarker>
                      ) : null
                    )}
                  </GoogleMap>
                </APIProvider>
              </div>
            ) : null}

            {scopedBreadcrumbs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                No GPS route points recorded for {dateFilter}. When bookers turn on Live GPS (or come back online after offline work), their complete route syncs here automatically.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Time</th>
                      <th className="px-3 py-2 font-semibold">Staff</th>
                      <th className="px-3 py-2 font-semibold">Coordinates</th>
                      <th className="px-3 py-2 font-semibold">Source</th>
                      <th className="px-3 py-2 font-semibold">Battery / Net</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scopedBreadcrumbs.slice(-100).reverse().map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono">{fmtTime(b.recordedAt)}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{b.repName}</td>
                        <td className="px-3 py-2 font-mono">
                          <a
                            href={`https://www.google.com/maps?q=${b.lat},${b.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-700 hover:underline inline-flex items-center gap-1"
                          >
                            <MapPin className="w-3 h-3" />
                            {b.lat.toFixed(5)}, {b.lng.toFixed(5)}
                          </a>
                        </td>
                        <td className="px-3 py-2">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                            {b.source}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                          {typeof b.batteryPct === 'number' ? `${b.batteryPct}%` : '—'} ·{' '}
                          {b.isOnline ? b.networkType || 'Online' : 'Offline'}
                        </td>
                        <td className="px-3 py-2">
                          {b.isMockSuspected ? (
                            <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-semibold">
                              Fake GPS Risk
                            </span>
                          ) : b.isOutOfAssignedArea ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                              Out of Area
                            </span>
                          ) : (
                            <span className="text-emerald-700 text-[11px] font-medium">OK</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {subTab === 'stops' && (
          detectedStops.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
              No stops of 10+ minutes detected for {dateFilter}.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-semibold">#</th>
                    <th className="px-3 py-2 font-semibold">Arrive</th>
                    <th className="px-3 py-2 font-semibold">Depart</th>
                    <th className="px-3 py-2 font-semibold">Duration</th>
                    <th className="px-3 py-2 font-semibold">Location</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detectedStops.map((s, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono">{idx + 1}</td>
                      <td className="px-3 py-2 font-mono">{fmtTime(s.arriveAt)}</td>
                      <td className="px-3 py-2 font-mono">{fmtTime(s.departAt)}</td>
                      <td className="px-3 py-2 font-semibold text-amber-700">
                        {s.durationMinutes} min
                      </td>
                      <td className="px-3 py-2 font-mono">
                        <a
                          href={`https://www.google.com/maps?q=${s.lat},${s.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-700 hover:underline inline-flex items-center gap-1"
                        >
                          <MapPin className="w-3 h-3" />
                          {s.lat.toFixed(5)}, {s.lng.toFixed(5)}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {subTab === 'visits' && (
          scopedCheckIns.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
              No shop check-ins recorded for {dateFilter}.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Party</th>
                    <th className="px-3 py-2 font-semibold">Staff</th>
                    <th className="px-3 py-2 font-semibold">In / Out</th>
                    <th className="px-3 py-2 font-semibold">Duration</th>
                    <th className="px-3 py-2 font-semibold">Outcome</th>
                    <th className="px-3 py-2 font-semibold">Reason / Notes</th>
                    <th className="px-3 py-2 font-semibold">GPS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scopedCheckIns.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{c.custName}</div>
                        <div className="text-[11px] text-slate-500">{c.partyAddress || c.custCode || ''}</div>
                      </td>
                      <td className="px-3 py-2">{c.repName}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {fmtTime(c.checkInAt)} – {fmtTime(c.checkOutAt)}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {typeof c.durationMinutes === 'number' ? `${c.durationMinutes} min` : 'Active'}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            c.outcome === 'ordered'
                              ? 'bg-emerald-100 text-emerald-800'
                              : c.outcome === 'recovery'
                                ? 'bg-blue-100 text-blue-800'
                                : c.outcome === 'no_order'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {c.outcome.replace('_', ' ')}
                        </span>
                        {c.isOutOfAssignedArea && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-semibold">
                            Out of Area
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {c.noOrderReason || c.notes || '—'}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        <a
                          href={`https://www.google.com/maps?q=${c.lat},${c.lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-700 hover:underline"
                        >
                          {c.lat.toFixed(4)}, {c.lng.toFixed(4)}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {subTab === 'alerts' && (
          scopedAlerts.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
              No tracking alerts for {dateFilter}.
            </div>
          ) : (
            <div className="space-y-2">
              {scopedAlerts.map((a) => (
                <div
                  key={a.id}
                  className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    a.resolved
                      ? 'bg-slate-50 border-slate-200 opacity-70'
                      : a.severity === 'critical'
                        ? 'bg-red-50 border-red-200'
                        : 'bg-amber-50 border-amber-200'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900">{a.repName}</span>
                      <span className="px-2 py-0.5 rounded bg-white/80 border border-slate-200 font-mono text-[10px] uppercase">
                        {a.alertType.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {fmtTime(a.createdAt)}
                      </span>
                      {a.resolved && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Resolved
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-700">{a.message}</div>
                  </div>
                  {isAdminOrMgr && !a.resolved && (
                    <button
                      type="button"
                      disabled={resolvingId === a.id}
                      onClick={() => void handleResolveAlert(a.id)}
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap self-start sm:self-center"
                    >
                      {resolvingId === a.id ? 'Saving...' : 'Mark Resolved'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </section>
  );
}
