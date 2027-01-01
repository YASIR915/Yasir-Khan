import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  FileSpreadsheet,
  Filter,
  History,
  Lock,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Truck,
  Unlock,
  X,
} from 'lucide-react';
import {
  AvailabilityDocument,
  CCVDocument,
  CCVInvoiceLock,
  CCVInvoiceRef,
  CCVMenuLabel,
  CCVPermissionKey,
  CCVStatus,
  CurrencyCode,
  Customer,
  DistributionSale,
  Invoice,
  InvoiceItem,
  ItemNetRate,
  ModuleId,
  Product,
  SalesmanDocument,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { SalesmanSelect } from '../SalesmanSelect';
import { ActorContext } from '../../lib/erpService';
import { useAuth } from '../../context/AuthContext';
import {
  aggregateCcvReportGroup,
  buildConsolidatedStockSummary,
  buildCcvInvoicePool,
  CCV_PENDING_HANDOVER_STATUSES,
  CCV_STATUS_ORDER,
  CCVReportType,
  filterCcvsForReport,
  filterEligibleCcvInvoices,
  getCcvPrintStats,
} from '../../lib/ccvEngine';
import {
  cancelCCV,
  createCCV,
  fetchInvoiceItemsMapForCCV,
  getLocalCcvPrintMeta,
  reopenCCV,
  updateCCVDetails,
  updateCCVWarehouseStatus,
} from '../../lib/ccvService';
import {
  isDevotechInvoiceId,
  synthesizeInvoiceItemsFromDistributionSales,
} from '../../lib/devotechPersistence';
import {
  exportCcvReportExcel,
  exportCcvReportPdf,
} from '../../lib/ccvExport';
import { canAccessModule, formatMoney, hasCcvPermission } from '../../lib/rbac';
import { CCVPrintPreviewModal } from './ccv/CCVPrintPreviewModal';
import { CCVHandoverModal } from './ccv/CCVHandoverModal';
import { ReceivingProofModal, ReceivingProofViewerData } from '../ReceivingProofCapture';

interface CCVModuleViewProps {
  activeModule: ModuleId;
  role: UserRole;
  actor: ActorContext;
  ccvPermissions?: CCVPermissionKey[];
  allowedModules?: ModuleId[];
  ccvLabel?: CCVMenuLabel;
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  invoiceItemsById: Record<string, InvoiceItem[]>;
  onLoadedInvoiceItems?: (map: Record<string, InvoiceItem[]>) => void;
  itemRates: ItemNetRate[];
  products: Product[];
  stockBatches?: StockBatch[];
  salesReps: SalesRep[];
  salesmen?: SalesmanDocument[];
  ccvs: CCVDocument[];
  ccvInvoiceLocks: CCVInvoiceLock[];
  availabilities?: AvailabilityDocument[];
  onNavigate: (mod: ModuleId) => void;
  onReload: () => Promise<void>;
}

const REPORT_TABS: Array<{ id: CCVReportType; label: string }> = [
  { id: 'ccv_wise', label: 'CCV-wise' },
  { id: 'salesman_wise', label: 'Salesman-wise' },
  { id: 'area_wise', label: 'Area-wise' },
  { id: 'date_wise', label: 'Date-wise' },
  { id: 'pending_handover', label: 'Pending Handover' },
  { id: 'receiver_wise', label: 'Receiver-wise' },
  { id: 'unassigned_invoices', label: 'Unassigned Invoices' },
];

const STATUS_BADGE_MAP: Record<CCVStatus, string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-300',
  Generated: 'bg-blue-50 text-blue-800 border-blue-200',
  'Sent to Warehouse': 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Received: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  Picking: 'bg-amber-50 text-amber-800 border-amber-300',
  Ready: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Handed Over': 'bg-emerald-700 text-white border-emerald-800',
  Cancelled: 'bg-red-50 text-red-700 border-red-200',
};

function fmtNum(val: number): string {
  return Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function CCVModuleView({
  activeModule,
  role,
  actor,
  ccvPermissions,
  allowedModules,
  ccvLabel = 'CCV',
  companyName,
  currency,
  companies,
  customers,
  distributionSales,
  invoices,
  invoiceItemsById,
  onLoadedInvoiceItems,
  itemRates,
  products,
  stockBatches = [],
  salesReps,
  salesmen = [],
  ccvs,
  ccvInvoiceLocks,
  availabilities = [],
  onNavigate,
  onReload,
}: CCVModuleViewProps) {
  const { isOnline, isOfflineSession } = useAuth();
  const isOfflineBlocked = !isOnline || isOfflineSession;
  const canCreate = hasCcvPermission(role, 'ccv_create', ccvPermissions);
  const canEdit = hasCcvPermission(role, 'ccv_edit', ccvPermissions);
  const canCancel = hasCcvPermission(role, 'ccv_cancel', ccvPermissions);
  const canPrint = hasCcvPermission(role, 'ccv_print', ccvPermissions);
  const canHandover = hasCcvPermission(role, 'ccv_handover', ccvPermissions);
  const canReopen = hasCcvPermission(role, 'ccv_reopen', ccvPermissions);

  // Lazy-fetch native manual invoice items for Admin if any are missing
  const [loadingManualItems, setLoadingManualItems] = useState(false);
  useEffect(() => {
    if (role !== 'admin' || invoices.length === 0 || !onLoadedInvoiceItems) return;
    const missingInvoices = invoices.filter(
      (inv) => inv.status !== 'void' && inv.status !== 'draft' && !invoiceItemsById[inv.id]
    );
    if (missingInvoices.length === 0) return;

    const devoMap: Record<string, InvoiceItem[]> = {};
    const fsMissingIds: string[] = [];
    for (const inv of missingInvoices) {
      if (isDevotechInvoiceId(inv.id)) {
        devoMap[inv.id] = synthesizeInvoiceItemsFromDistributionSales(inv, distributionSales);
      } else {
        fsMissingIds.push(inv.id);
      }
    }
    if (Object.keys(devoMap).length > 0) {
      onLoadedInvoiceItems(devoMap);
    }
    if (fsMissingIds.length === 0) return;

    let active = true;
    setLoadingManualItems(true);
    fetchInvoiceItemsMapForCCV(fsMissingIds)
      .then((map) => {
        if (active && Object.keys(map).length > 0) {
          onLoadedInvoiceItems(map);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingManualItems(false);
      });
    return () => {
      active = false;
    };
  }, [role, invoices, distributionSales, invoiceItemsById, onLoadedInvoiceItems]);

  // Edit / New CCV State
  const [editingCcv, setEditingCcv] = useState<CCVDocument | null>(null);
  const [ccvDate, setCcvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [ccvArea, setCcvArea] = useState('');
  const [ccvSalesman, setCcvSalesman] = useState('');
  const [ccvSalesmanObj, setCcvSalesmanObj] = useState<SalesmanDocument | null>(null);
  const [ccvRemarks, setCcvRemarks] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [savingCcv, setSavingCcv] = useState(false);

  // Invoice selection combinable filters
  const [invSalesmanFilter, setInvSalesmanFilter] = useState('all');
  const [invAreaFilter, setInvAreaFilter] = useState('');
  const [invDateFrom, setInvDateFrom] = useState('');
  const [invDateTo, setInvDateTo] = useState('');
  const [invRangeFrom, setInvRangeFrom] = useState('');
  const [invRangeTo, setInvRangeTo] = useState('');
  const [invManualNos, setInvManualNos] = useState('');
  const [invSearch, setInvSearch] = useState('');

  // Unassigned screen checkbox selection
  const [unassignedSelectedKeys, setUnassignedSelectedKeys] = useState<string[]>([]);

  // List / Pending / Handed Over filters
  const [listSearch, setListSearch] = useState('');
  const [listStatusFilter, setListStatusFilter] = useState<CCVStatus | 'ALL'>('ALL');
  const [listDateFrom, setListDateFrom] = useState('');
  const [listDateTo, setListDateTo] = useState('');
  const [listSalesmanFilter, setListSalesmanFilter] = useState('all');
  const [listAreaFilter, setListAreaFilter] = useState('');

  // Reports State
  const [reportTab, setReportTab] = useState<CCVReportType>('ccv_wise');
  const [repDateFrom, setRepDateFrom] = useState('');
  const [repDateTo, setRepDateTo] = useState('');
  const [repSalesman, setRepSalesman] = useState('all');
  const [repArea, setRepArea] = useState('');
  const [repStatus, setRepStatus] = useState<CCVStatus | 'ALL'>('ALL');

  // Shared Modals & Feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [previewCcv, setPreviewCcv] = useState<CCVDocument | null>(null);
  const [handoverTarget, setHandoverTarget] = useState<CCVDocument | null>(null);
  const [proofViewer, setProofViewer] = useState<ReceivingProofViewerData | null>(null);
  const [historyTarget, setHistoryTarget] = useState<CCVDocument | null>(null);
  const [reasonModal, setReasonModal] = useState<{
    mode: 'cancel' | 'reopen';
    ccv: CCVDocument;
  } | null>(null);
  const [reasonInput, setReasonInput] = useState('');
  const [reasonBusy, setReasonBusy] = useState(false);

  // Build strict pool of unassigned invoices + pending Availability/Handcarry slips
  const invoicePool = useMemo(
    () =>
      buildCcvInvoicePool({
        distributionSales,
        invoices: role === 'admin' ? invoices : [],
        availabilities: role === 'admin' || role === 'manager' ? availabilities : [],
        invoiceItemsById,
        itemRates,
        products,
        customers,
        activeLocks: ccvInvoiceLocks,
        ccvs,
        editingCcvId: editingCcv?.id,
      }),
    [distributionSales, role, invoices, availabilities, invoiceItemsById, itemRates, products, customers, ccvInvoiceLocks, ccvs, editingCcv?.id]
  );

  const uniqueSalesmen = useMemo(() => {
    const set = new Set<string>();
    salesReps.forEach((r) => {
      if (r.repName) set.add(r.repName.trim());
    });
    invoicePool.allInvoices.forEach((i) => {
      if (i.salesmanName && i.salesmanName !== 'Unassigned') set.add(i.salesmanName.trim());
    });
    ccvs.forEach((c) => {
      if (c.salesmanName && c.salesmanName !== 'Unassigned') set.add(c.salesmanName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [salesReps, invoicePool.allInvoices, ccvs]);

  const uniqueAreas = useMemo(() => {
    const set = new Set<string>();
    salesReps.forEach((r) => (r.areas || []).forEach((a) => a && set.add(a.trim())));
    invoicePool.allInvoices.forEach((i) => i.area && set.add(i.area.trim()));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [salesReps, invoicePool.allInvoices]);

  const filteredEligibleInvoices = useMemo(
    () =>
      filterEligibleCcvInvoices(invoicePool.eligibleInvoices, {
        salesman: invSalesmanFilter,
        area: invAreaFilter,
        dateFrom: invDateFrom,
        dateTo: invDateTo,
        invoiceRangeFrom: invRangeFrom,
        invoiceRangeTo: invRangeTo,
        invoiceNumbersManual: invManualNos,
        search: invSearch,
      }),
    [
      invoicePool.eligibleInvoices,
      invSalesmanFilter,
      invAreaFilter,
      invDateFrom,
      invDateTo,
      invRangeFrom,
      invRangeTo,
      invManualNos,
      invSearch,
    ]
  );

  const selectedInvoiceObjs = useMemo(() => {
    const byKey = new Map<string, CCVInvoiceRef>();
    for (const inv of invoicePool.eligibleInvoices) byKey.set(inv.invoiceKey, inv);
    if (editingCcv) {
      for (const inv of editingCcv.invoices || []) {
        if (!byKey.has(inv.invoiceKey)) byKey.set(inv.invoiceKey, inv);
      }
    }
    return selectedKeys.map((k) => byKey.get(k)).filter(Boolean) as CCVInvoiceRef[];
  }, [invoicePool.eligibleInvoices, editingCcv, selectedKeys]);

  const liveDraftSummary = useMemo(
    () => buildConsolidatedStockSummary(selectedInvoiceObjs, companies, { stockBatches, products }),
    [selectedInvoiceObjs, companies, stockBatches, products]
  );

  const pendingCcvCount = useMemo(
    () => ccvs.filter((c) => CCV_PENDING_HANDOVER_STATUSES.has(c.status)).length,
    [ccvs]
  );
  const handedOverCount = useMemo(
    () => ccvs.filter((c) => c.status === 'Handed Over').length,
    [ccvs]
  );

  const filteredCcvList = useMemo(() => {
    let base = ccvs;
    if (activeModule === 'ccv_pending') {
      base = base.filter((c) => CCV_PENDING_HANDOVER_STATUSES.has(c.status));
    } else if (activeModule === 'ccv_handed_over') {
      base = base.filter((c) => c.status === 'Handed Over');
    } else if (listStatusFilter !== 'ALL') {
      base = base.filter((c) => c.status === listStatusFilter);
    }

    return base.filter((c) => {
      if (listDateFrom && c.ccvDate < listDateFrom) return false;
      if (listDateTo && c.ccvDate > listDateTo) return false;
      if (listSalesmanFilter !== 'all' && c.salesmanName.toLowerCase() !== listSalesmanFilter.toLowerCase()) {
        return false;
      }
      if (listAreaFilter && !c.area.toLowerCase().includes(listAreaFilter.toLowerCase())) {
        return false;
      }
      if (listSearch.trim()) {
        const q = listSearch.trim().toLowerCase();
        const hay = `${c.ccvNumber} ${c.area} ${c.salesmanName} ${c.handover?.receiverName || ''} ${c.remarks || ''} ${(c.invoices || []).map((i) => i.invoiceNo).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    ccvs,
    activeModule,
    listStatusFilter,
    listDateFrom,
    listDateTo,
    listSalesmanFilter,
    listAreaFilter,
    listSearch,
  ]);

  // Report computations
  const reportCcvs = useMemo(() => {
    const filtered = filterCcvsForReport(ccvs, {
      dateFrom: repDateFrom,
      dateTo: repDateTo,
      salesman: repSalesman,
      area: repArea,
      status: repStatus,
    });
    if (reportTab === 'pending_handover') {
      return filtered.filter((c) => CCV_PENDING_HANDOVER_STATUSES.has(c.status));
    }
    if (reportTab === 'receiver_wise') {
      return filtered.filter((c) => c.status === 'Handed Over');
    }
    return filtered;
  }, [ccvs, repDateFrom, repDateTo, repSalesman, repArea, repStatus, reportTab]);

  const reportGroupedRows = useMemo(() => {
    if (reportTab === 'salesman_wise') return aggregateCcvReportGroup(reportCcvs, 'salesman');
    if (reportTab === 'area_wise') return aggregateCcvReportGroup(reportCcvs, 'area');
    if (reportTab === 'date_wise') return aggregateCcvReportGroup(reportCcvs, 'date');
    if (reportTab === 'receiver_wise') return aggregateCcvReportGroup(reportCcvs, 'receiver');
    return [];
  }, [reportTab, reportCcvs]);

  const reportUnassignedInvoices = useMemo(
    () =>
      filterEligibleCcvInvoices(invoicePool.eligibleInvoices, {
        salesman: repSalesman,
        area: repArea,
        dateFrom: repDateFrom,
        dateTo: repDateTo,
      }),
    [invoicePool.eligibleInvoices, repSalesman, repArea, repDateFrom, repDateTo]
  );

  // Handlers
  const resetBuilderForm = () => {
    setEditingCcv(null);
    setCcvDate(new Date().toISOString().slice(0, 10));
    setCcvArea('');
    setCcvSalesman('');
    setCcvRemarks('');
    setSelectedKeys([]);
  };

  const resetInvoiceFilters = () => {
    setInvSalesmanFilter('all');
    setInvAreaFilter('');
    setInvDateFrom('');
    setInvDateTo('');
    setInvRangeFrom('');
    setInvRangeTo('');
    setInvManualNos('');
    setInvSearch('');
  };

  const toggleSelectInvoice = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const allFilteredSelected =
    filteredEligibleInvoices.length > 0 &&
    filteredEligibleInvoices.every((inv) => selectedKeys.includes(inv.invoiceKey));

  const toggleSelectAllFiltered = () => {
    const visibleKeys = filteredEligibleInvoices.map((i) => i.invoiceKey);
    if (allFilteredSelected) {
      const visibleSet = new Set(visibleKeys);
      setSelectedKeys((prev) => prev.filter((k) => !visibleSet.has(k)));
    } else {
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...visibleKeys])));
    }
  };

  // Auto-infer area & salesman in New CCV header if blank when invoices are picked
  useEffect(() => {
    if (selectedInvoiceObjs.length === 0) return;
    if (!ccvArea.trim()) {
      const firstArea = selectedInvoiceObjs.find((i) => i.area && i.area !== 'Unassigned Area')?.area;
      if (firstArea) setCcvArea(firstArea);
    }
    if (!ccvSalesman.trim()) {
      const firstRep = selectedInvoiceObjs.find((i) => i.salesmanName && i.salesmanName !== 'Unassigned')?.salesmanName;
      if (firstRep) setCcvSalesman(firstRep);
    }
  }, [selectedInvoiceObjs, ccvArea, ccvSalesman]);

  const handleSaveCcv = async (targetStatus: 'Draft' | 'Generated' | 'Sent to Warehouse') => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (isOfflineBlocked) {
      setErrorMsg('CCV creation and invoice locking require an active online connection.');
      return;
    }
    if (selectedInvoiceObjs.length === 0) {
      setErrorMsg('Select at least one unassigned invoice before saving.');
      return;
    }
    if (targetStatus !== 'Draft' && liveDraftSummary.missingBatchCount > 0) {
      const missingNames = liveDraftSummary.companies
        .flatMap((sec) => sec.items)
        .filter((it) => !it.batch || !it.expiry)
        .slice(0, 3)
        .map((it) => it.prodName)
        .join(', ');
      setErrorMsg(
        `Batch Number & Expiry lazmi hain: ${liveDraftSummary.missingBatchCount} item(s) missing (${missingNames}). Pehle invoice/stock batch mein Batch aur Expiry add karein.`
      );
      return;
    }

    setSavingCcv(true);
    try {
      if (editingCcv) {
        const res = await updateCCVDetails(actor, editingCcv, {
          ccvDate,
          area: ccvArea.trim() || 'All Areas',
          salesmanId: ccvSalesmanObj?.id,
          salesmanCode: ccvSalesmanObj?.salesmanCode,
          salesmanName: ccvSalesmanObj?.name || ccvSalesman.trim() || 'Unassigned',
          remarks: ccvRemarks.trim() || undefined,
          status: targetStatus,
          invoices: selectedInvoiceObjs,
          ccvPermissions,
        });
        setSuccessMsg(
          `Updated ${res.ccv.ccvNumber} (${res.ccv.status}) with ${res.ccv.invoiceCount} invoice(s).${
            res.notification ? ' Warehouse notified.' : ''
          }`
        );
        resetBuilderForm();
        await onReload();
        onNavigate('ccv_list');
      } else {
        const res = await createCCV(actor, {
          ccvDate,
          area: ccvArea.trim() || 'All Areas',
          salesmanId: ccvSalesmanObj?.id,
          salesmanCode: ccvSalesmanObj?.salesmanCode,
          salesmanName: ccvSalesmanObj?.name || ccvSalesman.trim() || 'Unassigned',
          remarks: ccvRemarks.trim() || undefined,
          status: targetStatus,
          invoices: selectedInvoiceObjs,
          ccvPermissions,
        });
        setSuccessMsg(
          `Created ${res.ccv.ccvNumber} (${res.ccv.status}) with ${res.ccv.invoiceCount} invoice(s).${
            res.notification ? ' Warehouse notification delivered.' : ''
          }`
        );
        resetBuilderForm();
        await onReload();
        setPreviewCcv(res.ccv);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save CCV.');
    } finally {
      setSavingCcv(false);
    }
  };

  const handleEditExistingCcv = (ccv: CCVDocument) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setEditingCcv(ccv);
    setCcvDate(ccv.ccvDate);
    setCcvArea(ccv.area);
    setCcvSalesman(ccv.salesmanName);
    setCcvRemarks(ccv.remarks || '');
    setSelectedKeys((ccv.invoices || []).map((i) => i.invoiceKey));
    onNavigate('ccv_new');
  };

  const handleSendToWarehouse = async (ccv: CCVDocument) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateCCVWarehouseStatus(actor, ccv, 'Sent to Warehouse', undefined, ccvPermissions);
      setSuccessMsg(`${ccv.ccvNumber} sent to Warehouse Queue.`);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send CCV to Warehouse.');
    }
  };

  const handleSubmitReasonModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal) return;
    setErrorMsg(null);
    setReasonBusy(true);
    try {
      if (reasonModal.mode === 'cancel') {
        const res = await cancelCCV(actor, reasonModal.ccv, reasonInput, ccvPermissions);
        setSuccessMsg(
          `Cancelled ${res.ccvNumber}. Its ${res.invoiceCount} invoice(s) are now unassigned and eligible again.`
        );
      } else {
        const res = await reopenCCV(actor, reasonModal.ccv, reasonInput, ccvPermissions);
        setSuccessMsg(`Reopened locked ${res.ccvNumber} back to Ready status.`);
      }
      setReasonModal(null);
      setReasonInput('');
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setReasonBusy(false);
    }
  };

  const handleStartCcvFromUnassigned = () => {
    if (unassignedSelectedKeys.length === 0) return;
    resetBuilderForm();
    setSelectedKeys([...unassignedSelectedKeys]);
    setUnassignedSelectedKeys([]);
    onNavigate('ccv_new');
  };

  const allSubTabs: Array<{ id: ModuleId; label: string; count?: number }> = [
    { id: 'ccv_new', label: editingCcv ? `Edit ${editingCcv.ccvNumber}` : `New ${ccvLabel}` },
    { id: 'ccv_list', label: `${ccvLabel} List`, count: ccvs.length },
    { id: 'ccv_pending', label: 'Pending Handover', count: pendingCcvCount },
    { id: 'ccv_handed_over', label: 'Handed Over', count: handedOverCount },
    { id: 'ccv_unassigned', label: 'Unassigned Invoices', count: invoicePool.eligibleInvoices.length },
    { id: 'ccv_reports', label: 'Reports' },
    { id: 'ccv_warehouse', label: 'Warehouse Queue' },
    { id: 'item_ledger', label: 'Item Ledger' },
  ];
  const subTabs = allSubTabs.filter((tab) => {
    if ((tab.id === 'ccv_new' || tab.id === 'ccv_unassigned') && !canCreate) return false;
    return canAccessModule(role, tab.id, allowedModules);
  });
  const canOpenWarehouseReceipts = canAccessModule(role, 'warehouse_receipts', allowedModules);

  return (
    <div>
      <div className="space-y-5 print:hidden">
      {/* Sub-navigation Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {subTabs.map((tab) => {
            const active = activeModule === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigate(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                      active ? 'bg-slate-700 text-slate-100' : 'bg-white text-slate-600 border border-slate-200'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canOpenWarehouseReceipts && (
            <button
              type="button"
              onClick={() => onNavigate('warehouse_receipts')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-50 text-blue-900 border border-blue-200 hover:bg-blue-100 rounded-lg"
            >
              <span>Warehouse GRN Receipts &amp; Expiry</span>
            </button>
          )}
          <div className="text-[11px] text-slate-500 font-medium flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-emerald-700" />
            <span>{canCreate ? `Strict Rule Active: 1 Invoice = 1 Active ${ccvLabel}` : `View / Handover / Reports Only (Create Blocked)`}</span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{errorMsg}</span>
          </span>
          <button type="button" onClick={() => setErrorMsg(null)} aria-label="Dismiss error" className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{successMsg}</span>
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} aria-label="Dismiss notice" className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== 1. NEW / EDIT CCV SCREEN ==================== */}
      {activeModule === 'ccv_new' && !canCreate && (
        <section className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center space-y-2">
          <Lock className="w-6 h-6 text-amber-700 mx-auto" />
          <h2 className="text-sm font-bold text-amber-950">Creating New {ccvLabel} is Restricted</h2>
          <p className="text-xs text-amber-900 max-w-md mx-auto">
            Your Warehouse account can view Queue, Pending Handover, Handed Over, {ccvLabel} List, and all Reports (plus Handover &amp; Print), but cannot create new {ccvLabel}s.
          </p>
        </section>
      )}
      {activeModule === 'ccv_new' && canCreate && (
        <div className="space-y-5">
          {/* Header Fields Card */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingCcv ? `Edit ${ccvLabel}: ${editingCcv.ccvNumber}` : `Create New ${ccvLabel} (Consolidated Challan Voucher)`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Group unassigned invoices into one {ccvLabel}. Items are automatically consolidated by Company and sorted A–Z.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {editingCcv && (
                  <button
                    type="button"
                    onClick={resetBuilderForm}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Switch to New {ccvLabel}
                  </button>
                )}
              </div>
            </div>

            {!canCreate && !editingCcv && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>You do not have CCV Create permission. Contact your Administrator in Team &amp; Access.</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div>
                <label htmlFor="ccv-number-ro" className="block text-xs font-medium text-slate-700 mb-1">
                  {ccvLabel} Number (Auto)
                </label>
                <input
                  id="ccv-number-ro"
                  type="text"
                  readOnly
                  value={editingCcv ? editingCcv.ccvNumber : `Auto (${ccvLabel}-${ccvDate.slice(0, 4) || '2026'}-00001)`}
                  className="w-full px-3 py-2 text-xs font-mono font-semibold bg-slate-100 border border-slate-300 rounded-lg text-slate-700"
                />
              </div>

              <div>
                <label htmlFor="ccv-date-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Date *
                </label>
                <input
                  id="ccv-date-input"
                  type="date"
                  value={ccvDate}
                  onChange={(e) => setCcvDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label htmlFor="ccv-area-input" className="block text-xs font-medium text-slate-700 mb-1">
                  Area
                </label>
                <input
                  id="ccv-area-input"
                  type="text"
                  list="ccv-area-suggestions"
                  value={ccvArea}
                  onChange={(e) => setCcvArea(e.target.value)}
                  placeholder="e.g. Kohat / Peshawar"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <datalist id="ccv-area-suggestions">
                  {uniqueAreas.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Salesman / Booker (Master List)
                </label>
                {salesmen.length > 0 ? (
                  <SalesmanSelect
                    salesmen={salesmen}
                    valueId={ccvSalesmanObj?.id || editingCcv?.salesmanId}
                    fallbackName={ccvSalesman}
                    allowClear
                    placeholder="Select SM Code - Name..."
                    onChange={(s) => {
                      setCcvSalesmanObj(s);
                      setCcvSalesman(s ? s.name : '');
                    }}
                  />
                ) : (
                  <select
                    value={ccvSalesman}
                    onChange={(e) => setCcvSalesman(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Select Salesman (or add in Salesman Master) --</option>
                    {uniqueSalesmen.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label htmlFor="ccv-status-ro" className="block text-xs font-medium text-slate-700 mb-1">
                  Status
                </label>
                <input
                  id="ccv-status-ro"
                  type="text"
                  readOnly
                  value={editingCcv ? editingCcv.status : 'New (Draft / Generate)'}
                  className="w-full px-3 py-2 text-xs font-medium bg-slate-100 border border-slate-300 rounded-lg text-slate-700"
                />
              </div>

              <div>
                <label htmlFor="ccv-created-by-ro" className="block text-xs font-medium text-slate-700 mb-1">
                  Created By
                </label>
                <input
                  id="ccv-created-by-ro"
                  type="text"
                  readOnly
                  value={editingCcv ? editingCcv.createdByName : actor.displayName}
                  className="w-full px-3 py-2 text-xs font-medium bg-slate-100 border border-slate-300 rounded-lg text-slate-700"
                />
              </div>
            </div>

            <div>
              <label htmlFor="ccv-remarks-input" className="block text-xs font-medium text-slate-700 mb-1">
                Remarks / Dispatch Instructions
              </label>
              <input
                id="ccv-remarks-input"
                type="text"
                maxLength={500}
                value={ccvRemarks}
                onChange={(e) => setCcvRemarks(e.target.value)}
                placeholder="Optional packing, route, van, or priority instructions..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </section>

          {/* Combinable Eligible Invoice Filters + Selection */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Filter className="w-4 h-4 text-slate-600" />
                      <span>Select Unassigned Eligible Invoices</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Showing {filteredEligibleInvoices.length} unassigned of {invoicePool.eligibleInvoices.length} eligible
                      {Object.keys(invoicePool.assignedByInvoiceKey).length > 0
                        ? ` (${Object.keys(invoicePool.assignedByInvoiceKey).length} already locked in active ${ccvLabel}s excluded)`
                        : ''}
                      {loadingManualItems ? ' · Loading invoice lines...' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={resetInvoiceFilters}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                  >
                    Reset Filters
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label htmlFor="flt-salesman" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Salesman / Booker
                    </label>
                    <select
                      id="flt-salesman"
                      value={invSalesmanFilter}
                      onChange={(e) => setInvSalesmanFilter(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="all">All Salesmen</option>
                      {uniqueSalesmen.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="flt-area" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Area
                    </label>
                    <input
                      id="flt-area"
                      type="text"
                      value={invAreaFilter}
                      onChange={(e) => setInvAreaFilter(e.target.value)}
                      placeholder="Filter area..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label htmlFor="flt-date-from" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Date From
                    </label>
                    <input
                      id="flt-date-from"
                      type="date"
                      value={invDateFrom}
                      onChange={(e) => setInvDateFrom(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label htmlFor="flt-date-to" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Date To
                    </label>
                    <input
                      id="flt-date-to"
                      type="date"
                      value={invDateTo}
                      onChange={(e) => setInvDateTo(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label htmlFor="flt-inv-from" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Inv # From
                    </label>
                    <input
                      id="flt-inv-from"
                      type="text"
                      value={invRangeFrom}
                      onChange={(e) => setInvRangeFrom(e.target.value)}
                      placeholder="e.g. 1001"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label htmlFor="flt-inv-to" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Inv # To
                    </label>
                    <input
                      id="flt-inv-to"
                      type="text"
                      value={invRangeTo}
                      onChange={(e) => setInvRangeTo(e.target.value)}
                      placeholder="e.g. 1020"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label htmlFor="flt-inv-manual" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Manual Inv Nos
                    </label>
                    <input
                      id="flt-inv-manual"
                      type="text"
                      value={invManualNos}
                      onChange={(e) => setInvManualNos(e.target.value)}
                      placeholder="101, 104, 108"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label htmlFor="flt-inv-search" className="block text-[11px] font-medium text-slate-600 mb-0.5">
                      Search Customer / No
                    </label>
                    <input
                      id="flt-inv-search"
                      type="text"
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                      placeholder="Party or code..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[460px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                    <tr className="text-slate-600 font-semibold">
                      <th className="py-2.5 px-3 w-10">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          aria-label="Select all filtered invoices"
                        />
                      </th>
                      <th className="py-2.5 px-3">Invoice No</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Area</th>
                      <th className="py-2.5 px-3">Salesman</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEligibleInvoices.map((inv) => {
                      const checked = selectedKeys.includes(inv.invoiceKey);
                      return (
                        <tr
                          key={inv.invoiceKey}
                          className={checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'}
                        >
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectInvoice(inv.invoiceKey)}
                              aria-label={`Select invoice ${inv.invoiceNo}`}
                            />
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {inv.invoiceNo}
                            {inv.source === 'availability' && (
                              <span className="ml-1.5 text-[10px] font-sans font-semibold text-amber-700">
                                Availability (Pending)
                              </span>
                            )}
                            <span className="block text-[10px] font-normal text-slate-400">
                              {inv.items.length} item(s)
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{inv.invoiceDate}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{inv.custName}</td>
                          <td className="py-2 px-3 text-slate-600">{inv.area}</td>
                          <td className="py-2 px-3 text-slate-600">{inv.salesmanName}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                            {formatMoney(inv.amount, currency)}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredEligibleInvoices.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                          No unassigned eligible invoices match these filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Right: Live Company-Separated Consolidated Stock Preview & Save Actions */}
            <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="pb-3 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Consolidated Stock Preview (Company-Wise A–Z)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {selectedInvoiceObjs.length} Invoices · {fmtNum(liveDraftSummary.grandTotalUnits)} Total Units ·{' '}
                      {formatMoney(liveDraftSummary.grandTotalAmount, currency)}
                    </p>
                  </div>
                </div>

                <div className="max-h-[400px] overflow-y-auto space-y-3 pr-1">
                  {liveDraftSummary.companies.length === 0 ? (
                    <div className="p-8 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                      Tick invoices on the left to preview the company-wise consolidated stock summary.
                    </div>
                  ) : (
                    liveDraftSummary.companies.map((section) => (
                      <div key={section.company} className="border border-slate-200 rounded-lg overflow-hidden">
                        <div className="bg-slate-200 px-3 py-1.5 flex items-center justify-between text-xs font-bold text-slate-900">
                          <span>COMPANY: {section.company}</span>
                          <span className="font-mono">
                            {section.items.length} items · {fmtNum(section.subtotalUnits)} units
                          </span>
                        </div>
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <th className="py-1.5 px-2.5">Item (A–Z)</th>
                              <th className="py-1.5 px-2.5 text-right">Qty</th>
                              <th className="py-1.5 px-2.5 text-right">Bonus</th>
                              <th className="py-1.5 px-2.5 text-right">Units</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {section.items.map((item, idx) => (
                              <tr key={`${section.company}-${item.prodName}-${idx}`}>
                                <td className="py-1.5 px-2.5 font-medium text-slate-900">{item.prodName}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono">{fmtNum(item.totalQty)}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono text-slate-500">
                                  {fmtNum(item.totalBonus)}
                                </td>
                                <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-900">
                                  {fmtNum(item.totalUnits)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
                {editingCcv && (
                  <button
                    type="button"
                    disabled={savingCcv}
                    onClick={resetBuilderForm}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    Cancel Edit
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    savingCcv ||
                    selectedInvoiceObjs.length === 0 ||
                    (editingCcv ? !canEdit : !canCreate)
                  }
                  onClick={() => void handleSaveCcv('Draft')}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-50 rounded-lg"
                >
                  Save as Draft
                </button>

                <button
                  type="button"
                  disabled={
                    savingCcv ||
                    selectedInvoiceObjs.length === 0 ||
                    (editingCcv ? !canEdit : !canCreate)
                  }
                  onClick={() => void handleSaveCcv('Generated')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Generate {ccvLabel}</span>
                </button>

                <button
                  type="button"
                  disabled={
                    savingCcv ||
                    selectedInvoiceObjs.length === 0 ||
                    (editingCcv ? !canEdit : !canCreate)
                  }
                  onClick={() => void handleSaveCcv('Sent to Warehouse')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{savingCcv ? 'Saving...' : 'Generate & Send to Warehouse'}</span>
                </button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ==================== 2. CCV LIST / PENDING / HANDED OVER ==================== */}
      {(activeModule === 'ccv_list' || activeModule === 'ccv_pending' || activeModule === 'ccv_handed_over') && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {activeModule === 'ccv_pending'
                    ? `${ccvLabel} Pending Handover`
                    : activeModule === 'ccv_handed_over'
                    ? `${ccvLabel} Handed Over (Locked)`
                    : `${ccvLabel} Register & History`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing {filteredCcvList.length} voucher(s). Receiver names, picking progress, handover locks, and audit history.
                </p>
              </div>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => {
                    resetBuilderForm();
                    onNavigate('ccv_new');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New {ccvLabel}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="sm:col-span-2 relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder={`Search ${ccvLabel} #, Invoice #, Receiver, Area...`}
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              {activeModule === 'ccv_list' && (
                <select
                  aria-label="Filter by status"
                  value={listStatusFilter}
                  onChange={(e) => setListStatusFilter(e.target.value as CCVStatus | 'ALL')}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Statuses</option>
                  {CCV_STATUS_ORDER.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by salesman"
                value={listSalesmanFilter}
                onChange={(e) => setListSalesmanFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Salesmen</option>
                {uniqueSalesmen.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <input
                type="text"
                aria-label="Filter by area"
                value={listAreaFilter}
                onChange={(e) => setListAreaFilter(e.target.value)}
                placeholder="Filter area..."
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />

              <div className="flex items-center gap-1.5 col-span-2 sm:col-span-2">
                <input
                  type="date"
                  aria-label="List date from"
                  value={listDateFrom}
                  onChange={(e) => setListDateFrom(e.target.value)}
                  className="flex-1 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="List date to"
                  value={listDateTo}
                  onChange={(e) => setListDateTo(e.target.value)}
                  className="flex-1 px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3">{ccvLabel} No</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Area</th>
                  <th className="py-2.5 px-3">Salesman</th>
                  <th className="py-2.5 px-3 text-center">Invoices</th>
                  <th className="py-2.5 px-3 text-right">Units</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Receiver</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredCcvList.map((ccv) => {
                  const locked = ccv.isLocked || ccv.status === 'Handed Over';
                  const cancelled = ccv.status === 'Cancelled';
                  return (
                    <tr key={ccv.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{ccv.ccvNumber}</span>
                          {locked && (
                            <span title="Locked after Handover">
                              <Lock className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{ccv.ccvDate}</td>
                      <td className="py-2.5 px-3 text-slate-800">{ccv.area}</td>
                      <td className="py-2.5 px-3 text-slate-800">{ccv.salesmanName}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-semibold">{ccv.invoiceCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {fmtNum((ccv.totalUnits || 0) + (ccv.totalBonus || 0))}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatMoney(ccv.totalAmount, currency)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border whitespace-nowrap ${
                            STATUS_BADGE_MAP[ccv.status]
                          }`}
                        >
                          {ccv.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        {ccv.handover ? (
                          <div>
                            <div className="font-semibold text-slate-900">{ccv.handover.receiverName}</div>
                            <div className="text-[10px] text-slate-500">
                              {ccv.handover.receiverMobile || ccv.handover.handoverAt.slice(0, 10)}
                              {ccv.handover.otpCode ? ` · OTP ${ccv.handover.otpCode}` : ''}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setProofViewer({
                                  title: `${ccvLabel} Receiving Proof`,
                                  refNumber: ccv.ccvNumber,
                                  receiverName: ccv.handover!.receiverName,
                                  receiverMobile: ccv.handover!.receiverMobile,
                                  receivedAt: ccv.handover!.handoverAt,
                                  handedOverBy: ccv.handover!.handedOverByName,
                                  otpCode: ccv.handover!.otpCode,
                                  remarks: ccv.handover!.remarks,
                                  proofType: ccv.handover!.receivingProofType,
                                  signatureDataUrl: ccv.handover!.signatureDataUrl,
                                  receivingPhotoDataUrl: ccv.handover!.receivingPhotoDataUrl,
                                })
                              }
                              className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                            >
                              {ccv.handover.signatureDataUrl && ccv.handover.receivingPhotoDataUrl
                                ? 'Sign + Photo'
                                : ccv.handover.receivingPhotoDataUrl
                                ? 'View Photo'
                                : ccv.handover.signatureDataUrl
                                ? 'View Sign'
                                : 'View Receipt'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {canPrint && (() => {
                            const ps = getCcvPrintStats(ccv.auditTrail, getLocalCcvPrintMeta(ccv.id));
                            return (
                              <button
                                type="button"
                                onClick={() => setPreviewCcv(ccv)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded"
                                aria-label={`Print ${ccv.ccvNumber}`}
                                title={ps.printCount > 0 ? `Printed ${ps.printCount} time(s)` : 'Not printed yet (ORIGINAL)'}
                              >
                                <Printer className="w-3 h-3" />
                                <span>{ps.printCount > 0 ? `Print (${ps.printCount})` : 'Print'}</span>
                              </button>
                            );
                          })()}

                          {!locked && !cancelled && canEdit && (
                            <button
                              type="button"
                              onClick={() => handleEditExistingCcv(ccv)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded"
                              aria-label={`Edit ${ccv.ccvNumber}`}
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          )}

                          {!locked && !cancelled && ccv.status === 'Draft' && (
                            <button
                              type="button"
                              onClick={() => void handleSendToWarehouse(ccv)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-800 rounded"
                            >
                              <Send className="w-3 h-3" />
                              <span>Send</span>
                            </button>
                          )}

                          {!locked && !cancelled && ccv.status !== 'Draft' && canHandover && (
                            <button
                              type="button"
                              onClick={() => setHandoverTarget(ccv)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded"
                              aria-label={`Handover ${ccv.ccvNumber}`}
                            >
                              <PackageCheck className="w-3 h-3" />
                              <span>Handover</span>
                            </button>
                          )}

                          {!locked && !cancelled && canCancel && (
                            <button
                              type="button"
                              onClick={() => {
                                setReasonInput('');
                                setReasonModal({ mode: 'cancel', ccv });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 rounded"
                              aria-label={`Cancel ${ccv.ccvNumber}`}
                            >
                              <Ban className="w-3 h-3" />
                              <span>Cancel</span>
                            </button>
                          )}

                          {locked && canReopen && (
                            <button
                              type="button"
                              onClick={() => {
                                setReasonInput('');
                                setReasonModal({ mode: 'reopen', ccv });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 rounded"
                              aria-label={`Reopen ${ccv.ccvNumber}`}
                            >
                              <Unlock className="w-3 h-3" />
                              <span>Reopen</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setHistoryTarget(ccv)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
                            aria-label={`Audit history for ${ccv.ccvNumber}`}
                          >
                            <History className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredCcvList.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-xs text-slate-500">
                      No {ccvLabel} records found for this view.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== 3. UNASSIGNED INVOICES SCREEN ==================== */}
      {activeModule === 'ccv_unassigned' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Unassigned Eligible Invoices ({filteredEligibleInvoices.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Invoices not currently linked to any active {ccvLabel}. Cancelled {ccvLabel} invoices automatically return here.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportCcvReportPdf({
                    title: 'Unassigned Invoices Report',
                    companyName,
                    reportType: 'unassigned_invoices',
                    ccvs,
                    groupedRows: [],
                    unassignedInvoices: filteredEligibleInvoices,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportCcvReportExcel({
                    title: 'Unassigned Invoices Report',
                    reportType: 'unassigned_invoices',
                    ccvs,
                    groupedRows: [],
                    unassignedInvoices: filteredEligibleInvoices,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              {canCreate && (
                <button
                  type="button"
                  disabled={unassignedSelectedKeys.length === 0}
                  onClick={handleStartCcvFromUnassigned}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create {ccvLabel} with Selected ({unassignedSelectedKeys.length})</span>
                </button>
              )}
            </div>
          </div>

          <div className="p-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-5 gap-2">
            <select
              aria-label="Filter unassigned by salesman"
              value={invSalesmanFilter}
              onChange={(e) => setInvSalesmanFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Salesmen</option>
              {uniqueSalesmen.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Filter unassigned by area"
              value={invAreaFilter}
              onChange={(e) => setInvAreaFilter(e.target.value)}
              placeholder="Area..."
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
            <input
              type="date"
              aria-label="Unassigned date from"
              value={invDateFrom}
              onChange={(e) => setInvDateFrom(e.target.value)}
              className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
            <input
              type="date"
              aria-label="Unassigned date to"
              value={invDateTo}
              onChange={(e) => setInvDateTo(e.target.value)}
              className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
            <input
              type="text"
              aria-label="Search unassigned invoices"
              value={invSearch}
              onChange={(e) => setInvSearch(e.target.value)}
              placeholder="Search Invoice / Customer..."
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all unassigned invoices"
                      checked={
                        filteredEligibleInvoices.length > 0 &&
                        filteredEligibleInvoices.every((i) => unassignedSelectedKeys.includes(i.invoiceKey))
                      }
                      onChange={() => {
                        const visible = filteredEligibleInvoices.map((i) => i.invoiceKey);
                        const allSelected = visible.every((k) => unassignedSelectedKeys.includes(k));
                        setUnassignedSelectedKeys(
                          allSelected
                            ? unassignedSelectedKeys.filter((k) => !visible.includes(k))
                            : Array.from(new Set([...unassignedSelectedKeys, ...visible]))
                        );
                      }}
                    />
                  </th>
                  <th className="py-2.5 px-3">Invoice No</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Customer / Party</th>
                  <th className="py-2.5 px-3">Area</th>
                  <th className="py-2.5 px-3">Salesman</th>
                  <th className="py-2.5 px-3 text-center">Source</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEligibleInvoices.map((inv) => {
                  const checked = unassignedSelectedKeys.includes(inv.invoiceKey);
                  return (
                    <tr key={inv.invoiceKey} className={checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'}>
                      <td className="py-2 px-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Select unassigned invoice ${inv.invoiceNo}`}
                          onChange={() =>
                            setUnassignedSelectedKeys((prev) =>
                              prev.includes(inv.invoiceKey)
                                ? prev.filter((k) => k !== inv.invoiceKey)
                                : [...prev, inv.invoiceKey]
                            )
                          }
                        />
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">{inv.invoiceNo}</td>
                      <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{inv.invoiceDate}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">{inv.custName}</td>
                      <td className="py-2 px-3 text-slate-600">{inv.area}</td>
                      <td className="py-2 px-3 text-slate-600">{inv.salesmanName}</td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-medium rounded ${
                            inv.source === 'availability'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {inv.source === 'availability'
                            ? 'Availability (Pending)'
                            : inv.source === 'manual_invoice'
                            ? 'Invoice'
                            : 'Distribution'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatMoney(inv.amount, currency)}
                      </td>
                    </tr>
                  );
                })}
                {filteredEligibleInvoices.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-xs text-slate-500">
                      All eligible invoices are assigned to active {ccvLabel}s.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== 4. CCV REPORTS SCREEN ==================== */}
      {activeModule === 'ccv_reports' && (
        <div className="space-y-4">
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">{ccvLabel} Analytics &amp; Dispatch Reports</h2>
                <p className="text-xs text-slate-500">
                  CCV-wise, Salesman-wise, Area-wise, Date-wise, Pending Handover, Receiver-wise, and Unassigned Invoices.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportCcvReportPdf({
                      title: `${ccvLabel} Report — ${REPORT_TABS.find((t) => t.id === reportTab)?.label || reportTab}`,
                      companyName,
                      reportType: reportTab,
                      ccvs: reportCcvs,
                      groupedRows: reportGroupedRows,
                      unassignedInvoices: reportUnassignedInvoices,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportCcvReportExcel({
                      title: `${ccvLabel} Report — ${REPORT_TABS.find((t) => t.id === reportTab)?.label || reportTab}`,
                      reportType: reportTab,
                      ccvs: reportCcvs,
                      groupedRows: reportGroupedRows,
                      unassignedInvoices: reportUnassignedInvoices,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Export Excel</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {REPORT_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setReportTab(t.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
                    reportTab === t.id
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
              <input
                type="date"
                aria-label="Report date from"
                value={repDateFrom}
                onChange={(e) => setRepDateFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="date"
                aria-label="Report date to"
                value={repDateTo}
                onChange={(e) => setRepDateTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <select
                aria-label="Report salesman filter"
                value={repSalesman}
                onChange={(e) => setRepSalesman(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Salesmen</option>
                {uniqueSalesmen.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Report area filter"
                value={repArea}
                onChange={(e) => setRepArea(e.target.value)}
                placeholder="Filter area..."
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <select
                aria-label="Report status filter"
                value={repStatus}
                onChange={(e) => setRepStatus(e.target.value as CCVStatus | 'ALL')}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Statuses</option>
                {CCV_STATUS_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              {reportTab === 'unassigned_invoices' ? (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Invoice No</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Area</th>
                      <th className="py-2.5 px-3">Salesman</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportUnassignedInvoices.map((inv) => (
                      <tr key={inv.invoiceKey}>
                        <td className="py-2 px-3 font-mono font-semibold">
                          {inv.invoiceNo}
                          {inv.source === 'availability' && (
                            <span className="ml-1.5 text-[10px] font-sans font-semibold text-amber-700">
                              Availability (Pending)
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono">{inv.invoiceDate}</td>
                        <td className="py-2 px-3">{inv.custName}</td>
                        <td className="py-2 px-3">{inv.area}</td>
                        <td className="py-2 px-3">{inv.salesmanName}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">
                          {formatMoney(inv.amount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : reportTab === 'ccv_wise' || reportTab === 'pending_handover' ? (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">{ccvLabel} No</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Area</th>
                      <th className="py-2.5 px-3">Salesman</th>
                      <th className="py-2.5 px-3 text-center">Invoices</th>
                      <th className="py-2.5 px-3 text-right">Units</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Receiver</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportCcvs.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 px-3 font-mono font-semibold">{c.ccvNumber}</td>
                        <td className="py-2 px-3 font-mono">{c.ccvDate}</td>
                        <td className="py-2 px-3">{c.area}</td>
                        <td className="py-2 px-3">{c.salesmanName}</td>
                        <td className="py-2 px-3 text-center font-mono">{c.invoiceCount}</td>
                        <td className="py-2 px-3 text-right font-mono">
                          {fmtNum((c.totalUnits || 0) + (c.totalBonus || 0))}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">
                          {formatMoney(c.totalAmount, currency)}
                        </td>
                        <td className="py-2 px-3">{c.status}</td>
                        <td className="py-2 px-3 font-medium">{c.handover?.receiverName || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Group</th>
                      <th className="py-2.5 px-3 text-center">{ccvLabel} Count</th>
                      <th className="py-2.5 px-3 text-center">Invoices</th>
                      <th className="py-2.5 px-3 text-right">Total Units</th>
                      <th className="py-2.5 px-3 text-center">Pending Handover</th>
                      <th className="py-2.5 px-3 text-center">Handed Over</th>
                      <th className="py-2.5 px-3 text-right">Total Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportGroupedRows.map((row) => (
                      <tr key={row.groupKey}>
                        <td className="py-2 px-3 font-semibold text-slate-900">{row.groupKey}</td>
                        <td className="py-2 px-3 text-center font-mono">{row.ccvCount}</td>
                        <td className="py-2 px-3 text-center font-mono">{row.invoiceCount}</td>
                        <td className="py-2 px-3 text-right font-mono">{fmtNum(row.totalUnits)}</td>
                        <td className="py-2 px-3 text-center font-mono text-amber-800">{row.pendingCount}</td>
                        <td className="py-2 px-3 text-center font-mono text-emerald-700">{row.handedOverCount}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">
                          {formatMoney(row.totalAmount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </div>
      )}
      </div>

      {/* Print / PDF Preview Modal */}
      <CCVPrintPreviewModal
        ccv={previewCcv}
        companyName={companyName}
        currency={currency}
        ccvLabel={ccvLabel}
        companyOrder={companies}
        products={products}
        stockBatches={stockBatches}
        actor={actor}
        canPrint={canPrint}
        onCcvUpdated={(updated) => {
          setPreviewCcv(updated);
          void onReload();
        }}
        onClose={() => setPreviewCcv(null)}
      />

      {/* Handover Modal */}
      <CCVHandoverModal
        ccv={handoverTarget}
        actor={actor}
        salesReps={salesReps}
        salesmen={salesmen}
        ccvLabel={ccvLabel}
        ccvPermissions={ccvPermissions}
        onClose={() => setHandoverTarget(null)}
        onCompleted={async (updated) => {
          setSuccessMsg(
            `${updated.ccvNumber} handed over to ${updated.handover?.receiverName || 'Receiver'} and locked.`
          );
          await onReload();
        }}
      />

      <ReceivingProofModal proof={proofViewer} onClose={() => setProofViewer(null)} />

      {/* Mandatory Reason Modal for Cancel / Reopen */}
      {reasonModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !reasonBusy) setReasonModal(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ccv-reason-modal-title"
            className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-md p-6"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                {reasonModal.mode === 'cancel' ? (
                  <Ban className="w-5 h-5 text-red-600" />
                ) : (
                  <RotateCcw className="w-5 h-5 text-amber-700" />
                )}
                <h3 id="ccv-reason-modal-title" className="text-sm font-bold text-slate-900">
                  {reasonModal.mode === 'cancel'
                    ? `Cancel ${reasonModal.ccv.ccvNumber}`
                    : `Reopen Locked ${reasonModal.ccv.ccvNumber}`}
                </h3>
              </div>
              <button
                type="button"
                disabled={reasonBusy}
                onClick={() => setReasonModal(null)}
                aria-label="Close reason modal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitReasonModal} className="mt-4 space-y-4">
              <p className="text-xs text-slate-600">
                {reasonModal.mode === 'cancel'
                  ? `Cancelling ${reasonModal.ccv.ccvNumber} immediately releases all ${reasonModal.ccv.invoiceCount} locked invoice(s) back to Unassigned Invoices.`
                  : `Reopening unlocks this Handed Over ${ccvLabel} back to Ready status and records your reason in the Audit Trail.`}
              </p>

              <div>
                <label htmlFor="ccv-mandatory-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Mandatory Reason * (min 3 characters)
                </label>
                <textarea
                  id="ccv-mandatory-reason"
                  required
                  minLength={3}
                  maxLength={400}
                  rows={3}
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder={
                    reasonModal.mode === 'cancel'
                      ? 'e.g. Wrong salesman assigned or invoices rescheduled'
                      : 'e.g. Receiver returned 1 carton for re-verification'
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={reasonBusy}
                  onClick={() => setReasonModal(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={reasonBusy || reasonInput.trim().length < 3}
                  className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 ${
                    reasonModal.mode === 'cancel' ? 'bg-red-700 hover:bg-red-800' : 'bg-amber-700 hover:bg-amber-800'
                  }`}
                >
                  {reasonBusy
                    ? 'Processing...'
                    : reasonModal.mode === 'cancel'
                    ? 'Confirm Cancel & Release Invoices'
                    : 'Confirm Reopen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Audit Trail Modal */}
      {historyTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setHistoryTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ccv-audit-title"
            className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-slate-700" />
                <h3 id="ccv-audit-title" className="text-sm font-bold text-slate-900">
                  Audit History — <span className="font-mono">{historyTarget.ccvNumber}</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                aria-label="Close audit history"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto p-4 space-y-2.5">
              {(historyTarget.auditTrail || []).map((entry) => (
                <div key={entry.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold uppercase text-slate-800">{entry.action.replace(/_/g, ' ')}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {entry.at.slice(0, 19).replace('T', ' ')}
                    </span>
                  </div>
                  <div className="text-slate-700">{entry.details}</div>
                  {entry.reason && (
                    <div className="text-amber-900 bg-amber-50 px-2 py-1 rounded border border-amber-200">
                      Reason: {entry.reason}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500">
                    By: <strong>{entry.actorName}</strong> ({entry.actorRole})
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
