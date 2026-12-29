export interface ReleaseHistoryEntry {
  version: string;
  revision: string;
  buildNumber: string;
  buildDate: string;
  channel: 'stable' | 'hotfix';
  summary: string;
  notes: string[];
}

export const APP_SOFTWARE_NAME = 'AL-HARRAM MANAGEMENT SYSTEM';
export const APP_SHORT_NAME = 'Al-Harram ERP';
export const APP_COMPANY_NAME = 'AL-HARRAM ENTERPRISES, KOHAT.';
export const APP_VERSION = '1.1.1';
export const APP_REVISION_LABEL = `Rev. ${APP_VERSION}`;
export const APP_HEADER_TITLE = `${APP_SOFTWARE_NAME} (${APP_REVISION_LABEL})`;
export const APP_BUILD_NUMBER = '1003';
export const APP_BUILD_DATE = '2026-12-29';

export const VERSION_HISTORY: ReleaseHistoryEntry[] = [
  {
    version: APP_VERSION,
    revision: APP_REVISION_LABEL,
    buildNumber: APP_BUILD_NUMBER,
    buildDate: APP_BUILD_DATE,
    channel: 'stable',
    summary: 'Offline Field Sync, APK Update Detection, Mandatory Batch/Expiry Guard & Booker .TXT Sync Export',
    notes: [
      'Added offline snapshot caching and auto-sync outbox for Booker/Salesman Portal (booking, return, recovery) and Recovery Requests.',
      'Restored production Service Worker update checks on reopen/online and added APK-aware update guidance for bundled Capacitor builds.',
      'Added mandatory Batch & Expiry validation across Stock IN/OUT (Purchase, Sales Invoice, Availability, Inventory, Mobile Booker).',
      'Added dedicated Booker/Salesman vs MR login presets and area isolation controls inside Team & Access.',
      'Added exact haramkht .TXT order sync export matching legacy timestamp format and verified trailing newline parity.',
    ],
  },
  {
    version: '1.1.0',
    revision: 'Rev. 1.1.0',
    buildNumber: '1002',
    buildDate: '2026-12-28',
    channel: 'stable',
    summary: 'Warehouse Return Summary, Invoice-Wise Sales Returns, Salesman + Booker Hub & Field Recovery Approvals',
    notes: [
      'Added Return Summary tab inside Warehouse GRN Receipts & Expiry with FIFO first-party shortage deduction and batch editing.',
      'Added Invoice-Wise Sales Return modal across Returns Hub, Warehouse Return Summary, and Salesman + Booker Hub.',
      'Added unified Salesman + Booker Hub linked with AL-HARRAM ENTERPRISES invoices, distribution sales, and returns.',
      'Added Salesman Mobile Cash Recovery submission and Computer Operator approval queue (no invoicing for salesmen).',
      'Fixed cloud staff vault listing and disabled stale dev-mode service worker caching.',
    ],
  },
  {
    version: '1.0.0',
    revision: 'Rev. 1.0.0',
    buildNumber: '1001',
    buildDate: '2026-12-16',
    channel: 'stable',
    summary: 'Enterprise Software Identity, Semantic Version Registry & ERP Workspace Baseline',
    notes: [
      'Established AL-HARRAM MANAGEMENT SYSTEM (Rev. 1.0.0) enterprise header with build number and date.',
      'Unified branding for AL-HARRAM ENTERPRISES, KOHAT. across desktop ERP shell, login, and PWA manifest.',
      'Preserved all existing Firestore collections, local server mirrors, 30-minute backups, and offline IndexedDB caches.',
    ],
  },
];

const LEGACY_ERP_NAMES = new Set(['atlas erp', 'al-harram distribution erp']);
const LEGACY_COMPANY_NAMES = new Set([
  'al-harram distribution erp',
  'distribution & field force workspace',
]);

export function resolveBrandIdentity(settings?: {
  erpName?: string;
  companyName?: string;
}): {
  softwareName: string;
  companyName: string;
  headerTitle: string;
  version: string;
  revision: string;
  buildNumber: string;
  buildDate: string;
} {
  const rawErp = (settings?.erpName || '').trim();
  const rawComp = (settings?.companyName || '').trim();

  const softwareName =
    rawErp && !LEGACY_ERP_NAMES.has(rawErp.toLowerCase()) ? rawErp : APP_SOFTWARE_NAME;
  const companyName =
    rawComp && !LEGACY_COMPANY_NAMES.has(rawComp.toLowerCase()) ? rawComp : APP_COMPANY_NAME;

  return {
    softwareName,
    companyName,
    headerTitle: `${softwareName} (${APP_REVISION_LABEL})`,
    version: APP_VERSION,
    revision: APP_REVISION_LABEL,
    buildNumber: APP_BUILD_NUMBER,
    buildDate: APP_BUILD_DATE,
  };
}
