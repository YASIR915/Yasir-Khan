import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DistributionSale,
  Invoice,
  InvoiceItem,
  PharmaReturn,
  PharmaReturnCondition,
  PharmaReturnStatus,
  PharmaReturnType,
  Product,
  SalesmanDocument,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { InvoiceWiseReturnModal } from './InvoiceWiseReturnModal';
import { formatMoney } from '../../lib/rbac';
import {
  adminApproveReturnException,
  approveAndAdjustPharmaReturn,
  createPharmaReturn,
  deletePharmaReturn,
  moveStockToDamage,
  rejectPharmaReturn,
  updatePharmaReturnStatus,
} from '../../lib/pharmaOpsService';
import {
  checkSalesReturnEligibility,
  getCustomerPurchasedItems,
} from '../../lib/returnEligibilityEngine';
import type { ActorContext } from '../../lib/erpService';

interface ReturnsHubViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName?: string;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  distributionSales?: DistributionSale[];
  invoices?: Invoice[];
  invoiceItemsById?: Record<string, InvoiceItem[]>;
  products: Product[];
  stockBatches?: StockBatch[];
  returnsList: PharmaReturn[];
  salesmen?: SalesmanDocument[];
  salesReps?: SalesRep[];
  mode?: 'sales_return' | 'transfer_out';
  onReload: () => Promise<void>;
}

const CONDITION_LABELS: Record<PharmaReturnCondition, string> = {
  resaleable: 'Resaleable',
  short_expiry: 'Short Expiry',
  expired: 'Expired',
  damaged: 'Damaged',
};

const STATUS_BADGE: Record<PharmaReturnStatus, string> = {
  pending: 'bg-amber-100 text-amber-900 border-amber-300',
  approved: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  settled: 'bg-blue-100 text-blue-900 border-blue-300',
  rejected: 'bg-rose-100 text-rose-900 border-rose-300',
};

const STATUS_LABEL: Record<PharmaReturnStatus, string> = {
  pending: 'Pending Verify',
  approved: 'In ERP',
  settled: 'Settled',
  rejected: 'Rejected',
};

type WorkflowTab = 'admin_approval' | 'pending' | 'approved' | 'rejected' | 'all';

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

export function ReturnsHubView({
  role,
  actor,
  companyName = 'Distribution ERP',
  currency,
  companies,
  customers,
  distributionSales = [],
  invoices = [],
  invoiceItemsById = {},
  products,
  stockBatches = [],
  returnsList,
  salesmen = [],
  salesReps = [],
  mode = 'sales_return',
  onReload,
}: ReturnsHubViewProps) {
  const isTransferOutMode = mode === 'transfer_out';
  const fixedReturnType: PharmaReturnType = isTransferOutMode ? 'company_return' : 'sales_return';
  const canManage = role === 'admin' || role === 'manager';
  const isAdmin = role === 'admin';
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>('pending');
  const [collectorFilter, setCollectorFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [errBanner, setErrBanner] = useState<string | null>(null);

  // New Pickup Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [invReturnOpen, setInvReturnOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [returnType, setReturnType] = useState<PharmaReturnType>(fixedReturnType);
  const [returnDate, setReturnDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [company, setCompany] = useState(companies[0] || 'GENERAL');
  const [partyName, setPartyName] = useState('');
  const [partyCode, setPartyCode] = useState('');
  const [collectedByName, setCollectedByName] = useState(actor.displayName || '');
  const [prodId, setProdId] = useState('');
  const [manualProdName, setManualProdName] = useState('');
  const [manualProdCode, setManualProdCode] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [qty, setQty] = useState('1');
  const [rate, setRate] = useState('');
  const [condition, setCondition] = useState<PharmaReturnCondition>('expired');
  const [refNo, setRefNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [exceptionReason, setExceptionReason] = useState('');

  // Warehouse Verification Modal state
  const [verifyItem, setVerifyItem] = useState<PharmaReturn | null>(null);
  const [verifyQty, setVerifyQty] = useState('');
  const [verifyCondition, setVerifyCondition] = useState<PharmaReturnCondition>('expired');
  const [verifyAddToStock, setVerifyAddToStock] = useState(false);
  const [verifyMoveToDamage, setVerifyMoveToDamage] = useState(false);
  const [verifyPostCredit, setVerifyPostCredit] = useState(true);
  const [verifyRefNo, setVerifyRefNo] = useState('');
  const [verifyNote, setVerifyNote] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyErr, setVerifyErr] = useState<string | null>(null);

  // Filter strictly by mode (Sales Return = SRN only; Transfer Out = Company Return / PRN only)
  // Employees only see their own submitted pickup entries
  const scopedReturns = useMemo(() => {
    const byType = returnsList.filter((r) => r.returnType === fixedReturnType);
    if (canManage) return byType;
    return byType.filter((r) => r.createdBy === actor.uid);
  }, [returnsList, fixedReturnType, canManage, actor.uid]);

  const collectors = useMemo(() => {
    const s = new Set<string>();
    for (const r of scopedReturns) {
      const name = (r.collectedByName || r.createdByName || '').trim();
      if (name) s.add(name);
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [scopedReturns]);

  const stats = useMemo(() => {
    let adminApprovalCount = 0;
    let pendingCount = 0;
    let pendingAmount = 0;
    let approvedCount = 0;
    let approvedAmount = 0;
    let rejectedCount = 0;
    for (const r of scopedReturns) {
      if (r.status === 'pending') {
        pendingCount += 1;
        pendingAmount += r.totalAmount;
        if (r.requiresAdminApproval && !r.adminExceptionApproved) {
          adminApprovalCount += 1;
        }
      } else if (r.status === 'approved' || r.status === 'settled') {
        approvedCount += 1;
        approvedAmount += r.totalAmount;
      } else if (r.status === 'rejected') {
        rejectedCount += 1;
      }
    }
    return { adminApprovalCount, pendingCount, pendingAmount, approvedCount, approvedAmount, rejectedCount };
  }, [scopedReturns]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedReturns.filter((r) => {
      if (workflowTab === 'admin_approval' && !(r.status === 'pending' && r.requiresAdminApproval && !r.adminExceptionApproved)) {
        return false;
      }
      if (workflowTab === 'pending' && r.status !== 'pending') return false;
      if (workflowTab === 'approved' && r.status !== 'approved' && r.status !== 'settled') return false;
      if (workflowTab === 'rejected' && r.status !== 'rejected') return false;
      const col = (r.collectedByName || r.createdByName || '').trim();
      if (collectorFilter !== 'all' && col !== collectorFilter) return false;
      if (fromDate && r.returnDate < fromDate) return false;
      if (toDate && r.returnDate > toDate) return false;
      if (!q) return true;
      return `${r.returnNumber} ${r.partyName} ${r.company} ${r.prodName} ${r.prodCode} ${r.batchCode || ''} ${col}`
        .toLowerCase()
        .includes(q);
    });
  }, [scopedReturns, workflowTab, collectorFilter, fromDate, toDate, searchQuery]);

  const filteredTotal = useMemo(
    () => filtered.reduce((acc, r) => acc + (Number(r.totalAmount) || 0), 0),
    [filtered]
  );

  const selectedFormProduct = useMemo(() => products.find((p) => p.id === prodId), [products, prodId]);
  const resolvedFormProdCode = selectedFormProduct?.sku || manualProdCode.trim();
  const resolvedFormProdName = selectedFormProduct?.name || manualProdName.trim();

  const allPartySuggestions = useMemo(() => {
    const map = new Map<string, { name: string; code?: string }>();
    for (const c of customers) {
      const name = (c.company || c.name || '').trim();
      if (name) map.set(name.toLowerCase(), { name, code: c.custCode });
    }
    for (const s of distributionSales) {
      const name = (s.custName || '').trim();
      if (name && !map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), { name, code: s.custCode });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [customers, distributionSales]);

  const customerPurchasedItems = useMemo(() => {
    if (returnType !== 'sales_return' || (!partyName.trim() && !partyCode.trim())) return [];
    return getCustomerPurchasedItems({
      partyCode,
      partyName,
      distributionSales,
      invoices,
      invoiceItemsById,
      existingReturns: returnsList,
    });
  }, [returnType, partyCode, partyName, distributionSales, invoices, invoiceItemsById, returnsList]);

  const returnEligibility = useMemo(() => {
    if (returnType !== 'sales_return') return null;
    if (!partyName.trim()) return null;
    if (!resolvedFormProdCode && !resolvedFormProdName) return null;
    return checkSalesReturnEligibility({
      partyCode,
      partyName,
      prodCode: resolvedFormProdCode,
      prodName: resolvedFormProdName,
      batchCode,
      qty: Number(qty) || 0,
      distributionSales,
      invoices,
      invoiceItemsById,
      existingReturns: returnsList,
    });
  }, [
    returnType,
    partyCode,
    partyName,
    resolvedFormProdCode,
    resolvedFormProdName,
    batchCode,
    qty,
    distributionSales,
    invoices,
    invoiceItemsById,
    returnsList,
  ]);

  const batchSuggestionsForSelectedProd = useMemo(() => {
    const prod = products.find((p) => p.id === prodId);
    if (!prod) return [];
    const skuNorm = (prod.sku || '').trim().toUpperCase();
    return stockBatches
      .filter((b) => (b.prodCode || '').trim().toUpperCase() === skuNorm)
      .slice(0, 30);
  }, [products, prodId, stockBatches]);

  const openPickupModal = () => {
    setErrMsg(null);
    setReturnType(fixedReturnType);
    const first = products[0];
    setProdId(first?.id || '');
    setManualProdCode('');
    setManualProdName('');
    setCompany(companies[0] || first?.category || 'GENERAL');
    setCollectedByName(actor.displayName || '');
    setPartyName('');
    setPartyCode('');
    setBatchCode('');
    setExpiryDate('');
    setQty('1');
    setRate(first ? String(first.unitPrice || first.costPrice || '') : '');
    setCondition('expired');
    setRefNo('');
    setRemarks('');
    setExceptionReason('');
    setModalOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    const prod = products.find((p) => p.id === prodId);
    const chosenProdCode = prod?.sku || manualProdCode.trim() || 'ITEM';
    const chosenProdName = prod?.name || manualProdName.trim();
    if (!chosenProdName) {
      setErrMsg('Please select or enter an item name.');
      return;
    }

    const isSalesReturn = returnType === 'sales_return';
    const elig = isSalesReturn
      ? checkSalesReturnEligibility({
          partyCode,
          partyName,
          prodCode: chosenProdCode,
          prodName: chosenProdName,
          batchCode,
          qty: Number(qty) || 0,
          distributionSales,
          invoices,
          invoiceItemsById,
          existingReturns: returnsList,
        })
      : null;

    const needsAdminException = Boolean(isSalesReturn && elig && !elig.eligible);
    if (needsAdminException && exceptionReason.trim().length < 5) {
      setErrMsg(
        'Yeh stock/batch is customer ne past mein purchase nahi kiya (ya qty zyada hai). Return lene se pehle Admin Approval ke liye kam az kam 5 harf ka reason likhein.'
      );
      return;
    }

    setSaving(true);
    try {
      const created = await createPharmaReturn(actor, {
        returnType,
        returnDate,
        company,
        partyName: returnType === 'company_return' ? partyName || company : partyName,
        partyCode: partyCode || undefined,
        prodCode: chosenProdCode,
        prodName: chosenProdName,
        batchCode,
        expiryDate,
        qty: Number(qty) || 0,
        rate: Number(rate) || prod?.unitPrice || 0,
        condition,
        refNo: refNo || elig?.matchedInvoiceNo,
        remarks,
        collectedByName: collectedByName.trim() || actor.displayName || 'Staff',
        matchStatus: elig?.status,
        soldRefInvoice: elig?.matchedInvoiceNo,
        soldQtyRef: elig?.soldQty,
        requiresAdminApproval: needsAdminException,
        exceptionReason: needsAdminException ? exceptionReason.trim() : undefined,
      });
      await onReload();
      setModalOpen(false);
      setWorkflowTab(needsAdminException ? 'admin_approval' : 'pending');
      setNotice(
        needsAdminException
          ? `${created.returnNumber} ADMIN APPROVAL ke liye bhej diya gaya hai. Jab tak Admin approve na karein, yeh return pick ya ERP mein add nahi ho sakta.`
          : `${created.returnNumber} submitted as PENDING pickup (Verified against past sale). It will enter ERP once Warehouse Incharge / Admin approves.`
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save return pickup.');
    } finally {
      setSaving(false);
    }
  };

  const openVerifyModal = (r: PharmaReturn) => {
    setVerifyErr(null);
    setVerifyItem(r);
    setVerifyQty(String(r.verifiedQty ?? r.qty));
    setVerifyCondition(r.condition);
    // Resaleable sales returns default to adding back to stock; damaged sales returns route to Damage Stock; company returns default to deducting stock.
    const isDamagedSalesReturn = r.returnType === 'sales_return' && r.condition === 'damaged';
    setVerifyAddToStock(
      r.returnType === 'company_return' ? true : r.condition === 'resaleable'
    );
    setVerifyMoveToDamage(isDamagedSalesReturn);
    setVerifyPostCredit(r.returnType === 'sales_return');
    setVerifyRefNo(r.refNo || '');
    setVerifyNote(r.verificationNote || '');
  };

  const handleApproveAndAdjust = async () => {
    if (!verifyItem) return;
    setVerifyErr(null);
    setVerifying(true);
    try {
      const routeToDamage =
        verifyItem.returnType === 'sales_return' &&
        verifyCondition === 'damaged' &&
        verifyMoveToDamage;
      const res = await approveAndAdjustPharmaReturn(actor, verifyItem, {
        verifiedQty: Number(verifyQty) || 0,
        condition: verifyCondition,
        addToStock: routeToDamage ? false : verifyAddToStock,
        postCreditNote: verifyPostCredit,
        verificationNote: verifyNote,
        refNo: verifyRefNo,
        stockBatches,
      });
      let movedDamageNumber: string | null = null;
      if (routeToDamage) {
        const dmg = await moveStockToDamage(actor, {
          damageDate: new Date().toISOString().slice(0, 10),
          company: verifyItem.company,
          prodCode: verifyItem.prodCode,
          prodName: verifyItem.prodName,
          batchCode: verifyItem.batchCode || 'DAMAGE',
          expiryDate: verifyItem.expiryDate,
          qty: res.adjustedQty,
          rate: verifyItem.rate,
          reason: 'other',
          deductFromSaleable: false,
          sourceReturnId: verifyItem.id,
          remarks: `From SRN ${verifyItem.returnNumber} (${verifyItem.partyName})`,
          stockBatches,
        });
        movedDamageNumber = dmg.damageNumber;
      }
      await onReload();
      setVerifyItem(null);
      const parts: string[] = [`${verifyItem.returnNumber} approved & uploaded to ERP (Qty ${res.adjustedQty})`];
      if (res.stockBatchId) parts.push('Stock adjusted');
      if (movedDamageNumber) parts.push(`Moved to Damage Stock ${movedDamageNumber}`);
      if (res.ledgerNoteId) parts.push('Party Credit Note posted');
      setNotice(parts.join(' · ') + '.');
    } catch (err) {
      setVerifyErr(err instanceof Error ? err.message : 'Approval & ERP upload failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleReject = async () => {
    if (!verifyItem) return;
    setVerifyErr(null);
    setVerifying(true);
    try {
      await rejectPharmaReturn(actor, verifyItem, verifyNote || 'Rejected during warehouse verification');
      await onReload();
      setVerifyItem(null);
      setNotice(`${verifyItem.returnNumber} rejected. No stock or ledger changes were made.`);
    } catch (err) {
      setVerifyErr(err instanceof Error ? err.message : 'Unable to reject return.');
    } finally {
      setVerifying(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Return #',
      'Date',
      'Type',
      'Status',
      'ERP Adjusted',
      'Collected By',
      'Party',
      'Company',
      'Item Code',
      'Item Name',
      'Batch',
      'Expiry',
      'Pickup Qty',
      'Verified Qty',
      'Rate',
      'Amount',
      'Condition',
      'Approved By',
      'Approved Date',
      'Note',
    ];
    const body = filtered.map((r) => [
      r.returnNumber,
      r.returnDate,
      r.returnType === 'sales_return' ? 'SRN' : 'PRN',
      STATUS_LABEL[r.status],
      r.erpAdjusted ? 'YES' : 'NO (Pending)',
      r.collectedByName || r.createdByName,
      r.partyName,
      r.company,
      r.prodCode,
      r.prodName,
      r.batchCode || '',
      r.expiryDate || '',
      String(r.qty),
      r.verifiedQty !== undefined ? String(r.verifiedQty) : '',
      String(r.rate),
      String(r.totalAmount),
      CONDITION_LABELS[r.condition],
      r.approvedByName || '',
      r.approvedDate || '',
      r.verificationNote || r.remarks || '',
    ]);
    downloadCsv(`returns-${workflowTab}-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...body]);
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:border-0 print:p-0">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0 print:hidden">
            <RotateCcw className="w-5 h-5 text-indigo-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {isTransferOutMode
                ? `${companyName} — Transfer Out (Company Return / PRN)`
                : `${companyName} — Sales Return (SRN) & Warehouse Verification`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isTransferOutMode ? (
                <>Company ko wapas bhejne wala stock (<strong>Transfer Out / PRN</strong>) yahan record aur approve hota hai.</>
              ) : (
                <>Mobile / PC sales return pickup <strong>PENDING</strong> rehta hai jab tak Warehouse Incharge ya Admin verify &amp; approve na karein. Company return ab alag <strong>Transfer Out</strong> menu mein hai.</>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Report</span>
          </button>
          {!isTransferOutMode && (
            <button
              type="button"
              onClick={() => setInvReturnOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-indigo-700 text-white hover:bg-indigo-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>+ Invoice-Wise Return</span>
            </button>
          )}
          <button
            type="button"
            onClick={openPickupModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800"
          >
            <Plus className="w-4 h-4" />
            <span>{isTransferOutMode ? 'New Transfer Out (PRN)' : 'New Sales Return Pickup'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-3 print:hidden">
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {errBanner && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3 print:hidden">
          <span>{errBanner}</span>
          <button type="button" onClick={() => setErrBanner(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 print:hidden">
        <button
          type="button"
          onClick={() => setWorkflowTab('pending')}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            workflowTab === 'pending' ? 'border-amber-400 ring-1 ring-amber-300' : 'border-amber-200 hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-amber-800">
            <span>Pending Warehouse Verify</span>
            <Clock className="w-4 h-4" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-amber-900">{stats.pendingCount}</span>
            <span className="font-mono text-xs font-semibold text-amber-700">
              {formatMoney(stats.pendingAmount, currency)}
            </span>
          </div>
          <div className="text-[10px] text-amber-700 mt-1">Not added to ERP stock / ledger yet</div>
        </button>

        <button
          type="button"
          onClick={() => setWorkflowTab('approved')}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            workflowTab === 'approved' ? 'border-emerald-500 ring-1 ring-emerald-300' : 'border-emerald-200 hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>Approved &amp; Adjusted in ERP</span>
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-emerald-900">{stats.approvedCount}</span>
            <span className="font-mono text-xs font-semibold text-emerald-700">
              {formatMoney(stats.approvedAmount, currency)}
            </span>
          </div>
          <div className="text-[10px] text-emerald-700 mt-1">Verified by Warehouse / Admin</div>
        </button>

        <button
          type="button"
          onClick={() => setWorkflowTab('rejected')}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            workflowTab === 'rejected' ? 'border-rose-400 ring-1 ring-rose-300' : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <span>Rejected Returns</span>
            <XCircle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">{stats.rejectedCount}</div>
          <div className="text-[10px] text-slate-500 mt-1">Excluded from stock &amp; credit notes</div>
        </button>
      </div>

      {/* Filters & Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 space-y-2.5 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {([
                {
                  id: 'admin_approval',
                  label: `Admin Approval (${stats.adminApprovalCount})`,
                },
                { id: 'pending', label: `Pending (${stats.pendingCount})` },
                { id: 'approved', label: `Approved / In ERP (${stats.approvedCount})` },
                { id: 'rejected', label: `Rejected (${stats.rejectedCount})` },
                { id: 'all', label: 'All' },
              ] as Array<{ id: WorkflowTab; label: string }>).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWorkflowTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    workflowTab === tab.id
                      ? tab.id === 'admin_approval'
                        ? 'bg-rose-700 text-white'
                        : 'bg-slate-900 text-white'
                      : tab.id === 'admin_approval' && stats.adminApprovalCount > 0
                      ? 'bg-rose-50 text-rose-800 border border-rose-300 hover:bg-rose-100'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="text-xs font-mono font-semibold text-slate-700">
              Report Total: {formatMoney(filteredTotal, currency)} ({filtered.length} rows)
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isTransferOutMode ? 'Search PRN, company, item, batch...' : 'Search SRN, party, item, batch, boy...'}
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={collectorFilter}
              onChange={(e) => setCollectorFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Boys / Staff</option>
              {collectors.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
              title="From Date"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
              title="To Date"
            />
          </div>
        </div>

        {/* Print-only summary header */}
        <div className="hidden print:block px-4 py-2 border-b border-slate-300 text-xs">
          <strong>
            {workflowTab === 'pending'
              ? 'RETURN PICKUP HANDOVER SHEET (PENDING WAREHOUSE VERIFICATION — NOT IN ERP)'
              : workflowTab === 'approved'
              ? 'VERIFIED & ERP-ADJUSTED RETURNS REPORT'
              : 'RETURNS REPORT'}
          </strong>
          {' · '}
          Collector: {collectorFilter === 'all' ? 'All' : collectorFilter}
          {' · '}
          Rows: {filtered.length}
          {' · '}
          Total: {formatMoney(filteredTotal, currency)}
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            <ClipboardCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            {workflowTab === 'pending'
              ? 'No pending pickups awaiting warehouse verification.'
              : 'No return records match the selected filters.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-left">Return # / Date</th>
                  <th className="px-3 py-2.5 text-left">Boy / Staff</th>
                  <th className="px-3 py-2.5 text-left">Party / Company</th>
                  <th className="px-3 py-2.5 text-left">Item &amp; Batch</th>
                  <th className="px-3 py-2.5 text-right">Qty (Ver.)</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-3 py-2.5 text-left">Condition</th>
                  <th className="px-3 py-2.5 text-left">ERP Status</th>
                  {canManage && <th className="px-3 py-2.5 text-right print:hidden">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">{r.returnNumber}</div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {r.returnDate} · {r.returnType === 'sales_return' ? 'SRN' : 'PRN'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{r.collectedByName || r.createdByName}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{r.partyName}</div>
                      <div className="text-[10px] text-slate-500">{r.company}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{r.prodName}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {r.batchCode ? `Batch ${r.batchCode}` : r.prodCode}
                        {r.expiryDate ? ` · Exp ${r.expiryDate}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div>{r.qty}</div>
                      {r.verifiedQty !== undefined && r.verifiedQty !== r.qty && (
                        <div className="text-[10px] text-emerald-700 font-semibold">OK: {r.verifiedQty}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                      {formatMoney(r.totalAmount, currency)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                      {CONDITION_LABELS[r.condition]}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${STATUS_BADGE[r.status]}`}>
                        {STATUS_LABEL[r.status]}
                      </span>
                      {r.requiresAdminApproval && !r.adminExceptionApproved && r.status === 'pending' && (
                        <div className="mt-1 px-1.5 py-0.5 text-[10px] font-bold rounded bg-rose-100 text-rose-800 border border-rose-300 inline-block">
                          Waiting Admin Approval
                        </div>
                      )}
                      {r.requiresAdminApproval && r.adminExceptionApproved && (
                        <div className="mt-0.5 text-[10px] font-semibold text-emerald-700">
                          Admin Allowed {r.adminApprovedByName ? `(${r.adminApprovedByName})` : ''}
                        </div>
                      )}
                      {r.exceptionReason && (
                        <div className="text-[10px] text-rose-700 max-w-[200px] truncate" title={r.exceptionReason}>
                          Reason: {r.exceptionReason}
                        </div>
                      )}
                      {r.erpAdjusted && (
                        <div className="text-[10px] text-emerald-700 mt-0.5 font-medium">
                          {r.stockBatchId ? `Stock ${r.returnType === 'sales_return' ? '+' : '-'}${r.stockAdjustedQty ?? r.verifiedQty ?? r.qty} ` : ''}
                          {r.ledgerNoteId ? '· CN✓' : ''}
                        </div>
                      )}
                      {r.approvedByName && (
                        <div className="text-[10px] text-slate-500">
                          by {r.approvedByName}
                        </div>
                      )}
                    </td>
                    {canManage && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap print:hidden">
                        <div className="inline-flex items-center gap-1">
                          {r.status === 'pending' && r.requiresAdminApproval && !r.adminExceptionApproved ? (
                            isAdmin ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void adminApproveReturnException(actor, r)
                                      .then(async () => {
                                        await onReload();
                                        setNotice(`Admin approved exception for ${r.returnNumber}. Ab return pick / warehouse verify kiya ja sakta hai.`);
                                      })
                                      .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Admin approval failed'))
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold bg-rose-700 text-white rounded hover:bg-rose-800"
                                >
                                  <ShieldCheck className="w-3 h-3" />
                                  Approve Exception
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void rejectPharmaReturn(actor, r, 'Rejected by Admin (unmatched batch/sale)')
                                      .then(async () => {
                                        await onReload();
                                        setNotice(`${r.returnNumber} rejected by Admin.`);
                                      })
                                      .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Reject failed'))
                                  }
                                  className="px-2 py-1 text-[10px] font-semibold border border-rose-300 text-rose-700 rounded hover:bg-rose-50"
                                >
                                  Reject
                                </button>
                              </>
                            ) : (
                              <span className="px-2 py-1 text-[10px] font-semibold rounded bg-rose-50 text-rose-700 border border-rose-200">
                                Admin Only
                              </span>
                            )
                          ) : r.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => openVerifyModal(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-700"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              Verify &amp; Upload
                            </button>
                          ) : null}
                          {r.status === 'approved' && (
                            <button
                              type="button"
                              onClick={() =>
                                void updatePharmaReturnStatus(actor, r, 'settled')
                                  .then(onReload)
                                  .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Failed to settle'))
                              }
                              className="px-2 py-1 text-[10px] font-semibold bg-blue-600 text-white rounded hover:bg-blue-700"
                            >
                              Mark Settled
                            </button>
                          )}
                          {role === 'admin' && (
                            <button
                              type="button"
                              onClick={() =>
                                void deletePharmaReturn(actor, r)
                                  .then(onReload)
                                  .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Failed to delete'))
                              }
                              className="p-1 text-slate-400 hover:text-rose-600"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Print signature row */}
        <div className="hidden print:flex items-center justify-between px-6 py-8 border-t border-slate-300 text-xs text-slate-700">
          <div>Collected By (Boy / Rep): ____________________</div>
          <div>Warehouse Incharge Sign: ____________________</div>
          <div>Admin Approval Sign: ____________________</div>
        </div>
      </div>

      {/* New Return Pickup Modal (Mobile & PC friendly) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-lg shadow-xl max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
              <div>
                <h3 className="text-sm font-bold text-slate-900">New Return Pickup (Mobile / PC)</h3>
                <p className="text-[11px] text-amber-700 font-medium">
                  Saves as PENDING — ERP stock &amp; ledger update only after Warehouse/Admin approval.
                </p>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3 text-xs">
              {errMsg && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{errMsg}</div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Return Type</label>
                  <div className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-slate-50 font-semibold text-slate-800">
                    {isTransferOutMode ? 'Transfer Out / Company Return (PRN)' : 'Sales Return (SRN)'}
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{isTransferOutMode ? 'Transfer Date' : 'Pickup Date'}</label>
                  <input
                    type="date"
                    required
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Collected By (Boy / Rep)</label>
                  <input
                    value={collectedByName}
                    onChange={(e) => setCollectedByName(e.target.value)}
                    placeholder="Boy / staff name"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Company</label>
                  <select
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {(companies.length ? companies : ['GENERAL']).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {returnType === 'sales_return' ? 'Party / Pharmacy Name' : 'Company / Recipient Name'}
                </label>
                <input
                  list="return-party-list"
                  required
                  value={partyName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPartyName(val);
                    const matched = allPartySuggestions.find(
                      (c) => c.name.toLowerCase() === val.trim().toLowerCase()
                    );
                    setPartyCode(matched?.code || '');
                  }}
                  placeholder={returnType === 'sales_return' ? 'Type or pick pharmacy' : 'Company name'}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
                <datalist id="return-party-list">
                  {allPartySuggestions.map((c) => (
                    <option key={`${c.code || ''}-${c.name}`} value={c.name} />
                  ))}
                </datalist>
              </div>

              {returnType === 'sales_return' && customerPurchasedItems.length > 0 && (
                <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 space-y-1.5">
                  <div className="text-[11px] font-bold text-blue-900">
                    Past Purchased Items for {partyName} (click to select item &amp; batch):
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {customerPurchasedItems.slice(0, 12).map((it) => (
                      <button
                        key={`${it.prodCode}-${it.prodName}`}
                        type="button"
                        onClick={() => {
                          const matchProd = products.find(
                            (p) =>
                              p.sku.toUpperCase() === it.prodCode.toUpperCase() ||
                              p.name.toLowerCase() === it.prodName.toLowerCase()
                          );
                          if (matchProd) {
                            setProdId(matchProd.id);
                          } else {
                            setProdId('');
                            setManualProdCode(it.prodCode);
                            setManualProdName(it.prodName);
                          }
                          if (it.company && companies.includes(it.company)) setCompany(it.company);
                          if (it.batches[0]) {
                            setBatchCode(it.batches[0].batchCode);
                            if (it.batches[0].lastRate) setRate(String(it.batches[0].lastRate));
                            if (it.batches[0].lastInvoiceNo) setRefNo(it.batches[0].lastInvoiceNo);
                          } else if (it.lastRate) {
                            setRate(String(it.lastRate));
                          }
                        }}
                        className="px-2 py-1 text-[10px] font-semibold bg-white border border-blue-300 text-blue-900 rounded hover:bg-blue-100"
                      >
                        {it.prodName} ({it.batches.length} batch)
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {products.length > 0 ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Item</label>
                  <select
                    value={prodId}
                    onChange={(e) => {
                      setProdId(e.target.value);
                      const p = products.find((x) => x.id === e.target.value);
                      if (p) {
                        setRate(String(p.unitPrice || p.costPrice || ''));
                        if (p.category && companies.includes(p.category)) setCompany(p.category);
                      }
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Item Code</label>
                    <input value={manualProdCode} onChange={(e) => setManualProdCode(e.target.value)} required className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Item Name</label>
                    <input value={manualProdName} onChange={(e) => setManualProdName(e.target.value)} required className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Batch</label>
                  <input
                    list="return-batch-list"
                    value={batchCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBatchCode(val);
                      const matched = batchSuggestionsForSelectedProd.find(
                        (b) => b.batchCode.toUpperCase() === val.trim().toUpperCase()
                      );
                      if (matched?.expiryDate && !expiryDate) setExpiryDate(matched.expiryDate);
                    }}
                    placeholder="Batch #"
                    className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <datalist id="return-batch-list">
                    {batchSuggestionsForSelectedProd.map((b) => (
                      <option key={b.id} value={b.batchCode} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Expiry</label>
                  <input value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} placeholder="04-2027" className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Qty</label>
                  <input type="number" min={1} required value={qty} onChange={(e) => setQty(e.target.value)} className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rate</label>
                  <input type="number" min={0} step="0.01" required value={rate} onChange={(e) => setRate(e.target.value)} className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>

              {/* Customer's exact sold batches picker for Sales Return */}
              {returnType === 'sales_return' && returnEligibility && returnEligibility.customerBatchesForItem.length > 0 && (
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-[10px] font-bold text-slate-700">
                    Sold Batches for this Customer (click to pick exact batch):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {returnEligibility.customerBatchesForItem.map((b) => (
                      <button
                        key={b.batchCode || 'none'}
                        type="button"
                        onClick={() => {
                          setBatchCode(b.batchCode);
                          if (b.lastRate) setRate(String(b.lastRate));
                          if (b.lastInvoiceNo) setRefNo(b.lastInvoiceNo);
                        }}
                        className={`px-2 py-1 rounded text-[10px] font-mono border ${
                          batchCode.trim().toUpperCase() === b.batchCode.toUpperCase()
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {b.batchCode || 'NO-BATCH'} · Left {b.remainingReturnableQty}/{b.soldQty}
                        {b.lastInvoiceNo ? ` · #${b.lastInvoiceNo}` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Past-Sale / Same-Batch Verification Banner */}
              {returnType === 'sales_return' && returnEligibility && (
                <div
                  className={`p-2.5 rounded-lg border text-[11px] space-y-2 ${
                    returnEligibility.eligible
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-rose-50 border-rose-300 text-rose-900'
                  }`}
                >
                  <div className="font-bold">
                    {returnEligibility.eligible ? '✓ Verified Past Sale' : '✕ Return Blocked — Admin Approval Required'}
                  </div>
                  <div>{returnEligibility.reason}</div>
                  {!returnEligibility.eligible && (
                    <div>
                      <label className="block font-semibold text-rose-900 mb-1">
                        Reason for Admin Exception Request *
                      </label>
                      <input
                        value={exceptionReason}
                        onChange={(e) => setExceptionReason(e.target.value)}
                        placeholder="e.g. Old manual bill / party bought before Excel upload..."
                        className="w-full px-2.5 py-1.5 border border-rose-300 rounded-lg bg-white text-slate-900"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Condition</label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as PharmaReturnCondition)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="expired">Expired</option>
                    <option value="short_expiry">Short Expiry</option>
                    <option value="damaged">Damaged</option>
                    <option value="resaleable">Resaleable</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Invoice / Ref #</label>
                  <input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="Optional" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pickup Remarks</label>
                <input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Seal intact / carton note..." className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className={`px-4 py-2 text-white rounded-lg font-semibold disabled:opacity-60 ${
                    returnType === 'sales_return' && returnEligibility && !returnEligibility.eligible
                      ? 'bg-rose-700 hover:bg-rose-800'
                      : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  {saving
                    ? 'Submitting...'
                    : returnType === 'sales_return' && returnEligibility && !returnEligibility.eligible
                    ? 'Send for Admin Approval'
                    : 'Submit Pending Pickup'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Warehouse Verify & Approve Modal (Admin / Manager only) */}
      {verifyItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Warehouse Verify &amp; Upload to ERP</h3>
                <p className="text-[11px] font-mono text-slate-500">
                  {verifyItem.returnNumber} · Collected by {verifyItem.collectedByName || verifyItem.createdByName}
                </p>
              </div>
              <button type="button" onClick={() => setVerifyItem(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              {verifyErr && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{verifyErr}</div>
              )}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                <div className="font-bold text-slate-900">{verifyItem.prodName}</div>
                <div className="text-slate-600">{verifyItem.partyName} · {verifyItem.company}</div>
                <div className="font-mono text-[11px] text-slate-500">
                  Batch {verifyItem.batchCode || '—'} · Exp {verifyItem.expiryDate || '—'} · Submitted Qty: <strong>{verifyItem.qty}</strong> × {verifyItem.rate}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Verified Qty</label>
                  <input
                    type="number"
                    min={1}
                    value={verifyQty}
                    onChange={(e) => setVerifyQty(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Verified Condition</label>
                  <select
                    value={verifyCondition}
                    onChange={(e) => {
                      const c = e.target.value as PharmaReturnCondition;
                      setVerifyCondition(c);
                      if (verifyItem.returnType === 'sales_return') {
                        setVerifyAddToStock(c === 'resaleable');
                        setVerifyMoveToDamage(c === 'damaged');
                      }
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="resaleable">Resaleable</option>
                    <option value="short_expiry">Short Expiry</option>
                    <option value="expired">Expired</option>
                    <option value="damaged">Damaged</option>
                  </select>
                </div>
              </div>

              <div className="text-right font-mono font-bold text-slate-900">
                Adjusted Value: {formatMoney((Number(verifyQty) || 0) * verifyItem.rate, currency)}
              </div>

              <div className="space-y-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={verifyAddToStock}
                    onChange={(e) => setVerifyAddToStock(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-emerald-950">
                      {verifyItem.returnType === 'sales_return'
                        ? 'Add verified qty back to ERP Stock (stockBatches)'
                        : 'Deduct verified qty from ERP Stock (stockBatches)'}
                    </strong>
                    <span className="block text-[10px] text-emerald-800">
                      Keep unchecked for expired/damaged items going straight to quarantine/disposal.
                    </span>
                  </span>
                </label>

                {verifyItem.returnType === 'sales_return' && verifyCondition === 'damaged' && (
                  <label className="flex items-start gap-2 cursor-pointer p-2 rounded bg-rose-50 border border-rose-200">
                    <input
                      type="checkbox"
                      checked={verifyMoveToDamage}
                      onChange={(e) => {
                        setVerifyMoveToDamage(e.target.checked);
                        if (e.target.checked) setVerifyAddToStock(false);
                      }}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="text-rose-900">
                        Move verified qty to Damage Stock (Transfer Out only)
                      </strong>
                      <span className="block text-[10px] text-rose-800">
                        Excluded from Sales Invoices automatically — appears in Damage Stock (D2) for Transfer Out / PRN.
                      </span>
                    </span>
                  </label>
                )}

                {verifyItem.returnType === 'sales_return' && (
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={verifyPostCredit}
                      onChange={(e) => setVerifyPostCredit(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="text-emerald-950">Post Credit Note to Party Balance Ledger</strong>
                      <span className="block text-[10px] text-emerald-800">
                        Automatically creates a posted sales_return credit entry in partyLedgerNotes.
                      </span>
                    </span>
                  </label>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ref / GRN / Credit #</label>
                <input
                  value={verifyRefNo}
                  onChange={(e) => setVerifyRefNo(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Warehouse Verification Note / Reject Reason</label>
                <input
                  value={verifyNote}
                  onChange={(e) => setVerifyNote(e.target.value)}
                  placeholder="Count OK / seal checked / reason if rejected"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void handleReject()}
                  className="px-3 py-2 text-xs font-semibold rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                >
                  Reject
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVerifyItem(null)}
                    className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => void handleApproveAndAdjust()}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {verifying ? 'Uploading...' : 'Approve & Upload to ERP'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <InvoiceWiseReturnModal
        open={invReturnOpen}
        onClose={() => setInvReturnOpen(false)}
        actor={actor}
        currency={currency}
        distributionSales={distributionSales}
        invoices={invoices}
        invoiceItemsById={invoiceItemsById}
        stockBatches={stockBatches}
        existingReturns={returnsList}
        salesmen={salesmen}
        salesReps={salesReps}
        onSaved={async (msg) => {
          await onReload();
          setWorkflowTab('pending');
          setNotice(msg);
        }}
      />
    </div>
  );
}
