import type {
  Expense,
  Invoice,
  InvoiceItem,
  MRSalarySlip,
  RecoveryVoucher,
  SalesmanDocument,
} from '../types/erp';

// ---------------------------------------------------------------------------
// #1 Combined Picking / Load Sheet Aggregation
// ---------------------------------------------------------------------------
export interface PickingSheetRow {
  key: string;
  productId: string;
  productName: string;
  batchExp: string;
  totalQty: number;
  totalBonus: number;
  totalUnits: number;
  invoiceNumbers: string[];
  lineCount: number;
}

export interface CombinedPickingSheet {
  invoiceNumbers: string[];
  invoiceCount: number;
  totalItems: number;
  totalPaidQty: number;
  totalBonusQty: number;
  totalUnits: number;
  rows: PickingSheetRow[];
}

export function buildCombinedPickingSheet(
  bundles: Array<{ invoice: Pick<Invoice, 'invoiceNumber'>; items: Pick<InvoiceItem, 'productId' | 'productName' | 'batchExp' | 'quantity' | 'bonus'>[] }>
): CombinedPickingSheet {
  const map = new Map<string, PickingSheetRow>();
  const invoiceNumbers: string[] = [];

  for (const b of bundles) {
    const invNo = (b.invoice.invoiceNumber || '').trim();
    if (invNo && !invoiceNumbers.includes(invNo)) {
      invoiceNumbers.push(invNo);
    }
    for (const it of b.items) {
      const prodKey = (it.productId || it.productName || '').trim().toLowerCase();
      const batchKey = (it.batchExp || '').trim().toUpperCase();
      const key = `${prodKey}::${batchKey}`;
      const qty = Math.max(0, Number(it.quantity) || 0);
      const bon = Math.max(0, Number(it.bonus) || 0);
      const existing = map.get(key);
      if (existing) {
        existing.totalQty += qty;
        existing.totalBonus += bon;
        existing.totalUnits += qty + bon;
        existing.lineCount += 1;
        if (invNo && !existing.invoiceNumbers.includes(invNo)) {
          existing.invoiceNumbers.push(invNo);
        }
      } else {
        map.set(key, {
          key,
          productId: it.productId || '',
          productName: it.productName || 'Unnamed Item',
          batchExp: it.batchExp || '—',
          totalQty: qty,
          totalBonus: bon,
          totalUnits: qty + bon,
          invoiceNumbers: invNo ? [invNo] : [],
          lineCount: 1,
        });
      }
    }
  }

  const rows = Array.from(map.values()).sort((a, b) =>
    a.productName.localeCompare(b.productName) || a.batchExp.localeCompare(b.batchExp)
  );
  const totalPaidQty = rows.reduce((s, r) => s + r.totalQty, 0);
  const totalBonusQty = rows.reduce((s, r) => s + r.totalBonus, 0);

  return {
    invoiceNumbers,
    invoiceCount: invoiceNumbers.length,
    totalItems: rows.length,
    totalPaidQty,
    totalBonusQty,
    totalUnits: totalPaidQty + totalBonusQty,
    rows,
  };
}

// ---------------------------------------------------------------------------
// #29 Holiday / Ramzan / Sunday Auto Due-Date Shift
// ---------------------------------------------------------------------------
export interface HolidayEntry {
  date: string; // YYYY-MM-DD
  label: string;
}

export interface HolidayCalendarConfig {
  skipSundays: boolean;
  holidays: HolidayEntry[];
}

export interface DueDateShiftResult {
  originalDate: string;
  shiftedDate: string;
  wasShifted: boolean;
  reason: string;
}

const HOLIDAY_CALENDAR_KEY = 'alharram_holiday_calendar_v1';
const SALESMAN_EXP_OVERRIDES_KEY = 'alharram_salesman_expense_overrides_v1';

export const DEFAULT_HOLIDAY_CONFIG: HolidayCalendarConfig = {
  skipSundays: true,
  holidays: [
    { date: '2026-02-05', label: 'Kashmir Day' },
    { date: '2026-03-23', label: 'Pakistan Day' },
    { date: '2026-05-01', label: 'Labour Day' },
    { date: '2026-08-14', label: 'Independence Day' },
    { date: '2026-11-09', label: 'Iqbal Day' },
    { date: '2026-12-25', label: 'Quaid-e-Azam Day' },
  ],
};

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

export function loadHolidayCalendar(): HolidayCalendarConfig {
  if (!hasStorage()) return DEFAULT_HOLIDAY_CONFIG;
  try {
    const raw = localStorage.getItem(HOLIDAY_CALENDAR_KEY);
    if (!raw) return DEFAULT_HOLIDAY_CONFIG;
    const parsed = JSON.parse(raw) as Partial<HolidayCalendarConfig>;
    return {
      skipSundays: typeof parsed.skipSundays === 'boolean' ? parsed.skipSundays : true,
      holidays: Array.isArray(parsed.holidays)
        ? parsed.holidays.filter((h) => h && typeof h.date === 'string' && h.date.length >= 10)
        : DEFAULT_HOLIDAY_CONFIG.holidays,
    };
  } catch {
    return DEFAULT_HOLIDAY_CONFIG;
  }
}

export function saveHolidayCalendar(config: HolidayCalendarConfig): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(HOLIDAY_CALENDAR_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota errors
  }
}

function addDaysUtc(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function getWeekdayUtc(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt.getUTCDay(); // 0 = Sunday
}

export function shiftDueDateToWorkingDay(
  dueIso: string,
  config: HolidayCalendarConfig
): DueDateShiftResult {
  const base = (dueIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) {
    return { originalDate: dueIso, shiftedDate: dueIso, wasShifted: false, reason: '' };
  }
  const holidayMap = new Map(config.holidays.map((h) => [h.date.slice(0, 10), h.label || 'Holiday']));
  let current = base;
  const skippedReasons: string[] = [];

  for (let i = 0; i < 30; i += 1) {
    const isSunday = config.skipSundays && getWeekdayUtc(current) === 0;
    const holidayLabel = holidayMap.get(current);
    if (!isSunday && !holidayLabel) break;
    if (holidayLabel) {
      skippedReasons.push(`${holidayLabel} (${current})`);
    } else if (isSunday) {
      skippedReasons.push(`Sunday (${current})`);
    }
    current = addDaysUtc(current, 1);
  }

  return {
    originalDate: base,
    shiftedDate: current,
    wasShifted: current !== base,
    reason: skippedReasons.length > 0 ? `Shifted past ${skippedReasons.join(', ')}` : '',
  };
}

export function computeShiftedDueDateFromIssue(
  issueIso: string,
  creditDays: number,
  config: HolidayCalendarConfig
): DueDateShiftResult {
  const rawDue = addDaysUtc(issueIso, Math.max(0, Math.floor(creditDays)));
  return shiftDueDateToWorkingDay(rawDue, config);
}

// ---------------------------------------------------------------------------
// #19 Salesman Expense vs Recovery ROI Score
// ---------------------------------------------------------------------------
export interface SalesmanRoiRow {
  salesmanId: string;
  salesmanCode: string;
  name: string;
  areaRoute: string;
  status: string;
  totalSales: number;
  totalRecovery: number;
  collectionPct: number;
  linkedExpenses: number;
  salaryCost: number;
  manualExpenseOverride: number;
  totalCost: number;
  netReturn: number;
  roiRatio: number; // Recovery / Total Cost (e.g. 12.5x)
  roiScore: number; // 0..100 composite score
  grade: 'A+' | 'A' | 'B' | 'C' | 'D';
}

export function loadSalesmanExpenseOverrides(): Record<string, number> {
  if (!hasStorage()) return {};
  try {
    const raw = localStorage.getItem(SALESMAN_EXP_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function saveSalesmanExpenseOverrides(map: Record<string, number>): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(SALESMAN_EXP_OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

function norm(v?: string | null): string {
  return (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function computeSalesmanRoiReport(params: {
  salesmen: SalesmanDocument[];
  invoices: Pick<Invoice, 'salesmanId' | 'salesmanName' | 'status' | 'totalAmount'>[];
  recoveryVouchers: Pick<RecoveryVoucher, 'salesmanId' | 'salesmanName' | 'totalAmount' | 'status'>[];
  salarySlips: Pick<MRSalarySlip, 'repName' | 'repCode' | 'netPayable' | 'basicSalary' | 'status'>[];
  expenses: Pick<Expense, 'title' | 'vendorName' | 'notes' | 'amount' | 'status'>[];
  expenseOverrides?: Record<string, number>;
}): SalesmanRoiRow[] {
  const { salesmen, invoices, recoveryVouchers, salarySlips, expenses, expenseOverrides = {} } = params;

  const rows: SalesmanRoiRow[] = salesmen.map((sm) => {
    const nameKey = norm(sm.name);
    const codeKey = norm(sm.salesmanCode);

    const totalSales = invoices
      .filter(
        (inv) =>
          inv.status !== 'void' &&
          inv.status !== 'draft' &&
          ((inv.salesmanId && inv.salesmanId === sm.id) || norm(inv.salesmanName) === nameKey)
      )
      .reduce((s, inv) => s + Math.max(0, Number(inv.totalAmount) || 0), 0);

    const totalRecovery = recoveryVouchers
      .filter(
        (rv) =>
          rv.status !== 'cancelled' &&
          ((rv.salesmanId && rv.salesmanId === sm.id) || norm(rv.salesmanName) === nameKey)
      )
      .reduce((s, rv) => s + Math.max(0, Number(rv.totalAmount) || 0), 0);

    // Also count paid invoices that might not have separate recovery vouchers if recovery is 0
    const paidInvSum = invoices
      .filter(
        (inv) =>
          inv.status === 'paid' &&
          ((inv.salesmanId && inv.salesmanId === sm.id) || norm(inv.salesmanName) === nameKey)
      )
      .reduce((s, inv) => s + Math.max(0, Number(inv.totalAmount) || 0), 0);
    const effectiveRecovery = Math.max(totalRecovery, paidInvSum);

    const salaryCost = salarySlips
      .filter(
        (sl) =>
          sl.status !== 'cancelled' &&
          (norm(sl.repName) === nameKey || (codeKey.length >= 3 && norm(sl.repCode) === codeKey))
      )
      .reduce((s, sl) => s + Math.max(0, Number(sl.netPayable ?? sl.basicSalary) || 0), 0);

    const linkedExpenses = expenses
      .filter((ex) => {
        if (ex.status === 'rejected') return false;
        const hay = norm(`${ex.title} ${ex.vendorName} ${ex.notes || ''}`);
        return (nameKey.length >= 3 && hay.includes(nameKey)) || (codeKey.length >= 4 && hay.includes(codeKey));
      })
      .reduce((s, ex) => s + Math.max(0, Number(ex.amount) || 0), 0);

    const manualExpenseOverride = Math.max(0, Number(expenseOverrides[sm.id]) || 0);
    const totalCost = Math.round((salaryCost + linkedExpenses + manualExpenseOverride) * 100) / 100;
    const collectionPct =
      totalSales > 0 ? Math.min(150, Math.round((effectiveRecovery / totalSales) * 1000) / 10) : 0;
    const netReturn = Math.round((effectiveRecovery - totalCost) * 100) / 100;
    const roiRatio = totalCost > 0 ? Math.round((effectiveRecovery / totalCost) * 100) / 100 : 0;

    // Composite ROI score (0-100): 55% collection rate + 45% cost efficiency (10x+ = full 45 pts)
    const collPts = Math.min(55, (collectionPct / 100) * 55);
    const effPts = totalCost > 0 ? Math.min(45, (roiRatio / 10) * 45) : effectiveRecovery > 0 ? 35 : 0;
    const roiScore = Math.round(Math.min(100, collPts + effPts));
    const grade: SalesmanRoiRow['grade'] =
      roiScore >= 85 ? 'A+' : roiScore >= 70 ? 'A' : roiScore >= 55 ? 'B' : roiScore >= 40 ? 'C' : 'D';

    return {
      salesmanId: sm.id,
      salesmanCode: sm.salesmanCode,
      name: sm.name,
      areaRoute: sm.areaRoute || '—',
      status: sm.status,
      totalSales: Math.round(totalSales),
      totalRecovery: Math.round(effectiveRecovery),
      collectionPct,
      linkedExpenses: Math.round(linkedExpenses),
      salaryCost: Math.round(salaryCost),
      manualExpenseOverride: Math.round(manualExpenseOverride),
      totalCost: Math.round(totalCost),
      netReturn: Math.round(netReturn),
      roiRatio,
      roiScore,
      grade,
    };
  });

  return rows.sort((a, b) => b.roiScore - a.roiScore || b.totalRecovery - a.totalRecovery);
}
