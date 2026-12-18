import { useMemo, useState } from 'react';
import {
  CheckSquare,
  Download,
  Eye,
  FileText,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import {
  Customer,
  DistributionSale,
  Investment,
  InvestmentReferenceType,
  InvestmentStatus,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  findPartyInDirectory,
  matchesPartyFilter,
  resolveDistributionSaleParties,
} from '../../lib/dualAccount';
import {
  ActorContext,
  createInvestment,
  deleteInvestment,
  updateInvestment,
} from '../../lib/erpService';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from '../../lib/itemGroups';

interface InvestmentsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  itemRates?: ItemNetRate[];
  customers?: Customer[];
  sales: DistributionSale[];
  investments: Investment[];
  onReload: () => Promise<void>;
}

export function InvestmentsView({
  role,
  actor,
  companyName,
  companies,
  settings,
  itemRates = [],
  customers = [],
  sales,
  investments,
  onReload,
}: InvestmentsViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canManage = rbac.canManageInvestments(role);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters for reporting
  const [monthScope, setMonthScope] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dateScopeMode, setDateScopeMode] = useState<'all_dates' | 'since_investment'>('all_dates');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [reportSearch, setReportSearch] = useState('');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  const availableGroupOptions = useMemo(() => {
    if (companyFilter === 'ALL') return groupLookup.allGroupKeys;
    return groupLookup.allGroupKeys.filter((gk) => {
      const dec = decodeGroupKey(gk);
      return dec ? dec.company === companyFilter : false;
    });
  }, [groupLookup.allGroupKeys, companyFilter]);

  const isCustomDateRange = Boolean(fromDate || toDate);
  const activePeriodLabel = isCustomDateRange
    ? `${fromDate || 'Start'} to ${toDate || 'Latest'}`
    : monthScope;

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, sales),
    [customers, sales]
  );

  // Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [referenceType, setReferenceType] = useState<InvestmentReferenceType>('Doctor');
  const [referenceName, setReferenceName] = useState('');
  const [selectedCompanies, setSelectedCompanies] = useState<string[]>(['LISKO', 'STERIES']);
  const [investedAmount, setInvestedAmount] = useState('100000');
  const [commissionPct, setCommissionPct] = useState('');
  const [targetAmount, setTargetAmount] = useState('300000');
  const [investmentDate, setInvestmentDate] = useState(new Date().toISOString().slice(0, 10));
  const [periodLabel, setPeriodLabel] = useState('2026');
  const [status, setStatus] = useState<InvestmentStatus>('active');
  const [deductCashBook, setDeductCashBook] = useState(true);
  const [notes, setNotes] = useState('');

  // Multi-selection attribution rules
  const [selectedCustCodes, setSelectedCustCodes] = useState<string[]>([]);
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);
  const [allItems, setAllItems] = useState(true);
  const [selectedProdCodes, setSelectedProdCodes] = useState<string[]>([]);

  const [pharmacySearch, setPharmacySearch] = useState('');
  const [areaSearch, setAreaSearch] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [saving, setSaving] = useState(false);

  useUnsavedWorkGuard(
    'investments_view',
    'Doctor / Pharmacy Investment Form',
    Boolean(editingId || referenceName.trim() || notes.trim())
  );

  const months = useMemo(
    () => Array.from(new Set(sales.map((s) => s.monthKey).filter(Boolean))).sort(),
    [sales]
  );

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    sales.forEach((s) => {
      if (s.company) set.add(s.company.toUpperCase());
    });
    return Array.from(set);
  }, [companies, sales]);

  const pharmacyDirectory = useMemo(() => {
    const map = new Map<string, { custCode: string; custName: string; area: string }>();
    sales.forEach((s) => {
      if (!map.has(s.custCode)) {
        map.set(s.custCode, {
          custCode: s.custCode,
          custName: s.custName,
          area: [s.custAdd1, s.custAdd2].filter(Boolean).join(', '),
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.custName.localeCompare(b.custName));
  }, [sales]);

  const areaDirectory = useMemo(() => {
    const counts = new Map<string, number>();
    sales.forEach((s) => {
      [s.custAdd1, s.custAdd2].forEach((raw) => {
        const clean = (raw || '').trim();
        if (clean && clean !== '—') {
          counts.set(clean, (counts.get(clean) || 0) + s.netValue);
        }
      });
    });
    return Array.from(counts.entries())
      .map(([area, salesTotal]) => ({ area, salesTotal }))
      .sort((a, b) => a.area.localeCompare(b.area));
  }, [sales]);

  const itemDirectory = useMemo(() => {
    const map = new Map<string, { prodCode: string; prodName: string; companies: Set<string> }>();
    sales.forEach((s) => {
      const prev = map.get(s.prodCode) || {
        prodCode: s.prodCode,
        prodName: s.prodName,
        companies: new Set<string>(),
      };
      if (s.company) prev.companies.add(s.company.toUpperCase());
      map.set(s.prodCode, prev);
    });
    return Array.from(map.values())
      .map((i) => ({ ...i, companyLabel: Array.from(i.companies).join(', ') || 'LISKO' }))
      .sort((a, b) => a.prodName.localeCompare(b.prodName));
  }, [sales]);

  const filteredPharmacies = useMemo(() => {
    const q = pharmacySearch.trim().toLowerCase();
    if (!q) return pharmacyDirectory;
    return pharmacyDirectory.filter((p) =>
      `${p.custName} ${p.custCode} ${p.area}`.toLowerCase().includes(q)
    );
  }, [pharmacyDirectory, pharmacySearch]);

  const filteredAreas = useMemo(() => {
    const q = areaSearch.trim().toLowerCase();
    if (!q) return areaDirectory;
    return areaDirectory.filter((a) => a.area.toLowerCase().includes(q));
  }, [areaDirectory, areaSearch]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return itemDirectory;
    return itemDirectory.filter((i) =>
      `${i.prodName} ${i.prodCode} ${i.companyLabel}`.toLowerCase().includes(q)
    );
  }, [itemDirectory, itemSearch]);

  // Match sales rows for each investment
  const getMatchedSales = (inv: Investment): DistributionSale[] => {
    const comps = (inv.companies || []).map((c) => c.toUpperCase());
    const custSet = new Set(inv.selectedCustCodes || []);
    const areaSet = new Set((inv.selectedAreas || []).map((a) => a.trim().toUpperCase()));
    const prodSet = new Set(inv.selectedProdCodes || []);

    return sales.filter((s) => {
      const d = s.isoDate || s.date || '';
      if (isCustomDateRange) {
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
      } else if (monthScope !== 'ALL' && s.monthKey !== monthScope) {
        return false;
      }
      if (dateScopeMode === 'since_investment' && inv.investmentDate && s.isoDate) {
        if (s.isoDate < inv.investmentDate) return false;
      }
      if (!doesSaleMatchGroupFilter(s, groupFilter, groupLookup)) return false;

      // 1. Company filter
      const rowComp = (s.company || 'LISKO').toUpperCase();
      if (comps.length > 0 && !comps.includes(rowComp)) return false;

      // 2. Pharmacy OR Area match (at least one must be configured and match)
      const matchesCust = custSet.has(s.custCode);
      const matchesArea =
        areaSet.has((s.custAdd1 || '').trim().toUpperCase()) ||
        areaSet.has((s.custAdd2 || '').trim().toUpperCase());
      if (custSet.size === 0 && areaSet.size === 0) return false;
      if (!matchesCust && !matchesArea) return false;

      // 3. Item scope
      if (!inv.allItems) {
        if (prodSet.size === 0 || !prodSet.has(s.prodCode)) return false;
      }

      return true;
    });
  };

  const enrichedInvestments = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());

    return investments
      .map((inv) => {
        const matched = getMatchedSales(inv);
        const attributedSales = matched.reduce((sum, r) => sum + r.netValue, 0);
        const attributedUnits = matched.reduce((sum, r) => sum + r.unit + r.bonus, 0);
        const pct = inv.targetAmount > 0 ? (attributedSales / inv.targetAmount) * 100 : 0;
        const roi = inv.investedAmount > 0 ? attributedSales / inv.investedAmount : 0;

        // Pharmacy-wise & Item-wise breakdown
        const byPharmacy = new Map<
          string,
          {
            custCode: string;
            custName: string;
            area: string;
            netValue: number;
            packs: number;
            isFake: boolean;
            settlementName: string;
          }
        >();
        const byItem = new Map<
          string,
          { prodCode: string; prodName: string; company: string; itemGroup: string; netValue: number; units: number; bonus: number }
        >();
        const byGroup = new Map<
          string,
          { groupKey: string; company: string; itemGroup: string; items: Set<string>; netValue: number; units: number; bonus: number }
        >();

        matched.forEach((s) => {
          const resolved = resolveDistributionSaleParties(s, unifiedParties);
          const pEntry = byPharmacy.get(s.custCode) || {
            custCode: s.custCode,
            custName: s.custName,
            area: s.custAdd1,
            netValue: 0,
            packs: 0,
            isFake: resolved.isFake,
            settlementName: resolved.settlementName,
          };
          pEntry.netValue += s.netValue;
          pEntry.packs += s.unit + s.bonus;
          byPharmacy.set(s.custCode, pEntry);

          const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
          const grpName = resolvedGrp.itemGroup || 'Unassigned';

          const iEntry = byItem.get(s.prodCode) || {
            prodCode: s.prodCode,
            prodName: s.prodName,
            company: resolvedGrp.company,
            itemGroup: grpName,
            netValue: 0,
            units: 0,
            bonus: 0,
          };
          iEntry.netValue += s.netValue;
          iEntry.units += s.unit;
          iEntry.bonus += s.bonus;
          byItem.set(s.prodCode, iEntry);

          const gKey = `${resolvedGrp.company}::${grpName}`;
          const gEntry = byGroup.get(gKey) || {
            groupKey: gKey,
            company: resolvedGrp.company,
            itemGroup: grpName,
            items: new Set<string>(),
            netValue: 0,
            units: 0,
            bonus: 0,
          };
          if (s.prodCode) gEntry.items.add(s.prodCode);
          gEntry.netValue += s.netValue;
          gEntry.units += s.unit;
          gEntry.bonus += s.bonus;
          byGroup.set(gKey, gEntry);
        });

        const pctRate = Math.max(0, Number(inv.commissionPct) || 0);
        const profitCommissionLess = pctRate > 0 ? (attributedSales * pctRate) / 100 : 0;

        // Dual Account candidates linked to this investment (reference pharmacy or selected pharmacies)
        const refParty = findPartyInDirectory(unifiedParties, { name: inv.referenceName });
        const linkedCandidates = [
          ...(refParty
            ? [
                {
                  originalCode: refParty.custCode,
                  originalName: refParty.company,
                  settlementCode: refParty.settlementPartyCode || refParty.custCode,
                  settlementName: refParty.settlementPartyName || refParty.company,
                  accountOn: refParty.accountOn,
                },
              ]
            : [
                {
                  originalCode: '',
                  originalName: inv.referenceName,
                  settlementCode: '',
                  settlementName: inv.referenceName,
                  accountOn: 'normal' as const,
                },
              ]),
          ...(inv.selectedCustCodes || []).map((code) => {
            const r = resolveDistributionSaleParties({ custCode: code }, unifiedParties);
            return {
              originalCode: r.originalCode,
              originalName: r.originalName,
              settlementCode: r.settlementCode,
              settlementName: r.settlementName,
              accountOn: r.accountOn,
            };
          }),
        ];
        const fakeLinkedCount = linkedCandidates.filter((c) => c.accountOn === 'fake').length;

        const groupBreakdown = Array.from(byGroup.values())
          .map((g) => ({
            groupKey: g.groupKey,
            company: g.company,
            itemGroup: g.itemGroup,
            itemsCount: g.items.size,
            netValue: g.netValue,
            units: g.units,
            bonus: g.bonus,
          }))
          .sort((a, b) => b.netValue - a.netValue);
        const groupList =
          groupBreakdown
            .map((g) => g.itemGroup)
            .filter((g) => g && g !== 'Unassigned')
            .join(', ') || '—';

        return {
          ...inv,
          commissionPct: pctRate,
          profitCommissionLess,
          companyLabel: inv.companies.length > 0 ? inv.companies.join(' + ') : 'All Companies',
          groupList,
          attributedSales,
          attributedUnits,
          pct,
          roi,
          matchedCount: matched.length,
          fakeLinkedCount,
          linkedCandidates,
          pharmacyBreakdown: Array.from(byPharmacy.values()).sort((a, b) => b.netValue - a.netValue),
          itemBreakdown: Array.from(byItem.values()).sort((a, b) => b.netValue - a.netValue),
          groupBreakdown,
        };
      })
      .filter((inv) => {
        if (companyFilter !== 'ALL' && !inv.companies.map((c) => c.toUpperCase()).includes(companyFilter)) {
          return false;
        }
        if (hasDualFilter) {
          const anyCandidateMatches = inv.linkedCandidates.some((c) =>
            matchesPartyFilter(c, {
              accountOnFilter,
              originalQuery: originalPartyFilter,
              settlementQuery: settlementPartyFilter,
            })
          );
          if (!anyCandidateMatches) return false;
        }
        if (q) {
          const hay = `${inv.referenceName} ${inv.referenceType} ${inv.companyLabel} ${inv.groupList} ${inv.selectedAreas.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [
    investments,
    sales,
    monthScope,
    isCustomDateRange,
    fromDate,
    toDate,
    dateScopeMode,
    companyFilter,
    groupFilter,
    groupLookup,
    reportSearch,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    unifiedParties,
  ]);

  const summary = useMemo(() => {
    const totalInvested = enrichedInvestments.reduce((s, r) => s + r.investedAmount, 0);
    const totalTarget = enrichedInvestments.reduce((s, r) => s + r.targetAmount, 0);
    const totalAttributed = enrichedInvestments.reduce((s, r) => s + r.attributedSales, 0);
    const totalCommissionLess = enrichedInvestments.reduce((s, r) => s + r.profitCommissionLess, 0);
    const cashBookDeducted = enrichedInvestments
      .filter((r) => r.deductedFromCashBook)
      .reduce((s, r) => s + r.investedAmount, 0);
    const achievementPct = totalTarget > 0 ? (totalAttributed / totalTarget) * 100 : 0;
    return {
      totalInvested,
      totalTarget,
      totalAttributed,
      totalCommissionLess,
      cashBookDeducted,
      achievementPct,
    };
  }, [enrichedInvestments]);

  const inspectedRow = useMemo(
    () => enrichedInvestments.find((r) => r.id === inspectedId) || null,
    [enrichedInvestments, inspectedId]
  );

  const toggleInArray = (setter: React.Dispatch<React.SetStateAction<string[]>>, value: string) => {
    setter((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
  };

  const resetForm = () => {
    setEditingId(null);
    setReferenceType('Doctor');
    setReferenceName('');
    setSelectedCompanies(['LISKO', 'STERIES']);
    setInvestedAmount('100000');
    setCommissionPct('');
    setTargetAmount('300000');
    setInvestmentDate(new Date().toISOString().slice(0, 10));
    setPeriodLabel('2026');
    setStatus('active');
    setDeductCashBook(true);
    setNotes('');
    setSelectedCustCodes([]);
    setSelectedAreas([]);
    setAllItems(true);
    setSelectedProdCodes([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!referenceName.trim()) {
      setFeedback({ kind: 'error', text: 'Enter the Doctor or Pharmacy reference name.' });
      return;
    }
    if (selectedCustCodes.length === 0 && selectedAreas.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'Select at least one Pharmacy or Area so sales can be attributed to this investment.',
      });
      return;
    }
    if (!allItems && selectedProdCodes.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'Select at least one specific item or switch Item Scope to "All Items".',
      });
      return;
    }

    const cleanInvested = Math.max(0, Number(investedAmount) || 0);
    const rawPct = Number(commissionPct) || 0;
    const cleanPct = rawPct > 0 ? Math.min(100, Math.max(0, Number(rawPct.toFixed(2)))) : 0;
    const cleanTarget =
      cleanPct > 0 && cleanInvested > 0
        ? Math.round(cleanInvested / (cleanPct / 100))
        : Math.max(0, Number(targetAmount) || 0);
    const willDeductCash = cleanPct > 0 ? false : deductCashBook;

    setSaving(true);
    try {
      if (editingId) {
        await updateInvestment(actor, editingId, {
          referenceType,
          referenceName: referenceName.trim(),
          companies: selectedCompanies,
          investedAmount: cleanInvested,
          commissionPct: cleanPct,
          targetAmount: cleanTarget,
          investmentDate,
          periodLabel: periodLabel.trim() || '2026',
          selectedCustCodes,
          selectedAreas,
          allItems,
          selectedProdCodes: allItems ? [] : selectedProdCodes,
          status,
          notes: notes.trim(),
        });
        setFeedback({ kind: 'success', text: `Updated ${referenceType} investment for ${referenceName.trim()}.` });
      } else {
        await createInvestment(actor, {
          referenceType,
          referenceName: referenceName.trim(),
          companies: selectedCompanies,
          investedAmount: cleanInvested,
          commissionPct: cleanPct,
          targetAmount: cleanTarget,
          investmentDate,
          periodLabel: periodLabel.trim() || '2026',
          selectedCustCodes,
          selectedAreas,
          allItems,
          selectedProdCodes: allItems ? [] : selectedProdCodes,
          deductedFromCashBook: willDeductCash,
          notes: notes.trim(),
        });
        setFeedback({
          kind: 'success',
          text: `Saved ${referenceType} investment for ${referenceName.trim()}${
            cleanPct > 0
              ? ` (${cleanPct}% P&L Less mode — target ${formatMoney(cleanTarget, 'PKR')}, not deducted from Cash Book).`
              : willDeductCash
                ? ' and deducted from Cash Book.'
                : '.'
          }`,
        });
      }
      resetForm();
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save investment.' });
    } finally {
      setSaving(false);
    }
  };

  const handleStartEdit = (inv: Investment) => {
    setEditingId(inv.id);
    setReferenceType(inv.referenceType);
    setReferenceName(inv.referenceName);
    setSelectedCompanies(inv.companies || []);
    setInvestedAmount(String(inv.investedAmount));
    setCommissionPct(inv.commissionPct && inv.commissionPct > 0 ? String(inv.commissionPct) : '');
    setTargetAmount(String(inv.targetAmount));
    setInvestmentDate(inv.investmentDate || new Date().toISOString().slice(0, 10));
    setPeriodLabel(inv.periodLabel || '2026');
    setStatus(inv.status || 'active');
    setDeductCashBook(inv.deductedFromCashBook);
    setNotes(inv.notes || '');
    setSelectedCustCodes(inv.selectedCustCodes || []);
    setSelectedAreas(inv.selectedAreas || []);
    setAllItems(Boolean(inv.allItems));
    setSelectedProdCodes(inv.selectedProdCodes || []);
  };

  const handleConfirmDelete = async (inv: Investment) => {
    setFeedback(null);
    try {
      await deleteInvestment(actor, inv);
      setConfirmDeleteId(null);
      if (inspectedId === inv.id) setInspectedId(null);
      setFeedback({
        kind: 'success',
        text: `Deleted ${inv.referenceType} investment for ${inv.referenceName}${
          inv.cashBookEntryId ? ' and removed its Cash Book deduction' : ''
        }.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to delete investment.' });
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Type',
      'Doctor / Pharmacy Reference',
      'Companies',
      'Item Groups',
      'Date',
      'Pharmacies',
      'Areas',
      'Item Scope',
      'Invested (PKR)',
      '%',
      'Cash Book',
      'Target (PKR)',
      'Attributed Sales (PKR)',
      'P&L Less (PKR)',
      'Achievement %',
      'Status',
    ];
    const rows = enrichedInvestments.map((r) => [
      r.referenceType,
      r.referenceName,
      r.companyLabel,
      r.groupList,
      r.investmentDate,
      r.selectedCustCodes.length,
      r.selectedAreas.join(', ') || '—',
      r.allItems ? 'All Items' : `${r.selectedProdCodes.length} Items`,
      Math.round(r.investedAmount),
      r.commissionPct > 0 ? `${r.commissionPct}%` : '—',
      r.deductedFromCashBook ? 'Deducted' : 'No (P&L Only)',
      Math.round(r.targetAmount),
      Math.round(r.attributedSales),
      Math.round(r.profitCommissionLess),
      `${r.pct.toFixed(1)}%`,
      r.status,
    ]);
    const file = `doctor_investments_${new Date().toISOString().slice(0, 10)}`;
    const reportTitle = 'Doctor & Pharmacy Investment Attribution Report (PKR)';
    const grpNote = groupFilter === 'ALL' ? 'All Groups' : groupFilter.replace('::', ' / ');
    const subtitle = `Period: ${activePeriodLabel} · Group: ${grpNote} · Date Mode: ${
      dateScopeMode === 'all_dates' ? 'All Dates' : 'From Investment Date'
    }`;
    if (kind === 'excel') exportReportToExcel(file, 'Doctor Investments', headers, rows);
    else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, reportTitle, subtitle, headers, rows);
    } else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, rows),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Doctor &amp; Pharmacy Investments (Multi-Pharmacy · Area · Item Attribution)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Assign investments to a Doctor or Pharmacy, link multiple pharmacies, whole areas (e.g. HANGU, KOHAT), or specific items, and auto-deduct from Cash Book.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={companyFilter}
            onChange={(e) => {
              setCompanyFilter(e.target.value);
              setGroupFilter('ALL');
            }}
            aria-label="Filter by company"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
          >
            <option value="ALL">All Companies</option>
            {availableCompanies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            aria-label="Filter by item group"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
          >
            <option value="ALL">All Item Groups</option>
            {availableGroupOptions.map((gk) => {
              const dec = decodeGroupKey(gk);
              return (
                <option key={gk} value={gk}>
                  {dec ? `${dec.company}: ${dec.groupName}` : gk}
                </option>
              );
            })}
            <option value="UNASSIGNED">Unassigned Group</option>
          </select>

          <select
            value={monthScope}
            onChange={(e) => setMonthScope(e.target.value)}
            disabled={isCustomDateRange}
            aria-label="Filter month scope"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 disabled:opacity-50"
          >
            <option value="ALL">All Months</option>
            {months.map((m) => (
              <option key={m} value={m}>
                Month: {m}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
            title="Custom From Date"
            className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
            title="Custom To Date"
            className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          {isCustomDateRange && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
            >
              Clear Dates
            </button>
          )}

          <select
            value={dateScopeMode}
            onChange={(e) => setDateScopeMode(e.target.value as 'all_dates' | 'since_investment')}
            aria-label="Sales attribution date rule"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
          >
            <option value="all_dates">All Uploaded Sales Dates</option>
            <option value="since_investment">Sales On/After Investment Date</option>
          </select>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Invested (Doctors &amp; Pharmacies)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(summary.totalInvested, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">{enrichedInvestments.length} investment records</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Cash Book vs P&amp;L % Less</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {formatMoney(summary.cashBookDeducted, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            P&amp;L % Less: {formatMoney(summary.totalCommissionLess, 'PKR')} (no Cash Book)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Attributed Sales (Auto-Matched)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-green-700 tabular-nums">
            {formatMoney(summary.totalAttributed, 'PKR')}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Target Commitment: {formatMoney(summary.totalTarget, 'PKR')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Portfolio Target Achievement</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {summary.achievementPct.toFixed(1)}%
          </div>
          <div className="mt-2 text-xs text-slate-500">
            ROI Multiple: {summary.totalInvested > 0 ? (summary.totalAttributed / summary.totalInvested).toFixed(2) : '0.00'}x
          </div>
        </div>
      </section>

      {/* Builder Form */}
      {canManage && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 mb-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Stethoscope className="w-4 h-4 text-slate-700" />
                <span>
                  {editingId
                    ? 'Edit Doctor / Pharmacy Investment Rules'
                    : 'New Doctor / Pharmacy Investment & Sales Attribution'}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Step 1: Enter Doctor or Pharmacy Reference &amp; Amount · Step 2: Select Companies, Multiple Pharmacies, Areas &amp; Specific Items
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Step 1: Reference & Financials */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference Type</label>
                <select
                  value={referenceType}
                  onChange={(e) => setReferenceType(e.target.value as InvestmentReferenceType)}
                  className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
                >
                  <option value="Doctor">Doctor</option>
                  <option value="Pharmacy">Pharmacy</option>
                </select>
              </div>

              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {referenceType} Name (Top Reference)
                </label>
                <input
                  type="text"
                  required
                  value={referenceName}
                  onChange={(e) => setReferenceName(e.target.value)}
                  placeholder={referenceType === 'Doctor' ? 'e.g. Dr. Kamran Khan (ENT)' : 'e.g. Al-Shifa Pharmacy'}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment / Invested</label>
                <input
                  type="number"
                  min="0"
                  step="100"
                  required
                  value={investedAmount}
                  onChange={(e) => {
                    const val = e.target.value;
                    setInvestedAmount(val);
                    const inv = Math.max(0, Number(val) || 0);
                    const pct = Number(commissionPct) || 0;
                    if (pct > 0 && pct <= 100 && inv > 0) {
                      setTargetAmount(String(Math.round(inv / (pct / 100))));
                    }
                  }}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dr % (P&amp;L Less)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={commissionPct}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCommissionPct(val);
                    const pct = Number(val) || 0;
                    const inv = Math.max(0, Number(investedAmount) || 0);
                    if (pct > 0 && pct <= 100) {
                      if (inv > 0) {
                        setTargetAmount(String(Math.round(inv / (pct / 100))));
                      }
                      setDeductCashBook(false);
                    }
                  }}
                  placeholder="e.g. 25"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sales Target {Number(commissionPct) > 0 ? '(Auto)' : '(PKR)'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="100"
                  required
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Investment Date</label>
                <input
                  type="date"
                  required
                  value={investmentDate}
                  onChange={(e) => setInvestmentDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Companies & Options Row */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-5">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Principal Companies Included (Multi-Select)
                </label>
                <div className="flex flex-wrap gap-2">
                  {availableCompanies.map((comp) => {
                    const active = selectedCompanies.includes(comp);
                    return (
                      <button
                        key={comp}
                        type="button"
                        onClick={() => toggleInArray(setSelectedCompanies, comp)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {comp}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Period Label</label>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="2026"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              {editingId ? (
                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as InvestmentStatus)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="active">Active</option>
                    <option value="completed">Completed</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              ) : (
                <div className="lg:col-span-3 pt-4">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Number(commissionPct) > 0 ? false : deductCashBook}
                      disabled={Number(commissionPct) > 0}
                      onChange={(e) => setDeductCashBook(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900 focus:ring-blue-600 disabled:opacity-50"
                    />
                    <span>
                      {Number(commissionPct) > 0
                        ? 'P&L % Mode Only (No Cash Book Entry)'
                        : 'Deduct invested PKR from Cash Book'}
                    </span>
                  </label>
                </div>
              )}

              <div className={editingId ? 'lg:col-span-3' : 'lg:col-span-2'}>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional remark"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Step 2: 3-Column Multi-Select Attribution (Pharmacies | Areas | Items) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-4 border-t border-slate-200">
              {/* Column A: Multiple Pharmacies */}
              <div className="flex flex-col space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-900">
                    1. Pharmacies Selection ({selectedCustCodes.length} selected)
                  </label>
                  {selectedCustCodes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCustCodes([])}
                      className="text-[11px] text-red-700 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pharmacySearch}
                    onChange={(e) => setPharmacySearch(e.target.value)}
                    placeholder="Search pharmacy or area..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div className="h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/40">
                  {filteredPharmacies.length === 0 ? (
                    <div className="p-4 text-xs text-slate-400 text-center">
                      Upload a sales file first to list pharmacies.
                    </div>
                  ) : (
                    filteredPharmacies.map((p) => {
                      const checked = selectedCustCodes.includes(p.custCode);
                      return (
                        <label
                          key={p.custCode}
                          className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-slate-100/70 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleInArray(setSelectedCustCodes, p.custCode)}
                            className="mt-0.5 rounded border-slate-300"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 truncate">{p.custName}</div>
                            <div className="font-mono text-[11px] text-slate-500 truncate">
                              {p.custCode} · {p.area || '—'}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Column B: Multiple Areas (Whole Area Sales) */}
              <div className="flex flex-col space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-600" />
                    <span>2. Whole Area Selection ({selectedAreas.length} selected)</span>
                  </label>
                  {selectedAreas.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedAreas([])}
                      className="text-[11px] text-red-700 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={areaSearch}
                    onChange={(e) => setAreaSearch(e.target.value)}
                    placeholder="e.g. HANGU, KOHAT..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div className="h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/40">
                  {filteredAreas.length === 0 ? (
                    <div className="p-4 text-xs text-slate-400 text-center">
                      No areas available yet.
                    </div>
                  ) : (
                    filteredAreas.map((a) => {
                      const checked = selectedAreas.includes(a.area);
                      return (
                        <label
                          key={a.area}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-100/70 cursor-pointer"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleInArray(setSelectedAreas, a.area)}
                              className="rounded border-slate-300"
                            />
                            <span className="font-medium text-slate-800 truncate">{a.area}</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                            {formatMoney(a.salesTotal, 'PKR')}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Column C: Specific Items vs All Items */}
              <div className="flex flex-col space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <CheckSquare className="w-3.5 h-3.5 text-slate-600" />
                    <span>
                      3. Items Scope ({allItems ? 'All Items' : `${selectedProdCodes.length} selected`})
                    </span>
                  </label>
                  <div className="flex items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setAllItems(true)}
                      className={`px-2 py-0.5 rounded border ${
                        allItems
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      All Items
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllItems(false)}
                      className={`px-2 py-0.5 rounded border ${
                        !allItems
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      Pick Items
                    </button>
                  </div>
                </div>

                {allItems ? (
                  <div className="h-[212px] border border-dashed border-slate-300 rounded-lg bg-slate-50 flex items-center justify-center p-4 text-center">
                    <div className="text-xs text-slate-600">
                      <div className="font-medium text-slate-800 mb-1">All Items Included</div>
                      Every product sold to the chosen Pharmacies or Areas will count toward this {referenceType}. Switch to <strong className="text-slate-900">Pick Items</strong> to split items between multiple Doctors.
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={itemSearch}
                        onChange={(e) => setItemSearch(e.target.value)}
                        placeholder="Search items (e.g. 2 items for Dr. A)..."
                        className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                    </div>
                    <div className="h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/40">
                      {filteredItems.map((i) => {
                        const checked = selectedProdCodes.includes(i.prodCode);
                        return (
                          <label
                            key={i.prodCode}
                            className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-slate-100/70 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleInArray(setSelectedProdCodes, i.prodCode)}
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800 truncate">{i.prodName}</div>
                              <div className="font-mono text-[11px] text-slate-500 truncate">
                                {i.prodCode} · {i.companyLabel}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {saving
                    ? 'Saving...'
                    : editingId
                      ? 'Update Investment Rules'
                      : Number(commissionPct) > 0
                        ? 'Save % Target (P&L Less Only)'
                        : 'Save Investment & Deduct Cash Book'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Doctor & Pharmacy Investment Report Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                placeholder="Search Doctor, Pharmacy, Company, or Area..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleExport('excel')}
                disabled={enrichedInvestments.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel Report</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={enrichedInvestments.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF Report</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('whatsapp')}
                disabled={enrichedInvestments.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={accountOnFilter}
              onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
              aria-label="Filter by Account On"
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">Account On: All Parties</option>
              <option value="normal">Normal Account Only</option>
              <option value="fake">Fake (Dual Account) Linked</option>
            </select>
            <input
              type="text"
              value={originalPartyFilter}
              onChange={(e) => setOriginalPartyFilter(e.target.value)}
              placeholder="Filter Original Party..."
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              value={settlementPartyFilter}
              onChange={(e) => setSettlementPartyFilter(e.target.value)}
              placeholder="Filter Settlement Party..."
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {enrichedInvestments.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No Doctor or Pharmacy investments recorded yet. Create one above to track multi-pharmacy, area, and item sales attribution.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Reference (Doctor / Pharmacy)</th>
                  <th className="py-3 px-4 font-medium">Companies</th>
                  <th className="py-3 px-4 font-medium">Attribution Scope</th>
                  <th className="py-3 px-4 font-medium text-right">Invested (PKR)</th>
                  <th className="py-3 px-4 font-medium text-right">% / P&amp;L Less</th>
                  <th className="py-3 px-4 font-medium text-right">Target (PKR)</th>
                  <th className="py-3 px-4 font-medium text-right">Attributed Sales</th>
                  <th className="py-3 px-4 font-medium">Recovery %</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {enrichedInvestments.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">
                        <span className="text-xs font-mono text-blue-700 mr-1.5">[{row.referenceType}]</span>
                        {row.referenceName}
                      </div>
                      <div className="font-mono text-xs text-slate-500">
                        {row.investmentDate} · {row.periodLabel} · {row.status}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">
                      <div>{row.companyLabel}</div>
                      {row.groupList !== '—' && (
                        <div className="text-[11px] font-sans text-teal-800 mt-0.5">{row.groupList}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>
                        {row.selectedCustCodes.length} pharmacies · {row.selectedAreas.length > 0 ? row.selectedAreas.join(', ') : 'No whole area'}
                      </div>
                      <div className="text-slate-400">
                        {row.allItems ? 'All Items' : `${row.selectedProdCodes.length} specific items`}
                        {row.fakeLinkedCount > 0 && (
                          <span className="ml-1.5 font-medium text-amber-800">
                            · {row.fakeLinkedCount} Fake Dual Account(s)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      <div className="font-semibold text-slate-900">{formatMoney(row.investedAmount, 'PKR')}</div>
                      <div className="text-[11px] text-slate-400">
                        {row.deductedFromCashBook ? 'Cash Book Less' : 'P&L Only (No Cash Book)'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {row.commissionPct > 0 ? (
                        <div>
                          <div className="font-semibold text-amber-700">{row.commissionPct}%</div>
                          <div className="text-[11px] text-red-700">
                            Less: {formatMoney(row.profitCommissionLess, 'PKR')}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {formatMoney(row.targetAmount, 'PKR')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-green-700 tabular-nums">
                      {formatMoney(row.attributedSales, 'PKR')}
                      <div className="text-[11px] text-slate-400 font-normal">
                        {row.attributedUnits.toLocaleString()} packs · {row.roi.toFixed(2)}x ROI
                      </div>
                    </td>
                    <td className="py-3 px-4 min-w-[120px]">
                      <div className="font-mono text-xs font-semibold text-slate-800 tabular-nums mb-1">
                        {row.pct.toFixed(1)}%
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-sm overflow-hidden">
                        <div
                          className={`h-full rounded-sm ${
                            row.pct >= 100 ? 'bg-green-600' : row.pct >= 50 ? 'bg-blue-600' : 'bg-amber-600'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(2, Math.round(row.pct)))}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setInspectedId(inspectedId === row.id ? null : row.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{inspectedId === row.id ? 'Hide' : 'Breakdown'}</span>
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEdit(row)}
                              className="text-xs font-medium text-blue-700 hover:text-blue-900"
                            >
                              Edit
                            </button>
                            {confirmDeleteId === row.id ? (
                              <button
                                type="button"
                                onClick={() => handleConfirmDelete(row)}
                                className="px-2 py-0.5 text-xs font-medium bg-red-600 text-white rounded"
                              >
                                Confirm
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(row.id)}
                                aria-label={`Delete investment for ${row.referenceName}`}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Expandable Sales Breakdown for Inspected Doctor / Pharmacy */}
      {inspectedRow && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Matched Sales Breakdown: [{inspectedRow.referenceType}] {inspectedRow.referenceName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {inspectedRow.matchedCount} matched invoice lines totaling {formatMoney(inspectedRow.attributedSales, 'PKR')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInspectedId(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              Close Breakdown
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h4 className="text-xs font-semibold text-slate-700 mb-2">
                Pharmacy-Wise Contribution ({inspectedRow.pharmacyBreakdown.length})
              </h4>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-3 font-medium">Pharmacy / Area</th>
                      <th className="py-2 px-3 font-medium text-right">Packs</th>
                      <th className="py-2 px-3 font-medium text-right">Net Sales (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {inspectedRow.pharmacyBreakdown.map((p) => (
                      <tr key={p.custCode}>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">{p.custName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{p.custCode} · {p.area}</div>
                          {p.isFake && (
                            <div className="text-[11px] font-medium text-amber-800">
                              [Fake] Settlement: {p.settlementName}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{p.packs}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                          {formatMoney(p.netValue, 'PKR')}
                        </td>
                      </tr>
                    ))}
                    {inspectedRow.pharmacyBreakdown.length === 0 && (
                      <tr>
                        <td colSpan={3} className="py-6 text-center text-slate-400">
                          No sales rows matched current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-700 mb-2">
                Item &amp; Group-Wise Contribution ({inspectedRow.itemBreakdown.length} items · {inspectedRow.groupBreakdown.length} groups)
              </h4>
              {inspectedRow.groupBreakdown.length > 0 && (
                <div className="mb-3 border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-1.5 px-3 font-medium">Company / Item Group</th>
                        <th className="py-1.5 px-3 font-medium text-right">Units + Bonus</th>
                        <th className="py-1.5 px-3 font-medium text-right">Net Sales (PKR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {inspectedRow.groupBreakdown.map((g) => (
                        <tr key={g.groupKey} className="bg-slate-50/40">
                          <td className="py-1.5 px-3">
                            <span className="font-semibold text-slate-900">{g.itemGroup}</span>{' '}
                            <span className="font-mono text-[11px] text-slate-500">({g.company} · {g.itemsCount} items)</span>
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                            {g.units}+{g.bonus}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatMoney(g.netValue, 'PKR')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-3 font-medium">Item / Company / Group</th>
                      <th className="py-2 px-3 font-medium text-right">Units + Bonus</th>
                      <th className="py-2 px-3 font-medium text-right">Net Sales (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {inspectedRow.itemBreakdown.map((i) => (
                      <tr key={i.prodCode}>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">{i.prodName}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {i.prodCode} · {i.company} · Group: {i.itemGroup}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {i.units}+{i.bonus}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                          {formatMoney(i.netValue, 'PKR')}
                        </td>
                      </tr>
                    ))}
                    {inspectedRow.itemBreakdown.length === 0 && (
                      <tr>
                        <td colSpan={3} className="py-6 text-center text-slate-400">
                          No item rows matched current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
