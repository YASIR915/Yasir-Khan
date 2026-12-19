import React, { useMemo, useState } from 'react';
import {
  UserCheck,
  Target,
  Mail,
  Plus,
  Trash2,
  X,
  Clock,
  Copy,
  Download,
  FileText,
  CheckCircle2,
  MessageCircle,
  Send,
} from 'lucide-react';
import {
  DistributionSale,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  Product,
  RepTargetMode,
  SalesRep,
  SalesRepItemTargetLine,
  SalesRepTarget,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import {
  ActorContext,
  deleteSalesRep,
  deleteSalesRepTarget,
  getScheduledAreaForDate,
  markRepEmailDispatched,
  saveSalesRep,
  saveSalesRepTarget,
} from '../../lib/erpService';
import {
  createReportPdfFile,
  exportAutoMailStyledExcel,
  exportReportToExcel,
  exportReportToPdf,
  getPerformanceGrade,
} from '../../lib/importExport';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  buildItemGroupLookup,
  decodeGroupKey,
  doesItemMatchRepScope,
  encodeGroupKey,
  formatAssignedGroupsLabel,
  resolveItemGroup,
} from '../../lib/itemGroups';

interface MRTargetsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  sales: DistributionSale[];
  products: Product[];
  itemRates: ItemNetRate[];
  salesReps: SalesRep[];
  salesRepTargets: SalesRepTarget[];
  onReload: () => Promise<void>;
}

interface RemarkInfo {
  label: string;
  tone: 'green' | 'amber' | 'red';
  badgeClass: string;
}

function getMonthPacing(monthKey: string): {
  daysInMonth: number;
  elapsedDays: number;
  remainingDays: number;
  elapsedPct: number;
} {
  const [yStr, mStr] = (monthKey || new Date().toISOString().slice(0, 7)).split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();

  const now = new Date();
  const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let elapsedDays = daysInMonth;
  if (monthKey === currentKey) {
    elapsedDays = Math.max(1, now.getDate());
  } else if (monthKey > currentKey) {
    elapsedDays = 1;
  }
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);
  const elapsedPct = Number(((elapsedDays / daysInMonth) * 100).toFixed(1));
  return { daysInMonth, elapsedDays, remainingDays, elapsedPct };
}

function computePacingRemark(achievedPct: number): RemarkInfo {
  const grade = getPerformanceGrade(achievedPct);
  const tone: 'green' | 'amber' | 'red' =
    grade.label === 'Very Good' || grade.label === 'Good'
      ? 'green'
      : grade.label === 'Average'
      ? 'amber'
      : 'red';
  return {
    label: grade.label,
    tone,
    badgeClass: grade.badgeClass,
  };
}

export function MRTargetsView({
  role,
  actor,
  companyName,
  companies,
  settings,
  sales,
  products,
  itemRates,
  salesReps,
  salesRepTargets,
  onReload,
}: MRTargetsViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canManage = rbac.canManageMRs(role);
  const todayStr = new Date().toISOString().slice(0, 10);
  const defaultMonth = todayStr.slice(0, 7);

  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  // Add/Edit MR Modal
  const [showRepModal, setShowRepModal] = useState(false);
  const [editingRep, setEditingRep] = useState<SalesRep | null>(null);
  const [repForm, setRepForm] = useState({
    repCode: '',
    repName: '',
    email: '',
    phone: '',
    companies: ['LISKO'] as string[],
    areas: [] as string[],
    productGroupName: '',
    assignedGroups: [] as string[],
    allItems: false,
    selectedProdCodes: [] as string[],
    dailyEmailTime: '17:00',
    autoEmailEnabled: true,
    status: 'active' as 'active' | 'inactive',
  });
  const [itemSearch, setItemSearch] = useState('');

  // Assign MR Target Modal
  const [showTargetModal, setShowTargetModal] = useState(false);
  const [targetForm, setTargetForm] = useState({
    id: undefined as string | undefined,
    repId: '',
    monthKey: defaultMonth,
    companies: ['LISKO'] as string[],
    areas: [] as string[],
    targetMode: 'both' as RepTargetMode,
    valueTargetPkr: '',
    notes: '',
    itemTargets: [] as SalesRepItemTargetLine[],
  });

  // Daily 5 PM Report Modal
  const [reportRep, setReportRep] = useState<SalesRep | null>(null);

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    sales.forEach((s) => {
      if (s.company) set.add(s.company.toUpperCase());
    });
    return Array.from(set);
  }, [companies, sales]);

  const availableAreas = useMemo(() => {
    const set = new Set<string>();
    sales.forEach((s) => {
      if (s.custAdd1) set.add(s.custAdd1);
      if (s.custAdd2 && s.custAdd2 !== s.custAdd1) set.add(s.custAdd2);
    });
    return Array.from(set).sort();
  }, [sales]);

  const catalogItems = useMemo(() => {
    const map = new Map<
      string,
      { prodCode: string; prodName: string; company: string; itemGroup: string; tpRate: number }
    >();
    itemRates.forEach((r) => {
      const comp = (r.company || 'LISKO').toUpperCase();
      map.set(r.prodCode, {
        prodCode: r.prodCode,
        prodName: r.prodName,
        company: comp,
        itemGroup: resolveItemGroup(r.prodCode, comp, groupLookup).itemGroup,
        tpRate: r.tpRate || 0,
      });
    });
    products.forEach((p) => {
      if (!map.has(p.sku)) {
        const comp = (p.category || 'LISKO').toUpperCase();
        map.set(p.sku, {
          prodCode: p.sku,
          prodName: p.name,
          company: comp,
          itemGroup: resolveItemGroup(p.sku, comp, groupLookup).itemGroup,
          tpRate: p.unitPrice || 0,
        });
      }
    });
    sales.forEach((s) => {
      const existing = map.get(s.prodCode);
      const comp = (s.company || 'LISKO').toUpperCase();
      if (!existing) {
        map.set(s.prodCode, {
          prodCode: s.prodCode,
          prodName: s.prodName,
          company: comp,
          itemGroup: resolveItemGroup(s.prodCode, comp, groupLookup).itemGroup,
          tpRate: s.tradePrice || 0,
        });
      } else if (existing.tpRate === 0 && s.tradePrice > 0) {
        existing.tpRate = s.tradePrice;
      }
    });
    return Array.from(map.values()).sort((a, b) => a.prodName.localeCompare(b.prodName));
  }, [sales, products, itemRates, groupLookup]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>([defaultMonth]);
    sales.forEach((s) => {
      if (s.monthKey) set.add(s.monthKey);
    });
    salesRepTargets.forEach((t) => {
      if (t.monthKey) set.add(t.monthKey);
    });
    return Array.from(set).sort().reverse();
  }, [sales, salesRepTargets, defaultMonth]);

  const isCustomRange = Boolean(fromDate || toDate);
  const periodLabel = isCustomRange
    ? `${fromDate || 'Start'} to ${toDate || 'Latest'}`
    : selectedMonth;

  const pacing = useMemo(() => getMonthPacing(selectedMonth), [selectedMonth]);

  const nowHourMin = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;

  // Evaluate each MR + Target for selectedMonth (or Custom Date Range)
  const repEvaluations = useMemo(() => {
    return salesReps.map((rep) => {
      const target = salesRepTargets.find(
        (t) => t.repId === rep.id && t.monthKey === selectedMonth
      );
      const companies = (target?.companies?.length ? target.companies : rep.companies).map((c) => c.toUpperCase());
      const areas = target?.areas?.length ? target.areas : rep.areas;
      const itemTargets = (target?.itemTargets || []).filter((it) =>
        doesItemMatchRepScope(it.prodCode, it.company, rep, groupLookup)
      );

      const matchingSales = sales.filter((s) => {
        const sDate = s.isoDate || s.date || '';
        if (isCustomRange) {
          if (fromDate && (!sDate || sDate < fromDate)) return false;
          if (toDate && (!sDate || sDate > toDate)) return false;
        } else if (s.monthKey !== selectedMonth) {
          return false;
        }
        const comp = (s.company || 'LISKO').toUpperCase();
        if (companies.length > 0 && !companies.includes(comp)) return false;
        if (areas.length > 0 && !areas.includes(s.custAdd1) && !areas.includes(s.custAdd2)) return false;
        if (!doesItemMatchRepScope(s.prodCode, s.company, rep, groupLookup)) {
          return false;
        }
        return true;
      });

      const achievedByProd = new Map<string, { packs: number; valuePkr: number; prodName: string }>();
      let totalAchievedPkr = 0;
      let totalAchievedPacks = 0;
      let todaySalesPkr = 0;

      matchingSales.forEach((s) => {
        totalAchievedPkr += s.netValue;
        totalAchievedPacks += s.unit;
        const sDate = s.isoDate || s.date || '';
        if (sDate === todayStr) {
          todaySalesPkr += s.netValue;
        }
        const prev = achievedByProd.get(s.prodCode) || { packs: 0, valuePkr: 0, prodName: s.prodName };
        prev.packs += s.unit;
        prev.valuePkr += s.netValue;
        achievedByProd.set(s.prodCode, prev);
      });

      const itemRows = itemTargets.map((it) => {
        const ach = achievedByProd.get(it.prodCode) || { packs: 0, valuePkr: 0, prodName: it.prodName };
        const unitPct = it.targetPacks > 0 ? Number(((ach.packs / it.targetPacks) * 100).toFixed(1)) : 0;
        const valPct = it.targetValuePkr > 0 ? Number(((ach.valuePkr / it.targetValuePkr) * 100).toFixed(1)) : unitPct;
        const pct = it.targetPacks > 0 ? unitPct : valPct;
        const remark = computePacingRemark(pct);
        const resolvedGrp = resolveItemGroup(it.prodCode, it.company, groupLookup);
        return {
          ...it,
          company: resolvedGrp.company || it.company,
          itemGroup: resolvedGrp.itemGroup || 'Unassigned',
          achievedPacks: ach.packs,
          achievedValuePkr: ach.valuePkr,
          unitPct,
          valPct,
          pct,
          remark,
        };
      });

      const totalTargetPacks = itemTargets.reduce((s, it) => s + it.targetPacks, 0);
      const effectiveValueTarget =
        (target?.valueTargetPkr || 0) > 0
          ? target!.valueTargetPkr
          : itemTargets.reduce((s, it) => s + it.targetValuePkr, 0);

      const overallPct =
        effectiveValueTarget > 0
          ? Number(((totalAchievedPkr / effectiveValueTarget) * 100).toFixed(1))
          : totalTargetPacks > 0
          ? Number(((totalAchievedPacks / totalTargetPacks) * 100).toFixed(1))
          : 0;

      const unitPct =
        totalTargetPacks > 0 ? Number(((totalAchievedPacks / totalTargetPacks) * 100).toFixed(1)) : 0;

      const overallRemark = computePacingRemark(overallPct);
      const plannedAreaToday = getScheduledAreaForDate(rep, todayStr);
      const isDueToday =
        rep.status === 'active' &&
        rep.autoEmailEnabled &&
        Boolean(rep.email) &&
        nowHourMin >= (rep.dailyEmailTime || '17:00') &&
        rep.lastEmailSentDate !== todayStr;

      return {
        rep,
        target,
        companies,
        areas,
        totalAchievedPkr,
        totalAchievedPacks,
        todaySalesPkr,
        totalTargetPacks,
        effectiveValueTarget,
        overallPct,
        unitPct,
        overallRemark,
        plannedAreaToday,
        itemRows,
        isDueToday,
      };
    });
  }, [salesReps, salesRepTargets, sales, selectedMonth, isCustomRange, fromDate, toDate, nowHourMin, todayStr, groupLookup]);

  const dueReps = useMemo(() => repEvaluations.filter((e) => e.isDueToday), [repEvaluations]);

  const openAddRepModal = (rep?: SalesRep) => {
    setFeedback(null);
    setItemSearch('');
    if (rep) {
      setEditingRep(rep);
      setRepForm({
        repCode: rep.repCode,
        repName: rep.repName,
        email: rep.email,
        phone: rep.phone || '',
        companies: rep.companies.length > 0 ? rep.companies : ['LISKO'],
        areas: rep.areas || [],
        productGroupName: rep.productGroupName || '',
        assignedGroups: rep.assignedGroups || [],
        allItems: rep.allItems,
        selectedProdCodes: rep.selectedProdCodes || [],
        dailyEmailTime: rep.dailyEmailTime || '17:00',
        autoEmailEnabled: rep.autoEmailEnabled,
        status: rep.status,
      });
    } else {
      setEditingRep(null);
      setRepForm({
        repCode: `MR-${String(salesReps.length + 1).padStart(2, '0')}`,
        repName: '',
        email: '',
        phone: '',
        companies: ['LISKO'],
        areas: [],
        productGroupName: '',
        assignedGroups: [],
        allItems: false,
        selectedProdCodes: [],
        dailyEmailTime: '17:00',
        autoEmailEnabled: true,
        status: 'active',
      });
    }
    setShowRepModal(true);
  };

  const handleSaveRep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repForm.repName.trim()) {
      setFeedback({ kind: 'error', text: 'Enter the MR / Sales Rep name.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await saveSalesRep(actor, {
        id: editingRep?.id,
        ...repForm,
      });
      setShowRepModal(false);
      setFeedback({ kind: 'success', text: `Saved MR profile for ${repForm.repName}.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save MR profile.' });
    } finally {
      setBusy(false);
    }
  };

  const openTargetModal = (rep: SalesRep, existingTarget?: SalesRepTarget) => {
    setFeedback(null);
    const baseCompanies = existingTarget?.companies?.length
      ? existingTarget.companies
      : rep.companies.length
      ? rep.companies
      : ['LISKO'];
    const baseAreas = existingTarget?.areas?.length ? existingTarget.areas : rep.areas;

    // Seed item target lines strictly scoped by assigned Item Groups (or selected items)
    let lines: SalesRepItemTargetLine[] = [];
    if (existingTarget && existingTarget.itemTargets.length > 0) {
      lines = existingTarget.itemTargets
        .filter((l) => doesItemMatchRepScope(l.prodCode, l.company, rep, groupLookup))
        .map((l) => ({ ...l }));
    } else {
      const assignedPool = catalogItems.filter((c) => {
        if (baseCompanies.length > 0 && !baseCompanies.includes(c.company)) return false;
        return doesItemMatchRepScope(c.prodCode, c.company, rep, groupLookup);
      });
      lines = assignedPool.map((c) => ({
        prodCode: c.prodCode,
        prodName: c.prodName,
        company: c.company,
        targetPacks: 100,
        targetValuePkr: Math.round(100 * (c.tpRate || 0)),
      }));
    }

    setTargetForm({
      id: existingTarget?.id,
      repId: rep.id,
      monthKey: existingTarget?.monthKey || selectedMonth,
      companies: baseCompanies,
      areas: baseAreas,
      targetMode: existingTarget?.targetMode || 'both',
      valueTargetPkr: existingTarget ? String(existingTarget.valueTargetPkr) : String(lines.reduce((s, l) => s + l.targetValuePkr, 0)),
      notes: existingTarget?.notes || '',
      itemTargets: lines,
    });
    setShowTargetModal(true);
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const rep = salesReps.find((r) => r.id === targetForm.repId);
    if (!rep) return;
    const computedValueSum = targetForm.itemTargets.reduce((s, l) => s + (Number(l.targetValuePkr) || 0), 0);
    const valTarget = Number(targetForm.valueTargetPkr) > 0 ? Number(targetForm.valueTargetPkr) : computedValueSum;

    setBusy(true);
    setFeedback(null);
    try {
      await saveSalesRepTarget(actor, {
        id: targetForm.id,
        repId: rep.id,
        repName: rep.repName,
        monthKey: targetForm.monthKey,
        companies: targetForm.companies,
        areas: targetForm.areas,
        targetMode: targetForm.targetMode,
        valueTargetPkr: valTarget,
        itemTargets: targetForm.itemTargets,
        notes: targetForm.notes,
      });
      setShowTargetModal(false);
      setFeedback({ kind: 'success', text: `Saved ${targetForm.monthKey} target for MR ${rep.repName}.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save MR target.' });
    } finally {
      setBusy(false);
    }
  };

  const buildReportText = (evalItem: (typeof repEvaluations)[number]) => {
    const { rep, companies, areas, totalAchievedPkr, effectiveValueTarget, overallPct, overallRemark, itemRows } = evalItem;
    const assignedGroupsText = formatAssignedGroupsLabel(rep.assignedGroups);
    const lines = [
      `${companyName} — Daily 5:00 PM MR Sales & Target Report`,
      `Date: ${todayStr} | Period: ${periodLabel} (Day ${pacing.elapsedDays}/${pacing.daysInMonth}, ${pacing.remainingDays} days left)`,
      `MR Name: ${rep.repName} (${rep.repCode})`,
      `Companies: ${companies.join(', ') || 'All'} | Item Groups: ${assignedGroupsText} | Areas: ${areas.join(', ') || 'All Areas'}`,
      `Overall Value: Achieved ${formatMoney(totalAchievedPkr, 'PKR')} / Target ${formatMoney(effectiveValueTarget, 'PKR')} (${overallPct}%)`,
      `Overall Remark: ${overallRemark.label}`,
      '',
      'Item-Wise Performance:',
    ];
    if (itemRows.length === 0) {
      lines.push('- No item-wise pack targets configured yet.');
    } else {
      itemRows.forEach((r, idx) => {
        lines.push(
          `${idx + 1}. ${r.prodName} (${r.prodCode}) [${r.company || 'LISKO'} / ${r.itemGroup || 'Unassigned'}]: ${r.achievedPacks} / ${r.targetPacks} packs (${r.pct}%) — ${r.remark.label}`
        );
      });
    }
    return lines.join('\n');
  };

  const activeReportEval = useMemo(
    () => (reportRep ? repEvaluations.find((e) => e.rep.id === reportRep.id) || null : null),
    [reportRep, repEvaluations]
  );

  const handleExportAutoMailExcel = async (onlyRepId?: string) => {
    const subset = onlyRepId
      ? repEvaluations.filter((e) => e.rep.id === onlyRepId)
      : repEvaluations;
    if (subset.length === 0) return;
    await exportAutoMailStyledExcel({
      filename: onlyRepId
        ? `automail_${subset[0].rep.repCode}_${periodLabel.replace(/\s+/g, '_')}`
        : `automail_mr_targets_${periodLabel.replace(/\s+/g, '_')}`,
      title: `${companyName} — Auto-Mail Target & Performance Report`,
      periodLabel: `Period: ${periodLabel} (As of ${todayStr})`,
      summaryRows: subset.map((e) => ({
        repCode: e.rep.repCode,
        repName: e.rep.repName,
        email: e.rep.email || '—',
        companies: e.companies.join(', ') || 'All',
        areas: e.areas.join(', ') || 'All Areas',
        plannedAreaToday: e.plannedAreaToday || '—',
        valueTargetPkr: e.effectiveValueTarget,
        achievedValuePkr: e.totalAchievedPkr,
        valuePct: e.overallPct,
        unitTargetPacks: e.totalTargetPacks,
        achievedPacks: e.totalAchievedPacks,
        unitPct: e.unitPct,
        todaySalesPkr: e.todaySalesPkr,
      })),
      itemRows: subset.flatMap((e) =>
        e.itemRows.map((it) => ({
          repName: e.rep.repName,
          prodCode: it.prodCode,
          prodName: it.prodName,
          company: it.company || 'LISKO',
          itemGroup: it.itemGroup || 'Unassigned',
          targetPacks: it.targetPacks,
          achievedPacks: it.achievedPacks,
          unitPct: it.unitPct,
          targetValuePkr: it.targetValuePkr,
          achievedValuePkr: it.achievedValuePkr,
          valuePct: it.valPct,
        }))
      ),
    });
  };

  const handleExportAll = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'MR Code',
      'MR Name',
      'Email',
      'Companies',
      'Assigned Groups',
      'Areas',
      'Period',
      'Target Packs',
      'Achieved Packs',
      'Target Value (PKR)',
      'Achieved Value (PKR)',
      'Achievement %',
      'Grade',
    ];
    const rows = repEvaluations.map((e) => [
      e.rep.repCode,
      e.rep.repName,
      e.rep.email || '—',
      e.companies.join(', '),
      formatAssignedGroupsLabel(e.rep.assignedGroups),
      e.areas.join(', ') || 'All',
      periodLabel,
      e.totalTargetPacks,
      e.totalAchievedPacks,
      Math.round(e.effectiveValueTarget),
      Math.round(e.totalAchievedPkr),
      `${e.overallPct}%`,
      e.overallRemark.label,
    ]);
    const file = `mr_targets_${periodLabel.replace(/\s+/g, '_')}`;
    const reportTitle = `MR Target & Pacing Report (${periodLabel})`;
    const subtitle = isCustomRange
      ? `Custom Date Range: ${periodLabel}`
      : `Day ${pacing.elapsedDays}/${pacing.daysInMonth} (${pacing.elapsedPct}% month elapsed)`;
    if (kind === 'excel') exportReportToExcel(file, 'MR Targets', headers, rows);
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

  const modalAvailableGroupOptions = useMemo(() => {
    const options: Array<{ key: string; company: string; groupName: string }> = [];
    const seen = new Set<string>();
    repForm.companies.forEach((comp) => {
      const cleanComp = comp.toUpperCase();
      (groupLookup.groupsByCompany[cleanComp] || []).forEach((grp) => {
        const key = encodeGroupKey(cleanComp, grp);
        if (key && !seen.has(key)) {
          seen.add(key);
          options.push({ key, company: cleanComp, groupName: grp });
        }
      });
    });
    repForm.assignedGroups.forEach((raw) => {
      if (raw && !seen.has(raw)) {
        const dec = decodeGroupKey(raw);
        seen.add(raw);
        options.push({
          key: raw,
          company: dec?.company || '',
          groupName: dec?.groupName || raw,
        });
      }
    });
    return options;
  }, [repForm.companies, repForm.assignedGroups, groupLookup]);

  const filteredCatalogForRep = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return catalogItems.filter((c) => {
      if (repForm.companies.length > 0 && !repForm.companies.includes(c.company)) return false;
      if (repForm.assignedGroups.length > 0) {
        const matchesGroup = doesItemMatchRepScope(
          c.prodCode,
          c.company,
          {
            companies: repForm.companies,
            assignedGroups: repForm.assignedGroups,
            allItems: true,
            selectedProdCodes: [],
          },
          groupLookup
        );
        if (!matchesGroup) return false;
      }
      if (!q) return true;
      return `${c.prodCode} ${c.prodName} ${c.company} ${c.itemGroup}`.toLowerCase().includes(q);
    });
  }, [catalogItems, repForm.companies, repForm.assignedGroups, itemSearch, groupLookup]);

  const targetModalRep = useMemo(
    () => salesReps.find((r) => r.id === targetForm.repId) || null,
    [salesReps, targetForm.repId]
  );

  const targetCatalogItems = useMemo(() => {
    return catalogItems.filter((c) => {
      if (targetForm.companies.length > 0 && !targetForm.companies.includes(c.company)) {
        return false;
      }
      return doesItemMatchRepScope(c.prodCode, c.company, targetModalRep, groupLookup);
    });
  }, [catalogItems, targetForm.companies, targetModalRep, groupLookup]);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            MR (Medical Sales Reps) · Item &amp; Value Targets · Daily 5:00 PM Report
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Assign Companies, Areas, and Product Groups/Items per MR, track % achievement with automatic pacing remarks, and send daily 5:00 PM email reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="Month"
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
          >
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                Target Month: {m}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="Custom From Date"
            title="Custom Sales From Date"
            className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="Custom To Date"
            title="Custom Sales To Date"
            className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
          />
          {isCustomRange && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
            >
              Clear Dates
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleExportAutoMailExcel()}
            disabled={repEvaluations.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-green-900 bg-green-100 hover:bg-green-200 border border-green-300 rounded-lg disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Auto-Mail Excel (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={() => handleExportAll('excel')}
            disabled={repEvaluations.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV/Excel</span>
          </button>

          <button
            type="button"
            onClick={() => handleExportAll('pdf')}
            disabled={repEvaluations.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={() => handleExportAll('whatsapp')}
            disabled={repEvaluations.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>WhatsApp PDF</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => openAddRepModal()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add MR / Boy</span>
            </button>
          )}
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

      {/* Month Pacing Summary + 5:00 PM Daily Email Alert */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Month Days Pacing</div>
          <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-1">
            Day {pacing.elapsedDays} / {pacing.daysInMonth} ({pacing.elapsedPct}%)
          </div>
          <div className="text-xs text-slate-500 mt-0.5">{pacing.remainingDays} days remaining</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Active MRs</div>
          <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-1">
            {salesReps.filter((r) => r.status === 'active').length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Configured for {selectedMonth}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total MR Value Target</div>
          <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-1">
            {formatMoney(repEvaluations.reduce((s, e) => s + e.effectiveValueTarget, 0), 'PKR')}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">5:00 PM Daily Email Queue</div>
          <div className={`font-mono text-lg font-semibold tabular-nums mt-1 ${dueReps.length > 0 ? 'text-amber-700' : 'text-green-700'}`}>
            {dueReps.length > 0 ? `${dueReps.length} Report Due` : 'Up to Date'}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Daily dispatch time: 17:00</div>
        </div>
      </div>

      {dueReps.length > 0 && (
        <section className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>5:00 PM Daily Email Reminder:</strong> {dueReps.map((d) => d.rep.repName).join(', ')}{' '}
              {dueReps.length === 1 ? 'report is' : 'reports are'} ready to send for {todayStr}.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReportRep(dueReps[0].rep)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-700 hover:bg-amber-800 text-white rounded-lg shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Open Daily Report</span>
          </button>
        </section>
      )}

      {/* MR Target Cards */}
      {repEvaluations.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <UserCheck className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900">No MRs Configured Yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click <strong>Add MR / Boy</strong> to add reps like Rifaqat or Abdul Rehman, assign LISKO/STERIES/UNIHEB items and areas, and set monthly targets.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {repEvaluations.map((ev) => {
            const { rep, target, companies, areas, totalAchievedPkr, effectiveValueTarget, overallPct, overallRemark, itemRows } = ev;
            const toneBg =
              overallRemark.tone === 'green'
                ? 'text-green-700'
                : overallRemark.tone === 'amber'
                ? 'text-amber-700'
                : 'text-red-700';
            const barColor =
              overallRemark.tone === 'green'
                ? 'bg-green-600'
                : overallRemark.tone === 'amber'
                ? 'bg-amber-600'
                : 'bg-red-600';

            return (
              <section key={rep.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500">{rep.repCode}</span>
                      <h3 className="text-base font-semibold text-slate-900">{rep.repName}</h3>
                      {rep.assignedGroups && rep.assignedGroups.length > 0 ? (
                        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                          Groups: {formatAssignedGroupsLabel(rep.assignedGroups)}
                        </span>
                      ) : rep.productGroupName ? (
                        <span className="text-xs text-slate-500">· Group: {rep.productGroupName}</span>
                      ) : null}
                      {rep.lastEmailSentDate === todayStr && (
                        <span className="inline-flex items-center gap-1 text-xs text-green-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Sent Today</span>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                      <span>Companies: <strong className="text-slate-700">{companies.join(', ') || 'All'}</strong></span>
                      <span>Item Scope: <strong className="text-slate-700">{rep.assignedGroups?.length ? `${rep.assignedGroups.length} Assigned Group(s)` : rep.allItems ? 'All Items' : `${rep.selectedProdCodes.length} Items`}</strong></span>
                      <span>Areas: <strong className="text-slate-700">{areas.join(', ') || 'All Areas'}</strong></span>
                      <span>Email ({rep.dailyEmailTime || '17:00'}): <strong className="font-mono text-slate-700">{rep.email || 'Not set'}</strong></span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setReportRep(rep)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>5 PM Daily Email</span>
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openTargetModal(rep, target)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                        >
                          <Target className="w-3.5 h-3.5" />
                          <span>{target ? 'Edit Target' : 'Assign Target'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openAddRepModal(rep)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          Edit MR
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            if (target) await deleteSalesRepTarget(actor, target.id, rep.repName);
                            await deleteSalesRep(actor, rep.id, rep.repName);
                            await onReload();
                            setBusy(false);
                          }}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-lg"
                          aria-label={`Delete ${rep.repName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Progress Strip */}
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">
                        Achieved: <strong className="font-mono text-slate-900">{formatMoney(totalAchievedPkr, 'PKR')}</strong> / Target:{' '}
                        <strong className="font-mono text-slate-900">{formatMoney(effectiveValueTarget, 'PKR')}</strong>
                      </span>
                      <span className={`font-mono font-semibold ${toneBg}`}>
                        {overallPct}% · {overallRemark.label}
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 rounded-sm overflow-hidden">
                      <div
                        className={`h-full ${barColor} transition-all`}
                        style={{ width: `${Math.min(100, Math.max(0, overallPct))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Item-Wise Breakdown */}
                {itemRows.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">Item</th>
                          <th className="py-2.5 px-4 font-medium">Company</th>
                          <th className="py-2.5 px-4 font-medium">Item Group</th>
                          <th className="py-2.5 px-4 font-medium text-right">Target Packs</th>
                          <th className="py-2.5 px-4 font-medium text-right">Achieved Packs</th>
                          <th className="py-2.5 px-4 font-medium text-right">Target Value</th>
                          <th className="py-2.5 px-4 font-medium text-right">Achieved Value</th>
                          <th className="py-2.5 px-4 font-medium text-right">%</th>
                          <th className="py-2.5 px-4 font-medium">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {itemRows.map((it) => {
                          const cls =
                            it.remark.tone === 'green'
                              ? 'text-green-700 font-semibold'
                              : it.remark.tone === 'amber'
                              ? 'text-amber-700 font-medium'
                              : 'text-red-700 font-semibold';
                          return (
                            <tr key={it.prodCode} className="hover:bg-slate-50">
                              <td className="py-2.5 px-4 font-medium text-slate-900">
                                {it.prodName} <span className="font-mono text-slate-400">({it.prodCode})</span>
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-600">{it.company || '—'}</td>
                              <td className="py-2.5 px-4 text-slate-700">{it.itemGroup || 'Unassigned'}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">{it.targetPacks}</td>
                              <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                                {it.achievedPacks}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                {formatMoney(it.targetValuePkr, 'PKR')}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                {formatMoney(it.achievedValuePkr, 'PKR')}
                              </td>
                              <td className={`py-2.5 px-4 text-right font-mono tabular-nums ${cls}`}>
                                {it.pct}%
                              </td>
                              <td className={`py-2.5 px-4 ${cls}`}>{it.remark.label}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Add / Edit MR Modal */}
      {showRepModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingRep ? `Edit MR: ${editingRep.repName}` : 'Add Medical Sales Rep (MR)'}
              </h3>
              <button type="button" onClick={() => setShowRepModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRep} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">MR / Boy Name</label>
                  <input
                    required
                    value={repForm.repName}
                    onChange={(e) => setRepForm({ ...repForm, repName: e.target.value })}
                    placeholder="e.g. Rifaqat / Abdul Rehman"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Short Code {editingRep ? '(Locked)' : ''}
                  </label>
                  <input
                    required
                    readOnly={Boolean(editingRep)}
                    disabled={Boolean(editingRep)}
                    value={repForm.repCode}
                    onChange={(e) => {
                      if (editingRep) return;
                      setRepForm({ ...repForm, repCode: e.target.value.toUpperCase() });
                    }}
                    placeholder="MR-01"
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-lg ${
                      editingRep
                        ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                        : 'border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Group Name (Optional)</label>
                  <input
                    value={repForm.productGroupName}
                    onChange={(e) => setRepForm({ ...repForm, productGroupName: e.target.value })}
                    placeholder="e.g. Lisko Cardio Group"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Daily Email Recipient (Gmail)</label>
                  <input
                    type="email"
                    value={repForm.email}
                    onChange={(e) => setRepForm({ ...repForm, email: e.target.value })}
                    placeholder="rifaqat@gmail.com or abdulrehman@gmail.com"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Daily Email Time</label>
                  <input
                    type="time"
                    value={repForm.dailyEmailTime}
                    onChange={(e) => setRepForm({ ...repForm, dailyEmailTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Companies Selection */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Assigned Companies</label>
                <div className="flex flex-wrap gap-2">
                  {availableCompanies.map((c) => {
                    const checked = repForm.companies.includes(c);
                    return (
                      <label
                        key={c}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          checked ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={checked}
                          onChange={() =>
                            setRepForm({
                              ...repForm,
                              companies: checked
                                ? repForm.companies.filter((x) => x !== c)
                                : [...repForm.companies, c],
                            })
                          }
                        />
                        <span>{c}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Assigned Item Groups (Strict Scope across Targets, Reports, & Mobile App) */}
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-blue-950">
                    Assigned Item Groups ({repForm.assignedGroups.length === 0 ? 'All Groups Allowed' : `${repForm.assignedGroups.length} Assigned`})
                  </label>
                  {repForm.assignedGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRepForm({ ...repForm, assignedGroups: [] })}
                      className="text-[11px] font-medium text-blue-800 hover:underline"
                    >
                      Clear Groups
                    </button>
                  )}
                </div>
                {modalAvailableGroupOptions.length === 0 ? (
                  <p className="text-[11px] text-blue-800">
                    No Item Groups defined for selected companies yet. Create Groups in <strong>Item List &amp; Groups (I1)</strong> first.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {modalAvailableGroupOptions.map((opt) => {
                      const checked = repForm.assignedGroups.includes(opt.key);
                      return (
                        <label
                          key={opt.key}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                            checked
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-700 border-blue-200 hover:bg-blue-100/50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={checked}
                            onChange={() =>
                              setRepForm({
                                ...repForm,
                                assignedGroups: checked
                                  ? repForm.assignedGroups.filter((g) => g !== opt.key)
                                  : [...repForm.assignedGroups, opt.key],
                              })
                            }
                          />
                          <span>
                            {opt.company ? `${opt.company}: ` : ''}
                            {opt.groupName}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                <p className="text-[11px] text-blue-900">
                  When 1 or more groups are assigned, this MR&apos;s Targets, Reports, and Mobile App strictly display ONLY items in those assigned groups.
                </p>
              </div>

              {/* Areas Selection */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Assigned Areas ({repForm.areas.length === 0 ? 'All Areas' : `${repForm.areas.length} selected`})
                </label>
                <div className="max-h-28 overflow-y-auto p-2.5 border border-slate-200 rounded-lg flex flex-wrap gap-2">
                  {availableAreas.length === 0 ? (
                    <span className="text-xs text-slate-400">Upload Sales CSV to see areas (Kohat, Hangu, etc.)</span>
                  ) : (
                    availableAreas.map((area) => {
                      const checked = repForm.areas.includes(area);
                      return (
                        <label
                          key={area}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border cursor-pointer ${
                            checked ? 'bg-blue-700 text-white border-blue-700' : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={checked}
                            onChange={() =>
                              setRepForm({
                                ...repForm,
                                areas: checked ? repForm.areas.filter((a) => a !== area) : [...repForm.areas, area],
                              })
                            }
                          />
                          <span>{area}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Items Selection */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={repForm.allItems}
                      onChange={(e) => setRepForm({ ...repForm, allItems: e.target.checked })}
                    />
                    <span>All Items of Selected Companies</span>
                  </label>
                  {!repForm.allItems && (
                    <input
                      type="text"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Filter items..."
                      className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  )}
                </div>

                {!repForm.allItems && (
                  <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    {filteredCatalogForRep.map((item) => {
                      const checked = repForm.selectedProdCodes.includes(item.prodCode);
                      return (
                        <label key={item.prodCode} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setRepForm({
                                ...repForm,
                                selectedProdCodes: checked
                                  ? repForm.selectedProdCodes.filter((p) => p !== item.prodCode)
                                  : [...repForm.selectedProdCodes, item.prodCode],
                              })
                            }
                          />
                          <span className="truncate">
                            {item.prodName} <span className="font-mono text-slate-400">({item.prodCode})</span>
                          </span>
                        </label>
                      );
                    })}
                    {filteredCatalogForRep.length === 0 && (
                      <div className="text-xs text-slate-400">No matching items found. Upload Sales/Stock or add SKUs first.</div>
                    )}
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={repForm.autoEmailEnabled}
                  onChange={(e) => setRepForm({ ...repForm, autoEmailEnabled: e.target.checked })}
                />
                <span>Include in Daily 5:00 PM Report Dispatch Queue</span>
              </label>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowRepModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : 'Save MR Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign MR Monthly Target Modal */}
      {showTargetModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                Assign Monthly Target — {salesReps.find((r) => r.id === targetForm.repId)?.repName}
              </h3>
              <button type="button" onClick={() => setShowTargetModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTarget} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Target Month</label>
                  <input
                    type="month"
                    required
                    value={targetForm.monthKey}
                    onChange={(e) => setTargetForm({ ...targetForm, monthKey: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Target Mode</label>
                  <select
                    value={targetForm.targetMode}
                    onChange={(e) => setTargetForm({ ...targetForm, targetMode: e.target.value as RepTargetMode })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="both">Item-Wise + Value-Wise</option>
                    <option value="item_wise">Item-Wise Packs Only</option>
                    <option value="value_wise">Value-Wise PKR Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Overall Value Target (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    value={targetForm.valueTargetPkr}
                    onChange={(e) => setTargetForm({ ...targetForm, valueTargetPkr: e.target.value })}
                    placeholder="e.g. 500000"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {targetForm.targetMode !== 'value_wise' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-slate-800">Item-Wise Target Lines (Packs &amp; TP Value)</span>
                      {targetModalRep?.assignedGroups && targetModalRep.assignedGroups.length > 0 && (
                        <div className="text-[11px] text-blue-700 font-medium">
                          Strict Group Scope: {formatAssignedGroupsLabel(targetModalRep.assignedGroups)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const first = targetCatalogItems[0];
                        if (!first) return;
                        setTargetForm({
                          ...targetForm,
                          itemTargets: [
                            ...targetForm.itemTargets,
                            {
                              prodCode: first.prodCode,
                              prodName: first.prodName,
                              company: first.company,
                              targetPacks: 100,
                              targetValuePkr: Math.round(100 * (first.tpRate || 0)),
                            },
                          ],
                        });
                      }}
                      disabled={targetCatalogItems.length === 0}
                      className="text-xs font-medium text-blue-700 hover:text-blue-800 disabled:opacity-40"
                    >
                      + Add Item Target
                    </button>
                  </div>

                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {targetForm.itemTargets.map((line, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <select
                          value={line.prodCode}
                          onChange={(e) => {
                            const found = targetCatalogItems.find((c) => c.prodCode === e.target.value) || catalogItems.find((c) => c.prodCode === e.target.value);
                            const next = [...targetForm.itemTargets];
                            const packs = next[idx].targetPacks;
                            next[idx] = {
                              prodCode: e.target.value,
                              prodName: found?.prodName || e.target.value,
                              company: found?.company || '',
                              targetPacks: packs,
                              targetValuePkr: found ? Math.round(packs * found.tpRate) : next[idx].targetValuePkr,
                            };
                            setTargetForm({ ...targetForm, itemTargets: next });
                          }}
                          className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          {targetCatalogItems.map((c) => (
                            <option key={c.prodCode} value={c.prodCode}>
                              {c.prodName} ({c.prodCode}){c.itemGroup ? ` · ${c.itemGroup}` : ''}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          value={line.targetPacks}
                          onChange={(e) => {
                            const packs = Math.max(0, Number(e.target.value) || 0);
                            const found = catalogItems.find((c) => c.prodCode === line.prodCode);
                            const next = [...targetForm.itemTargets];
                            next[idx].targetPacks = packs;
                            if (found && found.tpRate > 0) {
                              next[idx].targetValuePkr = Math.round(packs * found.tpRate);
                            }
                            setTargetForm({ ...targetForm, itemTargets: next });
                          }}
                          placeholder="Packs"
                          className="col-span-3 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                        <input
                          type="number"
                          min={0}
                          value={line.targetValuePkr}
                          onChange={(e) => {
                            const next = [...targetForm.itemTargets];
                            next[idx].targetValuePkr = Math.max(0, Number(e.target.value) || 0);
                            setTargetForm({ ...targetForm, itemTargets: next });
                          }}
                          placeholder="PKR"
                          className="col-span-3 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setTargetForm({
                              ...targetForm,
                              itemTargets: targetForm.itemTargets.filter((_, i) => i !== idx),
                            })
                          }
                          className="col-span-1 p-1.5 text-slate-400 hover:text-red-700"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  value={targetForm.notes}
                  onChange={(e) => setTargetForm({ ...targetForm, notes: e.target.value })}
                  placeholder="Optional instructions for MR"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowTargetModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : 'Save Monthly Target'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Daily 5:00 PM Email Preview & Dispatch Modal */}
      {activeReportEval && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  5:00 PM Daily Report — {activeReportEval.rep.repName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Recipient: <span className="font-mono text-slate-800">{activeReportEval.rep.email || 'No email set'}</span>
                </p>
              </div>
              <button type="button" onClick={() => setReportRep(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 whitespace-pre-wrap max-h-72 overflow-y-auto leading-relaxed">
              {buildReportText(activeReportEval)}
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportAutoMailExcel(activeReportEval.rep.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-green-900 bg-green-100 border border-green-300 rounded-lg hover:bg-green-200"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Auto-Mail Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(buildReportText(activeReportEval));
                      setCopiedReport(true);
                      setTimeout(() => setCopiedReport(false), 2000);
                    } catch {
                      setCopiedReport(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedReport ? 'Copied!' : 'Copy Text'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {activeReportEval.rep.email && (
                  <a
                    href={`mailto:${encodeURIComponent(activeReportEval.rep.email)}?subject=${encodeURIComponent(
                      `${companyName} Daily Sales Report (${todayStr}) - ${activeReportEval.rep.repName}`
                    )}&body=${encodeURIComponent(buildReportText(activeReportEval))}`}
                    onClick={() => {
                      if (canManage) {
                        markRepEmailDispatched(actor, activeReportEval.rep, todayStr).then(() => onReload());
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Open Email Client &amp; Send</span>
                  </a>
                )}

                {canManage && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      await markRepEmailDispatched(actor, activeReportEval.rep, todayStr);
                      await onReload();
                      setBusy(false);
                      setReportRep(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-green-800 bg-green-50 border border-green-200 hover:bg-green-100 rounded-lg"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Sent Today</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
