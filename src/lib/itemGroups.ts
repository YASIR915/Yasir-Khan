import { DistributionSale, ItemNetRate, OrgSettings, SalesRep } from '../types/erp';

export const GROUP_KEY_SEP = '::';

export function cleanGroupName(raw?: string): string {
  return (raw || '').trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 60);
}

export function cleanCompanyName(raw?: string): string {
  return (raw || '').trim().toUpperCase().slice(0, 40);
}

export function encodeGroupKey(company: string, groupName: string): string {
  const c = cleanCompanyName(company);
  const g = cleanGroupName(groupName);
  if (!c || !g) return '';
  return `${c}${GROUP_KEY_SEP}${g}`;
}

export function decodeGroupKey(raw?: string): { company: string; groupName: string } | null {
  if (!raw) return null;
  const idx = raw.indexOf(GROUP_KEY_SEP);
  if (idx <= 0) {
    const g = cleanGroupName(raw);
    return g ? { company: '', groupName: g } : null;
  }
  const company = cleanCompanyName(raw.slice(0, idx));
  const groupName = cleanGroupName(raw.slice(idx + GROUP_KEY_SEP.length));
  if (!groupName) return null;
  return { company, groupName };
}

export function encodeItemGroupMapping(company: string, groupName: string, prodCode: string): string {
  const c = cleanCompanyName(company) || 'UNASSIGNED';
  const g = cleanGroupName(groupName);
  const p = (prodCode || '').trim().slice(0, 40);
  if (!g || !p) return '';
  return `${c}${GROUP_KEY_SEP}${g}${GROUP_KEY_SEP}${p}`;
}

export function decodeItemGroupMapping(
  raw?: string
): { company: string; groupName: string; prodCode: string } | null {
  if (!raw) return null;
  const parts = raw.split(GROUP_KEY_SEP);
  if (parts.length < 3) return null;
  const company = cleanCompanyName(parts[0]);
  const groupName = cleanGroupName(parts[1]);
  const prodCode = parts.slice(2).join(GROUP_KEY_SEP).trim();
  if (!groupName || !prodCode) return null;
  return { company, groupName, prodCode };
}

export interface ItemGroupLookup {
  groupsByCompany: Record<string, string[]>;
  allGroupKeys: string[];
  prodCodeToMeta: Map<string, { company: string; itemGroup: string; groupKey: string }>;
  groupKeyToProdCodes: Map<string, Set<string>>;
}

export function buildItemGroupLookup(
  itemRates: ItemNetRate[],
  settings?: Pick<OrgSettings, 'itemGroups' | 'itemGroupMappings' | 'principalCompanies'> | null
): ItemGroupLookup {
  const groupsSetByCompany = new Map<string, Set<string>>();
  const prodCodeToMeta = new Map<string, { company: string; itemGroup: string; groupKey: string }>();
  const groupKeyToProdCodes = new Map<string, Set<string>>();

  const ensureCompanyGroup = (companyRaw: string | undefined, groupRaw: string | undefined) => {
    const c = cleanCompanyName(companyRaw);
    const g = cleanGroupName(groupRaw);
    if (!c || !g) return;
    if (!groupsSetByCompany.has(c)) groupsSetByCompany.set(c, new Set<string>());
    groupsSetByCompany.get(c)!.add(g);
  };

  const linkProd = (prodCodeRaw: string, companyRaw: string | undefined, groupRaw: string | undefined) => {
    const prodCode = (prodCodeRaw || '').trim();
    const company = cleanCompanyName(companyRaw);
    const itemGroup = cleanGroupName(groupRaw);
    if (!prodCode || !itemGroup) return;
    ensureCompanyGroup(company, itemGroup);
    const groupKey = company ? encodeGroupKey(company, itemGroup) : itemGroup;
    prodCodeToMeta.set(prodCode, { company, itemGroup, groupKey });
    if (!groupKeyToProdCodes.has(groupKey)) groupKeyToProdCodes.set(groupKey, new Set<string>());
    groupKeyToProdCodes.get(groupKey)!.add(prodCode);
    // Also index by lowercase prodCode for case-insensitive lookup safety
    const lowerKey = prodCode.toLowerCase();
    if (!prodCodeToMeta.has(lowerKey)) {
      prodCodeToMeta.set(lowerKey, { company, itemGroup, groupKey });
    }
  };

  // 1. Seed configured groups from OrgSettings
  (settings?.itemGroups || []).forEach((entry) => {
    const decoded = decodeGroupKey(entry);
    if (decoded && decoded.company && decoded.groupName) {
      ensureCompanyGroup(decoded.company, decoded.groupName);
    }
  });

  // 2. Seed public item-group mappings from OrgSettings (readable by all roles including MRs)
  (settings?.itemGroupMappings || []).forEach((entry) => {
    const decoded = decodeItemGroupMapping(entry);
    if (decoded) {
      linkProd(decoded.prodCode, decoded.company, decoded.groupName);
    }
  });

  // 3. Overlay ItemNetRate records (authoritative for Manager/Admin)
  itemRates.forEach((rate) => {
    if (rate.itemGroup) {
      linkProd(rate.prodCode, rate.company, rate.itemGroup);
    }
  });

  const groupsByCompany: Record<string, string[]> = {};
  const allGroupKeys: string[] = [];
  Array.from(groupsSetByCompany.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([company, set]) => {
      const sorted = Array.from(set).sort((a, b) => a.localeCompare(b));
      groupsByCompany[company] = sorted;
      sorted.forEach((g) => allGroupKeys.push(encodeGroupKey(company, g)));
    });

  return {
    groupsByCompany,
    allGroupKeys,
    prodCodeToMeta,
    groupKeyToProdCodes,
  };
}

export function resolveItemGroup(
  prodCode: string,
  companyFallback: string | undefined,
  lookup: ItemGroupLookup
): { company: string; itemGroup: string; groupKey: string } {
  const cleanCode = (prodCode || '').trim();
  const meta =
    lookup.prodCodeToMeta.get(cleanCode) || lookup.prodCodeToMeta.get(cleanCode.toLowerCase());
  const company = meta?.company || cleanCompanyName(companyFallback) || 'UNASSIGNED';
  const itemGroup = meta?.itemGroup || '';
  const groupKey = itemGroup ? encodeGroupKey(company, itemGroup) : '';
  return { company, itemGroup, groupKey };
}

export interface RepItemScope {
  hasAssignedGroups: boolean;
  assignedGroupKeys: string[];
  assignedGroupNames: string[];
  restricted: boolean;
  allowedProdCodes: Set<string>;
}

export function getRepItemScope(
  rep: Pick<SalesRep, 'companies' | 'assignedGroups' | 'allItems' | 'selectedProdCodes'> | null | undefined,
  lookup: ItemGroupLookup
): RepItemScope {
  if (!rep) {
    return {
      hasAssignedGroups: false,
      assignedGroupKeys: [],
      assignedGroupNames: [],
      restricted: false,
      allowedProdCodes: new Set<string>(),
    };
  }

  const assignedGroups = (rep.assignedGroups || []).filter(Boolean);
  if (assignedGroups.length > 0) {
    const allowedProdCodes = new Set<string>();
    const assignedGroupNamesSet = new Set<string>();
    const repCompanies = new Set((rep.companies || []).map((c) => cleanCompanyName(c)).filter(Boolean));

    assignedGroups.forEach((gRaw) => {
      const decoded = decodeGroupKey(gRaw);
      if (!decoded) return;
      assignedGroupNamesSet.add(decoded.groupName);

      // Exact COMPANY::GROUP match
      if (decoded.company) {
        const key = encodeGroupKey(decoded.company, decoded.groupName);
        const set = lookup.groupKeyToProdCodes.get(key);
        set?.forEach((code) => allowedProdCodes.add(code));
      } else {
        // Legacy/plain group name match scoped to rep's companies
        lookup.prodCodeToMeta.forEach((meta, keyCode) => {
          if (
            meta.itemGroup === decoded.groupName &&
            (repCompanies.size === 0 || repCompanies.has(meta.company))
          ) {
            allowedProdCodes.add(keyCode);
          }
        });
      }
    });

    return {
      hasAssignedGroups: true,
      assignedGroupKeys: assignedGroups,
      assignedGroupNames: Array.from(assignedGroupNamesSet),
      restricted: true,
      allowedProdCodes,
    };
  }

  if (!rep.allItems) {
    return {
      hasAssignedGroups: false,
      assignedGroupKeys: [],
      assignedGroupNames: [],
      restricted: true,
      allowedProdCodes: new Set((rep.selectedProdCodes || []).map((c) => c.trim()).filter(Boolean)),
    };
  }

  return {
    hasAssignedGroups: false,
    assignedGroupKeys: [],
    assignedGroupNames: [],
    restricted: false,
    allowedProdCodes: new Set<string>(),
  };
}

export function doesItemMatchRepScope(
  prodCode: string,
  itemCompany: string | undefined,
  rep: Pick<SalesRep, 'companies' | 'assignedGroups' | 'allItems' | 'selectedProdCodes'> | null | undefined,
  lookup: ItemGroupLookup
): boolean {
  if (!rep) return true;
  const resolved = resolveItemGroup(prodCode, itemCompany, lookup);
  const repCompanies = new Set((rep.companies || []).map((c) => cleanCompanyName(c)).filter(Boolean));
  if (repCompanies.size > 0 && resolved.company && resolved.company !== 'UNASSIGNED' && !repCompanies.has(resolved.company)) {
    return false;
  }

  const scope = getRepItemScope(rep, lookup);
  if (!scope.restricted) return true;

  const cleanCode = (prodCode || '').trim();
  if (scope.allowedProdCodes.has(cleanCode) || scope.allowedProdCodes.has(cleanCode.toLowerCase())) {
    return true;
  }
  // Fallback direct group comparison in case prodCode wasn't in groupKeyToProdCodes map case-sensitively
  if (scope.hasAssignedGroups && resolved.groupKey) {
    return scope.assignedGroupKeys.some(
      (g) => g.toUpperCase() === resolved.groupKey.toUpperCase() || g.toUpperCase() === resolved.itemGroup.toUpperCase()
    );
  }
  return false;
}

export function doesSaleMatchGroupFilter(
  sale: Pick<DistributionSale, 'prodCode' | 'company'>,
  groupFilter: string,
  lookup: ItemGroupLookup
): boolean {
  if (!groupFilter || groupFilter === 'ALL') return true;
  const resolved = resolveItemGroup(sale.prodCode, sale.company, lookup);
  if (groupFilter === 'UNASSIGNED') {
    return !resolved.itemGroup;
  }
  const decoded = decodeGroupKey(groupFilter);
  if (!decoded) return true;
  if (decoded.company) {
    return resolved.company === decoded.company && resolved.itemGroup === decoded.groupName;
  }
  return resolved.itemGroup === decoded.groupName;
}

export function formatAssignedGroupsLabel(assignedGroups?: string[]): string {
  if (!assignedGroups || assignedGroups.length === 0) return 'All Groups';
  return assignedGroups
    .map((g) => {
      const dec = decodeGroupKey(g);
      return dec ? (dec.company ? `${dec.company}: ${dec.groupName}` : dec.groupName) : g;
    })
    .join(', ');
}
