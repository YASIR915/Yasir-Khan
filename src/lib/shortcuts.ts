import { ALL_MODULES_META, ModuleId, OrgSettings } from '../types/erp';

const LOCAL_SHORTCUTS_KEY = 'alharram_shortcuts_v1';

export const FEATURE_SEARCH_SHORTCUT = 'F';

export const DEFAULT_MODULE_SHORTCUTS: Record<ModuleId, string> = {
  sales: 'A1',
  cashbook: 'A2',
  booker: 'A3',
  distribution: 'A4',
  ssr: 'A5',
  sales_drops: 'A6',
  targets: 'A7',
  mr_targets: 'A8',
  mr_sales: 'A9',
  party_ledger: 'R1',
  cash_receipt: 'R2',
  cash_summary_multi: 'R3',
  recovery_reports: 'R4',
  salary_slips: 'R5',
  invoice_receipt: 'R6',
  ccv_new: 'C1',
  ccv_list: 'C2',
  ccv_pending: 'C3',
  ccv_handed_over: 'C4',
  ccv_reports: 'C5',
  ccv_unassigned: 'C6',
  ccv_warehouse: 'C7',
  item_ledger: 'C8',
  salesman_booker: 'M0',
  salesman_portal: 'S2',
  field_recovery: 'F1',
  salesman_new: 'M1',
  salesman_list: 'M2',
  salesman_reports: 'M3',
  dashboard: 'D1',
  items: 'I1',
  inventory: 'I2',
  procurement: 'P1',
  payment_out: 'P2',
  banks: 'B2',
  claims: 'K1',
  claim_settlements: 'K2',
  sales_offers: 'O1',
  expiry_offers: 'O2',
  short_expiry: 'O3',
  warehouse_receipts: 'W1',
  license_alerts: 'L2',
  reorder_planner: 'P3',
  returns_hub: 'K3',
  transfer_out: 'K4',
  pdc_tracker: 'B3',
  aging_profit: 'R7',
  compliance_log: 'T3',
  batch_recall: 'Q3',
  damage_stock: 'D2',
  finance: 'E1',
  pdc_register: 'Q1',
  deep_accounting: 'Q2',
  hr_payroll_suite: 'H1',
  employee_joining: 'H2',
  fleet_compliance: 'G1',
  followup_claims_sla: 'N1',
  smart_analytics: 'Z1',
  profit: 'L1',
  investments: 'V1',
  investor_portal: 'V2',
  tracking: 'T1',
  office_geofence_hazri: 'G2',
  credit_policy: 'C9',
  automail_policy: 'M9',
  loss_prevention_hub: 'P9',
  discount_claim_report: 'Q1',
  sas_export: 'X1',
  tax_register: 'T2',
  team: 'U1',
  audit: 'U2',
  backup: 'B1',
  repo_sync: 'Y1',
  devotech_import: 'D3',
  devotech_reports: 'D4',
  settings: 'S1',
};

export function normalizeShortcutCode(raw?: string): string {
  return (raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
}

export function parseShortcutBindings(bindings?: string[]): Partial<Record<ModuleId, string>> {
  const result: Partial<Record<ModuleId, string>> = {};
  const validModuleIds = new Set<string>(ALL_MODULES_META.map((m) => m.id));
  (bindings || []).forEach((entry) => {
    const eqIdx = entry.indexOf('=');
    if (eqIdx <= 0) return;
    const modId = entry.slice(0, eqIdx).trim();
    const key = normalizeShortcutCode(entry.slice(eqIdx + 1));
    if (validModuleIds.has(modId) && key) {
      result[modId as ModuleId] = key;
    }
  });
  return result;
}

export function serializeShortcutBindings(map: Record<ModuleId, string>): string[] {
  return ALL_MODULES_META.map((m) => {
    const code = normalizeShortcutCode(map[m.id] || DEFAULT_MODULE_SHORTCUTS[m.id]);
    return `${m.id}=${code}`;
  }).filter((entry) => !entry.endsWith('='));
}

export function loadLocalShortcutOverrides(): Partial<Record<ModuleId, string>> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_SHORTCUTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const validModuleIds = new Set<string>(ALL_MODULES_META.map((m) => m.id));
    const clean: Partial<Record<ModuleId, string>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (validModuleIds.has(k)) {
        clean[k as ModuleId] = normalizeShortcutCode(v);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveLocalShortcutOverrides(map: Record<ModuleId, string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_SHORTCUTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota
  }
}

export function clearLocalShortcutOverrides(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LOCAL_SHORTCUTS_KEY);
  } catch {
    // ignore
  }
}

export function getEffectiveShortcutMap(
  settings?: Pick<OrgSettings, 'shortcutBindings'> | null
): Record<ModuleId, string> {
  const fromSettings = parseShortcutBindings(settings?.shortcutBindings);
  const fromLocal = loadLocalShortcutOverrides();
  const merged = { ...DEFAULT_MODULE_SHORTCUTS };

  for (const mod of ALL_MODULES_META) {
    if (typeof fromSettings[mod.id] === 'string' && fromSettings[mod.id]) {
      merged[mod.id] = fromSettings[mod.id]!;
    }
    if (typeof fromLocal[mod.id] === 'string' && fromLocal[mod.id]) {
      merged[mod.id] = fromLocal[mod.id]!;
    }
  }
  return merged;
}

export function findShortcutConflicts(map: Record<ModuleId, string>): Record<string, ModuleId[]> {
  const byKey: Record<string, ModuleId[]> = {};
  for (const mod of ALL_MODULES_META) {
    const code = normalizeShortcutCode(map[mod.id]);
    if (!code) continue;
    if (!byKey[code]) byKey[code] = [];
    byKey[code].push(mod.id);
  }
  const conflicts: Record<string, ModuleId[]> = {};
  for (const [code, mods] of Object.entries(byKey)) {
    if (mods.length > 1) conflicts[code] = mods;
  }
  return conflicts;
}
