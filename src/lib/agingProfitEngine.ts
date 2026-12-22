import type {
  Customer,
  DistributionSale,
  Invoice,
  ItemNetRate,
  RecoveryVoucher,
} from '../types/erp.ts';
import { daysBetweenIso } from './salesOffersEngine.ts';

export interface PartyAgingRow {
  key: string;
  partyCode: string;
  partyName: string;
  phone: string;
  salesman: string;
  area: string;
  b0to30: number;
  b31to60: number;
  b61to90: number;
  b90plus: number;
  totalOutstanding: number;
  oldestDays: number;
  openCount: number;
}

export interface AgingSummary {
  rows: PartyAgingRow[];
  total0to30: number;
  total31to60: number;
  total61to90: number;
  total90plus: number;
  grandTotal: number;
}

export interface RouteProfitRow {
  key: string;
  label: string;
  invoicesCount: number;
  units: number;
  bonus: number;
  netSales: number;
  estimatedCogs: number;
  grossProfit: number;
  marginPct: number;
  ratedSharePct: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function computeOverdueAging(
  customers: Customer[],
  invoices: Invoice[],
  recoveryVouchers: RecoveryVoucher[],
  todayIso: string
): AgingSummary {
  const custById = new Map<string, Customer>();
  const custByName = new Map<string, Customer>();
  for (const c of customers) {
    custById.set(c.id, c);
    const n = (c.company || c.name || '').trim().toLowerCase();
    if (n) custByName.set(n, c);
  }

  // Sum paid recovery per invoice key or invoice number (skip cancelled vouchers)
  const paidByInvoiceKey = new Map<string, number>();
  for (const v of recoveryVouchers) {
    if (v.status === 'cancelled') continue;
    if (Array.isArray(v.allocations)) {
      for (const al of v.allocations) {
        const amt = Math.max(0, Number(al.allocatedAmount) || 0);
        if (amt <= 0) continue;
        if (al.invoiceKey) {
          paidByInvoiceKey.set(al.invoiceKey, (paidByInvoiceKey.get(al.invoiceKey) || 0) + amt);
        }
        if (al.invoiceNo && al.invoiceNo !== al.invoiceKey) {
          const noKey = al.invoiceNo.trim().toUpperCase();
          paidByInvoiceKey.set(noKey, (paidByInvoiceKey.get(noKey) || 0) + amt);
        }
      }
    }
  }

  const map = new Map<string, PartyAgingRow>();

  for (const inv of invoices) {
    if (inv.status === 'void' || inv.status === 'paid' || inv.status === 'draft') continue;
    const paid =
      paidByInvoiceKey.get(inv.id) ||
      paidByInvoiceKey.get((inv.invoiceNumber || '').trim().toUpperCase()) ||
      0;
    const due = Math.max(0, (Number(inv.totalAmount) || 0) - paid);
    if (due <= 0.01) continue;

    const refDate = (inv.dueDate || inv.issueDate || todayIso).slice(0, 10);
    const ageDays = Math.max(0, daysBetweenIso(refDate, todayIso));
    const cust =
      custById.get(inv.customerId) ||
      custByName.get((inv.customerName || '').trim().toLowerCase());
    const key = inv.customerId || (inv.customerName || '').trim().toLowerCase();
    if (!key) continue;

    const row = map.get(key) || {
      key,
      partyCode: inv.partyCode || cust?.custCode || '',
      partyName: inv.customerName || cust?.company || cust?.name || 'Unnamed Party',
      phone: cust?.phone || '',
      salesman: inv.salesmanName || inv.bookerName || 'Unassigned',
      area: inv.partyAddress || cust?.address || '',
      b0to30: 0,
      b31to60: 0,
      b61to90: 0,
      b90plus: 0,
      totalOutstanding: 0,
      oldestDays: 0,
      openCount: 0,
    };

    if (ageDays <= 30) row.b0to30 += due;
    else if (ageDays <= 60) row.b31to60 += due;
    else if (ageDays <= 90) row.b61to90 += due;
    else row.b90plus += due;

    row.totalOutstanding += due;
    row.oldestDays = Math.max(row.oldestDays, ageDays);
    row.openCount += 1;
    map.set(key, row);
  }

  // Include customer master positive balance if not already represented by open invoices
  for (const c of customers) {
    const bal = Math.max(0, Number(c.balance) || 0);
    if (bal <= 0.01) continue;
    if (map.has(c.id)) continue;
    map.set(c.id, {
      key: c.id,
      partyCode: c.custCode || '',
      partyName: c.company || c.name,
      phone: c.phone || '',
      salesman: 'Master Balance',
      area: c.address || '',
      b0to30: bal,
      b31to60: 0,
      b61to90: 0,
      b90plus: 0,
      totalOutstanding: bal,
      oldestDays: 0,
      openCount: 0,
    });
  }

  const rows = Array.from(map.values())
    .map((r) => ({
      ...r,
      b0to30: r2(r.b0to30),
      b31to60: r2(r.b31to60),
      b61to90: r2(r.b61to90),
      b90plus: r2(r.b90plus),
      totalOutstanding: r2(r.totalOutstanding),
    }))
    .sort((a, b) => b.b90plus - a.b90plus || b.totalOutstanding - a.totalOutstanding);

  return {
    rows,
    total0to30: r2(rows.reduce((s, r) => s + r.b0to30, 0)),
    total31to60: r2(rows.reduce((s, r) => s + r.b31to60, 0)),
    total61to90: r2(rows.reduce((s, r) => s + r.b61to90, 0)),
    total90plus: r2(rows.reduce((s, r) => s + r.b90plus, 0)),
    grandTotal: r2(rows.reduce((s, r) => s + r.totalOutstanding, 0)),
  };
}

export function computeRouteProfitability(
  distributionSales: DistributionSale[],
  itemRates: ItemNetRate[],
  groupBy: 'area' | 'booker' | 'company'
): RouteProfitRow[] {
  const rateMap = new Map<string, number>();
  for (const ir of itemRates) {
    if (ir.prodCode && ir.netCostRate > 0) {
      rateMap.set(ir.prodCode.trim().toUpperCase(), ir.netCostRate);
    }
  }

  interface Acc {
    label: string;
    invSet: Set<string>;
    units: number;
    bonus: number;
    netSales: number;
    ratedSales: number;
    ratedCogs: number;
  }

  const map = new Map<string, Acc>();
  for (const s of distributionSales) {
    const label =
      groupBy === 'area'
        ? (s.custAdd1 || 'Unspecified Area').trim()
        : groupBy === 'booker'
          ? (s.bookerName || s.bookerCode || 'Unassigned').trim()
          : (s.company || 'GENERAL').trim();
    const key = label.toUpperCase();
    const acc = map.get(key) || {
      label,
      invSet: new Set<string>(),
      units: 0,
      bonus: 0,
      netSales: 0,
      ratedSales: 0,
      ratedCogs: 0,
    };
    if (s.invoiceNo) acc.invSet.add(s.invoiceNo);
    const u = Math.max(0, Number(s.unit) || 0);
    const b = Math.max(0, Number(s.bonus) || 0);
    const nv = Number(s.netValue) || 0;
    acc.units += u;
    acc.bonus += b;
    acc.netSales += nv;
    const rate = rateMap.get((s.prodCode || '').trim().toUpperCase());
    if (rate && rate > 0) {
      acc.ratedSales += nv;
      acc.ratedCogs += (u + b) * rate;
    }
    map.set(key, acc);
  }

  return Array.from(map.entries())
    .map(([key, acc]) => {
      const grossProfit = acc.ratedSales - acc.ratedCogs;
      const marginPct = acc.ratedSales > 0 ? (grossProfit / acc.ratedSales) * 100 : 0;
      const ratedSharePct = acc.netSales > 0 ? (acc.ratedSales / acc.netSales) * 100 : 0;
      return {
        key,
        label: acc.label,
        invoicesCount: acc.invSet.size,
        units: acc.units,
        bonus: acc.bonus,
        netSales: r2(acc.netSales),
        estimatedCogs: r2(acc.ratedCogs),
        grossProfit: r2(grossProfit),
        marginPct: r2(marginPct),
        ratedSharePct: r2(ratedSharePct),
      };
    })
    .sort((a, b) => b.netSales - a.netSales);
}

export function buildOverdueWhatsAppMessage(row: PartyAgingRow, companyName: string): string {
  const parts = [
    `Assalam-o-Alaikum ${row.partyName},`,
    `Payment reminder from ${companyName}.`,
    `Total Pending Balance: PKR ${row.totalOutstanding.toLocaleString()}`,
  ];
  if (row.b90plus > 0) parts.push(`90+ Days Overdue: PKR ${row.b90plus.toLocaleString()}`);
  else if (row.b61to90 > 0) parts.push(`61-90 Days Overdue: PKR ${row.b61to90.toLocaleString()}`);
  else if (row.b31to60 > 0) parts.push(`31-60 Days Overdue: PKR ${row.b31to60.toLocaleString()}`);
  parts.push('Please arrange payment at your earliest convenience. Thank you.');
  return parts.join('\n');
}
