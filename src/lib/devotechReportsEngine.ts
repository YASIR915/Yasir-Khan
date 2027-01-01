import type {
  CashBookEntry,
  Customer,
  DistributionSale,
  Investment,
  Invoice,
  PartyLedgerNote,
  PharmaReturn,
  PurchaseOrder,
  RecoveryVoucher,
  StockBatch,
} from '../types/erp';

export interface DevotechReportsInput {
  customers: Customer[];
  invoices: Invoice[];
  distributionSales: DistributionSale[];
  stockBatches: StockBatch[];
  cashBookEntries: CashBookEntry[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  pharmaReturns: PharmaReturn[];
  purchaseOrders: PurchaseOrder[];
  investments?: Investment[];
}

const r2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;
const normKey = (s: string | undefined | null): string => String(s || '').trim().toUpperCase();

function extractIsoDate(val: unknown): string {
  const s = String(val || '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

function getMonthKey(isoDate: string): string {
  return isoDate.length >= 7 ? isoDate.slice(0, 7) : '';
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.floor((b - a) / 86400000);
}

export function getAvailableReportDates(input: Partial<DevotechReportsInput>): {
  dates: string[];
  months: string[];
  latestDate: string;
  latestMonth: string;
} {
  const dateSet = new Set<string>();
  const add = (raw: unknown) => {
    const d = extractIsoDate(raw);
    if (d) dateSet.add(d);
  };
  (input.invoices || []).forEach((i) => add(i.issueDate));
  (input.distributionSales || []).forEach((s) => add(s.isoDate));
  (input.recoveryVouchers || []).forEach((v) => add(v.voucherDate));
  (input.cashBookEntries || []).forEach((c) => add(c.entryDate));
  (input.pharmaReturns || []).forEach((r) => add(r.returnDate));
  (input.purchaseOrders || []).forEach((p) => add(p.orderDate));

  const dates = Array.from(dateSet).sort();
  const months = Array.from(new Set(dates.map(getMonthKey).filter(Boolean))).sort();
  const today = new Date().toISOString().slice(0, 10);
  const latestDate = dates[dates.length - 1] || today;
  const latestMonth = months[months.length - 1] || today.slice(0, 7);
  return { dates, months, latestDate, latestMonth };
}

/* -------------------------------------------------------------------------- */
/* 1. Daily Report                                                            */
/* -------------------------------------------------------------------------- */
export interface DailyReportResult {
  dateIso: string;
  kpis: {
    invoiceCount: number;
    grossSales: number;
    discountTotal: number;
    netSales: number;
    totalUnits: number;
    totalBonus: number;
    returnsCount: number;
    returnsAmount: number;
    afterReturnSales: number;
    recoveryVoucherCount: number;
    recoveryAmount: number;
    cashIn: number;
    cashOut: number;
    cashNet: number;
    expenseAmount: number;
    supplierPayAmount: number;
    purchaseCount: number;
    purchaseAmount: number;
    activeParties: number;
  };
  byCompany: Array<{ company: string; lines: number; units: number; bonus: number; discount: number; netValue: number }>;
  bySalesman: Array<{ salesman: string; invoices: number; salesAmount: number; recoveryAmount: number }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    partyCode: string;
    customerName: string;
    salesmanName: string;
    itemCount: number;
    units: number;
    bonus: number;
    totalAmount: number;
  }>;
  cashEntries: CashBookEntry[];
}

export function buildDailyReport(input: DevotechReportsInput, dateIso: string): DailyReportResult {
  const target = extractIsoDate(dateIso);
  const dayInvs = input.invoices.filter((i) => i.status !== 'void' && extractIsoDate(i.issueDate) === target);
  const dayDist = input.distributionSales.filter((s) => extractIsoDate(s.isoDate) === target);
  const dayReturns = input.pharmaReturns.filter((r) => r.status !== 'rejected' && extractIsoDate(r.returnDate) === target);
  const dayRecoveries = input.recoveryVouchers.filter((v) => v.status !== 'cancelled' && extractIsoDate(v.voucherDate) === target);
  const dayCash = input.cashBookEntries.filter((c) => extractIsoDate(c.entryDate) === target);
  const dayPos = input.purchaseOrders.filter((p) => p.status !== 'cancelled' && extractIsoDate(p.orderDate) === target);

  const compMap = new Map<string, { company: string; lines: number; units: number; bonus: number; discount: number; netValue: number }>();
  let totalUnits = 0;
  let totalBonus = 0;
  let discountTotal = 0;
  let distNet = 0;
  const partySet = new Set<string>();

  for (const s of dayDist) {
    const comp = String(s.company || 'GENERAL').trim() || 'GENERAL';
    const cur = compMap.get(comp) || { company: comp, lines: 0, units: 0, bonus: 0, discount: 0, netValue: 0 };
    cur.lines += 1;
    cur.units += Number(s.unit) || 0;
    cur.bonus += Number(s.bonus) || 0;
    cur.discount += Number(s.discount) || 0;
    cur.netValue = r2(cur.netValue + (Number(s.netValue) || 0));
    compMap.set(comp, cur);
    totalUnits += Number(s.unit) || 0;
    totalBonus += Number(s.bonus) || 0;
    discountTotal += Number(s.discount) || 0;
    distNet += Number(s.netValue) || 0;
    if (s.custCode) partySet.add(normKey(s.custCode));
  }

  const smMap = new Map<string, { salesman: string; invoices: number; salesAmount: number; recoveryAmount: number }>();
  let invTotal = 0;
  for (const inv of dayInvs) {
    const sm = String(inv.salesmanName || 'Unassigned').trim() || 'Unassigned';
    const cur = smMap.get(sm) || { salesman: sm, invoices: 0, salesAmount: 0, recoveryAmount: 0 };
    cur.invoices += 1;
    cur.salesAmount = r2(cur.salesAmount + (Number(inv.totalAmount) || 0));
    smMap.set(sm, cur);
    invTotal += Number(inv.totalAmount) || 0;
    if (inv.partyCode) partySet.add(normKey(inv.partyCode));
    else if (inv.customerName) partySet.add(normKey(inv.customerName));
  }

  let recoveryAmount = 0;
  for (const rv of dayRecoveries) {
    recoveryAmount += Number(rv.totalAmount) || 0;
    if (Array.isArray(rv.partyBreakdowns) && rv.partyBreakdowns.length > 0) {
      for (const pb of rv.partyBreakdowns) {
        const sm = String(pb.salesmanName || rv.salesmanName || 'Unassigned').trim() || 'Unassigned';
        const cur = smMap.get(sm) || { salesman: sm, invoices: 0, salesAmount: 0, recoveryAmount: 0 };
        cur.recoveryAmount = r2(cur.recoveryAmount + (Number(pb.amount) || 0));
        smMap.set(sm, cur);
      }
    } else {
      const sm = String(rv.salesmanName || 'Unassigned').trim() || 'Unassigned';
      const cur = smMap.get(sm) || { salesman: sm, invoices: 0, salesAmount: 0, recoveryAmount: 0 };
      cur.recoveryAmount = r2(cur.recoveryAmount + (Number(rv.totalAmount) || 0));
      smMap.set(sm, cur);
    }
  }

  const netSales = r2(invTotal > 0 ? invTotal : distNet);
  const returnsAmount = r2(dayReturns.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0));
  const cashIn = r2(dayCash.filter((c) => c.type === 'in').reduce((s, c) => s + (Number(c.amount) || 0), 0));
  const cashOut = r2(dayCash.filter((c) => c.type === 'out').reduce((s, c) => s + (Number(c.amount) || 0), 0));
  const expenseAmount = r2(
    dayCash
      .filter((c) => c.type === 'out' && c.category === 'Operating Expense')
      .reduce((s, c) => s + (Number(c.amount) || 0), 0)
  );
  const supplierPayAmount = r2(
    dayCash
      .filter((c) => c.type === 'out' && c.category === 'Supplier Payment')
      .reduce((s, c) => s + (Number(c.amount) || 0), 0)
  );
  const purchaseAmount = r2(dayPos.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0));

  return {
    dateIso: target,
    kpis: {
      invoiceCount: dayInvs.length,
      grossSales: r2(netSales + discountTotal),
      discountTotal: r2(discountTotal),
      netSales,
      totalUnits,
      totalBonus,
      returnsCount: dayReturns.length,
      returnsAmount,
      afterReturnSales: r2(netSales - returnsAmount),
      recoveryVoucherCount: dayRecoveries.length,
      recoveryAmount: r2(recoveryAmount),
      cashIn,
      cashOut,
      cashNet: r2(cashIn - cashOut),
      expenseAmount,
      supplierPayAmount,
      purchaseCount: dayPos.length,
      purchaseAmount,
      activeParties: partySet.size,
    },
    byCompany: Array.from(compMap.values()).sort((a, b) => b.netValue - a.netValue),
    bySalesman: Array.from(smMap.values()).sort((a, b) => b.salesAmount - a.salesAmount),
    invoices: dayInvs
      .map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        partyCode: i.partyCode || '',
        customerName: i.customerName,
        salesmanName: i.salesmanName || 'Unassigned',
        itemCount: Number(i.itemCount) || 0,
        units: Number(i.totalUnits) || 0,
        bonus: Number(i.totalBonus) || 0,
        totalAmount: Number(i.totalAmount) || 0,
      }))
      .sort((a, b) => b.totalAmount - a.totalAmount),
    cashEntries: dayCash,
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Monthly Report                                                          */
/* -------------------------------------------------------------------------- */
export interface MonthlyReportResult {
  monthKey: string;
  kpis: {
    invoiceCount: number;
    grossSales: number;
    discountTotal: number;
    netSales: number;
    returnsAmount: number;
    afterReturnSales: number;
    recoveryAmount: number;
    collectionPct: number;
    purchaseAmount: number;
    expenseAmount: number;
    activeParties: number;
    avgInvoiceValue: number;
    totalReceivable: number;
  };
  dailyTrend: Array<{
    date: string;
    invoices: number;
    salesAmount: number;
    returnsAmount: number;
    recoveryAmount: number;
    cashIn: number;
    cashOut: number;
    purchaseAmount: number;
  }>;
  byCompany: Array<{ company: string; units: number; bonus: number; netValue: number; sharePct: number }>;
  bySalesman: Array<{ salesman: string; invoices: number; salesAmount: number; recoveryAmount: number; recoveryPct: number }>;
}

export function buildMonthlyReport(input: DevotechReportsInput, monthKey: string): MonthlyReportResult {
  const mKey = String(monthKey || '').slice(0, 7);
  const inMonth = (raw: unknown) => getMonthKey(extractIsoDate(raw)) === mKey;

  const dayMap = new Map<
    string,
    { date: string; invoices: number; salesAmount: number; returnsAmount: number; recoveryAmount: number; cashIn: number; cashOut: number; purchaseAmount: number }
  >();
  const ensureDay = (d: string) => {
    let row = dayMap.get(d);
    if (!row) {
      row = { date: d, invoices: 0, salesAmount: 0, returnsAmount: 0, recoveryAmount: 0, cashIn: 0, cashOut: 0, purchaseAmount: 0 };
      dayMap.set(d, row);
    }
    return row;
  };

  const smMap = new Map<string, { salesman: string; invoices: number; salesAmount: number; recoveryAmount: number; recoveryPct: number }>();
  const compMap = new Map<string, { company: string; units: number; bonus: number; netValue: number; sharePct: number }>();
  const partySet = new Set<string>();

  let invoiceCount = 0;
  let invTotal = 0;
  for (const inv of input.invoices) {
    if (inv.status === 'void' || !inMonth(inv.issueDate)) continue;
    const d = extractIsoDate(inv.issueDate);
    const amt = Number(inv.totalAmount) || 0;
    invoiceCount += 1;
    invTotal += amt;
    const row = ensureDay(d);
    row.invoices += 1;
    row.salesAmount = r2(row.salesAmount + amt);
    if (inv.partyCode) partySet.add(normKey(inv.partyCode));
    const sm = String(inv.salesmanName || 'Unassigned').trim() || 'Unassigned';
    const smRow = smMap.get(sm) || { salesman: sm, invoices: 0, salesAmount: 0, recoveryAmount: 0, recoveryPct: 0 };
    smRow.invoices += 1;
    smRow.salesAmount = r2(smRow.salesAmount + amt);
    smMap.set(sm, smRow);
  }

  let discountTotal = 0;
  let distNet = 0;
  for (const s of input.distributionSales) {
    if (!inMonth(s.isoDate)) continue;
    const comp = String(s.company || 'GENERAL').trim() || 'GENERAL';
    const cRow = compMap.get(comp) || { company: comp, units: 0, bonus: 0, netValue: 0, sharePct: 0 };
    cRow.units += Number(s.unit) || 0;
    cRow.bonus += Number(s.bonus) || 0;
    cRow.netValue = r2(cRow.netValue + (Number(s.netValue) || 0));
    compMap.set(comp, cRow);
    discountTotal += Number(s.discount) || 0;
    distNet += Number(s.netValue) || 0;
    if (s.custCode) partySet.add(normKey(s.custCode));
  }

  let returnsAmount = 0;
  for (const r of input.pharmaReturns) {
    if (r.status === 'rejected' || !inMonth(r.returnDate)) continue;
    const amt = Number(r.totalAmount) || 0;
    returnsAmount += amt;
    ensureDay(extractIsoDate(r.returnDate)).returnsAmount = r2(ensureDay(extractIsoDate(r.returnDate)).returnsAmount + amt);
  }

  let recoveryAmount = 0;
  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled' || !inMonth(rv.voucherDate)) continue;
    const amt = Number(rv.totalAmount) || 0;
    recoveryAmount += amt;
    ensureDay(extractIsoDate(rv.voucherDate)).recoveryAmount = r2(ensureDay(extractIsoDate(rv.voucherDate)).recoveryAmount + amt);
    if (Array.isArray(rv.partyBreakdowns) && rv.partyBreakdowns.length > 0) {
      for (const pb of rv.partyBreakdowns) {
        const sm = String(pb.salesmanName || rv.salesmanName || 'Unassigned').trim() || 'Unassigned';
        const smRow = smMap.get(sm) || { salesman: sm, invoices: 0, salesAmount: 0, recoveryAmount: 0, recoveryPct: 0 };
        smRow.recoveryAmount = r2(smRow.recoveryAmount + (Number(pb.amount) || 0));
        smMap.set(sm, smRow);
      }
    } else {
      const sm = String(rv.salesmanName || 'Unassigned').trim() || 'Unassigned';
      const smRow = smMap.get(sm) || { salesman: sm, invoices: 0, salesAmount: 0, recoveryAmount: 0, recoveryPct: 0 };
      smRow.recoveryAmount = r2(smRow.recoveryAmount + amt);
      smMap.set(sm, smRow);
    }
  }

  let expenseAmount = 0;
  for (const c of input.cashBookEntries) {
    if (!inMonth(c.entryDate)) continue;
    const dRow = ensureDay(extractIsoDate(c.entryDate));
    const amt = Number(c.amount) || 0;
    if (c.type === 'in') dRow.cashIn = r2(dRow.cashIn + amt);
    else {
      dRow.cashOut = r2(dRow.cashOut + amt);
      if (c.category === 'Operating Expense') expenseAmount += amt;
    }
  }

  let purchaseAmount = 0;
  for (const p of input.purchaseOrders) {
    if (p.status === 'cancelled' || !inMonth(p.orderDate)) continue;
    const amt = Number(p.totalAmount) || 0;
    purchaseAmount += amt;
    ensureDay(extractIsoDate(p.orderDate)).purchaseAmount = r2(ensureDay(extractIsoDate(p.orderDate)).purchaseAmount + amt);
  }

  const netSales = r2(invTotal > 0 ? invTotal : distNet);
  const totalCompNet = Array.from(compMap.values()).reduce((a, b) => a + b.netValue, 0) || 1;
  const byCompany = Array.from(compMap.values())
    .map((c) => ({ ...c, sharePct: r2((c.netValue / totalCompNet) * 100) }))
    .sort((a, b) => b.netValue - a.netValue);

  const bySalesman = Array.from(smMap.values())
    .map((s) => ({
      ...s,
      recoveryPct: s.salesAmount > 0 ? r2((s.recoveryAmount / s.salesAmount) * 100) : 0,
    }))
    .sort((a, b) => b.salesAmount - a.salesAmount);

  const totalReceivable = r2(input.customers.reduce((s, c) => s + Math.max(0, Number(c.balance) || 0), 0));
  const afterReturnSales = r2(netSales - returnsAmount);

  return {
    monthKey: mKey,
    kpis: {
      invoiceCount,
      grossSales: r2(netSales + discountTotal),
      discountTotal: r2(discountTotal),
      netSales,
      returnsAmount: r2(returnsAmount),
      afterReturnSales,
      recoveryAmount: r2(recoveryAmount),
      collectionPct: afterReturnSales > 0 ? r2((recoveryAmount / afterReturnSales) * 100) : 0,
      purchaseAmount: r2(purchaseAmount),
      expenseAmount: r2(expenseAmount),
      activeParties: partySet.size,
      avgInvoiceValue: invoiceCount > 0 ? r2(netSales / invoiceCount) : 0,
      totalReceivable,
    },
    dailyTrend: Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    byCompany,
    bySalesman,
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Customer Ledger Statement                                               */
/* -------------------------------------------------------------------------- */
export interface CustomerLedgerLine {
  date: string;
  refNo: string;
  kind: 'opening' | 'invoice' | 'return' | 'recovery' | 'debit_note' | 'credit_note';
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface CustomerStatementResult {
  customer: Customer | null;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  lines: CustomerLedgerLine[];
}

export function buildCustomerStatement(
  input: DevotechReportsInput,
  custCodeOrId: string,
  fromIso = '',
  toIso = ''
): CustomerStatementResult {
  const key = normKey(custCodeOrId);
  const customer =
    input.customers.find((c) => normKey(c.id) === key || normKey(c.custCode) === key) || null;
  if (!customer) {
    return { customer: null, openingBalance: 0, totalDebit: 0, totalCredit: 0, closingBalance: 0, lines: [] };
  }

  const cCode = normKey(customer.custCode);
  const cId = normKey(customer.id);
  const matchParty = (code?: string, id?: string, name?: string) => {
    if (cCode && code && normKey(code) === cCode) return true;
    if (cId && id && normKey(id) === cId) return true;
    if (!code && name && normKey(name) === normKey(customer.name || customer.company)) return true;
    return false;
  };

  let openingBalance = 0;
  const rawEvents: Array<Omit<CustomerLedgerLine, 'runningBalance'>> = [];

  for (const n of input.partyLedgerNotes) {
    if (n.status === 'cancelled' || !matchParty(n.custCode, undefined, n.custName)) continue;
    if (n.noteType === 'opening_balance') {
      openingBalance += n.direction === 'credit' ? -(Number(n.amount) || 0) : Number(n.amount) || 0;
      continue;
    }
    const amt = Number(n.amount) || 0;
    rawEvents.push({
      date: extractIsoDate(n.noteDate),
      refNo: n.voucherNo || n.id,
      kind: n.direction === 'credit' ? 'credit_note' : 'debit_note',
      description: n.remarks || n.noteType.replace(/_/g, ' '),
      debit: n.direction === 'debit' ? amt : 0,
      credit: n.direction === 'credit' ? amt : 0,
    });
  }

  for (const inv of input.invoices) {
    if (inv.status === 'void' || !matchParty(inv.partyCode, inv.customerId, inv.customerName)) continue;
    rawEvents.push({
      date: extractIsoDate(inv.issueDate),
      refNo: `INV-${inv.invoiceNumber}`,
      kind: 'invoice',
      description: `Sales Invoice (${inv.salesmanName || 'Counter'}) · ${inv.itemCount || 0} items`,
      debit: Number(inv.totalAmount) || 0,
      credit: 0,
    });
  }

  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    if (!matchParty(ret.partyCode, undefined, ret.partyName)) continue;
    rawEvents.push({
      date: extractIsoDate(ret.returnDate),
      refNo: ret.returnNumber || ret.refNo || ret.id,
      kind: 'return',
      description: ret.prodName || 'Sales Return',
      debit: 0,
      credit: Number(ret.totalAmount) || 0,
    });
  }

  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled') continue;
    if (Array.isArray(rv.partyBreakdowns) && rv.partyBreakdowns.length > 0) {
      for (const pb of rv.partyBreakdowns) {
        if (!matchParty(pb.custCode, undefined, pb.custName)) continue;
        rawEvents.push({
          date: extractIsoDate(rv.voucherDate),
          refNo: rv.voucherNo || rv.id,
          kind: 'recovery',
          description: `Recovery (${pb.salesmanName || rv.salesmanName || 'Cash'}) · ${rv.paymentMethod || 'Cash'}`,
          debit: 0,
          credit: Number(pb.amount) || 0,
        });
      }
    }
  }

  const kindOrder: Record<CustomerLedgerLine['kind'], number> = {
    opening: 0,
    invoice: 1,
    debit_note: 2,
    return: 3,
    credit_note: 4,
    recovery: 5,
  };
  rawEvents.sort((a, b) => a.date.localeCompare(b.date) || kindOrder[a.kind] - kindOrder[b.kind] || a.refNo.localeCompare(b.refNo));

  let effectiveOpening = r2(openingBalance);
  const filteredEvents: Array<Omit<CustomerLedgerLine, 'runningBalance'>> = [];

  for (const ev of rawEvents) {
    if (fromIso && ev.date && ev.date < fromIso) {
      effectiveOpening = r2(effectiveOpening + ev.debit - ev.credit);
      continue;
    }
    if (toIso && ev.date && ev.date > toIso) continue;
    filteredEvents.push(ev);
  }

  let running = effectiveOpening;
  let totalDebit = 0;
  let totalCredit = 0;
  const lines: CustomerLedgerLine[] = [
    {
      date: fromIso || '',
      refNo: 'OPB',
      kind: 'opening',
      description: 'Opening Balance',
      debit: 0,
      credit: 0,
      runningBalance: effectiveOpening,
    },
  ];
  for (const ev of filteredEvents) {
    running = r2(running + ev.debit - ev.credit);
    totalDebit = r2(totalDebit + ev.debit);
    totalCredit = r2(totalCredit + ev.credit);
    lines.push({ ...ev, runningBalance: running });
  }

  return {
    customer,
    openingBalance: effectiveOpening,
    totalDebit,
    totalCredit,
    closingBalance: running,
    lines,
  };
}

/* -------------------------------------------------------------------------- */
/* 4. Block Investment Report                                                 */
/* -------------------------------------------------------------------------- */
export type BlockReason = 'inactive_cash_only' | 'over_limit' | 'no_sale' | 'low_recovery';

export interface BlockInvestmentRow {
  custCode: string;
  custName: string;
  address: string;
  custType: string;
  balance: number;
  creditLimit: number;
  periodSales: number;
  periodRecovery: number;
  recoveryPct: number;
  reason: BlockReason;
  reasonLabel: string;
}

export interface BlockInvestmentResult {
  kpis: {
    totalBlockedAmount: number;
    blockedPartyCount: number;
    inactiveAmount: number;
    overLimitAmount: number;
    noSaleAmount: number;
    lowRecoveryAmount: number;
    explicitInvestmentsTotal: number;
  };
  rows: BlockInvestmentRow[];
}

const REASON_LABELS: Record<BlockReason, string> = {
  inactive_cash_only: 'Blocked / Inactive / Cash-Only',
  over_limit: 'Over Credit Limit',
  no_sale: 'No Sales in Period (Stuck)',
  low_recovery: 'Low Recovery (<25%)',
};

export function buildBlockInvestmentReport(
  input: DevotechReportsInput,
  minBalance = 1
): BlockInvestmentResult {
  const salesByParty = new Map<string, number>();
  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const k = normKey(inv.partyCode || inv.customerId);
    if (!k) continue;
    salesByParty.set(k, (salesByParty.get(k) || 0) + (Number(inv.totalAmount) || 0));
  }
  const recByParty = new Map<string, number>();
  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled' || !Array.isArray(rv.partyBreakdowns)) continue;
    for (const pb of rv.partyBreakdowns) {
      const k = normKey(pb.custCode);
      if (!k) continue;
      recByParty.set(k, (recByParty.get(k) || 0) + (Number(pb.amount) || 0));
    }
  }

  const rows: BlockInvestmentRow[] = [];
  let inactiveAmount = 0;
  let overLimitAmount = 0;
  let noSaleAmount = 0;
  let lowRecoveryAmount = 0;

  for (const c of input.customers) {
    const bal = r2(Number(c.balance) || 0);
    if (bal < minBalance) continue;
    const key = normKey(c.custCode || c.id);
    const sales = r2(salesByParty.get(key) || 0);
    const rec = r2(recByParty.get(key) || 0);
    const exposure = Math.max(bal + rec, sales);
    const recPct = exposure > 0 ? r2((rec / exposure) * 100) : 0;
    const limit = Number(c.creditLimit) || 0;

    let reason: BlockReason | null = null;
    if (c.status !== 'active' || c.cashOnly) reason = 'inactive_cash_only';
    else if (limit > 0 && bal > limit) reason = 'over_limit';
    else if (sales === 0) reason = 'no_sale';
    else if (recPct < 25) reason = 'low_recovery';

    if (!reason) continue;
    if (reason === 'inactive_cash_only') inactiveAmount += bal;
    else if (reason === 'over_limit') overLimitAmount += bal;
    else if (reason === 'no_sale') noSaleAmount += bal;
    else if (reason === 'low_recovery') lowRecoveryAmount += bal;

    rows.push({
      custCode: c.custCode || c.id,
      custName: c.name || c.company,
      address: c.address || '',
      custType: c.custType || '',
      balance: bal,
      creditLimit: limit,
      periodSales: sales,
      periodRecovery: rec,
      recoveryPct: recPct,
      reason,
      reasonLabel: REASON_LABELS[reason],
    });
  }

  rows.sort((a, b) => b.balance - a.balance);
  const explicitInvestmentsTotal = r2(
    (input.investments || []).reduce((s, inv) => s + (Number((inv as unknown as { amount?: number }).amount) || 0), 0)
  );

  return {
    kpis: {
      totalBlockedAmount: r2(inactiveAmount + overLimitAmount + noSaleAmount + lowRecoveryAmount),
      blockedPartyCount: rows.length,
      inactiveAmount: r2(inactiveAmount),
      overLimitAmount: r2(overLimitAmount),
      noSaleAmount: r2(noSaleAmount),
      lowRecoveryAmount: r2(lowRecoveryAmount),
      explicitInvestmentsTotal,
    },
    rows,
  };
}

/* -------------------------------------------------------------------------- */
/* 5. Expiry Intimation                                                       */
/* -------------------------------------------------------------------------- */
export type ExpiryBucket = 'expired' | '0_30' | '31_60' | '61_90' | '91_180' | 'safe';

export interface ExpiryIntimationRow {
  id: string;
  company: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  expiryDate: string;
  daysLeft: number;
  closingUnits: number;
  closingBonus: number;
  rate: number;
  valueAtRisk: number;
  bucket: ExpiryBucket;
}

export interface ExpiryIntimationResult {
  refDate: string;
  kpis: {
    expiredBatches: number;
    expiredValue: number;
    days90Batches: number;
    days90Value: number;
    days180Batches: number;
    days180Value: number;
    totalUnitsAtRisk: number;
  };
  byCompany: Array<{ company: string; expiredValue: number; days90Value: number; days180Value: number; totalRiskValue: number; batches: number }>;
  rows: ExpiryIntimationRow[];
}

export function buildExpiryIntimationReport(
  stockBatches: StockBatch[],
  refDateIso: string,
  options?: { windowFilter?: ExpiryBucket | 'all_risk'; companyFilter?: string; onlyPositiveStock?: boolean }
): ExpiryIntimationResult {
  const refDate = extractIsoDate(refDateIso) || new Date().toISOString().slice(0, 10);
  const onlyPos = options?.onlyPositiveStock !== false;
  const compFilter = normKey(options?.companyFilter);
  const win = options?.windowFilter || 'all_risk';

  const compMap = new Map<string, { company: string; expiredValue: number; days90Value: number; days180Value: number; totalRiskValue: number; batches: number }>();
  const rows: ExpiryIntimationRow[] = [];

  let expiredBatches = 0;
  let expiredValue = 0;
  let days90Batches = 0;
  let days90Value = 0;
  let days180Batches = 0;
  let days180Value = 0;
  let totalUnitsAtRisk = 0;

  for (const b of stockBatches) {
    const units = Number(b.closingUnits) || 0;
    const bonus = Number(b.closingBonus) || 0;
    if (onlyPos && units <= 0 && bonus <= 0) continue;
    const exp = extractIsoDate(b.expiryDate);
    if (!exp) continue;
    const company = String(b.company || 'GENERAL').trim() || 'GENERAL';
    if (compFilter && compFilter !== 'ALL' && normKey(company) !== compFilter) continue;

    const daysLeft = daysBetweenIso(refDate, exp);
    let bucket: ExpiryBucket = 'safe';
    if (daysLeft < 0) bucket = 'expired';
    else if (daysLeft <= 30) bucket = '0_30';
    else if (daysLeft <= 60) bucket = '31_60';
    else if (daysLeft <= 90) bucket = '61_90';
    else if (daysLeft <= 180) bucket = '91_180';

    const rate = Number(b.tp) || Number(b.batchPrice) || Number(b.mrp) || 0;
    const val = r2(units * rate);

    if (bucket !== 'safe') {
      totalUnitsAtRisk += units + bonus;
      const cEntry = compMap.get(company) || {
        company,
        expiredValue: 0,
        days90Value: 0,
        days180Value: 0,
        totalRiskValue: 0,
        batches: 0,
      };
      cEntry.batches += 1;
      cEntry.totalRiskValue = r2(cEntry.totalRiskValue + val);
      if (bucket === 'expired') {
        expiredBatches += 1;
        expiredValue += val;
        cEntry.expiredValue = r2(cEntry.expiredValue + val);
      } else if (bucket === '0_30' || bucket === '31_60' || bucket === '61_90') {
        days90Batches += 1;
        days90Value += val;
        cEntry.days90Value = r2(cEntry.days90Value + val);
      } else if (bucket === '91_180') {
        days180Batches += 1;
        days180Value += val;
        cEntry.days180Value = r2(cEntry.days180Value + val);
      }
      compMap.set(company, cEntry);
    }

    const include = win === 'all_risk' ? bucket !== 'safe' : bucket === win;
    if (!include) continue;

    rows.push({
      id: b.id,
      company,
      prodCode: b.prodCode,
      prodName: b.prodName || b.prodCode,
      batchCode: b.batchCode,
      expiryDate: exp,
      daysLeft,
      closingUnits: units,
      closingBonus: bonus,
      rate,
      valueAtRisk: val,
      bucket,
    });
  }

  rows.sort((a, b) => a.daysLeft - b.daysLeft || b.valueAtRisk - a.valueAtRisk);
  return {
    refDate,
    kpis: {
      expiredBatches,
      expiredValue: r2(expiredValue),
      days90Batches,
      days90Value: r2(days90Value),
      days180Batches,
      days180Value: r2(days180Value),
      totalUnitsAtRisk,
    },
    byCompany: Array.from(compMap.values()).sort((a, b) => b.totalRiskValue - a.totalRiskValue),
    rows,
  };
}

export function formatExpiryIntimationText(companyName: string, result: ExpiryIntimationResult, maxRows = 40): string {
  const lines = [
    `*EXPIRY INTIMATION — ${companyName}*`,
    `As of: ${result.refDate}`,
    `Expired: ${result.kpis.expiredBatches} batches (Rs. ${Math.round(result.kpis.expiredValue).toLocaleString()})`,
    `0-90 Days: ${result.kpis.days90Batches} batches (Rs. ${Math.round(result.kpis.days90Value).toLocaleString()})`,
    `91-180 Days: ${result.kpis.days180Batches} batches (Rs. ${Math.round(result.kpis.days180Value).toLocaleString()})`,
    '---',
  ];
  result.rows.slice(0, maxRows).forEach((r, idx) => {
    lines.push(
      `${idx + 1}. ${r.prodName} | Batch: ${r.batchCode} | Exp: ${r.expiryDate} (${r.daysLeft < 0 ? 'EXPIRED' : `${r.daysLeft}d`}) | Qty: ${r.closingUnits}+${r.closingBonus} | Rs. ${Math.round(r.valueAtRisk).toLocaleString()}`
    );
  });
  if (result.rows.length > maxRows) {
    lines.push(`... +${result.rows.length - maxRows} more batches.`);
  }
  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/* 6. Party Monthly Closing                                                   */
/* -------------------------------------------------------------------------- */
export interface PartyMonthlyClosingRow {
  custCode: string;
  custName: string;
  area: string;
  salesmanName: string;
  opening: number;
  salesDr: number;
  debitNotesDr: number;
  returnsCr: number;
  creditNotesCr: number;
  recoveryCr: number;
  closing: number;
  creditLimit: number;
  status: 'Clear' | 'Due' | 'Over Limit' | 'Advance';
}

export interface PartyMonthlyClosingResult {
  monthKey: string;
  totals: {
    opening: number;
    salesDr: number;
    debitNotesDr: number;
    returnsCr: number;
    creditNotesCr: number;
    recoveryCr: number;
    closing: number;
  };
  rows: PartyMonthlyClosingRow[];
}

export function buildPartyMonthlyClosing(input: DevotechReportsInput, monthKey: string): PartyMonthlyClosingResult {
  const mKey = String(monthKey || '').slice(0, 7);
  const acc = new Map<string, PartyMonthlyClosingRow>();

  for (const c of input.customers) {
    const code = normKey(c.custCode || c.id);
    acc.set(code, {
      custCode: c.custCode || c.id,
      custName: c.name || c.company,
      area: c.address || '',
      salesmanName: '',
      opening: 0,
      salesDr: 0,
      debitNotesDr: 0,
      returnsCr: 0,
      creditNotesCr: 0,
      recoveryCr: 0,
      closing: 0,
      creditLimit: Number(c.creditLimit) || 0,
      status: 'Clear',
    });
  }

  const getOrCreate = (codeRaw: string | undefined, nameRaw: string | undefined): PartyMonthlyClosingRow => {
    const code = normKey(codeRaw || nameRaw || 'UNKNOWN');
    let row = acc.get(code);
    if (!row) {
      row = {
        custCode: codeRaw || code,
        custName: nameRaw || code,
        area: '',
        salesmanName: '',
        opening: 0,
        salesDr: 0,
        debitNotesDr: 0,
        returnsCr: 0,
        creditNotesCr: 0,
        recoveryCr: 0,
        closing: 0,
        creditLimit: 0,
        status: 'Clear',
      };
      acc.set(code, row);
    }
    return row;
  };

  const customerCodes = new Set(acc.keys());
  const isNonPartyNote = (n: PartyLedgerNote): boolean => {
    const id = String(n.id || '');
    if (id.startsWith('devo_inv_cr_')) return true;
    const code = normKey(n.custCode);
    if (code && customerCodes.has(code)) return false;
    if (id.startsWith('devo_sm_bal_') || id.startsWith('devo_mr_bal_')) return true;
    if (/^(SM|MR)-/i.test(String(n.custCode || '').trim())) return true;
    return false;
  };

  for (const n of input.partyLedgerNotes) {
    if (n.status === 'cancelled' || isNonPartyNote(n)) continue;
    const row = getOrCreate(n.custCode, n.custName);
    const amt = Number(n.amount) || 0;
    const nm = getMonthKey(extractIsoDate(n.noteDate));
    if (n.noteType === 'opening_balance') {
      row.opening += n.direction === 'credit' ? -amt : amt;
    } else if (nm && nm < mKey) {
      row.opening += n.direction === 'credit' ? -amt : amt;
    } else if (nm === mKey) {
      if (n.direction === 'debit') row.debitNotesDr += amt;
      else row.creditNotesCr += amt;
    }
    if (!row.salesmanName && n.salesmanName) row.salesmanName = n.salesmanName;
  }

  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const im = getMonthKey(extractIsoDate(inv.issueDate));
    const row = getOrCreate(inv.partyCode || inv.customerId, inv.customerName);
    const amt = Number(inv.totalAmount) || 0;
    if (im && im < mKey) row.opening += amt;
    else if (im === mKey) row.salesDr += amt;
    if (!row.salesmanName && inv.salesmanName) row.salesmanName = inv.salesmanName;
  }

  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    const rm = getMonthKey(extractIsoDate(ret.returnDate));
    const row = getOrCreate(ret.partyCode, ret.partyName);
    const amt = Number(ret.totalAmount) || 0;
    if (rm && rm < mKey) row.opening -= amt;
    else if (rm === mKey) row.returnsCr += amt;
  }

  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled' || !Array.isArray(rv.partyBreakdowns)) continue;
    const vm = getMonthKey(extractIsoDate(rv.voucherDate));
    for (const pb of rv.partyBreakdowns) {
      const row = getOrCreate(pb.custCode, pb.custName);
      const amt = Number(pb.amount) || 0;
      if (vm && vm < mKey) row.opening -= amt;
      else if (vm === mKey) row.recoveryCr += amt;
      if (!row.salesmanName && pb.salesmanName) row.salesmanName = pb.salesmanName;
      if (!row.area && pb.area) row.area = pb.area;
    }
  }

  const totals = { opening: 0, salesDr: 0, debitNotesDr: 0, returnsCr: 0, creditNotesCr: 0, recoveryCr: 0, closing: 0 };
  const rows: PartyMonthlyClosingRow[] = [];
  for (const row of acc.values()) {
    row.opening = r2(row.opening);
    row.salesDr = r2(row.salesDr);
    row.debitNotesDr = r2(row.debitNotesDr);
    row.returnsCr = r2(row.returnsCr);
    row.creditNotesCr = r2(row.creditNotesCr);
    row.recoveryCr = r2(row.recoveryCr);
    row.closing = r2(row.opening + row.salesDr + row.debitNotesDr - row.returnsCr - row.creditNotesCr - row.recoveryCr);
    if (row.closing < 0) row.status = 'Advance';
    else if (row.creditLimit > 0 && row.closing > row.creditLimit) row.status = 'Over Limit';
    else if (row.closing > 0) row.status = 'Due';
    else row.status = 'Clear';

    totals.opening = r2(totals.opening + row.opening);
    totals.salesDr = r2(totals.salesDr + row.salesDr);
    totals.debitNotesDr = r2(totals.debitNotesDr + row.debitNotesDr);
    totals.returnsCr = r2(totals.returnsCr + row.returnsCr);
    totals.creditNotesCr = r2(totals.creditNotesCr + row.creditNotesCr);
    totals.recoveryCr = r2(totals.recoveryCr + row.recoveryCr);
    totals.closing = r2(totals.closing + row.closing);
    rows.push(row);
  }
  rows.sort((a, b) => b.closing - a.closing || b.salesDr - a.salesDr);
  return { monthKey: mKey, totals, rows };
}

/* -------------------------------------------------------------------------- */
/* 7. Party / Company Drop Up Down Comparison                                 */
/* -------------------------------------------------------------------------- */
export type TrendStatus = 'up' | 'down' | 'dropped' | 'new' | 'stable';
export type ComparisonPreset = 'auto_month' | 'half_month' | 'last_7_days' | 'custom';

export interface DropUpDownRow {
  key: string;
  label: string;
  subLabel: string;
  prevValue: number;
  currValue: number;
  diffValue: number;
  pctChange: number | null;
  prevUnits: number;
  currUnits: number;
  unitDiff: number;
  status: TrendStatus;
}

export interface DropUpDownResult {
  mode: 'company' | 'party';
  periodA: [string, string];
  periodB: [string, string];
  kpis: {
    prevTotal: number;
    currTotal: number;
    netDiff: number;
    netPct: number | null;
    upCount: number;
    downCount: number;
    droppedCount: number;
    newCount: number;
  };
  rows: DropUpDownRow[];
}

export function resolveComparisonPeriods(
  dates: string[],
  months: string[],
  preset: ComparisonPreset
): { periodA: [string, string]; periodB: [string, string] } {
  const latest = dates[dates.length - 1] || new Date().toISOString().slice(0, 10);
  const addDays = (iso: string, delta: number) => {
    const dt = new Date(`${iso}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + delta);
    return dt.toISOString().slice(0, 10);
  };

  if (preset === 'auto_month' && months.length >= 2) {
    const currM = months[months.length - 1];
    const prevM = months[months.length - 2];
    return {
      periodA: [`${prevM}-01`, `${prevM}-31`],
      periodB: [`${currM}-01`, `${currM}-31`],
    };
  }
  if (preset === 'last_7_days') {
    const bStart = addDays(latest, -6);
    const aEnd = addDays(bStart, -1);
    const aStart = addDays(aEnd, -6);
    return { periodA: [aStart, aEnd], periodB: [bStart, latest] };
  }
  // Default half-month split inside latest month (works seamlessly on 1-month Devotech dumps!)
  const ym = latest.slice(0, 7);
  return {
    periodA: [`${ym}-01`, `${ym}-15`],
    periodB: [`${ym}-16`, `${ym}-31`],
  };
}

export function buildDropUpDownReport(
  distributionSales: DistributionSale[],
  mode: 'company' | 'party',
  periodA: [string, string],
  periodB: [string, string]
): DropUpDownResult {
  const [aStart, aEnd] = periodA;
  const [bStart, bEnd] = periodB;
  const map = new Map<string, { key: string; label: string; subLabel: string; prevValue: number; currValue: number; prevUnits: number; currUnits: number }>();

  for (const s of distributionSales) {
    const d = extractIsoDate(s.isoDate);
    if (!d) continue;
    const inA = d >= aStart && d <= aEnd;
    const inB = d >= bStart && d <= bEnd;
    if (!inA && !inB) continue;

    const k = mode === 'company' ? normKey(s.company || 'GENERAL') : normKey(s.custCode || s.custName);
    const label = mode === 'company' ? String(s.company || 'GENERAL').trim() || 'GENERAL' : String(s.custName || s.custCode).trim();
    const subLabel = mode === 'company' ? '' : `${s.custCode || ''} ${s.custAdd2 || ''}`.trim();
    const cur = map.get(k) || { key: k, label, subLabel, prevValue: 0, currValue: 0, prevUnits: 0, currUnits: 0 };
    if (inA) {
      cur.prevValue += Number(s.netValue) || 0;
      cur.prevUnits += Number(s.unit) || 0;
    }
    if (inB) {
      cur.currValue += Number(s.netValue) || 0;
      cur.currUnits += Number(s.unit) || 0;
    }
    map.set(k, cur);
  }

  let prevTotal = 0;
  let currTotal = 0;
  let upCount = 0;
  let downCount = 0;
  let droppedCount = 0;
  let newCount = 0;

  const rows: DropUpDownRow[] = [];
  for (const e of map.values()) {
    const prevValue = r2(e.prevValue);
    const currValue = r2(e.currValue);
    const diffValue = r2(currValue - prevValue);
    const pctChange = prevValue > 0 ? r2((diffValue / prevValue) * 100) : null;
    prevTotal += prevValue;
    currTotal += currValue;

    let status: TrendStatus = 'stable';
    if (prevValue > 0 && currValue === 0) {
      status = 'dropped';
      droppedCount += 1;
    } else if (prevValue === 0 && currValue > 0) {
      status = 'new';
      newCount += 1;
    } else if (pctChange !== null && pctChange <= -5) {
      status = 'down';
      downCount += 1;
    } else if (pctChange !== null && pctChange >= 5) {
      status = 'up';
      upCount += 1;
    }

    rows.push({
      key: e.key,
      label: e.label,
      subLabel: e.subLabel,
      prevValue,
      currValue,
      diffValue,
      pctChange,
      prevUnits: e.prevUnits,
      currUnits: e.currUnits,
      unitDiff: e.currUnits - e.prevUnits,
      status,
    });
  }

  rows.sort((a, b) => a.diffValue - b.diffValue); // Biggest drops on top!
  const netDiff = r2(currTotal - prevTotal);
  return {
    mode,
    periodA,
    periodB,
    kpis: {
      prevTotal: r2(prevTotal),
      currTotal: r2(currTotal),
      netDiff,
      netPct: prevTotal > 0 ? r2((netDiff / prevTotal) * 100) : null,
      upCount,
      downCount,
      droppedCount,
      newCount,
    },
    rows,
  };
}
