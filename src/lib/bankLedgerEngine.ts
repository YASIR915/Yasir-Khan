export interface BankLedgerBankInput {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  branchName?: string;
  iban?: string;
  openingBalance: number;
  status: 'active' | 'inactive';
}

export interface BankLedgerCashInput {
  id: string;
  entryDate: string;
  type: 'in' | 'out';
  category: string;
  partyName: string;
  originalPartyName?: string;
  company?: string;
  amount: number;
  paymentMethod?: 'cash' | 'bank';
  bankId?: string;
  bankName?: string;
  chequeOrRefNo?: string;
  notes?: string;
}

export interface BankSummaryRow {
  bankId: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  status: 'active' | 'inactive';
  openingBalance: number;
  totalIn: number;
  totalOut: number;
  closingBalance: number;
  txCount: number;
  lastActivityDate: string;
}

export interface BankStatementRow {
  id: string;
  date: string;
  bankId: string;
  bankLabel: string;
  type: 'in' | 'out';
  category: string;
  partyName: string;
  chequeOrRefNo: string;
  notes: string;
  creditIn: number;
  debitOut: number;
  runningBalance: number;
}

export interface BankLedgerResult {
  openingBalance: number;
  totalIn: number;
  totalOut: number;
  closingBalance: number;
  summaries: BankSummaryRow[];
  rows: BankStatementRow[];
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function norm(s?: string | null): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function formatBankLabel(bank: Pick<BankLedgerBankInput, 'bankName' | 'accountTitle' | 'accountNumber'>): string {
  const tail = bank.accountNumber ? ` (${bank.accountNumber.slice(-6)})` : '';
  return `${bank.bankName} — ${bank.accountTitle}${tail}`;
}

export function buildBankLedger(opts: {
  banks: BankLedgerBankInput[];
  cashBookEntries: BankLedgerCashInput[];
  bankId?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
}): BankLedgerResult {
  const selectedBankId = (opts.bankId || '').trim();
  const fromDate = (opts.fromDate || '').trim();
  const toDate = (opts.toDate || '').trim();
  const needle = norm(opts.search);

  const bankById = new Map<string, BankLedgerBankInput>();
  for (const b of opts.banks) {
    bankById.set(b.id, b);
  }

  const bankEntries = opts.cashBookEntries
    .filter((cb) => cb.paymentMethod === 'bank' && Boolean(cb.bankId))
    .map((cb) => ({
      ...cb,
      entryDate: (cb.entryDate || '').slice(0, 10),
    }))
    .sort((a, b) => {
      const d = a.entryDate.localeCompare(b.entryDate);
      if (d !== 0) return d;
      if (a.type !== b.type) return a.type === 'in' ? -1 : 1;
      return a.id.localeCompare(b.id);
    });

  // Per-bank summaries across all banks
  const summaryMap = new Map<string, BankSummaryRow>();
  for (const b of opts.banks) {
    const ob = round2(Number(b.openingBalance) || 0);
    summaryMap.set(b.id, {
      bankId: b.id,
      bankName: b.bankName,
      accountTitle: b.accountTitle,
      accountNumber: b.accountNumber,
      status: b.status,
      openingBalance: ob,
      totalIn: 0,
      totalOut: 0,
      closingBalance: ob,
      txCount: 0,
      lastActivityDate: '',
    });
  }

  for (const cb of bankEntries) {
    const bId = cb.bankId!;
    if (toDate && cb.entryDate > toDate) continue;
    let s = summaryMap.get(bId);
    if (!s) {
      s = {
        bankId: bId,
        bankName: cb.bankName || 'Bank Account',
        accountTitle: 'Archived Bank',
        accountNumber: '',
        status: 'inactive',
        openingBalance: 0,
        totalIn: 0,
        totalOut: 0,
        closingBalance: 0,
        txCount: 0,
        lastActivityDate: '',
      };
      summaryMap.set(bId, s);
    }
    const amt = round2(Math.max(0, Number(cb.amount) || 0));
    const delta = cb.type === 'in' ? amt : -amt;
    if (fromDate && cb.entryDate < fromDate) {
      s.openingBalance = round2(s.openingBalance + delta);
      s.closingBalance = round2(s.closingBalance + delta);
      continue;
    }
    if (cb.type === 'in') s.totalIn = round2(s.totalIn + amt);
    else s.totalOut = round2(s.totalOut + amt);
    s.closingBalance = round2(s.closingBalance + delta);
    s.txCount += 1;
    if (!s.lastActivityDate || cb.entryDate > s.lastActivityDate) {
      s.lastActivityDate = cb.entryDate;
    }
  }

  const summaries = Array.from(summaryMap.values())
    .filter((s) => !selectedBankId || s.bankId === selectedBankId)
    .sort((a, b) => a.bankName.localeCompare(b.bankName) || a.accountTitle.localeCompare(b.accountTitle));

  // Statement rows for selected bank (or all banks)
  const baseOpening = opts.banks
    .filter((b) => !selectedBankId || b.id === selectedBankId)
    .reduce((acc, b) => round2(acc + (Number(b.openingBalance) || 0)), 0);

  let openingBalance = baseOpening;
  let running = baseOpening;
  let totalIn = 0;
  let totalOut = 0;
  const rows: BankStatementRow[] = [];

  for (const cb of bankEntries) {
    if (selectedBankId && cb.bankId !== selectedBankId) continue;
    if (toDate && cb.entryDate > toDate) continue;
    const amt = round2(Math.max(0, Number(cb.amount) || 0));
    const delta = cb.type === 'in' ? amt : -amt;
    if (fromDate && cb.entryDate < fromDate) {
      openingBalance = round2(openingBalance + delta);
      running = openingBalance;
      continue;
    }
    running = round2(running + delta);

    const bankObj = bankById.get(cb.bankId!);
    const bankLabel = bankObj ? formatBankLabel(bankObj) : cb.bankName || 'Bank Account';
    const hay = norm(`${bankLabel} ${cb.partyName} ${cb.originalPartyName || ''} ${cb.category} ${cb.chequeOrRefNo || ''} ${cb.notes || ''}`);
    if (!needle || hay.includes(needle)) {
      if (cb.type === 'in') totalIn = round2(totalIn + amt);
      else totalOut = round2(totalOut + amt);
      rows.push({
        id: cb.id,
        date: cb.entryDate,
        bankId: cb.bankId!,
        bankLabel,
        type: cb.type,
        category: cb.category,
        partyName: cb.originalPartyName || cb.partyName,
        chequeOrRefNo: (cb.chequeOrRefNo || '').trim(),
        notes: (cb.notes || '').trim(),
        creditIn: cb.type === 'in' ? amt : 0,
        debitOut: cb.type === 'out' ? amt : 0,
        runningBalance: running,
      });
    }
  }

  return {
    openingBalance,
    totalIn,
    totalOut,
    closingBalance: round2(openingBalance + totalIn - totalOut),
    summaries,
    rows,
  };
}

export function buildBankBalanceMap(
  banks: BankLedgerBankInput[],
  cashBookEntries: BankLedgerCashInput[]
): Map<string, number> {
  const res = buildBankLedger({ banks, cashBookEntries });
  const map = new Map<string, number>();
  for (const s of res.summaries) {
    map.set(s.bankId, s.closingBalance);
  }
  return map;
}
