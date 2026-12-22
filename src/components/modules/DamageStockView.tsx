import React, { useMemo, useState } from 'react';
import {
  ArrowRightFromLine,
  Download,
  PackageX,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  DamagedStockEntry,
  DamageReason,
  DamageStatus,
  DamageTransferType,
  Product,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  deleteDamagedStock,
  moveStockToDamage,
  restoreDamagedStockToSaleable,
  transferOutDamagedStock,
} from '../../lib/pharmaOpsService';
import type { ActorContext } from '../../lib/erpService';
import {
  ReceivingProofCapture,
  ReceivingProofModal,
  ReceivingProofValue,
  ReceivingProofViewerData,
} from '../ReceivingProofCapture';

interface DamageStockViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName?: string;
  currency: CurrencyCode;
  companies: string[];
  products: Product[];
  stockBatches: StockBatch[];
  damagedList: DamagedStockEntry[];
  onReload: () => Promise<void>;
}

const REASON_LABELS: Record<DamageReason, string> = {
  breakage: 'Breakage / Leakage',
  box_crushed: 'Box / Seal Crushed',
  moisture: 'Water / Moisture',
  transport: 'Transport Damage',
  temp_excursion: 'Temp Excursion',
  other: 'Other',
};

const STATUS_BADGE: Record<DamageStatus, string> = {
  in_damage: 'bg-rose-100 text-rose-900 border-rose-300',
  partial_out: 'bg-amber-100 text-amber-900 border-amber-300',
  transferred_out: 'bg-blue-100 text-blue-900 border-blue-200',
  disposed: 'bg-slate-200 text-slate-800 border-slate-300',
  restored: 'bg-emerald-100 text-emerald-800 border-emerald-200',
};

const STATUS_LABELS: Record<DamageStatus, string> = {
  in_damage: 'In Damage Hold',
  partial_out: 'Partial Out',
  transferred_out: 'Transferred Out',
  disposed: 'Disposed',
  restored: 'Restored',
};

const TRANSFER_LABELS: Record<DamageTransferType, string> = {
  company_return: 'Company Return (PRN)',
  quarantine_transfer: 'Quarantine / Branch Transfer',
  disposal: 'Disposal / Destruction',
};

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

export function DamageStockView({
  role,
  actor,
  companyName = 'Distribution ERP',
  currency,
  companies,
  products,
  stockBatches,
  damagedList,
  onReload,
}: DamageStockViewProps) {
  const canManage = role === 'admin' || role === 'manager';
  const [tab, setTab] = useState<'active' | 'out' | 'all'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errBanner, setErrBanner] = useState<string | null>(null);

  // Move to Damage modal
  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addErr, setAddErr] = useState<string | null>(null);
  const [damageDate, setDamageDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [company, setCompany] = useState(companies[0] || 'GENERAL');
  const [prodId, setProdId] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [qty, setQty] = useState('1');
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState<DamageReason>('breakage');
  const [deductFromSaleable, setDeductFromSaleable] = useState(true);
  const [remarks, setRemarks] = useState('');

  // Transfer Out modal
  const [transferItem, setTransferItem] = useState<DamagedStockEntry | null>(null);
  const [transferQty, setTransferQty] = useState('');
  const [transferType, setTransferType] = useState<DamageTransferType>('company_return');
  const [transferTo, setTransferTo] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transferRemarks, setTransferRemarks] = useState('');
  const [transferReceiverName, setTransferReceiverName] = useState('');
  const [transferReceiverMobile, setTransferReceiverMobile] = useState('');
  const [transferProof, setTransferProof] = useState<ReceivingProofValue>({});
  const [createPrn, setCreatePrn] = useState(true);
  const [transferring, setTransferring] = useState(false);
  const [transferErr, setTransferErr] = useState<string | null>(null);
  const [proofViewer, setProofViewer] = useState<ReceivingProofViewerData | null>(null);

  const selectedProd = useMemo(() => products.find((p) => p.id === prodId), [products, prodId]);
  const batchOptions = useMemo(() => {
    if (!selectedProd) return [];
    const skuNorm = (selectedProd.sku || '').trim().toUpperCase();
    return stockBatches.filter((b) => (b.prodCode || '').trim().toUpperCase() === skuNorm);
  }, [selectedProd, stockBatches]);

  const matchedBatch = useMemo(
    () => batchOptions.find((b) => b.batchCode.toUpperCase() === batchCode.trim().toUpperCase()),
    [batchOptions, batchCode]
  );

  const kpis = useMemo(() => {
    let holdUnits = 0;
    let holdValue = 0;
    let outUnits = 0;
    for (const d of damagedList) {
      if (d.status === 'in_damage' || d.status === 'partial_out') {
        holdUnits += d.remainingQty;
        holdValue += d.remainingQty * d.rate;
      }
      outUnits += d.transferredQty;
    }
    return { holdUnits, holdValue, outUnits, totalRows: damagedList.length };
  }, [damagedList]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return damagedList.filter((d) => {
      if (tab === 'active' && d.status !== 'in_damage' && d.status !== 'partial_out') return false;
      if (tab === 'out' && d.status !== 'transferred_out' && d.status !== 'disposed') return false;
      if (!q) return true;
      return `${d.damageNumber} ${d.company} ${d.prodCode} ${d.prodName} ${d.batchCode} ${d.transferTo || ''} ${d.transferRef || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [damagedList, tab, searchQuery]);

  const openAddModal = () => {
    setAddErr(null);
    const first = products[0];
    setProdId(first?.id || '');
    setCompany(companies[0] || 'GENERAL');
    setBatchCode('');
    setExpiryDate('');
    setQty('1');
    setRate(first ? String(first.unitPrice || first.costPrice || '') : '');
    setReason('breakage');
    setDeductFromSaleable(true);
    setRemarks('');
    setAddOpen(true);
  };

  const handleMoveToDamage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProd) {
      setAddErr('Select an item first.');
      return;
    }
    setAddErr(null);
    setSaving(true);
    try {
      const created = await moveStockToDamage(actor, {
        damageDate,
        company,
        prodCode: selectedProd.sku,
        prodName: selectedProd.name,
        batchCode: batchCode || 'DAMAGE',
        expiryDate,
        qty: Number(qty) || 0,
        rate: Number(rate) || selectedProd.unitPrice || 0,
        reason,
        deductFromSaleable,
        sourceStockBatchId: matchedBatch?.id,
        remarks,
        stockBatches,
      });
      await onReload();
      setAddOpen(false);
      setTab('active');
      setNotice(
        `${created.damageNumber}: ${created.qty} units of ${created.prodName} (${created.batchCode}) moved to Damage Hold. Excluded from Sales Invoices & ready for Transfer Out.`
      );
    } catch (err) {
      setAddErr(err instanceof Error ? err.message : 'Unable to move stock to damage.');
    } finally {
      setSaving(false);
    }
  };

  const openTransferModal = (entry: DamagedStockEntry) => {
    setTransferErr(null);
    setTransferItem(entry);
    setTransferQty(String(entry.remainingQty));
    setTransferType('company_return');
    setTransferTo(entry.company || '');
    setTransferRef('');
    setTransferDate(new Date().toISOString().slice(0, 10));
    setTransferRemarks('');
    setTransferReceiverName('');
    setTransferReceiverMobile('');
    setTransferProof({});
    setCreatePrn(true);
  };

  const handleTransferOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferItem) return;
    setTransferErr(null);
    setTransferring(true);
    try {
      await transferOutDamagedStock(actor, transferItem, {
        transferQty: Number(transferQty) || 0,
        transferType,
        transferTo,
        transferRef,
        transferDate,
        receiverName: transferReceiverName.trim() || undefined,
        receiverMobile: transferReceiverMobile.trim() || undefined,
        signatureDataUrl: transferProof.signatureDataUrl,
        receivingPhotoDataUrl: transferProof.receivingPhotoDataUrl,
        remarks: transferRemarks,
        createCompanyReturnNote: createPrn,
      });
      await onReload();
      setTransferItem(null);
      setNotice(
        `Transferred out ${transferQty} damaged units of ${transferItem.prodName} (${TRANSFER_LABELS[transferType]}).`
      );
    } catch (err) {
      setTransferErr(err instanceof Error ? err.message : 'Transfer out failed.');
    } finally {
      setTransferring(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Damage #',
      'Date',
      'Company',
      'Item Code',
      'Item Name',
      'Batch',
      'Expiry',
      'Total Qty',
      'Transferred Out',
      'Remaining In Damage',
      'Rate',
      'Value',
      'Reason',
      'Status',
      'Transfer To',
      'Transfer Ref',
      'Transfer Date',
    ];
    const rows = filtered.map((d) => [
      d.damageNumber,
      d.damageDate,
      d.company,
      d.prodCode,
      d.prodName,
      d.batchCode,
      d.expiryDate || '',
      String(d.qty),
      String(d.transferredQty),
      String(d.remainingQty),
      String(d.rate),
      String(d.totalValue),
      REASON_LABELS[d.reason],
      STATUS_LABELS[d.status],
      d.transferTo || '',
      d.transferRef || '',
      d.transferDate || '',
    ]);
    downloadCsv(`damage-stock-${tab}-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...rows]);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:border-0 print:p-0">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 print:hidden">
            <PackageX className="w-5 h-5 text-rose-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {companyName} — Damage Stock &amp; Transfer Out
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Damaged items are deducted from saleable stock so <strong>Sales Invoices never pick them</strong>, while staying available here for <strong>Transfer Out</strong> (Company Return / Quarantine / Disposal).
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
            CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Gate Pass
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-700 text-white hover:bg-rose-800"
            >
              <Plus className="w-4 h-4" />
              Mark Item Damaged
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-3 print:hidden">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {errBanner && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3 print:hidden">
          <span>{errBanner}</span>
          <button type="button" onClick={() => setErrBanner(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 print:hidden">
        <div className="bg-white border border-rose-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-rose-700">In Damage Hold (Blocked from Sales)</div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold text-rose-900">{kpis.holdUnits} units</span>
            <span className="font-mono text-xs font-semibold text-rose-700">{formatMoney(kpis.holdValue, currency)}</span>
          </div>
          <div className="text-[10px] text-rose-600 mt-0.5">Available for Transfer Out only</div>
        </div>
        <div className="bg-white border border-blue-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-blue-800">Transferred Out / Returned</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-blue-900">{kpis.outUnits} units</div>
          <div className="text-[10px] text-blue-700 mt-0.5">Sent to company, quarantine, or disposed</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-600">Total Damage Entries</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">{kpis.totalRows}</div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex items-center gap-1.5">
            {([
              { id: 'active', label: 'In Damage (Transfer Out)' },
              { id: 'out', label: 'Transferred Out / Disposed' },
              { id: 'all', label: 'All' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  tab === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search DMG#, item, batch, ref..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-56"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            <PackageX className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            No damaged stock records in this view.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-left">Damage # / Date</th>
                  <th className="px-3 py-2.5 text-left">Item &amp; Batch</th>
                  <th className="px-3 py-2.5 text-left">Reason</th>
                  <th className="px-3 py-2.5 text-right">Qty (Out / Left)</th>
                  <th className="px-3 py-2.5 text-right">Value</th>
                  <th className="px-3 py-2.5 text-left">Status / Transfer Info</th>
                  {canManage && <th className="px-3 py-2.5 text-right print:hidden">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">{d.damageNumber}</div>
                      <div className="text-[10px] text-slate-500 font-mono">{d.damageDate} · {d.company}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{d.prodName}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        Batch {d.batchCode}{d.expiryDate ? ` · Exp ${d.expiryDate}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                      {REASON_LABELS[d.reason]}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-bold text-slate-900">{d.qty}</div>
                      <div className="text-[10px] text-slate-500">
                        Out: {d.transferredQty} · Left: <strong className="text-rose-700">{d.remainingQty}</strong>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatMoney(d.totalValue, currency)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${STATUS_BADGE[d.status]}`}>
                        {STATUS_LABELS[d.status]}
                      </span>
                      {d.transferTo && (
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          → {d.transferTo}{d.transferRef ? ` (${d.transferRef})` : ''}
                        </div>
                      )}
                      {(d.signatureDataUrl || d.receivingPhotoDataUrl || d.receiverName) && (
                        <button
                          type="button"
                          onClick={() =>
                            setProofViewer({
                              title: 'Damage Transfer Out Receiving Proof',
                              refNumber: d.damageNumber,
                              receiverName: d.receiverName || d.transferTo || 'Receiver',
                              receiverMobile: d.receiverMobile,
                              receivedAt: d.transferDate,
                              handedOverBy: d.createdByName,
                              remarks: d.remarks,
                              signatureDataUrl: d.signatureDataUrl,
                              receivingPhotoDataUrl: d.receivingPhotoDataUrl,
                            })
                          }
                          className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 print:hidden"
                        >
                          {d.signatureDataUrl && d.receivingPhotoDataUrl
                            ? 'Sign + Photo'
                            : d.receivingPhotoDataUrl
                            ? 'View Photo'
                            : d.signatureDataUrl
                            ? 'View Sign'
                            : 'View Receipt'}
                        </button>
                      )}
                    </td>
                    {canManage && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap print:hidden">
                        <div className="inline-flex items-center gap-1">
                          {(d.status === 'in_damage' || d.status === 'partial_out') && d.remainingQty > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() => openTransferModal(d)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold bg-blue-600 text-white rounded hover:bg-blue-700"
                              >
                                <ArrowRightFromLine className="w-3 h-3" />
                                Transfer Out
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void restoreDamagedStockToSaleable(actor, d, stockBatches)
                                    .then(async () => {
                                      await onReload();
                                      setNotice(`${d.damageNumber} restored back to saleable stock.`);
                                    })
                                    .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Restore failed'))
                                }
                                title="Restore remaining qty to saleable stock"
                                className="p-1 text-slate-500 hover:text-emerald-700"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {role === 'admin' && (
                            <button
                              type="button"
                              onClick={() =>
                                void deleteDamagedStock(actor, d)
                                  .then(onReload)
                                  .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Delete failed'))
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
      </div>

      {/* Move to Damage Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Move Stock to Damage Hold</h3>
              <button type="button" onClick={() => setAddOpen(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleMoveToDamage} className="p-5 space-y-3 text-xs">
              {addErr && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{addErr}</div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Date</label>
                  <input type="date" required value={damageDate} onChange={(e) => setDamageDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Company</label>
                  <select value={company} onChange={(e) => setCompany(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    {(companies.length ? companies : ['GENERAL']).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Product</label>
                <select
                  required
                  value={prodId}
                  onChange={(e) => {
                    setProdId(e.target.value);
                    const p = products.find((x) => x.id === e.target.value);
                    if (p) setRate(String(p.unitPrice || p.costPrice || ''));
                    setBatchCode('');
                  }}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Batch Code</label>
                  <input
                    list="dmg-batch-list"
                    required
                    value={batchCode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBatchCode(val);
                      const hit = batchOptions.find((b) => b.batchCode.toUpperCase() === val.trim().toUpperCase());
                      if (hit) {
                        if (hit.expiryDate) setExpiryDate(hit.expiryDate);
                        if (hit.tp || hit.batchPrice) setRate(String(hit.tp || hit.batchPrice));
                      }
                    }}
                    placeholder="Pick or enter batch"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono uppercase"
                  />
                  <datalist id="dmg-batch-list">
                    {batchOptions.map((b) => (
                      <option key={b.id} value={b.batchCode}>
                        {b.closingUnits} avail{b.expiryDate ? ` · Exp ${b.expiryDate}` : ''}
                      </option>
                    ))}
                  </datalist>
                  {matchedBatch && (
                    <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                      Saleable Avail: {matchedBatch.closingUnits} units
                    </div>
                  )}
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Damage Qty</label>
                  <input type="number" min={1} required value={qty} onChange={(e) => setQty(e.target.value)} className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rate</label>
                  <input type="number" min={0} step="0.01" required value={rate} onChange={(e) => setRate(e.target.value)} className="w-full px-2 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Expiry</label>
                  <input value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} placeholder="MM/YY" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Damage Reason</label>
                  <select value={reason} onChange={(e) => setReason(e.target.value as DamageReason)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    {Object.entries(REASON_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
              </div>
              <label className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deductFromSaleable}
                  onChange={(e) => setDeductFromSaleable(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-rose-900">Deduct from Saleable Stock (stockBatches)</strong>
                  <span className="block text-[10px] text-rose-700">
                    Prevents Sales Invoices and FEFO from picking these damaged units. They stay ready for Transfer Out here.
                  </span>
                </span>
              </label>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Carton crushed / bottle leaking..." className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setAddOpen(false)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-rose-700 text-white rounded-lg font-semibold hover:bg-rose-800 disabled:opacity-60">
                  {saving ? 'Moving...' : 'Move to Damage Hold'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Out Modal */}
      {transferItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Damage Transfer Out</h3>
                <p className="text-[11px] font-mono text-slate-500">
                  {transferItem.damageNumber} · {transferItem.remainingQty} units remaining in damage
                </p>
              </div>
              <button type="button" onClick={() => setTransferItem(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleTransferOut} className="p-5 space-y-3 text-xs">
              {transferErr && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{transferErr}</div>
              )}
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="font-bold text-slate-900">{transferItem.prodName}</div>
                <div className="font-mono text-[11px] text-slate-500">Batch {transferItem.batchCode} · {transferItem.company}</div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Transfer Qty</label>
                  <input type="number" min={1} max={transferItem.remainingQty} required value={transferQty} onChange={(e) => setTransferQty(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Transfer Date</label>
                  <input type="date" required value={transferDate} onChange={(e) => setTransferDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Transfer Out Type</label>
                <select value={transferType} onChange={(e) => setTransferType(e.target.value as DamageTransferType)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="company_return">Company Return (PRN)</option>
                  <option value="quarantine_transfer">Quarantine / Branch Transfer Out</option>
                  <option value="disposal">Disposal / Destruction</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Transfer To</label>
                  <input required value={transferTo} onChange={(e) => setTransferTo(e.target.value)} placeholder="Company / Warehouse / Disposal" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Gate Pass / Ref #</label>
                  <input value={transferRef} onChange={(e) => setTransferRef(e.target.value)} placeholder="GP-2026-01" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>
              {transferType === 'company_return' && (
                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-blue-50 border border-blue-200 cursor-pointer">
                  <input type="checkbox" checked={createPrn} onChange={(e) => setCreatePrn(e.target.checked)} className="mt-0.5" />
                  <span className="text-[11px] text-blue-900">
                    Also log a <strong>Company Return (PRN)</strong> note in Returns Hub for company claim tracking.
                  </span>
                </label>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Receiver Name</label>
                  <input value={transferReceiverName} onChange={(e) => setTransferReceiverName(e.target.value)} placeholder="Who received stock" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Receiver Mobile</label>
                  <input value={transferReceiverMobile} onChange={(e) => setTransferReceiverMobile(e.target.value)} placeholder="03XX-XXXXXXX" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <ReceivingProofCapture
                  value={transferProof}
                  onChange={setTransferProof}
                  testIdPrefix="damage-transfer-proof"
                  compact
                  label="Receiving Proof (Sign Here OR Upload Signed Page Photo)"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <input value={transferRemarks} onChange={(e) => setTransferRemarks(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setTransferItem(null)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">Cancel</button>
                <button type="submit" disabled={transferring} className="px-4 py-2 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-60">
                  {transferring ? 'Transferring...' : 'Confirm Transfer Out'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ReceivingProofModal proof={proofViewer} onClose={() => setProofViewer(null)} />
    </div>
  );
}
