import type {
  AttendanceLog,
  CashBookEntry,
  CurrencyCode,
  Customer,
  DamagedStockEntry,
  DistributionSale,
  Expense,
  Investment,
  Invoice,
  ItemNetRate,
  OrgSettings,
  PdcCheque,
  PharmaReturn,
  Product,
  PurchaseOrder,
  StockBatch,
} from '../types/erp';
import { formatMoney } from './rbac.ts';
import { buildItemGroupLookup } from './itemGroups.ts';
import { buildSsrReport } from './ssrEngine.ts';
import {
  flattenDiscountReportRows,
  summarizeDiscountClaims,
  type InvoiceDiscountPoolEntry,
} from './discountPoolEngine.ts';
import { computeOutstandingMaps, normalizePolicyKey } from './creditPolicyEngine.ts';
import {
  AUTO_MAIL_DATE_SCOPE_LABELS,
  buildTableEmailContent,
  type AutoMailDateScope,
  type AutoMailRecipientRule,
  type PreparedAutoMailPayload,
} from './autoMailEngine.ts';

export interface AutoMailReportDatasets {
  companyName: string;
  currency: CurrencyCode;
  settings?: OrgSettings;
  customers: Customer[];
  products?: Product[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  pharmaReturns?: PharmaReturn[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  cashBookEntries?: CashBookEntry[];
  expenses?: Expense[];
  purchaseOrders?: PurchaseOrder[];
  pdcCheques?: PdcCheque[];
  damagedStock?: DamagedStockEntry[];
  attendanceLogs?: AttendanceLog[];
  investments?: Investment[];
  discountPoolEntries?: InvoiceDiscountPoolEntry[];
}

function getDateScopeWindow(
  todayStr: string,
  scope: AutoMailDateScope
): { from: string; to: string; label: string } {
  const cleanToday = (todayStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (scope === 'today') {
    return { from: cleanToday, to: cleanToday, label: `${AUTO_MAIL_DATE_SCOPE_LABELS.today} (${cleanToday})` };
  }
  if (scope === 'month') {
    return {
      from: `${cleanToday.slice(0, 7)}-01`,
      to: cleanToday,
      label: `${AUTO_MAIL_DATE_SCOPE_LABELS.month} (${cleanToday.slice(0, 7)})`,
    };
  }
  if (scope === 'last_30') {
    const dt = new Date(`${cleanToday}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - 29);
    const from = dt.toISOString().slice(0, 10);
    return { from, to: cleanToday, label: `Last 30 Days (${from} to ${cleanToday})` };
  }
  return { from: '', to: '', label: AUTO_MAIL_DATE_SCOPE_LABELS.all };
}

function inDateRange(dateVal: string | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  const d = (dateVal || '').slice(0, 10);
  if (!d) return false;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

function matchesCompany(val: string | undefined, compFilter: string): boolean {
  if (!compFilter || compFilter === 'ALL') return true;
  return (val || '').trim().toUpperCase() === compFilter;
}

function matchesParty(text: string, partyQ: string): boolean {
  if (!partyQ) return true;
  return text.toLowerCase().includes(partyQ);
}

export function buildAutoMailReportPayload(
  rule: AutoMailRecipientRule,
  data: AutoMailReportDatasets,
  todayStr: string
): PreparedAutoMailPayload {
  const compFilter = (rule.companyFilter || 'ALL').trim().toUpperCase();
  const partyQ = (rule.partyFilter || '').trim().toLowerCase();
  const scope: AutoMailDateScope = rule.dateScope || (rule.reportType === 'daily_sales' ? 'today' : rule.frequency === 'monthly' ? 'month' : 'all');
  const win = getDateScopeWindow(todayStr, scope);
  const {
    companyName,
    currency,
    settings,
    customers,
    products = [],
    distributionSales,
    invoices,
    pharmaReturns = [],
    stockBatches,
    itemRates,
    cashBookEntries = [],
    expenses = [],
    purchaseOrders = [],
    pdcCheques = [],
    damagedStock = [],
    attendanceLogs = [],
    investments = [],
    discountPoolEntries = [],
  } = data;

  const partyNote = rule.partyFilter ? ` • Party: ${rule.partyFilter}` : '';
  const compNote = compFilter === 'ALL' ? 'All Companies' : compFilter;

  const wrap = (
    reportTitle: string,
    subtitle: string,
    headers: string[],
    rows: Array<Array<string | number>>,
    summaryLine: string,
    fileBase: string
  ): PreparedAutoMailPayload => ({
    ruleId: rule.id,
    ...buildTableEmailContent({
      companyName,
      reportTitle,
      subtitle,
      recipientName: rule.name,
      dateKey: todayStr,
      headers,
      rows,
      summaryLine,
      attachmentBaseName: `${fileBase}_${compFilter}_${todayStr}.csv`,
    }),
  });

  switch (rule.reportType) {
    case 'ssr': {
      const groupLookup = buildItemGroupLookup(itemRates, settings);
      const ssr = buildSsrReport({
        distributionSales,
        stockBatches,
        itemRates,
        pharmaReturns,
        groupLookup,
        companyFilter: compFilter,
        groupFilter: 'ALL',
        activeRepScope: null,
        todayDate: todayStr,
        monthScope: 'ALL',
        dateFrom: scope === 'month' || scope === 'last_30' ? win.from : '',
        dateTo: scope === 'month' || scope === 'last_30' ? win.to : '',
        search: '',
        todayOnly: scope === 'today',
      });
      return wrap(
        `SSR Report (${compNote})`,
        `Sales, Stock & Return Statement • ${win.label}`,
        [
          'Company',
          'Item Code',
          'Item Name',
          'Today Sale Qty',
          'Net Sale Qty',
          'Net Sale Bonus',
          'Net Sale Amt',
          'Closing Qty',
          'Closing Amt',
        ],
        ssr.flatRows.map((r) => [
          r.company,
          r.prodCode,
          r.prodName,
          Math.round(r.todaySaleQty || 0),
          Math.round(r.netSaleQty || 0),
          Math.round(r.netSaleBonus || 0),
          Math.round(r.netSaleAmount || 0),
          Math.round(r.closingQty || 0),
          Math.round(r.closingAmount || 0),
        ]),
        `Net Sale: ${formatMoney(ssr.grandTotals.netSaleAmount, currency)} | Today Sale: ${formatMoney(ssr.grandTotals.todaySaleAmount, currency)} | Closing Stock: ${formatMoney(ssr.grandTotals.closingAmount, currency)}`,
        'SSR'
      );
    }

    case 'daily_sales':
    case 'monthly_sales': {
      const useRange =
        rule.reportType === 'daily_sales'
          ? { from: todayStr, to: todayStr, label: `Today (${todayStr})` }
          : win.from
          ? win
          : getDateScopeWindow(todayStr, 'month');

      const filteredInv = invoices.filter(
        (inv) =>
          inv.status !== 'void' &&
          inv.status !== 'draft' &&
          inDateRange(inv.issueDate, useRange.from, useRange.to) &&
          matchesParty(`${inv.customerName} ${inv.invoiceNumber} ${inv.salesmanName || ''}`, partyQ)
      );
      const filteredDist = distributionSales.filter(
        (s) =>
          inDateRange(s.isoDate || s.date, useRange.from, useRange.to) &&
          matchesCompany(s.company, compFilter) &&
          matchesParty(`${s.custName} ${s.custCode} ${s.prodName}`, partyQ)
      );
      const totalInv = filteredInv.reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0);
      const totalDist = filteredDist.reduce((sum, s) => sum + (Number(s.netValue) || 0), 0);
      return wrap(
        rule.reportType === 'daily_sales'
          ? `Daily Sales Summary (${compNote})`
          : `Sales Statement (${compNote})`,
        `${useRange.label}${partyNote}`,
        ['Source', 'Date', 'Ref / Bill', 'Party', 'Company / Salesman', 'Amount'],
        [
          ...filteredInv.map((i) => [
            'Invoice',
            i.issueDate,
            i.invoiceNumber,
            i.customerName,
            i.salesmanName || '-',
            Math.round(Number(i.totalAmount) || 0),
          ]),
          ...filteredDist.map((s) => [
            'Dist. Sale',
            (s.isoDate || s.date || '').slice(0, 10),
            s.invoiceNo || '-',
            s.custName || '-',
            s.company || '-',
            Math.round(Number(s.netValue) || 0),
          ]),
        ],
        `Invoices: ${formatMoney(totalInv, currency)} (${filteredInv.length}) | Dist Sales: ${formatMoney(totalDist, currency)} (${filteredDist.length})`,
        rule.reportType === 'daily_sales' ? 'DailySales' : 'SalesStatement'
      );
    }

    case 'stock_closing': {
      const batches = stockBatches.filter(
        (b) =>
          matchesCompany(b.company, compFilter) &&
          ((Number(b.closingUnits) || 0) > 0 || (Number(b.closingBonus) || 0) > 0) &&
          matchesParty(`${b.prodName || ''} ${b.prodCode} ${b.batchCode}`, partyQ)
      );
      const totalQty = batches.reduce((s, b) => s + (Number(b.closingUnits) || 0), 0);
      const totalVal = batches.reduce(
        (s, b) => s + (Number(b.closingUnits) || 0) * (Number(b.tp) || Number(b.batchPrice) || 0),
        0
      );
      return wrap(
        `Closing Stock & Valuation (${compNote})`,
        `Active stock batches with positive closing balance as of ${todayStr}`,
        ['Company', 'Code', 'Product', 'Batch', 'Expiry', 'Qty', 'Bonus', 'TP Rate', 'Stock Value'],
        batches.map((b) => {
          const rate = Number(b.tp) || Number(b.batchPrice) || 0;
          const val = (Number(b.closingUnits) || 0) * rate;
          return [
            b.company || '-',
            b.prodCode,
            b.prodName || b.prodCode,
            b.batchCode,
            (b.expiryDate || '').slice(0, 10) || '-',
            Math.round(Number(b.closingUnits) || 0),
            Math.round(Number(b.closingBonus) || 0),
            Math.round(rate * 100) / 100,
            Math.round(val),
          ];
        }),
        `Total Batches: ${batches.length} | Total Qty: ${Math.round(totalQty).toLocaleString('en-PK')} | Valuation: ${formatMoney(totalVal, currency)}`,
        'ClosingStock'
      );
    }

    case 'short_expiry': {
      const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
      const thresholdDays = 180;
      const rowsData = stockBatches
        .filter((b) => matchesCompany(b.company, compFilter) && (Number(b.closingUnits) || 0) > 0 && Boolean(b.expiryDate))
        .map((b) => {
          const exp = (b.expiryDate || '').slice(0, 10);
          const daysLeft = Math.floor((new Date(`${exp}T00:00:00Z`).getTime() - todayMs) / 86400000);
          const rate = Number(b.tp) || Number(b.batchPrice) || 0;
          return { b, exp, daysLeft, value: (Number(b.closingUnits) || 0) * rate };
        })
        .filter((x) => Number.isFinite(x.daysLeft) && x.daysLeft <= thresholdDays)
        .sort((a, b) => a.daysLeft - b.daysLeft);
      const totalRiskVal = rowsData.reduce((s, r) => s + r.value, 0);
      return wrap(
        `Short Expiry & Expired Stock (${compNote})`,
        `Batches expiring within ${thresholdDays} days or already expired (as of ${todayStr})`,
        ['Company', 'Code', 'Product', 'Batch', 'Expiry', 'Days Left', 'Qty', 'Risk Value'],
        rowsData.map((r) => [
          r.b.company || '-',
          r.b.prodCode,
          r.b.prodName || r.b.prodCode,
          r.b.batchCode,
          r.exp,
          r.daysLeft < 0 ? `EXPIRED (${Math.abs(r.daysLeft)}d)` : r.daysLeft,
          Math.round(Number(r.b.closingUnits) || 0),
          Math.round(r.value),
        ]),
        `At-Risk Batches: ${rowsData.length} | Total Risk Value: ${formatMoney(totalRiskVal, currency)}`,
        'ShortExpiry'
      );
    }

    case 'damaged_stock': {
      const items = damagedStock.filter(
        (d) =>
          matchesCompany(d.company, compFilter) &&
          inDateRange(d.damageDate, win.from, win.to)
      );
      const totalVal = items.reduce((s, d) => s + (Number(d.totalValue) || 0), 0);
      return wrap(
        `Damaged Stock & Quarantine (${compNote})`,
        `${win.label}`,
        ['Date', 'Damage #', 'Company', 'Product', 'Batch', 'Qty', 'Remaining', 'Reason', 'Value'],
        items.map((d) => [
          (d.damageDate || '').slice(0, 10),
          d.damageNumber,
          d.company,
          d.prodName,
          d.batchCode,
          d.qty,
          d.remainingQty,
          d.reason,
          Math.round(Number(d.totalValue) || 0),
        ]),
        `Entries: ${items.length} | Total Damaged Value: ${formatMoney(totalVal, currency)}`,
        'DamagedStock'
      );
    }

    case 'returns_summary': {
      const items = pharmaReturns.filter(
        (r) =>
          matchesCompany(r.company, compFilter) &&
          inDateRange(r.returnDate, win.from, win.to) &&
          matchesParty(`${r.partyName} ${r.partyCode || ''} ${r.prodName}`, partyQ)
      );
      const totalVal = items.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0);
      return wrap(
        `Sales & Company Returns (${compNote})`,
        `${win.label}${partyNote}`,
        ['Date', 'Return #', 'Type', 'Company', 'Party', 'Product', 'Qty', 'Condition', 'Amount'],
        items.map((r) => [
          (r.returnDate || '').slice(0, 10),
          r.returnNumber,
          r.returnType,
          r.company,
          r.partyName,
          r.prodName,
          r.qty,
          r.condition,
          Math.round(Number(r.totalAmount) || 0),
        ]),
        `Returns: ${items.length} | Total Return Value: ${formatMoney(totalVal, currency)}`,
        'ReturnsReport'
      );
    }

    case 'party_ledger': {
      const ledgerInvoices = invoices
        .filter(
          (inv) =>
            inv.status !== 'void' &&
            inv.status !== 'draft' &&
            inDateRange(inv.issueDate, win.from, win.to) &&
            matchesParty(`${inv.customerName} ${inv.customerId} ${inv.salesmanName || ''}`, partyQ)
        )
        .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
      const totalAmt = ledgerInvoices.reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
      const unpaidAmt = ledgerInvoices
        .filter((i) => i.status !== 'paid')
        .reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
      return wrap(
        'Party Ledger Statement',
        `${win.label}${partyNote}`,
        ['Date', 'Invoice #', 'Party', 'Salesman', 'Status', 'Total Amount'],
        ledgerInvoices.map((i) => [
          i.issueDate,
          i.invoiceNumber,
          i.customerName,
          i.salesmanName || '-',
          i.status,
          Math.round(Number(i.totalAmount) || 0),
        ]),
        `Total Billed: ${formatMoney(totalAmt, currency)} | Unpaid Balance: ${formatMoney(unpaidAmt, currency)}`,
        'PartyLedger'
      );
    }

    case 'overdue_aging': {
      const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
      const unpaid = invoices.filter(
        (inv) =>
          inv.status !== 'paid' &&
          inv.status !== 'void' &&
          inv.status !== 'draft' &&
          matchesParty(`${inv.customerName} ${inv.salesmanName || ''}`, partyQ)
      );
      const totalDue = unpaid.reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0);
      return wrap(
        'Overdue Aging Reminder',
        `Outstanding unpaid invoices as of ${todayStr}${partyNote}`,
        ['Invoice #', 'Party', 'Salesman', 'Issue Date', 'Due Date', 'Days Overdue', 'Amount'],
        unpaid.map((inv) => {
          const dueDate = (inv.dueDate || inv.issueDate || todayStr).slice(0, 10);
          const days = Math.max(
            0,
            Math.floor((todayMs - new Date(`${dueDate}T00:00:00Z`).getTime()) / 86400000)
          );
          return [
            inv.invoiceNumber,
            inv.customerName,
            inv.salesmanName || '-',
            inv.issueDate,
            dueDate,
            days,
            Math.round(Number(inv.totalAmount) || 0),
          ];
        }),
        `Total Outstanding: ${formatMoney(totalDue, currency)} across ${unpaid.length} invoice(s)`,
        'OverdueAging'
      );
    }

    case 'party_balances': {
      const maps = computeOutstandingMaps(invoices);
      const rowsData = customers
        .filter((c) => matchesParty(`${c.company || c.name} ${c.custCode || ''}`, partyQ))
        .map((c) => {
          const display = c.company || c.name;
          const invDue = Math.max(
            maps.byParty.get(normalizePolicyKey(c.id)) || 0,
            maps.byParty.get(normalizePolicyKey(display)) || 0
          );
          const bal = Math.max(Number(c.balance) || 0, invDue);
          return {
            code: c.custCode || '-',
            name: display,
            phone: c.phone || '-',
            balance: bal,
            limit: Number(c.creditLimit) || 0,
            status: c.creditLimit > 0 && bal > c.creditLimit ? 'OVER LIMIT' : bal > 0 ? 'DUE' : 'CLEAR',
          };
        })
        .sort((a, b) => b.balance - a.balance);
      const totalBal = rowsData.reduce((s, r) => s + r.balance, 0);
      return wrap(
        'All Parties Balance & Credit Limits',
        `Party balances and credit utilization as of ${todayStr}${partyNote}`,
        ['Code', 'Party Name', 'Phone', 'Unpaid Balance', 'Credit Limit', 'Status'],
        rowsData.map((r) => [r.code, r.name, r.phone, Math.round(r.balance), Math.round(r.limit), r.status]),
        `Parties: ${rowsData.length} | Total Unpaid: ${formatMoney(totalBal, currency)}`,
        'PartyBalances'
      );
    }

    case 'salesman_sales': {
      const bucket = new Map<string, { name: string; count: number; total: number; paid: number; due: number }>();
      for (const inv of invoices) {
        if (inv.status === 'void' || inv.status === 'draft') continue;
        if (!inDateRange(inv.issueDate, win.from, win.to)) continue;
        const smName = (inv.salesmanName || 'Unassigned').trim();
        if (!matchesParty(smName, partyQ)) continue;
        const key = smName.toLowerCase();
        const curr = bucket.get(key) || { name: smName, count: 0, total: 0, paid: 0, due: 0 };
        const amt = Number(inv.totalAmount) || 0;
        curr.count += 1;
        curr.total += amt;
        if (inv.status === 'paid') curr.paid += amt;
        else curr.due += amt;
        bucket.set(key, curr);
      }
      const list = Array.from(bucket.values()).sort((a, b) => b.total - a.total);
      const grand = list.reduce((s, r) => s + r.total, 0);
      const dueSum = list.reduce((s, r) => s + r.due, 0);
      return wrap(
        'Salesman-Wise Sales & Recovery',
        `${win.label}${partyNote}`,
        ['Salesman', 'Bills', 'Total Sale', 'Paid', 'Outstanding Due'],
        list.map((r) => [r.name, r.count, Math.round(r.total), Math.round(r.paid), Math.round(r.due)]),
        `Salesmen: ${list.length} | Total Sale: ${formatMoney(grand, currency)} | Due: ${formatMoney(dueSum, currency)}`,
        'SalesmanReport'
      );
    }

    case 'med_rep_sales': {
      const bucket = new Map<string, { name: string; count: number; total: number; due: number }>();
      for (const inv of invoices) {
        if (inv.status === 'void' || inv.status === 'draft') continue;
        if (!inDateRange(inv.issueDate, win.from, win.to)) continue;
        const isMr =
          inv.accountOn === 'fake' &&
          String(inv.settlementPartyType || '').trim().toLowerCase() === 'med.rep';
        if (!isMr) continue;
        const mrName = (inv.settlementPartyName || 'Unknown Med.Rep').trim();
        if (!matchesParty(mrName, partyQ)) continue;
        const key = mrName.toLowerCase();
        const curr = bucket.get(key) || { name: mrName, count: 0, total: 0, due: 0 };
        const amt = Number(inv.totalAmount) || 0;
        curr.count += 1;
        curr.total += amt;
        if (inv.status !== 'paid') curr.due += amt;
        bucket.set(key, curr);
      }
      const list = Array.from(bucket.values()).sort((a, b) => b.total - a.total);
      const grand = list.reduce((s, r) => s + r.total, 0);
      const dueSum = list.reduce((s, r) => s + r.due, 0);
      return wrap(
        'Med.Rep-Wise Sales & Settlement Ledger',
        `${win.label}${partyNote}`,
        ['Med.Rep Name', 'Invoices', 'Total Routed Sale', 'Unpaid Settlement Due'],
        list.map((r) => [r.name, r.count, Math.round(r.total), Math.round(r.due)]),
        `Med.Reps: ${list.length} | Total Routed: ${formatMoney(grand, currency)} | Unpaid: ${formatMoney(dueSum, currency)}`,
        'MedRepReport'
      );
    }

    case 'cashbook_summary': {
      const entries = cashBookEntries
        .filter(
          (c) =>
            inDateRange(c.entryDate, win.from, win.to) &&
            matchesCompany(c.company, compFilter) &&
            matchesParty(`${c.partyName} ${c.category}`, partyQ)
        )
        .sort((a, b) => (b.entryDate || '').localeCompare(a.entryDate || ''));
      const totalIn = entries.filter((c) => c.type === 'in').reduce((s, c) => s + (Number(c.amount) || 0), 0);
      const totalOut = entries.filter((c) => c.type === 'out').reduce((s, c) => s + (Number(c.amount) || 0), 0);
      return wrap(
        'Cash Book Ledger (In / Out)',
        `${win.label}${partyNote}`,
        ['Date', 'Type', 'Category', 'Party', 'Method', 'Amount'],
        entries.map((c) => [
          c.entryDate,
          c.type.toUpperCase(),
          c.category,
          c.partyName,
          c.paymentMethod || 'cash',
          Math.round(Number(c.amount) || 0),
        ]),
        `Cash In: ${formatMoney(totalIn, currency)} | Cash Out: ${formatMoney(totalOut, currency)} | Net: ${formatMoney(totalIn - totalOut, currency)}`,
        'CashBook'
      );
    }

    case 'expenses_summary': {
      const items = expenses
        .filter((e) => inDateRange(e.expenseDate, win.from, win.to))
        .sort((a, b) => (b.expenseDate || '').localeCompare(a.expenseDate || ''));
      const total = items.reduce((s, e) => s + (Number(e.amount) || 0), 0);
      return wrap(
        'Expenses Summary',
        `${win.label}`,
        ['Date', 'Title', 'Category', 'Vendor / Payee', 'Status', 'Amount'],
        items.map((e) => [
          e.expenseDate,
          e.title,
          e.category,
          e.vendorName || '-',
          e.status,
          Math.round(Number(e.amount) || 0),
        ]),
        `Entries: ${items.length} | Total Expenses: ${formatMoney(total, currency)}`,
        'Expenses'
      );
    }

    case 'pdc_cheques': {
      const items = pdcCheques.filter(
        (p) =>
          matchesCompany(p.company, compFilter) &&
          inDateRange(p.clearingDate || p.issueDate, win.from, win.to) &&
          matchesParty(`${p.partyName} ${p.chequeNo} ${p.bankName}`, partyQ)
      );
      const total = items.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      return wrap(
        'PDC / Post-Dated Cheques Register',
        `${win.label}${partyNote}`,
        ['Clearing Date', 'Cheque #', 'Bank', 'Party', 'Direction', 'Status', 'Amount'],
        items.map((p) => [
          p.clearingDate,
          p.chequeNo,
          p.bankName,
          p.partyName,
          p.direction,
          p.status,
          Math.round(Number(p.amount) || 0),
        ]),
        `Cheques: ${items.length} | Total Amount: ${formatMoney(total, currency)}`,
        'PDCCheques'
      );
    }

    case 'discount_claims': {
      const rows = flattenDiscountReportRows(discountPoolEntries, {
        fromDate: win.from || undefined,
        toDate: win.to || undefined,
        company: compFilter !== 'ALL' ? compFilter : undefined,
        search: partyQ || undefined,
      });
      const summary = summarizeDiscountClaims(rows);
      return wrap(
        `Discount & Bonus Claim Report (${compNote})`,
        `Normal + Special + Negative Pool (-% Profit Add) • ${win.label}${partyNote}`,
        [
          'Date',
          'Invoice #',
          'Party',
          'Company',
          'Product',
          'Bonus Qty',
          'Normal Disc %',
          'Normal Disc Amt',
          'Special Disc %',
          'Special Disc Amt',
          'Combined Disc Amt',
        ],
        rows.map((r) => [
          r.issueDate,
          r.invoiceNumber,
          r.customerName,
          r.company || '-',
          r.productName,
          r.bonus,
          r.normalDiscountPct,
          Math.round(r.normalDiscountAmount),
          r.specialDiscountPct,
          Math.round(r.specialDiscountAmount),
          Math.round(r.totalDiscountAmount),
        ]),
        `Normal Pool (+Profit): ${formatMoney(summary.totalNegativeNormalPool, currency)} | Positive Disc: ${formatMoney(summary.totalPositiveAll, currency)} | Bonus Qty: ${summary.totalBonusQty}`,
        'DiscountClaims'
      );
    }

    case 'profit_summary': {
      const costByCode = new Map<string, number>();
      itemRates.forEach((r) => {
        if (r.prodCode && r.netCostRate > 0) {
          costByCode.set(r.prodCode.trim().toLowerCase(), Number(r.netCostRate));
        }
      });
      products.forEach((p) => {
        if (p.sku && p.costPrice > 0 && !costByCode.has(p.sku.trim().toLowerCase())) {
          costByCode.set(p.sku.trim().toLowerCase(), Number(p.costPrice));
        }
      });
      const sales = distributionSales.filter(
        (s) =>
          matchesCompany(s.company, compFilter) &&
          inDateRange(s.isoDate || s.date, win.from, win.to)
      );
      let totalSale = 0;
      let totalCost = 0;
      const rows = sales.map((s) => {
        const netVal = Number(s.netValue) || 0;
        const unitCost = costByCode.get((s.prodCode || '').trim().toLowerCase()) || 0;
        const qtyTotal = (Number(s.unit) || 0) + (Number(s.bonus) || 0);
        const lineCost = unitCost * qtyTotal;
        const gp = netVal - lineCost;
        totalSale += netVal;
        totalCost += lineCost;
        return [
          (s.isoDate || s.date || '').slice(0, 10),
          s.company || '-',
          s.prodName,
          s.unit,
          s.bonus,
          Math.round(netVal),
          Math.round(lineCost),
          Math.round(gp),
        ];
      });
      const expTotal = expenses
        .filter((e) => inDateRange(e.expenseDate, win.from, win.to))
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const grossProfit = totalSale - totalCost;
      return wrap(
        `Profit & Loss Summary (${compNote})`,
        `${win.label}`,
        ['Date', 'Company', 'Product', 'Qty', 'Bonus', 'Net Sale', 'Est. Cost (incl. Bonus)', 'Gross Profit'],
        rows,
        `Sale: ${formatMoney(totalSale, currency)} | Cost: ${formatMoney(totalCost, currency)} | Gross Profit: ${formatMoney(grossProfit, currency)} | Expenses: ${formatMoney(expTotal, currency)}`,
        'ProfitSummary'
      );
    }

    case 'tax_register': {
      const items = invoices.filter(
        (inv) =>
          inv.status !== 'void' &&
          inv.status !== 'draft' &&
          inDateRange(inv.issueDate, win.from, win.to) &&
          matchesParty(`${inv.customerName} ${inv.invoiceNumber}`, partyQ)
      );
      const totalTax = items.reduce((s, i) => s + (Number(i.taxAmount) || 0), 0);
      const totalWht = items.reduce((s, i) => s + (Number(i.whtAmount) || 0), 0);
      return wrap(
        'Tax Register (GST & WHT 0.5% / 2.5%)',
        `${win.label}${partyNote}`,
        ['Date', 'Invoice #', 'Party', 'Subtotal', 'GST Amount', 'WHT %', 'WHT Amount', 'Grand Total'],
        items.map((i) => [
          i.issueDate,
          i.invoiceNumber,
          i.customerName,
          Math.round(Number(i.subtotal) || 0),
          Math.round(Number(i.taxAmount) || 0),
          Number(i.whtRate) || 0,
          Math.round(Number(i.whtAmount) || 0),
          Math.round(Number(i.totalAmount) || 0),
        ]),
        `GST Total: ${formatMoney(totalTax, currency)} | WHT Total: ${formatMoney(totalWht, currency)}`,
        'TaxRegister'
      );
    }

    case 'purchase_orders': {
      const items = purchaseOrders.filter(
        (p) =>
          inDateRange(p.orderDate, win.from, win.to) &&
          matchesCompany(p.vendorName, compFilter) &&
          matchesParty(`${p.vendorName} ${p.poNumber}`, partyQ)
      );
      const total = items.reduce((s, p) => s + (Number(p.totalAmount) || 0), 0);
      return wrap(
        `Purchase Orders Report (${compNote})`,
        `${win.label}${partyNote}`,
        ['Order Date', 'PO #', 'Vendor / Company', 'Status', 'Items', 'Total Amount'],
        items.map((p) => [
          p.orderDate,
          p.poNumber,
          p.vendorName,
          p.status,
          p.itemCount,
          Math.round(Number(p.totalAmount) || 0),
        ]),
        `Purchase Orders: ${items.length} | Total Value: ${formatMoney(total, currency)}`,
        'PurchaseOrders'
      );
    }

    case 'attendance_hazri': {
      const items = attendanceLogs
        .filter((a) => inDateRange(a.dateKey, win.from, win.to) && matchesParty(a.repName, partyQ))
        .sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || ''));
      const presentCount = items.filter((a) => a.hazriStatus === 'hazir').length;
      const lateCount = items.filter((a) => a.windowStatus === 'late').length;
      return wrap(
        'Attendance / Hazri Report',
        `${win.label}${partyNote}`,
        ['Date', 'Staff / MR', 'Check-In', 'Hazri Status', 'Window Status', 'Location'],
        items.map((a) => [
          a.dateKey,
          a.repName,
          a.checkInTime,
          a.hazriStatus,
          a.windowStatus,
          a.locationStatus,
        ]),
        `Logs: ${items.length} | Present: ${presentCount} | Late: ${lateCount}`,
        'AttendanceHazri'
      );
    }

    case 'investments_dr': {
      const items = investments.filter(
        (inv) =>
          inDateRange(inv.investmentDate, win.from, win.to) &&
          matchesParty(`${inv.referenceName} ${(inv.companies || []).join(' ')}`, partyQ)
      );
      const totalInv = items.reduce((s, i) => s + (Number(i.investedAmount) || 0), 0);
      const totalTarget = items.reduce((s, i) => s + (Number(i.targetAmount) || 0), 0);
      return wrap(
        'Doctor Investments Summary',
        `${win.label}${partyNote}`,
        ['Date', 'Type', 'Name', 'Companies', 'Invested Amount', 'Target Amount', 'Period'],
        items.map((i) => [
          i.investmentDate,
          i.referenceType,
          i.referenceName,
          (i.companies || []).join(' / ') || '-',
          Math.round(Number(i.investedAmount) || 0),
          Math.round(Number(i.targetAmount) || 0),
          i.periodLabel || '-',
        ]),
        `Records: ${items.length} | Total Invested: ${formatMoney(totalInv, currency)} | Target: ${formatMoney(totalTarget, currency)}`,
        'DoctorInvestments'
      );
    }
  }
}
