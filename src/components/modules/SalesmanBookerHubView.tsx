import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Smartphone,
  Target,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  BookerOrder,
  CCVDocument,
  CurrencyCode,
  DistributionSale,
  Expense,
  Invoice,
  InvoiceItem,
  ModuleId,
  MRSalarySlip,
  PartyLedgerNote,
  PharmaReturn,
  RecoveryVoucher,
  SalesmanDocument,
  SalesRep,
  StockBatch,
  UserProfile,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import { saveSalesRep, type ActorContext } from '../../lib/erpService';
import { SalesmanView, type SalesmanTabMode } from './SalesmanView';
import { InvoiceWiseReturnModal } from './InvoiceWiseReturnModal';

interface SalesmanBookerHubViewProps {
  profile: UserProfile;
  currency: CurrencyCode;
  companies: string[];
  salesmen: SalesmanDocument[];
  salesReps: SalesRep[];
  invoices: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  distributionSales: DistributionSale[];
  stockBatches?: StockBatch[];
  ccvs: CCVDocument[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  bookerOrders: BookerOrder[];
  salarySlips: MRSalarySlip[];
  expenses?: Expense[];
  pharmaReturns?: PharmaReturn[];
  onNavigateModule?: (mod: ModuleId) => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type HubTab = 'roster' | 'performance' | 'returns' | 'salesman_master' | 'bookers';

interface UnifiedMemberRow {
  key: string;
  source: 'salesman' | 'booker_rep';
  code: string;
  name: string;
  roleLabel: 'Salesman' | 'Booker' | 'Both' | 'Booker / MR';
  area: string;
  mobile: string;
  status: 'active' | 'inactive';
  invoiceCount: number;
  grossSales: number;
  orderCount: number;
  orderValue: number;
  returnCount: number;
  returnValue: number;
  recoveryTotal: number;
  netSales: number;
  invoicesList: Array<{
    invoiceNo: string;
    date: string;
    partyName: string;
    area: string;
    netValue: number;
  }>;
  salesRepRecord?: SalesRep;
}

function norm(v?: string | null): string {
  return (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function canonicalPersonKey(v?: string | null): string {
  let s = norm(v);
  if (!s) return '';
  // Strip numeric route/booker prefixes like "05-JAHANGIR KHAN" or "02 GUL TAJ"
  s = s.replace(/^\d+\s*[-_.]?\s*/, '');
  // Collapse minor AL-HARRAM spelling variants seen in historical bills
  if (s === 'gu taj' || s === 'gultaj') s = 'gul taj';
  if (s === 'ateq' || s === 'ateeq' || s === 'atiq') s = 'atiq';
  return s;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function downloadCsv(filename: string, rows: string[][]): void {
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SalesmanBookerHubView({
  profile,
  currency,
  companies,
  salesmen,
  salesReps,
  invoices,
  invoiceItemsById = {},
  distributionSales,
  stockBatches = [],
  ccvs,
  recoveryVouchers,
  partyLedgerNotes,
  bookerOrders,
  salarySlips,
  expenses = [],
  pharmaReturns = [],
  onNavigateModule,
  onRefresh,
  notify,
}: SalesmanBookerHubViewProps) {
  const actor: ActorContext = useMemo(
    () => ({ uid: profile.uid, displayName: profile.displayName, role: profile.role }),
    [profile.uid, profile.displayName, profile.role]
  );

  const [tab, setTab] = useState<HubTab>('roster');
  const [salesmanSubMode, setSalesmanSubMode] = useState<SalesmanTabMode>('list');
  const [roleFilter, setRoleFilter] = useState<'all' | 'Salesman' | 'Booker' | 'Both' | 'Booker / MR'>('all');
  const [areaFilter, setAreaFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  // Invoice-wise return modal
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnModalInvoiceNo, setReturnModalInvoiceNo] = useState('');
  const [returnModalCollector, setReturnModalCollector] = useState('');

  // Quick Add / Edit Booker / MR modal
  const [repModalOpen, setRepModalOpen] = useState(false);
  const [editingRep, setEditingRep] = useState<SalesRep | null>(null);
  const [repSaving, setRepSaving] = useState(false);
  const [repForm, setRepForm] = useState({
    repCode: '',
    repName: '',
    email: '',
    phone: '',
    areasText: '',
    selectedCompanies: [] as string[],
    status: 'active' as 'active' | 'inactive',
  });

  // Aggregate ALL AL-HARRAM ERP invoices + distributionSales + orders + returns + recoveries
  const statsByPersonName = useMemo(() => {
    const invMap = new Map<
      string,
      Map<string, { invoiceNo: string; date: string; partyName: string; area: string; netValue: number }>
    >();
    const displayLabelByKey = new Map<string, string>();
    const seenGlobalInvKeys = new Set<string>();
    const orderMap = new Map<string, { count: number; value: number }>();
    const retMap = new Map<string, { count: number; value: number }>();
    const recMap = new Map<string, number>();

    const repKeyById = new Map<string, string>();
    for (const rep of salesReps) {
      const k = canonicalPersonKey(rep.repName);
      if (k) {
        repKeyById.set(rep.id, k);
        displayLabelByKey.set(k, rep.repName);
      }
    }

    const rememberLabel = (key: string, raw: string) => {
      if (key && raw.trim() && !displayLabelByKey.has(key)) {
        displayLabelByKey.set(key, raw.trim());
      }
    };

    // 1. Official ERP Invoices (29 AL-HARRAM bills, etc.)
    for (const inv of invoices) {
      if (inv.status === 'void') continue;
      const rawName = (inv.salesmanName || inv.bookerName || 'Direct / Office').trim();
      const pKey = canonicalPersonKey(rawName) || 'direct / office';
      const invNo = (inv.invoiceNumber || '').trim();
      if (!invNo) continue;
      rememberLabel(pKey, rawName);
      seenGlobalInvKeys.add(norm(invNo));
      let personInvs = invMap.get(pKey);
      if (!personInvs) {
        personInvs = new Map();
        invMap.set(pKey, personInvs);
      }
      personInvs.set(invNo, {
        invoiceNo: invNo,
        date: inv.issueDate || '',
        partyName: inv.customerName || 'Party',
        area: inv.partyAddress || '',
        netValue: round2(Number(inv.totalAmount) || 0),
      });
    }

    // 2. Distribution Sales CSV / Ledger rows (skip invoiceNos already counted from ERP invoices)
    for (const s of distributionSales) {
      const rawName = (s.bookerName || 'Direct / Office').trim();
      const pKey = canonicalPersonKey(rawName) || 'direct / office';
      const invNo = (s.invoiceNo || '').trim();
      if (!invNo) continue;
      if (seenGlobalInvKeys.has(norm(invNo))) continue;
      rememberLabel(pKey, rawName);
      let personInvs = invMap.get(pKey);
      if (!personInvs) {
        personInvs = new Map();
        invMap.set(pKey, personInvs);
      }
      const existing = personInvs.get(invNo);
      const addVal = Number(s.netValue) || 0;
      if (existing) {
        existing.netValue = round2(existing.netValue + addVal);
      } else {
        personInvs.set(invNo, {
          invoiceNo: invNo,
          date: s.isoDate || s.date || '',
          partyName: s.custName || 'Party',
          area: s.custAdd2 || s.custAdd1 || '',
          netValue: round2(addVal),
        });
      }
    }

    for (const o of bookerOrders) {
      if (o.status === 'cancelled') continue;
      const pKey = (o.repId && repKeyById.get(o.repId)) || canonicalPersonKey(o.bookerName);
      if (!pKey) continue;
      rememberLabel(pKey, o.bookerName || pKey);
      const cur = orderMap.get(pKey) || { count: 0, value: 0 };
      cur.count += 1;
      cur.value = round2(cur.value + (Number(o.totalTpValue) || 0));
      orderMap.set(pKey, cur);
    }

    for (const r of pharmaReturns) {
      if (r.returnType !== 'sales_return' || r.status === 'rejected') continue;
      const pKey = canonicalPersonKey(r.collectedByName);
      if (!pKey) continue;
      rememberLabel(pKey, r.collectedByName || pKey);
      const cur = retMap.get(pKey) || { count: 0, value: 0 };
      cur.count += 1;
      cur.value = round2(cur.value + (Number(r.totalAmount) || 0));
      retMap.set(pKey, cur);
    }

    for (const v of recoveryVouchers) {
      if (v.status === 'cancelled') continue;
      const pKey = canonicalPersonKey(v.salesmanName);
      if (!pKey) continue;
      rememberLabel(pKey, v.salesmanName || pKey);
      recMap.set(pKey, round2((recMap.get(pKey) || 0) + (Number(v.totalAmount) || 0)));
    }

    return { invMap, orderMap, retMap, recMap, displayLabelByKey };
  }, [invoices, distributionSales, bookerOrders, pharmaReturns, recoveryVouchers, salesReps]);

  const unifiedRows = useMemo<UnifiedMemberRow[]>(() => {
    const rows: UnifiedMemberRow[] = [];
    const seenKeys = new Set<string>();

    const buildMetrics = (nameOrKey: string) => {
      const key = canonicalPersonKey(nameOrKey);
      const invObj = statsByPersonName.invMap.get(key);
      const invoicesList = invObj
        ? Array.from(invObj.values()).sort((a, b) => b.date.localeCompare(a.date))
        : [];
      const grossSales = round2(invoicesList.reduce((s, i) => s + i.netValue, 0));
      const ord = statsByPersonName.orderMap.get(key) || { count: 0, value: 0 };
      const ret = statsByPersonName.retMap.get(key) || { count: 0, value: 0 };
      const recoveryTotal = statsByPersonName.recMap.get(key) || 0;
      return {
        invoiceCount: invoicesList.length,
        grossSales,
        orderCount: ord.count,
        orderValue: ord.value,
        returnCount: ret.count,
        returnValue: ret.value,
        recoveryTotal,
        netSales: round2(grossSales - ret.value),
        invoicesList,
      };
    };

    for (const sm of salesmen) {
      const key = canonicalPersonKey(sm.name);
      const m = buildMetrics(sm.name);
      seenKeys.add(key);
      rows.push({
        key: `sm:${sm.id}`,
        source: 'salesman',
        code: sm.salesmanCode || '-',
        name: sm.name,
        roleLabel: sm.type || 'Salesman',
        area: sm.areaRoute || 'General',
        mobile: sm.mobile || '-',
        status: sm.status === 'inactive' ? 'inactive' : 'active',
        ...m,
      });
    }

    for (const rep of salesReps) {
      const key = canonicalPersonKey(rep.repName);
      if (seenKeys.has(key)) {
        const existing = rows.find((r) => canonicalPersonKey(r.name) === key);
        if (existing) {
          existing.salesRepRecord = rep;
          if (existing.roleLabel === 'Salesman') existing.roleLabel = 'Both';
        }
        continue;
      }
      seenKeys.add(key);
      const m = buildMetrics(rep.repName);
      rows.push({
        key: `rep:${rep.id}`,
        source: 'booker_rep',
        code: rep.repCode || '-',
        name: rep.repName,
        roleLabel: 'Booker / MR',
        area: (rep.areas || []).join(', ') || 'General',
        mobile: rep.phone || '-',
        status: rep.status === 'inactive' ? 'inactive' : 'active',
        salesRepRecord: rep,
        ...m,
      });
    }

    // Include ALL active sellers present in AL-HARRAM ERP invoices / distributionSales / recovery / orders
    const allDataKeys = new Set<string>([
      ...statsByPersonName.invMap.keys(),
      ...statsByPersonName.orderMap.keys(),
      ...statsByPersonName.recMap.keys(),
    ]);
    for (const dk of allDataKeys) {
      if (!dk || seenKeys.has(dk)) continue;
      seenKeys.add(dk);
      const label = statsByPersonName.displayLabelByKey.get(dk) || dk.toUpperCase();
      const m = buildMetrics(dk);
      const firstArea = m.invoicesList.find((i) => i.area)?.area || 'General';
      rows.push({
        key: `data:${dk}`,
        source: 'salesman',
        code: 'AUTO',
        name: label,
        roleLabel: m.orderCount > 0 && m.invoiceCount === 0 ? 'Booker' : 'Salesman',
        area: firstArea,
        mobile: '-',
        status: 'active',
        ...m,
      });
    }

    return rows.sort((a, b) => b.grossSales - a.grossSales || b.orderValue - a.orderValue || a.name.localeCompare(b.name));
  }, [salesmen, salesReps, statsByPersonName]);

  const allAreas = useMemo(() => {
    const set = new Set<string>();
    for (const r of unifiedRows) {
      if (r.area && r.area !== 'General') {
        r.area
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
          .forEach((a) => set.add(a));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [unifiedRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedRows.filter((r) => {
      if (roleFilter !== 'all' && r.roleLabel !== roleFilter) return false;
      if (areaFilter !== 'all' && !r.area.toLowerCase().includes(areaFilter.toLowerCase())) return false;
      if (q) {
        const hay = `${r.code} ${r.name} ${r.roleLabel} ${r.area} ${r.mobile}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [unifiedRows, roleFilter, areaFilter, search]);

  const kpis = useMemo(() => {
    const salesmanCount = unifiedRows.filter((r) => r.roleLabel === 'Salesman' || r.roleLabel === 'Both').length;
    const bookerCount = unifiedRows.filter(
      (r) => r.roleLabel === 'Booker' || r.roleLabel === 'Booker / MR' || r.roleLabel === 'Both'
    ).length;
    const totalSales = round2(unifiedRows.reduce((s, r) => s + r.grossSales, 0));
    const totalOrdersVal = round2(bookerOrders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + (Number(o.totalTpValue) || 0), 0));
    const pendingReturns = pharmaReturns.filter((r) => r.returnType === 'sales_return' && r.status === 'pending');
    const pendingReturnsVal = round2(pendingReturns.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0));
    return {
      salesmanCount,
      bookerCount,
      totalSales,
      totalOrdersCount: bookerOrders.filter((o) => o.status !== 'cancelled').length,
      totalOrdersVal,
      pendingReturnsCount: pendingReturns.length,
      pendingReturnsVal,
    };
  }, [unifiedRows, bookerOrders, pharmaReturns]);

  const invoiceReturnsGrouped = useMemo(() => {
    const map = new Map<
      string,
      {
        invoiceNo: string;
        partyName: string;
        collectorName: string;
        date: string;
        itemsCount: number;
        totalQty: number;
        totalAmount: number;
        pendingCount: number;
        approvedCount: number;
      }
    >();
    const q = search.trim().toLowerCase();
    for (const r of pharmaReturns) {
      if (r.returnType !== 'sales_return') continue;
      const invNo = (r.soldRefInvoice || r.refNo || 'NO-INV').trim();
      if (q) {
        const hay = `${invNo} ${r.partyName} ${r.collectedByName || ''} ${r.prodName} ${r.batchCode || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const key = `${norm(invNo)}|${norm(r.partyName)}`;
      const cur = map.get(key) || {
        invoiceNo: invNo,
        partyName: r.partyName,
        collectorName: r.collectedByName || '-',
        date: r.returnDate,
        itemsCount: 0,
        totalQty: 0,
        totalAmount: 0,
        pendingCount: 0,
        approvedCount: 0,
      };
      cur.itemsCount += 1;
      cur.totalQty += Number(r.verifiedQty ?? r.qty) || 0;
      cur.totalAmount = round2(cur.totalAmount + (Number(r.totalAmount) || 0));
      if (r.status === 'pending') cur.pendingCount += 1;
      if (r.status === 'approved' || r.status === 'settled') cur.approvedCount += 1;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [pharmaReturns, search]);

  const openInvoiceReturn = (invoiceNo = '', collectorName = '') => {
    setReturnModalInvoiceNo(invoiceNo);
    setReturnModalCollector(collectorName);
    setReturnModalOpen(true);
  };

  const openAddBookerModal = (rep?: SalesRep) => {
    if (rep) {
      setEditingRep(rep);
      setRepForm({
        repCode: rep.repCode || '',
        repName: rep.repName || '',
        email: rep.email || '',
        phone: rep.phone || '',
        areasText: (rep.areas || []).join(', '),
        selectedCompanies: [...(rep.companies || [])],
        status: rep.status || 'active',
      });
    } else {
      setEditingRep(null);
      setRepForm({
        repCode: `BK-${String(salesReps.length + 1).padStart(3, '0')}`,
        repName: '',
        email: '',
        phone: '',
        areasText: '',
        selectedCompanies: companies.slice(0, 3),
        status: 'active',
      });
    }
    setRepModalOpen(true);
  };

  const handleSaveBookerRep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repForm.repName.trim()) {
      notify('Booker / MR Name required hai.', 'error');
      return;
    }
    setRepSaving(true);
    try {
      const areas = repForm.areasText
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      await saveSalesRep(actor, {
        id: editingRep?.id,
        repCode: repForm.repCode.trim() || `BK-${Date.now().toString().slice(-4)}`,
        repName: repForm.repName.trim(),
        email: repForm.email.trim() || `${repForm.repCode.trim().toLowerCase() || 'booker'}@local.erp`,
        phone: repForm.phone.trim() || undefined,
        companies: repForm.selectedCompanies.length ? repForm.selectedCompanies : companies.slice(0, 1),
        areas,
        allItems: editingRep ? editingRep.allItems : true,
        selectedProdCodes: editingRep ? editingRep.selectedProdCodes : [],
        dailyEmailTime: editingRep?.dailyEmailTime || '17:00',
        autoEmailEnabled: editingRep?.autoEmailEnabled || false,
        status: repForm.status,
      });
      await onRefresh();
      setRepModalOpen(false);
      notify(`${editingRep ? 'Updated' : 'Created'} Booker / MR "${repForm.repName.trim()}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save Booker / MR.', 'error');
    } finally {
      setRepSaving(false);
    }
  };

  const handleExportRoster = () => {
    const header = [
      'Code',
      'Name',
      'Role',
      'Area/Route',
      'Mobile',
      'Status',
      'Invoices',
      'Gross Sales',
      'Orders',
      'Order Value',
      'Returns',
      'Return Value',
      'Net Sales',
      'Recovery',
    ];
    const body = filteredRows.map((r) => [
      r.code,
      r.name,
      r.roleLabel,
      r.area,
      r.mobile,
      r.status,
      String(r.invoiceCount),
      String(r.grossSales),
      String(r.orderCount),
      String(r.orderValue),
      String(r.returnCount),
      String(r.returnValue),
      String(r.netSales),
      String(r.recoveryTotal),
    ]);
    downloadCsv(`salesman-booker-hub-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...body]);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Salesman + Booker Unified Module</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ek hi jagah par Salesman, Order Booker / MR roster, invoice-wise sales, recovery aur invoice-wise sales return.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openInvoiceReturn('', '')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>+ Invoice-Wise Return</span>
          </button>
          <button
            type="button"
            onClick={() => openAddBookerModal()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ Add Booker / MR</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSalesmanSubMode('new');
              setTab('salesman_master');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>+ New Salesman</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">Salesmen</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900">{kpis.salesmanCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">Bookers / MRs</div>
          <div className="mt-1 font-mono text-xl font-bold text-indigo-700">{kpis.bookerCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">Combined Gross Sales</div>
          <div className="mt-1 font-mono text-base font-bold text-emerald-700">
            {formatMoney(kpis.totalSales, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-slate-500">Booker Orders</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-bold text-slate-900">{kpis.totalOrdersCount}</span>
            <span className="font-mono text-xs font-semibold text-slate-600">
              {formatMoney(kpis.totalOrdersVal, currency)}
            </span>
          </div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-3">
          <div className="text-[11px] font-semibold text-amber-800">Pending Sales Returns</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-lg font-bold text-amber-900">{kpis.pendingReturnsCount}</span>
            <span className="font-mono text-xs font-semibold text-amber-700">
              {formatMoney(kpis.pendingReturnsVal, currency)}
            </span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {([
            { id: 'roster', label: 'Combined Roster', icon: Users },
            { id: 'performance', label: 'Performance & Invoices', icon: BarChart3 },
            { id: 'returns', label: `Invoice Returns (${invoiceReturnsGrouped.length})`, icon: RotateCcw },
            { id: 'bookers', label: `Bookers / MRs (${salesReps.length})`, icon: ShoppingBag },
            { id: 'salesman_master', label: 'Salesman Master & Reports', icon: UserCheck },
          ] as Array<{ id: HubTab; label: string; icon: typeof Users }>).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {onNavigateModule && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onNavigateModule('mr_targets')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
            >
              <Target className="w-3 h-3" />
              <span>MR Targets</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('booker')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50"
            >
              <Smartphone className="w-3 h-3" />
              <span>Booker Portal</span>
            </button>
          </div>
        )}
      </div>

      {/* Filters (shared for Roster / Performance / Returns) */}
      {(tab === 'roster' || tab === 'performance' || tab === 'returns') && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, area, invoice, mobile..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          {tab !== 'returns' && (
            <>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Roles</option>
                <option value="Salesman">Salesman</option>
                <option value="Booker">Booker</option>
                <option value="Both">Both (Salesman + Booker)</option>
                <option value="Booker / MR">Booker / MR</option>
              </select>
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Areas</option>
                {allAreas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleExportRoster}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* TAB 1: COMBINED ROSTER */}
      {tab === 'roster' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Code</th>
                <th className="py-2.5 px-3">Name</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Area / Route</th>
                <th className="py-2.5 px-3">Mobile</th>
                <th className="py-2.5 px-3 text-right">Invoices</th>
                <th className="py-2.5 px-3 text-right">Gross Sales</th>
                <th className="py-2.5 px-3 text-right">Orders</th>
                <th className="py-2.5 px-3 text-right">Returns</th>
                <th className="py-2.5 px-3 text-right">Net Sales</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-slate-500">
                    Koi Salesman ya Booker nahi mila. Upar se naya add karein.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono font-semibold text-slate-700">{row.code}</td>
                    <td className="py-2 px-3 font-semibold text-slate-900">{row.name}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          row.roleLabel === 'Both'
                            ? 'bg-purple-100 text-purple-800'
                            : row.roleLabel === 'Salesman'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-indigo-100 text-indigo-800'
                        }`}
                      >
                        {row.roleLabel}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-600">{row.area}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{row.mobile}</td>
                    <td className="py-2 px-3 text-right font-mono">{row.invoiceCount}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">
                      {formatMoney(row.grossSales, currency)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-indigo-700">{row.orderCount}</td>
                    <td className="py-2 px-3 text-right font-mono text-rose-700">
                      {formatMoney(row.returnValue, currency)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                      {formatMoney(row.netSales, currency)}
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          row.status === 'active'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openInvoiceReturn('', row.name)}
                        className="px-2 py-1 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 mr-1"
                      >
                        Return
                      </button>
                      {row.salesRepRecord ? (
                        <button
                          type="button"
                          onClick={() => openAddBookerModal(row.salesRepRecord)}
                          className="p-1 text-slate-500 hover:text-slate-900"
                          title="Edit Booker / MR"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSalesmanSubMode('list');
                            setTab('salesman_master');
                          }}
                          className="p-1 text-slate-500 hover:text-slate-900"
                          title="Open Salesman Master"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 2: PERFORMANCE & INVOICE DRILLDOWN */}
      {tab === 'performance' && (
        <div className="space-y-2.5">
          {filteredRows.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              No matching records found.
            </div>
          ) : (
            filteredRows.map((row) => {
              const isOpen = expandedKey === row.key;
              return (
                <div key={row.key} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpandedKey(isOpen ? null : row.key)}
                    className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-slate-500" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-500" />
                      )}
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {row.name}{' '}
                          <span className="font-mono text-[10px] font-normal text-slate-500">({row.code})</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {row.roleLabel} · {row.area} · {row.invoiceCount} invoices
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                      <div>
                        <span className="text-[10px] text-slate-400 block">Gross Sales</span>
                        <span className="font-semibold text-slate-900">{formatMoney(row.grossSales, currency)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">Returns</span>
                        <span className="font-semibold text-rose-700">{formatMoney(row.returnValue, currency)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">Net Sales</span>
                        <span className="font-bold text-emerald-700">{formatMoney(row.netSales, currency)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">Recovery</span>
                        <span className="font-semibold text-indigo-700">{formatMoney(row.recoveryTotal, currency)}</span>
                      </div>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-200 bg-slate-50/50 p-3">
                      {row.invoicesList.length === 0 ? (
                        <div className="text-xs text-slate-500 py-3 text-center">
                          Is Salesman / Booker ke against abhi koi distribution invoice linked nahi hai.
                        </div>
                      ) : (
                        <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                              <tr>
                                <th className="py-1.5 px-3">Invoice #</th>
                                <th className="py-1.5 px-3">Date</th>
                                <th className="py-1.5 px-3">Party</th>
                                <th className="py-1.5 px-3">Area</th>
                                <th className="py-1.5 px-3 text-right">Net Value</th>
                                <th className="py-1.5 px-3 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {row.invoicesList.slice(0, 40).map((inv) => (
                                <tr key={inv.invoiceNo} className="hover:bg-slate-50">
                                  <td className="py-1.5 px-3 font-mono font-bold text-slate-900">{inv.invoiceNo}</td>
                                  <td className="py-1.5 px-3 font-mono text-slate-600">{inv.date}</td>
                                  <td className="py-1.5 px-3 text-slate-800">{inv.partyName}</td>
                                  <td className="py-1.5 px-3 text-slate-500">{inv.area || '-'}</td>
                                  <td className="py-1.5 px-3 text-right font-mono font-semibold">
                                    {formatMoney(inv.netValue, currency)}
                                  </td>
                                  <td className="py-1.5 px-3 text-right">
                                    <button
                                      type="button"
                                      onClick={() => openInvoiceReturn(inv.invoiceNo, row.name)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      <span>Return Invoice</span>
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: INVOICE-WISE RETURNS LOG */}
      {tab === 'returns' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Invoice #</th>
                <th className="py-2.5 px-3">Latest Date</th>
                <th className="py-2.5 px-3">Party</th>
                <th className="py-2.5 px-3">Salesman / Booker</th>
                <th className="py-2.5 px-3 text-right">Items</th>
                <th className="py-2.5 px-3 text-right">Total Packs</th>
                <th className="py-2.5 px-3 text-right">Total Value</th>
                <th className="py-2.5 px-3">Pending / Approved</th>
                <th className="py-2.5 px-3 text-right">Add More</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoiceReturnsGrouped.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    Abhi koi invoice-wise sales return entry nahi hai. Upar se <strong>+ Invoice-Wise Return</strong> click karein.
                  </td>
                </tr>
              ) : (
                invoiceReturnsGrouped.map((g) => (
                  <tr key={`${g.invoiceNo}-${g.partyName}`} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono font-bold text-slate-900">{g.invoiceNo}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{g.date}</td>
                    <td className="py-2 px-3 font-medium text-slate-800">{g.partyName}</td>
                    <td className="py-2 px-3 text-slate-700">{g.collectorName}</td>
                    <td className="py-2 px-3 text-right font-mono">{g.itemsCount}</td>
                    <td className="py-2 px-3 text-right font-mono">{g.totalQty}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">
                      {formatMoney(g.totalAmount, currency)}
                    </td>
                    <td className="py-2 px-3">
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 mr-1">
                        {g.pendingCount} Pending
                      </span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {g.approvedCount} Approved
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right">
                      {g.invoiceNo !== 'NO-INV' && (
                        <button
                          type="button"
                          onClick={() => openInvoiceReturn(g.invoiceNo, g.collectorName === '-' ? '' : g.collectorName)}
                          className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100"
                        >
                          + Return
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 4: BOOKERS / MRS */}
      {tab === 'bookers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900">Order Bookers / MRs</h3>
            <button
              type="button"
              onClick={() => openAddBookerModal()}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Booker / MR</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                <tr>
                  <th className="py-2 px-3">Code</th>
                  <th className="py-2 px-3">Name</th>
                  <th className="py-2 px-3">Phone</th>
                  <th className="py-2 px-3">Companies</th>
                  <th className="py-2 px-3">Areas</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {salesReps.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Koi Booker / MR add nahi hua. Upar <strong>Add Booker / MR</strong> click karein.
                    </td>
                  </tr>
                ) : (
                  salesReps.map((rep) => (
                    <tr key={rep.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-700">{rep.repCode}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900">{rep.repName}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">{rep.phone || '-'}</td>
                      <td className="py-2 px-3 text-slate-600">{(rep.companies || []).join(', ') || 'All'}</td>
                      <td className="py-2 px-3 text-slate-600">{(rep.areas || []).join(', ') || '-'}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            rep.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {rep.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => openAddBookerModal(rep)}
                          className="p-1 text-slate-500 hover:text-slate-900"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: SALESMAN MASTER (Embedded) */}
      {tab === 'salesman_master' && (
        <SalesmanView
          mode={salesmanSubMode}
          onModeChange={setSalesmanSubMode}
          profile={profile}
          salesmen={salesmen}
          salesReps={salesReps}
          invoices={invoices}
          distributionSales={distributionSales}
          ccvs={ccvs}
          recoveryVouchers={recoveryVouchers}
          partyLedgerNotes={partyLedgerNotes}
          bookerOrders={bookerOrders}
          salarySlips={salarySlips}
          expenses={expenses}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}

      {/* Add / Edit Booker / MR Modal */}
      {repModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {editingRep ? 'Edit Booker / MR' : 'Add New Booker / MR'}
              </h3>
              <button type="button" onClick={() => setRepModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBookerRep} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Booker Code</label>
                  <input
                    required
                    value={repForm.repCode}
                    onChange={(e) => setRepForm({ ...repForm, repCode: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={repForm.status}
                    onChange={(e) => setRepForm({ ...repForm, status: e.target.value as 'active' | 'inactive' })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  required
                  value={repForm.repName}
                  onChange={(e) => setRepForm({ ...repForm, repName: e.target.value })}
                  placeholder="Booker / MR Name"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone / Mobile</label>
                  <input
                    value={repForm.phone}
                    onChange={(e) => setRepForm({ ...repForm, phone: e.target.value })}
                    placeholder="03xx-xxxxxxx"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email (Optional)</label>
                  <input
                    type="email"
                    value={repForm.email}
                    onChange={(e) => setRepForm({ ...repForm, email: e.target.value })}
                    placeholder="booker@company.com"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Assigned Areas / Routes (comma separated)</label>
                <input
                  value={repForm.areasText}
                  onChange={(e) => setRepForm({ ...repForm, areasText: e.target.value })}
                  placeholder="e.g. Gulshan, Nazimabad, Saddar"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              {companies.length > 0 && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Companies</label>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 border border-slate-200 rounded-lg">
                    {companies.map((c) => {
                      const active = repForm.selectedCompanies.includes(c);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            setRepForm((prev) => ({
                              ...prev,
                              selectedCompanies: active
                                ? prev.selectedCompanies.filter((x) => x !== c)
                                : [...prev.selectedCompanies, c],
                            }))
                          }
                          className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRepModalOpen(false)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={repSaving}
                  className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold disabled:opacity-60"
                >
                  {repSaving ? 'Saving...' : 'Save Booker / MR'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invoice-Wise Sales Return Modal */}
      <InvoiceWiseReturnModal
        open={returnModalOpen}
        onClose={() => setReturnModalOpen(false)}
        actor={actor}
        currency={currency}
        distributionSales={distributionSales}
        invoices={invoices}
        invoiceItemsById={invoiceItemsById}
        stockBatches={stockBatches}
        existingReturns={pharmaReturns}
        salesmen={salesmen}
        salesReps={salesReps}
        initialInvoiceNo={returnModalInvoiceNo}
        initialCollectorName={returnModalCollector}
        onSaved={async (msg) => {
          await onRefresh();
          notify(msg, 'success');
        }}
      />
    </div>
  );
}
