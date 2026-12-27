import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Package,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import type {
  Customer,
  DistributionSale,
  ModuleId,
  PharmaReturn,
  StockBatch,
  UserRole,
  WarehouseReceiptIssueType,
  WarehouseReceiptStatus,
  WarehouseStockReceipt,
} from '../../types/erp';
import { WarehouseReturnSummaryTab } from './WarehouseReturnSummaryTab';
import { canAccessModule } from '../../lib/rbac';
import type { ActorContext } from '../../lib/erpService';
import {
  EXPIRY_ALERT_PRESETS,
  evaluateStockExpiryAlerts,
  formatDaysLeftLabel,
  saveExpiryAlertDays,
} from '../../lib/expiryAlerts';
import {
  ISSUE_TYPE_LABELS,
  deleteWarehouseReceipt,
  formatWarehouseReceiptNumber,
  saveWarehouseReceipt,
} from '../../lib/warehouseReceiptService';

interface WarehouseReceiptsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies: string[];
  stockBatches: StockBatch[];
  warehouseReceipts: WarehouseStockReceipt[];
  customers?: Customer[];
  distributionSales?: DistributionSale[];
  pharmaReturns?: PharmaReturn[];
  alertDays: number;
  onChangeAlertDays: (days: number) => void;
  unreadCcvNotifCount?: number;
  pendingCcvCount?: number;
  handedOverCcvCount?: number;
  totalCcvCount?: number;
  ccvLabel?: string;
  allowedModules?: ModuleId[];
  onOpenCcvWarehouse?: () => void;
  onNavigateModule?: (mod: ModuleId) => void;
  onReload: () => Promise<void>;
}

const ISSUE_OPTIONS: Array<{
  value: WarehouseReceiptIssueType;
  label: string;
  badgeClass: string;
}> = [
  { value: 'ok', label: 'OK / Complete', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  { value: 'damage', label: 'Damage Found', badgeClass: 'bg-rose-50 text-rose-800 border-rose-200' },
  { value: 'less_qty', label: 'Less Qty / Short', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  { value: 'damage_and_less', label: 'Damage + Less Qty', badgeClass: 'bg-red-50 text-red-800 border-red-200' },
  { value: 'wrong_batch', label: 'Wrong Batch / Short Exp', badgeClass: 'bg-purple-50 text-purple-800 border-purple-200' },
];

function getIssueMeta(type: WarehouseReceiptIssueType) {
  return ISSUE_OPTIONS.find((opt) => opt.value === type) || ISSUE_OPTIONS[0];
}

function getStatusBadge(status: WarehouseReceiptStatus) {
  if (status === 'grn_completed') {
    return { label: 'GRN Completed', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
  }
  if (status === 'forwarded_to_it') {
    return { label: 'Forwarded to IT', cls: 'bg-blue-100 text-blue-800 border-blue-200' };
  }
  return { label: 'Draft', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function WarehouseReceiptsView({
  role,
  actor,
  companyName,
  companies,
  stockBatches,
  warehouseReceipts,
  customers = [],
  distributionSales = [],
  pharmaReturns = [],
  alertDays,
  onChangeAlertDays,
  unreadCcvNotifCount = 0,
  pendingCcvCount = 0,
  handedOverCcvCount = 0,
  totalCcvCount = 0,
  ccvLabel = 'CCV',
  allowedModules,
  onOpenCcvWarehouse,
  onNavigateModule,
  onReload,
}: WarehouseReceiptsViewProps) {
  const [activeTab, setActiveTab] = useState<'receipts' | 'returns' | 'expiry' | 'stock'>('receipts');
  const pendingSalesReturnCount = useMemo(
    () =>
      pharmaReturns.filter(
        (r) => r.returnType === 'sales_return' && r.status === 'pending' && !r.erpAdjusted
      ).length,
    [pharmaReturns]
  );

  // Receipt form state
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [receiptNumber, setReceiptNumber] = useState<string>(() =>
    formatWarehouseReceiptNumber(warehouseReceipts, todayIso)
  );
  const [receivedDate, setReceivedDate] = useState<string>(todayIso);
  const [selectedCompany, setSelectedCompany] = useState<string>('');
  const [trackingNo, setTrackingNo] = useState<string>('');
  const [cartonsCount, setCartonsCount] = useState<string>('');
  const [companyInvoiceNo, setCompanyInvoiceNo] = useState<string>('');
  const [batchNo, setBatchNo] = useState<string>('');
  const [expiryDate, setExpiryDate] = useState<string>('');
  const [issueType, setIssueType] = useState<WarehouseReceiptIssueType>('ok');
  const [damageQty, setDamageQty] = useState<string>('');
  const [lessQty, setLessQty] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [showForm, setShowForm] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [receiptSearch, setReceiptSearch] = useState('');
  const [receiptStatusFilter, setReceiptStatusFilter] = useState<'ALL' | WarehouseReceiptStatus>('ALL');
  const [expirySearch, setExpirySearch] = useState('');
  const [expiryStatusFilter, setExpiryStatusFilter] = useState<'attention' | 'expired' | 'critical' | 'short'>('attention');
  const [stockSearch, setStockSearch] = useState('');
  const [stockCompanyFilter, setStockCompanyFilter] = useState('ALL');
  const [includeZeroStock, setIncludeZeroStock] = useState(false);

  const companyOptions = useMemo(() => {
    const set = new Set<string>();
    companies.forEach((c) => {
      if (c && c.trim()) set.add(c.trim().toUpperCase());
    });
    stockBatches.forEach((b) => {
      if (b.company && b.company.trim()) set.add(b.company.trim().toUpperCase());
    });
    warehouseReceipts.forEach((r) => {
      if (r.companyName && r.companyName.trim()) set.add(r.companyName.trim().toUpperCase());
    });
    return Array.from(set).sort();
  }, [companies, stockBatches, warehouseReceipts]);

  const expirySummary = useMemo(
    () => evaluateStockExpiryAlerts(stockBatches, todayIso, { alertDays }),
    [stockBatches, todayIso, alertDays]
  );

  const filteredReceipts = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase();
    return warehouseReceipts.filter((r) => {
      if (receiptStatusFilter !== 'ALL' && r.status !== receiptStatusFilter) return false;
      if (!q) return true;
      return (
        r.receiptNumber.toLowerCase().includes(q) ||
        r.companyName.toLowerCase().includes(q) ||
        r.trackingNo.toLowerCase().includes(q) ||
        (r.companyInvoiceNo || '').toLowerCase().includes(q) ||
        (r.batchNo || '').toLowerCase().includes(q) ||
        (r.remarks || '').toLowerCase().includes(q) ||
        (r.linkedGrnNumber || '').toLowerCase().includes(q)
      );
    });
  }, [warehouseReceipts, receiptSearch, receiptStatusFilter]);

  const receiptStats = useMemo(() => {
    let draft = 0;
    let forwarded = 0;
    let completed = 0;
    let issues = 0;
    for (const r of warehouseReceipts) {
      if (r.status === 'draft') draft += 1;
      else if (r.status === 'forwarded_to_it') forwarded += 1;
      else if (r.status === 'grn_completed') completed += 1;
      if (r.issueType !== 'ok') issues += 1;
    }
    return { draft, forwarded, completed, issues };
  }, [warehouseReceipts]);

  const filteredExpiryRows = useMemo(() => {
    const source =
      expiryStatusFilter === 'expired'
        ? expirySummary.expired
        : expiryStatusFilter === 'critical'
        ? expirySummary.critical
        : expiryStatusFilter === 'short'
        ? expirySummary.short
        : [...expirySummary.expired, ...expirySummary.critical, ...expirySummary.short];
    const q = expirySearch.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (row) =>
        row.company.toLowerCase().includes(q) ||
        row.prodCode.toLowerCase().includes(q) ||
        row.prodName.toLowerCase().includes(q) ||
        row.batchCode.toLowerCase().includes(q)
    );
  }, [expirySummary, expiryStatusFilter, expirySearch]);

  const filteredPhysicalStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return expirySummary.rows
      .filter((row) => {
        if (!includeZeroStock && row.units <= 0 && row.bonus <= 0) return false;
        if (stockCompanyFilter !== 'ALL' && row.company.toUpperCase() !== stockCompanyFilter) return false;
        if (!q) return true;
        return (
          row.company.toLowerCase().includes(q) ||
          row.prodCode.toLowerCase().includes(q) ||
          row.prodName.toLowerCase().includes(q) ||
          row.batchCode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.company.localeCompare(b.company) || a.prodName.localeCompare(b.prodName));
  }, [expirySummary.rows, includeZeroStock, stockCompanyFilter, stockSearch]);

  const resetForm = () => {
    setEditingId(null);
    setReceiptNumber(formatWarehouseReceiptNumber(warehouseReceipts, todayIso));
    setReceivedDate(todayIso);
    setSelectedCompany('');
    setTrackingNo('');
    setCartonsCount('');
    setCompanyInvoiceNo('');
    setBatchNo('');
    setExpiryDate('');
    setIssueType('ok');
    setDamageQty('');
    setLessQty('');
    setRemarks('');
    setErrorMsg(null);
  };

  const handleEditReceipt = (r: WarehouseStockReceipt) => {
    setEditingId(r.id);
    setReceiptNumber(r.receiptNumber);
    setReceivedDate(r.receivedDate || todayIso);
    setSelectedCompany(r.companyName || '');
    setTrackingNo(r.trackingNo || '');
    setCartonsCount(String(r.cartonsCount ?? 0));
    setCompanyInvoiceNo(r.companyInvoiceNo || '');
    setBatchNo(r.batchNo || '');
    setExpiryDate(r.expiryDate || '');
    setIssueType(r.issueType || 'ok');
    setDamageQty(r.damageQty ? String(r.damageQty) : '');
    setLessQty(r.lessQty ? String(r.lessQty) : '');
    setRemarks(r.remarks || '');
    setShowForm(true);
    setActiveTab('receipts');
    setErrorMsg(null);
    setNotice(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSave = async (targetStatus: WarehouseReceiptStatus) => {
    setErrorMsg(null);
    setNotice(null);
    if (!selectedCompany.trim()) {
      setErrorMsg('Please enter or select the Company Name.');
      return;
    }
    if (!trackingNo.trim()) {
      setErrorMsg('Please enter Tracking / Bilty / Courier #.');
      return;
    }
    const cartons = Math.max(0, Number(cartonsCount) || 0);
    if (cartons <= 0 && !remarks.trim()) {
      setErrorMsg('Please enter Cartons Received (or add remarks).');
      return;
    }
    if (issueType !== 'ok' && !remarks.trim() && !(Number(damageQty) > 0) && !(Number(lessQty) > 0)) {
      setErrorMsg('For Damage / Less Qty / Wrong Batch, please add Damage/Less Qty or Remarks.');
      return;
    }

    setBusy(true);
    try {
      const assignedNo = editingId
        ? receiptNumber
        : formatWarehouseReceiptNumber(warehouseReceipts, receivedDate);
      const saved = await saveWarehouseReceipt(actor, {
        id: editingId || undefined,
        receiptNumber: assignedNo,
        receivedDate,
        companyName: selectedCompany,
        trackingNo,
        cartonsCount: cartons,
        companyInvoiceNo,
        batchNo,
        expiryDate,
        issueType,
        damageQty: Number(damageQty) || 0,
        lessQty: Number(lessQty) || 0,
        remarks,
        status: targetStatus,
      });
      await onReload();
      resetForm();
      setNotice(
        targetStatus === 'forwarded_to_it'
          ? `Receipt ${saved.receiptNumber} forwarded to IT Team — now visible in Purchases & GRN for pre-filled entry.`
          : `Draft ${saved.receiptNumber} saved successfully.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save warehouse receipt.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickForward = async (r: WarehouseStockReceipt) => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await saveWarehouseReceipt(actor, {
        id: r.id,
        receiptNumber: r.receiptNumber,
        receivedDate: r.receivedDate,
        companyName: r.companyName,
        trackingNo: r.trackingNo,
        cartonsCount: r.cartonsCount,
        companyInvoiceNo: r.companyInvoiceNo,
        batchNo: r.batchNo,
        expiryDate: r.expiryDate,
        issueType: r.issueType,
        damageQty: r.damageQty,
        lessQty: r.lessQty,
        remarks: r.remarks,
        status: 'forwarded_to_it',
      });
      await onReload();
      setNotice(`Receipt ${r.receiptNumber} forwarded to IT Team for GRN.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to forward receipt.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (r: WarehouseStockReceipt) => {
    if (role !== 'admin') return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await deleteWarehouseReceipt(r.id);
      await onReload();
      setNotice(`Receipt ${r.receiptNumber} deleted.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete receipt.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportExpiryCsv = () => {
    const header = ['Company', 'Item Code', 'Item Name', 'Batch #', 'Expiry', 'Days Left', 'Status', 'Units', 'Bonus'];
    const lines = filteredExpiryRows.map((row) =>
      [
        row.company,
        row.prodCode,
        row.prodName,
        row.batchCode,
        row.rawExpiry || row.expiryMonth,
        formatDaysLeftLabel(row.daysLeft),
        row.status.toUpperCase(),
        row.units,
        row.bonus,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [header.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `warehouse-expiry-intimation-${todayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPhysicalStockCsv = () => {
    const header = ['Company', 'Item Code', 'Item Name', 'Batch #', 'Expiry', 'Status', 'Physical Units', 'Bonus Qty'];
    const lines = filteredPhysicalStock.map((row) =>
      [
        row.company,
        row.prodCode,
        row.prodName,
        row.batchCode,
        row.rawExpiry || row.expiryMonth || '-',
        row.status.toUpperCase(),
        row.units,
        row.bonus,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [header.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `warehouse-physical-stock-${todayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Unread CCV Warehouse Notification Shortcut */}
      {unreadCcvNotifCount > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2.5 text-sm text-amber-950">
            <Bell className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>{unreadCcvNotifCount} unread CCV dispatch notification(s)</strong> waiting in your Warehouse Queue.
            </span>
          </div>
          {onOpenCcvWarehouse && (
            <button
              type="button"
              onClick={onOpenCcvWarehouse}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg"
            >
              <Warehouse className="w-3.5 h-3.5" />
              <span>Open CCV Warehouse Queue</span>
            </button>
          )}
        </div>
      )}

      {/* Header Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-blue-700" />
            <span>Warehouse Operations Portal</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Physical stock receiving &amp; forwarding to IT for GRN, expiry intimation alerts, and batch-wise physical stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('receipts')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              activeTab === 'receipts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Stock Receipts</span>
            {receiptStats.forwarded > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-blue-600 text-white">
                {receiptStats.forwarded}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('returns')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              activeTab === 'returns' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Return Summary</span>
            {pendingSalesReturnCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-amber-500 text-white">
                {pendingSalesReturnCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('expiry')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              activeTab === 'expiry' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Expiry Intimation</span>
            {expirySummary.attentionCount > 0 && (
              <span
                className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white ${
                  expirySummary.expired.length > 0 ? 'bg-rose-600' : 'bg-amber-500'
                }`}
              >
                {expirySummary.attentionCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stock')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              activeTab === 'stock' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Physical Stock &amp; Batch</span>
          </button>
        </div>
      </div>

      {/* Quick CCV Handover, Pending & Reports Strip (Warehouse Portal Hub) */}
      {onNavigateModule && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center gap-1.5 print:hidden">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-2">
            {ccvLabel} Handover &amp; Reports:
          </span>
          {([
            { id: 'ccv_warehouse' as ModuleId, label: 'Warehouse Queue', count: unreadCcvNotifCount, warn: true },
            { id: 'ccv_pending' as ModuleId, label: 'Pending Handover', count: pendingCcvCount },
            { id: 'ccv_handed_over' as ModuleId, label: 'Handed Over', count: handedOverCcvCount },
            { id: 'ccv_list' as ModuleId, label: `${ccvLabel} List`, count: totalCcvCount },
            { id: 'ccv_reports' as ModuleId, label: `${ccvLabel} Reports` },
          ] as Array<{ id: ModuleId; label: string; count?: number; warn?: boolean }>)
            .filter((item) => canAccessModule(role, item.id, allowedModules))
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigateModule(item.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-slate-800 border border-slate-300 hover:bg-slate-100 rounded-lg"
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                      item.warn ? 'bg-amber-500 text-white' : 'bg-slate-200 text-slate-800'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            ))}
        </div>
      )}

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800 flex items-center justify-between gap-2 print:hidden">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 flex items-center justify-between gap-2 print:hidden">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-red-700 hover:text-red-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: STOCK RECEIPTS -> FORWARD TO IT */}
      {activeTab === 'receipts' && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Drafts</div>
              <div className="text-xl font-bold font-mono text-slate-900 mt-1">{receiptStats.draft}</div>
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide">Forwarded to IT (GRN Pending)</div>
              <div className="text-xl font-bold font-mono text-blue-900 mt-1">{receiptStats.forwarded}</div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide">GRN Completed</div>
              <div className="text-xl font-bold font-mono text-emerald-900 mt-1">{receiptStats.completed}</div>
            </div>
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-rose-700 uppercase tracking-wide">Damage / Short Flagged</div>
              <div className="text-xl font-bold font-mono text-rose-900 mt-1">{receiptStats.issues}</div>
            </div>
          </div>

          {/* Entry Form */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingId ? `Edit Stock Receipt (${receiptNumber})` : 'New Physical Stock Receipt (Forward to IT)'}
                </h3>
                <p className="text-xs text-slate-500">
                  Record company name, tracking/bilty #, cartons received, damage or less qty remarks, and forward directly to IT for GRN entry.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100"
              >
                {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{showForm ? 'Hide Form' : 'New Receipt'}</span>
              </button>
            </div>

            {showForm && (
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Company Name *</label>
                    <input
                      type="text"
                      list="wh-company-list"
                      value={selectedCompany}
                      onChange={(e) => setSelectedCompany(e.target.value)}
                      placeholder="Select or type company..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                    <datalist id="wh-company-list">
                      {companyOptions.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Tracking / Bilty # *</label>
                    <input
                      type="text"
                      value={trackingNo}
                      onChange={(e) => setTrackingNo(e.target.value)}
                      placeholder="e.g. TCS-884210 / Bilty-45"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Cartons Received *</label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={cartonsCount}
                      onChange={(e) => setCartonsCount(e.target.value)}
                      placeholder="e.g. 12"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Received Date</label>
                    <input
                      type="date"
                      value={receivedDate}
                      onChange={(e) => setReceivedDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Company Invoice # (Optional)</label>
                    <input
                      type="text"
                      value={companyInvoiceNo}
                      onChange={(e) => setCompanyInvoiceNo(e.target.value)}
                      placeholder="e.g. INV-2026-991"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Batch # (Optional)</label>
                    <input
                      type="text"
                      value={batchNo}
                      onChange={(e) => setBatchNo(e.target.value)}
                      placeholder="e.g. B-402"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date (Optional)</label>
                    <input
                      type="text"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      placeholder="MM-YYYY or YYYY-MM-DD"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Damage Qty</label>
                      <input
                        type="number"
                        min={0}
                        value={damageQty}
                        onChange={(e) => setDamageQty(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Less Qty</label>
                      <input
                        type="number"
                        min={0}
                        value={lessQty}
                        onChange={(e) => setLessQty(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                {/* Issue Type Quick Buttons */}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Physical Condition / Check Result</label>
                  <div className="flex flex-wrap gap-2">
                    {ISSUE_OPTIONS.map((opt) => {
                      const active = issueType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setIssueType(opt.value)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900'
                              : `${opt.badgeClass} hover:opacity-85`
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Remarks (Damage details, Less Qty, Short Expiry, Carton seal condition...)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={600}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="e.g. 2 cartons wet/damaged, 5 packs short in Batch B-402..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                  <div className="text-xs text-slate-500">
                    Receipt #: <span className="font-mono font-semibold text-slate-800">{editingId ? receiptNumber : formatWarehouseReceiptNumber(warehouseReceipts, receivedDate)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {editingId && (
                      <button
                        type="button"
                        onClick={resetForm}
                        disabled={busy}
                        className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        Cancel Edit
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSave('draft')}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                    >
                      Save Draft
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSave('forwarded_to_it')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{busy ? 'Saving...' : 'Save & Forward to IT (Ready for GRN)'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Receipts List */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={receiptSearch}
                  onChange={(e) => setReceiptSearch(e.target.value)}
                  placeholder="Search receipt #, company, tracking, remarks..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                />
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={receiptStatusFilter}
                  onChange={(e) => setReceiptStatusFilter(e.target.value as 'ALL' | WarehouseReceiptStatus)}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="ALL">Status: All</option>
                  <option value="draft">Draft</option>
                  <option value="forwarded_to_it">Forwarded to IT</option>
                  <option value="grn_completed">GRN Completed</option>
                </select>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Receipt # / Date</th>
                    <th className="py-2.5 px-4">Company</th>
                    <th className="py-2.5 px-4">Tracking / Inv #</th>
                    <th className="py-2.5 px-4 text-right">Cartons</th>
                    <th className="py-2.5 px-4">Check / Issue</th>
                    <th className="py-2.5 px-4">Remarks</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right print:hidden">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {filteredReceipts.map((r) => {
                    const issueMeta = getIssueMeta(r.issueType);
                    const statusMeta = getStatusBadge(r.status);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900">{r.receiptNumber}</div>
                          <div className="text-[11px] text-slate-500">{r.receivedDate}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{r.companyName}</div>
                          <div className="text-[11px] text-slate-500">By {r.createdByName}</div>
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap font-mono text-slate-700">
                          <div>{r.trackingNo}</div>
                          {r.companyInvoiceNo && (
                            <div className="text-[11px] text-slate-500">Inv: {r.companyInvoiceNo}</div>
                          )}
                          {(r.batchNo || r.expiryDate) && (
                            <div className="text-[11px] text-slate-500">
                              {r.batchNo ? `B: ${r.batchNo}` : ''} {r.expiryDate ? `Exp: ${r.expiryDate}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                          {r.cartonsCount}
                          {(r.damageQty || r.lessQty) ? (
                            <div className="text-[10px] font-normal text-rose-700">
                              {r.damageQty ? `Dmg: ${r.damageQty} ` : ''}
                              {r.lessQty ? `Less: ${r.lessQty}` : ''}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${issueMeta.badgeClass}`}>
                            {ISSUE_TYPE_LABELS[r.issueType] || r.issueType}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 max-w-xs text-slate-700">
                          <div className="line-clamp-2">{r.remarks || '-'}</div>
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${statusMeta.cls}`}>
                            {statusMeta.label}
                          </span>
                          {r.linkedGrnNumber && (
                            <div className="text-[10px] font-mono text-emerald-700 font-semibold mt-0.5">
                              {r.linkedGrnNumber}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap print:hidden">
                          <div className="inline-flex items-center gap-1">
                            {r.status === 'draft' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuickForward(r)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded"
                                title="Forward to IT Team for GRN"
                              >
                                <Send className="w-3 h-3" />
                                <span>Forward</span>
                              </button>
                            )}
                            {r.status !== 'grn_completed' && (
                              <button
                                type="button"
                                onClick={() => handleEditReceipt(r)}
                                className="p-1 text-slate-500 hover:text-slate-900 rounded"
                                title="Edit receipt"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {role === 'admin' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDelete(r)}
                                className="p-1 text-rose-500 hover:text-rose-700 rounded"
                                title="Delete receipt"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredReceipts.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                        No warehouse stock receipts recorded yet. Enter incoming shipment details above and click <strong>Save &amp; Forward to IT</strong>.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: EXPIRY INTIMATION (NO COST / PROFIT VALUES) */}
      {activeTab === 'expiry' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-rose-700 uppercase">Expired Batches</div>
              <div className="text-xl font-bold font-mono text-rose-900 mt-1">{expirySummary.expired.length}</div>
            </div>
            <div className="bg-orange-50 border border-orange-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-orange-700 uppercase">Critical (≤ {expirySummary.criticalDays}d)</div>
              <div className="text-xl font-bold font-mono text-orange-900 mt-1">{expirySummary.critical.length}</div>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-amber-700 uppercase">Short Expiry (≤ {expirySummary.alertDays}d)</div>
              <div className="text-xl font-bold font-mono text-amber-900 mt-1">{expirySummary.short.length}</div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold text-slate-600 uppercase">Total Units at Risk</div>
              <div className="text-xl font-bold font-mono text-slate-900 mt-1">
                {expirySummary.totalUnitsAtRisk.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={expirySearch}
                    onChange={(e) => setExpirySearch(e.target.value)}
                    placeholder="Search company, item, batch..."
                    className="pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 w-56"
                  />
                </div>
                <select
                  value={expiryStatusFilter}
                  onChange={(e) => setExpiryStatusFilter(e.target.value as 'attention' | 'expired' | 'critical' | 'short')}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="attention">All Expiry Alerts</option>
                  <option value="expired">Expired Only</option>
                  <option value="critical">Critical Only</option>
                  <option value="short">Short Expiry Only</option>
                </select>
                <select
                  value={alertDays}
                  onChange={(e) => onChangeAlertDays(saveExpiryAlertDays(Number(e.target.value)))}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {EXPIRY_ALERT_PRESETS.map((d) => (
                    <option key={d} value={d}>
                      Alert Window: {d} days
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportExpiryCsv}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Intimation</span>
                </button>
              </div>
            </div>

            <div className="hidden print:block px-4 py-3 border-b border-slate-200">
              <div className="text-sm font-bold text-slate-900">{companyName} — Warehouse Expiry Intimation List</div>
              <div className="text-xs text-slate-600">Date: {todayIso} · Alert Window: {alertDays} days</div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Company</th>
                    <th className="py-2.5 px-4">Item Code / Name</th>
                    <th className="py-2.5 px-4">Batch #</th>
                    <th className="py-2.5 px-4">Expiry</th>
                    <th className="py-2.5 px-4">Intimation Status</th>
                    <th className="py-2.5 px-4 text-right">Units</th>
                    <th className="py-2.5 px-4 text-right">Bonus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {filteredExpiryRows.map((row, idx) => (
                    <tr key={`${row.prodCode}-${row.batchCode}-${idx}`} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-800 whitespace-nowrap">{row.company}</td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{row.prodName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{row.prodCode}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">{row.batchCode}</td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        <div>{row.rawExpiry || row.expiryMonth || '-'}</div>
                        <div className="text-[11px] text-slate-500">{formatDaysLeftLabel(row.daysLeft)}</div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${
                            row.status === 'expired'
                              ? 'bg-rose-100 text-rose-800 border-rose-200'
                              : row.status === 'critical'
                              ? 'bg-orange-100 text-orange-800 border-orange-200'
                              : 'bg-amber-100 text-amber-800 border-amber-200'
                          }`}
                        >
                          {row.status === 'expired'
                            ? 'EXPIRED — Quarantine'
                            : row.status === 'critical'
                            ? 'CRITICAL — Urgent Intimation'
                            : 'SHORT EXPIRY — Dispatch First (FEFO)'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">{row.units}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-700">{row.bonus}</td>
                    </tr>
                  ))}
                  {filteredExpiryRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                        No expired or short-expiry batches found in the selected {alertDays}-day window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PHYSICAL STOCK, BATCH & EXPIRY (NO NET COST / PROFIT / MARGIN) */}
      {activeTab === 'stock' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Search item, code, batch..."
                  className="pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 w-56"
                />
              </div>
              <select
                value={stockCompanyFilter}
                onChange={(e) => setStockCompanyFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="ALL">All Companies</option>
                {companyOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeZeroStock}
                  onChange={(e) => setIncludeZeroStock(e.target.checked)}
                />
                <span>Include zero-qty batches</span>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportPhysicalStockCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Sheet</span>
              </button>
            </div>
          </div>

          <div className="hidden print:block px-4 py-3 border-b border-slate-200">
            <div className="text-sm font-bold text-slate-900">{companyName} — Warehouse Physical Stock &amp; Batch Sheet</div>
            <div className="text-xs text-slate-600">Date: {todayIso} · Rows: {filteredPhysicalStock.length}</div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4">Item Code / Name</th>
                  <th className="py-2.5 px-4">Batch #</th>
                  <th className="py-2.5 px-4">Expiry Date</th>
                  <th className="py-2.5 px-4">Expiry Status</th>
                  <th className="py-2.5 px-4 text-right">Physical Units</th>
                  <th className="py-2.5 px-4 text-right">Bonus Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredPhysicalStock.slice(0, 500).map((row, idx) => (
                  <tr key={`${row.prodCode}-${row.batchCode}-${idx}`} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4 font-semibold text-slate-800 whitespace-nowrap">{row.company}</td>
                    <td className="py-2 px-4">
                      <div className="font-medium text-slate-900">{row.prodName}</div>
                      <div className="text-[11px] font-mono text-slate-500">{row.prodCode}</div>
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-800 whitespace-nowrap">{row.batchCode}</td>
                    <td className="py-2 px-4 font-mono whitespace-nowrap">
                      {row.rawExpiry || row.expiryMonth || '-'}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded ${
                          row.status === 'expired'
                            ? 'bg-rose-100 text-rose-800'
                            : row.status === 'critical'
                            ? 'bg-orange-100 text-orange-800'
                            : row.status === 'short'
                            ? 'bg-amber-100 text-amber-800'
                            : row.status === 'safe'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {row.status === 'safe' ? 'OK' : row.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 px-4 text-right font-mono font-bold text-slate-900">{row.units}</td>
                    <td className="py-2 px-4 text-right font-mono text-slate-700">{row.bonus}</td>
                  </tr>
                ))}
                {filteredPhysicalStock.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                      No physical stock batches matched your filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredPhysicalStock.length > 500 && (
            <div className="px-4 py-2 text-xs text-slate-500 bg-slate-50 border-t border-slate-200">
              Showing first 500 of {filteredPhysicalStock.length} batches. Use search or company filter to narrow results.
            </div>
          )}
        </div>
      )}

      {/* TAB 4: RETURN SUMMARY & APPROVAL (SALESMAN / AREA GROUPED + FIFO SHORTAGE) */}
      {activeTab === 'returns' && (
        <WarehouseReturnSummaryTab
          role={role}
          actor={actor}
          companyName={companyName}
          customers={customers}
          distributionSales={distributionSales}
          pharmaReturns={pharmaReturns}
          stockBatches={stockBatches}
          onReload={onReload}
        />
      )}
    </div>
  );
}
