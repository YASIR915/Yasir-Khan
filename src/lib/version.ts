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
export const APP_VERSION = '1.0.0';
export const APP_REVISION_LABEL = `Rev. ${APP_VERSION}`;
export const APP_HEADER_TITLE = `${APP_SOFTWARE_NAME} (${APP_REVISION_LABEL})`;
export const APP_BUILD_NUMBER = '1001';
export const APP_BUILD_DATE = '2026-12-16';

export const VERSION_HISTORY: ReleaseHistoryEntry[] = [
  {
    version: APP_VERSION,
    revision: APP_REVISION_LABEL,
    buildNumber: APP_BUILD_NUMBER,
    buildDate: APP_BUILD_DATE,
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
