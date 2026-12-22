import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Copy,
  Download,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BatchRecall,
  BatchRecallSeverity,
  BatchRecallStatus,
  CurrencyCode,
  Customer,
  DistributionSale,
  Product,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  buildRecallWhatsAppNotice,
  traceBatchRecallImpact,
} from '../../lib/batchRecallEngine';
import {
  createBatchRecall,
  deleteBatchRecall,
  updateBatchRecallStatus,
} from '../../lib/pharmaOpsService';
import type { ActorContext } from '../../lib/erpService';

interface BatchRecallViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName?: string;
  currency: CurrencyCode;
  companies: string[];
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  customers: Customer[];
  recalls: BatchRecall[];
  onReload: () => Promise<void>;
}

const SEVERITY_LABEL: Record<BatchRecallSeverity, string> = {
  critical_drap: 'DRAP Critical Recall',
  company_recall: 'Company Recall',
  quality_hold: 'Quality Hold / Quarantine',
};

const SEVERITY_BADGE: Record<BatchRecallSeverity, string> = {
  critical_drap: 'bg-rose-600 text-white',
  company_recall: 'bg-orange-100 text-orange-900 border border-orange-300',
  quality_hold: 'bg-amber-100 text-amber-900 border border-amber-300',
};

const STATUS_BADGE: Record<BatchRecallStatus, string> = {
  active: 'bg-rose-100 text-rose-800 border-rose-300',
  returned_to_company: 'bg-blue-100 text-blue-800 border-blue-200',
  resolved: 'bg-emerald-100 text-emerald-800 border-emerald-200',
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

export function BatchRecallView({
  role,
  actor,
  companyName = 'Distribution ERP',
  currency,
  companies,
  products,
  stockBatches,
  distributionSales,
  customers,
  recalls,
  onReload,
}: BatchRecallViewProps) {
  const canManage = role === 'admin' || role === 'manager';
  const [statusTab, setStatusTab] = useState<'active' | 'closed' | 'all'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecallId, setSelectedRecallId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errBanner, setErrBanner] = useState<string | null>(null);

  // Create modal
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [recallDate, setRecallDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [company, setCompany] = useState(companies[0] || 'GENERAL');
  const [prodId, setProdId] = useState('');
  const [manualProdCode, setManualProdCode] = useState('');
  const [manualProdName, setManualProdName] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [severity, setSeverity] = useState<BatchRecallSeverity>('critical_drap');
  const [authorityRef, setAuthorityRef] = useState('');
  const [reason, setReason] = useState('');

  // Resolve modal
  const [resolveTarget, setResolveTarget] = useState<BatchRecall | null>(null);
  const [resolveStatus, setResolveStatus] = useState<'returned_to_company' | 'resolved'>('returned_to_company');
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolving, setResolving] = useState(false);

  const impactById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof traceBatchRecallImpact>>();
    for (const r of recalls) {
      map.set(r.id, traceBatchRecallImpact(r, stockBatches, distributionSales, customers));
    }
    return map;
  }, [recalls, stockBatches, distributionSales, customers]);

  const kpis = useMemo(() => {
    let activeCount = 0;
    let quarantinedUnits = 0;
    const pharmacyKeys = new Set<string>();
    for (const r of recalls) {
      if (r.status !== 'active') continue;
      activeCount += 1;
      const imp = impactById.get(r.id);
      if (imp) {
        quarantinedUnits += imp.warehouseUnits;
        for (const p of imp.affectedPharmacies) {
          pharmacyKeys.add(p.custCode || p.custName);
        }
      }
    }
    return { activeCount, quarantinedUnits, affectedPharmacyCount: pharmacyKeys.size };
  }, [recalls, impactById]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recalls.filter((r) => {
      if (statusTab === 'active' && r.status !== 'active') return false;
      if (statusTab === 'closed' && r.status === 'active') return false;
      if (!q) return true;
      return `${r.recallNumber} ${r.company} ${r.prodCode} ${r.prodName} ${r.batchCode} ${r.authorityRef || ''} ${r.reason}`
        .toLowerCase()
        .includes(q);
    });
  }, [recalls, statusTab, searchQuery]);

  const activeRecall = useMemo(() => {
    if (selectedRecallId) {
      const hit = recalls.find((r) => r.id === selectedRecallId);
      if (hit) return hit;
    }
    return filtered[0] || recalls[0] || null;
  }, [selectedRecallId, recalls, filtered]);

  const activeImpact = activeRecall ? impactById.get(activeRecall.id) || null : null;

  const batchSuggestions = useMemo(() => {
    const prod = products.find((p) => p.id === prodId);
    const skuNorm = (prod?.sku || manualProdCode || '').trim().toUpperCase();
    const list = skuNorm
      ? stockBatches.filter((b) => (b.prodCode || '').trim().toUpperCase() === skuNorm)
      : stockBatches;
    return list.slice(0, 40);
  }, [products, prodId, manualProdCode, stockBatches]);

  const openModal = () => {
    setErrMsg(null);
    const first = products[0];
    setProdId(first?.id || '');
    setManualProdCode('');
    setManualProdName('');
    setCompany(companies[0] || 'GENERAL');
    setBatchCode('');
    setSeverity('critical_drap');
    setAuthorityRef('');
    setReason('');
    setModalOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    const prod = products.find((p) => p.id === prodId);
    const prodCode = prod?.sku || manualProdCode.trim();
    const prodName = prod?.name || manualProdName.trim();
    if (!prodCode || !prodName) {
      setErrMsg('Product code and name are required.');
      return;
    }
    setSaving(true);
    try {
      const created = await createBatchRecall(actor, {
        recallDate,
        company,
        prodCode,
        prodName,
        batchCode,
        severity,
        authorityRef,
        reason,
      });
      await onReload();
      setModalOpen(false);
      setStatusTab('active');
      setSelectedRecallId(created.id);
      setNotice(`${created.recallNumber} activated! Batch ${created.batchCode} is now QUARANTINED and automatically BLOCKED from new sales invoices.`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to create batch recall.');
    } finally {
      setSaving(false);
    }
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setResolving(true);
    try {
      await updateBatchRecallStatus(actor, resolveTarget, resolveStatus, resolutionNote);
      await onReload();
      setResolveTarget(null);
      setResolutionNote('');
      setNotice(`${resolveTarget.recallNumber} marked as ${resolveStatus === 'returned_to_company' ? 'Returned to Company' : 'Resolved'}.`);
    } catch (err) {
      setErrBanner(err instanceof Error ? err.message : 'Unable to update recall status.');
    } finally {
      setResolving(false);
    }
  };

  const handleCopyWhatsApp = async (msg: string, name: string) => {
    try {
      await navigator.clipboard.writeText(msg);
      setNotice(`WhatsApp recall notice copied for ${name}.`);
    } catch {
      setErrBanner('Clipboard copy not available in this browser.');
    }
  };

  const handleExportTraceCsv = () => {
    if (!activeRecall || !activeImpact) return;
    const header = ['Recall #', 'Product', 'Batch', 'Pharmacy Code', 'Pharmacy Name', 'Phone', 'Address', 'Invoices', 'Units', 'Bonus', 'Value', 'Last Date'];
    const rows = activeImpact.affectedPharmacies.map((p) => [
      activeRecall.recallNumber,
      activeRecall.prodName,
      activeRecall.batchCode,
      p.custCode,
      p.custName,
      p.phone,
      p.address,
      p.invoiceNos.join(' | '),
      String(p.totalUnits),
      String(p.totalBonus),
      String(p.totalValue),
      p.lastDate,
    ]);
    downloadCsv(`recall-trace-${activeRecall.batchCode}.csv`, [header, ...rows]);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-rose-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:border-0 print:p-0">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 print:hidden">
            <Ban className="w-5 h-5 text-rose-700" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {companyName} — Batch Recall &amp; Quarantine Protocol
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Immediately block recalled batches from billing &amp; FEFO, quarantine warehouse stock, and trace every pharmacy that received the batch (with WhatsApp notice &amp; printable report).
            </p>
          </div>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-700 text-white hover:bg-rose-800 shrink-0 print:hidden"
          >
            <Plus className="w-4 h-4" />
            <span>Log Batch Recall / Hold</span>
          </button>
        )}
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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 print:hidden">
        <div className="bg-white border border-rose-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-rose-700">Active Recalls / Quarantined</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-800">{kpis.activeCount}</div>
          <div className="text-[10px] text-rose-600 mt-0.5">Auto-blocked on Sales Invoice screen</div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-amber-800">Quarantined Warehouse Units</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-900">{kpis.quarantinedUnits}</div>
          <div className="text-[10px] text-amber-700 mt-0.5">Remaining in stockBatches</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-600">Affected Pharmacies</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">{kpis.affectedPharmacyCount}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Supplied recalled batches previously</div>
        </div>
      </div>

      {/* Main Split: Recall List + Traceability */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
          <div className="px-4 py-3 border-b border-slate-200 space-y-2">
            <div className="flex items-center gap-1.5">
              {(['active', 'closed', 'all'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setStatusTab(t)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                    statusTab === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t === 'active' ? 'Active / Blocked' : t === 'closed' ? 'Returned / Resolved' : 'All'}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search batch, product, DRAP ref..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
              {statusTab === 'active' ? 'No active batch recalls or quarantine holds.' : 'No recall records found.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
              {filtered.map((r) => {
                const imp = impactById.get(r.id);
                const selected = activeRecall?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRecallId(r.id)}
                    className={`w-full text-left px-4 py-3 transition-colors ${
                      selected ? 'bg-rose-50/70 border-l-4 border-rose-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900">{r.recallNumber}</span>
                          <span className={`px-1.5 py-0.5 text-[9px] font-bold uppercase rounded ${SEVERITY_BADGE[r.severity]}`}>
                            {SEVERITY_LABEL[r.severity]}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-slate-900 mt-1 truncate">{r.prodName}</div>
                        <div className="font-mono text-[11px] text-rose-700 font-semibold">
                          Batch: {r.batchCode} · {r.company}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 text-[9px] font-bold uppercase rounded border shrink-0 ${STATUS_BADGE[r.status]}`}>
                        {r.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    {imp && (
                      <div className="mt-1.5 flex items-center gap-3 text-[10px] font-mono text-slate-600">
                        <span>Stock Hold: <strong>{imp.warehouseUnits}</strong></span>
                        <span>Parties: <strong>{imp.affectedPharmacies.length}</strong></span>
                        <span>Sold: <strong>{imp.soldUnits}</strong></span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Traceability Detail */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {!activeRecall || !activeImpact ? (
            <div className="p-10 text-center text-xs text-slate-500">
              <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              Select a recall notice to inspect quarantined warehouse stock and affected pharmacies.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              <div className="p-4 sm:p-5 bg-slate-50/70 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-bold text-slate-900">{activeRecall.recallNumber}</span>
                      <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${SEVERITY_BADGE[activeRecall.severity]}`}>
                        {SEVERITY_LABEL[activeRecall.severity]}
                      </span>
                      <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${STATUS_BADGE[activeRecall.status]}`}>
                        {activeRecall.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1">
                      {activeRecall.prodName} ({activeRecall.prodCode}) — Batch <span className="font-mono text-rose-700">{activeRecall.batchCode}</span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {activeRecall.company} · Date: {activeRecall.recallDate}
                      {activeRecall.authorityRef ? ` · Ref: ${activeRecall.authorityRef}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                    <button
                      type="button"
                      onClick={handleExportTraceCsv}
                      disabled={activeImpact.affectedPharmacies.length === 0}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-100"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                    {canManage && activeRecall.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => {
                          setResolveTarget(activeRecall);
                          setResolveStatus('returned_to_company');
                          setResolutionNote('');
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        Resolve / Returned
                      </button>
                    )}
                    {role === 'admin' && (
                      <button
                        type="button"
                        onClick={() =>
                          void deleteBatchRecall(actor, activeRecall)
                            .then(async () => {
                              setSelectedRecallId(null);
                              await onReload();
                            })
                            .catch((e) => setErrBanner(e instanceof Error ? e.message : 'Delete failed'))
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        title="Delete recall"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-xs text-slate-800 bg-white border border-slate-200 rounded-lg px-3 py-2">
                  <strong>Reason:</strong> {activeRecall.reason}
                  {activeRecall.resolutionNote && (
                    <div className="mt-1 text-emerald-800">
                      <strong>Resolution ({activeRecall.resolvedDate}):</strong> {activeRecall.resolutionNote} — {activeRecall.resolvedByName}
                    </div>
                  )}
                </div>
              </div>

              {/* Warehouse Stock Hold */}
              <div className="p-4">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    1. Quarantined Warehouse Stock ({activeImpact.warehouseUnits} units · {formatMoney(activeImpact.warehouseValue, currency)})
                  </h4>
                </div>
                {activeImpact.warehouseBatches.length === 0 ? (
                  <div className="text-xs text-slate-500">Zero remaining units found in current warehouse batches for this batch code.</div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-amber-50 border-b border-amber-200 text-[10px] font-semibold text-amber-900">
                        <tr>
                          <th className="px-3 py-2 text-left">Batch</th>
                          <th className="px-3 py-2 text-left">Expiry</th>
                          <th className="px-3 py-2 text-right">Units</th>
                          <th className="px-3 py-2 text-right">Bonus</th>
                          <th className="px-3 py-2 text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeImpact.warehouseBatches.map((wb) => (
                          <tr key={wb.batchId}>
                            <td className="px-3 py-2 font-mono font-bold text-rose-700">{wb.batchCode}</td>
                            <td className="px-3 py-2 font-mono">{wb.expiryDate || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold">{wb.closingUnits}</td>
                            <td className="px-3 py-2 text-right font-mono">{wb.closingBonus}</td>
                            <td className="px-3 py-2 text-right font-mono">{formatMoney(wb.stockValue, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Affected Pharmacies */}
              <div className="p-4">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide mb-2">
                  2. Affected Pharmacies Supplied ({activeImpact.affectedPharmacies.length} parties · {activeImpact.soldUnits} units)
                </h4>
                {activeImpact.affectedPharmacies.length === 0 ? (
                  <div className="text-xs text-slate-500">No distribution sales records matched this product + batch code.</div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-left">Pharmacy / Contact</th>
                          <th className="px-3 py-2 text-left">Invoices &amp; Date</th>
                          <th className="px-3 py-2 text-right">Units (+Bon)</th>
                          <th className="px-3 py-2 text-right">Value</th>
                          <th className="px-3 py-2 text-right print:hidden">Notice</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeImpact.affectedPharmacies.map((p) => (
                          <tr key={p.custCode || p.custName} className="hover:bg-slate-50">
                            <td className="px-3 py-2">
                              <div className="font-semibold text-slate-900">{p.custName}</div>
                              <div className="text-[10px] text-slate-500">{p.phone || p.address || p.custCode}</div>
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-mono text-[11px] text-slate-800">{p.invoiceNos.join(', ') || '—'}</div>
                              <div className="font-mono text-[10px] text-slate-500">Last: {p.lastDate || '—'}</div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold whitespace-nowrap">
                              {p.totalUnits} {p.totalBonus > 0 ? `(+${p.totalBonus})` : ''}
                            </td>
                            <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                              {formatMoney(p.totalValue, currency)}
                            </td>
                            <td className="px-3 py-2 text-right print:hidden">
                              <button
                                type="button"
                                onClick={() => void handleCopyWhatsApp(buildRecallWhatsAppNotice(activeRecall, p), p.custName)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100"
                              >
                                <Copy className="w-3 h-3" />
                                Copy WhatsApp
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create Recall Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Log Batch Recall / Quarantine Hold</h3>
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
                  <label className="block font-semibold text-slate-700 mb-1">Recall Date</label>
                  <input type="date" required value={recallDate} onChange={(e) => setRecallDate(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Severity</label>
                  <select value={severity} onChange={(e) => setSeverity(e.target.value as BatchRecallSeverity)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="critical_drap">DRAP Critical Recall</option>
                    <option value="company_recall">Company Recall</option>
                    <option value="quality_hold">Quality Hold / Quarantine</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Company</label>
                  <select value={company} onChange={(e) => setCompany(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    {(companies.length ? companies : ['GENERAL']).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">DRAP / Company Ref #</label>
                  <input value={authorityRef} onChange={(e) => setAuthorityRef(e.target.value)} placeholder="e.g. DRAP/2026/104" className="w-full px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>

              {products.length > 0 ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Product</label>
                  <select value={prodId} onChange={(e) => setProdId(e.target.value)} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <input value={manualProdCode} onChange={(e) => setManualProdCode(e.target.value)} placeholder="Item Code" required className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono" />
                  <input value={manualProdName} onChange={(e) => setManualProdName(e.target.value)} placeholder="Item Name" required className="px-2.5 py-2 border border-slate-300 rounded-lg" />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Batch Code to Quarantine &amp; Block</label>
                <input
                  list="recall-batch-list"
                  required
                  value={batchCode}
                  onChange={(e) => setBatchCode(e.target.value)}
                  placeholder="Enter exact batch code"
                  className="w-full px-2.5 py-2 border border-rose-300 rounded-lg font-mono font-bold uppercase"
                />
                <datalist id="recall-batch-list">
                  {batchSuggestions.map((b) => (
                    <option key={b.id} value={b.batchCode} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reason for Recall / Hold</label>
                <textarea
                  required
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="DRAP alert, packaging defect, temperature excursion, company notice..."
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-rose-700 text-white rounded-lg font-semibold hover:bg-rose-800 disabled:opacity-60">
                  {saving ? 'Activating...' : 'Quarantine & Block Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Resolve Modal */}
      {resolveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Close Recall — {resolveTarget.recallNumber}</h3>
              <button type="button" onClick={() => setResolveTarget(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <form onSubmit={handleResolveSubmit} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Closure Status</label>
                <select value={resolveStatus} onChange={(e) => setResolveStatus(e.target.value as 'returned_to_company' | 'resolved')} className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white">
                  <option value="returned_to_company">Returned to Company / Destroyed</option>
                  <option value="resolved">Cleared / Resolved (Unblock Batch)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Resolution Note / Credit Ref</label>
                <input
                  required
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="e.g. Sent back via PRN-2026-102 / Witness signed"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setResolveTarget(null)} className="px-3 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700">Cancel</button>
                <button type="submit" disabled={resolving} className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-semibold disabled:opacity-60">
                  {resolving ? 'Saving...' : 'Update Status'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
