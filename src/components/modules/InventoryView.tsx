import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2, X, AlertTriangle, PackageCheck, Lock } from 'lucide-react';
import { CurrencyCode, Product, UserRole } from '../../types/erp';
import { calcMrpFromTp, calcTpFromMrp, formatMoney, rbac } from '../../lib/rbac';
import { formatBatchExp } from '../../lib/batchLock';
import { isValidBatchNo, isValidExpiryDate, validateBatchAndExpiry } from '../../lib/batchExpiryGuard';
import { ActorContext, adjustProductStock, deleteProduct, saveProduct } from '../../lib/erpService';

interface InventoryViewProps {
  role: UserRole;
  actor: ActorContext;
  currency: CurrencyCode;
  products: Product[];
  onReload: () => Promise<void>;
}

export function InventoryView({
  role,
  actor,
  currency,
  products,
  onReload,
}: InventoryViewProps) {
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'active'>('all');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState({
    sku: '',
    name: '',
    category: 'General',
    unit: 'pack',
    costPrice: 0,
    mrp: 0,
    unitPrice: 0,
    distributionPct: 0,
    stockQty: 0,
    reorderLevel: 10,
    warehouseLocation: '',
    batchNo: '',
    expiryDate: '',
    isNarcotic: false,
    status: 'active' as 'active' | 'discontinued',
  });

  // Cycle count stock adjustment modal (available to Employees, Managers, Admins)
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustQty, setAdjustQty] = useState(0);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (stockFilter === 'low' && p.stockQty > p.reorderLevel) return false;
      if (stockFilter === 'active' && p.status !== 'active') return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, search, stockFilter]);

  const openModal = (prod?: Product) => {
    setErrorMsg(null);
    if (prod) {
      setEditing(prod);
      const mrpVal = prod.mrp && prod.mrp > 0 ? prod.mrp : calcMrpFromTp(prod.unitPrice);
      setForm({
        sku: prod.sku,
        name: prod.name,
        category: prod.category,
        unit: prod.unit,
        costPrice: prod.costPrice,
        mrp: mrpVal,
        unitPrice: prod.unitPrice,
        distributionPct: prod.distributionPct ?? 0,
        stockQty: prod.stockQty,
        reorderLevel: prod.reorderLevel,
        warehouseLocation: prod.warehouseLocation || '',
        batchNo: prod.batchNo || '',
        expiryDate: prod.expiryDate || '',
        isNarcotic: Boolean(prod.isNarcotic),
        status: prod.status,
      });
    } else {
      setEditing(null);
      setForm({
        sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
        name: '',
        category: 'LISKO',
        unit: 'pack',
        costPrice: 0,
        mrp: 0,
        unitPrice: 0,
        distributionPct: 0,
        stockQty: 0,
        reorderLevel: 10,
        warehouseLocation: 'Main Store',
        batchNo: '',
        expiryDate: '',
        isNarcotic: false,
        status: 'active',
      });
    }
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (form.batchNo.trim() && !isValidBatchNo(form.batchNo)) {
      setErrorMsg(`Invalid Batch No "${form.batchNo}" — NIL / N/A / 0 / DEFAULT allowed nahi.`);
      return;
    }
    if (form.expiryDate.trim() && !isValidExpiryDate(form.expiryDate)) {
      setErrorMsg(`Invalid Expiry "${form.expiryDate}" — sahih date likhein (maslan 09/27 ya 2027-09).`);
      return;
    }
    const isAddingOrIncreasingStock =
      form.stockQty > 0 && (!editing || form.stockQty > (editing.stockQty || 0));
    if (isAddingOrIncreasingStock && !validateBatchAndExpiry(form.batchNo, form.expiryDate).valid) {
      setErrorMsg('Stock IN ke liye valid Batch No aur Expiry Date dono zaroori hain (NIL / 0 allowed nahi).');
      return;
    }
    setBusy(true);
    try {
      await saveProduct(actor, { id: editing?.id, ...form });
      setShowModal(false);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setErrorMsg(null);
    if (adjustQty > adjustTarget.stockQty) {
      const check = validateBatchAndExpiry(adjustTarget.batchNo, adjustTarget.expiryDate);
      if (!check.valid) {
        setErrorMsg(
          `Stock IN block (${adjustTarget.name}): Pehle valid Batch No aur Expiry Date set karein — ${check.error}`
        );
        return;
      }
    }
    setBusy(true);
    try {
      await adjustProductStock(actor, adjustTarget, adjustQty);
      setAdjustTarget(null);
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to adjust stock.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setStockFilter('all')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              stockFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All SKUs ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setStockFilter('low')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              stockFilter === 'low' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Low Stock ({products.filter((p) => p.stockQty <= p.reorderLevel).length})
          </button>
          <button
            type="button"
            onClick={() => setStockFilter('active')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              stockFilter === 'active' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Active Only
          </button>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU, name, category..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {rbac.canManageProducts(role) && (
            <button
              type="button"
              onClick={() => openModal()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product SKU</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Batch &amp; Exp</th>
                <th className="py-3 px-4 text-right">Net Cost</th>
                <th className="py-3 px-4 text-right">MRP</th>
                <th className="py-3 px-4 text-right">TP (-15%)</th>
                <th className="py-3 px-4 text-right">Dist %</th>
                <th className="py-3 px-4 text-right">On Hand</th>
                <th className="py-3 px-4">Condition</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filtered.map((p) => {
                const isLow = p.stockQty <= p.reorderLevel;
                const displayMrp = p.mrp && p.mrp > 0 ? p.mrp : calcMrpFromTp(p.unitPrice);
                const fixedBatchExp = formatBatchExp(p.batchNo, p.expiryDate);
                return (
                  <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">{p.sku}</td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-900">{p.name}</span>
                        {p.isNarcotic && (
                          <span className="text-[10px] font-bold uppercase tracking-wide text-rose-700">
                            Narcotic
                          </span>
                        )}
                      </div>
                      {p.warehouseLocation && (
                        <div className="text-xs text-slate-500">{p.warehouseLocation}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">{p.category}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {fixedBatchExp || <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-600 tabular-nums">
                      {formatMoney(p.costPrice, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-600 tabular-nums">
                      {formatMoney(displayMrp, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900 tabular-nums">
                      {formatMoney(p.unitPrice, currency)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                      {p.distributionPct && p.distributionPct > 0 ? (
                        <span className="font-semibold text-blue-700">{p.distributionPct}%</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {p.stockQty} <span className="text-xs font-normal text-slate-500">{p.unit}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs">
                      {isLow ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Low Stock
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-green-700">
                          <PackageCheck className="w-3.5 h-3.5" />
                          In Stock
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustTarget(p);
                            setAdjustQty(p.stockQty);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md whitespace-nowrap"
                        >
                          Stock Count
                        </button>
                        {rbac.canManageProducts(role) && (
                          <button
                            type="button"
                            onClick={() => openModal(p)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                          >
                            Edit
                          </button>
                        )}
                        {rbac.canDeleteRecord(role) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              await deleteProduct(actor, p.id, p.sku);
                              await onReload();
                              setBusy(false);
                            }}
                            aria-label={`Delete ${p.sku}`}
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
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-sm text-slate-500">
                    No inventory items match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Product Modal (Manager / Admin) */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editing ? `Edit ${editing.sku}` : 'Add Product SKU'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    SKU Code {editing ? '(Locked)' : ''}
                  </label>
                  <input
                    required
                    maxLength={40}
                    readOnly={Boolean(editing)}
                    disabled={Boolean(editing)}
                    value={form.sku}
                    onChange={(e) => {
                      if (editing) return;
                      setForm({ ...form, sku: e.target.value.toUpperCase() });
                    }}
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-lg ${
                      editing
                        ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                        : 'border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input required maxLength={60} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
                <input required maxLength={140} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">MRP (Retail)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.mrp}
                    onChange={(e) => {
                      const mrpVal = Math.max(0, Number(e.target.value) || 0);
                      setForm({ ...form, mrp: mrpVal, unitPrice: calcTpFromMrp(mrpVal) });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">TP (-15% Rate)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.unitPrice}
                    onChange={(e) => {
                      const tpVal = Math.max(0, Number(e.target.value) || 0);
                      setForm({ ...form, unitPrice: tpVal, mrp: calcMrpFromTp(tpVal) });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Net Cost</label>
                  <input type="number" min={0} step="0.01" required value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) || 0 })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-blue-800 mb-1" title="Fixed default discount % auto-filled when purchasing this item">
                    Dist % (Fixed)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={form.distributionPct}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        distributionPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                      })
                    }
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm font-mono border border-blue-300 bg-blue-50/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Stock Qty</label>
                  <input type="number" min={0} required value={form.stockQty} onChange={(e) => setForm({ ...form, stockQty: Number(e.target.value) || 0 })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reorder At</label>
                  <input type="number" min={0} required value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) || 0 })} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
              </div>
              <p className="text-[11px] text-blue-700 -mt-1">
                Distribution % saves on this item and auto-applies as the default Discount % whenever you create a Purchase / GRN.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                  <input required maxLength={24} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Warehouse Bin</label>
                  <input maxLength={60} value={form.warehouseLocation} onChange={(e) => setForm({ ...form, warehouseLocation: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'discontinued' })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    <option value="active">Active</option>
                    <option value="discontinued">Discontinued</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1">
                    <span>Fixed Batch No. (Purchase)</span>
                    {Boolean(editing?.batchNo) && <Lock className="w-3 h-3 text-emerald-700" />}
                  </label>
                  <input
                    maxLength={40}
                    readOnly={Boolean(editing?.batchNo)}
                    value={form.batchNo}
                    onChange={(e) => setForm({ ...form, batchNo: e.target.value.toUpperCase() })}
                    placeholder="e.g. DP5-002"
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-lg ${
                      editing?.batchNo
                        ? 'border-emerald-300 bg-slate-100 text-slate-800 cursor-not-allowed'
                        : 'border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1">
                    <span>Fixed Expiry (MM/YY)</span>
                    {Boolean(editing?.batchNo && editing?.expiryDate) && <Lock className="w-3 h-3 text-emerald-700" />}
                  </label>
                  <input
                    maxLength={20}
                    readOnly={Boolean(editing?.batchNo && editing?.expiryDate)}
                    value={form.expiryDate}
                    onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                    placeholder="e.g. 09/27"
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-lg ${
                      editing?.batchNo && editing?.expiryDate
                        ? 'border-emerald-300 bg-slate-100 text-slate-800 cursor-not-allowed'
                        : 'border-slate-300'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Narcotics Item (Controlled Drug)
                  </label>
                  <select
                    value={form.isNarcotic ? 'yes' : 'no'}
                    onChange={(e) => setForm({ ...form, isNarcotic: e.target.value === 'yes' })}
                    aria-label="Narcotics item"
                    className={`w-full px-3 py-2 text-sm font-semibold border rounded-lg ${
                      form.isNarcotic
                        ? 'bg-rose-50 border-rose-400 text-rose-800'
                        : 'bg-white border-slate-300 text-slate-800'
                    }`}
                  >
                    <option value="no">No — Regular Item</option>
                    <option value="yes">Yes — Narcotics (Valid License Required)</option>
                  </select>
                </div>
                {Boolean(editing?.batchNo) && (
                  <p className="sm:col-span-2 text-[11px] text-emerald-800">
                    Batch is locked once entered. To add a new batch with a different TP/MRP/Expiry, create and receive a Purchase Order.
                  </p>
                )}
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : 'Save SKU'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cycle Count Stock Adjustment Modal (All Active Staff) */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Cycle Stock Count</h3>
              <button type="button" onClick={() => setAdjustTarget(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAdjustStock} className="mt-4 space-y-4">
              <div>
                <div className="text-sm font-medium text-slate-900">{adjustTarget.name}</div>
                <div className="text-xs font-mono text-slate-500">{adjustTarget.sku} · Current: {adjustTarget.stockQty} {adjustTarget.unit}</div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Verified Quantity ({adjustTarget.unit})</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setAdjustTarget(null)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Updating...' : 'Update Count'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
