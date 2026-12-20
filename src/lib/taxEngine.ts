import type { AccountOnMode } from '../types/erp.ts';

export const NTN_SAVED_WHT_RATE = 0.55;
export const NO_NTN_WHT_RATE = 2.5;

export type TaxFilerFilter = 'all' | 'filer' | 'non_filer';

export interface PartyWhtResolution {
  hasNtn: boolean;
  ntn: string;
  whtRate: number;
  statusLabel: string;
  shortLabel: string;
}

export interface TaxInvoiceInput {
  id: string;
  invoiceNumber: string;
  customerId: string;
  partyCode?: string;
  customerName: string;
  partyNtn?: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  settlementPartyNtn?: string;
  salesmanId?: string;
  salesmanCode?: string;
  salesmanName?: string;
  issueDate: string;
  status: string;
  subtotal: number;
  taxRate?: number;
  taxAmount?: number;
  whtRate?: number;
  whtAmount?: number;
  totalAmount: number;
}

export interface TaxCustomerInput {
  id: string;
  custCode?: string;
  company?: string;
  name?: string;
  ntn?: string;
}

export interface TaxRegisterFilterOptions {
  dateFrom?: string;
  dateTo?: string;
  filerFilter?: TaxFilerFilter;
  partyQuery?: string;
  salesmanId?: string;
  salesmanName?: string;
  includeVoid?: boolean;
}

export interface TaxRegisterRow {
  invoiceId: string;
  invoiceNumber: string;
  issueDate: string;
  status: string;
  accountOn: AccountOnMode;
  partyId: string;
  partyCode: string;
  partyName: string;
  originalPartyName: string;
  ntn: string;
  hasNtn: boolean;
  filerLabel: string;
  salesmanId: string;
  salesmanCode: string;
  salesmanName: string;
  taxableSubtotal: number;
  whtRate: number;
  whtAmount: number;
  salesTaxAmount: number;
  totalAmount: number;
}

export interface TaxPartySummaryRow {
  partyKey: string;
  partyCode: string;
  partyName: string;
  ntn: string;
  hasNtn: boolean;
  filerLabel: string;
  invoiceCount: number;
  taxableSubtotal: number;
  totalWhtAmount: number;
  totalInvoiceAmount: number;
}

export interface TaxRegisterSummary {
  invoiceCount: number;
  filerCount: number;
  nonFilerCount: number;
  totalTaxableSubtotal: number;
  totalWhtAmount: number;
  filerWhtAmount: number;
  nonFilerWhtAmount: number;
  otherWhtAmount: number;
  totalSalesTaxAmount: number;
  totalInvoiceValue: number;
  partySummary: TaxPartySummaryRow[];
}

const INVALID_NTN_PLACEHOLDERS = new Set([
  '-',
  '--',
  'n/a',
  'na',
  'nil',
  'none',
  'null',
  '0',
  'no',
  'not available',
]);

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(2));
}

export function cleanNtnValue(ntn?: string | null): string {
  const trimmed = (ntn ?? '').trim();
  if (!trimmed) return '';
  if (INVALID_NTN_PLACEHOLDERS.has(trimmed.toLowerCase())) return '';
  // Require at least one alphanumeric character
  if (!/[a-zA-Z0-9]/.test(trimmed)) return '';
  return trimmed;
}

export function hasValidNtn(ntn?: string | null): boolean {
  return cleanNtnValue(ntn).length > 0;
}

export function resolveWhtRateForParty(ntn?: string | null): PartyWhtResolution {
  const cleaned = cleanNtnValue(ntn);
  if (cleaned) {
    return {
      hasNtn: true,
      ntn: cleaned,
      whtRate: NTN_SAVED_WHT_RATE,
      statusLabel: `NTN Saved (${cleaned}) → 0.55%`,
      shortLabel: 'NTN Saved (0.55%)',
    };
  }
  return {
    hasNtn: false,
    ntn: '',
    whtRate: NO_NTN_WHT_RATE,
    statusLabel: 'No NTN Saved → 2.50%',
    shortLabel: 'No NTN (2.5%)',
  };
}

export function resolveInvoiceEffectiveNtn(input: {
  accountOn?: AccountOnMode;
  customerNtn?: string | null;
  settlementPartyName?: string | null;
  settlementPartyNtn?: string | null;
}): string {
  const useSettlement = input.accountOn === 'fake' && Boolean((input.settlementPartyName ?? '').trim());
  if (useSettlement) {
    return cleanNtnValue(input.settlementPartyNtn);
  }
  return cleanNtnValue(input.customerNtn);
}

export function buildTaxRegisterRows(
  invoices: TaxInvoiceInput[],
  customers: TaxCustomerInput[],
  options: TaxRegisterFilterOptions = {}
): TaxRegisterRow[] {
  const customerById = new Map<string, TaxCustomerInput>();
  for (const c of customers) {
    customerById.set(c.id, c);
  }

  const dateFrom = (options.dateFrom ?? '').trim();
  const dateTo = (options.dateTo ?? '').trim();
  const filerFilter: TaxFilerFilter = options.filerFilter ?? 'all';
  const partyQuery = (options.partyQuery ?? '').trim().toLowerCase();
  const salesmanId = (options.salesmanId ?? '').trim();
  const salesmanName = (options.salesmanName ?? '').trim().toLowerCase();
  const includeVoid = Boolean(options.includeVoid);

  const rows: TaxRegisterRow[] = [];

  for (const inv of invoices) {
    if (!includeVoid && inv.status === 'void') continue;
    if (dateFrom && inv.issueDate < dateFrom) continue;
    if (dateTo && inv.issueDate > dateTo) continue;

    if (salesmanId) {
      const idMatches = inv.salesmanId === salesmanId;
      const nameFallbackMatches = !inv.salesmanId && salesmanName && (inv.salesmanName ?? '').trim().toLowerCase() === salesmanName;
      if (!idMatches && !nameFallbackMatches) continue;
    } else if (salesmanName) {
      if ((inv.salesmanName ?? '').trim().toLowerCase() !== salesmanName) continue;
    }

    const isFake = inv.accountOn === 'fake' && Boolean((inv.settlementPartyName ?? '').trim());
    const origCustomer = customerById.get(inv.customerId);
    const settCustomer = inv.settlementPartyId ? customerById.get(inv.settlementPartyId) : undefined;

    const effectivePartyId = isFake ? (inv.settlementPartyId || inv.customerId) : inv.customerId;
    const effectivePartyCode = isFake
      ? (inv.settlementPartyCode || settCustomer?.custCode || '')
      : (inv.partyCode || origCustomer?.custCode || '');
    const effectivePartyName = isFake
      ? (inv.settlementPartyName || settCustomer?.company || settCustomer?.name || inv.customerName)
      : (inv.customerName || origCustomer?.company || origCustomer?.name || 'Party');

    const effectiveNtn = isFake
      ? cleanNtnValue(inv.settlementPartyNtn || settCustomer?.ntn)
      : cleanNtnValue(inv.partyNtn || origCustomer?.ntn);

    const hasNtn = effectiveNtn.length > 0;
    if (filerFilter === 'filer' && !hasNtn) continue;
    if (filerFilter === 'non_filer' && hasNtn) continue;

    if (partyQuery) {
      const haystack = `${effectivePartyCode} ${effectivePartyName} ${inv.customerName} ${effectiveNtn} ${inv.invoiceNumber}`.toLowerCase();
      if (!haystack.includes(partyQuery)) continue;
    }

    const taxableSubtotal = roundMoney(Math.max(0, Number(inv.subtotal) || 0));
    const fallbackRate = hasNtn ? NTN_SAVED_WHT_RATE : NO_NTN_WHT_RATE;
    const whtRate =
      inv.whtRate !== undefined && Number.isFinite(Number(inv.whtRate))
        ? roundMoney(Math.max(0, Number(inv.whtRate)))
        : fallbackRate;
    const whtAmount =
      inv.whtAmount !== undefined && Number.isFinite(Number(inv.whtAmount))
        ? roundMoney(Math.max(0, Number(inv.whtAmount)))
        : roundMoney((taxableSubtotal * whtRate) / 100);
    const salesTaxAmount = roundMoney(Math.max(0, Number(inv.taxAmount) || 0));
    const totalAmount = roundMoney(Math.max(0, Number(inv.totalAmount) || 0));

    rows.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      issueDate: inv.issueDate,
      status: inv.status,
      accountOn: isFake ? 'fake' : 'normal',
      partyId: effectivePartyId,
      partyCode: effectivePartyCode,
      partyName: effectivePartyName,
      originalPartyName: inv.customerName,
      ntn: effectiveNtn,
      hasNtn,
      filerLabel: hasNtn ? 'NTN Saved (0.55%)' : 'No NTN (2.5%)',
      salesmanId: inv.salesmanId || '',
      salesmanCode: inv.salesmanCode || '',
      salesmanName: inv.salesmanName || '',
      taxableSubtotal,
      whtRate,
      whtAmount,
      salesTaxAmount,
      totalAmount,
    });
  }

  rows.sort((a, b) => {
    const dateCmp = b.issueDate.localeCompare(a.issueDate);
    if (dateCmp !== 0) return dateCmp;
    return b.invoiceNumber.localeCompare(a.invoiceNumber);
  });

  return rows;
}

export function summarizeTaxRegister(rows: TaxRegisterRow[]): TaxRegisterSummary {
  let filerCount = 0;
  let nonFilerCount = 0;
  let totalTaxableSubtotal = 0;
  let totalWhtAmount = 0;
  let filerWhtAmount = 0;
  let nonFilerWhtAmount = 0;
  let otherWhtAmount = 0;
  let totalSalesTaxAmount = 0;
  let totalInvoiceValue = 0;

  const partyMap = new Map<string, TaxPartySummaryRow>();

  for (const row of rows) {
    totalTaxableSubtotal += row.taxableSubtotal;
    totalWhtAmount += row.whtAmount;
    totalSalesTaxAmount += row.salesTaxAmount;
    totalInvoiceValue += row.totalAmount;

    if (row.hasNtn) {
      filerCount += 1;
      if (Math.abs(row.whtRate - NTN_SAVED_WHT_RATE) < 0.005) {
        filerWhtAmount += row.whtAmount;
      } else {
        otherWhtAmount += row.whtAmount;
      }
    } else {
      nonFilerCount += 1;
      if (Math.abs(row.whtRate - NO_NTN_WHT_RATE) < 0.005) {
        nonFilerWhtAmount += row.whtAmount;
      } else {
        otherWhtAmount += row.whtAmount;
      }
    }

    const partyKey = `${row.partyCode || row.partyId || row.partyName}__${row.ntn}`.toLowerCase();
    const existing = partyMap.get(partyKey);
    if (existing) {
      existing.invoiceCount += 1;
      existing.taxableSubtotal = roundMoney(existing.taxableSubtotal + row.taxableSubtotal);
      existing.totalWhtAmount = roundMoney(existing.totalWhtAmount + row.whtAmount);
      existing.totalInvoiceAmount = roundMoney(existing.totalInvoiceAmount + row.totalAmount);
    } else {
      partyMap.set(partyKey, {
        partyKey,
        partyCode: row.partyCode,
        partyName: row.partyName,
        ntn: row.ntn,
        hasNtn: row.hasNtn,
        filerLabel: row.filerLabel,
        invoiceCount: 1,
        taxableSubtotal: row.taxableSubtotal,
        totalWhtAmount: row.whtAmount,
        totalInvoiceAmount: row.totalAmount,
      });
    }
  }

  const partySummary = [...partyMap.values()].sort(
    (a, b) => b.totalWhtAmount - a.totalWhtAmount || a.partyName.localeCompare(b.partyName)
  );

  return {
    invoiceCount: rows.length,
    filerCount,
    nonFilerCount,
    totalTaxableSubtotal: roundMoney(totalTaxableSubtotal),
    totalWhtAmount: roundMoney(totalWhtAmount),
    filerWhtAmount: roundMoney(filerWhtAmount),
    nonFilerWhtAmount: roundMoney(nonFilerWhtAmount),
    otherWhtAmount: roundMoney(otherWhtAmount),
    totalSalesTaxAmount: roundMoney(totalSalesTaxAmount),
    totalInvoiceValue: roundMoney(totalInvoiceValue),
    partySummary,
  };
}
