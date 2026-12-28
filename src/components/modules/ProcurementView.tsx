import React, { useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  Plus,
  Search,
  Trash2,
  CheckCircle2,
  PackagePlus,
  X,
  Ban,
  Eye,
  Lock,
  AlertTriangle,
  FileSpreadsheet,
  FileDown,
  Save,
  Boxes,
  Receipt,
  Copy,
} from 'lucide-react';
import {
  AccountOnMode,
  CashBookEntry,
  Customer,
  DistributionSale,
  OrgSettings,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderStatus,
  UserRole,
  Vendor,
  WarehouseStockReceipt,
} from '../../types/erp';
import {
  ISSUE_TYPE_LABELS,
  buildGrnRemarksFromReceipt,
  markWarehouseReceiptGrnCompleted,
} from '../../lib/warehouseReceiptService';
import { VendorLedgerView } from './VendorLedgerView';
import { calcMrpFromTp, calcTpFromMrp, formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolvePurchaseOrderParties,
} from '../../lib/dualAccount';
import {
  computePurchaseLine,
  computePurchaseTotals,
  DEFAULT_SALES_TAX_RATE,
  DEFAULT_WHT_236G_RATE,
  discountAmountToPct,
  findDuplicateCompanyInvoice,
  previewNextGrnNumber,
  SALES_TAX_PRESETS,
  summarizePurchaseTax,
  WHT_236G_PRESETS,
} from '../../lib/purchaseEngine';
import {
  ActorContext,
  createPurchaseOrderWithItems,
  deletePurchaseOrder,
  deleteVendor,
  fetchPurchaseOrderItems,
  saveVendor,
  updatePurchaseOrderItemBatches,
  updatePurchaseOrderMeta,
  updatePurchaseOrderStatus,
} from '../../lib/erpService';
import {
  buildShortSupplyClaimText,
  computePoReceiveVariance,
  type PoReceiveLineInput,
} from '../../lib/opsEnhancementsEngine';
import {
  checkStockBatchExpiryLines,
  isValidBatchNo,
  isValidExpiryDate,
} from '../../lib/batchExpiryGuard';

interface ProcurementViewProps {
  role: UserRole;
  actor: ActorContext;
  settings: OrgSettings;
  customers?: Customer[];
  distributionSales?: DistributionSale[];
  vendors: Vendor[];
  purchaseOrders: PurchaseOrder[];
  cashBookEntries?: CashBookEntry[];
  products: Product[];
  warehouseReceipts?: WarehouseStockReceipt[];
  onOpenWarehouseReceipts?: () => void;
  onReload: () => Promise<void>;
}

interface DraftPoLine {
  productId: string;
  batchNo: string;
  expiryDate: string;
  mrp: number;
  tp: number;
  unitsPerCarton: number;
  cartons: number;
  looseUnits: number;
  cartonAdjustment: number;
  bonusQty: number;
  discountPct: number;
  discountAmount: number;
  discountMode: 'pct' | 'amt';
  fixedDistPct?: number;
  unitCost: number;
}

const PO_STATUS_META: Record<PurchaseOrderStatus, { label: string; colorClass: string }> = {
  draft: { label: 'Draft', colorClass: 'text-slate-600' },
  pending_approval: { label: 'Pending Approval', colorClass: 'text-amber-700 font-medium' },
  approved: { label: 'Approved', colorClass: 'text-blue-700 font-medium' },
  received: { label: 'Received in Stock', colorClass: 'text-emerald-700 font-medium' },
  cancelled: { label: 'Cancelled', colorClass: 'text-slate-400 line-through' },
};

export function ProcurementView({
  role,
  actor,
  settings,
  customers = [],
  distributionSales = [],
  vendors,
  purchaseOrders,
  cashBookEntries = [],
  products,
  warehouseReceipts = [],
  onOpenWarehouseReceipts,
  onReload,
}: ProcurementViewProps) {
  const [tab, setTab] = useState<'orders' | 'tax_summary' | 'vendor_ledger' | 'vendors'>('orders');
  const [search, setSearch] = useState('');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [taxFromDate, setTaxFromDate] = useState('');
  const [taxToDate, setTaxToDate] = useState('');
  const [taxVendorFilter, setTaxVendorFilter] = useState('');
  const [includeCancelledTax, setIncludeCancelledTax] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // PO / GRN modal
  const [showPoModal, setShowPoModal] = useState(false);
  const [vendorId, setVendorId] = useState('');
  const [poDualAccountOn, setPoDualAccountOn] = useState<AccountOnMode>('normal');
  const [poSettlementPartyId, setPoSettlementPartyId] = useState('');
  const [poConfigureDual, setPoConfigureDual] = useState(false);
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [poStatus, setPoStatus] = useState<PurchaseOrderStatus>('pending_approval');
  const [companyInvoiceNo, setCompanyInvoiceNo] = useState('');
  const [companyInvoiceDate, setCompanyInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [salesTaxRate, setSalesTaxRate] = useState<number>(DEFAULT_SALES_TAX_RATE);
  const [wht236gRate, setWht236gRate] = useState<number>(DEFAULT_WHT_236G_RATE);
  const [cartonAdjustmentReason, setCartonAdjustmentReason] = useState('');
  const [poRemarks, setPoRemarks] = useState('');
  const [linkedReceiptId, setLinkedReceiptId] = useState('');
  const [items, setItems] = useState<DraftPoLine[]>([]);

  const forwardedReceipts = useMemo(
    () => warehouseReceipts.filter((r) => r.status === 'forwarded_to_it'),
    [warehouseReceipts]
  );

  const selectedLinkedReceipt = useMemo(
    () => warehouseReceipts.find((r) => r.id === linkedReceiptId) || null,
    [warehouseReceipts, linkedReceiptId]
  );

  // PO inspect / receive / edit tracking modal
  const [inspectPo, setInspectPo] = useState<PurchaseOrder | null>(null);
  const [inspectPoItems, setInspectPoItems] = useState<PurchaseOrderItem[]>([]);
  const [loadingPoItems, setLoadingPoItems] = useState(false);
  const [editCompInvNo, setEditCompInvNo] = useState('');
  const [editCompInvDate, setEditCompInvDate] = useState('');
  const [editAdjReason, setEditAdjReason] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [receiveAdjustments, setReceiveAdjustments] = useState<
    Record<string, { receivedQty: number; shortQty: number; extraBonusQty: number }>
  >({});
  const [claimCopied, setClaimCopied] = useState(false);

  // Vendor modal
  const [showVendorModal, setShowVendorModal] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vendorForm, setVendorForm] = useState({
    name: '',
    company: '',
    email: '',
    phone: '',
    category: 'Supply Chain',
    paymentTerms: 'Net 30',
    balance: 0,
    status: 'active' as 'active' | 'inactive',
    accountOn: 'normal' as AccountOnMode,
    settlementPartyId: '',
  });

  const currency = settings.currency || 'PKR';
  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, distributionSales),
    [customers, distributionSales]
  );

  const settlementPartyOptions = useMemo(() => {
    const out: Array<{ id: string; code: string; name: string }> = [];
    const seen = new Set<string>();
    vendors.forEach((v) => {
      if (!seen.has(v.id)) {
        seen.add(v.id);
        out.push({ id: v.id, code: 'VENDOR', name: v.company });
      }
    });
    unifiedParties.forEach((p) => {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        out.push({ id: p.id, code: p.custCode || '', name: p.company });
      }
    });
    return out;
  }, [vendors, unifiedParties]);

  const nextGrnPreview = useMemo(
    () => previewNextGrnNumber(purchaseOrders, orderDate),
    [purchaseOrders, orderDate]
  );

  const duplicateCompInv = useMemo(
    () => findDuplicateCompanyInvoice(purchaseOrders, vendorId, companyInvoiceNo),
    [purchaseOrders, vendorId, companyInvoiceNo]
  );

  const overallSummary = useMemo(() => summarizePurchaseTax(purchaseOrders), [purchaseOrders]);

  const filteredPOs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchaseOrders.filter((po) => {
      const resolved = resolvePurchaseOrderParties(po, vendors);
      if (
        !matchesPartyFilter(
          {
            originalCode: '',
            originalName: resolved.originalVendorName,
            settlementCode: resolved.settlementPartyCode,
            settlementName: resolved.settlementPartyName,
            accountOn: resolved.accountOn,
          },
          {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          }
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        po.poNumber.toLowerCase().includes(q) ||
        (po.grnNumber || '').toLowerCase().includes(q) ||
        (po.companyInvoiceNo || '').toLowerCase().includes(q) ||
        po.vendorName.toLowerCase().includes(q) ||
        (po.remarks || po.notes || '').toLowerCase().includes(q) ||
        resolved.settlementPartyName.toLowerCase().includes(q)
      );
    });
  }, [purchaseOrders, vendors, search, accountOnFilter, originalPartyFilter, settlementPartyFilter]);

  const filteredTaxPOs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchaseOrders.filter((po) => {
      if (!includeCancelledTax && po.status === 'cancelled') return false;
      if (taxVendorFilter && po.vendorId !== taxVendorFilter) return false;
      if (taxFromDate && po.orderDate < taxFromDate) return false;
      if (taxToDate && po.orderDate > taxToDate) return false;
      if (!q) return true;
      return (
        po.poNumber.toLowerCase().includes(q) ||
        (po.grnNumber || '').toLowerCase().includes(q) ||
        (po.companyInvoiceNo || '').toLowerCase().includes(q) ||
        po.vendorName.toLowerCase().includes(q) ||
        (po.remarks || po.notes || '').toLowerCase().includes(q)
      );
    });
  }, [purchaseOrders, includeCancelledTax, taxVendorFilter, taxFromDate, taxToDate, search]);

  const filteredTaxSummary = useMemo(
    () => summarizePurchaseTax(filteredTaxPOs),
    [filteredTaxPOs]
  );

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendors.filter((v) => {
      if (
        !matchesPartyFilter(
          {
            originalName: v.company,
            settlementCode: v.settlementPartyCode || '',
            settlementName: v.settlementPartyName || v.company,
            accountOn: v.accountOn === 'fake' ? 'fake' : 'normal',
          },
          {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          }
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        v.company.toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        (v.settlementPartyName || '').toLowerCase().includes(q)
      );
    });
  }, [vendors, search, accountOnFilter, originalPartyFilter, settlementPartyFilter]);

  const computedDraftLines = useMemo(
    () =>
      items.map((li) =>
        computePurchaseLine({
          unitsPerCarton: li.unitsPerCarton,
          cartons: li.cartons,
          looseUnits: li.looseUnits,
          cartonAdjustment: li.cartonAdjustment,
          bonusQty: li.bonusQty,
          discountPct: li.discountMode === 'pct' ? li.discountPct : undefined,
          discountAmount: li.discountAmount,
          unitCost: li.unitCost,
        })
      ),
    [items]
  );

  const draftTotals = useMemo(
    () =>
      computePurchaseTotals(computedDraftLines, {
        salesTaxRate,
        wht236gRate,
      }),
    [computedDraftLines, salesTaxRate, wht236gRate]
  );

  const syncPoDualFromVendor = (vId: string) => {
    const vend = vendors.find((x) => x.id === vId);
    if (vend?.accountOn === 'fake' && vend.settlementPartyName) {
      setPoConfigureDual(true);
      setPoDualAccountOn('fake');
      setPoSettlementPartyId(vend.settlementPartyId || '');
    } else {
      setPoConfigureDual(false);
      setPoDualAccountOn('normal');
      setPoSettlementPartyId('');
    }
  };

  const makeBlankLine = (p: Product): DraftPoLine => {
    const fixedPct =
      p.distributionPct !== undefined && Number(p.distributionPct) > 0
        ? Math.max(0, Math.min(100, Number(p.distributionPct)))
        : 0;
    return {
      productId: p.id,
      batchNo: '',
      expiryDate: '',
      mrp: p.mrp && p.mrp > 0 ? p.mrp : calcMrpFromTp(p.unitPrice),
      tp: p.unitPrice || 0,
      unitsPerCarton: 12,
      cartons: 1,
      looseUnits: 0,
      cartonAdjustment: 0,
      bonusQty: 0,
      discountPct: fixedPct,
      discountAmount: 0,
      discountMode: fixedPct > 0 ? 'pct' : 'amt',
      fixedDistPct: fixedPct > 0 ? fixedPct : undefined,
      unitCost: p.costPrice,
    };
  };

  const applyWarehouseReceiptToPoForm = (receipt: WarehouseStockReceipt | null) => {
    if (!receipt) {
      setLinkedReceiptId('');
      return;
    }
    setLinkedReceiptId(receipt.id);
    const normComp = receipt.companyName.trim().toLowerCase();
    const matchedVendor =
      vendors.find((v) => v.company.trim().toLowerCase() === normComp) ||
      vendors.find(
        (v) =>
          v.company.trim().toLowerCase().includes(normComp) ||
          normComp.includes(v.company.trim().toLowerCase())
      );
    if (matchedVendor) {
      setVendorId(matchedVendor.id);
      syncPoDualFromVendor(matchedVendor.id);
    }
    if (receipt.companyInvoiceNo) {
      setCompanyInvoiceNo(receipt.companyInvoiceNo);
    }
    if (receipt.receivedDate) {
      setOrderDate(receipt.receivedDate);
    }
    if (receipt.issueType !== 'ok') {
      const issueLabel = ISSUE_TYPE_LABELS[receipt.issueType] || receipt.issueType;
      const qtyParts = [
        receipt.damageQty ? `Damage: ${receipt.damageQty}` : '',
        receipt.lessQty ? `Less: ${receipt.lessQty}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      setCartonAdjustmentReason(
        `${issueLabel}${qtyParts ? ` (${qtyParts})` : ''}${receipt.remarks ? ` - ${receipt.remarks}` : ''}`.slice(0, 220)
      );
    }
    setPoRemarks(buildGrnRemarksFromReceipt(receipt));
  };

  const openNewPoModal = (prefillReceipt?: WarehouseStockReceipt) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    const v = vendors.find((x) => x.status === 'active') || vendors[0];
    const p = products.find((x) => x.status === 'active') || products[0];
    const today = new Date().toISOString().slice(0, 10);
    const vId = v?.id || '';
    setVendorId(vId);
    syncPoDualFromVendor(vId);
    setOrderDate(today);
    setExpectedDate(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
    setPoStatus(rbac.canApprovePO(role) ? 'approved' : 'pending_approval');
    setCompanyInvoiceNo('');
    setCompanyInvoiceDate(today);
    setSalesTaxRate(DEFAULT_SALES_TAX_RATE);
    setWht236gRate(DEFAULT_WHT_236G_RATE);
    setCartonAdjustmentReason('');
    setPoRemarks('');
    setLinkedReceiptId('');
    setItems(p ? [makeBlankLine(p)] : []);
    if (prefillReceipt) {
      applyWarehouseReceiptToPoForm(prefillReceipt);
    }
    setShowPoModal(true);
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    const vendor = vendors.find((v) => v.id === vendorId);
    if (!vendor) {
      setErrorMsg('Please select a company first.');
      return;
    }
    const chosenSettlement =
      poConfigureDual && poDualAccountOn === 'fake'
        ? settlementPartyOptions.find((s) => s.id === poSettlementPartyId)
        : undefined;
    if (poConfigureDual && poDualAccountOn === 'fake' && !chosenSettlement) {
      setErrorMsg('Select a Payment / Settlement Account when Purchase Dual Account = Fake.');
      return;
    }

    const validLines = items
      .map((li, idx) => {
        const prod = products.find((p) => p.id === li.productId);
        const calc = computedDraftLines[idx];
        if (!prod || !calc) return null;
        return {
          product: prod,
          batchNo: li.batchNo.trim(),
          expiryDate: li.expiryDate.trim(),
          mrp: Math.max(0, li.mrp),
          tp: Math.max(0, li.tp),
          unitsPerCarton: calc.unitsPerCarton,
          cartons: calc.cartons,
          looseUnits: calc.looseUnits,
          cartonAdjustment: calc.cartonAdjustment,
          bonusQty: calc.bonusQty,
          discountPct:
            li.discountMode === 'pct'
              ? calc.discountPct
              : discountAmountToPct(calc.grossAmount, calc.discountAmount),
          discountAmount: calc.discountAmount,
          quantity: calc.effectiveQty,
          unitCost: calc.unitCost,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (validLines.length === 0) {
      setErrorMsg('Add at least one SKU line item.');
      return;
    }
    const zeroLine = validLines.find((l) => l.quantity <= 0);
    if (zeroLine) {
      setErrorMsg(
        `Carton adjustment on "${zeroLine.product.name}" leaves 0 units. Adjust cartons or remove the line.`
      );
      return;
    }

    const batchCheck = checkStockBatchExpiryLines(
      'PURCHASE',
      validLines.map((l) => ({
        itemName: l.product.name,
        batchNo: l.batchNo,
        expiryDate: l.expiryDate,
        qty: l.quantity,
      })),
    );
    if (!batchCheck.valid) {
      setErrorMsg(batchCheck.firstError || 'Valid Batch No & Expiry Date har item par zaroori hai (NIL / 0 allowed nahi).');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const nextPoNum = `${settings.poPrefix || 'PO'}-${4001 + purchaseOrders.length}`;
      const enforcedStatus: PurchaseOrderStatus = rbac.canApprovePO(role) ? poStatus : 'pending_approval';
      let assignedGrn = nextGrnPreview.grnNumber;
      const createdPoId = await createPurchaseOrderWithItems(actor, {
        poNumber: nextPoNum,
        grnNumber: nextGrnPreview.grnNumber,
        grnYear: nextGrnPreview.year,
        grnSequence: nextGrnPreview.sequence,
        onAssignedGrnNumber: (num) => {
          assignedGrn = num;
        },
        companyInvoiceNo,
        companyInvoiceDate,
        vendor,
        status: enforcedStatus,
        orderDate,
        expectedDate,
        salesTaxRate,
        wht236gRate,
        cartonAdjustmentReason,
        notes: poRemarks,
        remarks: poRemarks,
        dualAccount: poConfigureDual
          ? {
              accountOn: poDualAccountOn,
              settlementPartyId: chosenSettlement?.id,
              settlementPartyCode: chosenSettlement?.code,
              settlementPartyName: chosenSettlement?.name,
            }
          : undefined,
        items: validLines,
      });
      if (selectedLinkedReceipt) {
        await markWarehouseReceiptGrnCompleted(actor, selectedLinkedReceipt, {
          poId: typeof createdPoId === 'string' ? createdPoId : undefined,
          grnNumber: assignedGrn,
        });
      }
      setLinkedReceiptId('');
      setShowPoModal(false);
      await onReload();
      setNoticeMsg(
        `Purchase saved with auto-generated ${assignedGrn}${companyInvoiceNo.trim() ? ` (Comp Inv: ${companyInvoiceNo.trim()})` : ''}${selectedLinkedReceipt ? ` · Linked WH Receipt ${selectedLinkedReceipt.receiptNumber} marked completed` : ''}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create purchase/GRN.');
    } finally {
      setBusy(false);
    }
  };

  const openPoInspect = async (po: PurchaseOrder) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setInspectPo(po);
    setEditCompInvNo(po.companyInvoiceNo || '');
    setEditCompInvDate(po.companyInvoiceDate || '');
    setEditAdjReason(po.cartonAdjustmentReason || '');
    setEditRemarks(po.remarks || po.notes || '');
    setInspectPoItems([]);
    setReceiveAdjustments({});
    setClaimCopied(false);
    setLoadingPoItems(true);
    try {
      const rows = await fetchPurchaseOrderItems(po.id);
      const mapped = rows.map((it) => {
        const prod = products.find((p) => p.id === it.productId);
        const tpVal = it.tp && it.tp > 0 ? it.tp : prod?.unitPrice || 0;
        const mrpVal =
          it.mrp && it.mrp > 0 ? it.mrp : prod?.mrp && prod.mrp > 0 ? prod.mrp : calcMrpFromTp(tpVal);
        return { ...it, mrp: mrpVal, tp: tpVal };
      });
      setInspectPoItems(mapped);
      const initAdj: Record<string, { receivedQty: number; shortQty: number; extraBonusQty: number }> = {};
      mapped.forEach((it) => {
        initAdj[it.id] = {
          receivedQty: it.quantity,
          shortQty: 0,
          extraBonusQty: 0,
        };
      });
      setReceiveAdjustments(initAdj);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load purchase order items.');
    } finally {
      setLoadingPoItems(false);
    }
  };

  const inspectVariance = useMemo(() => {
    const lines: PoReceiveLineInput[] = inspectPoItems.map((it) => {
      const adj = receiveAdjustments[it.id] || {
        receivedQty: it.quantity,
        shortQty: 0,
        extraBonusQty: 0,
      };
      return {
        productId: it.productId,
        productName: it.productName,
        billedQty: it.quantity,
        billedBonus: it.bonusQty || 0,
        unitCost: it.unitCost,
        receivedQty: adj.receivedQty,
        shortQty: adj.shortQty,
        extraBonusQty: adj.extraBonusQty,
      };
    });
    return computePoReceiveVariance(lines);
  }, [inspectPoItems, receiveAdjustments]);

  const handleCopyShortageClaim = async () => {
    if (!inspectPo || !inspectVariance.hasAnyMismatch) return;
    const text = buildShortSupplyClaimText({
      companyName: settings.companyName || 'Al-Harram Enterprises',
      vendorName: inspectPo.vendorName,
      poNumber: inspectPo.grnNumber || inspectPo.poNumber,
      companyInvoiceNo: editCompInvNo || inspectPo.companyInvoiceNo,
      variance: inspectVariance,
      currency,
    });
    try {
      await navigator.clipboard.writeText(text);
      setClaimCopied(true);
      setNoticeMsg('Short-supply claim note copied to clipboard — ready to paste into WhatsApp or Email.');
      setTimeout(() => setClaimCopied(false), 3000);
    } catch {
      setErrorMsg('Unable to copy claim note automatically.');
    }
  };

  const handleSaveInspectMeta = async () => {
    if (!inspectPo) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await updatePurchaseOrderMeta(actor, inspectPo, {
        companyInvoiceNo: editCompInvNo,
        companyInvoiceDate: editCompInvDate,
        cartonAdjustmentReason: editAdjReason,
        remarks: editRemarks,
      });
      setInspectPo({
        ...inspectPo,
        companyInvoiceNo: editCompInvNo.trim(),
        companyInvoiceDate: editCompInvDate.trim(),
        cartonAdjustmentReason: editAdjReason.trim(),
        remarks: editRemarks.trim(),
        notes: editRemarks.trim(),
      });
      await onReload();
      setNoticeMsg(`Updated tracking & remarks on ${inspectPo.grnNumber || inspectPo.poNumber}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update tracking details.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReceiveWithBatches = async () => {
    if (!inspectPo) return;
    const batchCheck = checkStockBatchExpiryLines(
      'GRN_RECEIVE',
      inspectPoItems.map((it) => {
        const adj = receiveAdjustments[it.id];
        const actualQty = adj ? Math.max(0, adj.receivedQty) : it.quantity;
        const actualBonus = (it.bonusQty || 0) + (adj ? Math.max(0, adj.extraBonusQty) : 0);
        return {
          itemName: it.productName || it.sku,
          batchNo: it.batchNo,
          expiryDate: it.expiryDate,
          qty: actualQty + actualBonus,
        };
      }),
      { skipZeroQty: true },
    );
    if (!batchCheck.valid) {
      setErrorMsg(batchCheck.firstError || 'Stock receive block — valid Batch No & Expiry Date zaroori hai (NIL / 0 allowed nahi).');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await updatePurchaseOrderItemBatches(
        actor,
        inspectPo,
        inspectPoItems.map((it) => ({
          itemId: it.id,
          batchNo: it.batchNo,
          expiryDate: it.expiryDate,
          mrp: it.mrp,
          tp: it.tp,
        }))
      );
      if (inspectVariance.hasAnyMismatch) {
        const claimTag = `[GRN VARIANCE: Short ${inspectVariance.totalShortQty} units (${formatMoney(inspectVariance.totalShortValue, currency)})${inspectVariance.totalExtraBonusQty > 0 ? `, Extra Bonus +${inspectVariance.totalExtraBonusQty}` : ''}]`;
        const details = inspectVariance.lines
          .filter((l) => l.hasMismatch)
          .map(
            (l) =>
              `${l.productName}: Billed ${l.billedQty}, Rcvd ${l.receivedQty}` +
              (l.shortQty > 0 ? `, Short ${l.shortQty}` : '') +
              (l.extraBonusQty > 0 ? `, +${l.extraBonusQty}B` : '')
          )
          .join('; ');
        const combinedRemarks = [editRemarks.trim(), `${claimTag} ${details}`].filter(Boolean).join(' | ');
        await updatePurchaseOrderMeta(actor, inspectPo, {
          companyInvoiceNo: editCompInvNo,
          companyInvoiceDate: editCompInvDate,
          cartonAdjustmentReason:
            editAdjReason.trim() ||
            `Short-supply / excess variance (Short ${inspectVariance.totalShortQty}, Extra Bonus +${inspectVariance.totalExtraBonusQty})`,
          remarks: combinedRemarks.slice(0, 500),
        });
      }
      await updatePurchaseOrderStatus(
        actor,
        inspectPo,
        'received',
        products,
        inspectPoItems.map((it) => {
          const prod = products.find((p) => p.id === it.productId);
          const adj = receiveAdjustments[it.id];
          const actualQty = adj ? Math.max(0, adj.receivedQty) : it.quantity;
          const actualBonus = (it.bonusQty || 0) + (adj ? Math.max(0, adj.extraBonusQty) : 0);
          return {
            productId: it.productId,
            sku: it.sku,
            productName: it.productName,
            company: prod?.category || 'LISKO',
            unitCost: it.unitCost,
            batchNo: it.batchNo,
            expiryDate: it.expiryDate,
            mrp: it.mrp,
            tp: it.tp,
            bonusQty: actualBonus,
            quantity: actualQty,
          };
        })
      );
      setInspectPo(null);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to receive stock and lock batches.');
    } finally {
      setBusy(false);
    }
  };

  const handlePoAction = async (po: PurchaseOrder, next: PurchaseOrderStatus) => {
    if (next === 'received') {
      await openPoInspect(po);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await updatePurchaseOrderStatus(actor, po, next, products);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update PO status.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadGrnPdf = (po: PurchaseOrder, lines: PurchaseOrderItem[]) => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(15);
    doc.text(`${settings.companyName || 'Al-Harram Enterprises'} — Goods Received Note (GRN)`, 40, 42);
    doc.setFontSize(10);
    doc.text(
      `GRN #: ${po.grnNumber || '—'}   |   PO #: ${po.poNumber}   |   Date: ${po.orderDate}   |   Status: ${PO_STATUS_META[po.status].label}`,
      40,
      62
    );
    doc.text(
      `Company: ${po.vendorName}   |   Company Inv #: ${po.companyInvoiceNo || '—'} (${po.companyInvoiceDate || '—'})`,
      40,
      78
    );
    if (po.remarks || po.notes) {
      doc.text(`Remarks: ${po.remarks || po.notes}`, 40, 94);
    }
    autoTable(doc, {
      startY: po.remarks || po.notes ? 110 : 96,
      head: [['SKU / Product', 'Batch', 'Exp', 'MRP', 'TP', 'Pack', 'Ctn', 'Loose', 'Ctn Adj', 'Bonus', 'Eff. Qty', 'Cost', 'Disc %', 'Disc', 'Line Total']],
      body: lines.map((it) => [
        `${it.sku} - ${it.productName}`,
        it.batchNo || '—',
        it.expiryDate || '—',
        it.mrp ? it.mrp.toFixed(2) : '—',
        it.tp ? it.tp.toFixed(2) : '—',
        String(it.unitsPerCarton ?? 1),
        String(it.cartons ?? 0),
        String(it.looseUnits ?? 0),
        String(it.cartonAdjustment ?? 0),
        String(it.bonusQty ?? 0),
        String(it.quantity),
        it.unitCost.toFixed(2),
        it.discountPct ? `${it.discountPct}%` : '—',
        it.discountAmount ? it.discountAmount.toFixed(2) : '0.00',
        it.lineTotal.toFixed(2),
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [15, 23, 42] },
    });
    const finalY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 220) + 20;
    doc.setFontSize(10);
    doc.text(
      `Subtotal: ${formatMoney(po.subtotal ?? po.totalAmount, currency)}   |   Sales Tax (${po.salesTaxRate ?? 0}%): ${formatMoney(po.salesTaxAmount ?? 0, currency)}   |   WHT 236G (${po.wht236gRate ?? 0}%): ${formatMoney(po.wht236gAmount ?? 0, currency)}   |   Grand Total: ${formatMoney(po.totalAmount, currency)}`,
      40,
      finalY
    );
    if (po.cartonAdjustmentTotal) {
      doc.text(
        `Net Carton Adjustment: ${po.cartonAdjustmentTotal > 0 ? '+' : ''}${po.cartonAdjustmentTotal} ctn${po.cartonAdjustmentReason ? ` (${po.cartonAdjustmentReason})` : ''}`,
        40,
        finalY + 16
      );
    }
    doc.save(`${po.grnNumber || po.poNumber}.pdf`);
  };

  const handleExportTaxExcel = () => {
    const rows = filteredTaxPOs.map((po) => ({
      'GRN #': po.grnNumber || '—',
      'PO #': po.poNumber,
      Date: po.orderDate,
      Company: po.vendorName,
      'Company Inv #': po.companyInvoiceNo || '',
      'Company Inv Date': po.companyInvoiceDate || '',
      Status: PO_STATUS_META[po.status].label,
      Cartons: po.totalCartons ?? 0,
      'Carton Adj': po.cartonAdjustmentTotal ?? 0,
      'Adj Reason': po.cartonAdjustmentReason || '',
      Subtotal: po.subtotal ?? po.totalAmount,
      'Sales Tax %': po.salesTaxRate ?? 0,
      'Sales Tax Amount': po.salesTaxAmount ?? 0,
      'WHT 236G %': po.wht236gRate ?? 0,
      'WHT 236G Amount': po.wht236gAmount ?? 0,
      'Grand Total': po.totalAmount,
      Remarks: po.remarks || po.notes || '',
    }));
    const vendorRows = filteredTaxSummary.byVendor.map((v) => ({
      Company: v.vendorName,
      'GRN Count': v.count,
      Cartons: v.totalCartons,
      'Carton Adj': v.cartonAdjustmentTotal,
      Subtotal: v.subtotal,
      'Sales Tax': v.salesTaxAmount,
      'WHT 236G': v.wht236gAmount,
      'Grand Total': v.grandTotal,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Purchase Tax Ledger');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vendorRows), 'Company Summary');
    XLSX.writeFile(wb, `Purchase_GRN_Tax_236G_Report_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportTaxPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(14);
    doc.text(`${settings.companyName || 'Al-Harram Enterprises'} — Purchase Tax Report (Sales Tax & WHT u/s 236G)`, 40, 40);
    doc.setFontSize(9);
    doc.text(
      `Orders: ${filteredTaxSummary.count}  |  Subtotal: ${formatMoney(filteredTaxSummary.totalSubtotal, currency)}  |  Sales Tax: ${formatMoney(filteredTaxSummary.totalSalesTax, currency)}  |  WHT 236G: ${formatMoney(filteredTaxSummary.totalWht236g, currency)}  |  Grand Total: ${formatMoney(filteredTaxSummary.totalGrand, currency)}`,
      40,
      58
    );
    autoTable(doc, {
      startY: 72,
      head: [['GRN #', 'Date', 'Company', 'Comp Inv #', 'Ctn / Adj', 'Subtotal', 'ST %', 'Sales Tax', '236G %', 'WHT 236G', 'Total', 'Remarks']],
      body: filteredTaxPOs.map((po) => [
        po.grnNumber || po.poNumber,
        po.orderDate,
        po.vendorName,
        po.companyInvoiceNo || '—',
        `${po.totalCartons ?? 0} (${(po.cartonAdjustmentTotal ?? 0) >= 0 ? '+' : ''}${po.cartonAdjustmentTotal ?? 0})`,
        (po.subtotal ?? po.totalAmount).toFixed(2),
        `${po.salesTaxRate ?? 0}%`,
        (po.salesTaxAmount ?? 0).toFixed(2),
        `${po.wht236gRate ?? 0}%`,
        (po.wht236gAmount ?? 0).toFixed(2),
        po.totalAmount.toFixed(2),
        (po.remarks || po.notes || '').slice(0, 28),
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [15, 23, 42] },
    });
    doc.save(`Purchase_GRN_Tax_236G_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const openVendorModal = (v?: Vendor) => {
    setErrorMsg(null);
    if (v) {
      setEditingVendor(v);
      setVendorForm({
        name: v.name,
        company: v.company,
        email: v.email,
        phone: v.phone || '',
        category: v.category,
        paymentTerms: v.paymentTerms,
        balance: v.balance,
        status: v.status,
        accountOn: v.accountOn === 'fake' ? 'fake' : 'normal',
        settlementPartyId: v.settlementPartyId || '',
      });
    } else {
      setEditingVendor(null);
      setVendorForm({
        name: '',
        company: '',
        email: '',
        phone: '',
        category: 'Supply Chain',
        paymentTerms: 'Net 30',
        balance: 0,
        status: 'active',
        accountOn: 'normal',
        settlementPartyId: '',
      });
    }
    setShowVendorModal(true);
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenSettlement =
      vendorForm.accountOn === 'fake'
        ? settlementPartyOptions.find((s) => s.id === vendorForm.settlementPartyId)
        : undefined;
    if (vendorForm.accountOn === 'fake' && !chosenSettlement) {
      setErrorMsg('Please select a Payment / Settlement Account when Account On = Fake.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await saveVendor(actor, {
        id: editingVendor?.id,
        ...vendorForm,
        accountOn: vendorForm.accountOn,
        settlementPartyId: chosenSettlement?.id,
        settlementPartyCode: chosenSettlement?.code,
        settlementPartyName: chosenSettlement?.name,
      });
      setShowVendorModal(false);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save vendor.');
    } finally {
      setBusy(false);
    }
  };

  const canEditInspectMeta = Boolean(
    inspectPo &&
      (rbac.canApprovePO(role) ||
        (inspectPo.createdBy === actor.uid &&
          (inspectPo.status === 'draft' || inspectPo.status === 'pending_approval'))) &&
      (inspectPo.status !== 'received' && inspectPo.status !== 'cancelled' || role === 'admin')
  );

  return (
    <div className="space-y-5">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Purchases / GRNs</div>
          <div className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {formatMoney(overallSummary.totalGrand, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {overallSummary.count} active orders · Next: <span className="font-mono font-semibold text-slate-700">{nextGrnPreview.grnNumber}</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Sales Tax (GST)</div>
          <div className="mt-1 text-xl font-bold font-mono text-blue-700 tabular-nums">
            {formatMoney(overallSummary.totalSalesTax, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            On subtotal {formatMoney(overallSummary.totalSubtotal, currency)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">WHT u/s 236G</div>
          <div className="mt-1 text-xl font-bold font-mono text-emerald-700 tabular-nums">
            {formatMoney(overallSummary.totalWht236g, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Advance tax (Subtotal + Sales Tax)
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Carton Adj. &amp; Inv Tracking</div>
          <div className="mt-1 text-xl font-bold font-mono text-slate-900 tabular-nums">
            {overallSummary.totalCartonAdj > 0 ? `+${overallSummary.totalCartonAdj}` : overallSummary.totalCartonAdj}{' '}
            <span className="text-xs font-sans font-medium text-slate-500">ctn adj</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {overallSummary.totalCartons} ctn · {overallSummary.withCompanyInvCount} Comp Inv # tracked
          </div>
        </div>
      </div>

      {/* Tabs & Primary Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'orders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Purchases &amp; GRN ({purchaseOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('tax_summary')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'tax_summary' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            WHT 236G &amp; Sales Tax
          </button>
          <button
            type="button"
            onClick={() => setTab('vendor_ledger')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'vendor_ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Company Ledger
          </button>
          <button
            type="button"
            onClick={() => setTab('vendors')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'vendors' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Companies ({vendors.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {tab !== 'vendor_ledger' && (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  tab === 'vendors'
                    ? 'Search supplier or category...'
                    : 'Search GRN #, PO #, Comp Inv #...'
                }
                className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-64 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          {tab === 'orders' && (
            <button
              type="button"
              onClick={() => openNewPoModal()}
              disabled={vendors.length === 0 || products.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{rbac.canApprovePO(role) ? 'New Purchase / GRN' : 'Request Purchase'}</span>
            </button>
          )}
          {tab === 'tax_summary' && (
            <>
              <button
                type="button"
                onClick={handleExportTaxExcel}
                disabled={filteredTaxPOs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportTaxPdf}
                disabled={filteredTaxPOs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Export PDF</span>
              </button>
            </>
          )}
          {tab === 'vendors' && rbac.canManageDirectory(role) && (
            <button
              type="button"
              onClick={() => openVendorModal()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add Company</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      {tab !== 'vendor_ledger' && (
        tab !== 'tax_summary' ? (
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
            <select
              value={accountOnFilter}
              onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
              className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
            >
              <option value="ALL">Account On: All</option>
              <option value="normal">Normal Only</option>
              <option value="fake">Fake (Dual Configured)</option>
            </select>
            <input
              type="text"
              value={originalPartyFilter}
              onChange={(e) => setOriginalPartyFilter(e.target.value)}
              placeholder="Filter Original Company..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-48"
            />
            <input
              type="text"
              value={settlementPartyFilter}
              onChange={(e) => setSettlementPartyFilter(e.target.value)}
              placeholder="Filter Settlement Party..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-48"
            />
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              From
              <input
                type="date"
                value={taxFromDate}
                onChange={(e) => setTaxFromDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
              />
            </label>
            <label className="text-xs text-slate-600 flex items-center gap-1.5">
              To
              <input
                type="date"
                value={taxToDate}
                onChange={(e) => setTaxToDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
              />
            </label>
            <select
              value={taxVendorFilter}
              onChange={(e) => setTaxVendorFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
            >
              <option value="">All Companies</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.company}
                </option>
              ))}
            </select>
            <label className="text-xs text-slate-600 inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCancelledTax}
                onChange={(e) => setIncludeCancelledTax(e.target.checked)}
              />
              Include Cancelled
            </label>
          </div>
        )
      )}

      {noticeMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800 flex items-center justify-between gap-2">
          <span>{noticeMsg}</span>
          <button type="button" onClick={() => setNoticeMsg(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Purchases & GRN List */}
      {tab === 'orders' && (
        <div className="space-y-4">
          {forwardedReceipts.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-blue-950">
                    Forwarded from Warehouse Team — Ready for GRN ({forwardedReceipts.length})
                  </h3>
                  <p className="text-xs text-blue-800">
                    Click <strong>Create GRN (Pre-filled)</strong> to load company, tracking/bilty, cartons, and damage/less qty remarks directly into the GRN form.
                  </p>
                </div>
                {onOpenWarehouseReceipts && (
                  <button
                    type="button"
                    onClick={onOpenWarehouseReceipts}
                    className="px-2.5 py-1 text-xs font-semibold bg-white border border-blue-300 text-blue-900 rounded-lg hover:bg-blue-100"
                  >
                    Open Warehouse Receipts
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {forwardedReceipts.map((r) => (
                  <div
                    key={r.id}
                    className="bg-white border border-blue-200 rounded-lg p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 text-xs space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-slate-900">{r.receiptNumber}</span>
                        <span className="font-semibold text-blue-900">{r.companyName}</span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                            r.issueType === 'ok'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {ISSUE_TYPE_LABELS[r.issueType] || r.issueType}
                        </span>
                      </div>
                      <div className="text-slate-600 font-mono">
                        Track: {r.trackingNo} · Cartons: {r.cartonsCount}
                        {r.companyInvoiceNo ? ` · Inv: ${r.companyInvoiceNo}` : ''}
                      </div>
                      {(r.damageQty || r.lessQty) ? (
                        <div className="text-rose-700 font-medium">
                          {r.damageQty ? `Damage Qty: ${r.damageQty} ` : ''}
                          {r.lessQty ? `Less Qty: ${r.lessQty}` : ''}
                        </div>
                      ) : null}
                      {r.remarks && (
                        <div className="text-slate-700 line-clamp-2">Remarks: {r.remarks}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={vendors.length === 0 || products.length === 0}
                      onClick={() => openNewPoModal(r)}
                      className="shrink-0 px-3 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg"
                    >
                      Create GRN (Pre-filled)
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">GRN # / PO #</th>
                  <th className="py-3 px-4">Company Inv #</th>
                  <th className="py-3 px-4">Company</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Ctn / Adj</th>
                  <th className="py-3 px-4 text-right">Sales Tax</th>
                  <th className="py-3 px-4 text-right">WHT 236G</th>
                  <th className="py-3 px-4 text-right">Grand Total</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredPOs.map((po) => {
                  const meta = PO_STATUS_META[po.status];
                  const resolved = resolvePurchaseOrderParties(po, vendors);
                  const canApprove =
                    rbac.canApprovePO(role) && (po.status === 'draft' || po.status === 'pending_approval');
                  const canReceive = rbac.canApprovePO(role) && po.status === 'approved';
                  const adj = po.cartonAdjustmentTotal ?? 0;
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-mono text-xs font-bold text-slate-900">
                          {po.grnNumber || 'Pending GRN'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{po.poNumber}</div>
                      </td>
                      <td className="py-2.5 px-4">
                        {po.companyInvoiceNo ? (
                          <>
                            <div className="font-mono text-xs font-semibold text-blue-800">
                              {po.companyInvoiceNo}
                            </div>
                            {po.companyInvoiceDate && (
                              <div className="font-mono text-[11px] text-slate-500">
                                {po.companyInvoiceDate}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-xs text-slate-400">Not entered</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{po.vendorName}</div>
                        {resolved.isFake && (
                          <div className="text-[11px] font-medium text-amber-800">
                            Settlement: {resolved.settlementPartyName}
                          </div>
                        )}
                        {(po.remarks || po.notes) && (
                          <div className="text-[11px] text-slate-500 truncate max-w-[180px]" title={po.remarks || po.notes}>
                            {po.remarks || po.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {po.orderDate}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="text-slate-700">{po.totalCartons ?? 0}</span>
                        {adj !== 0 && (
                          <span className={`ml-1 font-semibold ${adj < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            ({adj > 0 ? `+${adj}` : adj})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {po.salesTaxAmount ? (
                          <div>
                            <div>{formatMoney(po.salesTaxAmount, currency)}</div>
                            <div className="text-[10px] text-slate-500">{po.salesTaxRate ?? 0}%</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-800 tabular-nums whitespace-nowrap">
                        {po.wht236gAmount ? (
                          <div>
                            <div>{formatMoney(po.wht236gAmount, currency)}</div>
                            <div className="text-[10px] text-emerald-700">{po.wht236gRate ?? 0}%</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatMoney(po.totalAmount, currency)}
                      </td>
                      <td className={`py-2.5 px-4 text-xs whitespace-nowrap ${meta.colorClass}`}>{meta.label}</td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPoInspect(po)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </button>
                          {canApprove && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handlePoAction(po, 'approved')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          )}
                          {canReceive && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handlePoAction(po, 'received')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-md"
                            >
                              <PackagePlus className="w-3.5 h-3.5" />
                              <span>Receive</span>
                            </button>
                          )}
                          {rbac.canApprovePO(role) && po.status !== 'received' && po.status !== 'cancelled' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handlePoAction(po, 'cancelled')}
                              className="p-1 text-slate-400 hover:text-amber-700 rounded-md"
                              title="Cancel PO"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {rbac.canDeleteRecord(role) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                await deletePurchaseOrder(actor, po);
                                await onReload();
                                setBusy(false);
                              }}
                              aria-label={`Delete ${po.grnNumber || po.poNumber}`}
                              className="p-1 text-slate-400 hover:text-red-700 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredPOs.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-sm text-slate-500">
                      No purchases / GRNs recorded yet. Click &ldquo;New Purchase / GRN&rdquo; to begin.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      )}

      {/* Tax Summary (WHT 236G & Sales Tax) Tab */}
      {tab === 'tax_summary' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-emerald-700" />
                Company-Wise Purchase Tax Summary (Sales Tax &amp; WHT u/s 236G)
              </h3>
              <span className="text-xs font-mono text-slate-500">
                Total: ST {formatMoney(filteredTaxSummary.totalSalesTax, currency)} · 236G{' '}
                {formatMoney(filteredTaxSummary.totalWht236g, currency)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Company</th>
                    <th className="py-2.5 px-4 text-right">GRNs</th>
                    <th className="py-2.5 px-4 text-right">Cartons</th>
                    <th className="py-2.5 px-4 text-right">Ctn Adj</th>
                    <th className="py-2.5 px-4 text-right">Subtotal</th>
                    <th className="py-2.5 px-4 text-right">Sales Tax</th>
                    <th className="py-2.5 px-4 text-right">WHT 236G</th>
                    <th className="py-2.5 px-4 text-right">Grand Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTaxSummary.byVendor.map((v) => (
                    <tr key={v.vendorId} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-medium text-slate-900">{v.vendorName}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{v.count}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{v.totalCartons}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-semibold ${
                          v.cartonAdjustmentTotal < 0
                            ? 'text-red-700'
                            : v.cartonAdjustmentTotal > 0
                            ? 'text-emerald-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {v.cartonAdjustmentTotal > 0 ? `+${v.cartonAdjustmentTotal}` : v.cartonAdjustmentTotal}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatMoney(v.subtotal, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-blue-800 tabular-nums">
                        {formatMoney(v.salesTaxAmount, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-emerald-800 font-semibold tabular-nums">
                        {formatMoney(v.wht236gAmount, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatMoney(v.grandTotal, currency)}
                      </td>
                    </tr>
                  ))}
                  {filteredTaxSummary.byVendor.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        No purchase tax records match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                GRN Tax Ledger ({filteredTaxPOs.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">GRN #</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Company</th>
                    <th className="py-2.5 px-3">Company Inv #</th>
                    <th className="py-2.5 px-3 text-right">Subtotal</th>
                    <th className="py-2.5 px-3 text-right">Sales Tax</th>
                    <th className="py-2.5 px-3 text-right">WHT 236G</th>
                    <th className="py-2.5 px-3 text-right">Grand Total</th>
                    <th className="py-2.5 px-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTaxPOs.map((po) => (
                    <tr key={po.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                        {po.grnNumber || po.poNumber}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-500">{po.orderDate}</td>
                      <td className="py-2 px-3 text-slate-900">{po.vendorName}</td>
                      <td className="py-2 px-3 font-mono text-blue-800">{po.companyInvoiceNo || '—'}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {formatMoney(po.subtotal ?? po.totalAmount, currency)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-blue-800 tabular-nums">
                        {formatMoney(po.salesTaxAmount ?? 0, currency)}{' '}
                        <span className="text-[10px] text-slate-500">({po.salesTaxRate ?? 0}%)</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-800 font-semibold tabular-nums">
                        {formatMoney(po.wht236gAmount ?? 0, currency)}{' '}
                        <span className="text-[10px] text-emerald-700">({po.wht236gRate ?? 0}%)</span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                        {formatMoney(po.totalAmount, currency)}
                      </td>
                      <td className="py-2 px-3 text-slate-500 max-w-[180px] truncate">
                        {po.remarks || po.notes || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Vendor Ledger Report Tab */}
      {tab === 'vendor_ledger' && (
        <VendorLedgerView
          settings={settings}
          vendors={vendors}
          purchaseOrders={purchaseOrders}
          cashBookEntries={cashBookEntries}
        />
      )}

      {/* Vendors Tab */}
      {tab === 'vendors' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Company</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Account On / Settlement</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Terms</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredVendors.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{v.company}</td>
                    <td className="py-2.5 px-4 text-slate-700">
                      {v.name} · <span className="text-xs text-slate-500">{v.email}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs">
                      {v.accountOn === 'fake' && v.settlementPartyName ? (
                        <span className="font-semibold text-amber-800">Fake → {v.settlementPartyName}</span>
                      ) : (
                        <span className="text-slate-500">Normal</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">{v.category}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600">{v.paymentTerms}</td>
                    <td
                      className={`py-2.5 px-4 text-xs ${
                        v.status === 'active' ? 'text-emerald-700 font-medium' : 'text-slate-400'
                      }`}
                    >
                      {v.status === 'active' ? 'Active' : 'Inactive'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {rbac.canManageDirectory(role) ? (
                          <button
                            type="button"
                            onClick={() => openVendorModal(v)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                          >
                            Edit
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Read-only</span>
                        )}
                        {rbac.canDeleteRecord(role) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              await deleteVendor(actor, v.id, v.company);
                              await onReload();
                              setBusy(false);
                            }}
                            aria-label={`Delete ${v.company}`}
                            className="p-1 text-slate-400 hover:text-red-700 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredVendors.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-sm text-slate-500">
                      No companies found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Purchase / GRN Modal */}
      {showPoModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2.5">
                  <span>{rbac.canApprovePO(role) ? 'New Purchase / GRN' : 'Submit Purchase Request'}</span>
                  <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                    Auto GRN: {nextGrnPreview.grnNumber}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  GRN number resets automatically to 0001 every calendar year (e.g. {nextGrnPreview.year + 1} starts at GRN-{nextGrnPreview.year + 1}-0001).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPoModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreatePO} className="mt-4 space-y-4">
              {forwardedReceipts.length > 0 && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/80 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-blue-950">
                      Load From Warehouse Receipt (Optional — Auto-Prefills Details)
                    </label>
                    <select
                      value={linkedReceiptId}
                      onChange={(e) => {
                        const found = forwardedReceipts.find((r) => r.id === e.target.value) || null;
                        applyWarehouseReceiptToPoForm(found);
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium bg-white border border-blue-300 rounded-lg text-slate-900 min-w-[260px]"
                    >
                      <option value="">— Select Warehouse Receipt —</option>
                      {forwardedReceipts.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.receiptNumber} · {r.companyName} · {r.cartonsCount} ctn ({ISSUE_TYPE_LABELS[r.issueType] || r.issueType})
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedLinkedReceipt && (
                    <div className="text-xs text-blue-900 bg-white border border-blue-200 rounded-md px-3 py-2">
                      <strong>{selectedLinkedReceipt.receiptNumber}:</strong>{' '}
                      Track <span className="font-mono">{selectedLinkedReceipt.trackingNo}</span> · Cartons:{' '}
                      <strong>{selectedLinkedReceipt.cartonsCount}</strong> · Check:{' '}
                      <strong>{ISSUE_TYPE_LABELS[selectedLinkedReceipt.issueType] || selectedLinkedReceipt.issueType}</strong>
                      {selectedLinkedReceipt.damageQty ? ` · Damage: ${selectedLinkedReceipt.damageQty}` : ''}
                      {selectedLinkedReceipt.lessQty ? ` · Less: ${selectedLinkedReceipt.lessQty}` : ''}
                      {selectedLinkedReceipt.remarks ? ` · Remarks: ${selectedLinkedReceipt.remarks}` : ''}
                    </div>
                  )}
                </div>
              )}

              {/* Vendor, Status, Dates, Company Invoice Tracking */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company *</label>
                  <select
                    required
                    value={vendorId}
                    onChange={(e) => {
                      setVendorId(e.target.value);
                      syncPoDualFromVendor(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.company}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={rbac.canApprovePO(role) ? poStatus : 'pending_approval'}
                    disabled={!rbac.canApprovePO(role)}
                    onChange={(e) => setPoStatus(e.target.value as PurchaseOrderStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="pending_approval">Pending Approval</option>
                    {rbac.canApprovePO(role) && <option value="approved">Approved</option>}
                    {rbac.canApprovePO(role) && (
                      <option value="received">Received in Stock (Lock Batch)</option>
                    )}
                    <option value="draft">Draft</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Auto GRN Number (Locked)</label>
                  <input
                    type="text"
                    readOnly
                    value={nextGrnPreview.grnNumber}
                    className="w-full px-3 py-2 text-sm font-mono font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Purchase / GRN Date</label>
                  <input
                    type="date"
                    required
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company Invoice # (Tracking)</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={companyInvoiceNo}
                    onChange={(e) => setCompanyInvoiceNo(e.target.value)}
                    placeholder="e.g. LKO-INV-2026-8841"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                  {duplicateCompInv && (
                    <div className="mt-1 text-[11px] font-medium text-amber-800 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>
                        Already used on {duplicateCompInv.grnNumber || duplicateCompInv.poNumber} for this vendor.
                      </span>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company Invoice Date</label>
                  <input
                    type="date"
                    value={companyInvoiceDate}
                    onChange={(e) => setCompanyInvoiceDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Dual Account Routing */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={poConfigureDual}
                    disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                    onChange={(e) => {
                      setPoConfigureDual(e.target.checked);
                      if (!e.target.checked) {
                        setPoDualAccountOn('normal');
                        setPoSettlementPartyId('');
                      }
                    }}
                  />
                  <span>Configure Dual Settlement Account (Optional)</span>
                </label>

                {poConfigureDual && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Account On</label>
                      <select
                        value={poDualAccountOn}
                        disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                        onChange={(e) => {
                          const mode = e.target.value as AccountOnMode;
                          setPoDualAccountOn(mode);
                          if (mode === 'normal') setPoSettlementPartyId('');
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="normal">Normal</option>
                        <option value="fake">Fake (Dual Settlement)</option>
                      </select>
                    </div>
                    {poDualAccountOn === 'fake' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-amber-900 mb-1">
                          Payment / Settlement Party *
                        </label>
                        <select
                          required
                          value={poSettlementPartyId}
                          disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                          onChange={(e) => setPoSettlementPartyId(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-amber-300 rounded-lg bg-white"
                        >
                          <option value="">-- Select Settlement Party --</option>
                          {settlementPartyOptions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code ? `[${s.code}] ` : ''}
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Line Items with Carton Adjustment */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Boxes className="w-4 h-4 text-slate-600" />
                    Items &amp; Carton Adjustment (Eff. Qty = Cartons × Pack + Loose + Ctn Adj × Pack)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const p = products[0];
                      if (p) setItems([...items, makeBlankLine(p)]);
                    }}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800"
                  >
                    + Add Line Item
                  </button>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-[11px] min-w-[1150px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2 px-2 w-[190px]">Product</th>
                        <th className="py-2 px-1.5 w-[90px]">Batch <span className="text-rose-600">*</span></th>
                        <th className="py-2 px-1.5 w-[64px]">Exp <span className="text-rose-600">*</span></th>
                        <th className="py-2 px-1.5 w-[66px] text-right">MRP</th>
                        <th className="py-2 px-1.5 w-[66px] text-right">TP</th>
                        <th className="py-2 px-1.5 w-[56px] text-right">Pack</th>
                        <th className="py-2 px-1.5 w-[58px] text-right">Ctn</th>
                        <th className="py-2 px-1.5 w-[56px] text-right">Loose</th>
                        <th className="py-2 px-1.5 w-[64px] text-right text-amber-800">Ctn Adj</th>
                        <th className="py-2 px-1.5 w-[56px] text-right">Bonus</th>
                        <th className="py-2 px-1.5 w-[58px] text-right">Eff. Qty</th>
                        <th className="py-2 px-1.5 w-[72px] text-right">Cost</th>
                        <th className="py-2 px-1.5 w-[68px] text-right text-blue-800">Disc %</th>
                        <th className="py-2 px-1.5 w-[68px] text-right">Disc PKR</th>
                        <th className="py-2 px-2 w-[82px] text-right">Line Total</th>
                        <th className="py-2 px-1 w-[28px]"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {items.map((li, idx) => {
                        const calc = computedDraftLines[idx];
                        return (
                          <tr key={idx}>
                            <td className="p-1.5">
                              <select
                                value={li.productId}
                                onChange={(e) => {
                                  const prod = products.find((p) => p.id === e.target.value);
                                  const copy = [...items];
                                  const nextTp = prod ? prod.unitPrice : li.tp;
                                  const nextMrp = prod
                                    ? prod.mrp && prod.mrp > 0
                                      ? prod.mrp
                                      : calcMrpFromTp(prod.unitPrice)
                                    : li.mrp;
                                  const nextFixedDist =
                                    prod?.distributionPct !== undefined && Number(prod.distributionPct) > 0
                                      ? Math.max(0, Math.min(100, Number(prod.distributionPct)))
                                      : 0;
                                  copy[idx] = {
                                    ...copy[idx],
                                    productId: e.target.value,
                                    mrp: nextMrp,
                                    tp: nextTp,
                                    unitCost: prod ? prod.costPrice : li.unitCost,
                                    discountPct: nextFixedDist,
                                    discountAmount: 0,
                                    discountMode: nextFixedDist > 0 ? 'pct' : 'amt',
                                    fixedDistPct: nextFixedDist > 0 ? nextFixedDist : undefined,
                                  };
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 text-[11px] border border-slate-300 rounded bg-white"
                              >
                                {products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.sku} · {p.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-1">
                              <input
                                type="text"
                                required
                                maxLength={40}
                                value={li.batchNo}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].batchNo = e.target.value.toUpperCase();
                                  setItems(copy);
                                }}
                                placeholder="Req. batch"
                                title="Mandatory — NIL, N/A, 0, DEFAULT allowed nahi"
                                className={`w-full px-1.5 py-1.5 font-mono border rounded ${
                                  li.batchNo.trim() && isValidBatchNo(li.batchNo)
                                    ? 'border-emerald-300 bg-emerald-50/30'
                                    : 'border-rose-400 bg-rose-50/40'
                                }`}
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="text"
                                required
                                maxLength={20}
                                value={li.expiryDate}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].expiryDate = e.target.value;
                                  setItems(copy);
                                }}
                                placeholder="MM/YY"
                                title="Mandatory — e.g. 09/27 ya 2027-09"
                                className={`w-full px-1.5 py-1.5 font-mono border rounded ${
                                  li.expiryDate.trim() && isValidExpiryDate(li.expiryDate)
                                    ? 'border-emerald-300 bg-emerald-50/30'
                                    : 'border-rose-400 bg-rose-50/40'
                                }`}
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={li.mrp}
                                onChange={(e) => {
                                  const v = Math.max(0, Number(e.target.value) || 0);
                                  const copy = [...items];
                                  copy[idx].mrp = v;
                                  copy[idx].tp = calcTpFromMrp(v);
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={li.tp}
                                onChange={(e) => {
                                  const v = Math.max(0, Number(e.target.value) || 0);
                                  const copy = [...items];
                                  copy[idx].tp = v;
                                  copy[idx].mrp = calcMrpFromTp(v);
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-emerald-300 bg-emerald-50/30 rounded"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={1}
                                value={li.unitsPerCarton}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].unitsPerCarton = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="1"
                                value={li.cartons}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].cartons = Math.max(0, Number(e.target.value) || 0);
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="1"
                                value={li.looseUnits}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].looseUnits = Math.max(0, Number(e.target.value) || 0);
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                step="1"
                                value={li.cartonAdjustment}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].cartonAdjustment = Number(e.target.value) || 0;
                                  setItems(copy);
                                }}
                                title="Use negative (e.g. -1) for short/damaged cartons or positive (+1) for excess"
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-amber-300 bg-amber-50/40 rounded font-semibold"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="1"
                                value={li.bonusQty}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].bonusQty = Math.max(0, Number(e.target.value) || 0);
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td
                              className={`px-1.5 py-1.5 text-right font-mono font-bold ${
                                calc.effectiveQty <= 0 ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {calc.effectiveQty}
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={li.unitCost}
                                onChange={(e) => {
                                  const copy = [...items];
                                  copy[idx].unitCost = Math.max(0, Number(e.target.value) || 0);
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                value={
                                  li.discountMode === 'pct'
                                    ? li.discountPct
                                    : discountAmountToPct(calc.grossAmount, calc.discountAmount)
                                }
                                onChange={(e) => {
                                  const nextPct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                  const copy = [...items];
                                  copy[idx] = {
                                    ...copy[idx],
                                    discountPct: nextPct,
                                    discountMode: 'pct',
                                  };
                                  setItems(copy);
                                }}
                                title={
                                  li.fixedDistPct
                                    ? `Auto-filled from item fixed Distribution % (${li.fixedDistPct}%)`
                                    : 'Discount percentage (0-100%)'
                                }
                                className={`w-full px-1.5 py-1.5 font-mono text-right border rounded ${
                                  li.fixedDistPct && li.discountMode === 'pct'
                                    ? 'border-blue-400 bg-blue-50/50 text-blue-900 font-semibold'
                                    : 'border-blue-200 bg-white'
                                }`}
                              />
                              {li.fixedDistPct && li.discountMode === 'pct' && (
                                <div className="text-[9px] text-blue-700 text-right font-medium leading-tight mt-0.5">
                                  Fixed
                                </div>
                              )}
                            </td>
                            <td className="p-1">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={
                                  li.discountMode === 'pct' ? calc.discountAmount : li.discountAmount
                                }
                                onChange={(e) => {
                                  const nextAmt = Math.max(0, Number(e.target.value) || 0);
                                  const copy = [...items];
                                  copy[idx] = {
                                    ...copy[idx],
                                    discountAmount: nextAmt,
                                    discountPct: discountAmountToPct(calc.grossAmount, nextAmt),
                                    discountMode: 'amt',
                                  };
                                  setItems(copy);
                                }}
                                className="w-full px-1.5 py-1.5 font-mono text-right border border-slate-300 rounded"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {calc.lineTotal.toFixed(2)}
                            </td>
                            <td className="p-1 text-center">
                              <button
                                type="button"
                                onClick={() => setItems(items.filter((_, i) => i !== idx))}
                                className="p-1 text-slate-400 hover:text-red-700"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Taxes (Sales Tax & WHT 236G), Carton Adjustment Reason, Remarks */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-700">Sales Tax (GST %)</label>
                      <div className="flex items-center gap-1">
                        {SALES_TAX_PRESETS.map((preset) => (
                          <button
                            key={preset.rate}
                            type="button"
                            onClick={() => setSalesTaxRate(preset.rate)}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                              salesTaxRate === preset.rate
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {preset.rate}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={salesTaxRate}
                      onChange={(e) => setSalesTaxRate(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1 flex-wrap gap-1">
                      <label className="text-xs font-semibold text-slate-700">WHT u/s 236G (%)</label>
                      <div className="flex items-center gap-1 flex-wrap">
                        {WHT_236G_PRESETS.map((preset) => (
                          <button
                            key={preset.rate}
                            type="button"
                            onClick={() => setWht236gRate(preset.rate)}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                              wht236gRate === preset.rate
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {preset.rate}%
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={wht236gRate}
                      onChange={(e) => setWht236gRate(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Calculated on (Subtotal + Sales Tax) per FBR Sec 236G.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Carton Adjustment Reason {draftTotals.cartonAdjustmentTotal !== 0 ? '(Recommended)' : '(Optional)'}
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={cartonAdjustmentReason}
                      onChange={(e) => setCartonAdjustmentReason(e.target.value)}
                      placeholder="e.g. Short receipt, damaged in transit, excess bonus carton"
                      className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks / Notes</label>
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={poRemarks}
                      onChange={(e) => setPoRemarks(e.target.value)}
                      placeholder="Vehicle #, delivery challan, tax note, inspection remarks..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs border-t border-slate-200 pt-3">
                    <div className="flex justify-between text-slate-600">
                      <span>Subtotal ({draftTotals.totalEffectiveUnits} units · {draftTotals.totalBonusQty} bonus)</span>
                      <span className="font-mono">{formatMoney(draftTotals.subtotal, currency)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Cartons / Net Adjustment</span>
                      <span className="font-mono">
                        {draftTotals.totalCartons} ctn ({draftTotals.cartonAdjustmentTotal > 0 ? `+${draftTotals.cartonAdjustmentTotal}` : draftTotals.cartonAdjustmentTotal} adj)
                      </span>
                    </div>
                    <div className="flex justify-between text-blue-800">
                      <span>Sales Tax ({draftTotals.salesTaxRate}%)</span>
                      <span className="font-mono">{formatMoney(draftTotals.salesTaxAmount, currency)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-800">
                      <span>WHT u/s 236G ({draftTotals.wht236gRate}%)</span>
                      <span className="font-mono">{formatMoney(draftTotals.wht236gAmount, currency)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                      <span>Grand Total (Net Payable)</span>
                      <span className="font-mono">{formatMoney(draftTotals.grandTotal, currency)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowPoModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 text-sm font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg"
                >
                  {busy ? 'Saving GRN...' : `Save Purchase (${nextGrnPreview.grnNumber})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect / Edit Tracking / Receive Modal */}
      {inspectPo && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[92vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-200 gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                  <span>{inspectPo.grnNumber || inspectPo.poNumber}</span>
                  <span className="font-mono text-xs text-slate-500">({inspectPo.poNumber})</span>
                  {inspectPo.status === 'received' && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <Lock className="w-3.5 h-3.5" />
                      Batch, Exp, MRP &amp; TP Locked
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inspectPo.vendorName} · Date: {inspectPo.orderDate} · Status: {PO_STATUS_META[inspectPo.status].label}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loadingPoItems}
                  onClick={() => handleDownloadGrnPdf(inspectPo, inspectPoItems)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>GRN PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectPo(null)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Tracking & Remarks Editor */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Company Invoice #</label>
                <input
                  type="text"
                  maxLength={60}
                  disabled={!canEditInspectMeta}
                  value={editCompInvNo}
                  onChange={(e) => setEditCompInvNo(e.target.value)}
                  placeholder="Enter Comp Inv #"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Company Inv Date</label>
                <input
                  type="date"
                  disabled={!canEditInspectMeta}
                  value={editCompInvDate}
                  onChange={(e) => setEditCompInvDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Carton Adj Reason</label>
                <input
                  type="text"
                  maxLength={200}
                  disabled={!canEditInspectMeta}
                  value={editAdjReason}
                  onChange={(e) => setEditAdjReason(e.target.value)}
                  placeholder="Short / damaged / excess"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Remarks</label>
                <input
                  type="text"
                  maxLength={500}
                  disabled={!canEditInspectMeta}
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  placeholder="Remarks..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded disabled:bg-slate-100"
                />
              </div>
              {canEditInspectMeta && (
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveInspectMeta}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Tracking &amp; Remarks</span>
                  </button>
                </div>
              )}
            </div>

            {loadingPoItems ? (
              <div className="py-10 text-center text-sm text-slate-500">Loading purchase items...</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">SKU &amp; Product</th>
                      <th className="py-2.5 px-2">Batch No. <span className="text-rose-600">*</span></th>
                      <th className="py-2.5 px-2">Expiry <span className="text-rose-600">*</span></th>
                      <th className="py-2.5 px-2 text-right">MRP</th>
                      <th className="py-2.5 px-2 text-right">TP (-15%)</th>
                      <th className="py-2.5 px-2 text-right">Ctn / Pack</th>
                      <th className="py-2.5 px-2 text-right">Ctn Adj</th>
                      <th className="py-2.5 px-2 text-right">Bonus</th>
                      <th className="py-2.5 px-2 text-right">Billed</th>
                      <th className="py-2.5 px-2 text-right text-emerald-800">Rcvd</th>
                      <th className="py-2.5 px-2 text-right text-rose-800">Short</th>
                      <th className="py-2.5 px-2 text-right text-indigo-800">+Bonus</th>
                      <th className="py-2.5 px-2 text-right">Cost</th>
                      <th className="py-2.5 px-2 text-right">Disc %</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {inspectPoItems.map((it, idx) => {
                      const canEditBatch = rbac.canApprovePO(role) && inspectPo.status === 'approved';
                      const adj = it.cartonAdjustment ?? 0;
                      return (
                        <tr key={it.id}>
                          <td className="py-2 px-3">
                            <div className="font-medium text-slate-900">{it.productName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{it.sku}</div>
                          </td>
                          <td className="py-2 px-2">
                            {canEditBatch ? (
                              <input
                                type="text"
                                required
                                maxLength={40}
                                value={it.batchNo || ''}
                                onChange={(e) => {
                                  const copy = [...inspectPoItems];
                                  copy[idx] = { ...copy[idx], batchNo: e.target.value.toUpperCase() };
                                  setInspectPoItems(copy);
                                }}
                                placeholder="Req. batch"
                                className={`w-24 px-2 py-1 text-xs font-mono border rounded ${
                                  it.batchNo?.trim() && isValidBatchNo(it.batchNo)
                                    ? 'border-emerald-300 bg-emerald-50/30'
                                    : 'border-rose-400 bg-rose-50/40'
                                }`}
                              />
                            ) : (
                              <span
                                className={`font-mono ${
                                  isValidBatchNo(it.batchNo) ? 'text-slate-800' : 'text-rose-600 font-semibold'
                                }`}
                              >
                                {it.batchNo || 'MISSING'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2">
                            {canEditBatch ? (
                              <input
                                type="text"
                                required
                                maxLength={20}
                                value={it.expiryDate || ''}
                                onChange={(e) => {
                                  const copy = [...inspectPoItems];
                                  copy[idx] = { ...copy[idx], expiryDate: e.target.value };
                                  setInspectPoItems(copy);
                                }}
                                placeholder="MM/YY"
                                className={`w-16 px-2 py-1 text-xs font-mono border rounded ${
                                  it.expiryDate?.trim() && isValidExpiryDate(it.expiryDate)
                                    ? 'border-emerald-300 bg-emerald-50/30'
                                    : 'border-rose-400 bg-rose-50/40'
                                }`}
                              />
                            ) : (
                              <span
                                className={`font-mono ${
                                  isValidExpiryDate(it.expiryDate) ? 'text-slate-800' : 'text-rose-600 font-semibold'
                                }`}
                              >
                                {it.expiryDate || 'MISSING'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            {canEditBatch ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={it.mrp ?? 0}
                                onChange={(e) => {
                                  const mrpVal = Math.max(0, Number(e.target.value) || 0);
                                  const copy = [...inspectPoItems];
                                  copy[idx] = { ...copy[idx], mrp: mrpVal, tp: calcTpFromMrp(mrpVal) };
                                  setInspectPoItems(copy);
                                }}
                                className="w-20 px-1.5 py-1 text-xs font-mono text-right border border-slate-300 rounded"
                              />
                            ) : (
                              <span className="font-mono text-slate-800">
                                {it.mrp ? formatMoney(it.mrp, currency) : '—'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            {canEditBatch ? (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={it.tp ?? 0}
                                onChange={(e) => {
                                  const tpVal = Math.max(0, Number(e.target.value) || 0);
                                  const copy = [...inspectPoItems];
                                  copy[idx] = { ...copy[idx], tp: tpVal, mrp: calcMrpFromTp(tpVal) };
                                  setInspectPoItems(copy);
                                }}
                                className="w-20 px-1.5 py-1 text-xs font-mono text-right border border-emerald-300 bg-emerald-50/30 rounded"
                              />
                            ) : (
                              <span className="font-mono font-medium text-emerald-800">
                                {it.tp ? formatMoney(it.tp, currency) : '—'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-slate-600">
                            {it.cartons ?? 0}×{it.unitsPerCarton ?? 1}
                            {it.looseUnits ? `+${it.looseUnits}` : ''}
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-mono font-semibold ${
                              adj < 0 ? 'text-red-700' : adj > 0 ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {adj > 0 ? `+${adj}` : adj}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">{it.bonusQty ?? 0}</td>
                          <td className="py-2 px-2 text-right font-mono font-semibold">{it.quantity}</td>
                          <td className="py-2 px-2 text-right">
                            {canEditBatch ? (
                              <input
                                type="number"
                                min={0}
                                value={receiveAdjustments[it.id]?.receivedQty ?? it.quantity}
                                onChange={(e) => {
                                  const recv = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                  const autoShort = Math.max(0, it.quantity - recv);
                                  setReceiveAdjustments((prev) => ({
                                    ...prev,
                                    [it.id]: {
                                      receivedQty: recv,
                                      shortQty: autoShort,
                                      extraBonusQty: prev[it.id]?.extraBonusQty ?? 0,
                                    },
                                  }));
                                }}
                                className="w-16 px-1.5 py-1 text-xs font-mono text-right border border-emerald-300 bg-emerald-50/30 rounded"
                              />
                            ) : (
                              <span className="font-mono text-slate-700">{it.quantity}</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            {canEditBatch ? (
                              <input
                                type="number"
                                min={0}
                                value={receiveAdjustments[it.id]?.shortQty ?? 0}
                                onChange={(e) => {
                                  const sVal = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                  setReceiveAdjustments((prev) => ({
                                    ...prev,
                                    [it.id]: {
                                      receivedQty: prev[it.id]?.receivedQty ?? it.quantity,
                                      shortQty: sVal,
                                      extraBonusQty: prev[it.id]?.extraBonusQty ?? 0,
                                    },
                                  }));
                                }}
                                className={`w-14 px-1.5 py-1 text-xs font-mono text-right border rounded ${
                                  (receiveAdjustments[it.id]?.shortQty ?? 0) > 0
                                    ? 'border-rose-400 bg-rose-50 text-rose-800 font-semibold'
                                    : 'border-slate-300'
                                }`}
                              />
                            ) : (
                              <span className="font-mono text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            {canEditBatch ? (
                              <input
                                type="number"
                                min={0}
                                value={receiveAdjustments[it.id]?.extraBonusQty ?? 0}
                                onChange={(e) => {
                                  const bVal = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                  setReceiveAdjustments((prev) => ({
                                    ...prev,
                                    [it.id]: {
                                      receivedQty: prev[it.id]?.receivedQty ?? it.quantity,
                                      shortQty: prev[it.id]?.shortQty ?? 0,
                                      extraBonusQty: bVal,
                                    },
                                  }));
                                }}
                                className="w-14 px-1.5 py-1 text-xs font-mono text-right border border-indigo-200 bg-indigo-50/20 rounded"
                              />
                            ) : (
                              <span className="font-mono text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">{formatMoney(it.unitCost, currency)}</td>
                          <td className="py-2 px-2 text-right font-mono text-blue-700">
                            {it.discountPct && it.discountPct > 0
                              ? `${it.discountPct}%`
                              : it.discountAmount && it.discountAmount > 0
                              ? formatMoney(it.discountAmount, currency)
                              : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-medium">
                            {formatMoney(it.lineTotal, currency)}
                          </td>
                        </tr>
                      );
                    })}
                    {inspectPoItems.length === 0 && (
                      <tr>
                        <td colSpan={15} className="py-8 text-center text-slate-500">
                          No line items found for this purchase order.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* Bill vs Received Variance Summary & Shortage Claim (#12) */}
            {rbac.canApprovePO(role) && inspectPo.status === 'approved' && inspectVariance.hasAnyMismatch && (
              <div className="rounded-lg border border-rose-300 bg-rose-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-rose-900 font-medium">
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                  <span>
                    <strong>Bill vs Received Variance:</strong> Short{' '}
                    <span className="font-mono font-bold">{inspectVariance.totalShortQty}</span> units
                    (Claim Value:{' '}
                    <span className="font-mono font-bold">{formatMoney(inspectVariance.totalShortValue, currency)}</span>)
                    {inspectVariance.totalExtraBonusQty > 0 && (
                      <>
                        {' '}· Extra Bonus:{' '}
                        <span className="font-mono font-bold text-indigo-800">+{inspectVariance.totalExtraBonusQty}</span>
                      </>
                    )}
                    . Saved automatically to GRN remarks when received.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyShortageClaim}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-lg shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{claimCopied ? 'Claim Copied!' : 'Copy Shortage Claim'}</span>
                </button>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-4 font-mono text-slate-700">
                <span>Subtotal: {formatMoney(inspectPo.subtotal ?? inspectPo.totalAmount, currency)}</span>
                <span className="text-blue-800">
                  Sales Tax ({inspectPo.salesTaxRate ?? 0}%): {formatMoney(inspectPo.salesTaxAmount ?? 0, currency)}
                </span>
                <span className="text-emerald-800 font-semibold">
                  WHT 236G ({inspectPo.wht236gRate ?? 0}%): {formatMoney(inspectPo.wht236gAmount ?? 0, currency)}
                </span>
                <span className="font-bold text-slate-900">
                  Total: {formatMoney(inspectPo.totalAmount, currency)}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectPo(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Close
                </button>
                {rbac.canApprovePO(role) && inspectPo.status === 'approved' && (
                  <button
                    type="button"
                    disabled={busy || loadingPoItems}
                    onClick={handleConfirmReceiveWithBatches}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg"
                  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    <span>{busy ? 'Receiving...' : 'Receive Stock & Lock Batch'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Vendor Modal */}
      {showVendorModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingVendor ? 'Edit Company' : 'Add Company'}
              </h3>
              <button
                type="button"
                onClick={() => setShowVendorModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveVendor} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
                  <input
                    required
                    maxLength={120}
                    value={vendorForm.company}
                    onChange={(e) => setVendorForm({ ...vendorForm, company: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact Name</label>
                  <input
                    required
                    maxLength={120}
                    value={vendorForm.name}
                    onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    required
                    type="email"
                    maxLength={160}
                    value={vendorForm.email}
                    onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input
                    required
                    maxLength={60}
                    value={vendorForm.category}
                    onChange={(e) => setVendorForm({ ...vendorForm, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Terms</label>
                  <input
                    required
                    maxLength={40}
                    value={vendorForm.paymentTerms}
                    onChange={(e) => setVendorForm({ ...vendorForm, paymentTerms: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={vendorForm.status}
                    onChange={(e) =>
                      setVendorForm({ ...vendorForm, status: e.target.value as 'active' | 'inactive' })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Account On</label>
                    <select
                      value={vendorForm.accountOn}
                      onChange={(e) =>
                        setVendorForm({
                          ...vendorForm,
                          accountOn: e.target.value as AccountOnMode,
                          settlementPartyId: e.target.value === 'normal' ? '' : vendorForm.settlementPartyId,
                        })
                      }
                      className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="normal">Normal</option>
                      <option value="fake">Fake (Dual Settlement)</option>
                    </select>
                  </div>
                  {vendorForm.accountOn === 'fake' && (
                    <div>
                      <label className="block text-xs font-semibold text-amber-900 mb-1">
                        Payment / Settlement Account *
                      </label>
                      <select
                        required
                        value={vendorForm.settlementPartyId}
                        onChange={(e) => setVendorForm({ ...vendorForm, settlementPartyId: e.target.value })}
                        className="w-full px-3 py-2 text-xs border border-amber-300 rounded-lg bg-white"
                      >
                        <option value="">-- Select Settlement Party --</option>
                        {settlementPartyOptions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.code ? `[${s.code}] ` : ''}
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowVendorModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                >
                  {busy ? 'Saving...' : 'Save Company'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
