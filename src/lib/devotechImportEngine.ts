import {
  BankAccount,
  CashBookCategory,
  CashBookEntry,
  Customer,
  DistributionSale,
  Expense,
  Invoice,
  ItemNetRate,
  ORG_ID,
  PartyLedgerNote,
  PharmaReturn,
  Product,
  PurchaseOrder,
  RecoveryVoucher,
  SalesmanDocument,
  SalesRep,
  StockBatch,
  Vendor,
} from '../types/erp';
import type { CoaAccount, CoaAccountType, JournalVoucher } from '../types/extensions';

export type DevotechUploadMode = 'full_dump' | 'split_files';

export type DevotechDatePreset = 'all' | '2026' | 'last_12m' | 'last_6m' | 'custom';

export interface DevotechDateFilter {
  preset: DevotechDatePreset;
  fromDate: string; // YYYY-MM-DD or ''
  toDate: string; // YYYY-MM-DD or ''
}

export type DevotechModuleKey =
  | 'banks'
  | 'customers'
  | 'cashbook'
  | 'sales'
  | 'salesmanCredit'
  | 'medRepCredit'
  | 'purchases'
  | 'inventory'
  | 'journalVouchers';

export type DevotechApplyMode = 'merge' | 'replace';

export interface DevotechProgress {
  phase: 'reading' | 'mapping' | 'done';
  fileName: string;
  fileIndex: number;
  totalFiles: number;
  bytesRead: number;
  totalBytes: number;
  linesRead: number;
  rowsParsed: number;
  currentTable: string;
  pct: number;
}

export interface DevotechBankSummary {
  headId: string;
  name: string;
  source: 'bankdtls' | 'heads_auto';
  openingBalance: number;
  totalIn: number;
  totalOut: number;
  closingBalance: number;
  txnCount: number;
  accountNumber?: string;
  branchName?: string;
}

export interface DevotechCreditSummary {
  headId: string;
  name: string;
  code: string;
  phone: string;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  salesCount: number;
  salesAmount: number;
  ledgerCount: number;
}

export interface DevotechWarning {
  severity: 'info' | 'warning';
  code: string;
  message: string;
  count: number;
}

export interface DevotechUnmappedTable {
  table: string;
  rowCount: number;
  suggestedFeature: string;
}

export interface DevotechScanResult {
  sourceFiles: string[];
  totalLines: number;
  totalRows: number;
  tableCounts: Record<string, number>;
  unmappedTables: DevotechUnmappedTable[];
  dateFilterApplied: DevotechDateFilter;
  detectedDateRange: { min: string; max: string };
  salesDateRange: { min: string; max: string };
  warnings: DevotechWarning[];
  // Reconciliation totals
  totals: {
    banksCount: number;
    bankClosingTotal: number;
    bankInTotal: number;
    bankOutTotal: number;
    customersCount: number;
    customerReceivableTotal: number;
    cashInTotal: number;
    cashOutTotal: number;
    cashEntryCount: number;
    salesInvoiceCount: number;
    salesLineCount: number;
    salesGrossTotal: number;
    salesReturnCount: number;
    creditNoteCount: number;
    salesmanCount: number;
    salesmanCreditBalance: number;
    salesmanSalesCount: number;
    medRepCount: number;
    medRepCreditBalance: number;
    medRepSalesCount: number;
    purchaseCount: number;
    vendorCount: number;
    productCount: number;
    batchCount: number;
    jvCount: number;
  };
  // Preview summaries
  bankSummaries: DevotechBankSummary[];
  salesmanSummaries: DevotechCreditSummary[];
  medRepSummaries: DevotechCreditSummary[];
  topCustomers: Array<{
    code: string;
    name: string;
    area: string;
    opening: number;
    closing: number;
    txnCount: number;
  }>;
  // Ready-to-apply ERP payloads
  payload: {
    banks: BankAccount[];
    customers: Customer[];
    vendors: Vendor[];
    products: Product[];
    itemRates: ItemNetRate[];
    stockBatches: StockBatch[];
    invoices: Invoice[];
    distributionSales: DistributionSale[];
    purchaseOrders: PurchaseOrder[];
    expenses: Expense[];
    cashBookEntries: CashBookEntry[];
    recoveryVouchers: RecoveryVoucher[];
    partyLedgerNotes: PartyLedgerNote[];
    pharmaReturns: PharmaReturn[];
    salesmen: SalesmanDocument[];
    salesReps: SalesRep[];
    coaAccounts: CoaAccount[];
    journalVouchers: JournalVoucher[];
  };
}

export interface DevotechCmdRecipes {
  gzipFullCmd: string;
  plainFullCmd: string;
  splitMastersCmd: string;
  splitSalesCmd: string;
  splitCashBankLedgerCmd: string;
  splitPurchasesStockCmd: string;
}

const RELEVANT_TABLES = new Set([
  'heads',
  'bankdtls',
  'pdtls',
  'areas',
  'cities',
  'regions',
  'smdtls',
  'mrdtls',
  'mngrdtls',
  'compdtls',
  'grps',
  'items',
  'batches',
  'sales',
  'sitems',
  'srtrn',
  'sritems',
  'crnotes',
  'crnitems',
  'purc',
  'pitems',
  'crcpts_misc',
  'cpymnts_misc',
  'salepymnts',
  'cash_deps',
  'crvs',
  'jvs',
  'jvtrans',
  'headled',
]);

const BANK_NAME_PATTERN = /\b(BANK|HBL|UBL|MCB|MEEZAN|ABL|NBP|BOP|ALFALAH|FAYSAL|ASKARI|SONERI|HABIB|BANKISLAM|JAZZCASH|EASYPAISA|SADAPAY|NAYAPAY|BOK|KHYBER)\b/i;
const SALARY_NAME_PATTERN = /\b(SALARY|SALARIES|WAGES|PAYROLL)\b/i;
const EXPENSE_NAME_PATTERN = /\b(EXPENSE|EXPENSES|RENT|ELECTRIC|BILL|FUEL|PETROL|TRANSPORT|FREIGHT|UTILITY)\b/i;
const REVENUE_NAME_PATTERN = /\b(REVENUE|SALES|INCOME|PROFIT|PROFIT AND LOSS)\b/i;
const EQUITY_NAME_PATTERN = /\b(CAPITAL|DRAWING|OWNER|PARTNER|ACCUMULATED)\b/i;

export function buildDevotechCmdRecipes(backupFilePath = 'E:\\Devomanager\\backup\\YOUR_REAL_BACKUP.backup'): DevotechCmdRecipes {
  const exe = '"E:\\Devomanager\\tools\\pg_restore.exe"';
  return {
    gzipFullCmd: `${exe} -f "E:\\Devomanager\\backup\\real_full.sql" "${backupFilePath}" && powershell -NoProfile -Command "$in=[IO.File]::OpenRead('E:\\Devomanager\\backup\\real_full.sql');$out=[IO.File]::Create('E:\\Devomanager\\backup\\real_full.sql.gz');$gz=New-Object IO.Compression.GZipStream($out,[IO.Compression.CompressionLevel]::Optimal);$in.CopyTo($gz);$gz.Close();$out.Close();$in.Close()"`,
    plainFullCmd: `${exe} -f "E:\\Devomanager\\backup\\real_full.sql" "${backupFilePath}"`,
    splitMastersCmd: `${exe} -t heads -t bankdtls -t pdtls -t areas -t cities -t regions -t smdtls -t mrdtls -t mngrdtls -t compdtls -t grps -t items -t batches -f "E:\\Devomanager\\backup\\01_masters.sql" "${backupFilePath}"`,
    splitSalesCmd: `${exe} -t sales -t sitems -t srtrn -t sritems -t crnotes -t crnitems -f "E:\\Devomanager\\backup\\02_sales.sql" "${backupFilePath}"`,
    splitCashBankLedgerCmd: `${exe} -t crcpts_misc -t cpymnts_misc -t salepymnts -t cash_deps -t crvs -t jvs -t jvtrans -t headled -f "E:\\Devomanager\\backup\\03_cash_bank_ledger.sql" "${backupFilePath}"`,
    splitPurchasesStockCmd: `${exe} -t purc -t pitems -f "E:\\Devomanager\\backup\\04_purchases.sql" "${backupFilePath}"`,
  };
}

/**
 * Unescapes a single PostgreSQL COPY text format field.
 * Handles \N (SQL NULL), \\, \t, \n, \r, \b, \f, \v.
 */
export function unescapePgCopyField(raw: string): string {
  if (raw === '\\N') return '';
  if (!raw.includes('\\')) return raw.trim();
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 't') out += '\t';
      else if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === '\\') out += '\\';
      else if (next === 'b') out += '\b';
      else if (next === 'f') out += '\f';
      else if (next === 'v') out += '\v';
      else out += next;
      i++;
    } else {
      out += ch;
    }
  }
  return out.trim();
}

function toNum(raw?: string): number {
  if (!raw) return 0;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : 0;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function normalizeIsoDate(raw?: string): string {
  if (!raw) return '';
  const s = raw.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function monthKeyOf(isoDate: string): string {
  return isoDate.length >= 7 ? isoDate.slice(0, 7) : '2026-01';
}

function formatDisplayDate(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function resolveDateFilterRange(filter: DevotechDateFilter, referenceDate?: string): { from: string; to: string } {
  const ref = normalizeIsoDate(referenceDate) || new Date().toISOString().slice(0, 10);
  if (filter.preset === 'all') return { from: '', to: '' };
  if (filter.preset === 'custom') {
    return {
      from: normalizeIsoDate(filter.fromDate),
      to: normalizeIsoDate(filter.toDate),
    };
  }
  if (filter.preset === '2026') return { from: '2026-01-01', to: '2026-12-31' };
  const refDt = new Date(`${ref}T00:00:00Z`);
  if (Number.isNaN(refDt.getTime())) return { from: '', to: '' };
  const monthsBack = filter.preset === 'last_6m' ? 6 : 12;
  refDt.setUTCMonth(refDt.getUTCMonth() - monthsBack);
  return { from: refDt.toISOString().slice(0, 10), to: ref };
}

function isInDateRange(date: string, from: string, to: string): boolean {
  if (!date) return !from && !to;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function makeCode(prefix: string, id: string, rawCode?: string): string {
  const clean = (rawCode || '').trim();
  if (clean && clean !== '0') return clean.slice(0, 32);
  return `${prefix}-${id}`;
}

interface RawHead {
  headid: string;
  headname: string;
  type: string;
  opening: number;
}

interface RawArea {
  areaid: string;
  areaname: string;
  cityid: string;
}

interface RawCity {
  cityid: string;
  cityname: string;
  regid: string;
}

interface RawParty {
  headid: string;
  address: string;
  areaid: string;
  phone: string;
  mobile: string;
  person: string;
  ntn: string;
  code: string;
  active: boolean;
  licenceno: string;
  licencedate: string;
  licenceno2: string;
  licencedate2: string;
  crlimit: number;
  smid: string;
  type: string;
}

interface RawBankDetail {
  headid: string;
  accountno?: string;
  branch?: string;
  address?: string;
  phone?: string;
  iban?: string;
  active?: boolean;
}

interface RawSalesman {
  headid: string;
  address: string;
  phone: string;
  mobile: string;
  active: boolean;
  cnic: string;
  crlimit: number;
}

interface RawMedRep {
  headid: string;
  grpid: string;
  shortname: string;
  address: string;
  phone: string;
  mobile: string;
  active: boolean;
  crlimit: number;
}

interface RawComp {
  headid: string;
  address: string;
  cityid: string;
  phone: string;
  person: string;
  mobile: string;
  active: boolean;
  ntn: string;
  email: string;
  code: string;
}

interface RawGroup {
  grpid: string;
  grpname: string;
  compid: string;
}

interface RawItem {
  itemid: string;
  itemfname: string;
  itemname: string;
  grpid: string;
  code: string;
  pprice: number;
  tprice: number;
  rprice: number;
  nprice: number;
  compname: string;
  packing: string;
  active: boolean;
  fridge: boolean;
  drugtype: string;
}

interface RawBatch {
  batchid: string;
  itemid: string;
  batchname: string;
  date: string;
  edate: string;
  nprice: number;
  tprice: number;
  rprice: number;
  rmn: number;
  opn_bonus: number;
  hold: boolean;
}

interface RawSale {
  saleid: string;
  invno: string;
  date: string;
  partyid: string;
  smid: string;
  acnton: string;
  acntid: string;
  note: string;
  crdays: number;
  acntterm: string;
  stockamt: number;
  netamt: number;
  discamt: number;
  discamt2: number;
  whtRate: number;
  whtAmt: number;
  cash: boolean;
  compid: string;
  bookerid: string;
}

interface RawSaleItem {
  saleid: string;
  sno: string;
  itemid: string;
  batchid: string;
  qty: number;
  bqty: number;
  price: number;
  tprice: number;
  discamt: number;
  sdiscamt: number;
  amt: number;
}

interface RawReturn {
  srid: string;
  saleid: string;
  date: string;
  returnType: string;
  reason: string;
  stockamt: number;
  netamt: number;
}

interface RawReturnItem {
  srid: string;
  sno: string;
  origSno?: string;
  itemid?: string;
  batchid?: string;
  qty: number;
  bqty: number;
  amt: number;
}

interface RawCreditNote {
  typeid: string;
  memono: string;
  partyid: string;
  date: string;
  reason: string;
  smid: string;
  amt: number;
  acntid: string;
  saleid: string;
}

interface RawCreditNoteItem {
  cnid: string;
  sno: string;
  itemid?: string;
  batchid?: string;
  qty: number;
  bqty: number;
  amt: number;
  rate: number;
}

interface RawPurchase {
  purcid: string;
  invno: string;
  grnno: string;
  partyid: string;
  date: string;
  cartons: number;
  invdate: string;
  amt: number;
  acntterm: string;
  whtRate: number;
  whtAmt: number;
  stRate: number;
  stAmt: number;
  adjAmt: number;
  adjDetail: string;
  type: string;
}

interface RawCashReceiptMisc {
  typeid: string;
  date: string;
  headid: string;
  reason: string;
  amt: number;
  term: string;
  termno: string;
  bankid: string;
  bankno: string;
  smid: string;
  compid: string;
  remarks: string;
  source: string;
  sourceid: string;
}

interface RawCashPaymentMisc {
  typeid: string;
  date: string;
  headid: string;
  reason: string;
  amt: number;
  bankid: string;
  bankno: string;
  type: string;
  remarks: string;
  smid: string;
  compid: string;
  slipno: string;
}

interface RawSalePayment {
  type: string;
  typeid: string;
  saleid: string;
  date: string;
  amt: number;
  smid: string;
  compid: string;
  term: string;
  termno: string;
  bankid: string;
  bankno: string;
  remarks: string;
}

interface RawCashDep {
  typeid: string;
  bankid: string;
  bankno: string;
  bankdate: string;
  amt: number;
}

interface RawCrv {
  typeid: string;
  no: string;
  date: string;
  smid: string;
  remarks: string;
}

interface RawJv {
  typeid: string;
  title: string;
  vno: string;
  date: string;
}

interface RawJvTrans {
  typeid: string;
  sno: string;
  mode: string;
  headid: string;
  detail: string;
  amt: number;
}

interface RawHeadLed {
  headid: string;
  type: string;
  typeid: string;
  date: string;
  detail: string;
  amt: number;
  cash: boolean;
}

export class DevotechDumpCollector {
  readonly tableCounts: Record<string, number> = {};
  readonly sourceFiles: string[] = [];
  totalLines = 0;
  totalRows = 0;

  private currentTable: string | null = null;
  private colIndex: Record<string, number> = {};

  private readonly heads = new Map<string, RawHead>();
  private readonly bankDetails = new Map<string, RawBankDetail>();
  private readonly areas = new Map<string, RawArea>();
  private readonly cities = new Map<string, RawCity>();
  private readonly regions = new Map<string, string>();
  private readonly parties = new Map<string, RawParty>();
  private readonly salesmen = new Map<string, RawSalesman>();
  private readonly medreps = new Map<string, RawMedRep>();
  private readonly managers = new Map<string, { headid: string; mobile: string; compid: string }>();
  private readonly comps = new Map<string, RawComp>();
  private readonly grps = new Map<string, RawGroup>();
  private readonly items = new Map<string, RawItem>();
  private readonly batches = new Map<string, RawBatch>();
  private readonly sales = new Map<string, RawSale>();
  private readonly saleItems: RawSaleItem[] = [];
  private readonly saleItemsBySale = new Map<string, RawSaleItem[]>();
  private readonly returns: RawReturn[] = [];
  private readonly returnItemsBySr = new Map<string, RawReturnItem[]>();
  private readonly creditNotes: RawCreditNote[] = [];
  private readonly creditNoteItemsByCn = new Map<string, RawCreditNoteItem[]>();
  private readonly purchases: RawPurchase[] = [];
  private readonly crcptsMisc: RawCashReceiptMisc[] = [];
  private readonly cpymntsMisc: RawCashPaymentMisc[] = [];
  private readonly salePayments: RawSalePayment[] = [];
  private readonly cashDeps: RawCashDep[] = [];
  private readonly crvs = new Map<string, RawCrv>();
  private readonly jvs = new Map<string, RawJv>();
  private readonly jvTrans: RawJvTrans[] = [];
  private readonly headled: RawHeadLed[] = [];
  private readonly referencedBankIds = new Set<string>();

  startFile(name: string): void {
    this.currentTable = null;
    this.colIndex = {};
    if (!this.sourceFiles.includes(name)) this.sourceFiles.push(name);
  }

  getCurrentTable(): string {
    return this.currentTable || '';
  }

  processLine(rawLine: string): void {
    this.totalLines++;
    let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.charCodeAt(0) === 0xfeff) {
      line = line.slice(1);
    }

    if (this.currentTable) {
      if (line === '\\.') {
        this.currentTable = null;
        this.colIndex = {};
        return;
      }
      if (!line) return;
      this.tableCounts[this.currentTable] = (this.tableCounts[this.currentTable] || 0) + 1;
      this.totalRows++;
      if (RELEVANT_TABLES.has(this.currentTable)) {
        this.ingestRow(this.currentTable, line);
      }
      return;
    }

    if (line.length > 10 && /^COPY\s+/i.test(line)) {
      const m = line.match(
        /^COPY\s+(?:(?:"?public"?|[a-zA-Z0-9_"]+)\.)?"?([a-zA-Z0-9_]+)"?\s*\(([^)]+)\)\s+FROM\s+stdin\s*;/i
      );
      if (m) {
        this.currentTable = m[1].toLowerCase();
        const cols = m[2].split(',').map((s) => s.trim().replace(/^"|"$/g, '').toLowerCase());
        const idx: Record<string, number> = {};
        for (let i = 0; i < cols.length; i++) idx[cols[i]] = i;
        this.colIndex = idx;
      }
    }
  }

  private ingestRow(table: string, line: string): void {
    const parts = line.split('\t');
    const idx = this.colIndex;
    const g = (col: string): string => {
      const i = idx[col];
      return i !== undefined && i < parts.length ? unescapePgCopyField(parts[i]) : '';
    };
    const isTrue = (col: string): boolean => {
      const v = g(col).toLowerCase();
      return v === 't' || v === 'true' || v === '1';
    };

    switch (table) {
      case 'heads': {
        const headid = g('headid');
        if (!headid) return;
        this.heads.set(headid, {
          headid,
          headname: g('headname') || `Head ${headid}`,
          type: g('type').toLowerCase(),
          opening: toNum(g('opening')),
        });
        break;
      }
      case 'bankdtls': {
        const headid = g('headid');
        if (!headid) return;
        this.bankDetails.set(headid, {
          headid,
          accountno: g('accountno') || g('acntno') || g('accno') || '',
          branch: g('branch') || g('branchname') || '',
          address: g('address'),
          phone: g('phone'),
          iban: g('iban'),
          active: idx.active !== undefined ? isTrue('active') : true,
        });
        break;
      }
      case 'areas': {
        const areaid = g('areaid');
        if (areaid) {
          this.areas.set(areaid, { areaid, areaname: g('areaname'), cityid: g('cityid') });
        }
        break;
      }
      case 'cities': {
        const cityid = g('cityid');
        if (cityid) {
          this.cities.set(cityid, { cityid, cityname: g('cityname'), regid: g('regid') });
        }
        break;
      }
      case 'regions': {
        const regid = g('regid');
        if (regid) this.regions.set(regid, g('regname'));
        break;
      }
      case 'pdtls': {
        const headid = g('headid');
        if (!headid) return;
        this.parties.set(headid, {
          headid,
          address: g('address'),
          areaid: g('areaid'),
          phone: g('phone'),
          mobile: g('mobile'),
          person: g('person'),
          ntn: g('ntn') || g('strn'),
          code: g('code') || g('p_code'),
          active: idx.active !== undefined ? isTrue('active') : true,
          licenceno: g('licenceno'),
          licencedate: normalizeIsoDate(g('licencedate')),
          licenceno2: g('licenceno2'),
          licencedate2: normalizeIsoDate(g('licencedate2')),
          crlimit: toNum(g('crlimit')),
          smid: g('smid'),
          type: g('type'),
        });
        break;
      }
      case 'smdtls': {
        const headid = g('headid');
        if (!headid) return;
        this.salesmen.set(headid, {
          headid,
          address: g('address'),
          phone: g('phone'),
          mobile: g('mobile'),
          active: idx.active !== undefined ? isTrue('active') : true,
          cnic: g('cnic'),
          crlimit: toNum(g('crlimit')),
        });
        break;
      }
      case 'mrdtls': {
        const headid = g('headid');
        if (!headid) return;
        this.medreps.set(headid, {
          headid,
          grpid: g('grpid'),
          shortname: g('shortname'),
          address: g('address'),
          phone: g('phone'),
          mobile: g('mobile'),
          active: idx.active !== undefined ? isTrue('active') : true,
          crlimit: toNum(g('crlimit')),
        });
        break;
      }
      case 'mngrdtls': {
        const headid = g('headid');
        if (headid) this.managers.set(headid, { headid, mobile: g('mobile') || g('phone'), compid: g('compid') });
        break;
      }
      case 'compdtls': {
        const headid = g('headid');
        if (!headid) return;
        this.comps.set(headid, {
          headid,
          address: g('address'),
          cityid: g('cityid'),
          phone: g('phone'),
          person: g('person'),
          mobile: g('mobile'),
          active: idx.active !== undefined ? isTrue('active') : true,
          ntn: g('ntn'),
          email: g('email'),
          code: g('code') || g('compcode'),
        });
        break;
      }
      case 'grps': {
        const grpid = g('grpid');
        if (grpid) this.grps.set(grpid, { grpid, grpname: g('grpname'), compid: g('compid') });
        break;
      }
      case 'items': {
        const itemid = g('itemid');
        if (!itemid) return;
        this.items.set(itemid, {
          itemid,
          itemfname: g('itemfname') || g('itemname') || `Item ${itemid}`,
          itemname: g('itemname'),
          grpid: g('grpid'),
          code: g('code') || g('compcode') || itemid,
          pprice: toNum(g('pprice')),
          tprice: toNum(g('tprice')),
          rprice: toNum(g('rprice')),
          nprice: toNum(g('nprice')),
          compname: g('compname'),
          packing: g('packing'),
          active: idx.active !== undefined ? isTrue('active') : true,
          fridge: isTrue('fridge'),
          drugtype: g('drugtype'),
        });
        break;
      }
      case 'batches': {
        const batchid = g('batchid');
        if (!batchid) return;
        this.batches.set(batchid, {
          batchid,
          itemid: g('itemid'),
          batchname: g('batchname') || `B-${batchid}`,
          date: normalizeIsoDate(g('date')),
          edate: normalizeIsoDate(g('edate')),
          nprice: toNum(g('nprice')),
          tprice: toNum(g('tprice')),
          rprice: toNum(g('rprice')),
          rmn: toNum(g('rmn')),
          opn_bonus: toNum(g('opn_bonus')),
          hold: isTrue('hold'),
        });
        break;
      }
      case 'sales': {
        const saleid = g('saleid');
        if (!saleid) return;
        this.sales.set(saleid, {
          saleid,
          invno: g('invno') || saleid,
          date: normalizeIsoDate(g('date')),
          partyid: g('partyid'),
          smid: g('smid'),
          acnton: g('acnton') || 'Party',
          acntid: g('acntid'),
          note: g('note'),
          crdays: toNum(g('crdays')),
          acntterm: g('acntterm') || 'Credit',
          stockamt: toNum(g('stockamt')),
          netamt: toNum(g('netamt')),
          discamt: toNum(g('discamt')),
          discamt2: toNum(g('discamt2')),
          whtRate: toNum(g('wht_rate')),
          whtAmt: toNum(g('wht_amt')),
          cash: isTrue('cash'),
          compid: g('compid'),
          bookerid: g('bookerid'),
        });
        break;
      }
      case 'sitems': {
        const saleid = g('saleid');
        if (!saleid) return;
        const row: RawSaleItem = {
          saleid,
          sno: g('sno'),
          itemid: g('itemid'),
          batchid: g('batchid'),
          qty: toNum(g('qty')),
          bqty: toNum(g('bqty')),
          price: toNum(g('price')),
          tprice: toNum(g('tprice')),
          discamt: toNum(g('discamt')),
          sdiscamt: toNum(g('sdiscamt')),
          amt: toNum(g('amt')),
        };
        this.saleItems.push(row);
        const list = this.saleItemsBySale.get(saleid);
        if (list) list.push(row);
        else this.saleItemsBySale.set(saleid, [row]);
        break;
      }
      case 'srtrn': {
        const srid = g('srid');
        if (!srid) return;
        this.returns.push({
          srid,
          saleid: g('saleid'),
          date: normalizeIsoDate(g('date')),
          returnType: g('return'),
          reason: g('reason'),
          stockamt: toNum(g('stockamt')),
          netamt: toNum(g('netamt')),
        });
        break;
      }
      case 'sritems': {
        const srid = g('srid');
        if (!srid) return;
        const row: RawReturnItem = {
          srid,
          sno: g('sno'),
          origSno: g('origsno') || g('ssno') || g('salesno') || g('sale_sno') || g('isno') || undefined,
          itemid: g('itemid') || g('item_id') || g('itid') || g('prodid') || undefined,
          batchid: g('batchid') || g('batch_id') || undefined,
          qty: toNum(g('qty')),
          bqty: toNum(g('bqty')),
          amt: toNum(g('amt')),
        };
        const list = this.returnItemsBySr.get(srid);
        if (list) list.push(row);
        else this.returnItemsBySr.set(srid, [row]);
        break;
      }
      case 'crnotes': {
        const typeid = g('typeid');
        if (!typeid) return;
        this.creditNotes.push({
          typeid,
          memono: g('memono') || typeid,
          partyid: g('partyid'),
          date: normalizeIsoDate(g('date')),
          reason: g('reason'),
          smid: g('smid'),
          amt: toNum(g('amt')),
          acntid: g('acntid'),
          saleid: g('saleid'),
        });
        break;
      }
      case 'crnitems': {
        const cnid = g('typeid') || g('cnid') || g('crnid') || g('crnoteid') || g('memoid') || g('nid');
        if (!cnid) return;
        const row: RawCreditNoteItem = {
          cnid,
          sno: g('sno') || g('srno') || '',
          itemid: g('itemid') || g('item_id') || g('itid') || g('prodid') || undefined,
          batchid: g('batchid') || g('batch_id') || undefined,
          qty: toNum(g('qty') || g('qnty') || g('units')),
          bqty: toNum(g('bqty') || g('bonus')),
          amt: toNum(g('amt') || g('netamt') || g('amount') || g('total')),
          rate: toNum(g('tp') || g('rate') || g('price')),
        };
        const list = this.creditNoteItemsByCn.get(cnid);
        if (list) list.push(row);
        else this.creditNoteItemsByCn.set(cnid, [row]);
        break;
      }
      case 'purc': {
        const purcid = g('purcid');
        if (!purcid) return;
        this.purchases.push({
          purcid,
          invno: g('invno') || purcid,
          grnno: g('grnno') || purcid,
          partyid: g('partyid'),
          date: normalizeIsoDate(g('date')),
          cartons: toNum(g('cartons')),
          invdate: normalizeIsoDate(g('invdate')),
          amt: toNum(g('amt')),
          acntterm: g('acntterm') || 'Credit',
          whtRate: toNum(g('wht_rate')),
          whtAmt: toNum(g('wht_amt')),
          stRate: toNum(g('st_rate')),
          stAmt: toNum(g('st_amt')),
          adjAmt: toNum(g('adj_amt')),
          adjDetail: g('adj_detail'),
          type: g('type') || 'purc',
        });
        break;
      }
      case 'crcpts_misc': {
        const bankid = g('bankid');
        if (bankid && bankid !== '0') this.referencedBankIds.add(bankid);
        this.crcptsMisc.push({
          typeid: g('typeid'),
          date: normalizeIsoDate(g('date')),
          headid: g('headid'),
          reason: g('reason'),
          amt: toNum(g('amt')),
          term: g('term') || 'Cash',
          termno: g('termno'),
          bankid,
          bankno: g('bankno'),
          smid: g('smid'),
          compid: g('compid'),
          remarks: g('remarks'),
          source: g('source'),
          sourceid: g('sourceid'),
        });
        break;
      }
      case 'cpymnts_misc': {
        const bankid = g('bankid');
        if (bankid && bankid !== '0') this.referencedBankIds.add(bankid);
        this.cpymntsMisc.push({
          typeid: g('typeid'),
          date: normalizeIsoDate(g('date')),
          headid: g('headid'),
          reason: g('reason'),
          amt: toNum(g('amt')),
          bankid,
          bankno: g('bankno'),
          type: g('type'),
          remarks: g('remarks'),
          smid: g('smid'),
          compid: g('compid'),
          slipno: g('slipno'),
        });
        break;
      }
      case 'salepymnts': {
        const bankid = g('bankid');
        if (bankid && bankid !== '0') this.referencedBankIds.add(bankid);
        this.salePayments.push({
          type: g('type'),
          typeid: g('typeid'),
          saleid: g('saleid'),
          date: normalizeIsoDate(g('date')),
          amt: toNum(g('amt')),
          smid: g('smid'),
          compid: g('compid'),
          term: g('term') || 'Cash',
          termno: g('termno'),
          bankid,
          bankno: g('bankno'),
          remarks: g('remarks'),
        });
        break;
      }
      case 'cash_deps': {
        const bankid = g('bankid');
        if (bankid && bankid !== '0') this.referencedBankIds.add(bankid);
        this.cashDeps.push({
          typeid: g('typeid'),
          bankid,
          bankno: g('bankno'),
          bankdate: normalizeIsoDate(g('bankdate')),
          amt: toNum(g('amt')),
        });
        break;
      }
      case 'crvs': {
        const typeid = g('typeid');
        if (!typeid) return;
        this.crvs.set(typeid, {
          typeid,
          no: g('no') || typeid,
          date: normalizeIsoDate(g('date')),
          smid: g('smid'),
          remarks: g('remarks'),
        });
        break;
      }
      case 'jvs': {
        const typeid = g('typeid');
        if (!typeid) return;
        this.jvs.set(typeid, {
          typeid,
          title: g('title') || `Journal Voucher #${typeid}`,
          vno: g('vno') || typeid,
          date: normalizeIsoDate(g('date')),
        });
        break;
      }
      case 'jvtrans': {
        this.jvTrans.push({
          typeid: g('typeid'),
          sno: g('sno'),
          mode: g('mode'),
          headid: g('headid'),
          detail: g('detail'),
          amt: toNum(g('amt')),
        });
        break;
      }
      case 'headled': {
        this.headled.push({
          headid: g('headid'),
          type: g('type'),
          typeid: g('typeid'),
          date: normalizeIsoDate(g('date')),
          detail: g('detail'),
          amt: toNum(g('amt')),
          cash: isTrue('cash'),
        });
        break;
      }
    }
  }

  private getHeadName(headid: string): string {
    return this.heads.get(headid)?.headname || (headid && headid !== '0' ? `Head #${headid}` : 'Unassigned');
  }

  private getAreaLabel(areaid: string): string {
    const a = this.areas.get(areaid);
    if (!a) return '';
    const c = this.cities.get(a.cityid);
    if (c?.cityname && c.cityname.toLowerCase() !== a.areaname.toLowerCase()) {
      return `${a.areaname}, ${c.cityname}`;
    }
    return a.areaname || c?.cityname || '';
  }

  private getCompanyForGroup(grpid: string, fallback?: string): string {
    const g = this.grps.get(grpid);
    if (g?.compid) {
      const cname = this.heads.get(g.compid)?.headname;
      if (cname) return cname.toUpperCase().slice(0, 40);
    }
    if (fallback) return fallback.toUpperCase().slice(0, 40);
    return g?.grpname ? g.grpname.toUpperCase().slice(0, 40) : 'GENERAL';
  }

  buildScanResult(dateFilter: DevotechDateFilter, createdBy = 'Devotech Import'): DevotechScanResult {
    const nowIso = new Date().toISOString();
    const todayDate = nowIso.slice(0, 10);
    const maxSensibleDate = `${Number(todayDate.slice(0, 4)) + 1}-12-31`;

    // Detect overall date range across sales & headled (ignore obvious future typos)
    const detectedDateRange = { min: '', max: '' };
    const salesDateRange = { min: '', max: '' };
    const bump = (r: { min: string; max: string }, d: string) => {
      if (!d || d > maxSensibleDate) return;
      if (!r.min || d < r.min) r.min = d;
      if (!r.max || d > r.max) r.max = d;
    };
    for (const s of this.sales.values()) {
      bump(salesDateRange, s.date);
      bump(detectedDateRange, s.date);
    }
    for (const hl of this.headled) bump(detectedDateRange, hl.date);

    const { from, to } = resolveDateFilterRange(dateFilter, detectedDateRange.max || todayDate);
    const inRange = (d: string) => isInDateRange(d, from, to);

    // Track future typo dates
    let futureTypoCount = 0;
    for (const crv of this.crvs.values()) {
      if (crv.date && crv.date > maxSensibleDate) futureTypoCount++;
    }
    for (const hl of this.headled) {
      if (hl.date && hl.date > maxSensibleDate) futureTypoCount++;
    }

    // 1. Detect Bank Accounts (bankdtls + referenced bankids + name heuristic on type='heads')
    const bankHeadIds = new Set<string>();
    for (const id of this.bankDetails.keys()) bankHeadIds.add(id);
    for (const id of this.referencedBankIds) {
      if (this.heads.has(id)) bankHeadIds.add(id);
    }
    for (const [hid, h] of this.heads) {
      if (h.type === 'heads' && BANK_NAME_PATTERN.test(h.headname)) {
        bankHeadIds.add(hid);
      }
    }

    // 2. Roll forward head balances relative to `from` cutoff date
    const prePeriodDelta = new Map<string, number>();
    const periodDebit = new Map<string, number>();
    const periodCredit = new Map<string, number>();
    const periodCount = new Map<string, number>();
    let missingHeadLedRows = 0;

    for (const hl of this.headled) {
      if (!this.heads.has(hl.headid)) missingHeadLedRows++;
      if (from && hl.date && hl.date < from) {
        prePeriodDelta.set(hl.headid, (prePeriodDelta.get(hl.headid) || 0) + hl.amt);
        continue;
      }
      if (!inRange(hl.date)) continue;
      periodCount.set(hl.headid, (periodCount.get(hl.headid) || 0) + 1);
      if (hl.amt >= 0) periodDebit.set(hl.headid, (periodDebit.get(hl.headid) || 0) + hl.amt);
      else periodCredit.set(hl.headid, (periodCredit.get(hl.headid) || 0) + Math.abs(hl.amt));
    }

    const getOpeningAsOfFrom = (hid: string): number =>
      round2((this.heads.get(hid)?.opening || 0) + (prePeriodDelta.get(hid) || 0));

    // 3. Map Banks
    const banks: BankAccount[] = [];
    const bankSummaries: DevotechBankSummary[] = [];
    const bankHeadNameMap = new Map<string, string>();
    for (const bid of bankHeadIds) {
      const h = this.heads.get(bid);
      if (!h) continue;
      const bd = this.bankDetails.get(bid);
      const openingBalance = getOpeningAsOfFrom(bid);
      const totalIn = round2(periodDebit.get(bid) || 0);
      const totalOut = round2(periodCredit.get(bid) || 0);
      const closingBalance = round2(openingBalance + totalIn - totalOut);
      const txnCount = periodCount.get(bid) || 0;
      bankHeadNameMap.set(bid, h.headname);
      banks.push({
        id: `devo_bank_${bid}`,
        orgId: ORG_ID,
        bankName: h.headname,
        accountTitle: h.headname,
        accountNumber: bd?.accountno || `DEVO-${bid}`,
        branchName: bd?.branch || undefined,
        iban: bd?.iban || undefined,
        openingBalance,
        status: bd?.active === false ? 'inactive' : 'active',
        notes: bd ? 'Imported from Devotech bankdtls' : 'Auto-detected from Devotech heads & bank entries',
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      bankSummaries.push({
        headId: bid,
        name: h.headname,
        source: bd ? 'bankdtls' : 'heads_auto',
        openingBalance,
        totalIn,
        totalOut,
        closingBalance,
        txnCount,
        accountNumber: bd?.accountno || undefined,
        branchName: bd?.branch || undefined,
      });
    }

    // 4. Map Customers / Parties
    const customers: Customer[] = [];
    const partyClosingMap = new Map<string, { code: string; name: string; area: string; opening: number; closing: number; txnCount: number }>();
    const partyLedgerNotes: PartyLedgerNote[] = [];

    for (const [hid, p] of this.parties) {
      const h = this.heads.get(hid);
      const name = h?.headname || `Party ${hid}`;
      const code = makeCode('P', hid, p.code);
      const area = this.getAreaLabel(p.areaid);
      const opening = getOpeningAsOfFrom(hid);
      const dr = round2(periodDebit.get(hid) || 0);
      const cr = round2(periodCredit.get(hid) || 0);
      const closing = round2(opening + dr - cr);
      const txnCount = periodCount.get(hid) || 0;
      customers.push({
        id: `devo_cust_${hid}`,
        orgId: ORG_ID,
        custCode: code,
        name: p.person || name,
        company: name,
        email: '',
        phone: p.mobile || p.phone || undefined,
        address: [p.address, area].filter(Boolean).join(', ') || undefined,
        ntn: p.ntn || undefined,
        custType: p.type || 'Pharmacy',
        licenseNo: p.licenceno || undefined,
        licenseExpiry: p.licencedate || undefined,
        form9No: p.licenceno2 || undefined,
        form9Expiry: p.licencedate2 || undefined,
        creditLimit: round2(p.crlimit),
        balance: closing,
        status: p.active ? 'active' : 'inactive',
        accountOn: 'normal',
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      partyClosingMap.set(hid, { code, name, area, opening, closing, txnCount });

      if (Math.abs(opening) >= 0.01) {
        partyLedgerNotes.push({
          id: `devo_open_p_${hid}`,
          orgId: ORG_ID,
          voucherNo: `DEVO-OB-${code}`,
          noteDate: from || detectedDateRange.min || todayDate,
          noteType: 'opening_balance',
          custCode: code,
          custName: name,
          accountOn: 'normal',
          salesmanName: p.smid && p.smid !== '0' ? this.getHeadName(p.smid) : undefined,
          area: area || undefined,
          amount: Math.abs(opening),
          direction: opening >= 0 ? 'debit' : 'credit',
          remarks: from ? `Rolled-forward Devotech opening balance before ${from}` : 'Devotech opening balance',
          status: 'posted',
          createdBy,
          createdByName: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // 5. Map Companies / Vendors
    const vendors: Vendor[] = [];
    for (const [hid, c] of this.comps) {
      const h = this.heads.get(hid);
      const name = h?.headname || `Company ${hid}`;
      const opening = getOpeningAsOfFrom(hid);
      const closing = round2(opening + (periodDebit.get(hid) || 0) - (periodCredit.get(hid) || 0));
      const city = this.cities.get(c.cityid)?.cityname || '';
      vendors.push({
        id: `devo_vendor_${hid}`,
        orgId: ORG_ID,
        name: c.person || name,
        company: name,
        email: c.email || '',
        phone: c.mobile || c.phone || undefined,
        category: 'Pharmaceutical Principal',
        paymentTerms: 'Credit',
        balance: closing,
        status: c.active ? 'active' : 'inactive',
        notes: [c.address, city, c.ntn ? `NTN: ${c.ntn}` : ''].filter(Boolean).join(' · ') || undefined,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      } as Vendor);
    }

    // 6. Map Items & Batches
    const products: Product[] = [];
    const itemRates: ItemNetRate[] = [];
    const stockByItem = new Map<string, number>();
    for (const b of this.batches.values()) {
      stockByItem.set(b.itemid, (stockByItem.get(b.itemid) || 0) + b.rmn);
    }
    for (const [itemid, it] of this.items) {
      const company = this.getCompanyForGroup(it.grpid, it.compname);
      const groupName = this.grps.get(it.grpid)?.grpname || company;
      const sku = makeCode('ITM', itemid, it.code);
      products.push({
        id: `devo_prod_${itemid}`,
        orgId: ORG_ID,
        sku,
        name: it.itemfname,
        category: company,
        unit: it.packing || 'PACK',
        costPrice: round2(it.nprice || it.pprice),
        unitPrice: round2(it.tprice || it.rprice),
        mrp: round2(it.rprice),
        stockQty: round2(stockByItem.get(itemid) || 0),
        reorderLevel: 10,
        isNarcotic: /narc|ctrl/i.test(it.drugtype),
        status: it.active ? 'active' : 'discontinued',
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      itemRates.push({
        id: `devo_rate_${itemid}`,
        orgId: ORG_ID,
        company,
        itemGroup: groupName,
        prodCode: sku,
        prodName: it.itemfname,
        mrp: round2(it.rprice),
        tpRate: round2(it.tprice),
        netCostRate: round2(it.nprice || it.pprice),
        supplier: company,
        isNarcotic: /narc|ctrl/i.test(it.drugtype),
        updatedBy: createdBy,
        updatedAt: nowIso,
      });
    }

    const stockBatches: StockBatch[] = [];
    for (const [batchid, b] of this.batches) {
      const it = this.items.get(b.itemid);
      if (!it) continue;
      const company = this.getCompanyForGroup(it.grpid, it.compname);
      stockBatches.push({
        id: `devo_batch_${batchid}`,
        orgId: ORG_ID,
        company,
        prodCode: makeCode('ITM', b.itemid, it.code),
        prodName: it.itemfname,
        batchCode: b.batchname,
        expiryDate: b.edate || undefined,
        mrp: round2(b.rprice || it.rprice),
        tp: round2(b.tprice || it.tprice),
        batchPrice: round2(b.nprice || it.nprice || it.pprice),
        closingUnits: round2(b.rmn),
        closingBonus: round2(b.opn_bonus),
        date: b.date || detectedDateRange.max || todayDate,
        supplier: company,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // 7. Map Salesmen & Medical Reps + track their sales credits
    const smSalesStats = new Map<string, { count: number; amount: number }>();
    const mrSalesStats = new Map<string, { count: number; amount: number }>();

    for (const s of this.sales.values()) {
      if (!inRange(s.date)) continue;
      const acnt = s.acnton.trim().toLowerCase();
      if (acnt === 'saleman' || acnt === 'salesman' || acnt === 'booker') {
        const key = s.acntid || s.smid;
        const cur = smSalesStats.get(key) || { count: 0, amount: 0 };
        cur.count++;
        cur.amount += s.netamt;
        smSalesStats.set(key, cur);
      } else if (acnt.includes('med')) {
        const key = s.acntid || s.partyid;
        const cur = mrSalesStats.get(key) || { count: 0, amount: 0 };
        cur.count++;
        cur.amount += s.netamt;
        mrSalesStats.set(key, cur);
      }
    }

    const salesmenDocs: SalesmanDocument[] = [];
    const salesReps: SalesRep[] = [];
    const salesmanSummaries: DevotechCreditSummary[] = [];
    const medRepSummaries: DevotechCreditSummary[] = [];

    let smSeq = 1;
    for (const [hid, sm] of this.salesmen) {
      const h = this.heads.get(hid);
      const name = h?.headname || `Salesman ${hid}`;
      const code = `SM-${String(smSeq).padStart(4, '0')}`;
      smSeq++;
      const opening = getOpeningAsOfFrom(hid);
      const dr = round2(periodDebit.get(hid) || 0);
      const cr = round2(periodCredit.get(hid) || 0);
      const closing = round2(opening + dr - cr);
      const stats = smSalesStats.get(hid) || { count: 0, amount: 0 };

      salesmenDocs.push({
        id: `devo_sm_${hid}`,
        orgId: ORG_ID,
        salesmanCode: code,
        sequence: smSeq - 1,
        name,
        mobile: sm.mobile || sm.phone || '',
        cnic: sm.cnic || undefined,
        address: sm.address || undefined,
        joiningDate: detectedDateRange.min || todayDate,
        type: 'Both',
        status: sm.active ? 'active' : 'inactive',
        remarks: `Devotech head #${hid} · Credit Limit: ${sm.crlimit}`,
        legacyRepId: `devo_sm_${hid}`,
        createdBy,
        createdByName: createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      salesReps.push({
        id: `devo_sm_rep_${hid}`,
        orgId: ORG_ID,
        repCode: code,
        repName: name,
        email: '',
        phone: sm.mobile || sm.phone || undefined,
        companies: [],
        areas: [],
        productGroupName: 'Salesman',
        allItems: true,
        selectedProdCodes: [],
        dailyEmailTime: '17:00',
        autoEmailEnabled: false,
        status: sm.active ? 'active' : 'inactive',
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      salesmanSummaries.push({
        headId: hid,
        name,
        code,
        phone: sm.mobile || sm.phone || '',
        openingBalance: opening,
        totalDebit: dr,
        totalCredit: cr,
        closingBalance: closing,
        salesCount: stats.count,
        salesAmount: round2(stats.amount),
        ledgerCount: periodCount.get(hid) || 0,
      });

      if (Math.abs(opening) >= 0.01 || Math.abs(closing) >= 0.01) {
        partyLedgerNotes.push({
          id: `devo_sm_bal_${hid}`,
          orgId: ORG_ID,
          voucherNo: `DEVO-SM-${hid}`,
          noteDate: from || detectedDateRange.min || todayDate,
          noteType: 'opening_balance',
          custCode: code,
          custName: `${name} (Salesman)`,
          accountOn: 'normal',
          salesmanName: name,
          amount: Math.abs(opening),
          direction: opening >= 0 ? 'debit' : 'credit',
          remarks: `Devotech Salesman Credit account (head #${hid})`,
          status: 'posted',
          createdBy,
          createdByName: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    let mrSeq = 1;
    for (const [hid, mr] of this.medreps) {
      const h = this.heads.get(hid);
      const name = h?.headname || `Med.Rep ${hid}`;
      const code = mr.shortname || `MR-${String(mrSeq).padStart(3, '0')}`;
      mrSeq++;
      const grp = this.grps.get(mr.grpid);
      const company = this.getCompanyForGroup(mr.grpid);
      const opening = getOpeningAsOfFrom(hid);
      const dr = round2(periodDebit.get(hid) || 0);
      const cr = round2(periodCredit.get(hid) || 0);
      const closing = round2(opening + dr - cr);
      const stats = mrSalesStats.get(hid) || { count: 0, amount: 0 };

      salesReps.push({
        id: `devo_mr_${hid}`,
        orgId: ORG_ID,
        repCode: code,
        repName: name,
        email: '',
        phone: mr.mobile || mr.phone || undefined,
        companies: company && company !== 'GENERAL' ? [company] : [],
        areas: [],
        productGroupName: grp?.grpname || 'Medical Rep',
        assignedGroups: grp?.grpname ? [grp.grpname] : [],
        allItems: !grp?.grpname,
        selectedProdCodes: [],
        dailyEmailTime: '17:00',
        autoEmailEnabled: false,
        status: mr.active ? 'active' : 'inactive',
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      medRepSummaries.push({
        headId: hid,
        name,
        code,
        phone: mr.mobile || mr.phone || '',
        openingBalance: opening,
        totalDebit: dr,
        totalCredit: cr,
        closingBalance: closing,
        salesCount: stats.count,
        salesAmount: round2(stats.amount),
        ledgerCount: periodCount.get(hid) || 0,
      });

      if (Math.abs(opening) >= 0.01 || Math.abs(closing) >= 0.01) {
        partyLedgerNotes.push({
          id: `devo_mr_bal_${hid}`,
          orgId: ORG_ID,
          voucherNo: `DEVO-MR-${hid}`,
          noteDate: from || detectedDateRange.min || todayDate,
          noteType: 'opening_balance',
          custCode: code,
          custName: `${name} (Med.Rep)`,
          accountOn: 'normal',
          salesmanName: name,
          amount: Math.abs(opening),
          direction: opening >= 0 ? 'debit' : 'credit',
          remarks: `Devotech Med.Rep Credit account (head #${hid})`,
          status: 'posted',
          createdBy,
          createdByName: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // 8. Map Sales Invoices + DistributionSale lines
    const invoices: Invoice[] = [];
    const distributionSales: DistributionSale[] = [];
    let salesGrossTotal = 0;

    for (const [saleid, s] of this.sales) {
      if (!inRange(s.date)) continue;
      const party = this.parties.get(s.partyid);
      const partyName = this.getHeadName(s.partyid);
      const partyCode = makeCode('P', s.partyid, party?.code);
      const areaLabel = party ? this.getAreaLabel(party.areaid) : '';
      const smName = s.smid && s.smid !== '0' ? this.getHeadName(s.smid) : '';
      const acntLower = s.acnton.trim().toLowerCase();
      const isFake = acntLower === 'fake';
      const isSpecialCredit = acntLower.includes('med') || acntLower === 'saleman' || acntLower === 'salesman' || acntLower === 'booker';
      const settlementId = isSpecialCredit || isFake ? s.acntid || s.partyid : s.partyid;
      const settlementName = settlementId ? this.getHeadName(settlementId) : partyName;

      const lines = this.saleItemsBySale.get(saleid) || [];
      let totalUnits = 0;
      let totalBonus = 0;
      for (const ln of lines) {
        totalUnits += ln.qty;
        totalBonus += ln.bqty;
        const it = this.items.get(ln.itemid);
        const batch = this.batches.get(ln.batchid);
        const company = it ? this.getCompanyForGroup(it.grpid, it.compname) : 'GENERAL';
        const prodCode = it ? makeCode('ITM', it.itemid, it.code) : `ITM-${ln.itemid}`;
        distributionSales.push({
          id: `devo_sl_${saleid}_${ln.sno || Math.random().toString(36).slice(2, 6)}`,
          orgId: ORG_ID,
          company,
          custCode: partyCode,
          custName: partyName,
          custAdd1: party?.address || '',
          custAdd2: areaLabel,
          custPhone: party?.mobile || party?.phone || undefined,
          custLicense: party?.licenceno || undefined,
          custType: party?.type || 'Pharmacy',
          prodCode,
          prodName: it?.itemfname || `Item #${ln.itemid}`,
          price: round2(ln.price),
          invoiceNo: s.invno,
          date: formatDisplayDate(s.date),
          isoDate: s.date,
          monthKey: monthKeyOf(s.date),
          batch: batch?.batchname || '',
          tradePrice: round2(ln.tprice || ln.price),
          unit: round2(ln.qty),
          bonus: round2(ln.bqty),
          discount: round2(ln.discamt + ln.sdiscamt),
          netValue: round2(ln.amt),
          flag: s.acnton,
          bookerCode: s.smid && s.smid !== '0' ? `SM-${s.smid}` : '',
          bookerName: smName,
          importBatchId: 'devotech_sql',
          createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      const netAmt = round2(s.netamt);
      salesGrossTotal += netAmt;
      const issueDate = s.date || detectedDateRange.max || todayDate;
      const dueDateObj = new Date(`${issueDate}T00:00:00Z`);
      if (!Number.isNaN(dueDateObj.getTime())) {
        dueDateObj.setUTCDate(dueDateObj.getUTCDate() + Math.max(0, s.crdays));
      }
      const dueDate = Number.isNaN(dueDateObj.getTime()) ? issueDate : dueDateObj.toISOString().slice(0, 10);

      invoices.push({
        id: `devo_inv_${saleid}`,
        orgId: ORG_ID,
        invoiceNumber: s.invno,
        customerId: `devo_cust_${s.partyid}`,
        partyCode,
        customerName: partyName,
        partyAddress: [party?.address, areaLabel].filter(Boolean).join(', ') || undefined,
        partyNtn: party?.ntn || undefined,
        partyType: party?.type || undefined,
        licenseNo: party?.licenceno || undefined,
        licenseExpiry: party?.licencedate || undefined,
        salesmanId: s.smid && s.smid !== '0' ? `devo_sm_${s.smid}` : undefined,
        salesmanName: smName || undefined,
        status: s.cash ? 'paid' : 'issued',
        issueDate,
        dueDate,
        subtotal: round2(s.netamt + s.discamt + s.discamt2 - s.whtAmt),
        taxRate: 0,
        taxAmount: 0,
        whtRate: round2(s.whtRate),
        whtAmount: round2(s.whtAmt),
        discountTotal: round2(s.discamt + s.discamt2),
        totalUnits: round2(totalUnits),
        totalBonus: round2(totalBonus),
        totalAmount: netAmt,
        itemCount: lines.length,
        notes: [s.acnton ? `AccountOn: ${s.acnton}` : '', s.note].filter(Boolean).join(' · ') || undefined,
        accountOn: isFake ? 'fake' : 'normal',
        settlementPartyId: settlementId ? `devo_head_${settlementId}` : undefined,
        settlementPartyName: settlementId !== s.partyid ? settlementName : undefined,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // Add credit note style ledger note for salesman / med.rep charged sales so their credit ledger shows it!
      if (isSpecialCredit && s.acntid) {
        partyLedgerNotes.push({
          id: `devo_inv_cr_${saleid}`,
          orgId: ORG_ID,
          voucherNo: `INV-${s.invno}`,
          noteDate: issueDate,
          noteType: 'debit_note',
          custCode: s.acntid,
          custName: `${settlementName} (${s.acnton})`,
          accountOn: 'normal',
          salesmanName: smName || settlementName,
          amount: netAmt,
          direction: 'debit',
          linkedInvoiceNo: s.invno,
          remarks: `Devotech ${s.acnton} credit sale to ${partyName}`,
          status: 'posted',
          createdBy,
          createdByName: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // 9. Map Sales Returns & Credit Notes (item-level via sritems -> sitems so SSR & Company reports deduct exact qty/value)
    const pharmaReturns: PharmaReturn[] = [];
    for (const sr of this.returns) {
      if (!inRange(sr.date)) continue;
      const origSale = this.sales.get(sr.saleid);
      const partyId = origSale?.partyid || '';
      const partyName = partyId ? this.getHeadName(partyId) : `Sale #${sr.saleid}`;
      const partyCode = partyId ? makeCode('P', partyId, this.parties.get(partyId)?.code) : undefined;
      const refNo = origSale?.invno || sr.saleid;
      const origLines = this.saleItemsBySale.get(sr.saleid) || [];
      const origBySno = new Map<string, RawSaleItem>();
      origLines.forEach((ol) => {
        if (ol.sno) origBySno.set(String(ol.sno).trim(), ol);
      });

      const srLines = this.returnItemsBySr.get(sr.srid) || [];
      const isFullReturn = sr.returnType.trim().toLowerCase() === 'full';
      const returnRemarks = [sr.returnType ? `type:${sr.returnType}` : '', sr.reason].filter(Boolean).join(' · ') || undefined;
      const srNet = round2(sr.netamt);

      if (srLines.length > 0) {
        const rawAmtSum = srLines.reduce((acc, x) => acc + Math.max(0, x.amt), 0);
        const scale = rawAmtSum > 0.01 && Math.abs(rawAmtSum - srNet) > 0.05 ? srNet / rawAmtSum : 1;
        let runningAmt = 0;
        const usedOrigIndexes = new Set<number>();
        const matchOrigLine = (ln: RawReturnItem, idx: number): RawSaleItem | undefined => {
          if (origLines.length === 0) return undefined;
          if (origLines.length === 1) return origLines[0];

          const lnQty = Math.max(0, ln.qty);
          const lnRate = lnQty > 0 ? Math.max(0, ln.amt) / lnQty : 0;
          const rateClose = (ol: RawSaleItem): boolean => {
            if (ol.qty <= 0 || lnRate <= 0) return false;
            const olRate = ol.amt / ol.qty;
            return Math.abs(olRate - lnRate) <= Math.max(0.5, olRate * 0.03);
          };

          // 1) Explicit itemid FK (best match by unit rate if same item appears multiple times)
          if (ln.itemid) {
            const byItem = origLines
              .map((ol, i) => ({ ol, i }))
              .filter((x) => x.ol.itemid === ln.itemid);
            if (byItem.length === 1) {
              usedOrigIndexes.add(byItem[0].i);
              return byItem[0].ol;
            }
            if (byItem.length > 1) {
              byItem.sort((a, b) => {
                const aUsed = usedOrigIndexes.has(a.i) ? 1 : 0;
                const bUsed = usedOrigIndexes.has(b.i) ? 1 : 0;
                if (aUsed !== bUsed) return aUsed - bUsed;
                const ar = a.ol.qty > 0 ? Math.abs(a.ol.amt / a.ol.qty - lnRate) : Number.MAX_SAFE_INTEGER;
                const br = b.ol.qty > 0 ? Math.abs(b.ol.amt / b.ol.qty - lnRate) : Number.MAX_SAFE_INTEGER;
                return ar - br;
              });
              usedOrigIndexes.add(byItem[0].i);
              return byItem[0].ol;
            }
          }

          // 2) Explicit original sale line serial number
          if (ln.origSno) {
            const byOrigSno = origBySno.get(String(ln.origSno).trim());
            if (byOrigSno) return byOrigSno;
          }

          // 3) Exact (qty, amt) match against invoice lines (handles Devotech sritems where sno is return-local 1..N)
          const exactMatches = origLines
            .map((ol, i) => ({ ol, i }))
            .filter(
              (x) =>
                !usedOrigIndexes.has(x.i) &&
                Math.abs(x.ol.qty - lnQty) <= 0.01 &&
                Math.abs(x.ol.amt - ln.amt) <= Math.max(0.5, x.ol.amt * 0.01)
            );
          if (exactMatches.length > 0) {
            usedOrigIndexes.add(exactMatches[0].i);
            return exactMatches[0].ol;
          }

          // 4) Unit rate match with qty <= invoiced qty (prefer strict <= 0.5 exact-rate match before loose 3%)
          const rateMatches = origLines
            .map((ol, i) => ({ ol, i, diff: ol.qty > 0 ? Math.abs(ol.amt / ol.qty - lnRate) : Number.MAX_SAFE_INTEGER }))
            .filter((x) => !usedOrigIndexes.has(x.i) && rateClose(x.ol) && lnQty <= x.ol.qty + 0.01);
          if (rateMatches.length > 0) {
            rateMatches.sort((a, b) => {
              const aStrict = a.diff <= 0.5 ? 0 : 1;
              const bStrict = b.diff <= 0.5 ? 0 : 1;
              if (aStrict !== bStrict) return aStrict - bStrict;
              return a.diff - b.diff;
            });
            usedOrigIndexes.add(rateMatches[0].i);
            return rateMatches[0].ol;
          }

          // 5) Batch ID match
          if (ln.batchid) {
            const byBatch = origLines.find((ol) => ol.batchid === ln.batchid);
            if (byBatch) return byBatch;
          }

          // 6) Safe fallback to sno / index only when unit rate does not contradict
          const snoCand = ln.sno ? origBySno.get(String(ln.sno).trim()) : undefined;
          if (snoCand && (lnRate <= 0 || rateClose(snoCand))) return snoCand;
          const idxCand = origLines[idx];
          if (idxCand && (lnRate <= 0 || rateClose(idxCand))) return idxCand;
          return undefined;
        };

        srLines.forEach((ln, idx) => {
          const origLine = matchOrigLine(ln, idx);
          const itemId = ln.itemid || origLine?.itemid || '';
          const batchId = ln.batchid || origLine?.batchid || '';
          const it = itemId ? this.items.get(itemId) : undefined;
          const batch = batchId ? this.batches.get(batchId) : undefined;
          const company = it ? this.getCompanyForGroup(it.grpid, it.compname) : 'GENERAL';
          const prodCode = it ? makeCode('ITM', it.itemid, it.code) : itemId ? `ITM-${itemId}` : 'MULTI';
          const prodName = it?.itemfname || `Devotech Sales Return (${sr.returnType || 'return'})`;
          const qty = round2(Math.max(0, ln.qty));
          const isLast = idx === srLines.length - 1;
          const lineAmt = isLast && scale !== 1 ? round2(srNet - runningAmt) : round2(Math.max(0, ln.amt) * scale);
          runningAmt += lineAmt;
          const snoSuffix = ln.sno || String(idx + 1);

          pharmaReturns.push({
            id: `devo_sr_${sr.srid}_${snoSuffix}`,
            orgId: ORG_ID,
            returnNumber: srLines.length > 1 ? `SRN-${sr.srid}-${snoSuffix}` : `SRN-${sr.srid}`,
            returnType: 'sales_return',
            returnDate: sr.date || todayDate,
            company,
            partyName,
            partyCode,
            prodCode,
            prodName,
            batchCode: batch?.batchname || undefined,
            expiryDate: batch?.edate || undefined,
            qty: qty || 1,
            rate: qty > 0 ? round2(lineAmt / qty) : lineAmt,
            totalAmount: lineAmt,
            condition: 'resaleable',
            status: 'settled',
            refNo,
            remarks: returnRemarks,
            erpAdjusted: true,
            createdBy,
            createdByName: createdBy,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        });
      } else if (
        isFullReturn &&
        origLines.length > 0 &&
        (() => {
          const rawSum = origLines.reduce((acc, x) => acc + Math.max(0, x.amt), 0);
          return rawSum > 0.01 && Math.abs(rawSum - srNet) <= Math.max(1, rawSum * 0.02);
        })()
      ) {
        const rawAmtSum = origLines.reduce((acc, x) => acc + Math.max(0, x.amt), 0);
        const scale = rawAmtSum > 0.01 && Math.abs(rawAmtSum - srNet) > 0.05 ? srNet / rawAmtSum : 1;
        let runningAmt = 0;

        origLines.forEach((ol, idx) => {
          const it = this.items.get(ol.itemid);
          const batch = this.batches.get(ol.batchid);
          const company = it ? this.getCompanyForGroup(it.grpid, it.compname) : 'GENERAL';
          const prodCode = it ? makeCode('ITM', it.itemid, it.code) : `ITM-${ol.itemid}`;
          const prodName = it?.itemfname || `Item #${ol.itemid}`;
          const qty = round2(Math.max(0, ol.qty));
          const isLast = idx === origLines.length - 1;
          const lineAmt = isLast && scale !== 1 ? round2(srNet - runningAmt) : round2(Math.max(0, ol.amt) * scale);
          runningAmt += lineAmt;
          const snoSuffix = ol.sno || String(idx + 1);

          pharmaReturns.push({
            id: `devo_sr_${sr.srid}_${snoSuffix}`,
            orgId: ORG_ID,
            returnNumber: origLines.length > 1 ? `SRN-${sr.srid}-${snoSuffix}` : `SRN-${sr.srid}`,
            returnType: 'sales_return',
            returnDate: sr.date || todayDate,
            company,
            partyName,
            partyCode,
            prodCode,
            prodName,
            batchCode: batch?.batchname || undefined,
            expiryDate: batch?.edate || undefined,
            qty: qty || 1,
            rate: qty > 0 ? round2(lineAmt / qty) : lineAmt,
            totalAmount: lineAmt,
            condition: 'resaleable',
            status: 'settled',
            refNo,
            remarks: returnRemarks,
            erpAdjusted: true,
            createdBy,
            createdByName: createdBy,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        });
      } else {
        pharmaReturns.push({
          id: `devo_sr_${sr.srid}`,
          orgId: ORG_ID,
          returnNumber: `SRN-${sr.srid}`,
          returnType: 'sales_return',
          returnDate: sr.date || todayDate,
          company: 'GENERAL',
          partyName,
          partyCode,
          prodCode: 'MULTI',
          prodName: `Devotech Sales Return (${sr.returnType || 'return'})`,
          qty: 1,
          rate: srNet,
          totalAmount: srNet,
          condition: 'resaleable',
          status: 'settled',
          refNo,
          remarks: returnRemarks,
          erpAdjusted: true,
          createdBy,
          createdByName: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    for (const cn of this.creditNotes) {
      if (!inRange(cn.date)) continue;
      const targetId = cn.acntid || cn.partyid;
      const p = this.parties.get(targetId);
      const name = this.getHeadName(targetId);
      partyLedgerNotes.push({
        id: `devo_cn_${cn.typeid}`,
        orgId: ORG_ID,
        voucherNo: `CN-${cn.memono}`,
        noteDate: cn.date || todayDate,
        noteType: 'credit_note',
        custCode: makeCode('P', targetId, p?.code),
        custName: name,
        accountOn: 'normal',
        salesmanName: cn.smid && cn.smid !== '0' ? this.getHeadName(cn.smid) : undefined,
        amount: round2(cn.amt),
        direction: 'credit',
        linkedInvoiceNo: cn.saleid && cn.saleid !== '0' ? this.sales.get(cn.saleid)?.invno || cn.saleid : undefined,
        remarks: cn.reason || 'Devotech Credit Note',
        status: 'posted',
        createdBy,
        createdByName: createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // Emit item-level credit note returns into pharmaReturns (id prefix devo_cn_item_ prevents double-counting in party ledgers)
      const cnLines = this.creditNoteItemsByCn.get(cn.typeid) || this.creditNoteItemsByCn.get(cn.memono) || [];
      if (cnLines.length > 0) {
        const cnNet = round2(cn.amt);
        const rawCnSum = cnLines.reduce((acc, x) => acc + Math.max(0, x.amt || x.qty * x.rate), 0);
        const scale = rawCnSum > 0.01 && cnNet > 0.01 && Math.abs(rawCnSum - cnNet) > 0.05 ? cnNet / rawCnSum : 1;
        let runningAmt = 0;
        const origSale = cn.saleid && cn.saleid !== '0' ? this.sales.get(cn.saleid) : undefined;
        const refNo = origSale?.invno || (cn.saleid && cn.saleid !== '0' ? cn.saleid : `CN-${cn.memono}`);
        const partyCode = makeCode('P', targetId, p?.code);

        cnLines.forEach((ln, idx) => {
          const it = ln.itemid ? this.items.get(ln.itemid) : undefined;
          const batch = ln.batchid ? this.batches.get(ln.batchid) : undefined;
          const company = it ? this.getCompanyForGroup(it.grpid, it.compname) : 'GENERAL';
          const prodCode = it ? makeCode('ITM', it.itemid, it.code) : ln.itemid ? `ITM-${ln.itemid}` : 'MULTI';
          const prodName = it?.itemfname || `Credit Note #${cn.memono}`;
          const qty = round2(Math.max(0, ln.qty));
          const rawLineAmt = Math.max(0, ln.amt || qty * ln.rate);
          const isLast = idx === cnLines.length - 1;
          const lineAmt = isLast && scale !== 1 ? round2(cnNet - runningAmt) : round2(rawLineAmt * scale);
          runningAmt += lineAmt;
          const snoSuffix = ln.sno || String(idx + 1);

          pharmaReturns.push({
            id: `devo_cn_item_${cn.typeid}_${snoSuffix}`,
            orgId: ORG_ID,
            returnNumber: cnLines.length > 1 ? `CN-${cn.memono}-${snoSuffix}` : `CN-${cn.memono}`,
            returnType: 'sales_return',
            returnDate: cn.date || todayDate,
            company,
            partyName: name,
            partyCode,
            prodCode,
            prodName,
            batchCode: batch?.batchname || undefined,
            expiryDate: batch?.edate || undefined,
            qty: qty || 1,
            rate: qty > 0 ? round2(lineAmt / qty) : lineAmt,
            totalAmount: lineAmt,
            condition: 'resaleable',
            status: 'settled',
            refNo,
            remarks: cn.reason ? `Devotech Credit Note · ${cn.reason}` : 'Devotech Credit Note (crnitems)',
            erpAdjusted: true,
            createdBy,
            createdByName: createdBy,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        });
      }
    }

    // 10. Map Purchases
    const purchaseOrders: PurchaseOrder[] = [];
    for (const pur of this.purchases) {
      if (!inRange(pur.date)) continue;
      const vendorName = this.getHeadName(pur.partyid);
      purchaseOrders.push({
        id: `devo_purc_${pur.purcid}`,
        orgId: ORG_ID,
        poNumber: `GRN-${pur.grnno}`,
        grnNumber: `GRN-${pur.grnno}`,
        companyInvoiceNo: pur.invno || undefined,
        companyInvoiceDate: pur.invdate || pur.date,
        vendorId: `devo_vendor_${pur.partyid}`,
        vendorName,
        status: 'received',
        orderDate: pur.date || todayDate,
        expectedDate: pur.date || todayDate,
        subtotal: round2(pur.amt - pur.stAmt - pur.whtAmt),
        salesTaxRate: round2(pur.stRate),
        salesTaxAmount: round2(pur.stAmt),
        wht236gRate: round2(pur.whtRate),
        wht236gAmount: round2(pur.whtAmt),
        totalCartons: round2(pur.cartons),
        cartonAdjustmentTotal: round2(pur.adjAmt),
        cartonAdjustmentReason: pur.adjDetail || undefined,
        totalAmount: round2(pur.amt),
        itemCount: 1,
        notes: `Devotech ${pur.type} (${pur.acntterm})`,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // 11. Map Cash Book (Cash Receipts, Payments, Invoice Payments, Cash Deposits, Bank Withdrawals) & Expenses
    const cashBookEntries: CashBookEntry[] = [];
    const recoveryVouchers: RecoveryVoucher[] = [];
    const expenses: Expense[] = [];
    let cashInTotal = 0;
    let cashOutTotal = 0;
    let bankInTotal = 0;
    let bankOutTotal = 0;

    // 11a. crcpts_misc (Customer / Misc Cash & Bank Receipts)
    for (const r of this.crcptsMisc) {
      if (!inRange(r.date) || r.amt === 0) continue;
      const isBank = Boolean(r.bankid && r.bankid !== '0' && bankHeadNameMap.has(r.bankid));
      const partyName = this.getHeadName(r.headid);
      const smName = r.smid && r.smid !== '0' ? this.getHeadName(r.smid) : '';
      const amt = round2(Math.abs(r.amt));
      const isReceipt = r.amt >= 0;
      const category: CashBookCategory = this.parties.has(r.headid) ? 'Customer Receipt' : 'Other';
      cashBookEntries.push({
        id: `devo_cr_${r.typeid}`,
        orgId: ORG_ID,
        entryDate: r.date || todayDate,
        type: isReceipt ? 'in' : 'out',
        category,
        partyName,
        amount: amt,
        paymentMethod: isBank ? 'bank' : 'cash',
        bankId: isBank ? `devo_bank_${r.bankid}` : undefined,
        bankName: isBank ? bankHeadNameMap.get(r.bankid) : undefined,
        chequeOrRefNo: r.bankno || r.termno || (r.source ? `${r.source}#${r.sourceid}` : undefined),
        notes: [r.reason, r.remarks, smName ? `SM: ${smName}` : ''].filter(Boolean).join(' · ') || undefined,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      if (isBank) {
        if (isReceipt) bankInTotal += amt;
        else bankOutTotal += amt;
      } else {
        if (isReceipt) cashInTotal += amt;
        else cashOutTotal += amt;
      }

      if (isReceipt && this.parties.has(r.headid)) {
        const p = this.parties.get(r.headid)!;
        const code = makeCode('P', r.headid, p.code);
        recoveryVouchers.push({
          id: `devo_rv_${r.typeid}`,
          orgId: ORG_ID,
          voucherNo: `CR-${r.typeid}`,
          voucherType: 'single',
          voucherDate: r.date || todayDate,
          salesmanName: smName || 'Unassigned',
          accountType: isBank ? 'bank' : 'cash',
          accountName: isBank ? bankHeadNameMap.get(r.bankid) || 'Bank' : 'Cash in Hand',
          paymentMethod: isBank ? 'Bank Deposit' : 'Cash',
          referenceNo: r.bankno || r.termno || undefined,
          remarks: r.reason || r.remarks || undefined,
          allowAdvance: true,
          totalAmount: amt,
          partyCount: 1,
          invoiceCount: 0,
          cashBookEntryId: `devo_cr_${r.typeid}`,
          allocations: [],
          partyBreakdowns: [
            {
              custCode: code,
              custName: partyName,
              settlementPartyName: partyName,
              accountOn: 'normal',
              area: this.getAreaLabel(p.areaid),
              city: this.cities.get(this.areas.get(p.areaid)?.cityid || '')?.cityname || '',
              salesmanName: smName || 'Unassigned',
              amount: amt,
              invoiceCount: 0,
            },
          ],
          status: 'posted',
          idempotencyKey: `devo_cr_${r.typeid}`,
          createdBy,
          createdByName: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // 11b. salepymnts (Invoice-wise Payments)
    for (const sp of this.salePayments) {
      if (!inRange(sp.date) || sp.amt === 0) continue;
      const sale = this.sales.get(sp.saleid);
      const isBank = Boolean(sp.bankid && sp.bankid !== '0' && bankHeadNameMap.has(sp.bankid));
      const partyName = sale ? this.getHeadName(sale.partyid) : `Sale #${sp.saleid}`;
      const amt = round2(Math.abs(sp.amt));
      cashBookEntries.push({
        id: `devo_sp_${sp.typeid}_${sp.saleid}`,
        orgId: ORG_ID,
        entryDate: sp.date || todayDate,
        type: 'in',
        category: 'Customer Receipt',
        partyName,
        amount: amt,
        paymentMethod: isBank ? 'bank' : 'cash',
        bankId: isBank ? `devo_bank_${sp.bankid}` : undefined,
        bankName: isBank ? bankHeadNameMap.get(sp.bankid) : undefined,
        chequeOrRefNo: sale ? `INV-${sale.invno}` : sp.bankno || sp.termno || undefined,
        linkedInvoiceId: sale ? `devo_inv_${sale.saleid}` : undefined,
        notes: sp.remarks || `Invoice payment (${sp.term})`,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      if (isBank) bankInTotal += amt;
      else cashInTotal += amt;
    }

    // 11c. cpymnts_misc (Cash & Bank Outgoing Payments / Expenses)
    for (const py of this.cpymntsMisc) {
      if (!inRange(py.date) || py.amt === 0) continue;
      const isBank = Boolean(py.bankid && py.bankid !== '0' && bankHeadNameMap.has(py.bankid));
      const head = this.heads.get(py.headid);
      const headName = head?.headname || `Head #${py.headid}`;
      const amt = round2(Math.abs(py.amt));
      const isSupplier = this.comps.has(py.headid);
      const isSalary = SALARY_NAME_PATTERN.test(headName);
      const isExpense = EXPENSE_NAME_PATTERN.test(headName);
      const category: CashBookCategory = isSupplier
        ? 'Supplier Payment'
        : isSalary || isExpense
        ? 'Operating Expense'
        : 'Other';
      cashBookEntries.push({
        id: `devo_cp_${py.typeid}`,
        orgId: ORG_ID,
        entryDate: py.date || todayDate,
        type: 'out',
        category,
        partyName: headName,
        amount: amt,
        paymentMethod: isBank ? 'bank' : 'cash',
        bankId: isBank ? `devo_bank_${py.bankid}` : undefined,
        bankName: isBank ? bankHeadNameMap.get(py.bankid) : undefined,
        chequeOrRefNo: py.bankno || py.slipno || undefined,
        notes: [py.reason, py.remarks].filter(Boolean).join(' · ') || undefined,
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      if (isBank) bankOutTotal += amt;
      else cashOutTotal += amt;

      if (isSalary || isExpense) {
        expenses.push({
          id: `devo_exp_${py.typeid}`,
          orgId: ORG_ID,
          title: py.reason || headName,
          category: isSalary ? 'Payroll' : 'Operations',
          amount: amt,
          vendorName: headName,
          expenseDate: py.date || todayDate,
          status: 'approved',
          notes: py.remarks || undefined,
          submittedBy: createdBy,
          submittedByName: createdBy,
          approvedBy: createdBy,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    // 11d. cash_deps (Direct Cash -> Bank Deposits — deduplicate if already mirrored in crcpts_misc!)
    const seenBankReceiptIds = new Set(
      this.crcptsMisc
        .filter((r) => r.bankid && r.bankid !== '0')
        .map((r) => `${r.bankid}:${r.typeid}`)
    );
    for (const dep of this.cashDeps) {
      if (!inRange(dep.bankdate) || dep.amt === 0) continue;
      const linkedCrId = (dep.bankno || '').split('-')[0]?.trim();
      if (linkedCrId && seenBankReceiptIds.has(`${dep.bankid}:${linkedCrId}`)) {
        continue;
      }
      const amt = round2(Math.abs(dep.amt));
      const bName = bankHeadNameMap.get(dep.bankid) || this.getHeadName(dep.bankid);
      cashBookEntries.push({
        id: `devo_dep_${dep.typeid}`,
        orgId: ORG_ID,
        entryDate: dep.bankdate || todayDate,
        type: 'in',
        category: 'Other',
        partyName: `Cash Deposit → ${bName}`,
        amount: amt,
        paymentMethod: 'bank',
        bankId: `devo_bank_${dep.bankid}`,
        bankName: bName,
        chequeOrRefNo: dep.bankno || undefined,
        notes: 'Devotech cash_deps deposit',
        createdBy,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      bankInTotal += amt;
    }

    // 12. Map COA Accounts (from type='heads') & Journal Vouchers (jvs + jvtrans)
    const coaAccounts: CoaAccount[] = [];
    for (const [hid, h] of this.heads) {
      if (h.type !== 'heads') continue;
      let accType: CoaAccountType = 'expense';
      if (bankHeadIds.has(hid) || /\b(STOCK|ASSET|ASSETS|CASH)\b/i.test(h.headname)) accType = 'asset';
      else if (EQUITY_NAME_PATTERN.test(h.headname)) accType = 'equity';
      else if (REVENUE_NAME_PATTERN.test(h.headname)) accType = 'revenue';
      else if (/\b(WHT|TAX|PAYABLE|LIABILITY)\b/i.test(h.headname)) accType = 'liability';
      coaAccounts.push({
        id: `devo_coa_${hid}`,
        code: String(hid).padStart(4, '0'),
        name: h.headname,
        type: accType,
        openingBalance: getOpeningAsOfFrom(hid),
        isActive: true,
      });
    }

    const jvLinesByTypeId = new Map<string, RawJvTrans[]>();
    for (const t of this.jvTrans) {
      const list = jvLinesByTypeId.get(t.typeid);
      if (list) list.push(t);
      else jvLinesByTypeId.set(t.typeid, [t]);
    }

    const journalVouchers: JournalVoucher[] = [];
    for (const [tid, jv] of this.jvs) {
      if (!inRange(jv.date)) continue;
      const lines = (jvLinesByTypeId.get(tid) || []).map((t) => {
        const isDebit = t.mode.trim().toLowerCase().startsWith('d');
        const amt = round2(Math.abs(t.amt));
        return {
          accountId: `devo_coa_${t.headid}`,
          accountCode: String(t.headid).padStart(4, '0'),
          accountName: this.getHeadName(t.headid),
          debit: isDebit ? amt : 0,
          credit: isDebit ? 0 : amt,
          memo: t.detail || undefined,
        };
      });
      if (lines.length === 0) continue;
      const totalDebit = round2(lines.reduce((a, l) => a + l.debit, 0));
      const totalCredit = round2(lines.reduce((a, l) => a + l.credit, 0));
      journalVouchers.push({
        id: `devo_jv_${tid}`,
        voucherNumber: `JV-${jv.vno}`,
        date: jv.date || todayDate,
        narration: jv.title,
        lines,
        totalDebit,
        totalCredit,
        createdBy,
        createdAt: nowIso,
      });
    }

    // Build Warnings
    const warnings: DevotechWarning[] = [];
    if (this.bankDetails.size === 0 && banks.length > 0) {
      warnings.push({
        severity: 'info',
        code: 'BANKDTLS_EMPTY',
        message: `bankdtls table khali tha, lekin ${banks.length} bank account (${banks.map((b) => b.bankName).join(', ')}) heads/transactions se auto-detect ho gaye.`,
        count: banks.length,
      });
    }
    if (futureTypoCount > 0) {
      warnings.push({
        severity: 'warning',
        code: 'FUTURE_TYPO_DATES',
        message: `${futureTypoCount} rows mein future typo date (e.g. 2029+) mili — check/clean kar li gayi hai.`,
        count: futureTypoCount,
      });
    }
    if (missingHeadLedRows > 0) {
      warnings.push({
        severity: 'warning',
        code: 'MISSING_HEAD_REFS',
        message: `${missingHeadLedRows} headled rows ka headid heads table mein nahi mila (e.g. orphan CRV refs).`,
        count: missingHeadLedRows,
      });
    }
    if (this.parties.size === 0) {
      warnings.push({
        severity: 'warning',
        code: 'NO_PARTIES',
        message: 'Is upload mein pdtls (Customers) table nahi mila — agar split files use kar rahe hain to 01_masters.sql bhi shamil karein.',
        count: 0,
      });
    }

    const topCustomers = [...partyClosingMap.values()]
      .sort((a, b) => Math.abs(b.closing) - Math.abs(a.closing))
      .slice(0, 60);

    salesmanSummaries.sort((a, b) => Math.abs(b.closingBalance) - Math.abs(a.closingBalance));
    medRepSummaries.sort((a, b) => Math.abs(b.closingBalance) - Math.abs(a.closingBalance));
    bankSummaries.sort((a, b) => b.txnCount - a.txnCount);

    const unmappedTables: DevotechUnmappedTable[] = Object.entries(this.tableCounts)
      .filter(([table, count]) => count > 0 && !RELEVANT_TABLES.has(table))
      .sort((a, b) => b[1] - a[1])
      .map(([table, rowCount]) => ({
        table,
        rowCount,
        suggestedFeature: classifyUnmappedDevotechTable(table),
      }));

    return {
      sourceFiles: [...this.sourceFiles],
      totalLines: this.totalLines,
      totalRows: this.totalRows,
      tableCounts: { ...this.tableCounts },
      unmappedTables,
      dateFilterApplied: dateFilter,
      detectedDateRange,
      salesDateRange,
      warnings,
      totals: {
        banksCount: banks.length,
        bankClosingTotal: round2(bankSummaries.reduce((a, b) => a + b.closingBalance, 0)),
        bankInTotal: round2(bankSummaries.reduce((a, b) => a + b.totalIn, 0)),
        bankOutTotal: round2(bankSummaries.reduce((a, b) => a + b.totalOut, 0)),
        customersCount: customers.length,
        customerReceivableTotal: round2(customers.reduce((a, c) => a + c.balance, 0)),
        cashInTotal: round2(cashInTotal),
        cashOutTotal: round2(cashOutTotal),
        cashEntryCount: cashBookEntries.length,
        salesInvoiceCount: invoices.length,
        salesLineCount: distributionSales.length,
        salesGrossTotal: round2(salesGrossTotal),
        salesReturnCount: pharmaReturns.length,
        creditNoteCount: this.creditNotes.filter((cn) => inRange(cn.date)).length,
        salesmanCount: salesmenDocs.length,
        salesmanCreditBalance: round2(salesmanSummaries.reduce((a, s) => a + s.closingBalance, 0)),
        salesmanSalesCount: salesmanSummaries.reduce((a, s) => a + s.salesCount, 0),
        medRepCount: medRepSummaries.length,
        medRepCreditBalance: round2(medRepSummaries.reduce((a, m) => a + m.closingBalance, 0)),
        medRepSalesCount: medRepSummaries.reduce((a, m) => a + m.salesCount, 0),
        purchaseCount: purchaseOrders.length,
        vendorCount: vendors.length,
        productCount: products.length,
        batchCount: stockBatches.length,
        jvCount: journalVouchers.length,
      },
      bankSummaries,
      salesmanSummaries,
      medRepSummaries,
      topCustomers,
      payload: {
        banks,
        customers,
        vendors,
        products,
        itemRates,
        stockBatches,
        invoices,
        distributionSales,
        purchaseOrders,
        expenses,
        cashBookEntries,
        recoveryVouchers,
        partyLedgerNotes,
        pharmaReturns,
        salesmen: salesmenDocs,
        salesReps,
        coaAccounts,
        journalVouchers,
      },
    };
  }
}

export function classifyUnmappedDevotechTable(tableName: string): string {
  const t = tableName.toLowerCase();
  if (/adj|dmg|damage|expire|expiry|waste|scrap|short|loss|claim/.test(t)) return 'Stock Adjustments / Expiry & Claims';
  if (/trnsf|transfer|move|godown|warehouse|store/.test(t)) return 'Warehouse / Stock Transfer';
  if (/prtrn|purcret|preturn|pr_item|purchret/.test(t)) return 'Purchase Returns (Company)';
  if (/order|ord|book|demand|po_|indnt/.test(t)) return 'Orders / Booking';
  if (/schm|scheme|offer|bonus|promo|disc|rate/.test(t)) return 'Schemes / Offers / Special Rates';
  if (/dr|doc|doctor|invest|gift|sample|presc/.test(t)) return 'Doctors / Investments / Samples';
  if (/chq|cheque|pdc|recon|deposit|slip/.test(t)) return 'PDC Cheques / Bank Reconciliation';
  if (/sal|pay|emp|staff|att|leave|loan|adv|bonus_emp/.test(t)) return 'Payroll / Attendance / Staff Loans';
  if (/tgt|target|quota|incentive|comm/.test(t)) return 'Sales Targets / Incentives';
  if (/route|beat|visit|plan|tour|area|zone|terri/.test(t)) return 'Routes / Beats / Coverage';
  if (/tax|wht|gst|fbr|ntn|filer|cpr|challan/.test(t)) return 'Tax / WHT / FBR Compliance';
  if (/user|role|perm|right|login|audit|log|hist|trail/.test(t)) return 'Users / Permissions / Audit Logs';
  if (/set|cfg|config|opt|pref|param|comp_info|firm/.test(t)) return 'System Settings / Preferences';
  if (/bill|gate|disp|deliv|chln|van|driver|veh/.test(t)) return 'Delivery / Gate Pass / Dispatch';
  if (/cat|type|grp|brand|unit|pack|mfg|supp/.test(t)) return 'Master Lookup / Categories';
  if (/sms|msg|mail|notif|alert|remind/.test(t)) return 'Alerts / SMS / Notifications';
  if (/bal|close|open|fy|year|period/.test(t)) return 'Period Closing / Opening Balances';
  return 'Other Devotech Table (Review)';
}

export type DetectedSqlEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

export type DetectedSqlContainer = 'gzip' | 'pgdmp' | 'zip' | 'plain' | 'empty';

/**
 * Inspects leading magic bytes of a backup file so uploads never rely solely
 * on filename extensions (handles .sql.gz, misnamed plain .sql, UTF-16LE, PGDMP, ZIP).
 */
export function detectSqlContainer(header: Uint8Array): DetectedSqlContainer {
  if (!header || header.length === 0) return 'empty';
  if (header.length >= 2 && header[0] === 0x1f && header[1] === 0x8b) return 'gzip';
  if (
    header.length >= 5 &&
    header[0] === 0x50 &&
    header[1] === 0x47 &&
    header[2] === 0x44 &&
    header[3] === 0x4d &&
    header[4] === 0x50
  ) {
    return 'pgdmp';
  }
  if (header.length >= 4 && header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04) {
    return 'zip';
  }
  return 'plain';
}

export function detectTextEncoding(header: Uint8Array): DetectedSqlEncoding {
  if (header.length >= 2 && header[0] === 0xff && header[1] === 0xfe) return 'utf-16le';
  if (header.length >= 2 && header[0] === 0xfe && header[1] === 0xff) return 'utf-16be';
  return 'utf-8';
}

/**
 * Streams one or more browser File objects (.sql or .sql.gz) in chunks
 * without loading the entire 500MB+ text into a single string!
 */
export async function scanDevotechSqlFiles(
  files: File[],
  dateFilter: DevotechDateFilter,
  onProgress?: (p: DevotechProgress) => void,
  createdBy = 'Devotech Import'
): Promise<{ collector: DevotechDumpCollector; scan: DevotechScanResult }> {
  const collector = new DevotechDumpCollector();
  const totalFiles = files.length;

  for (let fi = 0; fi < totalFiles; fi++) {
    const file = files[fi];
    collector.startFile(file.name);
    const totalBytes = Math.max(1, file.size);
    let bytesRead = 0;

    if (file.size === 0) {
      throw new Error(`"${file.name}" khali (0 bytes) file hai — CMD/pg_restore command dobara chala kar valid .sql ya .sql.gz banayein.`);
    }

    const headBuf = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const container = detectSqlContainer(headBuf);

    if (container === 'pgdmp') {
      throw new Error(
        `"${file.name}" raw PostgreSQL .backup (PGDMP) file hai, plain .sql ya .sql.gz nahi. Neeche "Windows CMD Commands" box se pg_restore.exe chala kar pehle real_full.sql banayein, phir upload karein.`
      );
    }

    if (container === 'zip') {
      throw new Error(
        `"${file.name}" ek .zip archive hai (.sql.gz gzip nahi). Pehle is file par right-click kar ke Extract karein aur andar wali .sql file upload karein.`
      );
    }

    const isGzip = container === 'gzip';
    if (isGzip && typeof DecompressionStream === 'undefined') {
      throw new Error('Is browser mein .gz decompress support nahi hai — seedhi .sql file (Option B) ya Split Files upload karein.');
    }

    // Report initial reading progress immediately so UI never appears frozen
    onProgress?.({
      phase: 'reading',
      fileName: file.name,
      fileIndex: fi + 1,
      totalFiles,
      bytesRead: 0,
      totalBytes: file.size,
      linesRead: collector.totalLines,
      rowsParsed: collector.totalRows,
      currentTable: isGzip ? 'Opening .sql.gz stream...' : 'Opening .sql stream...',
      pct: Math.round((fi / totalFiles) * 95),
    });

    const rowsBeforeFile = collector.totalRows;
    let sawInsertInto = false;
    let stream: ReadableStream<Uint8Array> = file.stream();

    if (isGzip) {
      const meter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytesRead += chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
      stream = stream
        .pipeThrough(meter)
        .pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
    }

    const reader = stream.getReader();
    let decoder: TextDecoder | null = null;
    let remainder = '';
    let lastReportAt = 0;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (!isGzip) bytesRead += value.byteLength;

        if (!decoder) {
          const enc = detectTextEncoding(value);
          decoder = new TextDecoder(enc, { fatal: false });
        }

        const text = remainder + decoder.decode(value, { stream: true });
        const lines = text.split('\n');
        remainder = lines.pop() ?? '';
        for (let i = 0; i < lines.length; i++) {
          const ln = lines[i];
          if (!sawInsertInto && ln.length > 11 && /^INSERT\s+INTO\s+/i.test(ln)) {
            sawInsertInto = true;
          }
          collector.processLine(ln);
        }

        const now = Date.now();
        if (onProgress && now - lastReportAt >= 120) {
          lastReportAt = now;
          const pct = Math.min(99, Math.round(((fi + Math.min(1, bytesRead / totalBytes)) / totalFiles) * 95));
          onProgress({
            phase: 'reading',
            fileName: file.name,
            fileIndex: fi + 1,
            totalFiles,
            bytesRead: Math.min(bytesRead, file.size),
            totalBytes: file.size,
            linesRead: collector.totalLines,
            rowsParsed: collector.totalRows,
            currentTable: collector.getCurrentTable(),
            pct,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } catch (err) {
      // If gzip failed at trailing footer/CRC AFTER valid rows were parsed, warn in logs & keep rows.
      if (isGzip && collector.totalRows > rowsBeforeFile) {
        console.warn('Gzip stream ended early after parsing rows:', err);
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        if (isGzip) {
          throw new Error(
            `"${file.name}" (.sql.gz) decompress nahi ho saki (${detail}). Ye aksar tab hota hai jab file Windows PowerShell pipe se adhoori ya corrupt bani ho. Neeche "Windows CMD Commands" se pehle seedhi "real_full.sql" (Option B) bana kar upload karein — ya naya Option A command use karein.`
          );
        }
        throw new Error(`"${file.name}" read nahi ho saki: ${detail}`);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore lock release errors
      }
    }

    if (decoder) {
      remainder += decoder.decode();
    }
    if (remainder.length > 0) {
      if (!sawInsertInto && /^INSERT\s+INTO\s+/i.test(remainder)) sawInsertInto = true;
      collector.processLine(remainder);
    }

    if (collector.totalRows === rowsBeforeFile) {
      if (sawInsertInto) {
        throw new Error(
          `"${file.name}" mein COPY ke bajaye INSERT INTO format hai. Devotech importer ke liye pg_restore.exe bina --inserts flag ke chalayein (neeche diye gaye CMD commands use karein).`
        );
      }
      if (file.name.toLowerCase().endsWith('.gz') && !isGzip) {
        throw new Error(
          `"${file.name}" ka naam .gz hai lekin andar valid gzip/SQL COPY data nahi mila. Neeche "Windows CMD Commands" se real_full.sql (Option B) bana kar upload karein.`
        );
      }
    }
  }

  onProgress?.({
    phase: 'mapping',
    fileName: files[files.length - 1]?.name || '',
    fileIndex: totalFiles,
    totalFiles,
    bytesRead: files.reduce((a, f) => a + f.size, 0),
    totalBytes: files.reduce((a, f) => a + f.size, 0),
    linesRead: collector.totalLines,
    rowsParsed: collector.totalRows,
    currentTable: 'Building ERP ledgers & reconciliation...',
    pct: 97,
  });

  const scan = collector.buildScanResult(dateFilter, createdBy);

  onProgress?.({
    phase: 'done',
    fileName: files[files.length - 1]?.name || '',
    fileIndex: totalFiles,
    totalFiles,
    bytesRead: files.reduce((a, f) => a + f.size, 0),
    totalBytes: files.reduce((a, f) => a + f.size, 0),
    linesRead: collector.totalLines,
    rowsParsed: collector.totalRows,
    currentTable: 'Complete',
    pct: 100,
  });

  return { collector, scan };
}

export function mergeById<T extends { id: string }>(existing: T[], incoming: T[], mode: DevotechApplyMode): T[] {
  if (mode === 'replace') return incoming;
  const map = new Map<string, T>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}
