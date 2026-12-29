import { useEffect, useMemo, useState } from 'react';
import { Calculator, Check, Download, FileText, Lock, MessageCircle, Search } from 'lucide-react';
import {
  Customer,
  DistributionSale,
  Investment,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { calcMarginPct, calcMrpFromTp, calcTpFromMrp, formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveDistributionSaleParties,
} from '../../lib/dualAccount';
import { ActorContext, saveItemNetRate } from '../../lib/erpService';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesItemMatchRepScope,
  doesSaleMatchGroupFilter,
  resolveItemGroup,
} from '../../lib/itemGroups';
import {
  computeAdjustedProfitWithDiscounts,
  flattenDiscountReportRows,
  summarizeDiscountClaims,
  type InvoiceDiscountPoolEntry,
} from '../../lib/discountPoolEngine';
import { fetchInvoiceDiscountAdjustments } from '../../lib/serverAuthClient';

type ProfitDimension = 'item' | 'group' | 'area' | 'mr' | 'company' | 'doctor';

interface ProfitViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  customers?: Customer[];
  sales: DistributionSale[];
  stockBatches: StockBatch[];
  itemRates: ItemNetRate[];
  investments?: Investment[];
  salesReps?: SalesRep[];
  onReload: () => Promise<void>;
}

interface DimensionAggregate {
  key: string;
  label: string;
  subLabel?: string;
  units: number;
  bonus: number;
  netSales: number;
  paidCost: number;
  bonusCost: number;
  ratedSales: number;
  doctorLess: number;
}

export function ProfitView({
  role,
  actor,
  companyName,
  companies,
  settings,
  customers = [],
  sales,
  stockBatches,
  itemRates,
  investments = [],
  salesReps = [],
  onReload,
}: ProfitViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canViewProfit = rbac.canViewProfit(role);
  const canEditRates = rbac.canEditNetRates(role);

  const [activeTab, setActiveTab] = useState<ProfitDimension>('item');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [selectedRepScopeId, setSelectedRepScopeId] = useState('');
  const [salesMonthScope, setSalesMonthScope] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [rateSearch, setRateSearch] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [discountPoolEntries, setDiscountPoolEntries] = useState<InvoiceDiscountPoolEntry[]>([]);

  useEffect(() => {
    let active = true;
    fetchInvoiceDiscountAdjustments()
      .then((entries) => {
        if (active) setDiscountPoolEntries(entries);
      })
      .catch(() => {
        // Offline cache already handled inside helper
      });
    return () => {
      active = false;
    };
  }, [sales.length]);

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  const activeRepScope = useMemo(
    () => salesReps.find((r) => r.id === selectedRepScopeId) || null,
    [salesReps, selectedRepScopeId]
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
    : salesMonthScope;

  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, sales),
    [customers, sales]
  );

  const [draftRates, setDraftRates] = useState<
    Record<string, { mrp: string; tpRate: string; netCostRate: string; supplier: string }>
  >({});
  const [savingProdCode, setSavingProdCode] = useState<string | null>(null);

  // Interactive 10+1 Bonus & MRP <-> TP Simulator
  const [simProdCode, setSimProdCode] = useState('');
  const [simPaidQty, setSimPaidQty] = useState('10');
  const [simBonusQty, setSimBonusQty] = useState('1');
  const [simMrp, setSimMrp] = useState('100');
  const [simTradePrice, setSimTradePrice] = useState('85');
  const [simNetCost, setSimNetCost] = useState('70');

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
    stockBatches.forEach((b) => {
      if (b.company) set.add(b.company.toUpperCase());
    });
    return Array.from(set);
  }, [companies, sales, stockBatches]);

  const scopedSales = useMemo(() => {
    const hasDualFilter =
      accountOnFilter !== 'ALL' ||
      Boolean(originalPartyFilter.trim()) ||
      Boolean(settlementPartyFilter.trim());
    const cache = new Map<string, ReturnType<typeof resolveDistributionSaleParties>>();

    return sales.filter((s) => {
      if (isCustomDateRange) {
        const d = s.isoDate || s.date || '';
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
      } else if (salesMonthScope !== 'ALL' && s.monthKey !== salesMonthScope) {
        return false;
      }
      if (companyFilter !== 'ALL' && (s.company || 'LISKO').toUpperCase() !== companyFilter) return false;
      if (!doesSaleMatchGroupFilter(s, groupFilter, groupLookup)) return false;
      if (activeRepScope && !doesItemMatchRepScope(s.prodCode, s.company, activeRepScope, groupLookup)) {
        return false;
      }
      if (hasDualFilter) {
        const key = `${s.custCode || ''}::${s.custName || ''}`;
        let resolved = cache.get(key);
        if (!resolved) {
          resolved = resolveDistributionSaleParties(s, unifiedParties);
          cache.set(key, resolved);
        }
        if (
          !matchesPartyFilter(resolved, {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          })
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    sales,
    salesMonthScope,
    isCustomDateRange,
    fromDate,
    toDate,
    companyFilter,
    groupFilter,
    activeRepScope,
    groupLookup,
    accountOnFilter,
    originalPartyFilter,
    settlementPartyFilter,
    unifiedParties,
  ]);

  const scopedBatches = useMemo(
    () =>
      stockBatches.filter((b) => {
        const comp = (b.company || 'LISKO').toUpperCase();
        if (companyFilter !== 'ALL' && comp !== companyFilter) return false;
        if (!doesSaleMatchGroupFilter({ prodCode: b.prodCode, company: comp }, groupFilter, groupLookup)) {
          return false;
        }
        if (activeRepScope && !doesItemMatchRepScope(b.prodCode, comp, activeRepScope, groupLookup)) {
          return false;
        }
        return true;
      }),
    [stockBatches, companyFilter, groupFilter, activeRepScope, groupLookup]
  );

  const rateByProdCode = useMemo(() => {
    const map = new Map<string, ItemNetRate>();
    itemRates.forEach((r) => map.set(r.prodCode, r));
    return map;
  }, [itemRates]);

  // Item-Wise Profit & Loss (with explicit paidCost + bonusCost = bonus * netCostRate)
  const itemProfitRows = useMemo(() => {
    const map = new Map<
      string,
      {
        prodCode: string;
        prodName: string;
        company: string;
        tradePriceSum: number;
        rowCount: number;
        units: number;
        bonus: number;
        netSales: number;
        defaultSupplier: string;
      }
    >();

    scopedBatches.forEach((b) => {
      if (!map.has(b.prodCode)) {
        map.set(b.prodCode, {
          prodCode: b.prodCode,
          prodName: b.prodName || `Item ${b.prodCode}`,
          company: (b.company || 'LISKO').toUpperCase(),
          tradePriceSum: b.batchPrice,
          rowCount: b.batchPrice > 0 ? 1 : 0,
          units: 0,
          bonus: 0,
          netSales: 0,
          defaultSupplier: b.supplier || b.company || '',
        });
      }
    });

    scopedSales.forEach((s) => {
      const prev = map.get(s.prodCode) || {
        prodCode: s.prodCode,
        prodName: s.prodName,
        company: (s.company || 'LISKO').toUpperCase(),
        tradePriceSum: 0,
        rowCount: 0,
        units: 0,
        bonus: 0,
        netSales: 0,
        defaultSupplier: '',
      };
      if (s.prodName && prev.prodName.startsWith('Item ')) prev.prodName = s.prodName;
      if (s.company) prev.company = s.company.toUpperCase();
      if (s.tradePrice > 0) {
        prev.tradePriceSum += s.tradePrice;
        prev.rowCount += 1;
      }
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netSales += s.netValue;
      map.set(s.prodCode, prev);
    });

    const q = rateSearch.trim().toLowerCase();

    return Array.from(map.values())
      .map((item) => {
        const saved = rateByProdCode.get(item.prodCode);
        const avgTradePrice = item.rowCount > 0 ? item.tradePriceSum / item.rowCount : 0;
        const tpRate =
          saved?.tpRate && saved.tpRate > 0
            ? saved.tpRate
            : avgTradePrice > 0
              ? Number(avgTradePrice.toFixed(2))
              : 0;
        const mrp = saved?.mrp && saved.mrp > 0 ? saved.mrp : tpRate > 0 ? calcMrpFromTp(tpRate) : 0;
        const totalPacks = item.units + item.bonus;
        const netCostRate = saved?.netCostRate ?? 0;
        const rawCompany = (saved?.company || item.company || 'LISKO').toUpperCase();
        const resolvedGrp = resolveItemGroup(item.prodCode, rawCompany, groupLookup);
        const company = resolvedGrp.company;
        const itemGroup = resolvedGrp.itemGroup || 'Unassigned';
        const supplier = saved?.supplier || item.defaultSupplier || '';
        const hasRate = netCostRate > 0;
        const paidCost = hasRate ? item.units * netCostRate : 0;
        const bonusCost = hasRate ? item.bonus * netCostRate : 0;
        const totalCogs = paidCost + bonusCost;
        const totalProfit = hasRate ? item.netSales - totalCogs : null;
        const profitPerPack =
          totalProfit !== null && totalPacks !== 0 ? totalProfit / totalPacks : null;
        const marginPct = calcMarginPct(tpRate, netCostRate);

        return {
          ...item,
          company,
          itemGroup,
          avgTradePrice,
          tpRate,
          mrp,
          totalPacks,
          netCostRate,
          marginPct,
          supplier,
          hasRate,
          paidCost,
          bonusCost,
          totalCogs,
          totalProfit,
          profitPerPack,
        };
      })
      .filter((r) => {
        if (!q) return true;
        return `${r.prodCode} ${r.prodName} ${r.supplier} ${r.company} ${r.itemGroup}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.netSales - a.netSales);
  }, [scopedSales, scopedBatches, rateByProdCode, groupLookup, rateSearch]);

  // DR (Doctor)-Wise Investments & % Profit Deduction
  const doctorProfitRows = useMemo(() => {
    const q = rateSearch.trim().toLowerCase();

    return investments
      .filter((inv) => {
        if (companyFilter !== 'ALL' && !inv.companies.map((c) => c.toUpperCase()).includes(companyFilter)) {
          return false;
        }
        return true;
      })
      .map((inv) => {
        const comps = (inv.companies || []).map((c) => c.toUpperCase());
        const custSet = new Set(inv.selectedCustCodes || []);
        const areaSet = new Set((inv.selectedAreas || []).map((a) => a.trim().toUpperCase()));
        const prodSet = new Set(inv.selectedProdCodes || []);

        const matched = scopedSales.filter((s) => {
          const rowComp = (s.company || 'LISKO').toUpperCase();
          if (comps.length > 0 && !comps.includes(rowComp)) return false;
          const matchesCust = custSet.has(s.custCode);
          const matchesArea =
            areaSet.has((s.custAdd1 || '').trim().toUpperCase()) ||
            areaSet.has((s.custAdd2 || '').trim().toUpperCase());
          if (custSet.size === 0 && areaSet.size === 0) return false;
          if (!matchesCust && !matchesArea) return false;
          if (!inv.allItems && (prodSet.size === 0 || !prodSet.has(s.prodCode))) return false;
          return true;
        });

        let units = 0;
        let bonus = 0;
        let attributedSales = 0;
        let paidCost = 0;
        let bonusCost = 0;

        matched.forEach((s) => {
          units += s.unit;
          bonus += s.bonus;
          attributedSales += s.netValue;
          const costRate = rateByProdCode.get(s.prodCode)?.netCostRate ?? 0;
          if (costRate > 0) {
            paidCost += s.unit * costRate;
            bonusCost += s.bonus * costRate;
          }
        });

        const pctRate = Math.max(0, Number(inv.commissionPct) || 0);
        const doctorLess = pctRate > 0 ? (attributedSales * pctRate) / 100 : 0;
        const totalCogs = paidCost + bonusCost;
        const netProfitAfterDr = attributedSales - totalCogs - doctorLess;

        return {
          id: inv.id,
          referenceType: inv.referenceType,
          referenceName: inv.referenceName,
          companyLabel: comps.join(' + ') || 'ALL',
          areasLabel: inv.selectedAreas.join(', ') || `${inv.selectedCustCodes.length} pharmacies`,
          investedAmount: inv.investedAmount,
          targetAmount: inv.targetAmount,
          commissionPct: pctRate,
          units,
          bonus,
          attributedSales,
          paidCost,
          bonusCost,
          totalCogs,
          doctorLess,
          netProfitAfterDr,
        };
      })
      .filter((r) => {
        if (!q) return true;
        return `${r.referenceName} ${r.referenceType} ${r.companyLabel} ${r.areasLabel}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.attributedSales - a.attributedSales);
  }, [investments, scopedSales, rateByProdCode, companyFilter, rateSearch]);

  // Global Profit & Loss Summary (including Paid Cost, Bonus Net Cost, and Doctor % Less)
  const profitSummary = useMemo(() => {
    let totalTxSales = 0;
    let ratedSales = 0;
    let paidCost = 0;
    let bonusCost = 0;
    let ratedPacks = 0;
    let ratedCount = 0;

    itemProfitRows.forEach((r) => {
      totalTxSales += r.netSales;
      if (r.hasRate) {
        ratedSales += r.netSales;
        paidCost += r.paidCost;
        bonusCost += r.bonusCost;
        ratedPacks += r.totalPacks;
        ratedCount += 1;
      }
    });

    const totalDoctorLess = doctorProfitRows.reduce((s, d) => s + d.doctorLess, 0);
    const totalCogs = paidCost + bonusCost;
    const netProfitBeforeDr = ratedSales - totalCogs;
    const netProfit = netProfitBeforeDr - totalDoctorLess;
    const avgProfitPerPack = ratedPacks > 0 ? netProfit / ratedPacks : 0;

    return {
      totalTxSales,
      ratedSales,
      paidCost,
      bonusCost,
      totalCogs,
      totalDoctorLess,
      netProfitBeforeDr,
      netProfit,
      ratedPacks,
      ratedCount,
      avgProfitPerPack,
    };
  }, [itemProfitRows, doctorProfitRows]);

  const discountPoolSummary = useMemo(() => {
    const rows = flattenDiscountReportRows(discountPoolEntries, {
      fromDate: isCustomDateRange ? fromDate : '',
      toDate: isCustomDateRange ? toDate : '',
      monthKey: isCustomDateRange ? '' : salesMonthScope,
      company: companyFilter,
      search: rateSearch,
    });
    return summarizeDiscountClaims(rows);
  }, [discountPoolEntries, isCustomDateRange, fromDate, toDate, salesMonthScope, companyFilter, rateSearch]);

  const discountProfitAdjustment = useMemo(
    () => computeAdjustedProfitWithDiscounts(profitSummary.netProfit, discountPoolSummary),
    [profitSummary.netProfit, discountPoolSummary]
  );

  // Helper to aggregate scopedSales by Group, Area, MR, or Company
  const buildDimensionRows = (mode: 'group' | 'area' | 'mr' | 'company'): DimensionAggregate[] => {
    const map = new Map<string, DimensionAggregate>();
    const q = rateSearch.trim().toLowerCase();

    const repByCode = new Map<string, SalesRep>();
    salesReps.forEach((r) => {
      if (r.repCode) repByCode.set(r.repCode.trim().toLowerCase(), r);
      repByCode.set(r.repName.trim().toLowerCase(), r);
    });

    scopedSales.forEach((s) => {
      let key = '';
      let label = '';
      let subLabel = '';

      if (mode === 'group') {
        const resolvedGrp = resolveItemGroup(s.prodCode, s.company, groupLookup);
        const grpName = resolvedGrp.itemGroup || 'Unassigned';
        key = `${resolvedGrp.company}::${grpName}`;
        label = grpName;
        subLabel = `Company: ${resolvedGrp.company}`;
      } else if (mode === 'area') {
        label = (s.custAdd1 || 'Unspecified').trim() || 'Unspecified';
        key = label.toUpperCase();
        subLabel = s.custAdd2 && s.custAdd2 !== label ? s.custAdd2 : '';
      } else if (mode === 'company') {
        label = (s.company || 'LISKO').trim().toUpperCase() || 'LISKO';
        key = label;
      } else {
        const rep =
          repByCode.get((s.bookerCode || '').trim().toLowerCase()) ||
          repByCode.get((s.bookerName || '').trim().toLowerCase());
        const bCode = s.bookerCode && s.bookerCode !== '0' ? s.bookerCode : '';
        label = rep?.repName || s.bookerName || (bCode ? `MR ${bCode}` : 'Direct / Office');
        key = (rep?.id || bCode || label).toUpperCase();
        subLabel = rep?.repCode || bCode || '';
      }

      const prev = map.get(key) || {
        key,
        label,
        subLabel,
        units: 0,
        bonus: 0,
        netSales: 0,
        paidCost: 0,
        bonusCost: 0,
        ratedSales: 0,
        doctorLess: 0,
      };

      const costRate = rateByProdCode.get(s.prodCode)?.netCostRate ?? 0;
      prev.units += s.unit;
      prev.bonus += s.bonus;
      prev.netSales += s.netValue;
      if (costRate > 0) {
        prev.ratedSales += s.netValue;
        prev.paidCost += s.unit * costRate;
        prev.bonusCost += s.bonus * costRate;
      }
      map.set(key, prev);
    });

    // Attribute Doctor % Commission Less to Company-Wise or Area-Wise rows when cleanly scoped
    if (mode === 'company') {
      doctorProfitRows.forEach((doc) => {
        if (doc.doctorLess <= 0) return;
        const comps = doc.companyLabel.split('+').map((c) => c.trim()).filter((c) => c && c !== 'ALL');
        if (comps.length === 1) {
          const row = map.get(comps[0]);
          if (row) row.doctorLess += doc.doctorLess;
        }
      });
    } else if (mode === 'area') {
      doctorProfitRows.forEach((doc) => {
        if (doc.doctorLess <= 0) return;
        const areas = doc.areasLabel.split(',').map((a) => a.trim().toUpperCase()).filter(Boolean);
        if (areas.length === 1 && !areas[0].includes('PHARMACIES')) {
          const row = map.get(areas[0]);
          if (row) row.doctorLess += doc.doctorLess;
        }
      });
    }

    return Array.from(map.values())
      .filter((r) => {
        if (!q) return true;
        return `${r.label} ${r.subLabel || ''}`.toLowerCase().includes(q);
      })
      .sort((a, b) => b.netSales - a.netSales);
  };

  const groupProfitRows = useMemo(() => buildDimensionRows('group'), [scopedSales, rateByProdCode, groupLookup, rateSearch]);
  const areaProfitRows = useMemo(() => buildDimensionRows('area'), [scopedSales, rateByProdCode, doctorProfitRows, rateSearch]);
  const mrProfitRows = useMemo(() => buildDimensionRows('mr'), [scopedSales, rateByProdCode, salesReps, rateSearch]);
  const companyProfitRows = useMemo(() => buildDimensionRows('company'), [scopedSales, rateByProdCode, doctorProfitRows, rateSearch]);

  const simCalc = useMemo(() => {
    const paid = Math.max(0, Number(simPaidQty) || 0);
    const bonus = Math.max(0, Number(simBonusQty) || 0);
    const tp = Math.max(0, Number(simTradePrice) || 0);
    const cost = Math.max(0, Number(simNetCost) || 0);

    const totalPacks = paid + bonus;
    const grossBilled = paid * tp;
    const effectiveRatePerPack = totalPacks > 0 ? grossBilled / totalPacks : 0;
    const paidNetCost = paid * cost;
    const bonusNetCost = bonus * cost;
    const totalNetCost = paidNetCost + bonusNetCost;
    const profitPerPack = effectiveRatePerPack - cost;
    const totalProfit = grossBilled - totalNetCost;
    const marginPct = grossBilled > 0 ? (totalProfit / grossBilled) * 100 : 0;

    return {
      totalPacks,
      effectiveRatePerPack,
      paidNetCost,
      bonusNetCost,
      totalNetCost,
      profitPerPack,
      totalProfit,
      marginPct,
    };
  }, [simPaidQty, simBonusQty, simTradePrice, simNetCost]);

  const handleSaveItemRate = async (
    prodCode: string,
    prodName: string,
    company: string,
    currentMrp: number,
    currentTp: number,
    currentCost: number,
    currentSupplier: string
  ) => {
    setFeedback(null);
    const draft = draftRates[prodCode];
    const nextMrp = Number(draft?.mrp ?? currentMrp);
    const nextTp = Number(draft?.tpRate ?? currentTp);
    const nextRate = Number(draft?.netCostRate ?? currentCost);
    const nextSupplier = (draft?.supplier ?? currentSupplier).trim();

    if (!Number.isFinite(nextRate) || nextRate < 0) {
      setFeedback({ kind: 'error', text: 'Enter a valid non-negative net cost rate in PKR.' });
      return;
    }

    setSavingProdCode(prodCode);
    try {
      await saveItemNetRate(actor, {
        company,
        prodCode,
        prodName,
        mrp: Number.isFinite(nextMrp) ? nextMrp : 0,
        tpRate: Number.isFinite(nextTp) ? nextTp : 0,
        netCostRate: nextRate,
        supplier: nextSupplier,
      });
      setFeedback({
        kind: 'success',
        text: `Updated ${prodName} (${prodCode}): TP ${formatMoney(nextTp || calcTpFromMrp(nextMrp), 'PKR')} · Net Cost ${formatMoney(nextRate, 'PKR')} · Margin ${calcMarginPct(nextTp, nextRate).toFixed(2)}%.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Could not update item net rate.' });
    } finally {
      setSavingProdCode(null);
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const today = new Date().toISOString().slice(0, 10);
    const grpLabel = groupFilter === 'ALL' ? 'All Groups' : groupFilter.replace('::', ' / ');
    const baseSubtitle = `Company: ${companyFilter} · Group: ${grpLabel} · Period: ${activePeriodLabel}`;

    if (activeTab === 'item') {
      const headers = [
        'Company',
        'Item Group',
        'Code',
        'Item Name',
        'MRP',
        'TP (-15%)',
        'Cost',
        'Margin %',
        'Paid Units',
        'Bonus Units',
        'Paid Cost',
        'Bonus Cost (Less)',
        'Net Sales',
        'Net Profit',
      ];
      const rows = itemProfitRows.map((r) => [
        r.company,
        r.itemGroup,
        r.prodCode,
        r.prodName,
        r.mrp || 0,
        r.tpRate || 0,
        r.netCostRate || 0,
        r.tpRate > 0 ? `${r.marginPct.toFixed(2)}%` : '—',
        r.units,
        r.bonus,
        Math.round(r.paidCost),
        Math.round(r.bonusCost),
        Math.round(r.netSales),
        r.totalProfit !== null ? Math.round(r.totalProfit) : 'No Rate',
      ]);
      const file = `pnl_item_wise_${today}`;
      const reportTitle = 'Item-Wise Profit & Loss (Bonus Net Cost Less)';
      if (kind === 'excel') exportReportToExcel(file, 'Item-Wise P&L', headers, rows);
      else if (kind === 'pdf') {
        exportReportToPdf(file, companyName, reportTitle, baseSubtitle, headers, rows);
      } else {
        openWhatsAppPdf({
          title: reportTitle,
          subtitle: baseSubtitle,
          buildFile: () => createReportPdfFile(file, companyName, reportTitle, baseSubtitle, headers, rows),
        });
      }
      return;
    }

    if (activeTab === 'doctor') {
      const headers = [
        'Reference',
        'Type',
        'Companies',
        'Scope',
        'Invested',
        'Dr %',
        'Target',
        'Attributed Sales',
        'Paid+Bonus Cost',
        'Dr % Less',
        'Net Profit',
      ];
      const rows = doctorProfitRows.map((d) => [
        d.referenceName,
        d.referenceType,
        d.companyLabel,
        d.areasLabel,
        Math.round(d.investedAmount),
        d.commissionPct > 0 ? `${d.commissionPct}%` : '—',
        Math.round(d.targetAmount),
        Math.round(d.attributedSales),
        Math.round(d.totalCogs),
        Math.round(d.doctorLess),
        Math.round(d.netProfitAfterDr),
      ]);
      const file = `pnl_doctor_wise_${today}`;
      const reportTitle = 'DR (Doctor)-Wise Profit & Loss Report';
      if (kind === 'excel') exportReportToExcel(file, 'Doctor-Wise P&L', headers, rows);
      else if (kind === 'pdf') {
        exportReportToPdf(file, companyName, reportTitle, baseSubtitle, headers, rows);
      } else {
        openWhatsAppPdf({
          title: reportTitle,
          subtitle: baseSubtitle,
          buildFile: () => createReportPdfFile(file, companyName, reportTitle, baseSubtitle, headers, rows),
        });
      }
      return;
    }

    const activeRows =
      activeTab === 'group'
        ? groupProfitRows
        : activeTab === 'area'
          ? areaProfitRows
          : activeTab === 'mr'
            ? mrProfitRows
            : companyProfitRows;
    const dimLabel =
      activeTab === 'group'
        ? 'Item Group'
        : activeTab === 'area'
          ? 'Area'
          : activeTab === 'mr'
            ? 'MR / Booker'
            : 'Company';
    const headers = [
      dimLabel,
      'Details',
      'Paid Units',
      'Bonus Units',
      'Net Sales (PKR)',
      'Paid Cost',
      'Bonus Cost (Less)',
      'Dr % Less',
      'Net Profit (PKR)',
      'Margin %',
    ];
    const rows = activeRows.map((r) => {
      const profit = r.ratedSales - r.paidCost - r.bonusCost - r.doctorLess;
      const pct = r.ratedSales > 0 ? (profit / r.ratedSales) * 100 : 0;
      return [
        r.label,
        r.subLabel || '—',
        r.units,
        r.bonus,
        Math.round(r.netSales),
        Math.round(r.paidCost),
        Math.round(r.bonusCost),
        Math.round(r.doctorLess),
        Math.round(profit),
        `${pct.toFixed(1)}%`,
      ];
    });
    const file = `pnl_${activeTab}_wise_${today}`;
    const reportTitle = `${dimLabel}-Wise Profit & Loss Report (Bonus Cost Less)`;
    if (kind === 'excel') exportReportToExcel(file, `${dimLabel}-Wise P&L`, headers, rows);
    else if (kind === 'pdf') {
      exportReportToPdf(file, companyName, reportTitle, baseSubtitle, headers, rows);
    } else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle: baseSubtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, baseSubtitle, headers, rows),
      });
    }
  };

  if (!canViewProfit) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">Net Cost Rates &amp; Profit &amp; Loss Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Managers and Administrators can inspect Bonus Net Cost Profit &amp; Loss across Items, Areas, MRs, Companies, and Doctors.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Filters */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Profit &amp; Loss Engine (Bonus Net Cost &amp; Doctor % Less)
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Transaction-value P&amp;L deducting Paid Cost, Bonus Units Cost (bonus × net cost rate), and Doctor % Less across Item, Area, MR, Company, and DR views.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={companyFilter}
              onChange={(e) => {
                setCompanyFilter(e.target.value);
                setGroupFilter('ALL');
              }}
              aria-label="Filter company"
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

            {salesReps.length > 0 && (
              <select
                value={selectedRepScopeId}
                onChange={(e) => setSelectedRepScopeId(e.target.value)}
                aria-label="Filter by MR Assigned Groups"
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
              >
                <option value="">All MRs (All Groups)</option>
                {salesReps.map((rep) => (
                  <option key={rep.id} value={rep.id}>
                    MR: {rep.repName} ({rep.assignedGroups?.length ? `${rep.assignedGroups.length} grp` : 'All'})
                  </option>
                ))}
              </select>
            )}

            <select
              value={salesMonthScope}
              onChange={(e) => setSalesMonthScope(e.target.value)}
              disabled={isCustomDateRange}
              aria-label="Filter month scope"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 disabled:opacity-50"
            >
              <option value="ALL">All Uploaded Months</option>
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
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <select
            value={accountOnFilter}
            onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
            aria-label="Filter by Account On"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">Account On: All Parties</option>
            <option value="normal">Normal Account Only</option>
            <option value="fake">Fake (Dual Account) Only</option>
          </select>
          <input
            type="text"
            value={originalPartyFilter}
            onChange={(e) => setOriginalPartyFilter(e.target.value)}
            placeholder="Filter Original Party (Sales / Approval)..."
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            value={settlementPartyFilter}
            onChange={(e) => setSettlementPartyFilter(e.target.value)}
            placeholder="Filter Settlement Party (Payment / Print)..."
            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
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

      {/* P&L KPI Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Rated Transaction Sales</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(profitSummary.ratedSales, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {profitSummary.ratedCount} of {itemProfitRows.length} items costed
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Paid Units Net Cost</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(profitSummary.paidCost, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">Paid qty × item net cost</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Bonus Net Cost (Less)</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-amber-700 tabular-nums">
            -{formatMoney(profitSummary.bonusCost, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">Free bonus qty × net cost rate</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Doctor % Commission Less</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-red-700 tabular-nums">
            -{formatMoney(profitSummary.totalDoctorLess, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">P&amp;L deduction only (no Cash Book)</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Net Profit (After All Less)</div>
          <div
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              profitSummary.netProfit >= 0 ? 'text-green-700' : 'text-red-700'
            }`}
          >
            {formatMoney(profitSummary.netProfit, 'PKR')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Avg {formatMoney(profitSummary.avgProfitPerPack, 'PKR')} / pack
          </div>
        </div>
      </section>

      {/* Discount Pool Adjustment Strip (- Normal Disc Add / + Discounts Less) */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Invoice Discount Pool Adjustment (Normal −% Add / + Discounts Less)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Negative Normal Discount (e.g. −5%) pooled into profit (+). Positive Normal &amp; Special discounts deducted from profit (−).
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 shrink-0">
            {discountPoolSummary.invoiceCount} inv · {discountPoolSummary.totalBonusQty} bonus qty
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
            <div className="text-[11px] font-medium text-emerald-800">Negative Normal Pool (+Profit)</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
              +{formatMoney(discountProfitAdjustment.negativeNormalPoolAdd, 'PKR')}
            </div>
            <div className="text-[10.5px] text-emerald-700/80">
              Collected from −% normal discounts
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
            <div className="text-[11px] font-medium text-amber-900">Positive Discounts (−Profit)</div>
            <div className="mt-1 font-mono text-lg font-bold text-red-700 tabular-nums">
              −{formatMoney(discountProfitAdjustment.positiveDiscountLess, 'PKR')}
            </div>
            <div className="text-[10.5px] text-amber-800">
              Normal +{formatMoney(discountPoolSummary.totalPositiveNormal, 'PKR')} · Special {formatMoney(discountPoolSummary.totalSpecial, 'PKR')}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-[11px] font-medium text-slate-600">Net Discount Impact</div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                discountProfitAdjustment.netDiscountAdjustment >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {discountProfitAdjustment.netDiscountAdjustment >= 0 ? '+' : ''}
              {formatMoney(discountProfitAdjustment.netDiscountAdjustment, 'PKR')}
            </div>
            <div className="text-[10.5px] text-slate-500">
              Printed Disc Total: {formatMoney(discountPoolSummary.totalCombinedPrinted, 'PKR')}
            </div>
          </div>

          <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3">
            <div className="text-[11px] font-medium text-teal-900">Adjusted Net Profit</div>
            <div
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                discountProfitAdjustment.adjustedNetProfit >= 0 ? 'text-teal-800' : 'text-red-700'
              }`}
            >
              {formatMoney(discountProfitAdjustment.adjustedNetProfit, 'PKR')}
            </div>
            <div className="text-[10.5px] text-teal-700">
              Base P&amp;L + Discount Pool Net
            </div>
          </div>
        </div>
      </section>

      {/* Interactive 10+1 & MRP/TP Simulator */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Calculator className="w-4 h-4 text-slate-700" />
              <span>Bonus Scheme &amp; MRP ↔ TP (-15%) Simulator (e.g. 10 + 1 Deal)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Deducts both Paid Qty cost and Bonus Qty net cost to reveal real deal profitability.
            </p>
          </div>

          <select
            value={simProdCode}
            onChange={(e) => {
              const code = e.target.value;
              setSimProdCode(code);
              const found = itemProfitRows.find((r) => r.prodCode === code);
              if (found) {
                if (found.mrp > 0) setSimMrp(found.mrp.toFixed(2));
                if (found.tpRate > 0) setSimTradePrice(found.tpRate.toFixed(2));
                if (found.netCostRate > 0) setSimNetCost(found.netCostRate.toFixed(2));
              }
            }}
            aria-label="Prefill simulator from item"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 max-w-[260px]"
          >
            <option value="">Prefill from Item Catalog...</option>
            {itemProfitRows.map((item) => (
              <option key={item.prodCode} value={item.prodCode}>
                {item.prodName} ({item.prodCode})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Paid Qty (e.g. 10)</label>
            <input
              type="number"
              min="0"
              value={simPaidQty}
              onChange={(e) => setSimPaidQty(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Bonus Packs (e.g. 1)</label>
            <input
              type="number"
              min="0"
              value={simBonusQty}
              onChange={(e) => setSimBonusQty(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">MRP (Retail Price)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={simMrp}
              onChange={(e) => {
                const v = e.target.value;
                setSimMrp(v);
                const num = Number(v);
                if (Number.isFinite(num) && num >= 0) {
                  setSimTradePrice(String(calcTpFromMrp(num)));
                }
              }}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">TP (-15% Trade Price)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={simTradePrice}
              onChange={(e) => {
                const v = e.target.value;
                setSimTradePrice(v);
                const num = Number(v);
                if (Number.isFinite(num) && num >= 0) {
                  setSimMrp(String(calcMrpFromTp(num)));
                }
              }}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Net Cost Rate / Pack</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={simNetCost}
              onChange={(e) => setSimNetCost(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <div className="text-xs text-slate-500">Paid + Bonus Packs</div>
            <div className="font-mono text-base font-semibold text-slate-900 tabular-nums mt-0.5">
              {simCalc.totalPacks} packs
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Paid Cost</div>
            <div className="font-mono text-base font-semibold text-slate-900 tabular-nums mt-0.5">
              {formatMoney(simCalc.paidNetCost, 'PKR')}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Bonus Cost (Less)</div>
            <div className="font-mono text-base font-semibold text-amber-700 tabular-nums mt-0.5">
              -{formatMoney(simCalc.bonusNetCost, 'PKR')}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Profit / Pack</div>
            <div
              className={`font-mono text-base font-semibold tabular-nums mt-0.5 ${
                simCalc.profitPerPack >= 0 ? 'text-green-700' : 'text-red-700'
              }`}
            >
              {formatMoney(simCalc.profitPerPack, 'PKR')}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Net Deal Profit</div>
            <div
              className={`font-mono text-base font-semibold tabular-nums mt-0.5 ${
                simCalc.totalProfit >= 0 ? 'text-green-700' : 'text-red-700'
              }`}
            >
              {formatMoney(simCalc.totalProfit, 'PKR')} ({simCalc.marginPct.toFixed(1)}%)
            </div>
          </div>
        </div>
      </section>

      {/* Multi-Angle Profit & Loss Breakdown Tabs + Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'item', label: 'Item-Wise P&L' },
                { id: 'group', label: 'Group-Wise P&L' },
                { id: 'area', label: 'Area-Wise P&L' },
                { id: 'mr', label: 'MR-Wise P&L' },
                { id: 'company', label: 'Company-Wise P&L' },
                { id: 'doctor', label: 'DR (Doctor)-Wise P&L' },
              ] as Array<{ id: ProfitDimension; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={rateSearch}
                onChange={(e) => setRateSearch(e.target.value)}
                placeholder="Filter rows..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-44"
              />
            </div>

            <button
              type="button"
              onClick={() => handleExport('excel')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('whatsapp')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
            </button>
          </div>
        </div>

        {/* Tab 1: Item-Wise P&L */}
        {activeTab === 'item' && (
          itemProfitRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Upload a Sales or Stock file first to inspect Item-Wise Profit &amp; Loss.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-3 font-medium">Item</th>
                    <th className="py-3 px-3 font-medium">Comp / Group</th>
                    <th className="py-3 px-3 font-medium text-right">MRP</th>
                    <th className="py-3 px-3 font-medium text-right">TP (-15%)</th>
                    <th className="py-3 px-3 font-medium text-right">Cost</th>
                    <th className="py-3 px-3 font-medium text-right">%</th>
                    <th className="py-3 px-3 font-medium text-right">Units + Bonus</th>
                    <th className="py-3 px-3 font-medium text-right">Bonus Cost</th>
                    <th className="py-3 px-3 font-medium text-right">Net Sales</th>
                    <th className="py-3 px-3 font-medium text-right">Net Profit</th>
                    {canEditRates && <th className="py-3 px-3 font-medium text-right">Save</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {itemProfitRows.map((row) => {
                    const draft = draftRates[row.prodCode];
                    const mrpValue = draft?.mrp ?? (row.mrp > 0 ? String(row.mrp) : '');
                    const tpValue = draft?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : '');
                    const costValue =
                      draft?.netCostRate ?? (row.netCostRate > 0 ? String(row.netCostRate) : '');
                    const liveMarginPct = calcMarginPct(Number(tpValue) || 0, Number(costValue) || 0);

                    return (
                      <tr key={row.prodCode} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{row.prodName}</div>
                          <div className="font-mono text-xs text-slate-500">{row.prodCode}</div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700">
                          <div className="font-mono">{row.company}</div>
                          <div className="text-[11px] text-slate-500">{row.itemGroup}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canEditRates ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={mrpValue}
                              onChange={(e) => {
                                const val = e.target.value;
                                const num = Number(val);
                                const computedTp =
                                  val !== '' && Number.isFinite(num) && num >= 0
                                    ? String(calcTpFromMrp(num))
                                    : '';
                                setDraftRates((prev) => ({
                                  ...prev,
                                  [row.prodCode]: {
                                    mrp: val,
                                    tpRate: computedTp,
                                    netCostRate:
                                      prev[row.prodCode]?.netCostRate ??
                                      (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                    supplier: prev[row.prodCode]?.supplier ?? row.supplier,
                                  },
                                }));
                              }}
                              placeholder="MRP"
                              className="w-20 px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-md"
                            />
                          ) : (
                            <span className="font-mono text-xs tabular-nums">
                              {row.mrp > 0 ? formatMoney(row.mrp, 'PKR') : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canEditRates ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={tpValue}
                              onChange={(e) => {
                                const val = e.target.value;
                                const num = Number(val);
                                const computedMrp =
                                  val !== '' && Number.isFinite(num) && num >= 0
                                    ? String(calcMrpFromTp(num))
                                    : '';
                                setDraftRates((prev) => ({
                                  ...prev,
                                  [row.prodCode]: {
                                    mrp: computedMrp,
                                    tpRate: val,
                                    netCostRate:
                                      prev[row.prodCode]?.netCostRate ??
                                      (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                    supplier: prev[row.prodCode]?.supplier ?? row.supplier,
                                  },
                                }));
                              }}
                              placeholder="TP"
                              className="w-20 px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-md"
                            />
                          ) : (
                            <span className="font-mono text-xs tabular-nums">
                              {row.tpRate > 0 ? formatMoney(row.tpRate, 'PKR') : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canEditRates ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={costValue}
                              onChange={(e) =>
                                setDraftRates((prev) => ({
                                  ...prev,
                                  [row.prodCode]: {
                                    mrp: prev[row.prodCode]?.mrp ?? (row.mrp > 0 ? String(row.mrp) : ''),
                                    tpRate: prev[row.prodCode]?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : ''),
                                    netCostRate: e.target.value,
                                    supplier: prev[row.prodCode]?.supplier ?? row.supplier,
                                  },
                                }))
                              }
                              placeholder="0.00"
                              className="w-20 px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-md"
                            />
                          ) : (
                            <span className="font-mono text-xs tabular-nums">
                              {row.netCostRate > 0 ? formatMoney(row.netCostRate, 'PKR') : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                          {Number(tpValue) > 0 ? `${liveMarginPct.toFixed(2)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums">
                          {row.units} <span className="text-slate-400">+{row.bonus}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs text-amber-700 tabular-nums">
                          {row.hasRate && row.bonus > 0 ? `-${formatMoney(row.bonusCost, 'PKR')}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {formatMoney(row.netSales, 'PKR')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums">
                          {row.totalProfit !== null ? (
                            <span className={row.totalProfit >= 0 ? 'text-green-700' : 'text-red-700'}>
                              {formatMoney(row.totalProfit, 'PKR')}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-normal">Fit cost</span>
                          )}
                        </td>
                        {canEditRates && (
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                handleSaveItemRate(
                                  row.prodCode,
                                  row.prodName,
                                  row.company,
                                  Number(mrpValue) || 0,
                                  Number(tpValue) || 0,
                                  row.netCostRate,
                                  row.supplier
                                )
                              }
                              disabled={savingProdCode === row.prodCode}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md"
                            >
                              <Check className="w-3 h-3" />
                              <span>{savingProdCode === row.prodCode ? '...' : 'Save'}</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* Tabs 2–5: Group-Wise, Area-Wise, MR-Wise, Company-Wise P&L */}
        {(activeTab === 'group' || activeTab === 'area' || activeTab === 'mr' || activeTab === 'company') && (() => {
          const rows =
            activeTab === 'group'
              ? groupProfitRows
              : activeTab === 'area'
                ? areaProfitRows
                : activeTab === 'mr'
                  ? mrProfitRows
                  : companyProfitRows;
          const dimHeading =
            activeTab === 'group'
              ? 'Item Group'
              : activeTab === 'area'
                ? 'Area'
                : activeTab === 'mr'
                  ? 'MR / Booker'
                  : 'Company';
          return rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No matching sales rows for {dimHeading}-Wise Profit &amp; Loss.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">{dimHeading}</th>
                    <th className="py-3 px-4 font-medium text-right">Paid Units</th>
                    <th className="py-3 px-4 font-medium text-right">Bonus Units</th>
                    <th className="py-3 px-4 font-medium text-right">Net Sales (TP)</th>
                    <th className="py-3 px-4 font-medium text-right">Paid Cost</th>
                    <th className="py-3 px-4 font-medium text-right">Bonus Cost (Less)</th>
                    <th className="py-3 px-4 font-medium text-right">Dr % Less</th>
                    <th className="py-3 px-4 font-medium text-right">Net Profit</th>
                    <th className="py-3 px-4 font-medium text-right">Margin %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((r) => {
                    const hasRated = r.paidCost > 0 || r.bonusCost > 0;
                    const profit = r.ratedSales - r.paidCost - r.bonusCost - r.doctorLess;
                    const marginPct = r.ratedSales > 0 ? (profit / r.ratedSales) * 100 : 0;
                    return (
                      <tr key={r.key} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{r.label}</div>
                          {r.subLabel && <div className="font-mono text-xs text-slate-500">{r.subLabel}</div>}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {r.units.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {r.bonus.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {formatMoney(r.netSales, 'PKR')}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {hasRated ? formatMoney(r.paidCost, 'PKR') : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-amber-700 tabular-nums">
                          {hasRated && r.bonusCost > 0 ? `-${formatMoney(r.bonusCost, 'PKR')}` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-red-700 tabular-nums">
                          {r.doctorLess > 0 ? `-${formatMoney(r.doctorLess, 'PKR')}` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                          {hasRated ? (
                            <span className={profit >= 0 ? 'text-green-700' : 'text-red-700'}>
                              {formatMoney(profit, 'PKR')}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-normal">Fit item costs</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {hasRated ? `${marginPct.toFixed(1)}%` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })()}

        {/* Tab 5: DR (Doctor)-Wise P&L */}
        {activeTab === 'doctor' && (
          doctorProfitRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No Doctor or Pharmacy investments recorded yet. Add them in Investments &amp; Doctors with a % value to auto-deduct from P&amp;L.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Doctor / Pharmacy</th>
                    <th className="py-3 px-4 font-medium">Companies &amp; Scope</th>
                    <th className="py-3 px-4 font-medium text-right">Payment</th>
                    <th className="py-3 px-4 font-medium text-right">Dr %</th>
                    <th className="py-3 px-4 font-medium text-right">Target</th>
                    <th className="py-3 px-4 font-medium text-right">Attributed Sales</th>
                    <th className="py-3 px-4 font-medium text-right">Item + Bonus Cost</th>
                    <th className="py-3 px-4 font-medium text-right">Dr % Less</th>
                    <th className="py-3 px-4 font-medium text-right">Net Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {doctorProfitRows.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{d.referenceName}</div>
                        <div className="font-mono text-xs text-slate-500">{d.referenceType}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <div className="font-mono">{d.companyLabel}</div>
                        <div className="text-slate-400">{d.areasLabel}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {formatMoney(d.investedAmount, 'PKR')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-amber-700 tabular-nums">
                        {d.commissionPct > 0 ? `${d.commissionPct}%` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {formatMoney(d.targetAmount, 'PKR')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {formatMoney(d.attributedSales, 'PKR')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {formatMoney(d.totalCogs, 'PKR')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-red-700 tabular-nums">
                        {d.doctorLess > 0 ? `-${formatMoney(d.doctorLess, 'PKR')}` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        <span className={d.netProfitAfterDr >= 0 ? 'text-green-700' : 'text-red-700'}>
                          {formatMoney(d.netProfitAfterDr, 'PKR')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>
    </div>
  );
}
