import type {
  BookerOrder,
  CCVDocument,
  DistributionSale,
  Invoice,
  MRSalarySlip,
  PartyLedgerNote,
  RecoveryVoucher,
  SalesmanDocument,
  SalesmanType,
  SalesRep,
} from '../types/erp.ts';

export const SALESMAN_CODE_PREFIX = 'SM';
export const SALESMAN_COUNTER_DOC_ID = 'salesman';

export function formatSalesmanCode(sequence: number): string {
  const safeSeq = Math.max(1, Math.floor(Number(sequence) || 1));
  return `${SALESMAN_CODE_PREFIX}-${String(safeSeq).padStart(4, '0')}`;
}

export function formatSalesmanLabel(
  salesman: Pick<SalesmanDocument, 'salesmanCode' | 'name' | 'status'>
): string {
  const base = `${salesman.salesmanCode} - ${salesman.name}`;
  return salesman.status === 'inactive' ? `${base} (Inactive)` : base;
}

export function normalizePersonName(value?: string | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function matchesSalesmanRole(
  salesman: Pick<SalesmanDocument, 'type'>,
  roleFilter?: 'Salesman' | 'Booker' | 'all'
): boolean {
  if (!roleFilter || roleFilter === 'all') return true;
  if (salesman.type === 'Both') return true;
  return salesman.type === roleFilter;
}

export function filterSelectableSalesmen(
  salesmen: SalesmanDocument[],
  options: {
    roleFilter?: 'Salesman' | 'Booker' | 'all';
    includeInactiveIds?: string[];
    includeInactiveNames?: string[];
    includeAllInactive?: boolean;
  } = {}
): SalesmanDocument[] {
  const inactiveIdSet = new Set((options.includeInactiveIds || []).filter(Boolean));
  const inactiveNameSet = new Set(
    (options.includeInactiveNames || []).map((n) => normalizePersonName(n)).filter(Boolean)
  );

  return salesmen
    .filter((s) => {
      if (!matchesSalesmanRole(s, options.roleFilter)) {
        // Still keep if explicitly referenced on an existing historical record
        const explicitlyReferenced =
          inactiveIdSet.has(s.id) || inactiveNameSet.has(normalizePersonName(s.name));
        if (!explicitlyReferenced) return false;
      }
      if (s.status === 'active') return true;
      if (options.includeAllInactive) return true;
      if (inactiveIdSet.has(s.id)) return true;
      if (inactiveNameSet.has(normalizePersonName(s.name))) return true;
      return false;
    })
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return a.salesmanCode.localeCompare(b.salesmanCode);
    });
}

export function findSalesmanByIdOrName(
  salesmen: SalesmanDocument[],
  idOrValue?: string | null,
  fallbackName?: string | null
): SalesmanDocument | undefined {
  if (idOrValue) {
    const byId = salesmen.find((s) => s.id === idOrValue);
    if (byId) return byId;
    const byCode = salesmen.find(
      (s) => s.salesmanCode.toLowerCase() === idOrValue.trim().toLowerCase()
    );
    if (byCode) return byCode;
  }
  const normFallback = normalizePersonName(fallbackName || idOrValue);
  if (normFallback) {
    return salesmen.find(
      (s) =>
        normalizePersonName(s.name) === normFallback ||
        normalizePersonName(`${s.salesmanCode} - ${s.name}`) === normFallback
    );
  }
  return undefined;
}

export function validateSalesmanSelection(
  salesmanIdOrCode: string | undefined | null,
  salesmen: SalesmanDocument[],
  options: {
    required?: boolean;
    allowInactive?: boolean;
    roleFilter?: 'Salesman' | 'Booker' | 'all';
    label?: string;
  } = {}
): SalesmanDocument | null {
  const fieldLabel = options.label || 'Salesman';
  const trimmed = (salesmanIdOrCode || '').trim();
  if (!trimmed) {
    if (options.required) {
      throw new Error(`${fieldLabel} is required. Select an active record from Salesman Master.`);
    }
    return null;
  }

  const found = salesmen.find(
    (s) => s.id === trimmed || s.salesmanCode.toLowerCase() === trimmed.toLowerCase()
  );
  if (!found) {
    throw new Error(
      `Invalid ${fieldLabel}: manual typing is not allowed. Create and select from Salesman Master.`
    );
  }
  if (!options.allowInactive && found.status !== 'active') {
    throw new Error(
      `${fieldLabel} "${formatSalesmanLabel(found)}" is inactive and cannot be used for new entries.`
    );
  }
  if (options.roleFilter && options.roleFilter !== 'all' && !matchesSalesmanRole(found, options.roleFilter)) {
    throw new Error(
      `${fieldLabel} "${formatSalesmanLabel(found)}" has type "${found.type}" and is not valid for ${options.roleFilter}.`
    );
  }
  return found;
}

export function assertSalesmanCodeImmutable(existingCode: string, incomingCode?: string): void {
  if (incomingCode === undefined) return;
  if (incomingCode.trim() !== existingCode.trim()) {
    throw new Error(
      `Salesman Code "${existingCode}" is permanently locked and cannot be edited by any user (including Admin).`
    );
  }
}

export function assertAutoCodeNotProvidedOnCreate(providedCode?: string): void {
  if (providedCode && providedCode.trim().length > 0) {
    throw new Error('Salesman Code is auto-generated by the system and cannot be entered manually.');
  }
}

export interface MigrationLegacySource {
  source: string;
  count: number;
}

export interface MigrationUnmatchedName {
  name: string;
  normalized: string;
  totalCount: number;
  suggestedType: SalesmanType;
  sources: MigrationLegacySource[];
  legacyRep?: SalesRep;
}

export interface MigrationMatchedEntry {
  name: string;
  salesmanId: string;
  salesmanCode: string;
  salesmanName: string;
  totalCount: number;
}

export interface SalesmanMigrationReport {
  matched: MigrationMatchedEntry[];
  unmatched: MigrationUnmatchedName[];
  unlinkedSalesReps: SalesRep[];
  totalLegacyRecords: number;
}

export function analyzeSalesmanMigration(input: {
  salesmen: SalesmanDocument[];
  salesReps?: SalesRep[];
  invoices?: Invoice[];
  distributionSales?: DistributionSale[];
  ccvs?: CCVDocument[];
  recoveryVouchers?: RecoveryVoucher[];
  partyLedgerNotes?: PartyLedgerNote[];
  bookerOrders?: BookerOrder[];
  salarySlips?: MRSalarySlip[];
}): SalesmanMigrationReport {
  const salesmenByNorm = new Map<string, SalesmanDocument>();
  const salesmenByLegacyRepId = new Map<string, SalesmanDocument>();
  for (const s of input.salesmen) {
    salesmenByNorm.set(normalizePersonName(s.name), s);
    if (s.legacyRepId) salesmenByLegacyRepId.set(s.legacyRepId, s);
  }

  const counts = new Map<
    string,
    {
      displayName: string;
      totalCount: number;
      sources: Map<string, number>;
      sawSalesman: boolean;
      sawBooker: boolean;
      legacyRep?: SalesRep;
    }
  >();

  let totalLegacyRecords = 0;

  const recordName = (
    rawName: string | undefined | null,
    source: string,
    roleHint: 'Salesman' | 'Booker' | 'Both',
    legacyRep?: SalesRep
  ) => {
    const clean = (rawName || '').trim();
    if (!clean) return;
    const norm = normalizePersonName(clean);
    if (!norm || norm === 'unassigned' || norm === '-' || norm === 'n/a') return;
    totalLegacyRecords += 1;
    let bucket = counts.get(norm);
    if (!bucket) {
      bucket = {
        displayName: clean,
        totalCount: 0,
        sources: new Map<string, number>(),
        sawSalesman: false,
        sawBooker: false,
      };
      counts.set(norm, bucket);
    }
    bucket.totalCount += 1;
    bucket.sources.set(source, (bucket.sources.get(source) || 0) + 1);
    if (roleHint === 'Salesman' || roleHint === 'Both') bucket.sawSalesman = true;
    if (roleHint === 'Booker' || roleHint === 'Both') bucket.sawBooker = true;
    if (legacyRep && !bucket.legacyRep) bucket.legacyRep = legacyRep;
  };

  const unlinkedSalesReps: SalesRep[] = [];
  for (const rep of input.salesReps || []) {
    const linked =
      salesmenByLegacyRepId.has(rep.id) ||
      salesmenByNorm.has(normalizePersonName(rep.repName));
    if (!linked) unlinkedSalesReps.push(rep);
    recordName(rep.repName, 'MR Roster', 'Both', rep);
  }

  for (const inv of input.invoices || []) {
    if (inv.salesmanName) recordName(inv.salesmanName, 'Invoices (Salesman)', 'Salesman');
    if (inv.bookerName) recordName(inv.bookerName, 'Invoices (Booker)', 'Booker');
  }
  for (const row of input.distributionSales || []) {
    recordName(row.bookerName, 'Distribution Sales', 'Both');
  }
  for (const ccv of input.ccvs || []) {
    recordName(ccv.salesmanName, 'CCV', 'Salesman');
  }
  for (const rv of input.recoveryVouchers || []) {
    recordName(rv.salesmanName, 'Recovery Vouchers', 'Salesman');
  }
  for (const note of input.partyLedgerNotes || []) {
    recordName(note.salesmanName, 'Party Ledger Notes', 'Salesman');
  }
  for (const bo of input.bookerOrders || []) {
    recordName(bo.bookerName, 'Booker Orders', 'Booker');
  }
  for (const slip of input.salarySlips || []) {
    recordName(slip.repName, 'Salary Slips', 'Both');
  }

  const matched: MigrationMatchedEntry[] = [];
  const unmatched: MigrationUnmatchedName[] = [];

  for (const [norm, bucket] of counts.entries()) {
    const existing =
      (bucket.legacyRep && salesmenByLegacyRepId.get(bucket.legacyRep.id)) ||
      salesmenByNorm.get(norm);
    if (existing) {
      matched.push({
        name: bucket.displayName,
        salesmanId: existing.id,
        salesmanCode: existing.salesmanCode,
        salesmanName: existing.name,
        totalCount: bucket.totalCount,
      });
    } else {
      const suggestedType: SalesmanType =
        bucket.sawSalesman && bucket.sawBooker
          ? 'Both'
          : bucket.sawBooker
            ? 'Booker'
            : 'Salesman';
      unmatched.push({
        name: bucket.displayName,
        normalized: norm,
        totalCount: bucket.totalCount,
        suggestedType,
        sources: Array.from(bucket.sources.entries()).map(([source, count]) => ({ source, count })),
        legacyRep: bucket.legacyRep,
      });
    }
  }

  matched.sort((a, b) => b.totalCount - a.totalCount || a.salesmanCode.localeCompare(b.salesmanCode));
  unmatched.sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name));

  return {
    matched,
    unmatched,
    unlinkedSalesReps,
    totalLegacyRecords,
  };
}
