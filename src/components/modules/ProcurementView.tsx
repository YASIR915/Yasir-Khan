import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2, CheckCircle2, PackagePlus, X, Ban, Eye, Lock } from 'lucide-react';
import {
  AccountOnMode,
  Customer,
  DistributionSale,
  OrgSettings,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderStatus,
  UserRole,
  Vendor,
} from '../../types/erp';
import { calcMrpFromTp, calcTpFromMrp, formatMoney, rbac } from '../../lib/rbac';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolvePurchaseOrderParties,
} from '../../lib/dualAccount';
import {
  ActorContext,
  createPurchaseOrderWithItems,
  deletePurchaseOrder,
  deleteVendor,
  fetchPurchaseOrderItems,
  saveVendor,
  updatePurchaseOrderItemBatches,
  updatePurchaseOrderStatus,
} from '../../lib/erpService';

interface ProcurementViewProps {
  role: UserRole;
  actor: ActorContext;
  settings: OrgSettings;
  customers?: Customer[];
  distributionSales?: DistributionSale[];
  vendors: Vendor[];
  purchaseOrders: PurchaseOrder[];
  products: Product[];
  onReload: () => Promise<void>;
}

const PO_STATUS_META: Record<PurchaseOrderStatus, { label: string; colorClass: string }> = {
  draft: { label: 'Draft', colorClass: 'text-slate-600' },
  pending_approval: { label: 'Pending Approval', colorClass: 'text-amber-700 font-medium' },
  approved: { label: 'Approved', colorClass: 'text-blue-700 font-medium' },
  received: { label: 'Received in Stock', colorClass: 'text-green-700 font-medium' },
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
  products,
  onReload,
}: ProcurementViewProps) {
  const [tab, setTab] = useState<'orders' | 'vendors'>('orders');
  const [search, setSearch] = useState('');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // PO modal
  const [showPoModal, setShowPoModal] = useState(false);
  const [vendorId, setVendorId] = useState('');
  const [poDualAccountOn, setPoDualAccountOn] = useState<AccountOnMode>('normal');
  const [poSettlementPartyId, setPoSettlementPartyId] = useState('');
  const [poConfigureDual, setPoConfigureDual] = useState(false);
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [poStatus, setPoStatus] = useState<PurchaseOrderStatus>('pending_approval');
  const [poNotes, setPoNotes] = useState('');
  const [items, setItems] = useState<
    Array<{ productId: string; batchNo: string; expiryDate: string; mrp: number; tp: number; quantity: number; unitCost: number }>
  >([]);

  // PO inspect / receive modal (verify & lock batch/expiry)
  const [inspectPo, setInspectPo] = useState<PurchaseOrder | null>(null);
  const [inspectPoItems, setInspectPoItems] = useState<PurchaseOrderItem[]>([]);
  const [loadingPoItems, setLoadingPoItems] = useState(false);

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

  const currency = settings.currency || 'USD';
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
        po.vendorName.toLowerCase().includes(q) ||
        resolved.settlementPartyName.toLowerCase().includes(q)
      );
    });
  }, [purchaseOrders, vendors, search, accountOnFilter, originalPartyFilter, settlementPartyFilter]);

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

  const openNewPoModal = () => {
    setErrorMsg(null);
    const v = vendors.find((x) => x.status === 'active') || vendors[0];
    const p = products.find((x) => x.status === 'active') || products[0];
    const vId = v?.id || '';
    setVendorId(vId);
    syncPoDualFromVendor(vId);
    setPoStatus(rbac.canApprovePO(role) ? 'approved' : 'pending_approval');
    setPoNotes('');
    setItems(
      p
        ? [
            {
              productId: p.id,
              batchNo: '',
              expiryDate: '',
              mrp: p.mrp && p.mrp > 0 ? p.mrp : calcMrpFromTp(p.unitPrice),
              tp: p.unitPrice || 0,
              quantity: 10,
              unitCost: p.costPrice,
            },
          ]
        : []
    );
    setShowPoModal(true);
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    const vendor = vendors.find((v) => v.id === vendorId);
    if (!vendor) {
      setErrorMsg('Please select a vendor first.');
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
      .map((li) => {
        const prod = products.find((p) => p.id === li.productId);
        return prod
          ? {
              product: prod,
              batchNo: li.batchNo.trim(),
              expiryDate: li.expiryDate.trim(),
              mrp: Math.max(0, li.mrp),
              tp: Math.max(0, li.tp),
              quantity: Math.max(1, li.quantity),
              unitCost: Math.max(0, li.unitCost),
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (validLines.length === 0) {
      setErrorMsg('Add at least one SKU line item.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const nextNum = `${settings.poPrefix || 'PO'}-${4001 + purchaseOrders.length}`;
      const enforcedStatus: PurchaseOrderStatus = rbac.canApprovePO(role) ? poStatus : 'pending_approval';
      await createPurchaseOrderWithItems(actor, {
        poNumber: nextNum,
        vendor,
        status: enforcedStatus,
        orderDate,
        expectedDate,
        notes: poNotes,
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
      setShowPoModal(false);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create purchase order.');
    } finally {
      setBusy(false);
    }
  };

  const openPoInspect = async (po: PurchaseOrder) => {
    setErrorMsg(null);
    setInspectPo(po);
    setInspectPoItems([]);
    setLoadingPoItems(true);
    try {
      const rows = await fetchPurchaseOrderItems(po.id);
      setInspectPoItems(
        rows.map((it) => {
          const prod = products.find((p) => p.id === it.productId);
          const tpVal = it.tp && it.tp > 0 ? it.tp : prod?.unitPrice || 0;
          const mrpVal = it.mrp && it.mrp > 0 ? it.mrp : prod?.mrp && prod.mrp > 0 ? prod.mrp : calcMrpFromTp(tpVal);
          return { ...it, mrp: mrpVal, tp: tpVal };
        })
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load purchase order items.');
    } finally {
      setLoadingPoItems(false);
    }
  };

  const handleConfirmReceiveWithBatches = async () => {
    if (!inspectPo) return;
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
      await updatePurchaseOrderStatus(
        actor,
        inspectPo,
        'received',
        products,
        inspectPoItems.map((it) => {
          const prod = products.find((p) => p.id === it.productId);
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
            quantity: it.quantity,
          };
        })
      );
      setInspectPo(null);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to receive PO and lock batches.');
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

  const draftTotal = items.reduce((sum, i) => sum + i.quantity * i.unitCost, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'orders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Purchase Orders ({purchaseOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('vendors')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'vendors' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Vendors ({vendors.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'orders' ? 'Search PO # or vendor...' : 'Search supplier or category...'}
              className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {tab === 'orders' ? (
            <button
              type="button"
              onClick={openNewPoModal}
              disabled={vendors.length === 0 || products.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{rbac.canApprovePO(role) ? 'New Purchase Order' : 'Request Purchase Order'}</span>
            </button>
          ) : (
            rbac.canManageDirectory(role) && (
              <button
                type="button"
                onClick={() => openVendorModal()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Vendor</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Dual Account Filter Strip */}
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
          placeholder="Filter Original Vendor..."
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

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {tab === 'orders' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">PO #</th>
                  <th className="py-3 px-4">Original Vendor (Purchase &amp; Approval)</th>
                  <th className="py-3 px-4">Settlement Account (If Configured)</th>
                  <th className="py-3 px-4">Order Date</th>
                  <th className="py-3 px-4">Expected</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredPOs.map((po) => {
                  const meta = PO_STATUS_META[po.status];
                  const resolved = resolvePurchaseOrderParties(po, vendors);
                  const canApprove = rbac.canApprovePO(role) && (po.status === 'draft' || po.status === 'pending_approval');
                  const canReceive = rbac.canApprovePO(role) && po.status === 'approved';
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">{po.poNumber}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{po.vendorName}</td>
                      <td className="py-2.5 px-4 text-xs">
                        {resolved.isFake ? (
                          <span className="font-semibold text-amber-800">{resolved.settlementPartyName}</span>
                        ) : (
                          <span className="text-slate-400">Standard Vendor</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums">{po.orderDate}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums">{po.expectedDate}</td>
                      <td className={`py-2.5 px-4 text-xs ${meta.colorClass}`}>{meta.label}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900 tabular-nums">
                        {formatMoney(po.totalAmount, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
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
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-green-700 hover:bg-green-50 rounded-md"
                            >
                              <PackagePlus className="w-3.5 h-3.5" />
                              <span>Receive Stock</span>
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
                              aria-label={`Delete ${po.poNumber}`}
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
                    <td colSpan={8} className="py-12 text-center text-sm text-slate-500">
                      No purchase orders recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
                    <td className="py-2.5 px-4 text-slate-700">{v.name} · <span className="text-xs text-slate-500">{v.email}</span></td>
                    <td className="py-2.5 px-4 text-xs">
                      {v.accountOn === 'fake' && v.settlementPartyName ? (
                        <span className="font-semibold text-amber-800">Fake → {v.settlementPartyName}</span>
                      ) : (
                        <span className="text-slate-500">Normal</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">{v.category}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600">{v.paymentTerms}</td>
                    <td className={`py-2.5 px-4 text-xs ${v.status === 'active' ? 'text-green-700 font-medium' : 'text-slate-400'}`}>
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
                      No vendors found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PO Modal */}
      {showPoModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {rbac.canApprovePO(role) ? 'Create Purchase Order' : 'Submit Purchase Request'}
              </h3>
              <button type="button" onClick={() => setShowPoModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePO} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Vendor</label>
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
                      <option key={v.id} value={v.id}>{v.company}</option>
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
                    {rbac.canApprovePO(role) && <option value="received">Received in Stock (Lock Batch)</option>}
                    <option value="draft">Draft</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Order Date</label>
                  <input type="date" required value={orderDate} onChange={(e) => setOrderDate(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expected Delivery</label>
                  <input type="date" required value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>

              {/* Dual Account Routing on PO (Only if Configured) */}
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
                  <span>Configure Dual Settlement Account on this PO (Optional)</span>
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

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Order Items (Batch, Expiry, MRP &amp; TP entered here are locked into Invoices)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const p = products[0];
                      if (p) {
                        setItems([
                          ...items,
                          {
                            productId: p.id,
                            batchNo: '',
                            expiryDate: '',
                            mrp: p.mrp && p.mrp > 0 ? p.mrp : calcMrpFromTp(p.unitPrice),
                            tp: p.unitPrice || 0,
                            quantity: 10,
                            unitCost: p.costPrice,
                          },
                        ]);
                      }
                    }}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800"
                  >
                    + Add Line Item
                  </button>
                </div>
                <div className="space-y-2 overflow-x-auto">
                  <div className="grid grid-cols-12 gap-1.5 text-[11px] font-semibold text-slate-500 px-1 min-w-[760px]">
                    <div className="col-span-3">PRODUCT</div>
                    <div className="col-span-2">BATCH NO.</div>
                    <div className="col-span-1">EXPIRY</div>
                    <div className="col-span-1 text-right">MRP</div>
                    <div className="col-span-2 text-right">TP (-15%)</div>
                    <div className="col-span-1 text-right">QTY</div>
                    <div className="col-span-1 text-right">COST</div>
                    <div className="col-span-1 text-right">DEL</div>
                  </div>
                  {items.map((li, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center min-w-[760px]">
                      <select
                        value={li.productId}
                        onChange={(e) => {
                          const prod = products.find((p) => p.id === e.target.value);
                          const copy = [...items];
                          const nextTp = prod ? prod.unitPrice : li.tp;
                          const nextMrp = prod ? (prod.mrp && prod.mrp > 0 ? prod.mrp : calcMrpFromTp(prod.unitPrice)) : li.mrp;
                          copy[idx] = {
                            ...copy[idx],
                            productId: e.target.value,
                            mrp: nextMrp,
                            tp: nextTp,
                            unitCost: prod ? prod.costPrice : li.unitCost,
                          };
                          setItems(copy);
                        }}
                        className="col-span-3 px-2 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        maxLength={40}
                        value={li.batchNo}
                        onChange={(e) => {
                          const copy = [...items];
                          copy[idx].batchNo = e.target.value.toUpperCase();
                          setItems(copy);
                        }}
                        placeholder="DP5-002"
                        className="col-span-2 px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="text"
                        maxLength={20}
                        value={li.expiryDate}
                        onChange={(e) => {
                          const copy = [...items];
                          copy[idx].expiryDate = e.target.value;
                          setItems(copy);
                        }}
                        placeholder="09/27"
                        className="col-span-1 px-2 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={li.mrp}
                        onChange={(e) => {
                          const mrpVal = Math.max(0, Number(e.target.value) || 0);
                          const copy = [...items];
                          copy[idx].mrp = mrpVal;
                          copy[idx].tp = calcTpFromMrp(mrpVal);
                          setItems(copy);
                        }}
                        className="col-span-1 px-2 py-2 text-xs font-mono text-right border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={li.tp}
                        onChange={(e) => {
                          const tpVal = Math.max(0, Number(e.target.value) || 0);
                          const copy = [...items];
                          copy[idx].tp = tpVal;
                          copy[idx].mrp = calcMrpFromTp(tpVal);
                          setItems(copy);
                        }}
                        className="col-span-2 px-2 py-2 text-xs font-mono text-right border border-emerald-300 bg-emerald-50/30 rounded-lg"
                      />
                      <input
                        type="number"
                        min={1}
                        value={li.quantity}
                        onChange={(e) => {
                          const copy = [...items];
                          copy[idx].quantity = Math.max(1, Number(e.target.value) || 1);
                          setItems(copy);
                        }}
                        className="col-span-1 px-2 py-2 text-xs font-mono text-right border border-slate-300 rounded-lg"
                      />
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
                        className="col-span-1 px-2 py-2 text-xs font-mono text-right border border-slate-300 rounded-lg"
                      />
                      <button type="button" onClick={() => setItems(items.filter((_, i) => i !== idx))} className="col-span-1 p-2 text-slate-400 hover:text-red-700 justify-self-end">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input maxLength={500} value={poNotes} onChange={(e) => setPoNotes(e.target.value)} placeholder="Delivery instructions" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900">
                  Order Total: <span className="font-mono">{formatMoney(draftTotal, currency)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" onClick={() => setShowPoModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                  <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                    {busy ? 'Submitting...' : 'Submit PO'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PO Inspect / Receive Batch Lock Modal */}
      {inspectPo && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <span>Purchase Order {inspectPo.poNumber}</span>
                  {inspectPo.status === 'received' && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
                      <Lock className="w-3.5 h-3.5" />
                      Batch, Exp, MRP &amp; TP Locked
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inspectPo.vendorName} · Order Date: {inspectPo.orderDate} · Status: {PO_STATUS_META[inspectPo.status].label}
                </p>
              </div>
              <button type="button" onClick={() => setInspectPo(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingPoItems ? (
              <div className="py-10 text-center text-sm text-slate-500">Loading purchase items...</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">SKU &amp; Product</th>
                      <th className="py-2.5 px-3">Batch No.</th>
                      <th className="py-2.5 px-3">Expiry (MM/YY)</th>
                      <th className="py-2.5 px-3 text-right">MRP</th>
                      <th className="py-2.5 px-3 text-right">TP (-15%)</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Unit Cost</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {inspectPoItems.map((it, idx) => {
                      const canEditBatch = rbac.canApprovePO(role) && inspectPo.status === 'approved';
                      return (
                        <tr key={it.id}>
                          <td className="py-2 px-3">
                            <div className="font-medium text-slate-900">{it.productName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{it.sku}</div>
                          </td>
                          <td className="py-2 px-3">
                            {canEditBatch ? (
                              <input
                                type="text"
                                maxLength={40}
                                value={it.batchNo || ''}
                                onChange={(e) => {
                                  const copy = [...inspectPoItems];
                                  copy[idx] = { ...copy[idx], batchNo: e.target.value.toUpperCase() };
                                  setInspectPoItems(copy);
                                }}
                                placeholder="DP5-002"
                                className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                              />
                            ) : (
                              <span className="font-mono text-slate-800">{it.batchNo || '—'}</span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            {canEditBatch ? (
                              <input
                                type="text"
                                maxLength={20}
                                value={it.expiryDate || ''}
                                onChange={(e) => {
                                  const copy = [...inspectPoItems];
                                  copy[idx] = { ...copy[idx], expiryDate: e.target.value };
                                  setInspectPoItems(copy);
                                }}
                                placeholder="09/27"
                                className="w-20 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                              />
                            ) : (
                              <span className="font-mono text-slate-800">{it.expiryDate || '—'}</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right">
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
                                className="w-20 px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded"
                              />
                            ) : (
                              <span className="font-mono text-slate-800">{it.mrp ? formatMoney(it.mrp, currency) : '—'}</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right">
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
                                className="w-20 px-2 py-1 text-xs font-mono text-right border border-emerald-300 bg-emerald-50/30 rounded"
                              />
                            ) : (
                              <span className="font-mono font-medium text-emerald-800">{it.tp ? formatMoney(it.tp, currency) : '—'}</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{it.quantity}</td>
                          <td className="py-2 px-3 text-right font-mono">{formatMoney(it.unitCost, currency)}</td>
                          <td className="py-2 px-3 text-right font-mono font-medium">{formatMoney(it.lineTotal, currency)}</td>
                        </tr>
                      );
                    })}
                    {inspectPoItems.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-500">
                          No line items found for this purchase order.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                {rbac.canApprovePO(role) && inspectPo.status === 'approved'
                  ? 'Verify Batch No., Expiry, MRP & TP before receiving. Once received, these values are locked into Invoices.'
                  : `Order Total: ${formatMoney(inspectPo.totalAmount, currency)}`}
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
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-green-700 hover:bg-green-800 disabled:opacity-50 text-white rounded-lg"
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
              <h3 className="text-base font-semibold text-slate-900">{editingVendor ? 'Edit Vendor' : 'Add Vendor'}</h3>
              <button type="button" onClick={() => setShowVendorModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveVendor} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
                  <input required maxLength={120} value={vendorForm.company} onChange={(e) => setVendorForm({ ...vendorForm, company: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact Name</label>
                  <input required maxLength={120} value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input required type="email" maxLength={160} value={vendorForm.email} onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input required maxLength={60} value={vendorForm.category} onChange={(e) => setVendorForm({ ...vendorForm, category: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Terms</label>
                  <input required maxLength={40} value={vendorForm.paymentTerms} onChange={(e) => setVendorForm({ ...vendorForm, paymentTerms: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select value={vendorForm.status} onChange={(e) => setVendorForm({ ...vendorForm, status: e.target.value as 'active' | 'inactive' })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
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
                <button type="button" onClick={() => setShowVendorModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : 'Save Vendor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
