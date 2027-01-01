import type {
  BankAccount,
  CashBookEntry,
  Customer,
  DistributionSale,
  Expense,
  MRSalarySlip,
  PartyLedgerNote,
  PharmaReturn,
  Product,
  PurchaseOrder,
  RecoveryVoucher,
  Vendor,
} from '../types/erp';
import type { ErpExtensionsState, InvestorPartnerHeadId } from '../types/extensions';
import { computePartnerHeadSummaries, type PartnerHeadSummary } from './investorEngine';

export type AccountingAccountCategory =
  | 'asset'
  | 'liability'
  | 'equity'
  | 'revenue'
  | 'expense';

export type UnifiedAccountType =
  | 'capital'
  | 'party'
  | 'company'
  | 'cash_bank'
  | 'expense'
  | 'revenue'
  | 'jv';

export interface UnifiedAccountTxn {
  id: string;
  date: string; // YYYY-MM-DD
  accountType: UnifiedAccountType;
  accountCategory: AccountingAccountCategory;
  accountKey: string;
  accountName: string;
  headLabel: string; // e.g. Party / Company / Capital Head / Cash & Bank / Expense / JV
  voucherNo: string;
  description: string;
  debit: number;
  credit: number;
  source: string;
}

export interface AccountSummaryRow {
  accountKey: string;
  accountType: UnifiedAccountType;
  accountCategory: AccountingAccountCategory;
  accountName: string;
  headLabel: string;
  txCount: number;
  totalDebit: number;
  totalCredit: number;
  netBalance: number; // Debit - Credit
  lastDate: string;
}

export interface LiveTrialBalanceRow {
  accountKey: string;
  code: string;
  accountName: string;
  accountType: UnifiedAccountType;
  category: AccountingAccountCategory;
  debit: number;
  credit: number;
  closingDebit: number;
  closingCredit: number;
}

export interface BusinessStatusReport {
  asOfDate: string;
  assets: {
    cashBalance: number;
    bankBalance: number;
    stockValue: number;
    partyReceivables: number;
    fixedAssetsValue: number;
    totalAssets: number;
  };
  liabilities: {
    vendorPayables: number;
    pendingSalaries: number;
    pendingCapitalIntimations: number;
    totalLiabilities: number;
  };
  capital: {
    heads: PartnerHeadSummary[];
    totalThreeHeadsCapital: number;
    otherPartnersCapital: number;
    totalCapitalEquity: number;
  };
  pnl: {
    grossSales: number;
    salesReturns: number;
    netSales: number;
    purchases: number;
    companyReturns: number;
    netPurchases: number;
    expenses: number;
    salariesPaid: number;
    estimatedProfit: number;
  };
  netWorth: number; // totalAssets - totalLiabilities
}

export interface AccountingSnapshot {
  capitalHeads: PartnerHeadSummary[];
  transactions: UnifiedAccountTxn[];
  accountSummaries: AccountSummaryRow[];
  trialBalanceRows: LiveTrialBalanceRow[];
  trialBalanceTotals: {
    debit: number;
    credit: number;
    closingDebit: number;
    closingCredit: number;
    difference: number;
    isBalanced: boolean;
  };
  businessStatus: BusinessStatusReport;
}

export interface AccountingEngineInput {
  extensions: ErpExtensionsState;
  customers: Customer[];
  vendors: Vendor[];
  products: Product[];
  banks: BankAccount[];
  cashBookEntries: CashBookEntry[];
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  purchaseOrders: PurchaseOrder[];
  expenses: Expense[];
  salarySlips: MRSalarySlip[];
  pharmaReturns: PharmaReturn[];
  dateFrom?: string;
  dateTo?: string;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function inDateRange(date: string | undefined, from?: string, to?: string): boolean {
  const d = (date || '').slice(0, 10);
  if (!d) return true;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

function safeDate(raw?: unknown): string {
  if (typeof raw === 'string' && raw.length >= 10) return raw.slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function getPartnerHeadDisplay(headId: InvestorPartnerHeadId): string {
  if (headId === 'tahir_gul') return 'Tahir Gul';
  if (headId === 'gul_rehman') return 'Gul Rehman';
  return 'Yasir Office';
}

export function buildAccountingSnapshot(input: AccountingEngineInput): AccountingSnapshot {
  const { dateFrom, dateTo } = input;
  const investorProfiles = Array.isArray(input.extensions.investorProfiles)
    ? input.extensions.investorProfiles
    : [];
  const investorEntries = Array.isArray(input.extensions.investorEntries)
    ? input.extensions.investorEntries
    : [];

  // 1. Existing 3 Capital Heads (Tahir Gul, Gul Rehman, Yasir Office)
  const capitalHeads = computePartnerHeadSummaries(investorProfiles, investorEntries);
  const totalThreeHeadsCapital = round2(
    capitalHeads.reduce((sum, h) => sum + h.netCapitalHeld, 0)
  );

  // Build unified transaction list
  const transactions: UnifiedAccountTxn[] = [];

  // --- Capital Head Transactions (Opening + Investor Ledger) ---
  for (const prof of investorProfiles) {
    const opening = Math.max(0, Number(prof.openingBalance) || 0);
    if (opening > 0 && inDateRange(prof.joiningDate, dateFrom, dateTo)) {
      const headLabel = getPartnerHeadDisplay(prof.partnerHead);
      transactions.push({
        id: `cap_open_${prof.id}`,
        date: safeDate(prof.joiningDate),
        accountType: 'capital',
        accountCategory: 'equity',
        accountKey: `CAP:${prof.partnerHead}`,
        accountName: `Capital — ${headLabel}`,
        headLabel: headLabel,
        voucherNo: prof.investorCode,
        description: `Opening capital (${prof.fullName})`,
        debit: 0,
        credit: round2(opening),
        source: 'Capital Opening',
      });
    }
  }
  for (const entry of investorEntries) {
    if (!inDateRange(entry.date, dateFrom, dateTo)) continue;
    const amt = Math.max(0, Number(entry.amount) || 0);
    if (amt <= 0) continue;
    if (entry.entryType === 'intimation') continue; // intimation is notice only
    const headLabel = getPartnerHeadDisplay(entry.partnerHead);
    const isCredit = entry.entryType === 'receipt' || (entry.entryType === 'profit' && entry.payoutType === 'reinvested');
    transactions.push({
      id: `cap_tx_${entry.id}`,
      date: safeDate(entry.date),
      accountType: 'capital',
      accountCategory: 'equity',
      accountKey: `CAP:${entry.partnerHead}`,
      accountName: `Capital — ${headLabel}`,
      headLabel,
      voucherNo: entry.voucherNo || entry.entryType.toUpperCase(),
      description: `${entry.investorName} · ${entry.entryType}${entry.notes ? ` (${entry.notes})` : ''}`,
      debit: isCredit ? 0 : round2(amt),
      credit: isCredit ? round2(amt) : 0,
      source: 'Capital Ledger',
    });
  }

  // --- Other Partner Accounts (Deep Accounting Partners) ---
  let otherPartnersCapital = 0;
  for (const pt of input.extensions.partnerTxns || []) {
    const partner = (input.extensions.partners || []).find((x) => x.id === pt.partnerId);
    const amt = Math.max(0, Number(pt.amount) || 0);
    if (pt.type === 'capital_in' || pt.type === 'profit_share') {
      otherPartnersCapital += amt;
    } else if (pt.type === 'drawing_out') {
      otherPartnersCapital -= amt;
    }
    if (!inDateRange(pt.date, dateFrom, dateTo) || amt <= 0) continue;
    const isCredit = pt.type === 'capital_in' || pt.type === 'profit_share';
    transactions.push({
      id: `prt_tx_${pt.id}`,
      date: safeDate(pt.date),
      accountType: 'capital',
      accountCategory: 'equity',
      accountKey: `PRT:${pt.partnerId}`,
      accountName: `Partner — ${partner?.name || pt.partnerName || 'Partner'}`,
      headLabel: 'Partner Capital',
      voucherNo: pt.type.toUpperCase(),
      description: pt.notes || pt.type,
      debit: isCredit ? 0 : round2(amt),
      credit: isCredit ? round2(amt) : 0,
      source: 'Partner Ledger',
    });
  }

  // --- Cash & Bank Entries ---
  let cashBalance = 0;
  let bankBalance = 0;
  for (const b of input.banks || []) {
    const ob = Number(b.openingBalance) || 0;
    bankBalance += ob;
    if (ob !== 0) {
      transactions.push({
        id: `bnk_open_${b.id}`,
        date: dateFrom || '2025-01-01',
        accountType: 'cash_bank',
        accountCategory: 'asset',
        accountKey: `BNK:${b.id}`,
        accountName: `Bank — ${b.bankName} (${b.accountNumber.slice(-4)})`,
        headLabel: 'Bank Account',
        voucherNo: 'OPEN',
        description: `Opening balance (${b.accountTitle})`,
        debit: ob > 0 ? round2(ob) : 0,
        credit: ob < 0 ? round2(Math.abs(ob)) : 0,
        source: 'Bank Opening',
      });
    }
  }
  for (const cb of input.cashBookEntries || []) {
    const amt = Math.max(0, Number(cb.amount) || 0);
    if (amt <= 0) continue;
    const isBank = Boolean(cb.paymentMethod && cb.paymentMethod !== 'cash');
    const isIn = cb.type === 'in';
    if (isBank) bankBalance += isIn ? amt : -amt;
    else cashBalance += isIn ? amt : -amt;

    if (!inDateRange(cb.entryDate, dateFrom, dateTo)) continue;
    const accName = isBank
      ? `Bank — ${cb.bankName || 'Bank Transfer'}`
      : 'Cash in Hand';
    const accKey = isBank
      ? `BNK:${(cb.bankName || 'DEFAULT').toUpperCase()}`
      : 'CASH:MAIN';
    transactions.push({
      id: `cb_${cb.id}`,
      date: safeDate(cb.entryDate),
      accountType: 'cash_bank',
      accountCategory: 'asset',
      accountKey: accKey,
      accountName: accName,
      headLabel: isBank ? 'Bank Account' : 'Cash Account',
      voucherNo: cb.chequeOrRefNo || cb.id.slice(-6).toUpperCase(),
      description: `${cb.partyName || cb.category} ${cb.notes ? `— ${cb.notes}` : ''}`.trim(),
      debit: isIn ? round2(amt) : 0,
      credit: isIn ? 0 : round2(amt),
      source: 'Cash Book',
    });

    // If Cash Book entry references a company/principal & is out, reflect in Company Head
    if (!isIn && cb.company && cb.company.trim()) {
      const compName = cb.company.trim().toUpperCase();
      transactions.push({
        id: `cb_comp_${cb.id}`,
        date: safeDate(cb.entryDate),
        accountType: 'company',
        accountCategory: 'liability',
        accountKey: `COMP:${compName}`,
        accountName: `Company — ${compName}`,
        headLabel: 'Company Head',
        voucherNo: cb.chequeOrRefNo || 'PAY',
        description: `Payment out (${cb.category}) ${cb.notes || ''}`.trim(),
        debit: round2(amt),
        credit: 0,
        source: 'Company Payment',
      });
    }
  }

  // --- Party (Customer) Sales, Recoveries & Ledger Notes ---
  let grossSales = 0;
  let salesReturns = 0;
  let companyReturns = 0;
  const partyReceivableMap = new Map<string, number>();

  for (const s of input.distributionSales || []) {
    const amt = Number(s.netValue) || 0;
    if (amt <= 0) continue;
    if (String(s.flag || '').trim().toLowerCase() === 'fake') continue;
    const partyKey = (s.custCode || s.custName || 'UNKNOWN').trim().toUpperCase();
    partyReceivableMap.set(partyKey, (partyReceivableMap.get(partyKey) || 0) + amt);
    if (!inDateRange(s.isoDate, dateFrom, dateTo)) continue;
    grossSales += amt;
    transactions.push({
      id: `sale_${s.id}`,
      date: safeDate(s.isoDate),
      accountType: 'party',
      accountCategory: 'asset',
      accountKey: `PTY:${partyKey}`,
      accountName: s.custName || partyKey,
      headLabel: `Party (${s.custAdd2 || 'Customer'})`,
      voucherNo: s.invoiceNo || 'INV',
      description: `${s.company || 'Sales'} — ${s.prodName || 'Items'}`,
      debit: round2(amt),
      credit: 0,
      source: 'Sales Invoice',
    });
  }

  for (const rv of input.recoveryVouchers || []) {
    if (rv.status !== 'posted') continue;
    const pbs = Array.isArray(rv.partyBreakdowns) ? rv.partyBreakdowns : [];
    for (let i = 0; i < pbs.length; i++) {
      const pb = pbs[i];
      const amt = Math.max(0, Number(pb.amount) || 0);
      if (amt <= 0) continue;
      const partyKey = (pb.custCode || pb.custName || 'UNKNOWN').trim().toUpperCase();
      partyReceivableMap.set(partyKey, (partyReceivableMap.get(partyKey) || 0) - amt);
      if (!inDateRange(rv.voucherDate, dateFrom, dateTo)) continue;
      transactions.push({
        id: `rv_${rv.id}_${i}`,
        date: safeDate(rv.voucherDate),
        accountType: 'party',
        accountCategory: 'asset',
        accountKey: `PTY:${partyKey}`,
        accountName: pb.custName || partyKey,
        headLabel: `Party (${pb.area || 'Customer'})`,
        voucherNo: rv.voucherNo,
        description: `Recovery (${rv.paymentMethod}) — ${rv.salesmanName}`,
        debit: 0,
        credit: round2(amt),
        source: 'Recovery Receipt',
      });
    }
  }

  for (const note of input.partyLedgerNotes || []) {
    if (note.status !== 'posted') continue;
    const amt = Math.max(0, Number(note.amount) || 0);
    if (amt <= 0) continue;
    const partyKey = (note.custCode || note.custName || 'UNKNOWN').trim().toUpperCase();
    const isDebit = note.direction === 'debit';
    partyReceivableMap.set(partyKey, (partyReceivableMap.get(partyKey) || 0) + (isDebit ? amt : -amt));
    if (note.noteType === 'sales_return') salesReturns += amt;
    if (!inDateRange(note.noteDate, dateFrom, dateTo)) continue;
    transactions.push({
      id: `note_${note.id}`,
      date: safeDate(note.noteDate),
      accountType: 'party',
      accountCategory: 'asset',
      accountKey: `PTY:${partyKey}`,
      accountName: note.custName || partyKey,
      headLabel: `Party (${note.area || 'Note'})`,
      voucherNo: note.voucherNo,
      description: `${note.noteType.replace('_', ' ')}${note.remarks ? ` — ${note.remarks}` : ''}`,
      debit: isDebit ? round2(amt) : 0,
      credit: isDebit ? 0 : round2(amt),
      source: 'Party Note',
    });
  }

  // --- Pharma Returns (SRN & Company Transfer Out / PRN) ---
  for (const ret of input.pharmaReturns || []) {
    if (ret.status === 'rejected') continue;
    const amt = Math.max(0, Number(ret.totalAmount) || 0);
    if (amt <= 0) continue;
    if (ret.returnType === 'company_return') {
      companyReturns += amt;
      if (!inDateRange(ret.returnDate, dateFrom, dateTo)) continue;
      const compName = (ret.company || 'GENERAL').trim().toUpperCase();
      transactions.push({
        id: `prn_${ret.id}`,
        date: safeDate(ret.returnDate),
        accountType: 'company',
        accountCategory: 'liability',
        accountKey: `COMP:${compName}`,
        accountName: `Company — ${compName}`,
        headLabel: 'Company Return (PRN)',
        voucherNo: ret.returnNumber,
        description: `Transfer Out: ${ret.prodName} × ${ret.qty}`,
        debit: round2(amt),
        credit: 0,
        source: 'Transfer Out',
      });
    } else if (!ret.erpAdjusted) {
      salesReturns += amt;
      if (!inDateRange(ret.returnDate, dateFrom, dateTo)) continue;
      const partyKey = (ret.partyCode || ret.partyName || 'PARTY').trim().toUpperCase();
      partyReceivableMap.set(partyKey, (partyReceivableMap.get(partyKey) || 0) - amt);
      transactions.push({
        id: `srn_${ret.id}`,
        date: safeDate(ret.returnDate),
        accountType: 'party',
        accountCategory: 'asset',
        accountKey: `PTY:${partyKey}`,
        accountName: ret.partyName || partyKey,
        headLabel: 'Sales Return (SRN)',
        voucherNo: ret.returnNumber,
        description: `Return: ${ret.prodName} × ${ret.qty}`,
        debit: 0,
        credit: round2(amt),
        source: 'Sales Return',
      });
    }
  }

  // --- Company / Vendor Purchases ---
  let purchases = 0;
  let vendorPayables = 0;
  for (const po of input.purchaseOrders || []) {
    if (po.status === 'cancelled') continue;
    const amt = Math.max(0, Number(po.totalAmount) || 0);
    if (amt <= 0) continue;
    purchases += amt;
    if (po.status !== 'received') vendorPayables += amt;
    if (!inDateRange(po.expectedDate || safeDate(po.createdAt), dateFrom, dateTo)) continue;
    const compName = (po.vendorName || 'VENDOR').trim().toUpperCase();
    transactions.push({
      id: `po_${po.id}`,
      date: safeDate(po.expectedDate || po.createdAt),
      accountType: 'company',
      accountCategory: 'liability',
      accountKey: `COMP:${compName}`,
      accountName: `Company — ${po.vendorName || compName}`,
      headLabel: 'Company / Vendor',
      voucherNo: po.poNumber || 'PO',
      description: `Purchase (${po.status})`,
      debit: 0,
      credit: round2(amt),
      source: 'Purchase Order',
    });
  }

  // --- Expenses ---
  let totalExpenses = 0;
  for (const exp of input.expenses || []) {
    if (exp.status === 'rejected') continue;
    const amt = Math.max(0, Number(exp.amount) || 0);
    if (amt <= 0) continue;
    totalExpenses += amt;
    if (!inDateRange(exp.expenseDate, dateFrom, dateTo)) continue;
    transactions.push({
      id: `exp_${exp.id}`,
      date: safeDate(exp.expenseDate),
      accountType: 'expense',
      accountCategory: 'expense',
      accountKey: `EXP:${(exp.category || 'GENERAL').toUpperCase()}`,
      accountName: `Expense — ${exp.category || 'General'}`,
      headLabel: 'Operating Expense',
      voucherNo: exp.id.slice(-6).toUpperCase(),
      description: exp.title || exp.notes || exp.category || 'Expense',
      debit: round2(amt),
      credit: 0,
      source: 'Expense',
    });
  }

  // --- MR Salaries ---
  let salariesPaid = 0;
  let pendingSalaries = 0;
  for (const sl of input.salarySlips || []) {
    if (sl.status === 'cancelled') continue;
    const amt = Math.max(0, Number(sl.netPayable) || 0);
    if (amt <= 0) continue;
    if (sl.status === 'paid') salariesPaid += amt;
    else pendingSalaries += amt;
    if (!inDateRange(sl.payDate, dateFrom, dateTo)) continue;
    transactions.push({
      id: `sal_${sl.id}`,
      date: safeDate(sl.payDate),
      accountType: 'expense',
      accountCategory: 'expense',
      accountKey: `SAL:${(sl.repName || 'STAFF').toUpperCase()}`,
      accountName: `Salary — ${sl.repName}`,
      headLabel: 'Salary & Payroll',
      voucherNo: sl.slipNumber,
      description: `Salary ${sl.monthKey} (${sl.status})`,
      debit: round2(amt),
      credit: 0,
      source: 'Salary Slip',
    });
  }

  // --- Journal Vouchers (Double Entry) ---
  for (const jv of input.extensions.journalVouchers || []) {
    if (!inDateRange(jv.date, dateFrom, dateTo)) continue;
    for (let i = 0; i < jv.lines.length; i++) {
      const l = jv.lines[i];
      const coaAcc = input.extensions.coaAccounts.find((a) => a.id === l.accountId);
      const cat: AccountingAccountCategory = coaAcc?.type || 'asset';
      transactions.push({
        id: `jv_${jv.id}_${i}`,
        date: safeDate(jv.date),
        accountType: 'jv',
        accountCategory: cat,
        accountKey: `JV:${l.accountCode || l.accountId}`,
        accountName: `${l.accountCode ? `${l.accountCode} — ` : ''}${l.accountName}`,
        headLabel: `JV (${cat.toUpperCase()})`,
        voucherNo: jv.voucherNumber,
        description: l.memo || jv.narration || 'Journal Voucher',
        debit: round2(Number(l.debit) || 0),
        credit: round2(Number(l.credit) || 0),
        source: 'Journal Voucher',
      });
    }
  }

  // Sort transactions newest first
  transactions.sort((a, b) => b.date.localeCompare(a.date) || a.accountName.localeCompare(b.accountName));

  // Build Account-Wise Summaries
  const summaryMap = new Map<string, AccountSummaryRow>();
  for (const tx of transactions) {
    let row = summaryMap.get(tx.accountKey);
    if (!row) {
      row = {
        accountKey: tx.accountKey,
        accountType: tx.accountType,
        accountCategory: tx.accountCategory,
        accountName: tx.accountName,
        headLabel: tx.headLabel,
        txCount: 0,
        totalDebit: 0,
        totalCredit: 0,
        netBalance: 0,
        lastDate: tx.date,
      };
      summaryMap.set(tx.accountKey, row);
    }
    row.txCount += 1;
    row.totalDebit = round2(row.totalDebit + tx.debit);
    row.totalCredit = round2(row.totalCredit + tx.credit);
    row.netBalance = round2(row.totalDebit - row.totalCredit);
    if (tx.date > row.lastDate) row.lastDate = tx.date;
  }

  const accountSummaries = Array.from(summaryMap.values()).sort(
    (a, b) => Math.abs(b.netBalance) - Math.abs(a.netBalance)
  );

  // Build Live Trial Balance Rows (grouped cleanly)
  const tbMap = new Map<string, LiveTrialBalanceRow>();
  const addTb = (
    key: string,
    code: string,
    name: string,
    type: UnifiedAccountType,
    cat: AccountingAccountCategory,
    dr: number,
    cr: number
  ) => {
    const cleanDr = round2(Math.max(0, dr));
    const cleanCr = round2(Math.max(0, cr));
    if (cleanDr === 0 && cleanCr === 0) return;
    let r = tbMap.get(key);
    if (!r) {
      r = {
        accountKey: key,
        code,
        accountName: name,
        accountType: type,
        category: cat,
        debit: 0,
        credit: 0,
        closingDebit: 0,
        closingCredit: 0,
      };
      tbMap.set(key, r);
    }
    r.debit = round2(r.debit + cleanDr);
    r.credit = round2(r.credit + cleanCr);
  };

  // CoA opening balances
  for (const acc of input.extensions.coaAccounts || []) {
    const ob = Math.max(0, Number(acc.openingBalance) || 0);
    const isDebitNormal = acc.type === 'asset' || acc.type === 'expense';
    addTb(
      `COA:${acc.id}`,
      acc.code,
      acc.name,
      'jv',
      acc.type,
      isDebitNormal ? ob : 0,
      isDebitNormal ? 0 : ob
    );
  }
  // 3 Capital heads summary lines
  for (const h of capitalHeads) {
    addTb(
      `CAPHEAD:${h.id}`,
      h.id === 'tahir_gul' ? '3001' : h.id === 'gul_rehman' ? '3002' : '3003',
      `Capital — ${h.label}`,
      'capital',
      'equity',
      h.netCapitalHeld < 0 ? Math.abs(h.netCapitalHeld) : 0,
      h.netCapitalHeld > 0 ? h.netCapitalHeld : 0
    );
  }
  // All live summary balances
  for (const s of accountSummaries) {
    if (s.accountType === 'capital' && s.accountKey.startsWith('CAP:')) continue; // already added above from exact summary
    addTb(
      s.accountKey,
      s.accountType === 'party'
        ? '1200'
        : s.accountType === 'company'
          ? '2100'
          : s.accountType === 'cash_bank'
            ? '1010'
            : s.accountType === 'expense'
              ? '5100'
              : '4000',
      s.accountName,
      s.accountType,
      s.accountCategory,
      s.totalDebit,
      s.totalCredit
    );
  }
  // Aggregate sales revenue line for trial balance symmetry
  if (grossSales > 0) {
    addTb('REV:SALES', '4001', 'Sales Revenue (Gross)', 'revenue', 'revenue', 0, grossSales);
  }
  if (salesReturns > 0) {
    addTb('REV:SRN', '4002', 'Sales Returns (Contra-Revenue)', 'revenue', 'revenue', salesReturns, 0);
  }
  if (purchases > 0) {
    addTb('PUR:MAIN', '5001', 'Purchases / Inventory In', 'company', 'expense', purchases, 0);
  }
  if (companyReturns > 0) {
    addTb('PUR:PRN', '5002', 'Company Returns / Transfer Out', 'company', 'expense', 0, companyReturns);
  }

  const trialBalanceRows = Array.from(tbMap.values()).map((r) => {
    const net = round2(r.debit - r.credit);
    return {
      ...r,
      closingDebit: net > 0 ? net : 0,
      closingCredit: net < 0 ? Math.abs(net) : 0,
    };
  });
  trialBalanceRows.sort((a, b) => a.code.localeCompare(b.code) || a.accountName.localeCompare(b.accountName));

  const tbTotals = trialBalanceRows.reduce(
    (acc, r) => ({
      debit: round2(acc.debit + r.debit),
      credit: round2(acc.credit + r.credit),
      closingDebit: round2(acc.closingDebit + r.closingDebit),
      closingCredit: round2(acc.closingCredit + r.closingCredit),
    }),
    { debit: 0, credit: 0, closingDebit: 0, closingCredit: 0 }
  );
  const tbDiff = round2(tbTotals.closingDebit - tbTotals.closingCredit);

  // Business Status Report
  const stockValue = round2(
    (input.products || []).reduce((sum, p) => {
      const qty = Math.max(0, Number(p.stockQty) || 0);
      const cost = Number(p.costPrice) > 0 ? Number(p.costPrice) : Number(p.unitPrice) || 0;
      return sum + qty * cost;
    }, 0)
  );
  const partyReceivables = round2(
    Array.from(partyReceivableMap.values()).reduce((sum, bal) => sum + (bal > 0 ? bal : 0), 0)
  );
  const fixedAssetsValue = round2(
    (input.extensions.fixedAssets || []).reduce(
      (sum, fa) => sum + Math.max(0, (Number(fa.purchaseCost) || 0) - (Number(fa.salvageValue) || 0)),
      0
    )
  );
  const totalAssets = round2(
    Math.max(0, cashBalance) +
      Math.max(0, bankBalance) +
      stockValue +
      partyReceivables +
      fixedAssetsValue
  );
  const pendingCapitalIntimations = round2(
    capitalHeads.reduce((sum, h) => sum + h.pendingIntimationAmount, 0)
  );
  const totalLiabilities = round2(
    vendorPayables + pendingSalaries + pendingCapitalIntimations
  );
  const totalCapitalEquity = round2(totalThreeHeadsCapital + otherPartnersCapital);
  const netSales = round2(grossSales - salesReturns);
  const netPurchases = round2(purchases - companyReturns);
  const estimatedProfit = round2(netSales - netPurchases - totalExpenses - salariesPaid);

  const businessStatus: BusinessStatusReport = {
    asOfDate: dateTo || new Date().toISOString().slice(0, 10),
    assets: {
      cashBalance: round2(cashBalance),
      bankBalance: round2(bankBalance),
      stockValue,
      partyReceivables,
      fixedAssetsValue,
      totalAssets,
    },
    liabilities: {
      vendorPayables: round2(vendorPayables),
      pendingSalaries: round2(pendingSalaries),
      pendingCapitalIntimations,
      totalLiabilities,
    },
    capital: {
      heads: capitalHeads,
      totalThreeHeadsCapital,
      otherPartnersCapital: round2(otherPartnersCapital),
      totalCapitalEquity,
    },
    pnl: {
      grossSales: round2(grossSales),
      salesReturns: round2(salesReturns),
      netSales,
      purchases: round2(purchases),
      companyReturns: round2(companyReturns),
      netPurchases,
      expenses: round2(totalExpenses),
      salariesPaid: round2(salariesPaid),
      estimatedProfit,
    },
    netWorth: round2(totalAssets - totalLiabilities),
  };

  return {
    capitalHeads,
    transactions,
    accountSummaries,
    trialBalanceRows,
    trialBalanceTotals: {
      ...tbTotals,
      difference: tbDiff,
      isBalanced: Math.abs(tbDiff) < 0.01,
    },
    businessStatus,
  };
}
