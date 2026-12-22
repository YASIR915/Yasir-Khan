import type { Customer } from '../types/erp.ts';
import { daysBetweenIso } from './salesOffersEngine.ts';
import { resolveExpiryIsoDate } from './expiryAlerts.ts';

export type LicenseAlertStatus = 'expired' | 'critical' | 'expiring' | 'valid' | 'missing';

export interface CustomerLicenseCheck {
  customer: Customer;
  partyName: string;
  custCode: string;
  custType: string;
  licenseNo: string;
  licenseExpiryRaw: string;
  licenseExpiryIso: string | null;
  licenseDaysLeft: number | null;
  licenseStatus: LicenseAlertStatus;
  form9No: string;
  form9ExpiryRaw: string;
  form9ExpiryIso: string | null;
  form9DaysLeft: number | null;
  form9Status: LicenseAlertStatus;
  overallStatus: LicenseAlertStatus;
  urgentDaysLeft: number | null;
  needsAttention: boolean;
}

export interface LicenseAlertSummary {
  alertDays: number;
  rows: CustomerLicenseCheck[];
  expired: CustomerLicenseCheck[];
  critical: CustomerLicenseCheck[];
  expiring: CustomerLicenseCheck[];
  valid: CustomerLicenseCheck[];
  missing: CustomerLicenseCheck[];
  attentionCount: number;
}

export const LICENSE_ALERT_PRESETS = [30, 60, 90, 120, 180] as const;
export const DEFAULT_LICENSE_ALERT_DAYS = 90;
const STORAGE_LICENSE_DAYS_KEY = 'alharram_license_alert_days_v1';

export function getLicenseAlertDays(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_LICENSE_ALERT_DAYS;
  try {
    const raw = Number(localStorage.getItem(STORAGE_LICENSE_DAYS_KEY));
    if (Number.isFinite(raw) && raw >= 7 && raw <= 365) return Math.round(raw);
  } catch {
    // ignore storage errors
  }
  return DEFAULT_LICENSE_ALERT_DAYS;
}

export function saveLicenseAlertDays(days: number): number {
  const clamped = Math.max(7, Math.min(365, Math.round(Number(days) || DEFAULT_LICENSE_ALERT_DAYS)));
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_LICENSE_DAYS_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }
  return clamped;
}

function classifyDays(daysLeft: number | null, alertDays: number): LicenseAlertStatus {
  if (daysLeft === null || !Number.isFinite(daysLeft)) return 'missing';
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 30) return 'critical';
  if (daysLeft <= alertDays) return 'expiring';
  return 'valid';
}

const SEVERITY_RANK: Record<LicenseAlertStatus, number> = {
  expired: 0,
  critical: 1,
  expiring: 2,
  valid: 3,
  missing: 4,
};

export function checkCustomerLicense(
  customer: Customer,
  todayIso: string,
  alertDays: number = DEFAULT_LICENSE_ALERT_DAYS
): CustomerLicenseCheck {
  const licenseNo = (customer.licenseNo || '').trim();
  const licenseExpiryRaw = (customer.licenseExpiry || '').trim();
  const licResolved = resolveExpiryIsoDate(licenseExpiryRaw);
  const licenseDaysLeft = licResolved.expiryIso ? daysBetweenIso(todayIso, licResolved.expiryIso) : null;
  const licenseStatus = classifyDays(licenseDaysLeft, alertDays);

  const form9No = (customer.form9No || '').trim();
  const form9ExpiryRaw = (customer.form9Expiry || '').trim();
  const f9Resolved = resolveExpiryIsoDate(form9ExpiryRaw);
  const form9DaysLeft = f9Resolved.expiryIso ? daysBetweenIso(todayIso, f9Resolved.expiryIso) : null;
  const form9Status = classifyDays(form9DaysLeft, alertDays);

  const overallStatus =
    SEVERITY_RANK[licenseStatus] <= SEVERITY_RANK[form9Status] ? licenseStatus : form9Status;

  const validDays = [licenseDaysLeft, form9DaysLeft].filter(
    (d): d is number => d !== null && Number.isFinite(d)
  );
  const urgentDaysLeft = validDays.length > 0 ? Math.min(...validDays) : null;

  return {
    customer,
    partyName: (customer.company || customer.name || 'Unnamed Party').trim(),
    custCode: (customer.custCode || '').trim(),
    custType: (customer.custType || 'Pharmacy').trim(),
    licenseNo,
    licenseExpiryRaw,
    licenseExpiryIso: licResolved.expiryIso,
    licenseDaysLeft,
    licenseStatus,
    form9No,
    form9ExpiryRaw,
    form9ExpiryIso: f9Resolved.expiryIso,
    form9DaysLeft,
    form9Status,
    overallStatus,
    urgentDaysLeft,
    needsAttention:
      overallStatus === 'expired' || overallStatus === 'critical' || overallStatus === 'expiring',
  };
}

export function evaluateCustomerLicenseAlerts(
  customers: Customer[],
  todayIso: string,
  alertDays: number = DEFAULT_LICENSE_ALERT_DAYS
): LicenseAlertSummary {
  const safeDays = Math.max(7, Math.min(365, Math.round(alertDays || DEFAULT_LICENSE_ALERT_DAYS)));
  const rows: CustomerLicenseCheck[] = [];
  const expired: CustomerLicenseCheck[] = [];
  const critical: CustomerLicenseCheck[] = [];
  const expiring: CustomerLicenseCheck[] = [];
  const valid: CustomerLicenseCheck[] = [];
  const missing: CustomerLicenseCheck[] = [];

  for (const c of customers) {
    if (c.status === 'inactive') continue;
    const row = checkCustomerLicense(c, todayIso, safeDays);
    rows.push(row);
    if (row.overallStatus === 'expired') expired.push(row);
    else if (row.overallStatus === 'critical') critical.push(row);
    else if (row.overallStatus === 'expiring') expiring.push(row);
    else if (row.overallStatus === 'valid') valid.push(row);
    else missing.push(row);
  }

  const byUrgency = (a: CustomerLicenseCheck, b: CustomerLicenseCheck) => {
    const rankDiff = SEVERITY_RANK[a.overallStatus] - SEVERITY_RANK[b.overallStatus];
    if (rankDiff !== 0) return rankDiff;
    const da = a.urgentDaysLeft ?? Number.POSITIVE_INFINITY;
    const db = b.urgentDaysLeft ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return a.partyName.localeCompare(b.partyName);
  };

  rows.sort(byUrgency);
  expired.sort(byUrgency);
  critical.sort(byUrgency);
  expiring.sort(byUrgency);
  valid.sort((a, b) => a.partyName.localeCompare(b.partyName));
  missing.sort((a, b) => a.partyName.localeCompare(b.partyName));

  return {
    alertDays: safeDays,
    rows,
    expired,
    critical,
    expiring,
    valid,
    missing,
    attentionCount: expired.length + critical.length + expiring.length,
  };
}
