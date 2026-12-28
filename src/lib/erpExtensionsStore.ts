import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CoaAccount, ErpExtensionsState } from '../types/extensions';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';

const STORAGE_KEY = 'alharram_erp_extensions_v1';

export const STANDARD_COA_ACCOUNTS: CoaAccount[] = [
  { id: 'coa_1001', code: '1001', name: 'Cash in Hand', type: 'asset', openingBalance: 0, isActive: true },
  { id: 'coa_1002', code: '1002', name: 'Bank Accounts', type: 'asset', openingBalance: 0, isActive: true },
  { id: 'coa_1100', code: '1100', name: 'Accounts Receivable (Parties)', type: 'asset', openingBalance: 0, isActive: true },
  { id: 'coa_1200', code: '1200', name: 'Inventory / Stock', type: 'asset', openingBalance: 0, isActive: true },
  { id: 'coa_2001', code: '2001', name: 'Accounts Payable (Companies)', type: 'liability', openingBalance: 0, isActive: true },
  { id: 'coa_2100', code: '2100', name: 'Tax / WHT Payable', type: 'liability', openingBalance: 0, isActive: true },
  { id: 'coa_3001', code: '3001', name: 'Owner / Partner Capital', type: 'equity', openingBalance: 0, isActive: true },
  { id: 'coa_3100', code: '3100', name: 'Owner Drawings', type: 'equity', openingBalance: 0, isActive: true },
  { id: 'coa_4001', code: '4001', name: 'Distribution Sales Revenue', type: 'revenue', openingBalance: 0, isActive: true },
  { id: 'coa_5001', code: '5001', name: 'Cost of Goods Sold (COGS)', type: 'expense', openingBalance: 0, isActive: true },
  { id: 'coa_5100', code: '5100', name: 'Salaries & Allowances', type: 'expense', openingBalance: 0, isActive: true },
  { id: 'coa_5200', code: '5200', name: 'Fuel & Fleet Expenses', type: 'expense', openingBalance: 0, isActive: true },
  { id: 'coa_5300', code: '5300', name: 'Office Rent & Utilities', type: 'expense', openingBalance: 0, isActive: true },
];

export function createEmptyExtensionsState(): ErpExtensionsState {
  return {
    pdcs: [],
    coaAccounts: STANDARD_COA_ACCOUNTS,
    journalVouchers: [],
    fixedAssets: [],
    partners: [],
    partnerTxns: [],
    investorProfiles: [],
    investorEntries: [],
    employeeJoiningForms: [],
    expenseBudgets: [],
    expenseApprovals: {},
    staffLoans: [],
    leaves: [],
    overtimeLogs: [],
    holidays: [],
    incentiveRules: [],
    vehicles: [],
    fleetLogs: [],
    certificates: [],
    narcoticsLog: [],
    followUps: [],
    claimSlaNotes: [],
    reportTemplates: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeState(raw: unknown): ErpExtensionsState {
  const base = createEmptyExtensionsState();
  if (!raw || typeof raw !== 'object') return base;
  const src = raw as Partial<ErpExtensionsState>;
  return {
    pdcs: Array.isArray(src.pdcs) ? src.pdcs : [],
    coaAccounts: Array.isArray(src.coaAccounts) && src.coaAccounts.length > 0 ? src.coaAccounts : base.coaAccounts,
    journalVouchers: Array.isArray(src.journalVouchers) ? src.journalVouchers : [],
    fixedAssets: Array.isArray(src.fixedAssets) ? src.fixedAssets : [],
    partners: Array.isArray(src.partners) ? src.partners : [],
    partnerTxns: Array.isArray(src.partnerTxns) ? src.partnerTxns : [],
    investorProfiles: Array.isArray(src.investorProfiles) ? src.investorProfiles : [],
    investorEntries: Array.isArray(src.investorEntries) ? src.investorEntries : [],
    employeeJoiningForms: Array.isArray(src.employeeJoiningForms) ? src.employeeJoiningForms : [],
    expenseBudgets: Array.isArray(src.expenseBudgets) ? src.expenseBudgets : [],
    expenseApprovals: src.expenseApprovals && typeof src.expenseApprovals === 'object' ? src.expenseApprovals : {},
    staffLoans: Array.isArray(src.staffLoans) ? src.staffLoans : [],
    leaves: Array.isArray(src.leaves) ? src.leaves : [],
    overtimeLogs: Array.isArray(src.overtimeLogs) ? src.overtimeLogs : [],
    holidays: Array.isArray(src.holidays) ? src.holidays : [],
    incentiveRules: Array.isArray(src.incentiveRules) ? src.incentiveRules : [],
    vehicles: Array.isArray(src.vehicles) ? src.vehicles : [],
    fleetLogs: Array.isArray(src.fleetLogs) ? src.fleetLogs : [],
    certificates: Array.isArray(src.certificates) ? src.certificates : [],
    narcoticsLog: Array.isArray(src.narcoticsLog) ? src.narcoticsLog : [],
    followUps: Array.isArray(src.followUps) ? src.followUps : [],
    claimSlaNotes: Array.isArray(src.claimSlaNotes) ? src.claimSlaNotes : [],
    reportTemplates: Array.isArray(src.reportTemplates) ? src.reportTemplates : [],
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : base.updatedAt,
  };
}

export function loadExtensionsLocal(): ErpExtensionsState {
  if (typeof localStorage === 'undefined') return createEmptyExtensionsState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyExtensionsState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return createEmptyExtensionsState();
  }
}

export function saveExtensionsLocal(state: ErpExtensionsState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const safeForms = Array.isArray(state.employeeJoiningForms)
      ? state.employeeJoiningForms.map((f) => {
          const cleanAttachments: typeof f.attachments = {};
          for (const [slot, ref] of Object.entries(f.attachments || {})) {
            if (!ref) continue;
            cleanAttachments[slot as keyof typeof f.attachments] = ref.fileId.startsWith('local_')
              ? ref
              : { ...ref, inlineFallback: undefined };
          }
          return { ...f, attachments: cleanAttachments };
        })
      : [];
    const safeState: ErpExtensionsState = { ...state, employeeJoiningForms: safeForms };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(safeState));
  } catch {
    // ignore storage quota
  }
}

export async function fetchExtensionsFromServer(): Promise<ErpExtensionsState | null> {
  try {
    const token = await getActiveBearerToken();
    if (!token) return null;
    const res = await fetch(resolveApiUrl('/api/erp/extensions'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { extensions?: unknown };
    if (!data.extensions) return null;
    const normalized = normalizeState(data.extensions);
    saveExtensionsLocal(normalized);
    return normalized;
  } catch {
    return null;
  }
}

export async function persistExtensionsState(next: ErpExtensionsState): Promise<void> {
  const stamped: ErpExtensionsState = { ...next, updatedAt: new Date().toISOString() };
  saveExtensionsLocal(stamped);
  try {
    const token = await getActiveBearerToken();
    if (!token) return;
    await fetch(resolveApiUrl('/api/erp/extensions'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ extensions: stamped }),
    });
  } catch {
    // offline or unavailable — local copy stays saved
  }
}

export function makeExtId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatPkr(amount: number): string {
  return `PKR ${Math.round(Number(amount) || 0).toLocaleString('en-US')}`;
}

export function daysBetweenIso(fromIso: string, toIso = new Date().toISOString().slice(0, 10)): number {
  const a = new Date(fromIso.slice(0, 10)).getTime();
  const b = new Date(toIso.slice(0, 10)).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / (1000 * 60 * 60 * 24));
}

export function exportRowsToCsv(fileName: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escape = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function exportRowsToExcel(fileName: string, sheetName: string, headers: string[], rows: Array<Array<string | number>>): void {
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

export function exportRowsToPdf(
  fileName: string,
  title: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  doc.setFontSize(13);
  doc.text(title, 36, 36);
  doc.setFontSize(9);
  doc.setTextColor(90);
  doc.text(subtitle, 36, 52);
  autoTable(doc, {
    head: [headers],
    body: rows.map((r) => r.map((cell) => String(cell ?? ''))),
    startY: 66,
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
  });
  doc.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}
