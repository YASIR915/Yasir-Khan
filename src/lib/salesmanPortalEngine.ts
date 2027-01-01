import type {
  BookerOrder,
  Customer,
  DistributionSale,
  PartyLedgerNote,
  PharmaReturn,
  RecoveryVoucher,
  SalesRep,
  SalesmanDocument,
} from '../types/erp';

export function normalizeAreaToken(raw?: string | null): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalSalesmanKey(raw?: string | null): string {
  let s = (raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return '';
  s = s.replace(/^\d+\s*[-_.]?\s*/, '');
  if (s === 'gu taj' || s === 'gultaj') s = 'gul taj';
  if (s === 'ateq' || s === 'ateeq' || s === 'atiq') s = 'ateeq';
  if (s === 'jahangir' || s === 'jahangir khan' || s === 'jehangir' || s === 'jehangir khan') {
    s = 'jahangir';
  }
  return s;
}

export function parseAreaList(raw?: string | string[] | null): string[] {
  const parts = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,/|;]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const clean = normalizeAreaToken(part);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function matchesAssignedAreas(
  candidateText: string | undefined | null,
  assignedAreas: string[]
): boolean {
  if (!assignedAreas || assignedAreas.length === 0) return false;
  const hay = normalizeAreaToken(candidateText);
  if (!hay) return false;
  return assignedAreas.some((rawArea) => {
    const area = normalizeAreaToken(rawArea);
    if (!area) return false;
    if (hay === area) return true;
    // Word-boundary-safe substring match so "THALL" matches "THALL BAZAAR" or "MAIN THALL"
    const hayPadded = ` ${hay} `;
    const areaPadded = ` ${area} `;
    return hayPadded.includes(areaPadded) || hay.includes(area);
  });
}

export function extractAreaLabel(
  custAdd2?: string,
  custAdd1?: string,
  assignedAreas?: string[]
): string {
  const combined = `${custAdd2 || ''} ${custAdd1 || ''}`.trim();
  if (assignedAreas && assignedAreas.length > 0) {
    const matched = assignedAreas.find((a) => matchesAssignedAreas(combined, [a]));
    if (matched) return normalizeAreaToken(matched);
  }
  const clean2 = normalizeAreaToken(custAdd2);
  if (clean2) return clean2;
  const clean1 = normalizeAreaToken(custAdd1);
  if (clean1) {
    const tokens = clean1.split(' ');
    return tokens[tokens.length - 1] || clean1;
  }
  return 'UNASSIGNED';
}

export function getMonthKeys(todayIso: string = new Date().toISOString().slice(0, 10)): {
  currentMonthKey: string;
  lastMonthKey: string;
} {
  const clean = (todayIso || '').slice(0, 10);
  const parts = clean.split('-').map((n) => Number.parseInt(n, 10));
  const year = Number.isFinite(parts[0]) && parts[0] > 2000 ? parts[0] : new Date().getFullYear();
  const month = Number.isFinite(parts[1]) && parts[1] >= 1 && parts[1] <= 12 ? parts[1] : new Date().getMonth() + 1;

  const currentMonthKey = `${year}-${String(month).padStart(2, '0')}`;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const lastMonthKey = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  return { currentMonthKey, lastMonthKey };
}

export function collectAvailableAreas(
  customers: Array<Pick<Customer, 'address'>>,
  distributionSales: Array<Pick<DistributionSale, 'custAdd1' | 'custAdd2'>>,
  salesReps: Array<Pick<SalesRep, 'areas'>> = [],
  salesmen: Array<Pick<SalesmanDocument, 'areaRoute'>> = []
): string[] {
  const set = new Set<string>();
  const add = (raw?: string | null) => {
    for (const token of parseAreaList(raw)) {
      if (token.length >= 2 && token.length <= 40) set.add(token);
    }
  };
  salesReps.forEach((r) => (r.areas || []).forEach(add));
  salesmen.forEach((s) => add(s.areaRoute));
  distributionSales.forEach((s) => {
    const a2 = normalizeAreaToken(s.custAdd2);
    if (a2 && a2.length >= 2 && a2.length <= 32) set.add(a2);
  });
  customers.forEach((c) => {
    const addr = (c.address || '').trim();
    if (!addr) return;
    const segments = addr.split(/[,/|]+/).map((p) => normalizeAreaToken(p)).filter(Boolean);
    const tail = segments[segments.length - 1];
    if (tail && tail.length >= 2 && tail.length <= 32) set.add(tail);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export interface SalesmanPartyBalanceRow {
  custKey: string;
  custCode: string;
  custName: string;
  area: string;
  address: string;
  phone: string;
  thisMonthSales: number;
  lastMonthSales: number;
  thisMonthRecovery: number;
  lastMonthRecovery: number;
  totalSales: number;
  totalRecovery: number;
  totalDebitNotes: number;
  totalCreditNotes: number;
  outstandingBalance: number;
  lastSaleDate: string;
  lastRecoveryDate: string;
}

export interface SalesmanAreaBreakdownRow {
  area: string;
  partyCount: number;
  thisMonthSales: number;
  lastMonthSales: number;
  thisMonthRecovery: number;
  lastMonthRecovery: number;
  outstandingBalance: number;
}

export interface SalesmanPortalSummary {
  thisMonthSales: number;
  lastMonthSales: number;
  salesChangePct: number;
  thisMonthRecovery: number;
  lastMonthRecovery: number;
  recoveryChangePct: number;
  totalOutstandingBalance: number;
  partyCount: number;
  areaCount: number;
}

export interface SalesmanAreaSnapshot {
  assignedAreas: string[];
  currentMonthKey: string;
  lastMonthKey: string;
  summary: SalesmanPortalSummary;
  areaBreakdown: SalesmanAreaBreakdownRow[];
  partyBalances: SalesmanPartyBalanceRow[];
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function pctChange(curr: number, prev: number): number {
  if (prev <= 0) return curr > 0 ? 100 : 0;
  return round2(((curr - prev) / prev) * 100);
}

function makePartyKey(code?: string, name?: string): string {
  const c = (code || '').trim().toUpperCase();
  if (c) return `CODE:${c}`;
  return `NAME:${(name || '').trim().toUpperCase().replace(/\s+/g, ' ')}`;
}

function isoMonthOf(dateStr?: string): string {
  if (!dateStr) return '';
  return dateStr.trim().slice(0, 7);
}

export function computeSalesmanAreaSnapshot(input: {
  assignedAreas: string[];
  customers: Customer[];
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  currentMonthKey?: string;
  lastMonthKey?: string;
}): SalesmanAreaSnapshot {
  const { currentMonthKey, lastMonthKey } =
    input.currentMonthKey && input.lastMonthKey
      ? { currentMonthKey: input.currentMonthKey, lastMonthKey: input.lastMonthKey }
      : getMonthKeys();

  const areas = parseAreaList(input.assignedAreas);
  if (areas.length === 0) {
    return {
      assignedAreas: [],
      currentMonthKey,
      lastMonthKey,
      summary: {
        thisMonthSales: 0,
        lastMonthSales: 0,
        salesChangePct: 0,
        thisMonthRecovery: 0,
        lastMonthRecovery: 0,
        recoveryChangePct: 0,
        totalOutstandingBalance: 0,
        partyCount: 0,
        areaCount: 0,
      },
      areaBreakdown: [],
      partyBalances: [],
    };
  }

  const partyMap = new Map<string, SalesmanPartyBalanceRow>();
  const codeToKey = new Map<string, string>();
  const nameToKey = new Map<string, string>();

  const ensureParty = (info: {
    custCode?: string;
    custName?: string;
    area: string;
    address?: string;
    phone?: string;
  }): SalesmanPartyBalanceRow => {
    const cleanCode = (info.custCode || '').trim().toUpperCase();
    const cleanName = (info.custName || '').trim();
    const existingKey =
      (cleanCode && codeToKey.get(cleanCode)) ||
      (cleanName && nameToKey.get(cleanName.toUpperCase())) ||
      makePartyKey(cleanCode, cleanName);

    let row = partyMap.get(existingKey);
    if (!row) {
      row = {
        custKey: existingKey,
        custCode: cleanCode,
        custName: cleanName || cleanCode || 'Unknown Party',
        area: info.area,
        address: (info.address || '').trim(),
        phone: (info.phone || '').trim(),
        thisMonthSales: 0,
        lastMonthSales: 0,
        thisMonthRecovery: 0,
        lastMonthRecovery: 0,
        totalSales: 0,
        totalRecovery: 0,
        totalDebitNotes: 0,
        totalCreditNotes: 0,
        outstandingBalance: 0,
        lastSaleDate: '',
        lastRecoveryDate: '',
      };
      partyMap.set(existingKey, row);
    } else {
      if (!row.custCode && cleanCode) row.custCode = cleanCode;
      if (!row.address && info.address) row.address = info.address.trim();
      if (!row.phone && info.phone) row.phone = info.phone.trim();
      if (row.area === 'UNASSIGNED' && info.area) row.area = info.area;
    }
    if (cleanCode) codeToKey.set(cleanCode, existingKey);
    if (cleanName) nameToKey.set(cleanName.toUpperCase(), existingKey);
    return row;
  };

  // 1) Customers in assigned areas
  for (const c of input.customers) {
    if (!matchesAssignedAreas(c.address, areas)) continue;
    const area = extractAreaLabel('', c.address, areas);
    const row = ensureParty({
      custCode: c.custCode,
      custName: c.name,
      area,
      address: c.address,
      phone: c.phone,
    });
    // Use opening/stored balance only if no sales/recovery history exists later
    row.outstandingBalance = round2(Number(c.balance) || 0);
  }

  // Track which parties have computed ledger transactions vs static master balance
  const partiesWithLedgerActivity = new Set<string>();

  // 2) Distribution sales strictly in assigned areas
  for (const s of input.distributionSales) {
    const locationText = `${s.custAdd2 || ''} ${s.custAdd1 || ''}`;
    const alreadyInArea =
      (s.custCode && codeToKey.has(s.custCode.trim().toUpperCase())) ||
      (s.custName && nameToKey.has(s.custName.trim().toUpperCase()));
    if (!matchesAssignedAreas(locationText, areas) && !alreadyInArea) continue;
    const area = extractAreaLabel(s.custAdd2, s.custAdd1, areas);
    const row = ensureParty({
      custCode: s.custCode,
      custName: s.custName,
      area: alreadyInArea && !matchesAssignedAreas(locationText, areas) ? 'UNASSIGNED' : area,
      address: [s.custAdd1, s.custAdd2].filter(Boolean).join(', '),
      phone: s.custPhone,
    });
    const amt = Number(s.netValue) || 0;
    const mKey = (s.monthKey || isoMonthOf(s.isoDate || s.date)).slice(0, 7);
    const dateStr = (s.isoDate || s.date || '').slice(0, 10);

    row.totalSales = round2(row.totalSales + amt);
    if (mKey === currentMonthKey) row.thisMonthSales = round2(row.thisMonthSales + amt);
    if (mKey === lastMonthKey) row.lastMonthSales = round2(row.lastMonthSales + amt);
    if (dateStr && dateStr > row.lastSaleDate) row.lastSaleDate = dateStr;
    partiesWithLedgerActivity.add(row.custKey);
  }

  // 3) Posted Recovery Vouchers strictly in assigned areas
  for (const v of input.recoveryVouchers) {
    if (v.status !== 'posted') continue;
    const vDate = (v.voucherDate || '').slice(0, 10);
    const mKey = isoMonthOf(vDate);

    if (Array.isArray(v.partyBreakdowns) && v.partyBreakdowns.length > 0) {
      for (const pb of v.partyBreakdowns) {
        const loc = `${pb.area || ''} ${pb.city || ''}`;
        const alreadyInArea =
          (pb.custCode && codeToKey.has(pb.custCode.trim().toUpperCase())) ||
          (pb.custName && nameToKey.has(pb.custName.trim().toUpperCase()));
        if (!matchesAssignedAreas(loc, areas) && !alreadyInArea) continue;
        const row = ensureParty({
          custCode: pb.custCode,
          custName: pb.custName,
          area: extractAreaLabel(pb.area, pb.city, areas),
        });
        const amt = Number(pb.amount) || 0;
        row.totalRecovery = round2(row.totalRecovery + amt);
        if (mKey === currentMonthKey) row.thisMonthRecovery = round2(row.thisMonthRecovery + amt);
        if (mKey === lastMonthKey) row.lastMonthRecovery = round2(row.lastMonthRecovery + amt);
        if (vDate && vDate > row.lastRecoveryDate) row.lastRecoveryDate = vDate;
        partiesWithLedgerActivity.add(row.custKey);
      }
    } else if (Array.isArray(v.allocations) && v.allocations.length > 0) {
      for (const al of v.allocations) {
        const loc = `${al.area || ''} ${al.city || ''}`;
        const alreadyInArea =
          (al.custCode && codeToKey.has(al.custCode.trim().toUpperCase())) ||
          (al.custName && nameToKey.has(al.custName.trim().toUpperCase()));
        if (!matchesAssignedAreas(loc, areas) && !alreadyInArea) continue;
        const row = ensureParty({
          custCode: al.custCode,
          custName: al.custName,
          area: extractAreaLabel(al.area, al.city, areas),
        });
        const amt = (Number(al.allocatedAmount) || 0) + (Number(al.advanceAmount) || 0);
        row.totalRecovery = round2(row.totalRecovery + amt);
        if (mKey === currentMonthKey) row.thisMonthRecovery = round2(row.thisMonthRecovery + amt);
        if (mKey === lastMonthKey) row.lastMonthRecovery = round2(row.lastMonthRecovery + amt);
        if (vDate && vDate > row.lastRecoveryDate) row.lastRecoveryDate = vDate;
        partiesWithLedgerActivity.add(row.custKey);
      }
    }
  }

  // 4) Posted Party Ledger Notes (opening balance, sales returns, debit/credit notes)
  for (const n of input.partyLedgerNotes) {
    if (n.status !== 'posted') continue;
    const loc = `${n.area || ''} ${n.city || ''}`;
    const alreadyInArea =
      (n.custCode && codeToKey.has(n.custCode.trim().toUpperCase())) ||
      (n.custName && nameToKey.has(n.custName.trim().toUpperCase()));
    if (!matchesAssignedAreas(loc, areas) && !alreadyInArea) continue;
    const row = ensureParty({
      custCode: n.custCode,
      custName: n.custName,
      area: extractAreaLabel(n.area, n.city, areas),
    });
    const amt = Number(n.amount) || 0;
    if (n.direction === 'debit') {
      row.totalDebitNotes = round2(row.totalDebitNotes + amt);
    } else {
      row.totalCreditNotes = round2(row.totalCreditNotes + amt);
    }
    partiesWithLedgerActivity.add(row.custKey);
  }

  // Compute net outstanding balance for every party
  const partyBalances = Array.from(partyMap.values()).map((row) => {
    if (partiesWithLedgerActivity.has(row.custKey)) {
      row.outstandingBalance = round2(
        row.totalDebitNotes + row.totalSales - row.totalRecovery - row.totalCreditNotes
      );
    }
    return row;
  });

  partyBalances.sort((a, b) => b.outstandingBalance - a.outstandingBalance || b.thisMonthSales - a.thisMonthSales);

  // Build area breakdown
  const areaMap = new Map<string, SalesmanAreaBreakdownRow>();
  for (const a of areas) {
    areaMap.set(a, {
      area: a,
      partyCount: 0,
      thisMonthSales: 0,
      lastMonthSales: 0,
      thisMonthRecovery: 0,
      lastMonthRecovery: 0,
      outstandingBalance: 0,
    });
  }
  for (const p of partyBalances) {
    const key = areaMap.has(p.area) ? p.area : areas[0];
    const bucket = areaMap.get(key)!;
    bucket.partyCount += 1;
    bucket.thisMonthSales = round2(bucket.thisMonthSales + p.thisMonthSales);
    bucket.lastMonthSales = round2(bucket.lastMonthSales + p.lastMonthSales);
    bucket.thisMonthRecovery = round2(bucket.thisMonthRecovery + p.thisMonthRecovery);
    bucket.lastMonthRecovery = round2(bucket.lastMonthRecovery + p.lastMonthRecovery);
    bucket.outstandingBalance = round2(bucket.outstandingBalance + p.outstandingBalance);
  }

  const thisMonthSales = round2(partyBalances.reduce((s, r) => s + r.thisMonthSales, 0));
  const lastMonthSales = round2(partyBalances.reduce((s, r) => s + r.lastMonthSales, 0));
  const thisMonthRecovery = round2(partyBalances.reduce((s, r) => s + r.thisMonthRecovery, 0));
  const lastMonthRecovery = round2(partyBalances.reduce((s, r) => s + r.lastMonthRecovery, 0));
  const totalOutstandingBalance = round2(partyBalances.reduce((s, r) => s + r.outstandingBalance, 0));

  return {
    assignedAreas: areas,
    currentMonthKey,
    lastMonthKey,
    summary: {
      thisMonthSales,
      lastMonthSales,
      salesChangePct: pctChange(thisMonthSales, lastMonthSales),
      thisMonthRecovery,
      lastMonthRecovery,
      recoveryChangePct: pctChange(thisMonthRecovery, lastMonthRecovery),
      totalOutstandingBalance,
      partyCount: partyBalances.length,
      areaCount: areas.length,
    },
    areaBreakdown: Array.from(areaMap.values()),
    partyBalances,
  };
}

export interface FieldRecoverySummaryRow {
  id: string;
  receiptRef: string;
  collectionDate: string;
  salesmanName: string;
  custCode?: string;
  custName: string;
  invoiceNo?: string;
  paymentMethod: 'cash' | 'bank_transfer' | 'cheque';
  referenceNo?: string;
  amount: number;
  remarks?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
}

export interface PartyStatementLine {
  id: string;
  date: string;
  type:
    | 'sale'
    | 'recovery'
    | 'debit_note'
    | 'credit_note'
    | 'opening'
    | 'pending_booking'
    | 'pending_recovery'
    | 'pending_return';
  refNo: string;
  partyName?: string;
  partyCode?: string;
  area?: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  isPendingPreview?: boolean;
  previewAmount?: number;
  statusLabel?: string;
}

export interface PendingActivitySummary {
  bookingCount: number;
  bookingPendingCount: number;
  bookingTotalValue: number;
  recoveryCount: number;
  recoveryPendingCount: number;
  recoveryPendingAmount: number;
  returnCount: number;
  returnPendingCount: number;
  returnPendingAmount: number;
}

export function normalizePartyMatchKey(code?: string, name?: string): string {
  const c = (code || '').trim().toUpperCase();
  if (c) return `CODE:${c}`;
  return `NAME:${(name || '').trim().toUpperCase().replace(/\s+/g, ' ')}`;
}

export function computePartyPendingActivity(input: {
  parties: Array<{ custKey: string; custCode: string; custName: string; area: string }>;
  bookerOrders?: BookerOrder[];
  fieldRecoveries?: FieldRecoverySummaryRow[];
  pharmaReturns?: PharmaReturn[];
}): {
  byPartyKey: Map<string, PendingActivitySummary>;
  byArea: Map<string, PendingActivitySummary>;
  totals: PendingActivitySummary;
} {
  const empty = (): PendingActivitySummary => ({
    bookingCount: 0,
    bookingPendingCount: 0,
    bookingTotalValue: 0,
    recoveryCount: 0,
    recoveryPendingCount: 0,
    recoveryPendingAmount: 0,
    returnCount: 0,
    returnPendingCount: 0,
    returnPendingAmount: 0,
  });

  const byPartyKey = new Map<string, PendingActivitySummary>();
  const byArea = new Map<string, PendingActivitySummary>();
  const totals = empty();

  const findParty = (code?: string, name?: string) => {
    const tc = (code || '').trim().toUpperCase();
    const tn = (name || '').trim().toUpperCase().replace(/\s+/g, ' ');
    return input.parties.find((p) => {
      if (tc && p.custCode && p.custCode.trim().toUpperCase() === tc) return true;
      return Boolean(tn && p.custName.trim().toUpperCase().replace(/\s+/g, ' ') === tn);
    });
  };

  const ensureParty = (key: string) => {
    const cur = byPartyKey.get(key) || empty();
    byPartyKey.set(key, cur);
    return cur;
  };
  const ensureArea = (area: string) => {
    const k = area || 'UNASSIGNED';
    const cur = byArea.get(k) || empty();
    byArea.set(k, cur);
    return cur;
  };

  for (const o of input.bookerOrders || []) {
    if (o.status === 'cancelled') continue;
    const party = findParty(o.custCode, o.custName);
    const val = round2(Number(o.totalTpValue) || 0);
    const isPending = o.status === 'submitted';
    totals.bookingCount += 1;
    if (isPending) {
      totals.bookingPendingCount += 1;
      totals.bookingTotalValue = round2(totals.bookingTotalValue + val);
    }
    if (party) {
      const p = ensureParty(party.custKey);
      p.bookingCount += 1;
      if (isPending) {
        p.bookingPendingCount += 1;
        p.bookingTotalValue = round2(p.bookingTotalValue + val);
      }
      const a = ensureArea(party.area);
      a.bookingCount += 1;
      if (isPending) {
        a.bookingPendingCount += 1;
        a.bookingTotalValue = round2(a.bookingTotalValue + val);
      }
    }
  }

  for (const f of input.fieldRecoveries || []) {
    if (f.status === 'rejected') continue;
    const party = findParty(f.custCode, f.custName);
    const val = round2(Number(f.amount) || 0);
    const isPending = f.status === 'pending';
    totals.recoveryCount += 1;
    if (isPending) {
      totals.recoveryPendingCount += 1;
      totals.recoveryPendingAmount = round2(totals.recoveryPendingAmount + val);
    }
    if (party) {
      const p = ensureParty(party.custKey);
      p.recoveryCount += 1;
      if (isPending) {
        p.recoveryPendingCount += 1;
        p.recoveryPendingAmount = round2(p.recoveryPendingAmount + val);
      }
      const a = ensureArea(party.area);
      a.recoveryCount += 1;
      if (isPending) {
        a.recoveryPendingCount += 1;
        a.recoveryPendingAmount = round2(a.recoveryPendingAmount + val);
      }
    }
  }

  for (const r of input.pharmaReturns || []) {
    if (r.returnType !== 'sales_return' || r.status === 'rejected') continue;
    const party = findParty(r.partyCode, r.partyName);
    const val = round2(Number(r.totalAmount) || 0);
    const isPending = r.status === 'pending';
    totals.returnCount += 1;
    if (isPending) {
      totals.returnPendingCount += 1;
      totals.returnPendingAmount = round2(totals.returnPendingAmount + val);
    }
    if (party) {
      const p = ensureParty(party.custKey);
      p.returnCount += 1;
      if (isPending) {
        p.returnPendingCount += 1;
        p.returnPendingAmount = round2(p.returnPendingAmount + val);
      }
      const a = ensureArea(party.area);
      a.returnCount += 1;
      if (isPending) {
        a.returnPendingCount += 1;
        a.returnPendingAmount = round2(a.returnPendingAmount + val);
      }
    }
  }

  return { byPartyKey, byArea, totals };
}

function finalizeStatementLines(
  raw: Array<Omit<PartyStatementLine, 'runningBalance'>>,
  dateFrom?: string,
  dateTo?: string
): PartyStatementLine[] {
  raw.sort((a, b) => a.date.localeCompare(b.date) || a.refNo.localeCompare(b.refNo));

  let running = 0;
  let openingCarry = 0;
  const output: PartyStatementLine[] = [];
  const from = (dateFrom || '').slice(0, 10);
  const to = (dateTo || '').slice(0, 10);

  for (const line of raw) {
    if (from && line.date && line.date < from) {
      if (!line.isPendingPreview) {
        openingCarry = round2(openingCarry + line.debit - line.credit);
      }
      continue;
    }
    if (to && line.date && line.date > to) continue;
    if (from && output.length === 0 && openingCarry !== 0) {
      running = openingCarry;
      output.push({
        id: 'opening_bf',
        date: from,
        type: 'opening',
        refNo: 'B/F',
        description: `Balance Brought Forward before ${from}`,
        debit: openingCarry > 0 ? openingCarry : 0,
        credit: openingCarry < 0 ? Math.abs(openingCarry) : 0,
        runningBalance: running,
      });
    }
    if (!line.isPendingPreview) {
      running = round2(running + line.debit - line.credit);
    }
    output.push({ ...line, runningBalance: running });
  }

  return output;
}

export function buildPartyStatementLines(input: {
  custCode?: string;
  custName: string;
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  bookerOrders?: BookerOrder[];
  fieldRecoveries?: FieldRecoverySummaryRow[];
  pharmaReturns?: PharmaReturn[];
  includePending?: boolean;
  dateFrom?: string;
  dateTo?: string;
}): PartyStatementLine[] {
  const targetCode = (input.custCode || '').trim().toUpperCase();
  const targetName = (input.custName || '').trim().toUpperCase().replace(/\s+/g, ' ');

  const isSameParty = (code?: string, name?: string) => {
    const c = (code || '').trim().toUpperCase();
    const n = (name || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (targetCode && c && c === targetCode) return true;
    return Boolean(targetName && n && n === targetName);
  };

  const raw: Array<Omit<PartyStatementLine, 'runningBalance'>> = [];

  // Group distribution sale rows by invoiceNo so statement is clean and readable
  const saleByInvoice = new Map<
    string,
    { date: string; invoiceNo: string; amount: number; items: number; units: number }
  >();
  for (const s of input.distributionSales) {
    if (!isSameParty(s.custCode, s.custName)) continue;
    const inv = (s.invoiceNo || s.id).trim();
    const d = (s.isoDate || s.date || '').slice(0, 10);
    const existing = saleByInvoice.get(inv) || {
      date: d,
      invoiceNo: inv,
      amount: 0,
      items: 0,
      units: 0,
    };
    existing.amount = round2(existing.amount + (Number(s.netValue) || 0));
    existing.items += 1;
    existing.units += Number(s.unit) || 0;
    if (d && (!existing.date || d < existing.date)) existing.date = d;
    saleByInvoice.set(inv, existing);
  }
  for (const inv of saleByInvoice.values()) {
    raw.push({
      id: `sale_${inv.invoiceNo}`,
      date: inv.date,
      type: 'sale',
      refNo: inv.invoiceNo,
      partyName: input.custName,
      partyCode: input.custCode,
      description: `Sales Invoice (${inv.items} line${inv.items === 1 ? '' : 's'}, ${inv.units} units)`,
      debit: inv.amount >= 0 ? inv.amount : 0,
      credit: inv.amount < 0 ? Math.abs(inv.amount) : 0,
    });
  }

  for (const v of input.recoveryVouchers) {
    if (v.status !== 'posted') continue;
    const d = (v.voucherDate || '').slice(0, 10);
    let matchedAmt = 0;
    if (Array.isArray(v.partyBreakdowns) && v.partyBreakdowns.length > 0) {
      for (const pb of v.partyBreakdowns) {
        if (isSameParty(pb.custCode, pb.custName)) matchedAmt += Number(pb.amount) || 0;
      }
    } else if (Array.isArray(v.allocations)) {
      for (const al of v.allocations) {
        if (isSameParty(al.custCode, al.custName)) {
          matchedAmt += (Number(al.allocatedAmount) || 0) + (Number(al.advanceAmount) || 0);
        }
      }
    }
    if (matchedAmt > 0) {
      raw.push({
        id: `rec_${v.id}`,
        date: d,
        type: 'recovery',
        refNo: v.voucherNo,
        partyName: input.custName,
        partyCode: input.custCode,
        description: `Recovery (${v.paymentMethod || 'Cash'})${v.remarks ? ` · ${v.remarks}` : ''}`,
        debit: 0,
        credit: round2(matchedAmt),
      });
    }
  }

  for (const n of input.partyLedgerNotes) {
    if (n.status !== 'posted') continue;
    if (!isSameParty(n.custCode, n.custName)) continue;
    const d = (n.noteDate || '').slice(0, 10);
    const amt = round2(Number(n.amount) || 0);
    const type =
      n.noteType === 'opening_balance'
        ? 'opening'
        : n.direction === 'debit'
          ? 'debit_note'
          : 'credit_note';
    raw.push({
      id: `note_${n.id}`,
      date: d,
      type,
      refNo: n.voucherNo,
      partyName: input.custName,
      partyCode: input.custCode,
      description: `${n.noteType.replace(/_/g, ' ').toUpperCase()}${n.linkedInvoiceNo ? ` (Inv ${n.linkedInvoiceNo})` : ''}${n.remarks ? ` · ${n.remarks}` : ''}`,
      debit: n.direction === 'debit' ? amt : 0,
      credit: n.direction === 'credit' ? amt : 0,
    });
  }

  if (input.includePending) {
    for (const o of input.bookerOrders || []) {
      if (o.status !== 'submitted') continue;
      if (!isSameParty(o.custCode, o.custName)) continue;
      raw.push({
        id: `pb_${o.id}`,
        date: (o.orderDate || (typeof o.createdAt === 'string' ? o.createdAt : '')).slice(0, 10),
        type: 'pending_booking',
        refNo: o.orderNumber,
        partyName: o.custName,
        partyCode: o.custCode,
        description: `Mobile Booking (${o.totalPacks} packs) · Pending Operator Approval`,
        debit: 0,
        credit: 0,
        isPendingPreview: true,
        previewAmount: round2(Number(o.totalTpValue) || 0),
        statusLabel: 'PENDING BOOKING',
      });
    }
    for (const f of input.fieldRecoveries || []) {
      if (f.status !== 'pending') continue;
      if (!isSameParty(f.custCode, f.custName)) continue;
      raw.push({
        id: `pr_${f.id}`,
        date: (f.collectionDate || '').slice(0, 10),
        type: 'pending_recovery',
        refNo: f.receiptRef,
        partyName: f.custName,
        partyCode: f.custCode,
        description: `Cash Recovery (${f.paymentMethod})${f.remarks ? ` · ${f.remarks}` : ''} · Pending Approval`,
        debit: 0,
        credit: 0,
        isPendingPreview: true,
        previewAmount: round2(Number(f.amount) || 0),
        statusLabel: 'PENDING RECOVERY',
      });
    }
    for (const r of input.pharmaReturns || []) {
      if (r.returnType !== 'sales_return' || r.status !== 'pending') continue;
      if (!isSameParty(r.partyCode, r.partyName)) continue;
      raw.push({
        id: `pret_${r.id}`,
        date: (r.returnDate || '').slice(0, 10),
        type: 'pending_return',
        refNo: r.returnNumber,
        partyName: r.partyName,
        partyCode: r.partyCode,
        description: `Sales Return: ${r.prodName} × ${r.qty} · Pending Verification`,
        debit: 0,
        credit: 0,
        isPendingPreview: true,
        previewAmount: round2(Number(r.totalAmount) || 0),
        statusLabel: 'PENDING RETURN',
      });
    }
  }

  return finalizeStatementLines(raw, input.dateFrom, input.dateTo);
}

export function buildAreaTotalStatementLines(input: {
  parties: Array<{ custKey: string; custCode: string; custName: string; area: string }>;
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  bookerOrders?: BookerOrder[];
  fieldRecoveries?: FieldRecoverySummaryRow[];
  pharmaReturns?: PharmaReturn[];
  includePending?: boolean;
  areaFilter?: string;
  searchQuery?: string;
  dateFrom?: string;
  dateTo?: string;
}): PartyStatementLine[] {
  const allowedParties = input.parties.filter(
    (p) => !input.areaFilter || input.areaFilter === 'ALL' || p.area === input.areaFilter
  );

  const matchParty = (code?: string, name?: string) => {
    const tc = (code || '').trim().toUpperCase();
    const tn = (name || '').trim().toUpperCase().replace(/\s+/g, ' ');
    return allowedParties.find((p) => {
      if (tc && p.custCode && p.custCode.trim().toUpperCase() === tc) return true;
      return Boolean(tn && p.custName.trim().toUpperCase().replace(/\s+/g, ' ') === tn);
    });
  };

  const raw: Array<Omit<PartyStatementLine, 'runningBalance'>> = [];

  const saleByInvoice = new Map<
    string,
    { date: string; invoiceNo: string; partyName: string; partyCode: string; area: string; amount: number; items: number; units: number }
  >();
  for (const s of input.distributionSales) {
    const party = matchParty(s.custCode, s.custName);
    if (!party) continue;
    const inv = (s.invoiceNo || s.id).trim();
    const groupKey = `${party.custKey}__${inv}`;
    const d = (s.isoDate || s.date || '').slice(0, 10);
    const existing = saleByInvoice.get(groupKey) || {
      date: d,
      invoiceNo: inv,
      partyName: party.custName,
      partyCode: party.custCode,
      area: party.area,
      amount: 0,
      items: 0,
      units: 0,
    };
    existing.amount = round2(existing.amount + (Number(s.netValue) || 0));
    existing.items += 1;
    existing.units += Number(s.unit) || 0;
    if (d && (!existing.date || d < existing.date)) existing.date = d;
    saleByInvoice.set(groupKey, existing);
  }
  for (const [k, inv] of saleByInvoice.entries()) {
    raw.push({
      id: `tsale_${k}`,
      date: inv.date,
      type: 'sale',
      refNo: inv.invoiceNo,
      partyName: inv.partyName,
      partyCode: inv.partyCode,
      area: inv.area,
      description: `Sales Invoice (${inv.items} line${inv.items === 1 ? '' : 's'}, ${inv.units} units)`,
      debit: inv.amount >= 0 ? inv.amount : 0,
      credit: inv.amount < 0 ? Math.abs(inv.amount) : 0,
    });
  }

  for (const v of input.recoveryVouchers) {
    if (v.status !== 'posted') continue;
    const d = (v.voucherDate || '').slice(0, 10);
    const entries =
      Array.isArray(v.partyBreakdowns) && v.partyBreakdowns.length > 0
        ? v.partyBreakdowns.map((pb) => ({
            code: pb.custCode,
            name: pb.custName,
            amt: Number(pb.amount) || 0,
          }))
        : (v.allocations || []).map((al) => ({
            code: al.custCode,
            name: al.custName,
            amt: (Number(al.allocatedAmount) || 0) + (Number(al.advanceAmount) || 0),
          }));

    const byPartyAmt = new Map<string, { party: { custCode: string; custName: string; area: string }; amt: number }>();
    for (const e of entries) {
      const party = matchParty(e.code, e.name);
      if (!party || e.amt <= 0) continue;
      const cur = byPartyAmt.get(party.custKey) || { party, amt: 0 };
      cur.amt = round2(cur.amt + e.amt);
      byPartyAmt.set(party.custKey, cur);
    }
    for (const [pk, entry] of byPartyAmt.entries()) {
      raw.push({
        id: `trec_${v.id}_${pk}`,
        date: d,
        type: 'recovery',
        refNo: v.voucherNo,
        partyName: entry.party.custName,
        partyCode: entry.party.custCode,
        area: entry.party.area,
        description: `Recovery (${v.paymentMethod || 'Cash'})${v.remarks ? ` · ${v.remarks}` : ''}`,
        debit: 0,
        credit: entry.amt,
      });
    }
  }

  for (const n of input.partyLedgerNotes) {
    if (n.status !== 'posted') continue;
    const party = matchParty(n.custCode, n.custName);
    if (!party) continue;
    const d = (n.noteDate || '').slice(0, 10);
    const amt = round2(Number(n.amount) || 0);
    const type =
      n.noteType === 'opening_balance'
        ? 'opening'
        : n.direction === 'debit'
          ? 'debit_note'
          : 'credit_note';
    raw.push({
      id: `tnote_${n.id}`,
      date: d,
      type,
      refNo: n.voucherNo,
      partyName: party.custName,
      partyCode: party.custCode,
      area: party.area,
      description: `${n.noteType.replace(/_/g, ' ').toUpperCase()}${n.linkedInvoiceNo ? ` (Inv ${n.linkedInvoiceNo})` : ''}${n.remarks ? ` · ${n.remarks}` : ''}`,
      debit: n.direction === 'debit' ? amt : 0,
      credit: n.direction === 'credit' ? amt : 0,
    });
  }

  if (input.includePending) {
    for (const o of input.bookerOrders || []) {
      if (o.status !== 'submitted') continue;
      const party = matchParty(o.custCode, o.custName);
      if (!party) continue;
      raw.push({
        id: `tpb_${o.id}`,
        date: (o.orderDate || (typeof o.createdAt === 'string' ? o.createdAt : '')).slice(0, 10),
        type: 'pending_booking',
        refNo: o.orderNumber,
        partyName: party.custName,
        partyCode: party.custCode,
        area: party.area,
        description: `Mobile Booking (${o.totalPacks} packs) · Pending Operator Approval`,
        debit: 0,
        credit: 0,
        isPendingPreview: true,
        previewAmount: round2(Number(o.totalTpValue) || 0),
        statusLabel: 'PENDING BOOKING',
      });
    }
    for (const f of input.fieldRecoveries || []) {
      if (f.status !== 'pending') continue;
      const party = matchParty(f.custCode, f.custName);
      if (!party) continue;
      raw.push({
        id: `tpr_${f.id}`,
        date: (f.collectionDate || '').slice(0, 10),
        type: 'pending_recovery',
        refNo: f.receiptRef,
        partyName: party.custName,
        partyCode: party.custCode,
        area: party.area,
        description: `Cash Recovery (${f.paymentMethod})${f.remarks ? ` · ${f.remarks}` : ''} · Pending Approval`,
        debit: 0,
        credit: 0,
        isPendingPreview: true,
        previewAmount: round2(Number(f.amount) || 0),
        statusLabel: 'PENDING RECOVERY',
      });
    }
    for (const r of input.pharmaReturns || []) {
      if (r.returnType !== 'sales_return' || r.status !== 'pending') continue;
      const party = matchParty(r.partyCode, r.partyName);
      if (!party) continue;
      raw.push({
        id: `tpret_${r.id}`,
        date: (r.returnDate || '').slice(0, 10),
        type: 'pending_return',
        refNo: r.returnNumber,
        partyName: party.custName,
        partyCode: party.custCode,
        area: party.area,
        description: `Sales Return: ${r.prodName} × ${r.qty} · Pending Verification`,
        debit: 0,
        credit: 0,
        isPendingPreview: true,
        previewAmount: round2(Number(r.totalAmount) || 0),
        statusLabel: 'PENDING RETURN',
      });
    }
  }

  const q = (input.searchQuery || '').trim().toLowerCase();
  const filteredRaw = q
    ? raw.filter((line) =>
        `${line.refNo} ${line.partyName || ''} ${line.partyCode || ''} ${line.area || ''} ${line.description}`
          .toLowerCase()
          .includes(q)
      )
    : raw;

  return finalizeStatementLines(filteredRaw, input.dateFrom, input.dateTo);
}

export type BookerMobileKpiPeriod = 'this_month' | 'all_time';

export interface BookerMobileKpis {
  period: BookerMobileKpiPeriod;
  monthKey: string;
  totalSales: number;
  totalRecovery: number;
  pendingRecovery: number;
  marketDebit: number;
  totalReturns: number;
  netSales: number;
  returnRatioPct: number;
  recoveryRatioPct: number;
  partyCount: number;
  areaCount: number;
}

/**
 * Computes mobile dashboard KPIs for a Booker / Salesman strictly scoped
 * to their assigned areas: Total Sales, Total Recovery/Payment, Market Debit
 * (outstanding receivable), Total Sales Returns, and Return Ratio % against Sales.
 */
export function computeBookerMobileKpis(input: {
  snapshot: SalesmanAreaSnapshot;
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  pharmaReturns?: PharmaReturn[];
  pendingFieldRecoveryAmount?: number;
  period?: BookerMobileKpiPeriod;
}): BookerMobileKpis {
  const period: BookerMobileKpiPeriod = input.period || 'this_month';
  const { snapshot } = input;
  const areas = snapshot.assignedAreas || [];
  const monthKey = snapshot.currentMonthKey;

  const codeSet = new Set<string>();
  const nameSet = new Set<string>();
  for (const p of snapshot.partyBalances) {
    const c = (p.custCode || '').trim().toUpperCase();
    const n = (p.custName || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (c) codeSet.add(c);
    if (n) nameSet.add(n);
  }

  const isInAssignedArea = (loc: string, custCode?: string, custName?: string): boolean => {
    const c = (custCode || '').trim().toUpperCase();
    const n = (custName || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (c && codeSet.has(c)) return true;
    if (n && nameSet.has(n)) return true;
    return matchesAssignedAreas(loc, areas);
  };

  let totalSales = 0;
  let saleRowReturns = 0;
  const seenReturnSignatures = new Set<string>();

  for (const s of input.distributionSales || []) {
    const loc = `${s.custAdd1 || ''} ${s.custAdd2 || ''}`;
    if (!isInAssignedArea(loc, s.custCode, s.custName)) continue;
    const mKey = (s.monthKey || isoMonthOf(s.isoDate || s.date)).slice(0, 7);
    if (period === 'this_month' && mKey !== monthKey) continue;

    const amt = Number(s.netValue) || 0;
    const flag = String(s.flag || '').trim().toUpperCase();
    if (flag === 'R' || amt < 0) {
      saleRowReturns = round2(saleRowReturns + Math.abs(amt));
      const d = (s.isoDate || s.date || '').slice(0, 10);
      const pKey = normalizePartyMatchKey(s.custCode, s.custName);
      const prod = String(s.prodCode || s.prodName || '').trim().toUpperCase();
      seenReturnSignatures.add(`${d}|${pKey}|${prod}`);
    } else if (amt > 0) {
      totalSales = round2(totalSales + amt);
    }
  }

  let hubReturns = 0;
  for (const r of input.pharmaReturns || []) {
    if (r.returnType !== 'sales_return' || r.status === 'rejected') continue;
    const rDate = (r.returnDate || '').slice(0, 10);
    if (period === 'this_month' && isoMonthOf(rDate) !== monthKey) continue;
    if (!isInAssignedArea('', r.partyCode, r.partyName)) continue;

    const pKey = normalizePartyMatchKey(r.partyCode, r.partyName);
    const prod = String(r.prodCode || r.prodName || '').trim().toUpperCase();
    if (seenReturnSignatures.has(`${rDate}|${pKey}|${prod}`)) continue;

    hubReturns = round2(hubReturns + Math.max(0, Number(r.totalAmount) || 0));
  }

  const totalReturns = round2(saleRowReturns + hubReturns);

  let totalRecovery = 0;
  if (period === 'this_month') {
    totalRecovery = round2(snapshot.summary.thisMonthRecovery || 0);
  } else {
    totalRecovery = round2(
      snapshot.partyBalances.reduce((sum, p) => sum + (Number(p.totalRecovery) || 0), 0)
    );
  }

  const marketDebit = round2(snapshot.summary.totalOutstandingBalance || 0);
  const netSales = round2(totalSales - totalReturns);
  const returnRatioPct = totalSales > 0 ? round2((totalReturns / totalSales) * 100) : 0;
  const recoveryRatioPct = totalSales > 0 ? round2((totalRecovery / totalSales) * 100) : 0;

  return {
    period,
    monthKey,
    totalSales,
    totalRecovery,
    pendingRecovery: round2(Math.max(0, Number(input.pendingFieldRecoveryAmount) || 0)),
    marketDebit,
    totalReturns,
    netSales,
    returnRatioPct,
    recoveryRatioPct,
    partyCount: snapshot.summary.partyCount,
    areaCount: snapshot.summary.areaCount,
  };
}
