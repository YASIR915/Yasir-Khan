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
    if (String(n.id || '').startsWith('devo_inv_cr_')) continue;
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
    if (ret.id?.startsWith('devo_cn_item_')) continue;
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
    if (ret.id?.startsWith('devo_cn_item_')) continue;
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

/* -------------------------------------------------------------------------- */
/* Shared Address / Period Helpers for Extended Reports                       */
/* -------------------------------------------------------------------------- */
function inIsoRange(iso: string, fromIso?: string, toIso?: string): boolean {
  if (!iso) return false;
  if (fromIso && iso < fromIso) return false;
  if (toIso && iso > toIso) return false;
  return true;
}

export function extractAreaLabel(rawAddress: string | undefined | null, granularity: 'area' | 'city' = 'area'): string {
  const parts = String(rawAddress || '')
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  if (parts.length === 0) return 'UNASSIGNED';
  if (granularity === 'city') return parts[parts.length - 1];
  if (parts.length >= 2) return `${parts[parts.length - 2]}, ${parts[parts.length - 1]}`;
  return parts[0];
}

function buildCustomerLookups(input: DevotechReportsInput, granularity: 'area' | 'city' = 'area') {
  const areaByCode = new Map<string, string>();
  const cityByCode = new Map<string, string>();
  const primarySalesmanByCode = new Map<string, string>();
  const phoneByCode = new Map<string, string>();

  for (const c of input.customers) {
    const code = normKey(c.custCode || c.id);
    if (!code) continue;
    const addr = c.address || '';
    areaByCode.set(code, extractAreaLabel(addr, granularity));
    cityByCode.set(code, extractAreaLabel(addr, 'city'));
    if (c.phone) phoneByCode.set(code, String(c.phone).trim());
    if (c.id) {
      const idKey = normKey(c.id);
      areaByCode.set(idKey, extractAreaLabel(addr, granularity));
      cityByCode.set(idKey, extractAreaLabel(addr, 'city'));
      if (c.phone) phoneByCode.set(idKey, String(c.phone).trim());
    }
  }
  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const code = normKey(inv.partyCode || inv.customerId);
    if (!code) continue;
    if (!areaByCode.has(code) && inv.partyAddress) {
      areaByCode.set(code, extractAreaLabel(inv.partyAddress, granularity));
      cityByCode.set(code, extractAreaLabel(inv.partyAddress, 'city'));
    }
    if (inv.salesmanName) {
      primarySalesmanByCode.set(code, String(inv.salesmanName).trim());
    }
  }
  for (const s of input.distributionSales) {
    const code = normKey(s.custCode);
    if (!code) continue;
    if (!areaByCode.has(code) && s.custAdd2) {
      areaByCode.set(code, extractAreaLabel(s.custAdd2, granularity));
      cityByCode.set(code, extractAreaLabel(s.custAdd2, 'city'));
    }
    if (!primarySalesmanByCode.has(code) && s.bookerName) {
      primarySalesmanByCode.set(code, String(s.bookerName).trim());
    }
  }
  return { areaByCode, cityByCode, primarySalesmanByCode, phoneByCode };
}

function getMonthWeekBucket(isoDate: string): { key: string; label: string; rangeLabel: string; startDay: string; endDay: string } {
  const ym = isoDate.slice(0, 7);
  const day = Math.max(1, Math.min(31, Number(isoDate.slice(8, 10)) || 1));
  const w = day <= 7 ? 1 : day <= 14 ? 2 : day <= 21 ? 3 : day <= 28 ? 4 : 5;
  const startD = w === 1 ? '01' : w === 2 ? '08' : w === 3 ? '15' : w === 4 ? '22' : '29';
  const endD = w === 1 ? '07' : w === 2 ? '14' : w === 3 ? '21' : w === 4 ? '28' : '31';
  return {
    key: `${ym}-W${w}`,
    label: `${ym} W${w}`,
    rangeLabel: `${ym}-${startD} to ${ym}-${endD}`,
    startDay: `${ym}-${startD}`,
    endDay: `${ym}-${endD}`,
  };
}

/* -------------------------------------------------------------------------- */
/* 8. Weekly Summary Report                                                   */
/* -------------------------------------------------------------------------- */
export interface WeeklySummaryRow {
  weekKey: string;
  label: string;
  rangeLabel: string;
  startDay: string;
  endDay: string;
  invoices: number;
  activeParties: number;
  units: number;
  bonus: number;
  grossSales: number;
  returnsAmount: number;
  afterReturnSales: number;
  recoveryAmount: number;
  collectionPct: number;
  purchaseAmount: number;
  expenseAmount: number;
  wowSalesPct: number | null;
}

export interface WeeklySummaryResult {
  kpis: {
    totalWeeks: number;
    totalSales: number;
    totalReturns: number;
    totalRecovery: number;
    overallCollectionPct: number;
    avgWeeklySales: number;
    bestWeekLabel: string;
    bestWeekSales: number;
  };
  weeks: WeeklySummaryRow[];
}

export function buildWeeklySummaryReport(
  input: DevotechReportsInput,
  fromIso = '',
  toIso = ''
): WeeklySummaryResult {
  interface WAcc extends WeeklySummaryRow {
    partySet: Set<string>;
  }
  const map = new Map<string, WAcc>();
  const ensure = (iso: string): WAcc => {
    const b = getMonthWeekBucket(iso);
    let row = map.get(b.key);
    if (!row) {
      row = {
        weekKey: b.key,
        label: b.label,
        rangeLabel: b.rangeLabel,
        startDay: b.startDay,
        endDay: b.endDay,
        invoices: 0,
        activeParties: 0,
        units: 0,
        bonus: 0,
        grossSales: 0,
        returnsAmount: 0,
        afterReturnSales: 0,
        recoveryAmount: 0,
        collectionPct: 0,
        purchaseAmount: 0,
        expenseAmount: 0,
        wowSalesPct: null,
        partySet: new Set<string>(),
      };
      map.set(b.key, row);
    }
    return row;
  };

  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const d = extractIsoDate(inv.issueDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const w = ensure(d);
    w.invoices += 1;
    w.grossSales = r2(w.grossSales + (Number(inv.totalAmount) || 0));
    w.units += Number(inv.totalUnits) || 0;
    w.bonus += Number(inv.totalBonus) || 0;
    if (inv.partyCode) w.partySet.add(normKey(inv.partyCode));
    else if (inv.customerName) w.partySet.add(normKey(inv.customerName));
  }

  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    const d = extractIsoDate(ret.returnDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const w = ensure(d);
    w.returnsAmount = r2(w.returnsAmount + (Number(ret.totalAmount) || 0));
  }

  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled') continue;
    const d = extractIsoDate(rv.voucherDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const w = ensure(d);
    w.recoveryAmount = r2(w.recoveryAmount + (Number(rv.totalAmount) || 0));
  }

  for (const po of input.purchaseOrders) {
    if (po.status === 'cancelled') continue;
    const d = extractIsoDate(po.orderDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const w = ensure(d);
    w.purchaseAmount = r2(w.purchaseAmount + (Number(po.totalAmount) || 0));
  }

  for (const c of input.cashBookEntries) {
    if (c.type !== 'out' || c.category !== 'Operating Expense') continue;
    const d = extractIsoDate(c.entryDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const w = ensure(d);
    w.expenseAmount = r2(w.expenseAmount + (Number(c.amount) || 0));
  }

  const weeksSorted = Array.from(map.values()).sort((a, b) => a.weekKey.localeCompare(b.weekKey));
  let totalSales = 0;
  let totalReturns = 0;
  let totalRecovery = 0;
  let bestWeekLabel = '-';
  let bestWeekSales = 0;

  const weeks: WeeklySummaryRow[] = weeksSorted.map((w, idx) => {
    const afterReturnSales = r2(w.grossSales - w.returnsAmount);
    const collectionPct = afterReturnSales > 0 ? r2((w.recoveryAmount / afterReturnSales) * 100) : 0;
    const prevSales = idx > 0 ? weeksSorted[idx - 1].grossSales : 0;
    const wowSalesPct = idx > 0 && prevSales > 0 ? r2(((w.grossSales - prevSales) / prevSales) * 100) : null;
    totalSales += w.grossSales;
    totalReturns += w.returnsAmount;
    totalRecovery += w.recoveryAmount;
    if (w.grossSales >= bestWeekSales) {
      bestWeekSales = w.grossSales;
      bestWeekLabel = w.label;
    }
    return {
      weekKey: w.weekKey,
      label: w.label,
      rangeLabel: w.rangeLabel,
      startDay: w.startDay,
      endDay: w.endDay,
      invoices: w.invoices,
      activeParties: w.partySet.size,
      units: w.units,
      bonus: w.bonus,
      grossSales: r2(w.grossSales),
      returnsAmount: r2(w.returnsAmount),
      afterReturnSales,
      recoveryAmount: r2(w.recoveryAmount),
      collectionPct,
      purchaseAmount: r2(w.purchaseAmount),
      expenseAmount: r2(w.expenseAmount),
      wowSalesPct,
    };
  });

  const netTotal = r2(totalSales - totalReturns);
  return {
    kpis: {
      totalWeeks: weeks.length,
      totalSales: r2(totalSales),
      totalReturns: r2(totalReturns),
      totalRecovery: r2(totalRecovery),
      overallCollectionPct: netTotal > 0 ? r2((totalRecovery / netTotal) * 100) : 0,
      avgWeeklySales: weeks.length > 0 ? r2(totalSales / weeks.length) : 0,
      bestWeekLabel,
      bestWeekSales: r2(bestWeekSales),
    },
    weeks,
  };
}

/* -------------------------------------------------------------------------- */
/* 9. Salesman-wise Performance & Recovery Summary                            */
/* -------------------------------------------------------------------------- */
export type SalesmanRating = 'Excellent' | 'Good' | 'Needs Recovery' | 'Low Activity';

export interface SalesmanSummaryRow {
  salesman: string;
  invoices: number;
  activeParties: number;
  units: number;
  bonus: number;
  grossSales: number;
  returnsAmount: number;
  netSales: number;
  recoveryAmount: number;
  recoveryPct: number;
  shortfall: number;
  avgInvoice: number;
  sharePct: number;
  topArea: string;
  rating: SalesmanRating;
}

export interface SalesmanSummaryResult {
  kpis: {
    salesmanCount: number;
    totalNetSales: number;
    totalRecovery: number;
    overallRecoveryPct: number;
    totalShortfall: number;
    topSalesman: string;
    topRecoverySalesman: string;
  };
  rows: SalesmanSummaryRow[];
}

export function buildSalesmanSummaryReport(
  input: DevotechReportsInput,
  fromIso = '',
  toIso = ''
): SalesmanSummaryResult {
  const lookups = buildCustomerLookups(input, 'area');
  interface SAcc {
    salesman: string;
    invoices: number;
    partySet: Set<string>;
    areaTotals: Map<string, number>;
    units: number;
    bonus: number;
    grossSales: number;
    returnsAmount: number;
    recoveryAmount: number;
  }
  const map = new Map<string, SAcc>();
  const ensure = (nameRaw?: string): SAcc => {
    const salesman = String(nameRaw || 'Unassigned').trim() || 'Unassigned';
    let row = map.get(salesman);
    if (!row) {
      row = {
        salesman,
        invoices: 0,
        partySet: new Set<string>(),
        areaTotals: new Map<string, number>(),
        units: 0,
        bonus: 0,
        grossSales: 0,
        returnsAmount: 0,
        recoveryAmount: 0,
      };
      map.set(salesman, row);
    }
    return row;
  };

  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const d = extractIsoDate(inv.issueDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const s = ensure(inv.salesmanName);
    const amt = Number(inv.totalAmount) || 0;
    s.invoices += 1;
    s.grossSales += amt;
    s.units += Number(inv.totalUnits) || 0;
    s.bonus += Number(inv.totalBonus) || 0;
    const pCode = normKey(inv.partyCode || inv.customerId);
    if (pCode) s.partySet.add(pCode);
    const area = (pCode && lookups.areaByCode.get(pCode)) || extractAreaLabel(inv.partyAddress, 'area');
    s.areaTotals.set(area, (s.areaTotals.get(area) || 0) + amt);
  }

  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    const d = extractIsoDate(ret.returnDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const pCode = normKey(ret.partyCode);
    const smName = (pCode && lookups.primarySalesmanByCode.get(pCode)) || 'Unassigned';
    const s = ensure(smName);
    s.returnsAmount += Number(ret.totalAmount) || 0;
  }

  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled') continue;
    const d = extractIsoDate(rv.voucherDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    if (Array.isArray(rv.partyBreakdowns) && rv.partyBreakdowns.length > 0) {
      for (const pb of rv.partyBreakdowns) {
        const s = ensure(pb.salesmanName || rv.salesmanName);
        s.recoveryAmount += Number(pb.amount) || 0;
        if (pb.custCode) s.partySet.add(normKey(pb.custCode));
      }
    } else {
      const s = ensure(rv.salesmanName);
      s.recoveryAmount += Number(rv.totalAmount) || 0;
    }
  }

  let totalNetSales = 0;
  let totalRecovery = 0;
  let totalShortfall = 0;
  const rawRows = Array.from(map.values()).map((s) => {
    const netSales = r2(s.grossSales - s.returnsAmount);
    totalNetSales += Math.max(0, netSales);
    totalRecovery += s.recoveryAmount;
    const shortfall = r2(Math.max(0, netSales - s.recoveryAmount));
    totalShortfall += shortfall;
    const recoveryPct = netSales > 0 ? r2((s.recoveryAmount / netSales) * 100) : s.recoveryAmount > 0 ? 100 : 0;
    let topArea = '-';
    let topAreaVal = 0;
    for (const [area, val] of s.areaTotals.entries()) {
      if (val > topAreaVal) {
        topAreaVal = val;
        topArea = area;
      }
    }
    let rating: SalesmanRating = 'Low Activity';
    if (netSales > 0 && recoveryPct >= 90) rating = 'Excellent';
    else if (netSales > 0 && recoveryPct >= 70) rating = 'Good';
    else if (netSales >= 50000 || shortfall >= 50000) rating = 'Needs Recovery';
    return {
      salesman: s.salesman,
      invoices: s.invoices,
      activeParties: s.partySet.size,
      units: s.units,
      bonus: s.bonus,
      grossSales: r2(s.grossSales),
      returnsAmount: r2(s.returnsAmount),
      netSales,
      recoveryAmount: r2(s.recoveryAmount),
      recoveryPct,
      shortfall,
      avgInvoice: s.invoices > 0 ? r2(s.grossSales / s.invoices) : 0,
      sharePct: 0,
      topArea,
      rating,
    };
  });

  const denom = totalNetSales || 1;
  const rows: SalesmanSummaryRow[] = rawRows
    .map((r) => ({ ...r, sharePct: r.netSales > 0 ? r2((r.netSales / denom) * 100) : 0 }))
    .sort((a, b) => b.netSales - a.netSales || b.recoveryAmount - a.recoveryAmount);

  const topRecovery = [...rows].sort((a, b) => b.recoveryAmount - a.recoveryAmount)[0];
  return {
    kpis: {
      salesmanCount: rows.length,
      totalNetSales: r2(totalNetSales),
      totalRecovery: r2(totalRecovery),
      overallRecoveryPct: totalNetSales > 0 ? r2((totalRecovery / totalNetSales) * 100) : 0,
      totalShortfall: r2(totalShortfall),
      topSalesman: rows[0]?.salesman || '-',
      topRecoverySalesman: topRecovery?.salesman || '-',
    },
    rows,
  };
}

/* -------------------------------------------------------------------------- */
/* 10. Area-wise / City-wise Summary                                          */
/* -------------------------------------------------------------------------- */
export interface AreaSummaryRow {
  area: string;
  city: string;
  partyCount: number;
  activeParties: number;
  invoices: number;
  salesAmount: number;
  returnsAmount: number;
  netSales: number;
  recoveryAmount: number;
  recoveryPct: number;
  receivableBalance: number;
  stuckBalance: number;
  topSalesman: string;
  sharePct: number;
}

export interface AreaSummaryResult {
  granularity: 'area' | 'city';
  kpis: {
    areaCount: number;
    totalNetSales: number;
    totalRecovery: number;
    overallRecoveryPct: number;
    totalReceivable: number;
    totalStuckBalance: number;
    topAreaName: string;
    topPendingAreaName: string;
  };
  rows: AreaSummaryRow[];
}

export function buildAreaSummaryReport(
  input: DevotechReportsInput,
  fromIso = '',
  toIso = '',
  granularity: 'area' | 'city' = 'area'
): AreaSummaryResult {
  const lookups = buildCustomerLookups(input, granularity);
  interface AAcc {
    area: string;
    city: string;
    partySet: Set<string>;
    activeSet: Set<string>;
    smTotals: Map<string, number>;
    invoices: number;
    salesAmount: number;
    returnsAmount: number;
    recoveryAmount: number;
    receivableBalance: number;
    stuckBalance: number;
  }
  const map = new Map<string, AAcc>();
  const ensure = (areaRaw: string, cityRaw?: string): AAcc => {
    const area = areaRaw || 'UNASSIGNED';
    let row = map.get(area);
    if (!row) {
      row = {
        area,
        city: cityRaw || extractAreaLabel(area, 'city'),
        partySet: new Set<string>(),
        activeSet: new Set<string>(),
        smTotals: new Map<string, number>(),
        invoices: 0,
        salesAmount: 0,
        returnsAmount: 0,
        recoveryAmount: 0,
        receivableBalance: 0,
        stuckBalance: 0,
      };
      map.set(area, row);
    }
    return row;
  };

  // Track which parties paid in this period (for stuck balance)
  const paidParties = new Set<string>();
  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled') continue;
    const d = extractIsoDate(rv.voucherDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    if (Array.isArray(rv.partyBreakdowns) && rv.partyBreakdowns.length > 0) {
      for (const pb of rv.partyBreakdowns) {
        const pCode = normKey(pb.custCode);
        if (pCode && (Number(pb.amount) || 0) > 0) paidParties.add(pCode);
        const area = (pCode && lookups.areaByCode.get(pCode)) || extractAreaLabel(pb.city || pb.area, granularity);
        const city = (pCode && lookups.cityByCode.get(pCode)) || extractAreaLabel(pb.city || pb.area, 'city');
        const row = ensure(area, city);
        row.recoveryAmount += Number(pb.amount) || 0;
        if (pCode) row.activeSet.add(pCode);
      }
    }
  }

  for (const c of input.customers) {
    const pCode = normKey(c.custCode || c.id);
    const area = extractAreaLabel(c.address, granularity);
    const city = extractAreaLabel(c.address, 'city');
    const row = ensure(area, city);
    if (pCode) row.partySet.add(pCode);
    const bal = Math.max(0, Number(c.balance) || 0);
    row.receivableBalance += bal;
    if (bal > 0 && pCode && !paidParties.has(pCode)) row.stuckBalance += bal;
  }

  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const d = extractIsoDate(inv.issueDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const pCode = normKey(inv.partyCode || inv.customerId);
    const area = (pCode && lookups.areaByCode.get(pCode)) || extractAreaLabel(inv.partyAddress, granularity);
    const city = (pCode && lookups.cityByCode.get(pCode)) || extractAreaLabel(inv.partyAddress, 'city');
    const row = ensure(area, city);
    const amt = Number(inv.totalAmount) || 0;
    row.invoices += 1;
    row.salesAmount += amt;
    if (pCode) row.activeSet.add(pCode);
    const sm = String(inv.salesmanName || '').trim();
    if (sm) row.smTotals.set(sm, (row.smTotals.get(sm) || 0) + amt);
  }

  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    const d = extractIsoDate(ret.returnDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const pCode = normKey(ret.partyCode);
    const area = (pCode && lookups.areaByCode.get(pCode)) || 'UNASSIGNED';
    const city = (pCode && lookups.cityByCode.get(pCode)) || 'UNASSIGNED';
    const row = ensure(area, city);
    row.returnsAmount += Number(ret.totalAmount) || 0;
  }

  let totalNetSales = 0;
  let totalRecovery = 0;
  let totalReceivable = 0;
  let totalStuckBalance = 0;

  const rawRows = Array.from(map.values()).map((a) => {
    const netSales = r2(a.salesAmount - a.returnsAmount);
    totalNetSales += Math.max(0, netSales);
    totalRecovery += a.recoveryAmount;
    totalReceivable += a.receivableBalance;
    totalStuckBalance += a.stuckBalance;
    let topSalesman = '-';
    let topSmVal = 0;
    for (const [sm, v] of a.smTotals.entries()) {
      if (v > topSmVal) {
        topSmVal = v;
        topSalesman = sm;
      }
    }
    return {
      area: a.area,
      city: a.city,
      partyCount: a.partySet.size,
      activeParties: a.activeSet.size,
      invoices: a.invoices,
      salesAmount: r2(a.salesAmount),
      returnsAmount: r2(a.returnsAmount),
      netSales,
      recoveryAmount: r2(a.recoveryAmount),
      recoveryPct: netSales > 0 ? r2((a.recoveryAmount / netSales) * 100) : a.recoveryAmount > 0 ? 100 : 0,
      receivableBalance: r2(a.receivableBalance),
      stuckBalance: r2(a.stuckBalance),
      topSalesman,
      sharePct: 0,
    };
  });

  const denom = totalNetSales || 1;
  const rows: AreaSummaryRow[] = rawRows
    .map((r) => ({ ...r, sharePct: r.netSales > 0 ? r2((r.netSales / denom) * 100) : 0 }))
    .filter((r) => r.netSales > 0 || r.recoveryAmount > 0 || r.receivableBalance > 0)
    .sort((a, b) => b.netSales - a.netSales || b.receivableBalance - a.receivableBalance);

  const topPending = [...rows].sort((a, b) => b.stuckBalance - a.stuckBalance)[0];
  return {
    granularity,
    kpis: {
      areaCount: rows.length,
      totalNetSales: r2(totalNetSales),
      totalRecovery: r2(totalRecovery),
      overallRecoveryPct: totalNetSales > 0 ? r2((totalRecovery / totalNetSales) * 100) : 0,
      totalReceivable: r2(totalReceivable),
      totalStuckBalance: r2(totalStuckBalance),
      topAreaName: rows[0]?.area || '-',
      topPendingAreaName: topPending?.area || '-',
    },
    rows,
  };
}

/* -------------------------------------------------------------------------- */
/* 11. Company-wise Full Summary (Sales + Bonus + Disc + Returns + Expiry)    */
/* -------------------------------------------------------------------------- */
export interface CompanySummaryRow {
  company: string;
  lines: number;
  partiesCovered: number;
  units: number;
  bonus: number;
  bonusPct: number;
  grossSales: number;
  discount: number;
  discountPct: number;
  netSales: number;
  returnsAmount: number;
  afterReturnNet: number;
  sharePct: number;
  topProduct: string;
  expiryRiskValue: number;
}

export interface CompanySummaryResult {
  kpis: {
    companyCount: number;
    totalNetSales: number;
    totalDiscount: number;
    totalBonus: number;
    totalReturns: number;
    totalExpiryRisk: number;
  };
  rows: CompanySummaryRow[];
}

export function buildCompanySummaryReport(
  input: DevotechReportsInput,
  fromIso = '',
  toIso = '',
  refDateIso = ''
): CompanySummaryResult {
  const refDate = extractIsoDate(refDateIso) || getAvailableReportDates(input).latestDate;
  interface CAcc {
    company: string;
    lines: number;
    partySet: Set<string>;
    prodTotals: Map<string, number>;
    units: number;
    bonus: number;
    discount: number;
    netSales: number;
    returnsAmount: number;
    expiryRiskValue: number;
  }
  const map = new Map<string, CAcc>();
  const ensure = (raw?: string): CAcc => {
    const company = String(raw || 'GENERAL').trim() || 'GENERAL';
    let row = map.get(company);
    if (!row) {
      row = {
        company,
        lines: 0,
        partySet: new Set<string>(),
        prodTotals: new Map<string, number>(),
        units: 0,
        bonus: 0,
        discount: 0,
        netSales: 0,
        returnsAmount: 0,
        expiryRiskValue: 0,
      };
      map.set(company, row);
    }
    return row;
  };

  for (const s of input.distributionSales) {
    const d = extractIsoDate(s.isoDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const c = ensure(s.company);
    const net = Number(s.netValue) || 0;
    c.lines += 1;
    c.units += Number(s.unit) || 0;
    c.bonus += Number(s.bonus) || 0;
    c.discount += Number(s.discount) || 0;
    c.netSales += net;
    if (s.custCode) c.partySet.add(normKey(s.custCode));
    const pName = String(s.prodName || s.prodCode || '').trim();
    if (pName) c.prodTotals.set(pName, (c.prodTotals.get(pName) || 0) + net);
  }

  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    const d = extractIsoDate(ret.returnDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const c = ensure(ret.company);
    c.returnsAmount += Number(ret.totalAmount) || 0;
  }

  for (const b of input.stockBatches) {
    const units = Number(b.closingUnits) || 0;
    if (units <= 0) continue;
    const exp = extractIsoDate(b.expiryDate);
    if (!exp) continue;
    const daysLeft = daysBetweenIso(refDate, exp);
    if (daysLeft > 180) continue;
    const rate = Number(b.tp) || Number(b.batchPrice) || Number(b.mrp) || 0;
    const c = ensure(b.company);
    c.expiryRiskValue += units * rate;
  }

  let totalNetSales = 0;
  let totalDiscount = 0;
  let totalBonus = 0;
  let totalReturns = 0;
  let totalExpiryRisk = 0;

  const rawRows = Array.from(map.values()).map((c) => {
    const grossSales = r2(c.netSales + c.discount);
    const afterReturnNet = r2(c.netSales - c.returnsAmount);
    totalNetSales += Math.max(0, c.netSales);
    totalDiscount += c.discount;
    totalBonus += c.bonus;
    totalReturns += c.returnsAmount;
    totalExpiryRisk += c.expiryRiskValue;
    let topProduct = '-';
    let topVal = 0;
    for (const [p, v] of c.prodTotals.entries()) {
      if (v > topVal) {
        topVal = v;
        topProduct = p;
      }
    }
    return {
      company: c.company,
      lines: c.lines,
      partiesCovered: c.partySet.size,
      units: c.units,
      bonus: c.bonus,
      bonusPct: c.units + c.bonus > 0 ? r2((c.bonus / (c.units + c.bonus)) * 100) : 0,
      grossSales,
      discount: r2(c.discount),
      discountPct: grossSales > 0 ? r2((c.discount / grossSales) * 100) : 0,
      netSales: r2(c.netSales),
      returnsAmount: r2(c.returnsAmount),
      afterReturnNet,
      sharePct: 0,
      topProduct,
      expiryRiskValue: r2(c.expiryRiskValue),
    };
  });

  const denom = totalNetSales || 1;
  const rows: CompanySummaryRow[] = rawRows
    .map((r) => ({ ...r, sharePct: r.netSales > 0 ? r2((r.netSales / denom) * 100) : 0 }))
    .filter((r) => r.netSales > 0 || r.returnsAmount > 0 || r.expiryRiskValue > 0)
    .sort((a, b) => b.netSales - a.netSales || b.expiryRiskValue - a.expiryRiskValue);

  return {
    kpis: {
      companyCount: rows.length,
      totalNetSales: r2(totalNetSales),
      totalDiscount: r2(totalDiscount),
      totalBonus,
      totalReturns: r2(totalReturns),
      totalExpiryRisk: r2(totalExpiryRisk),
    },
    rows,
  };
}

/* -------------------------------------------------------------------------- */
/* 12. Recovery Action & Follow-Up Queue                                      */
/* -------------------------------------------------------------------------- */
export type RecoveryPriority = 'Critical' | 'High' | 'Medium' | 'Watch';

export interface RecoveryActionRow {
  custCode: string;
  custName: string;
  phone: string;
  area: string;
  salesmanName: string;
  balance: number;
  creditLimit: number;
  periodSales: number;
  periodRecovery: number;
  recoveryPct: number;
  lastRecoveryDate: string;
  daysSinceRecovery: number | null;
  lastSaleDate: string;
  priority: RecoveryPriority;
  actionNote: string;
}

export interface RecoveryActionResult {
  refDate: string;
  kpis: {
    totalPending: number;
    partyCount: number;
    criticalAmount: number;
    criticalCount: number;
    zeroRecoveryAmount: number;
    zeroRecoveryCount: number;
    periodRecoveredTotal: number;
  };
  bySalesmanShortfall: Array<{ salesman: string; partyCount: number; pendingBalance: number; zeroRecParties: number; periodRecovery: number }>;
  byAreaPending: Array<{ area: string; partyCount: number; pendingBalance: number; zeroRecParties: number; periodRecovery: number }>;
  rows: RecoveryActionRow[];
}

export function buildRecoveryActionReport(
  input: DevotechReportsInput,
  fromIso = '',
  toIso = '',
  minBalance = 1000
): RecoveryActionResult {
  const refDate = extractIsoDate(toIso) || getAvailableReportDates(input).latestDate;
  const lookups = buildCustomerLookups(input, 'area');

  const salesByParty = new Map<string, number>();
  const lastSaleByParty = new Map<string, string>();
  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const d = extractIsoDate(inv.issueDate);
    const k = normKey(inv.partyCode || inv.customerId);
    if (!k) continue;
    if (d && (!lastSaleByParty.get(k) || d > lastSaleByParty.get(k)!)) lastSaleByParty.set(k, d);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    salesByParty.set(k, (salesByParty.get(k) || 0) + (Number(inv.totalAmount) || 0));
  }

  const recByParty = new Map<string, number>();
  const lastRecByParty = new Map<string, string>();
  let periodRecoveredTotal = 0;
  for (const rv of input.recoveryVouchers) {
    if (rv.status === 'cancelled' || !Array.isArray(rv.partyBreakdowns)) continue;
    const d = extractIsoDate(rv.voucherDate);
    for (const pb of rv.partyBreakdowns) {
      const k = normKey(pb.custCode);
      if (!k) continue;
      const amt = Number(pb.amount) || 0;
      if (d && amt > 0 && (!lastRecByParty.get(k) || d > lastRecByParty.get(k)!)) lastRecByParty.set(k, d);
      if (!inIsoRange(d, fromIso, toIso)) continue;
      recByParty.set(k, (recByParty.get(k) || 0) + amt);
      periodRecoveredTotal += amt;
    }
  }

  const rows: RecoveryActionRow[] = [];
  const smMap = new Map<string, { salesman: string; partyCount: number; pendingBalance: number; zeroRecParties: number; periodRecovery: number }>();
  const areaMap = new Map<string, { area: string; partyCount: number; pendingBalance: number; zeroRecParties: number; periodRecovery: number }>();

  let totalPending = 0;
  let criticalAmount = 0;
  let criticalCount = 0;
  let zeroRecoveryAmount = 0;
  let zeroRecoveryCount = 0;

  for (const c of input.customers) {
    const bal = r2(Number(c.balance) || 0);
    if (bal < minBalance) continue;
    const k = normKey(c.custCode || c.id);
    const sales = r2(salesByParty.get(k) || 0);
    const rec = r2(recByParty.get(k) || 0);
    const exposure = Math.max(bal + rec, sales);
    const recPct = exposure > 0 ? r2((rec / exposure) * 100) : 0;
    const lastRec = lastRecByParty.get(k) || '';
    const lastSale = lastSaleByParty.get(k) || '';
    const daysSinceRecovery = lastRec ? daysBetweenIso(lastRec, refDate) : null;
    const area = lookups.areaByCode.get(k) || extractAreaLabel(c.address, 'area');
    const salesmanName = lookups.primarySalesmanByCode.get(k) || 'Unassigned';
    const limit = Number(c.creditLimit) || 0;

    let priority: RecoveryPriority = 'Watch';
    let actionNote = 'Routine follow-up';
    if (c.status !== 'active' || c.cashOnly) {
      priority = 'Critical';
      actionNote = 'Frozen/Cash-only — Stop credit, collect full balance';
    } else if (rec === 0 && bal >= 25000) {
      priority = 'Critical';
      actionNote = 'High balance, 0 recovery in period — Immediate visit';
    } else if (limit > 0 && bal > limit) {
      priority = 'High';
      actionNote = 'Over credit limit — Collect excess before next bill';
    } else if (rec === 0) {
      priority = 'High';
      actionNote = 'No recovery in period — Call / WhatsApp reminder';
    } else if (recPct < 40) {
      priority = 'Medium';
      actionNote = 'Partial recovery (<40%) — Schedule balance payment';
    }

    totalPending += bal;
    if (priority === 'Critical') {
      criticalAmount += bal;
      criticalCount += 1;
    }
    if (rec === 0) {
      zeroRecoveryAmount += bal;
      zeroRecoveryCount += 1;
    }

    const smRow = smMap.get(salesmanName) || { salesman: salesmanName, partyCount: 0, pendingBalance: 0, zeroRecParties: 0, periodRecovery: 0 };
    smRow.partyCount += 1;
    smRow.pendingBalance = r2(smRow.pendingBalance + bal);
    if (rec === 0) smRow.zeroRecParties += 1;
    smRow.periodRecovery = r2(smRow.periodRecovery + rec);
    smMap.set(salesmanName, smRow);

    const aRow = areaMap.get(area) || { area, partyCount: 0, pendingBalance: 0, zeroRecParties: 0, periodRecovery: 0 };
    aRow.partyCount += 1;
    aRow.pendingBalance = r2(aRow.pendingBalance + bal);
    if (rec === 0) aRow.zeroRecParties += 1;
    aRow.periodRecovery = r2(aRow.periodRecovery + rec);
    areaMap.set(area, aRow);

    rows.push({
      custCode: c.custCode || c.id,
      custName: c.name || c.company,
      phone: lookups.phoneByCode.get(k) || c.phone || '',
      area,
      salesmanName,
      balance: bal,
      creditLimit: limit,
      periodSales: sales,
      periodRecovery: rec,
      recoveryPct: recPct,
      lastRecoveryDate: lastRec,
      daysSinceRecovery,
      lastSaleDate: lastSale,
      priority,
      actionNote,
    });
  }

  const pRank: Record<RecoveryPriority, number> = { Critical: 0, High: 1, Medium: 2, Watch: 3 };
  rows.sort((a, b) => pRank[a.priority] - pRank[b.priority] || b.balance - a.balance);

  return {
    refDate,
    kpis: {
      totalPending: r2(totalPending),
      partyCount: rows.length,
      criticalAmount: r2(criticalAmount),
      criticalCount,
      zeroRecoveryAmount: r2(zeroRecoveryAmount),
      zeroRecoveryCount,
      periodRecoveredTotal: r2(periodRecoveredTotal),
    },
    bySalesmanShortfall: Array.from(smMap.values()).sort((a, b) => b.pendingBalance - a.pendingBalance),
    byAreaPending: Array.from(areaMap.values()).sort((a, b) => b.pendingBalance - a.pendingBalance),
    rows,
  };
}

export function formatRecoveryReminderText(companyName: string, row: RecoveryActionRow): string {
  const lines = [
    `Assalam-o-Alaikum *${row.custName}* (Code: ${row.custCode})`,
    `Ye ${companyName} ki taraf se aap ke account ki mukhtasir reminder hai:`,
    `• Pending Balance: *Rs. ${Math.round(row.balance).toLocaleString()}*`,
    row.lastRecoveryDate ? `• Last Payment: ${row.lastRecoveryDate}` : '• Recent Recovery: Pending',
    `Barah-e-karam apni payment schedule confirm kar dein. Shukriya!`,
  ];
  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/* 13. All Sales Register (Item-Level & Invoice-Level)                        */
/* -------------------------------------------------------------------------- */
export interface AllSalesFilters {
  mode: 'items' | 'invoices';
  fromIso?: string;
  toIso?: string;
  company?: string;
  salesman?: string;
  area?: string;
  search?: string;
}

export interface AllSalesRegisterResult {
  mode: 'items' | 'invoices';
  totals: {
    count: number;
    uniqueParties: number;
    totalUnits: number;
    totalBonus: number;
    totalDiscount: number;
    totalNet: number;
  };
  filterOptions: {
    companies: string[];
    salesmen: string[];
    areas: string[];
  };
  itemRows: Array<{
    id: string;
    date: string;
    invoiceNo: string;
    company: string;
    custCode: string;
    custName: string;
    area: string;
    salesman: string;
    prodName: string;
    batch: string;
    units: number;
    bonus: number;
    rate: number;
    discount: number;
    netValue: number;
  }>;
  invoiceRows: Array<{
    id: string;
    date: string;
    invoiceNumber: string;
    partyCode: string;
    customerName: string;
    area: string;
    salesman: string;
    itemCount: number;
    units: number;
    bonus: number;
    discount: number;
    totalAmount: number;
  }>;
}

export function buildAllSalesRegister(
  input: DevotechReportsInput,
  filters: AllSalesFilters
): AllSalesRegisterResult {
  const lookups = buildCustomerLookups(input, 'area');
  const compSet = new Set<string>();
  const smSet = new Set<string>();
  const areaSet = new Set<string>();

  for (const s of input.distributionSales) {
    if (s.company) compSet.add(s.company.trim());
    if (s.bookerName) smSet.add(s.bookerName.trim());
    if (s.custAdd2) areaSet.add(extractAreaLabel(s.custAdd2, 'area'));
  }
  for (const i of input.invoices) {
    if (i.salesmanName) smSet.add(i.salesmanName.trim());
    if (i.partyAddress) areaSet.add(extractAreaLabel(i.partyAddress, 'area'));
  }

  const fComp = normKey(filters.company);
  const fSm = normKey(filters.salesman);
  const fArea = normKey(filters.area);
  const q = String(filters.search || '').trim().toLowerCase();

  const partySet = new Set<string>();
  let totalUnits = 0;
  let totalBonus = 0;
  let totalDiscount = 0;
  let totalNet = 0;

  if (filters.mode === 'invoices') {
    const invoiceRows: AllSalesRegisterResult['invoiceRows'] = [];
    for (const inv of input.invoices) {
      if (inv.status === 'void') continue;
      const d = extractIsoDate(inv.issueDate);
      if (!inIsoRange(d, filters.fromIso, filters.toIso)) continue;
      const pCode = normKey(inv.partyCode || inv.customerId);
      const area = (pCode && lookups.areaByCode.get(pCode)) || extractAreaLabel(inv.partyAddress, 'area');
      const sm = String(inv.salesmanName || 'Unassigned').trim();
      if (fSm && fSm !== 'ALL' && normKey(sm) !== fSm) continue;
      if (fArea && fArea !== 'ALL' && normKey(area) !== fArea) continue;
      if (
        q &&
        !String(inv.invoiceNumber || '').toLowerCase().includes(q) &&
        !String(inv.customerName || '').toLowerCase().includes(q) &&
        !String(inv.partyCode || '').toLowerCase().includes(q) &&
        !sm.toLowerCase().includes(q) &&
        !area.toLowerCase().includes(q)
      ) {
        continue;
      }
      const amt = Number(inv.totalAmount) || 0;
      const units = Number(inv.totalUnits) || 0;
      const bonus = Number(inv.totalBonus) || 0;
      const disc = Number(inv.discountTotal) || 0;
      totalUnits += units;
      totalBonus += bonus;
      totalDiscount += disc;
      totalNet += amt;
      if (pCode) partySet.add(pCode);
      invoiceRows.push({
        id: inv.id,
        date: d,
        invoiceNumber: inv.invoiceNumber,
        partyCode: inv.partyCode || '',
        customerName: inv.customerName,
        area,
        salesman: sm,
        itemCount: Number(inv.itemCount) || 0,
        units,
        bonus,
        discount: disc,
        totalAmount: amt,
      });
    }
    invoiceRows.sort((a, b) => b.date.localeCompare(a.date) || b.totalAmount - a.totalAmount);
    return {
      mode: 'invoices',
      totals: {
        count: invoiceRows.length,
        uniqueParties: partySet.size,
        totalUnits,
        totalBonus,
        totalDiscount: r2(totalDiscount),
        totalNet: r2(totalNet),
      },
      filterOptions: {
        companies: Array.from(compSet).sort(),
        salesmen: Array.from(smSet).sort(),
        areas: Array.from(areaSet).sort(),
      },
      itemRows: [],
      invoiceRows,
    };
  }

  const itemRows: AllSalesRegisterResult['itemRows'] = [];
  for (const s of input.distributionSales) {
    const d = extractIsoDate(s.isoDate);
    if (!inIsoRange(d, filters.fromIso, filters.toIso)) continue;
    const comp = String(s.company || 'GENERAL').trim() || 'GENERAL';
    const sm = String(s.bookerName || 'Unassigned').trim() || 'Unassigned';
    const pCode = normKey(s.custCode);
    const area = (pCode && lookups.areaByCode.get(pCode)) || extractAreaLabel(s.custAdd2, 'area');
    if (fComp && fComp !== 'ALL' && normKey(comp) !== fComp) continue;
    if (fSm && fSm !== 'ALL' && normKey(sm) !== fSm) continue;
    if (fArea && fArea !== 'ALL' && normKey(area) !== fArea) continue;
    if (
      q &&
      !String(s.prodName || '').toLowerCase().includes(q) &&
      !String(s.custName || '').toLowerCase().includes(q) &&
      !String(s.invoiceNo || '').toLowerCase().includes(q) &&
      !String(s.batch || '').toLowerCase().includes(q) &&
      !comp.toLowerCase().includes(q)
    ) {
      continue;
    }
    const units = Number(s.unit) || 0;
    const bonus = Number(s.bonus) || 0;
    const disc = Number(s.discount) || 0;
    const net = Number(s.netValue) || 0;
    totalUnits += units;
    totalBonus += bonus;
    totalDiscount += disc;
    totalNet += net;
    if (pCode) partySet.add(pCode);
    itemRows.push({
      id: s.id,
      date: d,
      invoiceNo: s.invoiceNo,
      company: comp,
      custCode: s.custCode,
      custName: s.custName,
      area,
      salesman: sm,
      prodName: s.prodName,
      batch: s.batch || '',
      units,
      bonus,
      rate: Number(s.price) || Number(s.tradePrice) || 0,
      discount: disc,
      netValue: net,
    });
  }
  itemRows.sort((a, b) => b.date.localeCompare(a.date) || b.netValue - a.netValue);
  return {
    mode: 'items',
    totals: {
      count: itemRows.length,
      uniqueParties: partySet.size,
      totalUnits,
      totalBonus,
      totalDiscount: r2(totalDiscount),
      totalNet: r2(totalNet),
    },
    filterOptions: {
      companies: Array.from(compSet).sort(),
      salesmen: Array.from(smSet).sort(),
      areas: Array.from(areaSet).sort(),
    },
    itemRows,
    invoiceRows: [],
  };
}

/* -------------------------------------------------------------------------- */
/* 14. Enhanced Expiry Intimation Helpers                                     */
/* -------------------------------------------------------------------------- */
export interface ExpiryProductSummaryRow {
  company: string;
  prodCode: string;
  prodName: string;
  batchCount: number;
  earliestExpiry: string;
  totalUnits: number;
  totalRiskValue: number;
}

export function getExpiryProductSummary(result: ExpiryIntimationResult): ExpiryProductSummaryRow[] {
  const map = new Map<string, ExpiryProductSummaryRow>();
  for (const r of result.rows) {
    const k = `${normKey(r.company)}::${normKey(r.prodCode || r.prodName)}`;
    const cur = map.get(k) || {
      company: r.company,
      prodCode: r.prodCode,
      prodName: r.prodName,
      batchCount: 0,
      earliestExpiry: r.expiryDate,
      totalUnits: 0,
      totalRiskValue: 0,
    };
    cur.batchCount += 1;
    if (r.expiryDate && r.expiryDate < cur.earliestExpiry) cur.earliestExpiry = r.expiryDate;
    cur.totalUnits += r.closingUnits + r.closingBonus;
    cur.totalRiskValue = r2(cur.totalRiskValue + r.valueAtRisk);
    map.set(k, cur);
  }
  return Array.from(map.values()).sort((a, b) => b.totalRiskValue - a.totalRiskValue);
}

export function formatCompanyExpiryClaimText(
  distributorName: string,
  targetCompany: string,
  result: ExpiryIntimationResult,
  maxRows = 50
): string {
  const filteredRows = result.rows.filter((r) => normKey(r.company) === normKey(targetCompany));
  const expVal = r2(filteredRows.filter((r) => r.daysLeft < 0).reduce((s, r) => s + r.valueAtRisk, 0));
  const d90Val = r2(filteredRows.filter((r) => r.daysLeft >= 0 && r.daysLeft <= 90).reduce((s, r) => s + r.valueAtRisk, 0));
  const d180Val = r2(filteredRows.filter((r) => r.daysLeft > 90 && r.daysLeft <= 180).reduce((s, r) => s + r.valueAtRisk, 0));
  const totalVal = r2(expVal + d90Val + d180Val);

  const lines = [
    `*EXPIRY / NEAR-EXPIRY INTIMATION & CLAIM*`,
    `To: *${targetCompany}*`,
    `From: *${distributorName}*`,
    `Date: ${result.refDate}`,
    ``,
    `Total Batches: ${filteredRows.length} | Total Value: *Rs. ${Math.round(totalVal).toLocaleString()}*`,
    `• Already Expired: Rs. ${Math.round(expVal).toLocaleString()}`,
    `• Near Expiry (0–90d): Rs. ${Math.round(d90Val).toLocaleString()}`,
    `• Watch (91–180d): Rs. ${Math.round(d180Val).toLocaleString()}`,
    `---`,
  ];
  filteredRows.slice(0, maxRows).forEach((r, idx) => {
    lines.push(
      `${idx + 1}. ${r.prodName} | Batch: ${r.batchCode} | Exp: ${r.expiryDate} (${r.daysLeft < 0 ? 'EXPIRED' : `${r.daysLeft}d`}) | Qty: ${r.closingUnits}+${r.closingBonus} | Rs. ${Math.round(r.valueAtRisk).toLocaleString()}`
    );
  });
  if (filteredRows.length > maxRows) {
    lines.push(`... +${filteredRows.length - maxRows} more batches.`);
  }
  lines.push('', `Barah-e-karam expiry pickup / claim replacement confirm kar dein. Shukriya!`);
  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/* 14. Devotech AccountOn / Sale Type Filter & Reconciliation                 */
/* -------------------------------------------------------------------------- */
export type InvoiceAccountKind = 'party' | 'med_rep' | 'fake' | 'saleman';
export type SaleScope = 'excl_fake' | 'party_only' | 'all' | 'med_rep' | 'fake' | 'saleman';

export const SALE_SCOPE_LABELS: Record<SaleScope, string> = {
  excl_fake: 'Excl. Fake',
  party_only: 'Party Only',
  all: 'All (Incl. Fake)',
  med_rep: 'Med.Rep. Only',
  fake: 'Fake Only',
  saleman: 'Saleman Only',
};

export function classifyInvoiceAccountOn(inv: Pick<Invoice, 'accountOn' | 'notes'>): InvoiceAccountKind {
  const acc = String(inv.accountOn || '').trim().toLowerCase();
  const note = String(inv.notes || '').trim().toLowerCase();
  if (acc === 'fake' || note.startsWith('accounton: fake')) return 'fake';
  if (note.startsWith('accounton: med.rep') || note.startsWith('accounton: medrep')) return 'med_rep';
  if (note.startsWith('accounton: saleman') || note.startsWith('accounton: salesman') || note.startsWith('accounton: booker')) {
    return 'saleman';
  }
  return 'party';
}

export function classifySaleFlag(sale: Pick<DistributionSale, 'flag'>): InvoiceAccountKind {
  const f = String(sale.flag || '').trim().toLowerCase();
  if (f === 'fake') return 'fake';
  if (f.includes('med')) return 'med_rep';
  if (f === 'saleman' || f === 'salesman' || f === 'booker') return 'saleman';
  return 'party';
}

export function matchesSaleScope(kind: InvoiceAccountKind, scope: SaleScope): boolean {
  if (scope === 'all') return true;
  if (scope === 'excl_fake') return kind !== 'fake';
  if (scope === 'party_only') return kind === 'party';
  return kind === scope;
}

export function filterReportsInputBySaleScope(
  input: DevotechReportsInput,
  scope: SaleScope
): DevotechReportsInput {
  if (scope === 'all') return input;
  return {
    ...input,
    invoices: input.invoices.filter((i) => matchesSaleScope(classifyInvoiceAccountOn(i), scope)),
    distributionSales: input.distributionSales.filter((s) => matchesSaleScope(classifySaleFlag(s), scope)),
  };
}

export interface SalesBreakdownResult {
  fromIso: string;
  toIso: string;
  party: number;
  medRep: number;
  saleman: number;
  fake: number;
  exclFake: number;
  allTotal: number;
  returnsTotal: number;
  partyAfterReturn: number;
  exclFakeAfterReturn: number;
  allAfterReturn: number;
  partyCount: number;
  medRepCount: number;
  salemanCount: number;
  fakeCount: number;
  totalCount: number;
}

export function computeSalesBreakdown(
  input: Pick<DevotechReportsInput, 'invoices' | 'pharmaReturns'>,
  fromIso = '',
  toIso = ''
): SalesBreakdownResult {
  let party = 0;
  let medRep = 0;
  let saleman = 0;
  let fake = 0;
  let partyCount = 0;
  let medRepCount = 0;
  let salemanCount = 0;
  let fakeCount = 0;

  for (const inv of input.invoices) {
    if (inv.status === 'void') continue;
    const d = extractIsoDate(inv.issueDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    const amt = Number(inv.totalAmount) || 0;
    const kind = classifyInvoiceAccountOn(inv);
    if (kind === 'fake') {
      fake += amt;
      fakeCount += 1;
    } else if (kind === 'med_rep') {
      medRep += amt;
      medRepCount += 1;
    } else if (kind === 'saleman') {
      saleman += amt;
      salemanCount += 1;
    } else {
      party += amt;
      partyCount += 1;
    }
  }

  let returnsTotal = 0;
  for (const ret of input.pharmaReturns) {
    if (ret.status === 'rejected' || ret.returnType === 'company_return') continue;
    const d = extractIsoDate(ret.returnDate);
    if (!inIsoRange(d, fromIso, toIso)) continue;
    returnsTotal += Number(ret.totalAmount) || 0;
  }

  const p = r2(party);
  const mr = r2(medRep);
  const sm = r2(saleman);
  const fk = r2(fake);
  const ret = r2(returnsTotal);
  const exclFake = r2(p + mr + sm);
  const allTotal = r2(exclFake + fk);

  return {
    fromIso,
    toIso,
    party: p,
    medRep: mr,
    saleman: sm,
    fake: fk,
    exclFake,
    allTotal,
    returnsTotal: ret,
    partyAfterReturn: r2(p - ret),
    exclFakeAfterReturn: r2(exclFake - ret),
    allAfterReturn: r2(allTotal - ret),
    partyCount,
    medRepCount,
    salemanCount,
    fakeCount,
    totalCount: partyCount + medRepCount + salemanCount + fakeCount,
  };
}


