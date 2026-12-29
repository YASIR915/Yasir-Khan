import {
  AccountOnMode,
  CashBookEntry,
  Customer,
  DistributionSale,
  Invoice,
  PartyLedgerNote,
  RecoveryVoucher,
  SalesRep,
} from '../types/erp';
import {
  buildUnifiedPartyList,
  findPartyInDirectory,
  resolveCashBookParties,
  resolveDistributionSaleParties,
  resolveInvoiceParties,
  UnifiedParty,
} from './dualAccount';

export type InvoiceBalanceFilter = 'ALL' | 'UNPAID' | 'PAID';

export interface UnifiedRecoveryInvoice {
  invoiceKey: string;
  source: 'manual_invoice' | 'distribution';
  sourceId: string;
  invoiceNo: string;
  issueDate: string;
  dueDate: string;
  remainingDays: number;
  overdueDays: number;
  custCode: string;
  custName: string;
  ledgerCustCode: string;
  ledgerCustName: string;
  accountOn: AccountOnMode;
  settlementPartyId: string;
  settlementPartyCode: string;
  settlementPartyName: string;
  settlementPartyType?: string;
  area: string;
  city: string;
  region: string;
  salesmanId?: string;
  salesmanCode: string;
  salesmanName: string;
  companies: string[];
  originalAmount: number;
  receivedAmount: number;
  advanceAmount: number;
  outstandingAmount: number;
  balanceStatus: 'PAID' | 'UNPAID';
  rawInvoice?: Invoice;
  rawDistRows?: DistributionSale[];
}

export interface PartyLedgerRow {
  id: string;
  date: string;
  voucherNo: string;
  txType:
    | 'Opening Balance'
    | 'Sale Invoice'
    | 'Cash Receipt'
    | 'Sales Return'
    | 'Debit Note'
    | 'Credit Note'
    | 'Adjustment';
  particulars: string;
  accountOn: AccountOnMode;
  originalPartyCode: string;
  originalPartyName: string;
  settlementPartyName: string;
  salesmanName: string;
  area: string;
  city: string;
  debit: number;
  credit: number;
  runningBalance: number;
  sourceKind: 'opening_bf' | 'manual_invoice' | 'dist_invoice' | 'recovery_voucher' | 'ledger_note' | 'cashbook';
  sourceId: string;
  status?: 'posted' | 'cancelled';
}

export interface PartyLedgerResult {
  partyCode: string;
  partyName: string;
  accountOn: AccountOnMode;
  settlementPartyName: string;
  area: string;
  city: string;
  region: string;
  openingBalance: number;
  totalSales: number;
  totalReceipts: number;
  totalReturns: number;
  totalDebitNotes: number;
  totalCreditNotes: number;
  totalAdjustments: number;
  closingBalance: number;
  rows: PartyLedgerRow[];
}

export interface PartyBalanceReportRow {
  custCode: string;
  custName: string;
  accountOn: AccountOnMode;
  settlementPartyName: string;
  area: string;
  city: string;
  region: string;
  salesmen: string[];
  invoiceCount: number;
  unpaidCount: number;
  openingAndDebits: number;
  totalSales: number;
  totalReceived: number;
  returnsAndCredits: number;
  outstandingAmount: number;
  overdueAmount: number;
}

export interface SalesmanPartySummaryRow {
  salesmanName: string;
  salesmanCode: string;
  custCode: string;
  custName: string;
  accountOn: AccountOnMode;
  settlementPartyName: string;
  area: string;
  city: string;
  region: string;
  invoiceCount: number;
  unpaidCount: number;
  totalSales: number;
  totalReceived: number;
  totalOutstanding: number;
  overdueAmount: number;
}

export function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function normalizeIsoDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(isoDate: string, days: number): string {
  const norm = normalizeIsoDate(isoDate);
  const [y, m, d] = norm.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = normalizeIsoDate(fromIso);
  const b = normalizeIsoDate(toIso);
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const t1 = Date.UTC(ay, am - 1, ad);
  const t2 = Date.UTC(by, bm - 1, bd);
  return Math.round((t2 - t1) / 86400000);
}

export function parsePartyGeography(
  custAdd1?: string,
  custAdd2?: string,
  address?: string
): { area: string; city: string; region: string } {
  const add1 = (custAdd1 || '').trim();
  const add2 = (custAdd2 || '').trim();
  const addrParts = (address || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const valid1 = add1 && add1.toLowerCase() !== 'unspecified' ? add1 : '';
  const valid2 = add2 && add2.toLowerCase() !== 'unspecified' ? add2 : '';

  const area = valid1 || addrParts[0] || valid2 || 'Unspecified';
  const city = valid2 || addrParts[1] || valid1 || addrParts[0] || 'Unspecified';
  const region =
    (addrParts.length >= 3 ? addrParts[addrParts.length - 1] : '') ||
    valid2 ||
    city ||
    'Unspecified';

  return { area, city, region };
}

export function resolveSalesmanIdentity(
  rawName?: string,
  rawCode?: string,
  salesReps: SalesRep[] = []
): { salesmanId?: string; salesmanCode: string; salesmanName: string } {
  const code = (rawCode || '').trim();
  const name = (rawName || '').trim();
  const codeLower = code.toLowerCase();
  const nameLower = name.toLowerCase();

  const matched = salesReps.find(
    (r) =>
      (codeLower && r.repCode.trim().toLowerCase() === codeLower) ||
      (nameLower && r.repName.trim().toLowerCase() === nameLower)
  );
  if (matched) {
    return {
      salesmanId: matched.id,
      salesmanCode: matched.repCode,
      salesmanName: matched.repName,
    };
  }

  if (name && name.toLowerCase() !== 'direct / office' && name !== '0') {
    return { salesmanCode: code || '', salesmanName: name };
  }
  if (code && code !== '0') {
    return { salesmanCode: code, salesmanName: `Salesman ${code}` };
  }
  return { salesmanCode: '0', salesmanName: 'Direct / Office' };
}

export interface EffectiveLedgerParty {
  custCode: string;
  custName: string;
  accountOn: AccountOnMode;
  isFake: boolean;
  settlementParty?: UnifiedParty;
}

/**
 * Dual Account Rule:
 * - Normal Account: Ledger & Balance belong to the party itself.
 * - Fake Account: Sales stay on Original Party ("ooper wali party"), while Balance & Party Ledger
 *   belong exclusively to the Settlement Party ("neechy wali party").
 */
export function resolveEffectiveLedgerParty(
  input: {
    accountOn?: AccountOnMode;
    custCode?: string;
    custName?: string;
    settlementPartyId?: string;
    settlementPartyCode?: string;
    settlementPartyName?: string;
  },
  allParties: UnifiedParty[] = []
): EffectiveLedgerParty {
  const origCode = (input.custCode || '').trim();
  const origName = (input.custName || '').trim();
  const isFake =
    input.accountOn === 'fake' &&
    Boolean(
      (input.settlementPartyName || '').trim() ||
        (input.settlementPartyCode || '').trim() ||
        (input.settlementPartyId || '').trim()
    );

  if (!isFake) {
    const origMatch =
      allParties.length > 0
        ? findPartyInDirectory(allParties, { custCode: origCode, name: origName })
        : undefined;
    // Check if the directory party itself was configured as Fake on the party master
    if (origMatch && origMatch.accountOn === 'fake' && (origMatch.settlementPartyName || origMatch.settlementPartyCode)) {
      const settMatch = findPartyInDirectory(allParties, {
        id: origMatch.settlementPartyId,
        custCode: origMatch.settlementPartyCode,
        name: origMatch.settlementPartyName,
      });
      const settName = (settMatch?.company || origMatch.settlementPartyName || origMatch.settlementPartyCode || '').trim();
      const settCode = (settMatch?.custCode || origMatch.settlementPartyCode || settName).trim();
      return {
        custCode: settCode,
        custName: settName,
        accountOn: 'fake',
        isFake: true,
        settlementParty: settMatch,
      };
    }
    return {
      custCode: origCode || origMatch?.custCode || origName,
      custName: origName || origMatch?.company || origCode,
      accountOn: 'normal',
      isFake: false,
      settlementParty: origMatch,
    };
  }

  const settMatch =
    allParties.length > 0
      ? findPartyInDirectory(allParties, {
          id: input.settlementPartyId,
          custCode: input.settlementPartyCode,
          name: input.settlementPartyName,
        })
      : undefined;

  const settName = (settMatch?.company || input.settlementPartyName || input.settlementPartyCode || origName).trim();
  const settCode = (settMatch?.custCode || input.settlementPartyCode || settName).trim();

  return {
    custCode: settCode,
    custName: settName,
    accountOn: 'fake',
    isFake: true,
    settlementParty: settMatch,
  };
}

export function buildUnifiedInvoices(params: {
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  customers: Customer[];
  recoveryVouchers: RecoveryVoucher[];
  cashBookEntries: CashBookEntry[];
  salesReps: SalesRep[];
  asOfDate?: string;
  defaultCreditDays?: number;
}): UnifiedRecoveryInvoice[] {
  const {
    distributionSales,
    invoices,
    customers,
    recoveryVouchers,
    cashBookEntries,
    salesReps,
    asOfDate = new Date().toISOString().slice(0, 10),
    defaultCreditDays = 14,
  } = params;

  const allParties = buildUnifiedPartyList(customers, distributionSales);
  const partyByKey = new Map<string, UnifiedParty>();
  allParties.forEach((p) => {
    if (p.custCode) partyByKey.set(p.custCode.trim().toLowerCase(), p);
    partyByKey.set(p.company.trim().toLowerCase(), p);
  });

  // Collect CashBook entry IDs created by RecoveryVouchers so we never double-count
  const voucherCbIds = new Set<string>();
  recoveryVouchers.forEach((v) => {
    if (v.cashBookEntryId) voucherCbIds.add(v.cashBookEntryId);
    voucherCbIds.add(`cb_${v.id}`);
    voucherCbIds.add(`cb_rev_${v.id}`);
  });

  // Pre-aggregate posted voucher allocations by invoiceKey & fallback (invoiceNo + custCode)
  const allocByKey = new Map<string, { allocated: number; advance: number }>();
  const allocByNoCust = new Map<string, { allocated: number; advance: number }>();
  const keysWithVoucherAlloc = new Set<string>();

  for (const v of recoveryVouchers) {
    if (v.status !== 'posted') continue;
    for (const a of v.allocations || []) {
      const amt = roundMoney(a.allocatedAmount);
      const adv = roundMoney(a.advanceAmount || 0);
      if (a.invoiceKey) {
        keysWithVoucherAlloc.add(a.invoiceKey);
        const cur = allocByKey.get(a.invoiceKey) || { allocated: 0, advance: 0 };
        allocByKey.set(a.invoiceKey, {
          allocated: roundMoney(cur.allocated + amt),
          advance: roundMoney(cur.advance + adv),
        });
      }
      const noCust = `${a.invoiceNo.trim().toLowerCase()}__${a.custCode.trim().toLowerCase()}`;
      const cur2 = allocByNoCust.get(noCust) || { allocated: 0, advance: 0 };
      allocByNoCust.set(noCust, {
        allocated: roundMoney(cur2.allocated + amt),
        advance: roundMoney(cur2.advance + adv),
      });
    }
  }

  // Legacy direct CashBook linked receipts (not created by recoveryVouchers)
  const legacyCbByInvoiceId = new Map<string, number>();
  for (const cb of cashBookEntries) {
    if (cb.type !== 'in' || !cb.linkedInvoiceId) continue;
    if (voucherCbIds.has(cb.id)) continue;
    const prev = legacyCbByInvoiceId.get(cb.linkedInvoiceId) || 0;
    legacyCbByInvoiceId.set(cb.linkedInvoiceId, roundMoney(prev + (Number(cb.amount) || 0)));
  }

  const results: UnifiedRecoveryInvoice[] = [];

  // 1. Manual ERP Invoices
  for (const inv of invoices) {
    if (inv.status === 'void' || inv.status === 'draft') continue;
    const originalAmount = roundMoney(inv.totalAmount);
    if (originalAmount <= 0) continue;

    const invoiceKey = `inv:${inv.id}`;
    const resolvedDual = resolveInvoiceParties(inv, allParties);
    const matchedParty =
      partyByKey.get((resolvedDual.originalCode || '').trim().toLowerCase()) ||
      partyByKey.get(resolvedDual.originalName.trim().toLowerCase());
    const geo = parsePartyGeography(undefined, undefined, inv.partyAddress || matchedParty?.address);
    const rep = resolveSalesmanIdentity(inv.salesmanName || inv.bookerName, undefined, salesReps);

    const noCustKey = `${inv.invoiceNumber.trim().toLowerCase()}__${(resolvedDual.originalCode || inv.customerId).trim().toLowerCase()}`;
    const fromAlloc = allocByKey.get(invoiceKey) || allocByNoCust.get(noCustKey) || { allocated: 0, advance: 0 };
    const fromLegacyCb = legacyCbByInvoiceId.get(inv.id) || 0;
    let receivedAmount = roundMoney(fromAlloc.allocated + fromLegacyCb);

    // Legacy status='paid' fallback only when no explicit voucher or cashbook link exists
    if (inv.status === 'paid' && receivedAmount === 0 && !keysWithVoucherAlloc.has(invoiceKey)) {
      receivedAmount = originalAmount;
    }

    const outstandingAmount = Math.max(0, roundMoney(originalAmount - receivedAmount));
    const issueDate = normalizeIsoDate(inv.issueDate);
    const dueDate = inv.dueDate ? normalizeIsoDate(inv.dueDate) : addDaysIso(issueDate, defaultCreditDays);
    const daysToDue = diffDaysIso(asOfDate, dueDate);
    const remainingDays = outstandingAmount > 0 && daysToDue > 0 ? daysToDue : 0;
    const overdueDays = outstandingAmount > 0 && daysToDue < 0 ? Math.abs(daysToDue) : 0;

    const origCode = resolvedDual.originalCode || inv.customerId;
    const origName = resolvedDual.originalName;
    const ledgerCustCode = resolvedDual.isFake
      ? resolvedDual.settlementCode || resolvedDual.settlementName
      : origCode;
    const ledgerCustName = resolvedDual.isFake ? resolvedDual.settlementName : origName;

    results.push({
      invoiceKey,
      source: 'manual_invoice',
      sourceId: inv.id,
      invoiceNo: inv.invoiceNumber,
      issueDate,
      dueDate,
      remainingDays,
      overdueDays,
      custCode: origCode,
      custName: origName,
      ledgerCustCode,
      ledgerCustName,
      accountOn: resolvedDual.accountOn,
      settlementPartyId: resolvedDual.settlementId,
      settlementPartyCode: resolvedDual.settlementCode,
      settlementPartyName: resolvedDual.settlementName,
      settlementPartyType: resolvedDual.isMedRep ? resolvedDual.printedType : resolvedDual.isFake ? resolvedDual.printedType : undefined,
      area: geo.area,
      city: geo.city,
      region: geo.region,
      salesmanId: rep.salesmanId,
      salesmanCode: rep.salesmanCode,
      salesmanName: rep.salesmanName,
      companies: [],
      originalAmount,
      receivedAmount,
      advanceAmount: fromAlloc.advance,
      outstandingAmount,
      balanceStatus: outstandingAmount > 0 ? 'UNPAID' : 'PAID',
      rawInvoice: inv,
    });
  }

  // 2. Distribution Sales grouped by (invoiceNo + custCode)
  const distGroups = new Map<string, DistributionSale[]>();
  for (const s of distributionSales) {
    const invNo = (s.invoiceNo || '').trim();
    const cCode = (s.custCode || s.custName || 'UNKNOWN').trim();
    if (!invNo || invNo === '0') continue;
    const grpKey = `${invNo}__${cCode}`;
    const list = distGroups.get(grpKey) || [];
    list.push(s);
    distGroups.set(grpKey, list);
  }

  for (const [grpKey, rows] of distGroups.entries()) {
    const head = rows[0];
    // Net invoice receivable (exclude pure return lines? Keep net positive invoices; negative lines reduce total or act as returns)
    const netSum = roundMoney(rows.reduce((sum, r) => sum + (Number(r.netValue) || 0), 0));
    if (netSum <= 0) continue;

    const invoiceKey = `dist:${grpKey}`;
    const custCode = (head.custCode || head.custName).trim();
    const dual = resolveDistributionSaleParties({ custCode, custName: head.custName }, allParties);
    const matchedParty =
      partyByKey.get(custCode.toLowerCase()) || partyByKey.get((head.custName || '').trim().toLowerCase());
    const geo = parsePartyGeography(head.custAdd1, head.custAdd2, matchedParty?.address);
    const rep = resolveSalesmanIdentity(head.bookerName, head.bookerCode, salesReps);
    const companies = Array.from(new Set(rows.map((r) => (r.company || '').trim()).filter(Boolean)));

    const noCustKey = `${head.invoiceNo.trim().toLowerCase()}__${custCode.toLowerCase()}`;
    const fromAlloc = allocByKey.get(invoiceKey) || allocByNoCust.get(noCustKey) || { allocated: 0, advance: 0 };
    const fromLegacyCb = legacyCbByInvoiceId.get(invoiceKey) || legacyCbByInvoiceId.get(head.invoiceNo) || 0;
    const receivedAmount = roundMoney(fromAlloc.allocated + fromLegacyCb);
    const outstandingAmount = Math.max(0, roundMoney(netSum - receivedAmount));

    const issueDate = normalizeIsoDate(head.isoDate || head.date);
    const dueDate = addDaysIso(issueDate, defaultCreditDays);
    const daysToDue = diffDaysIso(asOfDate, dueDate);
    const remainingDays = outstandingAmount > 0 && daysToDue > 0 ? daysToDue : 0;
    const overdueDays = outstandingAmount > 0 && daysToDue < 0 ? Math.abs(daysToDue) : 0;

    const ledgerCustCode = dual.isFake ? dual.settlementCode || dual.settlementName : custCode;
    const ledgerCustName = dual.isFake ? dual.settlementName : dual.originalName;

    results.push({
      invoiceKey,
      source: 'distribution',
      sourceId: grpKey,
      invoiceNo: head.invoiceNo,
      issueDate,
      dueDate,
      remainingDays,
      overdueDays,
      custCode,
      custName: dual.originalName,
      ledgerCustCode,
      ledgerCustName,
      accountOn: dual.accountOn,
      settlementPartyId: dual.settlementId,
      settlementPartyCode: dual.settlementCode,
      settlementPartyName: dual.settlementName,
      area: geo.area,
      city: geo.city,
      region: geo.region,
      salesmanId: rep.salesmanId,
      salesmanCode: rep.salesmanCode,
      salesmanName: rep.salesmanName,
      companies,
      originalAmount: netSum,
      receivedAmount,
      advanceAmount: fromAlloc.advance,
      outstandingAmount,
      balanceStatus: outstandingAmount > 0 ? 'UNPAID' : 'PAID',
      rawDistRows: rows,
    });
  }

  return results.sort((a, b) => b.issueDate.localeCompare(a.issueDate) || a.invoiceNo.localeCompare(b.invoiceNo));
}

export function invoiceMatchesSalesman(
  inv: Pick<UnifiedRecoveryInvoice, 'salesmanName' | 'salesmanCode' | 'salesmanId'>,
  salesmanFilter: string,
  salesReps: SalesRep[] = []
): boolean {
  const q = salesmanFilter.trim().toLowerCase();
  if (!q || q === 'all') return true;
  if (inv.salesmanName.trim().toLowerCase() === q) return true;
  if (inv.salesmanCode && inv.salesmanCode.trim().toLowerCase() === q) return true;
  if (inv.salesmanId && inv.salesmanId.trim().toLowerCase() === q) return true;

  const matchedRep = salesReps.find(
    (r) =>
      r.id.toLowerCase() === q ||
      r.repName.trim().toLowerCase() === q ||
      r.repCode.trim().toLowerCase() === q
  );
  if (!matchedRep) return false;
  return (
    inv.salesmanId === matchedRep.id ||
    inv.salesmanName.trim().toLowerCase() === matchedRep.repName.trim().toLowerCase() ||
    inv.salesmanCode.trim().toLowerCase() === matchedRep.repCode.trim().toLowerCase()
  );
}

export function matchesPartyIdentity(
  candidate: { custCode?: string; custName?: string; settlementPartyName?: string },
  targetCodeOrName: string
): boolean {
  const q = targetCodeOrName.trim().toLowerCase();
  if (!q) return false;
  return (
    (candidate.custCode || '').trim().toLowerCase() === q ||
    (candidate.custName || '').trim().toLowerCase() === q
  );
}

export function buildPartyLedger(params: {
  partyCodeOrName: string;
  unifiedInvoices: UnifiedRecoveryInvoice[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  cashBookEntries: CashBookEntry[];
  customers: Customer[];
  distributionSales: DistributionSale[];
  salesReps: SalesRep[];
  salesmanFilter?: string;
  fromDate?: string;
  toDate?: string;
  includeCancelledVouchers?: boolean;
}): PartyLedgerResult {
  const {
    partyCodeOrName,
    unifiedInvoices,
    recoveryVouchers,
    partyLedgerNotes,
    cashBookEntries,
    customers,
    distributionSales,
    salesReps,
    salesmanFilter = '',
    fromDate = '',
    toDate = '',
    includeCancelledVouchers = true,
  } = params;

  const allParties = buildUnifiedPartyList(customers, distributionSales);
  const qLower = partyCodeOrName.trim().toLowerCase();
  const matchedParty = allParties.find(
    (p) =>
      p.custCode.trim().toLowerCase() === qLower ||
      p.company.trim().toLowerCase() === qLower ||
      p.id.toLowerCase() === qLower
  );

  const fallbackLedgerInv = !matchedParty
    ? unifiedInvoices.find(
        (inv) =>
          inv.ledgerCustCode.trim().toLowerCase() === qLower ||
          inv.ledgerCustName.trim().toLowerCase() === qLower
      )
    : undefined;
  const partyCode = matchedParty?.custCode || fallbackLedgerInv?.ledgerCustCode || partyCodeOrName;
  const partyName = matchedParty?.company || fallbackLedgerInv?.ledgerCustName || partyCodeOrName;
  const geo = parsePartyGeography(undefined, undefined, matchedParty?.address);
  const accountOn: AccountOnMode = matchedParty?.accountOn || 'normal';
  const settlementPartyName =
    accountOn === 'fake' && matchedParty?.settlementPartyName
      ? matchedParty.settlementPartyName
      : partyName;

  const isTargetParty = (code?: string, name?: string) => {
    const c = (code || '').trim().toLowerCase();
    const n = (name || '').trim().toLowerCase();
    if (partyCode && c && c === partyCode.trim().toLowerCase()) return true;
    if (partyName && n && n === partyName.trim().toLowerCase()) return true;
    if (qLower && (c === qLower || n === qLower)) return true;
    return false;
  };

  const hasSalesmanFilter = Boolean(salesmanFilter.trim() && salesmanFilter.trim().toLowerCase() !== 'all');
  const ownedInvoiceKeys = new Set<string>();
  const ownedInvoiceNos = new Set<string>();
  const unifiedByKey = new Map<string, UnifiedRecoveryInvoice>();
  unifiedInvoices.forEach((inv) => unifiedByKey.set(inv.invoiceKey, inv));

  type RawEvent = Omit<PartyLedgerRow, 'runningBalance'> & { sortOrder: number };
  const events: RawEvent[] = [];

  // 1. Invoices (Debits route STRICTLY to Settlement Party when accountOn === 'fake', NEVER Original Party)
  for (const inv of unifiedInvoices) {
    if (!isTargetParty(inv.ledgerCustCode, inv.ledgerCustName)) continue;
    if (hasSalesmanFilter && !invoiceMatchesSalesman(inv, salesmanFilter, salesReps)) continue;

    ownedInvoiceKeys.add(inv.invoiceKey);
    ownedInvoiceNos.add(inv.invoiceNo.trim().toLowerCase());

    events.push({
      id: `evt_${inv.invoiceKey}`,
      date: inv.issueDate,
      voucherNo: inv.invoiceNo,
      txType: 'Sale Invoice',
      particulars: `Sales Invoice (${inv.companies.join(', ') || 'Distribution'}) · Due ${inv.dueDate}`,
      accountOn: inv.accountOn,
      originalPartyCode: inv.custCode,
      originalPartyName: inv.custName,
      settlementPartyName: inv.ledgerCustName,
      salesmanName: inv.salesmanName,
      area: inv.area,
      city: inv.city,
      debit: inv.originalAmount,
      credit: 0,
      sourceKind: inv.source === 'manual_invoice' ? 'manual_invoice' : 'dist_invoice',
      sourceId: inv.sourceId,
      status: 'posted',
      sortOrder: 2,
    });
  }

  // 2. Party Ledger Notes (Opening Balance, Returns, Debit Notes, Credit Notes, Adjustments)
  for (const note of partyLedgerNotes) {
    const effNoteParty = resolveEffectiveLedgerParty(
      {
        accountOn: note.accountOn,
        custCode: note.custCode,
        custName: note.custName,
        settlementPartyId: note.settlementPartyId,
        settlementPartyCode: note.settlementPartyCode,
        settlementPartyName: note.settlementPartyName,
      },
      allParties
    );
    if (!isTargetParty(effNoteParty.custCode, effNoteParty.custName)) continue;
    if (note.status === 'cancelled' && !includeCancelledVouchers) continue;
    if (hasSalesmanFilter) {
      const noteRepMatch =
        (note.salesmanName && invoiceMatchesSalesman({ salesmanName: note.salesmanName, salesmanCode: '', salesmanId: '' }, salesmanFilter, salesReps)) ||
        (note.linkedInvoiceNo && ownedInvoiceNos.has(note.linkedInvoiceNo.trim().toLowerCase()));
      if (!noteRepMatch) continue;
    }

    const typeLabelMap: Record<PartyLedgerNote['noteType'], PartyLedgerRow['txType']> = {
      opening_balance: 'Opening Balance',
      sales_return: 'Sales Return',
      debit_note: 'Debit Note',
      credit_note: 'Credit Note',
      adjustment: 'Adjustment',
    };
    const isPosted = note.status === 'posted';
    const amt = isPosted ? roundMoney(note.amount) : 0;

    events.push({
      id: `note_${note.id}`,
      date: normalizeIsoDate(note.noteDate),
      voucherNo: note.voucherNo,
      txType: typeLabelMap[note.noteType],
      particulars: `${note.remarks || typeLabelMap[note.noteType]}${note.linkedInvoiceNo ? ` (Ref: ${note.linkedInvoiceNo})` : ''}${note.status === 'cancelled' ? ' [CANCELLED]' : ''}`,
      accountOn: effNoteParty.accountOn,
      originalPartyCode: note.custCode,
      originalPartyName: note.custName,
      settlementPartyName: effNoteParty.custName,
      salesmanName: note.salesmanName || 'Direct / Office',
      area: note.area || geo.area,
      city: note.city || geo.city,
      debit: note.direction === 'debit' ? amt : 0,
      credit: note.direction === 'credit' ? amt : 0,
      sourceKind: 'ledger_note',
      sourceId: note.id,
      status: note.status,
      sortOrder: note.noteType === 'opening_balance' ? 1 : 3,
    });
  }

  // 3. Recovery Vouchers (Single & Combined Multi-Party)
  const voucherCbIds = new Set<string>();
  for (const v of recoveryVouchers) {
    if (v.cashBookEntryId) voucherCbIds.add(v.cashBookEntryId);
    voucherCbIds.add(`cb_${v.id}`);
    voucherCbIds.add(`cb_rev_${v.id}`);

    const partyAllocs = (v.allocations || []).filter((a) => {
      const linkedInv = unifiedByKey.get(a.invoiceKey);
      const effAllocParty = resolveEffectiveLedgerParty(
        {
          accountOn: linkedInv?.accountOn || a.accountOn,
          custCode: a.custCode,
          custName: a.custName,
          settlementPartyId: linkedInv?.settlementPartyId || a.settlementPartyId,
          settlementPartyCode: linkedInv?.settlementPartyCode || a.settlementPartyCode,
          settlementPartyName: linkedInv?.settlementPartyName || a.settlementPartyName,
        },
        allParties
      );
      return isTargetParty(effAllocParty.custCode, effAllocParty.custName);
    });
    if (partyAllocs.length === 0) continue;
    if (v.status === 'cancelled' && !includeCancelledVouchers) continue;

    const filteredAllocs = hasSalesmanFilter
      ? partyAllocs.filter(
          (a) =>
            ownedInvoiceKeys.has(a.invoiceKey) ||
            ownedInvoiceNos.has(a.invoiceNo.trim().toLowerCase()) ||
            invoiceMatchesSalesman(
              { salesmanName: a.salesmanName, salesmanCode: a.salesmanCode || '', salesmanId: '' },
              salesmanFilter,
              salesReps
            )
        )
      : partyAllocs;

    if (filteredAllocs.length === 0) continue;

    const partyReceiptTotal = roundMoney(
      filteredAllocs.reduce((sum, a) => sum + (Number(a.allocatedAmount) || 0) + (Number(a.advanceAmount) || 0), 0)
    );
    const invSummary = filteredAllocs.map((a) => `${a.invoiceNo} (${a.allocatedAmount.toLocaleString()})`).join(', ');
    const isPosted = v.status === 'posted';

    events.push({
      id: `rv_${v.id}`,
      date: normalizeIsoDate(v.voucherDate),
      voucherNo: v.voucherNo,
      txType: 'Cash Receipt',
      particulars: `${v.paymentMethod} -> ${v.accountName} · Invoices: ${invSummary}${v.status === 'cancelled' ? ` [CANCELLED: ${v.cancellationReason || 'Voided'}]` : ''}`,
      accountOn: filteredAllocs[0].accountOn || accountOn,
      originalPartyCode: filteredAllocs[0].custCode,
      originalPartyName: filteredAllocs[0].custName,
      settlementPartyName: partyName,
      salesmanName: v.salesmanName,
      area: filteredAllocs[0].area || geo.area,
      city: filteredAllocs[0].city || geo.city,
      debit: 0,
      credit: isPosted ? partyReceiptTotal : 0,
      sourceKind: 'recovery_voucher',
      sourceId: v.id,
      status: v.status,
      sortOrder: 4,
    });
  }

  // 4. Legacy Cash Book Receipts not linked to a RecoveryVoucher
  if (!hasSalesmanFilter) {
    for (const cb of cashBookEntries) {
      if (cb.type !== 'in' || cb.category !== 'Customer Receipt') continue;
      if (voucherCbIds.has(cb.id)) continue;
      const resolvedCb = resolveCashBookParties(cb, allParties);
      const effCbParty = resolveEffectiveLedgerParty(
        {
          accountOn: resolvedCb.accountOn,
          custCode: resolvedCb.originalPartyCode,
          custName: resolvedCb.originalPartyName,
          settlementPartyId: resolvedCb.settlementPartyId,
          settlementPartyCode: resolvedCb.settlementPartyCode,
          settlementPartyName: resolvedCb.settlementPartyName,
        },
        allParties
      );
      if (!isTargetParty(effCbParty.custCode, effCbParty.custName)) continue;

      events.push({
        id: `cb_${cb.id}`,
        date: normalizeIsoDate(cb.entryDate),
        voucherNo: cb.id.slice(0, 14).toUpperCase(),
        txType: 'Cash Receipt',
        particulars: cb.notes || `Cash Book Customer Receipt (${effCbParty.custName})`,
        accountOn: effCbParty.accountOn,
        originalPartyCode: cb.originalPartyCode || partyCode,
        originalPartyName: cb.originalPartyName || cb.partyName,
        settlementPartyName: effCbParty.custName,
        salesmanName: 'Direct / Office',
        area: geo.area,
        city: geo.city,
        debit: 0,
        credit: roundMoney(cb.amount),
        sourceKind: 'cashbook',
        sourceId: cb.id,
        status: 'posted',
        sortOrder: 4,
      });
    }
  }

  // Sort chronologically
  events.sort((a, b) => a.date.localeCompare(b.date) || a.sortOrder - b.sortOrder || a.voucherNo.localeCompare(b.voucherNo));

  // Compute Brought Forward if fromDate is set, filter up to toDate
  let openingBf = 0;
  const visibleEvents: RawEvent[] = [];

  for (const evt of events) {
    if (toDate && evt.date > toDate) continue;
    if (fromDate && evt.date < fromDate) {
      openingBf = roundMoney(openingBf + evt.debit - evt.credit);
      continue;
    }
    visibleEvents.push(evt);
  }

  const rows: PartyLedgerRow[] = [];
  let running = 0;

  if (fromDate && openingBf !== 0) {
    running = openingBf;
    rows.push({
      id: `bf_${partyCode}_${fromDate}`,
      date: fromDate,
      voucherNo: 'B/F',
      txType: 'Opening Balance',
      particulars: `Brought Forward Balance prior to ${fromDate}`,
      accountOn,
      originalPartyCode: partyCode,
      originalPartyName: partyName,
      settlementPartyName,
      salesmanName: salesmanFilter || 'All',
      area: geo.area,
      city: geo.city,
      debit: openingBf > 0 ? openingBf : 0,
      credit: openingBf < 0 ? Math.abs(openingBf) : 0,
      runningBalance: running,
      sourceKind: 'opening_bf',
      sourceId: 'bf',
      status: 'posted',
    });
  }

  let openingExplicit = openingBf;
  let totalSales = 0;
  let totalReceipts = 0;
  let totalReturns = 0;
  let totalDebitNotes = 0;
  let totalCreditNotes = 0;
  let totalAdjustments = 0;

  for (const evt of visibleEvents) {
    running = roundMoney(running + evt.debit - evt.credit);
    if (evt.status !== 'cancelled') {
      if (evt.txType === 'Opening Balance') openingExplicit = roundMoney(openingExplicit + evt.debit - evt.credit);
      if (evt.txType === 'Sale Invoice') totalSales = roundMoney(totalSales + evt.debit);
      if (evt.txType === 'Cash Receipt') totalReceipts = roundMoney(totalReceipts + evt.credit);
      if (evt.txType === 'Sales Return') totalReturns = roundMoney(totalReturns + evt.credit);
      if (evt.txType === 'Debit Note') totalDebitNotes = roundMoney(totalDebitNotes + evt.debit);
      if (evt.txType === 'Credit Note') totalCreditNotes = roundMoney(totalCreditNotes + evt.credit);
      if (evt.txType === 'Adjustment') totalAdjustments = roundMoney(totalAdjustments + evt.debit - evt.credit);
    }

    rows.push({
      ...evt,
      runningBalance: running,
    });
  }

  return {
    partyCode,
    partyName,
    accountOn,
    settlementPartyName,
    area: geo.area,
    city: geo.city,
    region: geo.region,
    openingBalance: openingExplicit,
    totalSales,
    totalReceipts,
    totalReturns,
    totalDebitNotes,
    totalCreditNotes,
    totalAdjustments,
    closingBalance: running,
    rows,
  };
}

export function buildPartyWiseBalanceReport(params: {
  unifiedInvoices: UnifiedRecoveryInvoice[];
  partyLedgerNotes: PartyLedgerNote[];
  recoveryVouchers: RecoveryVoucher[];
  customers: Customer[];
  distributionSales: DistributionSale[];
  salesReps: SalesRep[];
  filters: {
    areas?: string[];
    cities?: string[];
    regions?: string[];
    parties?: string[];
    salesmen?: string[];
    fromDate?: string;
    toDate?: string;
  };
}): PartyBalanceReportRow[] {
  const { unifiedInvoices, partyLedgerNotes, customers, distributionSales, salesReps, filters } = params;
  const allParties = buildUnifiedPartyList(customers, distributionSales);
  const partyMeta = new Map<string, UnifiedParty>();
  allParties.forEach((p) => {
    if (p.custCode) partyMeta.set(p.custCode.trim().toLowerCase(), p);
    partyMeta.set(p.company.trim().toLowerCase(), p);
  });

  const areaSet = new Set((filters.areas || []).map((s) => s.toLowerCase()));
  const citySet = new Set((filters.cities || []).map((s) => s.toLowerCase()));
  const regionSet = new Set((filters.regions || []).map((s) => s.toLowerCase()));
  const partySet = new Set((filters.parties || []).map((s) => s.toLowerCase()));
  const salesmanList = filters.salesmen || [];

  const map = new Map<
    string,
    {
      custCode: string;
      custName: string;
      accountOn: AccountOnMode;
      settlementPartyName: string;
      area: string;
      city: string;
      region: string;
      salesmen: Set<string>;
      invoiceCount: number;
      unpaidCount: number;
      openingAndDebits: number;
      totalSales: number;
      totalReceived: number;
      returnsAndCredits: number;
      outstandingAmount: number;
      overdueAmount: number;
    }
  >();

  const ensureBucket = (
    custCode: string,
    custName: string,
    accountOn: AccountOnMode,
    settlementPartyName: string,
    area: string,
    city: string,
    region: string
  ) => {
    const key = (custCode || custName).trim().toLowerCase();
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        custCode,
        custName,
        accountOn,
        settlementPartyName,
        area,
        city,
        region,
        salesmen: new Set<string>(),
        invoiceCount: 0,
        unpaidCount: 0,
        openingAndDebits: 0,
        totalSales: 0,
        totalReceived: 0,
        returnsAndCredits: 0,
        outstandingAmount: 0,
        overdueAmount: 0,
      };
      map.set(key, bucket);
    }
    return bucket;
  };

  for (const inv of unifiedInvoices) {
    if (filters.fromDate && inv.issueDate < filters.fromDate) continue;
    if (filters.toDate && inv.issueDate > filters.toDate) continue;
    if (salesmanList.length > 0 && !salesmanList.some((sm) => invoiceMatchesSalesman(inv, sm, salesReps))) {
      continue;
    }

    const effCode = inv.ledgerCustCode;
    const effName = inv.ledgerCustName;
    const settMeta =
      partyMeta.get((effCode || '').trim().toLowerCase()) ||
      partyMeta.get((effName || '').trim().toLowerCase());
    const settGeo =
      inv.accountOn === 'fake' && settMeta?.address
        ? parsePartyGeography(undefined, undefined, settMeta.address)
        : null;

    const bucket = ensureBucket(
      effCode,
      effName,
      inv.accountOn === 'fake' ? 'normal' : inv.accountOn,
      effName,
      settGeo?.area || inv.area,
      settGeo?.city || inv.city,
      settGeo?.region || inv.region
    );
    bucket.salesmen.add(inv.salesmanName);
    bucket.invoiceCount += 1;
    if (inv.balanceStatus === 'UNPAID') bucket.unpaidCount += 1;
    bucket.totalSales = roundMoney(bucket.totalSales + inv.originalAmount);
    bucket.totalReceived = roundMoney(bucket.totalReceived + inv.receivedAmount);
    bucket.outstandingAmount = roundMoney(bucket.outstandingAmount + inv.outstandingAmount);
    if (inv.overdueDays > 0) {
      bucket.overdueAmount = roundMoney(bucket.overdueAmount + inv.outstandingAmount);
    }
  }

  for (const note of partyLedgerNotes) {
    if (note.status !== 'posted') continue;
    const nd = normalizeIsoDate(note.noteDate);
    if (filters.fromDate && nd < filters.fromDate) continue;
    if (filters.toDate && nd > filters.toDate) continue;
    if (
      salesmanList.length > 0 &&
      (!note.salesmanName ||
        !salesmanList.some((sm) =>
          invoiceMatchesSalesman({ salesmanName: note.salesmanName || '', salesmanCode: '', salesmanId: '' }, sm, salesReps)
        ))
    ) {
      continue;
    }

    const effNoteParty = resolveEffectiveLedgerParty(
      {
        accountOn: note.accountOn,
        custCode: note.custCode,
        custName: note.custName,
        settlementPartyId: note.settlementPartyId,
        settlementPartyCode: note.settlementPartyCode,
        settlementPartyName: note.settlementPartyName,
      },
      allParties
    );
    const pMeta =
      effNoteParty.settlementParty ||
      partyMeta.get(effNoteParty.custCode.trim().toLowerCase()) ||
      partyMeta.get(effNoteParty.custName.trim().toLowerCase());
    const geo = parsePartyGeography(note.area, note.city, pMeta?.address);
    const bucket = ensureBucket(
      effNoteParty.custCode,
      effNoteParty.custName,
      'normal',
      effNoteParty.custName,
      pMeta?.address ? geo.area : note.area || geo.area,
      pMeta?.address ? geo.city : note.city || geo.city,
      geo.region
    );
    if (note.salesmanName) bucket.salesmen.add(note.salesmanName);

    const amt = roundMoney(note.amount);
    if (note.direction === 'debit') {
      bucket.openingAndDebits = roundMoney(bucket.openingAndDebits + amt);
      bucket.outstandingAmount = roundMoney(bucket.outstandingAmount + amt);
    } else {
      bucket.returnsAndCredits = roundMoney(bucket.returnsAndCredits + amt);
      bucket.outstandingAmount = Math.max(0, roundMoney(bucket.outstandingAmount - amt));
    }
  }

  const out: PartyBalanceReportRow[] = [];
  for (const b of map.values()) {
    if (areaSet.size > 0 && !areaSet.has(b.area.toLowerCase())) continue;
    if (citySet.size > 0 && !citySet.has(b.city.toLowerCase())) continue;
    if (regionSet.size > 0 && !regionSet.has(b.region.toLowerCase())) continue;
    if (
      partySet.size > 0 &&
      !partySet.has(b.custCode.toLowerCase()) &&
      !partySet.has(b.custName.toLowerCase())
    ) {
      continue;
    }
    out.push({
      custCode: b.custCode,
      custName: b.custName,
      accountOn: b.accountOn,
      settlementPartyName: b.settlementPartyName,
      area: b.area,
      city: b.city,
      region: b.region,
      salesmen: Array.from(b.salesmen).sort(),
      invoiceCount: b.invoiceCount,
      unpaidCount: b.unpaidCount,
      openingAndDebits: b.openingAndDebits,
      totalSales: b.totalSales,
      totalReceived: b.totalReceived,
      returnsAndCredits: b.returnsAndCredits,
      outstandingAmount: b.outstandingAmount,
      overdueAmount: b.overdueAmount,
    });
  }

  return out.sort((a, b) => b.outstandingAmount - a.outstandingAmount || a.custName.localeCompare(b.custName));
}

export function buildSalesmanPartySummary(params: {
  unifiedInvoices: UnifiedRecoveryInvoice[];
  salesReps: SalesRep[];
  customers?: Customer[];
  distributionSales?: DistributionSale[];
  salesmanFilter?: string;
  areaFilter?: string;
  cityFilter?: string;
  fromDate?: string;
  toDate?: string;
}): SalesmanPartySummaryRow[] {
  const {
    unifiedInvoices,
    salesReps,
    customers = [],
    distributionSales = [],
    salesmanFilter = '',
    areaFilter = '',
    cityFilter = '',
    fromDate = '',
    toDate = '',
  } = params;

  const partyMeta = new Map<string, UnifiedParty>();
  if (customers.length > 0 || distributionSales.length > 0) {
    buildUnifiedPartyList(customers, distributionSales).forEach((p) => {
      if (p.custCode) partyMeta.set(p.custCode.trim().toLowerCase(), p);
      partyMeta.set(p.company.trim().toLowerCase(), p);
    });
  }

  const map = new Map<string, SalesmanPartySummaryRow>();

  for (const inv of unifiedInvoices) {
    if (fromDate && inv.issueDate < fromDate) continue;
    if (toDate && inv.issueDate > toDate) continue;
    if (salesmanFilter && salesmanFilter !== 'ALL' && !invoiceMatchesSalesman(inv, salesmanFilter, salesReps)) {
      continue;
    }

    const effCode = inv.ledgerCustCode;
    const effName = inv.ledgerCustName;
    const settMeta =
      partyMeta.get((effCode || '').trim().toLowerCase()) ||
      partyMeta.get((effName || '').trim().toLowerCase());
    const settGeo =
      inv.accountOn === 'fake' && settMeta?.address
        ? parsePartyGeography(undefined, undefined, settMeta.address)
        : null;
    const area = settGeo?.area || inv.area;
    const city = settGeo?.city || inv.city;
    const region = settGeo?.region || inv.region;

    if (areaFilter && areaFilter !== 'ALL' && area.toLowerCase() !== areaFilter.toLowerCase()) {
      continue;
    }
    if (cityFilter && cityFilter !== 'ALL' && city.toLowerCase() !== cityFilter.toLowerCase()) {
      continue;
    }

    const key = `${inv.salesmanName.toLowerCase()}__${(effCode || effName).toLowerCase()}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        salesmanName: inv.salesmanName,
        salesmanCode: inv.salesmanCode,
        custCode: effCode,
        custName: effName,
        accountOn: 'normal',
        settlementPartyName: effName,
        area,
        city,
        region,
        invoiceCount: 1,
        unpaidCount: inv.balanceStatus === 'UNPAID' ? 1 : 0,
        totalSales: inv.originalAmount,
        totalReceived: inv.receivedAmount,
        totalOutstanding: inv.outstandingAmount,
        overdueAmount: inv.overdueDays > 0 ? inv.outstandingAmount : 0,
      });
    } else {
      existing.invoiceCount += 1;
      if (inv.balanceStatus === 'UNPAID') existing.unpaidCount += 1;
      existing.totalSales = roundMoney(existing.totalSales + inv.originalAmount);
      existing.totalReceived = roundMoney(existing.totalReceived + inv.receivedAmount);
      existing.totalOutstanding = roundMoney(existing.totalOutstanding + inv.outstandingAmount);
      if (inv.overdueDays > 0) {
        existing.overdueAmount = roundMoney(existing.overdueAmount + inv.outstandingAmount);
      }
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => a.salesmanName.localeCompare(b.salesmanName) || b.totalOutstanding - a.totalOutstanding
  );
}

export interface RecoveryAnalyticsBundle {
  dailySalesmanRecovery: Array<{ date: string; salesmanName: string; vouchers: number; parties: number; invoices: number; collectedAmount: number }>;
  monthlySalesmanRecovery: Array<{ monthKey: string; salesmanName: string; vouchers: number; collectedAmount: number; totalSales: number; recoveryPct: number }>;
  partyWiseCollection: Array<{ custCode: string; custName: string; settlementPartyName: string; area: string; city: string; vouchers: number; collectedAmount: number }>;
  areaWiseCollection: Array<{ area: string; city: string; parties: number; vouchers: number; collectedAmount: number }>;
  cityWiseCollection: Array<{ city: string; parties: number; vouchers: number; collectedAmount: number }>;
  overdueRecovery: Array<{ invoiceNo: string; issueDate: string; dueDate: string; overdueDays: number; custCode: string; custName: string; salesmanName: string; area: string; originalAmount: number; receivedAmount: number; outstandingAmount: number }>;
  invoiceWiseOutstanding: UnifiedRecoveryInvoice[];
  salesmanWiseOutstanding: Array<{ salesmanName: string; parties: number; invoiceCount: number; unpaidCount: number; totalSales: number; totalReceived: number; totalOutstanding: number; overdueAmount: number }>;
  collectionVsSalesPerformance: Array<{ salesmanName: string; totalSales: number; totalCollected: number; totalOutstanding: number; recoveryRatioPct: number }>;
  cashCollectionSummary: Array<{ voucherNo: string; voucherDate: string; voucherType: string; salesmanName: string; accountType: string; accountName: string; paymentMethod: string; partyCount: number; invoiceCount: number; totalAmount: number; status: string }>;
}

export function buildRecoveryAnalytics(params: {
  unifiedInvoices: UnifiedRecoveryInvoice[];
  recoveryVouchers: RecoveryVoucher[];
  salesReps: SalesRep[];
  fromDate?: string;
  toDate?: string;
  salesmanFilter?: string;
}): RecoveryAnalyticsBundle {
  const { unifiedInvoices, recoveryVouchers, salesReps, fromDate = '', toDate = '', salesmanFilter = '' } = params;

  const postedVouchers = recoveryVouchers.filter((v) => {
    if (v.status !== 'posted') return false;
    const vd = normalizeIsoDate(v.voucherDate);
    if (fromDate && vd < fromDate) return false;
    if (toDate && vd > toDate) return false;
    if (
      salesmanFilter &&
      salesmanFilter !== 'ALL' &&
      !invoiceMatchesSalesman(
        { salesmanName: v.salesmanName, salesmanCode: v.salesmanCode || '', salesmanId: v.salesmanId },
        salesmanFilter,
        salesReps
      )
    ) {
      return false;
    }
    return true;
  });

  const filteredInvoices = unifiedInvoices.filter((inv) => {
    if (fromDate && inv.issueDate < fromDate) return false;
    if (toDate && inv.issueDate > toDate) return false;
    if (salesmanFilter && salesmanFilter !== 'ALL' && !invoiceMatchesSalesman(inv, salesmanFilter, salesReps)) {
      return false;
    }
    return true;
  });

  // 1. Daily Salesman Recovery
  const dailyMap = new Map<string, { date: string; salesmanName: string; vouchers: number; parties: Set<string>; invoices: number; collectedAmount: number }>();
  for (const v of postedVouchers) {
    const vd = normalizeIsoDate(v.voucherDate);
    const k = `${vd}__${v.salesmanName.toLowerCase()}`;
    const cur = dailyMap.get(k) || { date: vd, salesmanName: v.salesmanName, vouchers: 0, parties: new Set<string>(), invoices: 0, collectedAmount: 0 };
    cur.vouchers += 1;
    cur.invoices += v.invoiceCount;
    cur.collectedAmount = roundMoney(cur.collectedAmount + v.totalAmount);
    (v.partyBreakdowns || []).forEach((p) => {
      const eff = resolveEffectiveLedgerParty(p);
      cur.parties.add((eff.custCode || eff.custName).toLowerCase());
    });
    dailyMap.set(k, cur);
  }
  const dailySalesmanRecovery = Array.from(dailyMap.values())
    .map((d) => ({ ...d, parties: d.parties.size }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.collectedAmount - a.collectedAmount);

  // 2. Monthly Salesman Recovery
  const monthlyMap = new Map<string, { monthKey: string; salesmanName: string; vouchers: number; collectedAmount: number; totalSales: number }>();
  for (const v of postedVouchers) {
    const mk = normalizeIsoDate(v.voucherDate).slice(0, 7);
    const k = `${mk}__${v.salesmanName.toLowerCase()}`;
    const cur = monthlyMap.get(k) || { monthKey: mk, salesmanName: v.salesmanName, vouchers: 0, collectedAmount: 0, totalSales: 0 };
    cur.vouchers += 1;
    cur.collectedAmount = roundMoney(cur.collectedAmount + v.totalAmount);
    monthlyMap.set(k, cur);
  }
  for (const inv of filteredInvoices) {
    const mk = inv.issueDate.slice(0, 7);
    const k = `${mk}__${inv.salesmanName.toLowerCase()}`;
    const cur = monthlyMap.get(k) || { monthKey: mk, salesmanName: inv.salesmanName, vouchers: 0, collectedAmount: 0, totalSales: 0 };
    cur.totalSales = roundMoney(cur.totalSales + inv.originalAmount);
    monthlyMap.set(k, cur);
  }
  const monthlySalesmanRecovery = Array.from(monthlyMap.values())
    .map((m) => ({
      ...m,
      recoveryPct: m.totalSales > 0 ? roundMoney((m.collectedAmount / m.totalSales) * 100) : 0,
    }))
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey) || b.collectedAmount - a.collectedAmount);

  // 3, 4, 5. Party, Area, City Collection (Party routed to Settlement Party when accountOn === 'fake')
  const partyColMap = new Map<string, { custCode: string; custName: string; settlementPartyName: string; area: string; city: string; voucherIds: Set<string>; collectedAmount: number }>();
  const areaColMap = new Map<string, { area: string; city: string; parties: Set<string>; voucherIds: Set<string>; collectedAmount: number }>();
  const cityColMap = new Map<string, { city: string; parties: Set<string>; voucherIds: Set<string>; collectedAmount: number }>();

  for (const v of postedVouchers) {
    for (const p of v.partyBreakdowns || []) {
      const eff = resolveEffectiveLedgerParty(p);
      const pk = (eff.custCode || eff.custName).toLowerCase();
      const pc = partyColMap.get(pk) || {
        custCode: eff.custCode,
        custName: eff.custName,
        settlementPartyName: eff.custName,
        area: p.area || 'Unspecified',
        city: p.city || 'Unspecified',
        voucherIds: new Set<string>(),
        collectedAmount: 0,
      };
      pc.voucherIds.add(v.id);
      pc.collectedAmount = roundMoney(pc.collectedAmount + p.amount);
      partyColMap.set(pk, pc);

      const ak = (p.area || 'Unspecified').toLowerCase();
      const ac = areaColMap.get(ak) || {
        area: p.area || 'Unspecified',
        city: p.city || 'Unspecified',
        parties: new Set<string>(),
        voucherIds: new Set<string>(),
        collectedAmount: 0,
      };
      ac.parties.add(pk);
      ac.voucherIds.add(v.id);
      ac.collectedAmount = roundMoney(ac.collectedAmount + p.amount);
      areaColMap.set(ak, ac);

      const ck = (p.city || 'Unspecified').toLowerCase();
      const cc = cityColMap.get(ck) || {
        city: p.city || 'Unspecified',
        parties: new Set<string>(),
        voucherIds: new Set<string>(),
        collectedAmount: 0,
      };
      cc.parties.add(pk);
      cc.voucherIds.add(v.id);
      cc.collectedAmount = roundMoney(cc.collectedAmount + p.amount);
      cityColMap.set(ck, cc);
    }
  }

  const partyWiseCollection = Array.from(partyColMap.values())
    .map((p) => ({
      custCode: p.custCode,
      custName: p.custName,
      settlementPartyName: p.settlementPartyName,
      area: p.area,
      city: p.city,
      vouchers: p.voucherIds.size,
      collectedAmount: p.collectedAmount,
    }))
    .sort((a, b) => b.collectedAmount - a.collectedAmount);

  const areaWiseCollection = Array.from(areaColMap.values())
    .map((a) => ({
      area: a.area,
      city: a.city,
      parties: a.parties.size,
      vouchers: a.voucherIds.size,
      collectedAmount: a.collectedAmount,
    }))
    .sort((a, b) => b.collectedAmount - a.collectedAmount);

  const cityWiseCollection = Array.from(cityColMap.values())
    .map((c) => ({
      city: c.city,
      parties: c.parties.size,
      vouchers: c.voucherIds.size,
      collectedAmount: c.collectedAmount,
    }))
    .sort((a, b) => b.collectedAmount - a.collectedAmount);

  // 6. Overdue Recovery
  const overdueRecovery = filteredInvoices
    .filter((i) => i.balanceStatus === 'UNPAID' && i.overdueDays > 0)
    .map((i) => ({
      invoiceNo: i.invoiceNo,
      issueDate: i.issueDate,
      dueDate: i.dueDate,
      overdueDays: i.overdueDays,
      custCode: i.ledgerCustCode,
      custName: i.ledgerCustName,
      salesmanName: i.salesmanName,
      area: i.area,
      originalAmount: i.originalAmount,
      receivedAmount: i.receivedAmount,
      outstandingAmount: i.outstandingAmount,
    }))
    .sort((a, b) => b.overdueDays - a.overdueDays || b.outstandingAmount - a.outstandingAmount);

  // 7. Invoice-wise Outstanding
  const invoiceWiseOutstanding = filteredInvoices.filter((i) => i.balanceStatus === 'UNPAID');

  // 8 & 9. Salesman-wise Outstanding & Collection vs Sales Performance
  const smMap = new Map<
    string,
    {
      salesmanName: string;
      parties: Set<string>;
      invoiceCount: number;
      unpaidCount: number;
      totalSales: number;
      totalReceived: number;
      totalOutstanding: number;
      overdueAmount: number;
      voucherCollected: number;
    }
  >();

  for (const inv of filteredInvoices) {
    const k = inv.salesmanName.toLowerCase();
    const cur = smMap.get(k) || {
      salesmanName: inv.salesmanName,
      parties: new Set<string>(),
      invoiceCount: 0,
      unpaidCount: 0,
      totalSales: 0,
      totalReceived: 0,
      totalOutstanding: 0,
      overdueAmount: 0,
      voucherCollected: 0,
    };
    cur.parties.add((inv.ledgerCustCode || inv.ledgerCustName).toLowerCase());
    cur.invoiceCount += 1;
    if (inv.balanceStatus === 'UNPAID') cur.unpaidCount += 1;
    cur.totalSales = roundMoney(cur.totalSales + inv.originalAmount);
    cur.totalReceived = roundMoney(cur.totalReceived + inv.receivedAmount);
    cur.totalOutstanding = roundMoney(cur.totalOutstanding + inv.outstandingAmount);
    if (inv.overdueDays > 0) cur.overdueAmount = roundMoney(cur.overdueAmount + inv.outstandingAmount);
    smMap.set(k, cur);
  }
  for (const v of postedVouchers) {
    const k = v.salesmanName.toLowerCase();
    const cur = smMap.get(k) || {
      salesmanName: v.salesmanName,
      parties: new Set<string>(),
      invoiceCount: 0,
      unpaidCount: 0,
      totalSales: 0,
      totalReceived: 0,
      totalOutstanding: 0,
      overdueAmount: 0,
      voucherCollected: 0,
    };
    cur.voucherCollected = roundMoney(cur.voucherCollected + v.totalAmount);
    smMap.set(k, cur);
  }

  const salesmanWiseOutstanding = Array.from(smMap.values())
    .map((s) => ({
      salesmanName: s.salesmanName,
      parties: s.parties.size,
      invoiceCount: s.invoiceCount,
      unpaidCount: s.unpaidCount,
      totalSales: s.totalSales,
      totalReceived: s.totalReceived,
      totalOutstanding: s.totalOutstanding,
      overdueAmount: s.overdueAmount,
    }))
    .sort((a, b) => b.totalOutstanding - a.totalOutstanding);

  const collectionVsSalesPerformance = Array.from(smMap.values())
    .map((s) => {
      const collected = Math.max(s.totalReceived, s.voucherCollected);
      return {
        salesmanName: s.salesmanName,
        totalSales: s.totalSales,
        totalCollected: collected,
        totalOutstanding: s.totalOutstanding,
        recoveryRatioPct: s.totalSales > 0 ? roundMoney((collected / s.totalSales) * 100) : 0,
      };
    })
    .sort((a, b) => b.totalSales - a.totalSales);

  // 10. Cash Collection Summary (all vouchers in filter range, including cancelled clearly marked)
  const cashCollectionSummary = recoveryVouchers
    .filter((v) => {
      const vd = normalizeIsoDate(v.voucherDate);
      if (fromDate && vd < fromDate) return false;
      if (toDate && vd > toDate) return false;
      if (
        salesmanFilter &&
        salesmanFilter !== 'ALL' &&
        !invoiceMatchesSalesman(
          { salesmanName: v.salesmanName, salesmanCode: v.salesmanCode || '', salesmanId: v.salesmanId },
          salesmanFilter,
          salesReps
        )
      ) {
        return false;
      }
      return true;
    })
    .map((v) => ({
      voucherNo: v.voucherNo,
      voucherDate: normalizeIsoDate(v.voucherDate),
      voucherType: v.voucherType === 'combined_multi' ? 'Combined Multi-Party' : 'Single Party',
      salesmanName: v.salesmanName,
      accountType: v.accountType.toUpperCase(),
      accountName: v.accountName,
      paymentMethod: v.paymentMethod,
      partyCount: v.partyCount,
      invoiceCount: v.invoiceCount,
      totalAmount: v.totalAmount,
      status: v.status.toUpperCase(),
    }))
    .sort((a, b) => b.voucherDate.localeCompare(a.voucherDate) || b.voucherNo.localeCompare(a.voucherNo));

  return {
    dailySalesmanRecovery,
    monthlySalesmanRecovery,
    partyWiseCollection,
    areaWiseCollection,
    cityWiseCollection,
    overdueRecovery,
    invoiceWiseOutstanding,
    salesmanWiseOutstanding,
    collectionVsSalesPerformance,
    cashCollectionSummary,
  };
}

/**
 * Ensures settlement-only accounts (such as Medical Reps invoiced via Account On = Med.Rep)
 * appear in Party Ledger and Recovery receipt pickers even if no Customer doc exists for them.
 */
export function appendSettlementPartiesFromInvoices(
  baseParties: UnifiedParty[],
  unifiedInvoices: UnifiedRecoveryInvoice[]
): UnifiedParty[] {
  const existingKeys = new Set<string>();
  for (const p of baseParties) {
    if (p.custCode) existingKeys.add(p.custCode.trim().toLowerCase());
    if (p.company) existingKeys.add(p.company.trim().toLowerCase());
    if (p.name) existingKeys.add(p.name.trim().toLowerCase());
  }

  const extras: UnifiedParty[] = [];
  for (const inv of unifiedInvoices) {
    if (inv.accountOn !== 'fake') continue;
    const settCode = (inv.ledgerCustCode || '').trim();
    const settName = (inv.ledgerCustName || '').trim();
    if (!settName && !settCode) continue;
    if (
      (settCode && existingKeys.has(settCode.toLowerCase())) ||
      (settName && existingKeys.has(settName.toLowerCase()))
    ) {
      continue;
    }
    if (settCode) existingKeys.add(settCode.toLowerCase());
    if (settName) existingKeys.add(settName.toLowerCase());
    extras.push({
      id: inv.settlementPartyId || `sett_${settCode || settName}`,
      custCode: settCode,
      name: settName || settCode,
      company: settName || settCode,
      custType: inv.settlementPartyType || 'Med.Rep',
      accountOn: 'normal',
      source: 'distribution',
    });
  }

  if (extras.length === 0) return baseParties;
  return [...baseParties, ...extras].sort((a, b) => a.company.localeCompare(b.company));
}
