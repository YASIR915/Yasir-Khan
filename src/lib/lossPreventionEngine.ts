import type {
  Customer,
  DistributionSale,
  Invoice,
  ItemNetRate,
  SalesmanDocument,
  SalesRep,
  StockBatch,
} from '../types/erp';
import {
  computeOutstandingMaps,
  getEffectiveClosingDayInMonth,
  normalizePolicyKey,
  type CreditPolicyConfig,
} from './creditPolicyEngine.ts';
import { escapeHtml, stripHeaderCrlf } from './autoMailEngine.ts';

// ---------------------------------------------------------------------------
// #1 Closing Day Auto Recovery Reminder Builder
// ---------------------------------------------------------------------------
export type ClosingUrgency = 'overdue' | 'due_today' | 'due_soon' | 'upcoming';

export interface RecoveryReminderItem {
  id: string;
  entityType: 'party' | 'salesman' | 'med_rep';
  name: string;
  code?: string;
  phone?: string;
  email?: string;
  unpaidAmount: number;
  creditLimit: number;
  closingDay: number;
  daysUntilClosing: number;
  urgency: ClosingUrgency;
  clearedForMonth: boolean;
  whatsappText: string;
  emailSubject: string;
}

export function computeDaysUntilClosingDay(refDateIso: string, closingDay: number): number {
  const clean = (refDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const parts = clean.split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const month = parts[1] || new Date().getMonth() + 1;
  const day = parts[2] || new Date().getDate();
  const effDay = getEffectiveClosingDayInMonth(`${year}-${String(month).padStart(2, '0')}-01`, closingDay);
  return effDay - day; // >0 upcoming, 0 today, <0 overdue
}

export function classifyClosingUrgency(daysUntilClosing: number): ClosingUrgency {
  if (daysUntilClosing < 0) return 'overdue';
  if (daysUntilClosing === 0) return 'due_today';
  if (daysUntilClosing <= 3) return 'due_soon';
  return 'upcoming';
}

export function buildRecoveryReminders(params: {
  companyName: string;
  refDateIso: string;
  policy: CreditPolicyConfig;
  customers: Customer[];
  salesmen: SalesmanDocument[];
  salesReps: SalesRep[];
  invoices: Invoice[];
  remindWindowDays?: number;
  includeAllUnpaid?: boolean;
}): RecoveryReminderItem[] {
  const {
    companyName,
    refDateIso,
    policy,
    customers,
    salesmen,
    salesReps,
    invoices,
    remindWindowDays = 3,
    includeAllUnpaid = false,
  } = params;

  const cleanDate = (refDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const currentMonthKey = cleanDate.slice(0, 7);
  const maps = computeOutstandingMaps(invoices);
  const items: RecoveryReminderItem[] = [];

  const findRule = (
    list: CreditPolicyConfig['partyLimits'],
    ...keys: Array<string | undefined | null>
  ) => {
    const norms = keys.map(normalizePolicyKey).filter(Boolean);
    return list.find((r) => {
      const rk = normalizePolicyKey(r.key);
      const rn = normalizePolicyKey(r.name);
      const rc = normalizePolicyKey(r.code);
      return norms.some((k) => k === rk || k === rn || (rc && k === rc));
    });
  };

  const makeText = (
    entityLabel: string,
    name: string,
    amount: number,
    closingDay: number,
    daysUntil: number
  ): string => {
    const amtStr = `PKR ${Math.round(amount).toLocaleString('en-PK')}`;
    const timing =
      daysUntil < 0
        ? `Closing Day (${closingDay} tareekh) ${Math.abs(daysUntil)} din pehlay guzar chuki hai.`
        : daysUntil === 0
        ? `Aaj Closing Day (${closingDay} tareekh) hai.`
        : `Closing Day (${closingDay} tareekh) mein sirf ${daysUntil} din baqi hain.`;
    return [
      `Assalam-o-Alaikum ${name},`,
      `${companyName} ki taraf se payment reminder:`,
      `Aap ka (${entityLabel}) pending ledger balance ${amtStr} hai.`,
      `${timing}`,
      `Baraye meherbani ledger clear karwa dein taake Normal Invoice service jaari rahe. Shukriya!`,
    ].join('\n');
  };

  // Parties
  for (const c of customers) {
    const display = c.company || c.name;
    const rule = findRule(policy.partyLimits, c.id, c.custCode, display, c.name);
    const invDue = Math.max(
      maps.byParty.get(normalizePolicyKey(c.id)) || 0,
      maps.byParty.get(normalizePolicyKey(display)) || 0
    );
    const unpaid = Math.max(Number(c.balance) || 0, invDue);
    if (unpaid <= 0) continue;
    const closingDay = rule?.closingDay || policy.globalClosingDay || 0;
    if (!closingDay && !includeAllUnpaid) continue;
    const effectiveClosing = closingDay || 30;
    const daysUntil = computeDaysUntilClosingDay(cleanDate, effectiveClosing);
    const cleared = rule?.clearedMonthKey === currentMonthKey;
    if (!includeAllUnpaid && (cleared || daysUntil > remindWindowDays)) continue;
    items.push({
      id: `party_${c.id}`,
      entityType: 'party',
      name: display,
      code: c.custCode,
      phone: c.phone,
      email: c.email,
      unpaidAmount: unpaid,
      creditLimit: rule?.creditLimit || Number(c.creditLimit) || 0,
      closingDay: effectiveClosing,
      daysUntilClosing: daysUntil,
      urgency: classifyClosingUrgency(daysUntil),
      clearedForMonth: cleared,
      whatsappText: makeText('Party', display, unpaid, effectiveClosing, daysUntil),
      emailSubject: stripHeaderCrlf(`${companyName} — Closing Day Payment Reminder (${display})`),
    });
  }

  // Salesmen
  for (const sm of salesmen) {
    const rule = findRule(policy.salesmanLimits, sm.salesmanCode, sm.name, sm.id);
    const unpaid = Math.max(
      maps.bySalesman.get(normalizePolicyKey(sm.name)) || 0,
      maps.bySalesman.get(normalizePolicyKey(sm.salesmanCode)) || 0
    );
    if (unpaid <= 0) continue;
    const closingDay = rule?.closingDay || policy.globalClosingDay || 0;
    if (!closingDay && !includeAllUnpaid) continue;
    const effectiveClosing = closingDay || 30;
    const daysUntil = computeDaysUntilClosingDay(cleanDate, effectiveClosing);
    const cleared = rule?.clearedMonthKey === currentMonthKey;
    if (!includeAllUnpaid && (cleared || daysUntil > remindWindowDays)) continue;
    items.push({
      id: `salesman_${sm.id}`,
      entityType: 'salesman',
      name: sm.name,
      code: sm.salesmanCode,
      phone: sm.mobile,
      unpaidAmount: unpaid,
      creditLimit: rule?.creditLimit || 0,
      closingDay: effectiveClosing,
      daysUntilClosing: daysUntil,
      urgency: classifyClosingUrgency(daysUntil),
      clearedForMonth: cleared,
      whatsappText: makeText('Salesman', sm.name, unpaid, effectiveClosing, daysUntil),
      emailSubject: stripHeaderCrlf(`${companyName} — Salesman Recovery Reminder (${sm.name})`),
    });
  }

  // Med.Reps
  for (const rep of salesReps) {
    const rule = findRule(policy.medRepLimits, rep.repCode, rep.repName, rep.id);
    const unpaid = maps.byMedRep.get(normalizePolicyKey(rep.repName)) || 0;
    if (unpaid <= 0) continue;
    const closingDay = rule?.closingDay || policy.globalClosingDay || 0;
    if (!closingDay && !includeAllUnpaid) continue;
    const effectiveClosing = closingDay || 30;
    const daysUntil = computeDaysUntilClosingDay(cleanDate, effectiveClosing);
    const cleared = rule?.clearedMonthKey === currentMonthKey;
    if (!includeAllUnpaid && (cleared || daysUntil > remindWindowDays)) continue;
    items.push({
      id: `medrep_${rep.id}`,
      entityType: 'med_rep',
      name: rep.repName,
      code: rep.repCode,
      phone: rep.phone,
      email: rep.email,
      unpaidAmount: unpaid,
      creditLimit: rule?.creditLimit || 0,
      closingDay: effectiveClosing,
      daysUntilClosing: daysUntil,
      urgency: classifyClosingUrgency(daysUntil),
      clearedForMonth: cleared,
      whatsappText: makeText('Med.Rep', rep.repName, unpaid, effectiveClosing, daysUntil),
      emailSubject: stripHeaderCrlf(`${companyName} — Med.Rep Settlement Reminder (${rep.repName})`),
    });
  }

  const rank: Record<ClosingUrgency, number> = {
    overdue: 0,
    due_today: 1,
    due_soon: 2,
    upcoming: 3,
  };
  return items.sort(
    (a, b) => rank[a.urgency] - rank[b.urgency] || b.unpaidAmount - a.unpaidAmount
  );
}

// ---------------------------------------------------------------------------
// #3 Near-Expiry Company Return Claim Letter Generator
// ---------------------------------------------------------------------------
export interface NearExpiryBatchRow {
  batchId: string;
  company: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  expiryDate: string;
  daysLeft: number;
  isExpired: boolean;
  qty: number;
  bonus: number;
  rate: number;
  claimValue: number;
}

export interface CompanyExpiryClaimGroup {
  company: string;
  batchCount: number;
  totalQty: number;
  totalBonus: number;
  totalClaimValue: number;
  expiredValue: number;
  rows: NearExpiryBatchRow[];
  letterSubject: string;
  letterText: string;
  letterHtml: string;
  csvFileName: string;
  csvText: string;
}

function escapeCsvCell(val: string | number): string {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCompanyExpiryClaims(params: {
  companyName: string;
  refDateIso: string;
  thresholdDays: number;
  stockBatches: StockBatch[];
  itemRates?: ItemNetRate[];
  companyFilter?: string;
}): CompanyExpiryClaimGroup[] {
  const {
    companyName,
    refDateIso,
    thresholdDays,
    stockBatches,
    itemRates = [],
    companyFilter = 'ALL',
  } = params;

  const cleanDate = (refDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const todayMs = new Date(`${cleanDate}T00:00:00Z`).getTime();
  const normFilter = companyFilter.trim().toUpperCase();

  const costMap = new Map<string, number>();
  for (const ir of itemRates) {
    if (ir.prodCode) {
      costMap.set(ir.prodCode.trim().toLowerCase(), Number(ir.tpRate) || Number(ir.netCostRate) || 0);
    }
  }

  const byCompany = new Map<string, NearExpiryBatchRow[]>();

  for (const b of stockBatches) {
    const qty = Math.max(0, Number(b.closingUnits) || 0);
    const bonus = Math.max(0, Number(b.closingBonus) || 0);
    if (qty + bonus <= 0 || !b.expiryDate) continue;
    const comp = (b.company || 'UNASSIGNED').trim().toUpperCase();
    if (normFilter !== 'ALL' && comp !== normFilter) continue;

    const exp = b.expiryDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) continue;
    const daysLeft = Math.floor((new Date(`${exp}T00:00:00Z`).getTime() - todayMs) / 86400000);
    if (daysLeft > thresholdDays) continue;

    const rate =
      Number(b.tp) ||
      Number(b.batchPrice) ||
      costMap.get((b.prodCode || '').trim().toLowerCase()) ||
      0;
    const claimValue = Math.round(qty * rate * 100) / 100;

    const list = byCompany.get(comp) || [];
    list.push({
      batchId: b.id,
      company: comp,
      prodCode: b.prodCode,
      prodName: b.prodName || b.prodCode,
      batchCode: b.batchCode,
      expiryDate: exp,
      daysLeft,
      isExpired: daysLeft < 0,
      qty,
      bonus,
      rate,
      claimValue,
    });
    byCompany.set(comp, list);
  }

  const groups: CompanyExpiryClaimGroup[] = [];
  for (const [company, rows] of byCompany.entries()) {
    rows.sort((a, b) => a.daysLeft - b.daysLeft);
    const totalQty = rows.reduce((s, r) => s + r.qty, 0);
    const totalBonus = rows.reduce((s, r) => s + r.bonus, 0);
    const totalClaimValue = Math.round(rows.reduce((s, r) => s + r.claimValue, 0));
    const expiredValue = Math.round(
      rows.filter((r) => r.isExpired).reduce((s, r) => s + r.claimValue, 0)
    );
    const letterSubject = stripHeaderCrlf(
      `${companyName} — Near-Expiry / Expired Stock Return Claim (${company} · ${cleanDate})`
    );
    const letterText = [
      `Date: ${cleanDate}`,
      `To: Claims & Distribution Manager, ${company}`,
      `From: ${companyName}`,
      ``,
      `Subject: Request for Near-Expiry / Expired Stock Return Claim`,
      ``,
      `Assalam-o-Alaikum / Dear Sir,`,
      `Please arrange pickup/credit note for the following ${rows.length} batch(es) expiring within ${thresholdDays} days (or already expired).`,
      `Total Qty: ${totalQty} (+ ${totalBonus} bonus) | Estimated Claim Value: PKR ${totalClaimValue.toLocaleString('en-PK')}`,
      ``,
      ...rows.slice(0, 25).map(
        (r) =>
          `- ${r.prodName} | Batch: ${r.batchCode} | Exp: ${r.expiryDate} (${r.isExpired ? 'EXPIRED' : `${r.daysLeft}d`}) | Qty: ${r.qty} | Val: PKR ${Math.round(r.claimValue).toLocaleString('en-PK')}`
      ),
      rows.length > 25 ? `... (+${rows.length - 25} more batches in attached CSV)` : '',
      ``,
      `Regards,`,
      companyName,
    ]
      .filter((l) => l !== '')
      .join('\n');

    const trHtml = rows
      .map(
        (r) =>
          `<tr>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;">${escapeHtml(r.prodCode)}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;">${escapeHtml(r.prodName)}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;">${escapeHtml(r.batchCode)}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;">${escapeHtml(r.expiryDate)}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;color:${r.isExpired ? '#b91c1c' : '#b45309'};font-weight:bold;">${r.isExpired ? `EXPIRED (${Math.abs(r.daysLeft)}d)` : `${r.daysLeft} days`}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;text-align:right;">${r.qty}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;text-align:right;">${r.bonus}</td>
            <td style="padding:6px 8px;border:1px solid #cbd5e1;font-size:12px;text-align:right;">${Math.round(r.claimValue).toLocaleString('en-PK')}</td>
          </tr>`
      )
      .join('');

    const letterHtml = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:900px;margin:0 auto;color:#0f172a;">
        <div style="background:#9a3412;color:#fff;padding:16px 20px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;font-size:18px;">${escapeHtml(companyName)}</h2>
          <p style="margin:4px 0 0;font-size:13px;">Near-Expiry / Expired Stock Return Claim Letter · ${escapeHtml(company)}</p>
        </div>
        <div style="border:1px solid #e2e8f0;border-top:none;padding:16px 20px;border-radius:0 0 8px 8px;">
          <p style="font-size:13px;margin:0 0 8px;"><strong>Date:</strong> ${escapeHtml(cleanDate)} &nbsp;|&nbsp; <strong>To:</strong> ${escapeHtml(company)}</p>
          <p style="font-size:12px;color:#334155;margin:0 0 12px;">Please arrange stock return pickup / credit note for the following ${rows.length} batch(es) expiring within ${thresholdDays} days. Total Claim Value: <strong>PKR ${totalClaimValue.toLocaleString('en-PK')}</strong>.</p>
          <table style="border-collapse:collapse;width:100%;">
            <thead>
              <tr style="background:#0f172a;color:#fff;">
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:left;">Code</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:left;">Product</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:left;">Batch</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:left;">Expiry</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:left;">Status</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:right;">Qty</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:right;">Bonus</th>
                <th style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;text-align:right;">Claim Value</th>
              </tr>
            </thead>
            <tbody>${trHtml}</tbody>
          </table>
          <p style="margin:14px 0 0;font-size:11px;color:#64748b;">Prepared by ${escapeHtml(companyName)} ERP Loss-Prevention Hub.</p>
        </div>
      </div>
    `.trim();

    const csvFileName = `ExpiryClaim_${company.replace(/[^a-zA-Z0-9._-]+/g, '_')}_${cleanDate}.csv`;
    const csvLines = [
      ['Company', 'Code', 'Product', 'Batch', 'Expiry', 'Days Left', 'Qty', 'Bonus', 'Rate', 'Claim Value']
        .map(escapeCsvCell)
        .join(','),
      ...rows.map((r) =>
        [
          r.company,
          r.prodCode,
          r.prodName,
          r.batchCode,
          r.expiryDate,
          r.isExpired ? `EXPIRED(${Math.abs(r.daysLeft)}d)` : r.daysLeft,
          r.qty,
          r.bonus,
          r.rate,
          Math.round(r.claimValue),
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    groups.push({
      company,
      batchCount: rows.length,
      totalQty,
      totalBonus,
      totalClaimValue,
      expiredValue,
      rows,
      letterSubject,
      letterText,
      letterHtml,
      csvFileName,
      csvText: csvLines.join('\n'),
    });
  }

  return groups.sort((a, b) => b.totalClaimValue - a.totalClaimValue);
}

// ---------------------------------------------------------------------------
// #4 Dead & Slow-Moving Stock Alert Analyzer
// ---------------------------------------------------------------------------
export type StockVelocityStatus = 'dead' | 'slow_moving' | 'healthy';

export interface DeadStockItem {
  key: string;
  company: string;
  prodCode: string;
  prodName: string;
  closingQty: number;
  closingBonus: number;
  unitValue: number;
  capitalTiedUp: number;
  unitsSoldInWindow: number;
  lastSaleDate: string | null;
  daysSinceLastSale: number | null;
  estimatedDaysCover: number | null;
  status: StockVelocityStatus;
  suggestedAction: string;
}

export function analyzeDeadAndSlowStock(params: {
  refDateIso: string;
  noSaleDaysThreshold: number;
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  itemRates?: ItemNetRate[];
  companyFilter?: string;
}): DeadStockItem[] {
  const {
    refDateIso,
    noSaleDaysThreshold,
    stockBatches,
    distributionSales,
    itemRates = [],
    companyFilter = 'ALL',
  } = params;

  const cleanDate = (refDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const todayMs = new Date(`${cleanDate}T00:00:00Z`).getTime();
  const windowStartMs = todayMs - Math.max(1, noSaleDaysThreshold) * 86400000;
  const normFilter = companyFilter.trim().toUpperCase();

  const costMap = new Map<string, number>();
  for (const ir of itemRates) {
    if (ir.prodCode) {
      costMap.set(ir.prodCode.trim().toLowerCase(), Number(ir.netCostRate) || Number(ir.tpRate) || 0);
    }
  }

  // Aggregate stock by product code
  const stockMap = new Map<
    string,
    { company: string; prodCode: string; prodName: string; qty: number; bonus: number; value: number }
  >();
  for (const b of stockBatches) {
    const qty = Math.max(0, Number(b.closingUnits) || 0);
    const bonus = Math.max(0, Number(b.closingBonus) || 0);
    if (qty + bonus <= 0) continue;
    const comp = (b.company || 'UNASSIGNED').trim().toUpperCase();
    if (normFilter !== 'ALL' && comp !== normFilter) continue;
    const code = (b.prodCode || '').trim();
    if (!code) continue;
    const key = code.toLowerCase();
    const rate = Number(b.batchPrice) || Number(b.tp) || costMap.get(key) || 0;
    const prev = stockMap.get(key) || {
      company: comp,
      prodCode: code,
      prodName: b.prodName || code,
      qty: 0,
      bonus: 0,
      value: 0,
    };
    prev.qty += qty;
    prev.bonus += bonus;
    prev.value += qty * rate;
    stockMap.set(key, prev);
  }

  // Aggregate sales history by product code
  const saleMap = new Map<string, { lastDate: string; soldInWindow: number }>();
  for (const s of distributionSales) {
    const code = (s.prodCode || '').trim().toLowerCase();
    if (!code) continue;
    const dStr = (s.isoDate || s.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dStr)) continue;
    const ms = new Date(`${dStr}T00:00:00Z`).getTime();
    const prev = saleMap.get(code) || { lastDate: '', soldInWindow: 0 };
    if (!prev.lastDate || dStr > prev.lastDate) prev.lastDate = dStr;
    if (ms >= windowStartMs && ms <= todayMs) {
      prev.soldInWindow += Math.max(0, Number(s.unit) || 0);
    }
    saleMap.set(code, prev);
  }

  const results: DeadStockItem[] = [];
  for (const [key, st] of stockMap.entries()) {
    const sales = saleMap.get(key);
    const lastSaleDate = sales?.lastDate || null;
    const daysSinceLastSale = lastSaleDate
      ? Math.max(0, Math.floor((todayMs - new Date(`${lastSaleDate}T00:00:00Z`).getTime()) / 86400000))
      : null;
    const soldInWindow = sales?.soldInWindow || 0;
    const dailyRate = soldInWindow > 0 ? soldInWindow / Math.max(1, noSaleDaysThreshold) : 0;
    const estimatedDaysCover = dailyRate > 0 ? Math.round(st.qty / dailyRate) : null;
    const unitValue = st.qty > 0 ? Math.round((st.value / st.qty) * 100) / 100 : 0;

    let status: StockVelocityStatus = 'healthy';
    let suggestedAction = 'Normal movement — monitor regularly';
    if (soldInWindow === 0) {
      status = 'dead';
      suggestedAction = 'Launch Bonus/Special Discount offer or request Company Return';
    } else if (estimatedDaysCover !== null && estimatedDaysCover > 120) {
      status = 'slow_moving';
      suggestedAction = 'Push via Med.Rep target or short-term scheme to free cash';
    }

    if (status === 'healthy') continue;

    results.push({
      key,
      company: st.company,
      prodCode: st.prodCode,
      prodName: st.prodName,
      closingQty: st.qty,
      closingBonus: st.bonus,
      unitValue,
      capitalTiedUp: Math.round(st.value),
      unitsSoldInWindow: soldInWindow,
      lastSaleDate,
      daysSinceLastSale,
      estimatedDaysCover,
      status,
      suggestedAction,
    });
  }

  return results.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'dead' ? -1 : 1;
    return b.capitalTiedUp - a.capitalTiedUp;
  });
}
