import {
  AccountOnMode,
  CashBookEntry,
  Customer,
  DistributionSale,
  Invoice,
  PurchaseOrder,
  SalesRep,
  Vendor,
} from '../types/erp';

export const MED_REP_SETTLEMENT_TYPE = 'Med.Rep';

export type AccountOnSelectMode = 'normal' | 'fake' | 'med_rep';
export type AccountOnFilterMode = 'ALL' | 'normal' | 'fake' | 'med_rep';

export interface UnifiedParty {
  id: string;
  customerId?: string;
  custCode: string;
  name: string;
  company: string;
  address?: string;
  phone?: string;
  email?: string;
  ntn?: string;
  custType?: string;
  licenseNo?: string;
  licenseExpiry?: string;
  form9No?: string;
  form9Expiry?: string;
  accountOn: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  source: 'directory' | 'distribution';
  customerDoc?: Customer;
}

export function sanitizePartyDocId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
  return cleaned || `party_${Date.now().toString(36)}`;
}

export function makeDistributionPartyId(custCode: string, custName: string): string {
  return `party_${sanitizePartyDocId(custCode || custName)}`;
}

export function normalizeAccountOn(val?: string | null): AccountOnMode {
  return val === 'fake' ? 'fake' : 'normal';
}

export function isMedRepSettlement(
  obj?: { accountOn?: string | null; settlementPartyType?: string | null } | null
): boolean {
  if (!obj || obj.accountOn !== 'fake') return false;
  return String(obj.settlementPartyType || '').trim().toLowerCase() === 'med.rep';
}

export function getAccountOnSelectMode(
  obj?: { accountOn?: string | null; settlementPartyType?: string | null } | null
): AccountOnSelectMode {
  if (isMedRepSettlement(obj)) return 'med_rep';
  return obj?.accountOn === 'fake' ? 'fake' : 'normal';
}

export function getAccountOnDisplayLabel(
  obj?: { accountOn?: string | null; settlementPartyType?: string | null } | null
): 'Normal' | 'Fake Party' | 'Med.Rep' {
  if (isMedRepSettlement(obj)) return 'Med.Rep';
  return obj?.accountOn === 'fake' ? 'Fake Party' : 'Normal';
}

export function buildMedRepSettlementParties(
  salesReps: Array<Pick<SalesRep, 'id' | 'repCode' | 'repName' | 'phone' | 'areas' | 'status'>>
): UnifiedParty[] {
  const seen = new Set<string>();
  const out: UnifiedParty[] = [];
  const sorted = [...salesReps].sort(
    (a, b) => Number(b.status === 'active') - Number(a.status === 'active') || a.repName.localeCompare(b.repName)
  );
  for (const rep of sorted) {
    const cleanName = (rep.repName || '').trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: rep.id || `mr_${sanitizePartyDocId(rep.repCode || cleanName)}`,
      custCode: (rep.repCode || '').trim(),
      name: cleanName,
      company: cleanName,
      phone: rep.phone,
      address: (rep.areas || []).filter(Boolean).join(', ') || undefined,
      custType: MED_REP_SETTLEMENT_TYPE,
      accountOn: 'normal',
      source: 'directory',
    });
  }
  return out;
}

export function buildCustomMedRepParty(repName: string, repCode?: string): UnifiedParty {
  const cleanName = (repName || '').trim();
  const cleanCode = (repCode || '').trim();
  return {
    id: `mr_${sanitizePartyDocId(cleanCode || cleanName)}`,
    custCode: cleanCode || 'MR',
    name: cleanName,
    company: cleanName,
    custType: MED_REP_SETTLEMENT_TYPE,
    accountOn: 'normal',
    source: 'directory',
  };
}

export function buildUnifiedPartyList(
  customers: Customer[],
  distributionSales: DistributionSale[]
): UnifiedParty[] {
  const list: UnifiedParty[] = [];
  const byCode = new Map<string, UnifiedParty>();
  const byName = new Map<string, UnifiedParty>();
  const byId = new Map<string, UnifiedParty>();

  for (const c of customers) {
    const displayName = (c.company || c.name || c.custCode || 'Unnamed Party').trim();
    const code = (c.custCode || '').trim();
    const item: UnifiedParty = {
      id: c.id,
      customerId: c.id,
      custCode: code,
      name: (c.name || displayName).trim(),
      company: displayName,
      address: c.address,
      phone: c.phone,
      email: c.email,
      ntn: c.ntn,
      custType: c.custType,
      licenseNo: c.licenseNo,
      licenseExpiry: c.licenseExpiry,
      form9No: c.form9No,
      form9Expiry: c.form9Expiry,
      accountOn: normalizeAccountOn(c.accountOn),
      settlementPartyId: c.accountOn === 'fake' ? c.settlementPartyId : undefined,
      settlementPartyCode: c.accountOn === 'fake' ? c.settlementPartyCode : undefined,
      settlementPartyName: c.accountOn === 'fake' ? c.settlementPartyName : undefined,
      source: 'directory',
      customerDoc: c,
    };
    list.push(item);
    byId.set(item.id, item);
    if (code) byCode.set(code.toLowerCase(), item);
    byName.set(displayName.toLowerCase(), item);
    if (c.name) byName.set(c.name.trim().toLowerCase(), item);
  }

  for (const s of distributionSales) {
    const code = (s.custCode || '').trim();
    const name = (s.custName || '').trim();
    if (!code && !name) continue;

    const existing =
      (code ? byCode.get(code.toLowerCase()) : undefined) ||
      (name ? byName.get(name.toLowerCase()) : undefined);

    if (existing) {
      if (!existing.address && (s.custAdd1 || s.custAdd2)) {
        existing.address = [s.custAdd1, s.custAdd2].filter(Boolean).join(', ');
      }
      if (!existing.phone && s.custPhone) existing.phone = s.custPhone;
      if (!existing.licenseNo && s.custLicense) existing.licenseNo = s.custLicense;
      if (!existing.custType && s.custType) existing.custType = s.custType;
      continue;
    }

    const partyId = makeDistributionPartyId(code, name);
    if (byId.has(partyId)) continue;

    const created: UnifiedParty = {
      id: partyId,
      custCode: code,
      name: name || code,
      company: name || code,
      address: [s.custAdd1, s.custAdd2].filter(Boolean).join(', ') || undefined,
      phone: s.custPhone || undefined,
      custType: s.custType || 'Pharmacy',
      licenseNo: s.custLicense || undefined,
      accountOn: 'normal',
      source: 'distribution',
    };
    list.push(created);
    byId.set(created.id, created);
    if (code) byCode.set(code.toLowerCase(), created);
    if (name) byName.set(name.toLowerCase(), created);
  }

  return list.sort((a, b) => a.company.localeCompare(b.company));
}

export function findPartyInDirectory(
  parties: UnifiedParty[],
  lookup: { id?: string; custCode?: string; name?: string }
): UnifiedParty | undefined {
  if (lookup.id) {
    const hit = parties.find((p) => p.id === lookup.id || p.customerId === lookup.id);
    if (hit) return hit;
  }
  if (lookup.custCode?.trim()) {
    const codeLower = lookup.custCode.trim().toLowerCase();
    const hit = parties.find((p) => p.custCode.trim().toLowerCase() === codeLower);
    if (hit) return hit;
  }
  if (lookup.name?.trim()) {
    const nameLower = lookup.name.trim().toLowerCase();
    const hit = parties.find(
      (p) =>
        p.company.trim().toLowerCase() === nameLower ||
        p.name.trim().toLowerCase() === nameLower
    );
    if (hit) return hit;
  }
  return undefined;
}

export interface DualAccountSelection {
  accountOn: AccountOnMode;
  isFake: boolean;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  settlementParty?: UnifiedParty;
}

export function resolveDualAccountSelection(
  base: {
    accountOn?: AccountOnMode;
    settlementPartyId?: string;
    settlementPartyCode?: string;
    settlementPartyName?: string;
  } | null | undefined,
  allParties: UnifiedParty[],
  override?: {
    accountOn?: AccountOnMode;
    settlementPartyId?: string;
    settlementPartyCode?: string;
    settlementPartyName?: string;
  }
): DualAccountSelection {
  const accountOn = normalizeAccountOn(override?.accountOn ?? base?.accountOn);
  if (accountOn !== 'fake') {
    return {
      accountOn: 'normal',
      isFake: false,
    };
  }

  const targetId = override?.settlementPartyId ?? base?.settlementPartyId;
  const targetCode = override?.settlementPartyCode ?? base?.settlementPartyCode;
  const targetName = override?.settlementPartyName ?? base?.settlementPartyName;

  const matched = findPartyInDirectory(allParties, {
    id: targetId,
    custCode: targetCode,
    name: targetName,
  });

  return {
    accountOn: 'fake',
    isFake: true,
    settlementPartyId: matched?.id || targetId,
    settlementPartyCode: matched?.custCode ?? targetCode,
    settlementPartyName: matched?.company || targetName,
    settlementParty: matched,
  };
}

export interface ResolvedInvoiceParties {
  accountOn: AccountOnMode;
  isFake: boolean;
  isMedRep: boolean;
  accountModeLabel: 'Normal' | 'Fake Party' | 'Med.Rep';
  originalId: string;
  originalCode: string;
  originalName: string;
  settlementId: string;
  settlementCode: string;
  settlementName: string;
  printedCode: string;
  printedName: string;
  printedAddress: string;
  printedNtn: string;
  printedType: string;
  printedLicenseNo: string;
  printedLicenseExpiry: string;
  printedForm9No: string;
  printedForm9Expiry: string;
}

export function resolveInvoiceParties(
  inv: Partial<Invoice> & { customerName: string },
  allParties: UnifiedParty[] = []
): ResolvedInvoiceParties {
  const originalName = inv.customerName || 'Unknown Party';
  const originalCode = inv.partyCode || '';
  const originalId = inv.customerId || '';

  let accountOn: AccountOnMode = inv.accountOn ? normalizeAccountOn(inv.accountOn) : 'normal';
  let settId = inv.settlementPartyId || '';
  let settCode = inv.settlementPartyCode || '';
  let settName = inv.settlementPartyName || '';

  // Legacy invoices created before Dual Account metadata was stored inherit party config automatically
  if (!inv.accountOn && allParties.length > 0) {
    const originalParty = findPartyInDirectory(allParties, {
      id: originalId,
      custCode: originalCode,
      name: originalName,
    });
    if (originalParty && originalParty.accountOn === 'fake' && originalParty.settlementPartyName) {
      accountOn = 'fake';
      settId = originalParty.settlementPartyId || '';
      settCode = originalParty.settlementPartyCode || '';
      settName = originalParty.settlementPartyName || '';
    }
  }

  const isFake = accountOn === 'fake' && Boolean(settName);
  const isMedRep = isFake && isMedRepSettlement({ accountOn, settlementPartyType: inv.settlementPartyType });
  const settParty =
    isFake && !isMedRep && allParties.length > 0
      ? findPartyInDirectory(allParties, { id: settId, custCode: settCode, name: settName })
      : undefined;

  if (!isFake) {
    return {
      accountOn: 'normal',
      isFake: false,
      isMedRep: false,
      accountModeLabel: 'Normal',
      originalId,
      originalCode,
      originalName,
      settlementId: originalId,
      settlementCode: originalCode,
      settlementName: originalName,
      printedCode: originalCode,
      printedName: originalName,
      printedAddress: inv.partyAddress || '—',
      printedNtn: inv.partyNtn || '—',
      printedType: inv.partyType || 'Pharmacy',
      printedLicenseNo: inv.licenseNo || '—',
      printedLicenseExpiry: inv.licenseExpiry || '—',
      printedForm9No: inv.form9No || '—',
      printedForm9Expiry: inv.form9Expiry || '',
    };
  }

  return {
    accountOn: 'fake',
    isFake: true,
    isMedRep,
    accountModeLabel: isMedRep ? 'Med.Rep' : 'Fake Party',
    originalId,
    originalCode,
    originalName,
    settlementId: settId || settParty?.id || originalId,
    settlementCode: settCode || settParty?.custCode || '',
    settlementName: settName || settParty?.company || originalName,
    printedCode: settCode || settParty?.custCode || '',
    printedName: settName || settParty?.company || originalName,
    printedAddress: inv.settlementPartyAddress || settParty?.address || '—',
    printedNtn: inv.settlementPartyNtn || settParty?.ntn || '—',
    printedType: isMedRep
      ? inv.settlementPartyType || MED_REP_SETTLEMENT_TYPE
      : inv.settlementPartyType || settParty?.custType || inv.partyType || 'Pharmacy',
    printedLicenseNo: inv.settlementLicenseNo || settParty?.licenseNo || '—',
    printedLicenseExpiry: inv.settlementLicenseExpiry || settParty?.licenseExpiry || '—',
    printedForm9No: inv.settlementForm9No || settParty?.form9No || '—',
    printedForm9Expiry: inv.settlementForm9Expiry || settParty?.form9Expiry || '',
  };
}

export interface ResolvedPurchaseOrderParties {
  isConfigured: boolean;
  isFake: boolean;
  accountOn: AccountOnMode;
  originalVendorName: string;
  settlementPartyId: string;
  settlementPartyCode: string;
  settlementPartyName: string;
}

export function resolvePurchaseOrderParties(
  po: Partial<PurchaseOrder> & { vendorName: string },
  vendors: Vendor[] = []
): ResolvedPurchaseOrderParties {
  const vendor = po.vendorId ? vendors.find((v) => v.id === po.vendorId) : undefined;
  const accountOn = normalizeAccountOn(po.accountOn ?? vendor?.accountOn);
  const settName = po.settlementPartyName || (accountOn === 'fake' ? vendor?.settlementPartyName : undefined) || '';
  const settCode = po.settlementPartyCode || (accountOn === 'fake' ? vendor?.settlementPartyCode : undefined) || '';
  const settId = po.settlementPartyId || (accountOn === 'fake' ? vendor?.settlementPartyId : undefined) || '';
  const isFake = accountOn === 'fake' && Boolean(settName);

  return {
    isConfigured: isFake || po.accountOn !== undefined || vendor?.accountOn === 'fake',
    isFake,
    accountOn: isFake ? 'fake' : 'normal',
    originalVendorName: po.vendorName,
    settlementPartyId: isFake ? settId : po.vendorId || '',
    settlementPartyCode: isFake ? settCode : '',
    settlementPartyName: isFake ? settName : po.vendorName,
  };
}

export interface ResolvedCashBookParties {
  accountOn: AccountOnMode;
  isFake: boolean;
  originalPartyId: string;
  originalPartyCode: string;
  originalPartyName: string;
  settlementPartyId: string;
  settlementPartyCode: string;
  settlementPartyName: string;
}

export function resolveCashBookParties(
  entry: Partial<CashBookEntry> & { partyName: string },
  allParties: UnifiedParty[] = []
): ResolvedCashBookParties {
  if (entry.accountOn === 'fake' && (entry.settlementPartyName || entry.originalPartyName)) {
    return {
      accountOn: 'fake',
      isFake: true,
      originalPartyId: entry.originalPartyId || '',
      originalPartyCode: entry.originalPartyCode || '',
      originalPartyName: entry.originalPartyName || entry.partyName,
      settlementPartyId: entry.settlementPartyId || '',
      settlementPartyCode: entry.settlementPartyCode || '',
      settlementPartyName: entry.settlementPartyName || entry.partyName,
    };
  }

  // Also check if legacy CashBook entry without accountOn matches a Dual Account party
  if (!entry.accountOn && allParties.length > 0) {
    const matched = findPartyInDirectory(allParties, {
      id: entry.originalPartyId,
      custCode: entry.originalPartyCode,
      name: entry.originalPartyName || entry.partyName,
    });
    if (matched && matched.accountOn === 'fake' && matched.settlementPartyName) {
      return {
        accountOn: 'fake',
        isFake: true,
        originalPartyId: matched.id,
        originalPartyCode: matched.custCode,
        originalPartyName: matched.company,
        settlementPartyId: matched.settlementPartyId || '',
        settlementPartyCode: matched.settlementPartyCode || '',
        settlementPartyName: matched.settlementPartyName,
      };
    }
  }

  return {
    accountOn: 'normal',
    isFake: false,
    originalPartyId: entry.originalPartyId || '',
    originalPartyCode: entry.originalPartyCode || '',
    originalPartyName: entry.originalPartyName || entry.partyName,
    settlementPartyId: entry.settlementPartyId || entry.originalPartyId || '',
    settlementPartyCode: entry.settlementPartyCode || entry.originalPartyCode || '',
    settlementPartyName: entry.settlementPartyName || entry.partyName,
  };
}

export interface ResolvedDistributionParty {
  accountOn: AccountOnMode;
  isFake: boolean;
  originalCode: string;
  originalName: string;
  settlementId: string;
  settlementCode: string;
  settlementName: string;
}

export function resolveDistributionSaleParties(
  sale: { custCode?: string; custName?: string },
  allParties: UnifiedParty[]
): ResolvedDistributionParty {
  const matched = findPartyInDirectory(allParties, {
    custCode: sale.custCode,
    name: sale.custName,
  });
  const origCode = sale.custCode || matched?.custCode || '';
  const origName = sale.custName || matched?.company || 'Unknown Party';

  if (matched && matched.accountOn === 'fake' && matched.settlementPartyName) {
    return {
      accountOn: 'fake',
      isFake: true,
      originalCode: origCode,
      originalName: origName,
      settlementId: matched.settlementPartyId || '',
      settlementCode: matched.settlementPartyCode || '',
      settlementName: matched.settlementPartyName,
    };
  }

  return {
    accountOn: 'normal',
    isFake: false,
    originalCode: origCode,
    originalName: origName,
    settlementId: matched?.id || '',
    settlementCode: origCode,
    settlementName: origName,
  };
}

export function matchesPartyFilter(
  candidate: {
    originalCode?: string;
    originalName?: string;
    settlementCode?: string;
    settlementName?: string;
    settlementPartyType?: string;
    accountOn?: AccountOnMode;
  },
  filters: {
    accountOnFilter?: AccountOnFilterMode;
    originalQuery?: string;
    settlementQuery?: string;
  }
): boolean {
  if (filters.accountOnFilter && filters.accountOnFilter !== 'ALL') {
    const mode = candidate.accountOn || 'normal';
    const isMedRep = isMedRepSettlement({
      accountOn: mode,
      settlementPartyType: candidate.settlementPartyType,
    });
    if (filters.accountOnFilter === 'normal' && mode !== 'normal') return false;
    if (filters.accountOnFilter === 'med_rep' && !isMedRep) return false;
    if (filters.accountOnFilter === 'fake' && (mode !== 'fake' || isMedRep)) return false;
  }
  if (filters.originalQuery?.trim()) {
    const q = filters.originalQuery.trim().toLowerCase();
    const hay = `${candidate.originalCode || ''} ${candidate.originalName || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (filters.settlementQuery?.trim()) {
    const q = filters.settlementQuery.trim().toLowerCase();
    const hay = `${candidate.settlementCode || ''} ${candidate.settlementName || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
