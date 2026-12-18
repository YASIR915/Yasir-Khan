export interface DeviceTelemetry {
  batteryPct?: number;
  batteryCharging?: boolean;
  networkType?: string;
  downlinkMbps?: number;
  isOnline: boolean;
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
}

interface NetworkInfoLike {
  effectiveType?: string;
  type?: string;
  downlink?: number;
}

export async function readDeviceTelemetry(): Promise<DeviceTelemetry> {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const result: DeviceTelemetry = { isOnline };

  if (typeof navigator === 'undefined') {
    return result;
  }

  try {
    const navWithBattery = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
    };
    if (typeof navWithBattery.getBattery === 'function') {
      const battery = await Promise.race<BatteryManagerLike | null>([
        navWithBattery.getBattery(),
        new Promise((resolve) => setTimeout(() => resolve(null), 600)),
      ]);
      if (battery && Number.isFinite(battery.level)) {
        result.batteryPct = Math.max(0, Math.min(100, Math.round(battery.level * 100)));
        result.batteryCharging = Boolean(battery.charging);
      }
    }
  } catch {
    // Battery API unavailable in this browser
  }

  try {
    const navWithConn = navigator as Navigator & {
      connection?: NetworkInfoLike;
      mozConnection?: NetworkInfoLike;
      webkitConnection?: NetworkInfoLike;
    };
    const conn = navWithConn.connection || navWithConn.mozConnection || navWithConn.webkitConnection;
    if (!isOnline) {
      result.networkType = 'Offline';
    } else if (conn) {
      const rawType = (conn.effectiveType || conn.type || 'online').toUpperCase();
      result.networkType = rawType.slice(0, 40);
      if (typeof conn.downlink === 'number' && Number.isFinite(conn.downlink) && conn.downlink >= 0) {
        result.downlinkMbps = Math.round(conn.downlink * 10) / 10;
      }
    } else {
      result.networkType = 'Online';
    }
  } catch {
    result.networkType = isOnline ? 'Online' : 'Offline';
  }

  return result;
}
