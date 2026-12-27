import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Customer,
  DistributionSale,
  PharmaReturn,
  PharmaReturnCondition,
  StockBatch,
  UserRole,
} from '../../types/erp';
import type { ActorContext } from '../../lib/erpService';
import {
  allocateShortageFirstParty,
  buildWarehouseReturnSummaries,
  type ReturnSummaryItemGroup,
} from '../../lib/warehouseReturnSummaryEngine';
import { applyWarehouseReturnSummaryLine } from '../../lib/warehouseReturnApprovalService';
import { InvoiceWiseReturnModal } from './InvoiceWiseReturnModal';

interface WarehouseReturnSummaryTabProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  customers: Customer[];
  distributionSales: DistributionSale[];
  pharmaReturns: PharmaReturn[];
  stockBatches: StockBatch[];
  onReload: () => Promise<void>;
}

const CONDITION_LABELS: Record<PharmaReturnCondition, string> = {
  resaleable: 'Resaleable',
  short_expiry: 'Short Expiry',
  expired: 'Expired',
  damaged: 'Damaged',
};

export function WarehouseReturnSummaryTab({
  actor,
  companyName,
  customers,
  distributionSales,
  pharmaReturns,
  stockBatches,
  onReload,
}: WarehouseReturnSummaryTabProps) {
  const [combineAll, setCombineAll] = useState(false);
  const [invReturnOpen, setInvReturnOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [activeGroup, setActiveGroup] = useState<{
    salesmanName: string;
    area: string;
    item: ReturnSummaryItemGroup;
  } | null>(null);

  // Verification modal state
  const [physicalQty, setPhysicalQty] = useState<string>('');
  const [batchCode, setBatchCode] = useState<string>('');
  const [expiryDate, setExpiryDate] = useState<string>('');
  const [condition, setCondition] = useState<PharmaReturnCondition>('expired');
  const [addToStock, setAddToStock] = useState<boolean>(false);
  const [remarks, setRemarks] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const allBatches = useMemo(
    () =>
      buildWarehouseReturnSummaries(pharmaReturns, customers, distributionSales, {
        combineAllIntoOne: combineAll,
      }),
    [pharmaReturns, customers, distributionSales, combineAll]
  );

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allBatches;
    return allBatches
      .map((b) => {
        const batchMatches =
          b.salesmanName.toLowerCase().includes(q) || b.area.toLowerCase().includes(q);
        if (batchMatches) return b;
        const matchedItems = b.items.filter(
          (it) =>
            it.company.toLowerCase().includes(q) ||
            it.prodName.toLowerCase().includes(q) ||
            it.prodCode.toLowerCase().includes(q) ||
            it.batchCode.toLowerCase().includes(q) ||
            it.entries.some((e) => e.partyDisplay.toLowerCase().includes(q))
        );
        if (matchedItems.length === 0) return null;
        return { ...b, items: matchedItems };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [allBatches, search]);

  const totals = useMemo(() => {
    let invoices = 0;
    let units = 0;
    let amount = 0;
    for (const b of allBatches) {
      invoices += b.invoiceCount;
      units += b.totalUnits;
      amount += b.totalAmount;
    }
    return { batches: allBatches.length, invoices, units, amount: Math.round(amount * 100) / 100 };
  }, [allBatches]);

  const openVerifyModal = (salesmanName: string, area: string, item: ReturnSummaryItemGroup) => {
    setActiveGroup({ salesmanName, area, item });
    setPhysicalQty(String(item.totalQty));
    setBatchCode(item.batchCode || '');
    setExpiryDate(item.expiryDate || '');
    setCondition(item.condition || 'expired');
    setAddToStock(item.condition === 'resaleable');
    setRemarks('');
    setErrorMsg(null);
    setNotice(null);
  };

  const livePreview = useMemo(() => {
    if (!activeGroup) return null;
    const rawNum = Number(physicalQty);
    const qty = Number.isFinite(rawNum) ? rawNum : activeGroup.item.totalQty;
    return allocateShortageFirstParty(activeGroup.item.entries, qty);
  }, [activeGroup, physicalQty]);

  const handleConfirm = async (cancelled: boolean) => {
    if (!activeGroup) return;
    setErrorMsg(null);
    setNotice(null);

    const parsedQty = cancelled ? 0 : Math.round(Number(physicalQty));
    if (!cancelled && (!Number.isFinite(parsedQty) || parsedQty < 0 || parsedQty > activeGroup.item.totalQty)) {
      setErrorMsg(`Physical Qty must be between 0 and ${activeGroup.item.totalQty}.`);
      return;
    }

    setBusy(true);
    try {
      const res = await applyWarehouseReturnSummaryLine(
        actor,
        activeGroup.item,
        {
          physicalQty: parsedQty,
          batchCode,
          expiryDate,
          condition,
          remarks,
          cancelled,
          addToStock,
        },
        stockBatches
      );
      await onReload();
      const parts: string[] = [];
      if (cancelled) {
        parts.push(`Item cancelled (${res.cancelledCount} return record(s) removed — no party credit posted)`);
      } else {
        parts.push(
          `Approved ${res.approvedCount} return(s) · Qty ${res.totalApprovedQty} · Party accounts adjusted (Rs. ${res.totalCreditedAmount.toLocaleString()})`
        );
        if (res.firstAdjustedParty) {
          parts.push(
            `Shortage -${res.firstAdjustedParty.deductedShortQty} deducted from First Party: ${res.firstAdjustedParty.partyName} (${res.firstAdjustedParty.originalQty} → ${res.firstAdjustedParty.approvedQty})`
          );
        }
      }
      setNotice(parts.join(' | '));
      setActiveGroup(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply warehouse return approval.');
    } finally {
      setBusy(false);
    }
  };

  const toggleExpand = (k: string) => {
    setExpandedKeys((prev) => ({ ...prev, [k]: !prev[k] }));
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-amber-700 uppercase">Pending Return Invoices</div>
          <div className="text-xl font-bold font-mono text-amber-950 mt-1">{totals.invoices}</div>
        </div>
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-blue-700 uppercase">Total Summary Packs</div>
          <div className="text-xl font-bold font-mono text-blue-950 mt-1">{totals.units.toLocaleString()}</div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-600 uppercase">Salesman / Area Groups</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">{totals.batches}</div>
        </div>
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-emerald-700 uppercase">Pending Adjustment Value</div>
          <div className="text-xl font-bold font-mono text-emerald-950 mt-1">
            Rs. {totals.amount.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search salesman, area, item, batch, party..."
              className="pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 w-64"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={combineAll}
              onChange={(e) => setCombineAll(e.target.checked)}
            />
            <span>Combine All Invoices into One Summary</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setInvReturnOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>+ Invoice-Wise Return</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Return Summary</span>
          </button>
        </div>
      </div>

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

      {errorMsg && !activeGroup && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 flex items-center justify-between gap-2 print:hidden">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-red-700 hover:text-red-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="hidden print:block px-2 py-2 border-b border-slate-300">
        <div className="text-sm font-bold text-slate-900">{companyName} — Warehouse Return Summary Sheet</div>
        <div className="text-xs text-slate-600">Date: {todayIso} · Pending Invoices: {totals.invoices} · Total Packs: {totals.units}</div>
      </div>

      {/* Summary Batches by Salesman & Area */}
      {filteredBatches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500 space-y-1">
          <RotateCcw className="w-6 h-6 text-slate-400 mx-auto mb-2" />
          <div className="font-semibold text-slate-700">No pending sales return summaries right now.</div>
          <div className="text-xs">
            When sales return invoices are entered, they automatically appear here grouped by Salesman &amp; Area for physical verification, batch edits, shortage deduction, and approval.
          </div>
        </div>
      ) : (
        filteredBatches.map((batch) => (
          <div key={batch.batchKey} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-sm font-bold">{batch.salesmanName}</span>
                <span className="px-2 py-0.5 text-[11px] font-semibold bg-slate-700 text-slate-100 rounded">
                  Area: {batch.area}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                <span>{batch.invoiceCount} Return Invoice(s)</span>
                <span>{batch.partyCount} Party(s)</span>
                <span className="px-2 py-0.5 bg-amber-500 text-slate-950 font-bold rounded">
                  {batch.totalUnits} Packs Total
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3 w-8 print:hidden" />
                    <th className="py-2.5 px-3">Company</th>
                    <th className="py-2.5 px-3">Item Code / Name</th>
                    <th className="py-2.5 px-3">Batch # / Expiry</th>
                    <th className="py-2.5 px-3">Condition</th>
                    <th className="py-2.5 px-3 text-center">Invoices</th>
                    <th className="py-2.5 px-3 text-right">Summary Qty</th>
                    <th className="py-2.5 px-3 text-right">Value</th>
                    <th className="py-2.5 px-3 text-right print:hidden">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {batch.items.map((item) => {
                    const rowKey = `${batch.batchKey}::${item.groupKey}`;
                    const expanded = Boolean(expandedKeys[rowKey]);
                    const hasAdminGate = item.entries.some(
                      (e) => e.record.requiresAdminApproval && !e.record.adminExceptionApproved
                    );
                    return (
                      <React.Fragment key={rowKey}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 print:hidden">
                            <button
                              type="button"
                              onClick={() => toggleExpand(rowKey)}
                              className="p-0.5 text-slate-500 hover:text-slate-900"
                              aria-label="Toggle party breakdown"
                            >
                              {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                            {item.company}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{item.prodName}</div>
                            <div className="text-[11px] font-mono text-slate-500">{item.prodCode}</div>
                            {hasAdminGate && (
                              <span className="inline-flex items-center gap-1 mt-0.5 text-[10px] font-semibold text-rose-700">
                                <AlertTriangle className="w-3 h-3" />
                                Needs Admin Exception Approval
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            <div className="font-semibold text-slate-800">{item.batchCode || '—'}</div>
                            <div className="text-[11px] text-slate-500">{item.expiryDate || 'No expiry'}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-700">
                              {CONDITION_LABELS[item.condition] || item.condition}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-semibold text-slate-700">
                            {item.invoiceCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 text-sm">
                            {item.totalQty}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-800 whitespace-nowrap">
                            Rs. {item.totalAmount.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap print:hidden">
                            <button
                              type="button"
                              onClick={() => openVerifyModal(batch.salesmanName, batch.area, item)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Verify / Approve</span>
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={9} className="px-6 py-2.5">
                              <div className="text-[11px] font-bold text-slate-600 uppercase mb-1.5">
                                Party Return Invoices (FIFO Order — Shortage Deducted From First Party First)
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                {item.entries.map((e, idx) => (
                                  <div
                                    key={e.record.id}
                                    className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-semibold text-slate-900 truncate">
                                        #{idx + 1} · {e.partyDisplay}
                                      </div>
                                      <div className="font-mono text-slate-500">
                                        {e.record.returnNumber} · {e.record.returnDate}
                                      </div>
                                    </div>
                                    <div className="font-mono font-bold text-slate-900 shrink-0">
                                      {e.record.qty} pcs
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      {/* Verify / Batch Edit / Shortage FIFO / Cancel Modal */}
      {activeGroup && livePreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 print:hidden">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Verify &amp; Approve Return Item: {activeGroup.item.prodName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeGroup.salesmanName} · Area: {activeGroup.area} · {activeGroup.item.company} ·{' '}
                  {activeGroup.item.invoiceCount} Return Invoice(s) · Expected: <strong>{activeGroup.item.totalQty} packs</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveGroup(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Physical Received Qty *
                </label>
                <input
                  type="number"
                  min={0}
                  max={activeGroup.item.totalQty}
                  value={physicalQty}
                  onChange={(e) => setPhysicalQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg"
                />
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Max: {activeGroup.item.totalQty} packs
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Batch # (Editable)
                </label>
                <input
                  type="text"
                  value={batchCode}
                  onChange={(e) => setBatchCode(e.target.value)}
                  placeholder="Edit batch #"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Expiry Date (Editable)
                </label>
                <input
                  type="text"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  placeholder="MM-YYYY"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Condition
                </label>
                <select
                  value={condition}
                  onChange={(e) => {
                    const next = e.target.value as PharmaReturnCondition;
                    setCondition(next);
                    setAddToStock(next === 'resaleable');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="resaleable">Resaleable</option>
                  <option value="short_expiry">Short Expiry</option>
                  <option value="expired">Expired</option>
                  <option value="damaged">Damaged</option>
                </select>
              </div>
            </div>

            {condition === 'resaleable' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addToStock}
                  onChange={(e) => setAddToStock(e.target.checked)}
                />
                <span>Add verified resaleable units back into physical Stock Batches</span>
              </label>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Warehouse Verification Remarks (Shortage / Batch Edit / Cancel Reason)
              </label>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="e.g. 1 pack short received, deducted from first party..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            {/* Live FIFO First-Party Shortage Preview */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div
                className={`px-3.5 py-2 text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
                  livePreview.totalShortage > 0
                    ? 'bg-amber-50 text-amber-950 border-b border-amber-200'
                    : 'bg-emerald-50 text-emerald-950 border-b border-emerald-200'
                }`}
              >
                <span>
                  {livePreview.totalShortage > 0
                    ? `Shortage Detected: -${livePreview.totalShortage} pack(s) auto-deducted from First Party (FIFO)`
                    : 'Full Quantity Matched — All parties adjusted as submitted'}
                </span>
                <span className="font-mono">
                  Expected: {livePreview.totalExpected} → Approved: {livePreview.totalApproved}
                </span>
              </div>
              <div className="max-h-52 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3"># / Party</th>
                      <th className="py-2 px-3">Return #</th>
                      <th className="py-2 px-3 text-right">Original</th>
                      <th className="py-2 px-3 text-right">Less (Short)</th>
                      <th className="py-2 px-3 text-right">Final Qty</th>
                      <th className="py-2 px-3 text-right">Party Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {livePreview.allocations.map((a, idx) => (
                      <tr
                        key={a.returnId}
                        className={a.deductedShortQty > 0 ? 'bg-amber-50/60' : ''}
                      >
                        <td className="py-1.5 px-3 font-medium text-slate-900">
                          #{idx + 1} · {a.partyName}
                        </td>
                        <td className="py-1.5 px-3 font-mono text-slate-600">{a.returnNumber}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{a.originalQty}</td>
                        <td className="py-1.5 px-3 text-right font-mono font-bold text-rose-700">
                          {a.deductedShortQty > 0 ? `-${a.deductedShortQty}` : '0'}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono font-bold text-slate-900">
                          {a.approvedQty}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono text-emerald-800">
                          Rs. {a.approvedAmount.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirm(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Cancel / Delete Item (0 Credit)</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setActiveGroup(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirm(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{busy ? 'Adjusting...' : 'Approve & Adjust Party Accounts'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <InvoiceWiseReturnModal
        open={invReturnOpen}
        onClose={() => setInvReturnOpen(false)}
        actor={actor}
        currency="PKR"
        distributionSales={distributionSales}
        stockBatches={stockBatches}
        existingReturns={pharmaReturns}
        onSaved={async (msg) => {
          await onReload();
          setNotice(msg);
        }}
      />
    </div>
  );
}
