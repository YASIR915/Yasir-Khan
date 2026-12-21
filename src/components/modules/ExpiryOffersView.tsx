import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Download,
  FileText,
  Mail,
  MessageCircle,
  Package,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DistributionSale,
  Product,
  SalesOffer,
  SalesOfferStatus,
  SalesRep,
  SalesmanDocument,
  StockBatch,
  UserRole,
} from '../../types/erp';
import {
  OFFER_STATUS_LABELS,
  findApplicableOffers,
  formatOfferCapsSummary,
  formatOfferRuleSummary,
  getEffectiveUsedQty,
  getOfferCustomerLabels,
  getOfferProductLabels,
  getOfferScope,
  isOfferActiveOnDate,
  matchStockBatchesToOffers,
} from '../../lib/salesOffersEngine';
import {
  deleteSalesOffer,
  recordSalesOfferUsage,
  reviewSalesOffer,
  updateSalesOfferStatus,
} from '../../lib/salesOffersService';
import type { ActorContext } from '../../lib/erpService';
import {
  createReportPdfFile,
  exportReportToExcel,
  exportReportToPdf,
} from '../../lib/importExport';
import { formatMoney, rbac } from '../../lib/rbac';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { SalesOfferFormModal, buildOfferCustomerOptions } from './SalesOfferFormModal';

interface ExpiryOffersViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  distributionSales?: DistributionSale[];
  products: Product[];
  stockBatches: StockBatch[];
  salesReps?: SalesRep[];
  salesmen?: SalesmanDocument[];
  offers: SalesOffer[];
  onReload: () => Promise<void>;
}

type ExpiryTab = 'offers' | 'stock' | 'checker';

const STATUS_BADGE: Record<SalesOfferStatus, string> = {
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-rose-100 text-rose-800',
  expired: 'bg-slate-200 text-slate-600',
};

export function ExpiryOffersView({
  role,
  actor,
  companyName,
  currency,
  companies,
  customers,
  distributionSales = [],
  products,
  stockBatches,
  salesReps = [],
  salesmen = [],
  offers,
  onReload,
}: ExpiryOffersViewProps) {
  const canApprove = rbac.isManagerOrAdmin(role);
  const canDelete = rbac.canDeleteRecord(role);
  const { openWhatsAppPdf } = useWhatsAppShare();
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [tab, setTab] = useState<ExpiryTab>('offers');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Filters
  const [offerSearch, setOfferSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [stockSearch, setStockSearch] = useState('');
  const [stockExpiryFilter, setStockExpiryFilter] = useState('ALL');
  const [eligibleOnly, setEligibleOnly] = useState(false);

  // Review / Usage modals
  const [reviewTarget, setReviewTarget] = useState<{
    offer: SalesOffer;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [usageTarget, setUsageTarget] = useState<{ offer: SalesOffer; qty: string } | null>(null);
  const [loggingUsage, setLoggingUsage] = useState(false);

  // Batch Checker state
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [checkCompany, setCheckCompany] = useState(companies[0] || 'ALL');
  const [checkCustomerKey, setCheckCustomerKey] = useState('');
  const [checkProdCode, setCheckProdCode] = useState('');
  const [checkExpiry, setCheckExpiry] = useState('');
  const [checkBatchCode, setCheckBatchCode] = useState('');
  const [checkQty, setCheckQty] = useState('120');
  const [checkPrice, setCheckPrice] = useState('');

  const expiryOffers = useMemo(
    () => offers.filter((o) => getOfferScope(o) === 'expiry_batch'),
    [offers]
  );

  const stockMatchResults = useMemo(
    () => matchStockBatchesToOffers(stockBatches, expiryOffers, todayIso),
    [stockBatches, expiryOffers, todayIso]
  );

  const eligibleBatches = useMemo(
    () => stockMatchResults.filter((r) => r.isEligible),
    [stockMatchResults]
  );

  const eligibleUnitsTotal = useMemo(
    () => eligibleBatches.reduce((sum, r) => sum + (Number(r.batch.closingUnits) || 0), 0),
    [eligibleBatches]
  );

  const activeExpiryCount = useMemo(
    () => expiryOffers.filter((o) => isOfferActiveOnDate(o, todayIso)).length,
    [expiryOffers, todayIso]
  );
  const pendingExpiryCount = useMemo(
    () => expiryOffers.filter((o) => o.status === 'pending').length,
    [expiryOffers]
  );

  const uniqueStockExpiries = useMemo(() => {
    const set = new Set<string>();
    for (const r of stockMatchResults) {
      if (r.normalizedExpiry) set.add(r.normalizedExpiry);
    }
    return Array.from(set).sort((a, b) => {
      const [am, ay] = a.split('-').map(Number);
      const [bm, by] = b.split('-').map(Number);
      return ay !== by ? ay - by : am - bm;
    });
  }, [stockMatchResults]);

  const filteredOffers = useMemo(() => {
    const q = offerSearch.trim().toLowerCase();
    return expiryOffers.filter((o) => {
      if (companyFilter !== 'ALL' && (o.company || '').toUpperCase() !== companyFilter) return false;
      if (!q) return true;
      const hay = `${o.offerNumber} ${o.title} ${o.company} ${o.companyMailRef || ''} ${(o.targetExpiries || []).join(' ')} ${(o.targetBatches || []).join(' ')} ${getOfferCustomerLabels(o).join(' ')} ${getOfferProductLabels(o).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [expiryOffers, offerSearch, companyFilter]);

  const filteredStockRows = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return stockMatchResults.filter((r) => {
      if (eligibleOnly && !r.isEligible) return false;
      if (companyFilter !== 'ALL' && (r.batch.company || '').toUpperCase() !== companyFilter) return false;
      if (stockExpiryFilter !== 'ALL' && r.normalizedExpiry !== stockExpiryFilter) return false;
      if (!q) return true;
      const hay = `${r.batch.prodCode} ${r.batch.prodName || ''} ${r.batch.batchCode} ${r.batch.expiryDate || ''} ${r.normalizedExpiry} ${r.batch.company || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [stockMatchResults, eligibleOnly, companyFilter, stockExpiryFilter, stockSearch]);

  const customerOptions = useMemo(
    () => buildOfferCustomerOptions(customers, distributionSales),
    [customers, distributionSales]
  );

  const checkerMatches = useMemo(() => {
    const cust = customerOptions.find((c) => c.key === checkCustomerKey);
    const qty = Math.max(0, Number(checkQty) || 0);
    const unitPrice = Math.max(0, Number(checkPrice) || 0);
    return {
      qty,
      unitPrice,
      matches: findApplicableOffers(expiryOffers, {
        asOfDate: todayIso,
        company: checkCompany === 'ALL' ? '' : checkCompany,
        customerId: cust?.id || undefined,
        customerName: cust?.name || undefined,
        productCode: checkProdCode || undefined,
        expiryDate: checkExpiry || undefined,
        batchCode: checkBatchCode || undefined,
        qty,
        unitPrice,
        scopeFilter: 'expiry_batch',
        includeExhausted: true,
      }),
    };
  }, [
    expiryOffers,
    todayIso,
    checkCompany,
    checkCustomerKey,
    checkProdCode,
    checkExpiry,
    checkBatchCode,
    checkQty,
    checkPrice,
    customerOptions,
  ]);

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setReviewing(true);
    setFeedback(null);
    try {
      await reviewSalesOffer(actor, reviewTarget.offer, reviewTarget.decision, decisionNote);
      setFeedback({
        kind: 'success',
        text: `${reviewTarget.offer.offerNumber} ${reviewTarget.decision === 'approved' ? 'approved' : 'rejected'}.`,
      });
      setReviewTarget(null);
      setDecisionNote('');
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Review failed.' });
    } finally {
      setReviewing(false);
    }
  };

  const handleLogUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usageTarget) return;
    const qty = Math.max(1, Math.floor(Number(usageTarget.qty) || 0));
    setLoggingUsage(true);
    setFeedback(null);
    try {
      await recordSalesOfferUsage(actor, usageTarget.offer, qty, todayIso);
      setFeedback({
        kind: 'success',
        text: `Logged ${qty} pack(s) on ${usageTarget.offer.offerNumber}.`,
      });
      setUsageTarget(null);
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to log qty.' });
    } finally {
      setLoggingUsage(false);
    }
  };

  const handleExportStock = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Company',
      'SKU',
      'Product',
      'Batch',
      'Expiry',
      'In Stock Qty',
      'Offer Eligibility',
      'Matching Offer(s)',
    ];
    const rows = filteredStockRows.map((r) => [
      r.batch.company || '—',
      r.batch.prodCode,
      r.batch.prodName || '—',
      r.batch.batchCode,
      r.normalizedExpiry || r.batch.expiryDate || '—',
      r.batch.closingUnits,
      r.isEligible ? 'OFFER ELIGIBLE' : 'REGULAR TP',
      r.matchedOffers.map((o) => `${o.offerNumber} (${formatOfferRuleSummary(o)})`).join(' | ') || '—',
    ]);
    const file = `expiry_batch_stock_offers_${todayIso}`;
    const title = 'Expiry & Batch Stock Offer Eligibility';
    const subtitle = `Eligible Batches: ${eligibleBatches.length} · Eligible Units: ${eligibleUnitsTotal.toLocaleString()}`;
    if (kind === 'excel') exportReportToExcel(file, 'Eligible Stock', headers, rows);
    else if (kind === 'pdf') exportReportToPdf(file, companyName, title, subtitle, headers, rows);
    else {
      openWhatsAppPdf({
        title,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, title, subtitle, headers, rows),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-amber-200 rounded-xl px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              Expiry &amp; Batch Stock Offers (Company Mail Rules)
            </h2>
            <p className="text-xs text-slate-500">
              Apply bonus or discount strictly on selected expiry months (e.g. 04-2027, 05-2027) or batch codes — all other stock bills at regular TP
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Expiry / Batch Offer</span>
        </button>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-emerald-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-700">
            <span>Active Expiry Offers</span>
            <CheckCircle2 className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {activeExpiryCount}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Running company mail schemes</div>
        </div>

        <div className="bg-white border border-amber-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>Eligible Stock Batches</span>
            <Package className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {eligibleBatches.length}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            Out of {stockMatchResults.length} in-stock batch(es)
          </div>
        </div>

        <div className="bg-white border border-blue-200 rounded-xl p-5">
          <div className="text-xs font-medium text-blue-700">Eligible Units In Stock</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {eligibleUnitsTotal.toLocaleString()}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Matching targeted expiry months</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Pending Approval</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {pendingExpiryCount}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Awaiting Manager / Admin sign-off</div>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg text-sm border flex items-center justify-between gap-2 ${
            feedback.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {([
              ['offers', `Expiry Offers (${expiryOffers.length})`],
              ['stock', `Matching Stock Batches (${eligibleBatches.length})`],
              ['checker', 'Batch Split Checker'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  tab === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'stock' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportStock('excel')}
                disabled={filteredStockRows.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => handleExportStock('pdf')}
                disabled={filteredStockRows.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => handleExportStock('whatsapp')}
                disabled={filteredStockRows.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp PDF
              </button>
            </div>
          )}
        </div>

        {/* Tab 1: Expiry / Batch Offers List */}
        {tab === 'offers' && (
          <>
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={offerSearch}
                  onChange={(e) => setOfferSearch(e.target.value)}
                  placeholder="Search expiry (04-2027), batch, mail ref, item, customer..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={companyFilter}
                onChange={(e) => setCompanyFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Companies</option>
                {companies.map((c) => (
                  <option key={c} value={c.toUpperCase()}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {filteredOffers.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <CalendarClock className="w-8 h-8 text-amber-500 mx-auto" />
                <div className="text-sm font-semibold text-slate-800">No expiry / batch offers yet</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  When a Company emails a bonus/discount strictly for specific expiry stock (like 04-2027 or 05-2027), create an Expiry / Batch Offer here to track eligible batches and caps.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredOffers.map((offer) => {
                  const custs = getOfferCustomerLabels(offer);
                  const prods = getOfferProductLabels(offer);
                  const used = getEffectiveUsedQty(offer, todayIso);
                  const matchingCount = stockMatchResults.filter((r) =>
                    r.matchedOffers.some((m) => m.id === offer.id)
                  ).length;
                  const matchingUnits = stockMatchResults
                    .filter((r) => r.matchedOffers.some((m) => m.id === offer.id))
                    .reduce((s, r) => s + (Number(r.batch.closingUnits) || 0), 0);

                  return (
                    <div
                      key={offer.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 hover:bg-slate-50"
                    >
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {offer.offerNumber}
                          </span>
                          <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                            {offer.company}
                          </span>
                          <span className={`px-2 py-0.5 text-[10px] font-semibold rounded ${STATUS_BADGE[offer.status]}`}>
                            {OFFER_STATUS_LABELS[offer.status]}
                          </span>
                          {offer.companyMailRef && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                              <Mail className="w-3 h-3" />
                              {offer.companyMailRef}
                            </span>
                          )}
                        </div>

                        <div className="text-sm font-semibold text-slate-900">{offer.title}</div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-medium text-slate-500">Eligible Expiries:</span>
                          {(offer.targetExpiries || []).length > 0 ? (
                            offer.targetExpiries!.map((exp) => (
                              <span
                                key={exp}
                                className="px-2 py-0.5 text-xs font-mono font-bold bg-amber-600 text-white rounded"
                              >
                                {exp}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-400">Any Expiry</span>
                          )}
                          {(offer.targetBatches || []).map((bc) => (
                            <span
                              key={bc}
                              className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-800 text-white rounded"
                            >
                              Batch: {bc}
                            </span>
                          ))}
                        </div>

                        <div className="text-xs font-mono font-semibold text-emerald-700">
                          {formatOfferRuleSummary(offer)}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                          <span>
                            Customers: <strong>{custs.length === 0 ? 'All Customers' : custs.join(', ')}</strong>
                          </span>
                          <span>
                            Items: <strong>{prods.length === 0 ? 'All Items' : prods.join(', ')}</strong>
                          </span>
                          <span>
                            Valid: <strong className="font-mono">{offer.validFrom}</strong> to{' '}
                            <strong className="font-mono">{offer.validTo || 'Open'}</strong>
                          </span>
                          <span className="text-blue-700 font-semibold">
                            In Stock Match: {matchingCount} batch(es) ({matchingUnits.toLocaleString()} pcs)
                          </span>
                        </div>

                        {formatOfferCapsSummary(offer) && (
                          <div className="inline-flex flex-wrap gap-3 text-[11px] font-mono bg-blue-50 border border-blue-200 text-blue-900 rounded px-2.5 py-1">
                            {offer.maxQtyPerDay ? <span>Day: {used.usedToday}/{offer.maxQtyPerDay}</span> : null}
                            {offer.maxQtyPerMonth ? <span>Month: {used.usedThisMonth}/{offer.maxQtyPerMonth}</span> : null}
                            {offer.maxQtyTotal ? <span>Total: {used.usedTotal}/{offer.maxQtyTotal}</span> : null}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {canApprove && offer.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => setUsageTarget({ offer, qty: '10' })}
                            className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                          >
                            Log Qty
                          </button>
                        )}
                        {canApprove && offer.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTarget({ offer, decision: 'approved' });
                                setDecisionNote('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTarget({ offer, decision: 'rejected' });
                                setDecisionNote('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                        {canApprove && offer.status === 'approved' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await updateSalesOfferStatus(actor, offer, 'expired');
                              setFeedback({ kind: 'success', text: `${offer.offerNumber} marked Expired.` });
                              await onReload();
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                          >
                            Expire
                          </button>
                        )}
                        {canApprove && (offer.status === 'expired' || offer.status === 'rejected') && (
                          <button
                            type="button"
                            onClick={async () => {
                              await updateSalesOfferStatus(actor, offer, 'pending');
                              setFeedback({ kind: 'success', text: `${offer.offerNumber} reopened to Pending.` });
                              await onReload();
                            }}
                            title="Reopen"
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        {canDelete &&
                          (confirmDeleteId === offer.id ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteSalesOffer(actor, offer);
                                setConfirmDeleteId(null);
                                setFeedback({ kind: 'success', text: `Deleted ${offer.offerNumber}.` });
                                await onReload();
                              }}
                              className="px-2 py-1 text-xs font-semibold bg-rose-600 text-white rounded-lg"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(offer.id)}
                              title="Delete"
                              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Tab 2: Live Matching Stock Batches */}
        {tab === 'stock' && (
          <>
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Search SKU, item, batch, expiry..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={companyFilter}
                onChange={(e) => setCompanyFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Companies</option>
                {companies.map((c) => (
                  <option key={c} value={c.toUpperCase()}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={stockExpiryFilter}
                onChange={(e) => setStockExpiryFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono"
              >
                <option value="ALL">All Expiries</option>
                {uniqueStockExpiries.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={eligibleOnly}
                  onChange={(e) => setEligibleOnly(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Eligible Only</span>
              </label>
            </div>

            {filteredStockRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No in-stock batches match the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Company</th>
                      <th className="py-2.5 px-3 font-medium">Item (SKU)</th>
                      <th className="py-2.5 px-3 font-medium">Batch</th>
                      <th className="py-2.5 px-3 font-medium">Expiry</th>
                      <th className="py-2.5 px-3 font-medium text-right">Stock Qty</th>
                      <th className="py-2.5 px-3 font-medium">Eligibility</th>
                      <th className="py-2.5 px-3 font-medium">Active Expiry Offer(s)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredStockRows.map((r) => (
                      <tr
                        key={r.batch.id}
                        className={r.isEligible ? 'bg-amber-50/40 hover:bg-amber-50' : 'hover:bg-slate-50'}
                      >
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-700">
                          {r.batch.company || '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{r.batch.prodName || r.batch.prodCode}</div>
                          <div className="font-mono text-[10px] text-slate-500">{r.batch.prodCode}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-medium text-slate-800">
                          {r.batch.batchCode}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded ${
                              r.isEligible
                                ? 'bg-amber-600 text-white'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {r.normalizedExpiry || r.batch.expiryDate || '—'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900">
                          {r.batch.closingUnits.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {r.isEligible ? (
                            <span className="inline-flex px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded">
                              OFFER ELIGIBLE
                            </span>
                          ) : (
                            <span className="inline-flex px-2 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-600 rounded">
                              REGULAR TP
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {r.matchedOffers.length === 0 ? (
                            <span className="text-slate-400">No active expiry offer</span>
                          ) : (
                            <div className="space-y-1">
                              {r.matchedOffers.map((o) => (
                                <div key={o.id} className="text-[11px]">
                                  <span className="font-mono font-bold text-slate-900">{o.offerNumber}</span>{' '}
                                  <span className="font-mono text-emerald-700 font-semibold">
                                    {formatOfferRuleSummary(o)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* Tab 3: Batch Split Checker */}
        {tab === 'checker' && (
          <div className="p-5 space-y-5">
            <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-xs text-amber-950">
              <Sparkles className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Pick a live stock batch or enter an expiry like <strong>04-2027</strong> / <strong>05-2027</strong> to check whether bonus or discount applies and see the exact <strong>Offer Qty vs Full TP Qty</strong> split.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Quick Pick Live Stock Batch (Optional)
                </label>
                <select
                  value={selectedBatchId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedBatchId(id);
                    const found = stockMatchResults.find((r) => r.batch.id === id);
                    if (found) {
                      setCheckCompany(found.batch.company || 'ALL');
                      setCheckProdCode(found.batch.prodCode || '');
                      setCheckExpiry(found.normalizedExpiry || found.batch.expiryDate || '');
                      setCheckBatchCode(found.batch.batchCode || '');
                      setCheckPrice(String(found.batch.tp || found.batch.batchPrice || ''));
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Select batch or enter manually below —</option>
                  {stockMatchResults.slice(0, 120).map((r) => (
                    <option key={r.batch.id} value={r.batch.id}>
                      [{r.batch.company || 'NA'}] {r.batch.prodCode} · Batch {r.batch.batchCode} · Exp{' '}
                      {r.normalizedExpiry || r.batch.expiryDate || '—'} ({r.batch.closingUnits} pcs)
                      {r.isEligible ? ' ★ OFFER' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
                <select
                  value={checkCompany}
                  onChange={(e) => setCheckCompany(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="ALL">All Companies</option>
                  {companies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer</label>
                <select
                  value={checkCustomerKey}
                  onChange={(e) => setCheckCustomerKey(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Any Customer —</option>
                  {customerOptions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expiry (MM-YYYY)</label>
                <input
                  type="text"
                  value={checkExpiry}
                  onChange={(e) => setCheckExpiry(e.target.value)}
                  placeholder="04-2027"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Batch Code</label>
                <input
                  type="text"
                  value={checkBatchCode}
                  onChange={(e) => setCheckBatchCode(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Order Qty</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={checkQty}
                  onChange={(e) => setCheckQty(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  TP Price ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={checkPrice}
                  onChange={(e) => setCheckPrice(e.target.value)}
                  placeholder="e.g. 250"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {checkerMatches.matches.length === 0 ? (
              <div className="p-8 text-center border border-dashed border-slate-300 rounded-xl text-xs text-slate-500">
                No active expiry/batch offer matches this stock expiry or batch. Full order bills at regular TP.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Offer</th>
                      <th className="py-2.5 px-3 font-medium">On Offer Qty</th>
                      <th className="py-2.5 px-3 font-medium">Regular TP Qty</th>
                      <th className="py-2.5 px-3 font-medium text-right">Bonus</th>
                      <th className="py-2.5 px-3 font-medium text-right">Discount</th>
                      <th className="py-2.5 px-3 font-medium text-right">Net Total</th>
                      {canApprove && <th className="py-2.5 px-3 font-medium text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {checkerMatches.matches.map((m) => {
                      const s = m.capSplit;
                      return (
                        <tr key={m.offer.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-bold text-slate-900">
                              {m.offer.offerNumber} · {m.offer.title}
                            </div>
                            <div className="font-mono text-[10px] text-emerald-700">
                              {formatOfferRuleSummary(m.offer)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-emerald-700">
                            {s.eligibleQty} pcs
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-amber-800">
                            {s.fullRateQty} pcs @ TP
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold">
                            {s.bonusQty > 0 ? `+${s.bonusQty}` : '0'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                            {formatMoney(s.discountAmount, currency)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">
                            {checkerMatches.unitPrice > 0 ? formatMoney(s.netOrderTotal, currency) : '—'}
                          </td>
                          {canApprove && (
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                disabled={s.eligibleQty <= 0}
                                onClick={() =>
                                  setUsageTarget({ offer: m.offer, qty: String(s.eligibleQty) })
                                }
                                className="px-2.5 py-1 text-[10px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded"
                              >
                                Log Used
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {createOpen && (
        <SalesOfferFormModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          defaultScope="expiry_batch"
          canApprove={canApprove}
          actor={actor}
          currency={currency}
          companies={companies}
          customers={customers}
          distributionSales={distributionSales}
          products={products}
          stockBatches={stockBatches}
          salesReps={salesReps}
          salesmen={salesmen}
          onSaved={async (created) => {
            setFeedback({
              kind: 'success',
              text: `${created.offerNumber} saved (${OFFER_STATUS_LABELS[created.status]}): ${created.title}.`,
            });
            setTab('offers');
            await onReload();
          }}
        />
      )}

      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReview}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {reviewTarget.decision === 'approved' ? 'Approve' : 'Reject'} ·{' '}
                <span className="font-mono">{reviewTarget.offer.offerNumber}</span>
              </h3>
              <button type="button" onClick={() => setReviewTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="text-xs font-semibold text-slate-800">{reviewTarget.offer.title}</div>
              <textarea
                rows={3}
                maxLength={300}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Decision note (optional)"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg resize-none"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reviewing}
                className={`px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg ${
                  reviewTarget.decision === 'approved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {reviewing ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}

      {usageTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleLogUsage}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-sm shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Log Used Qty · <span className="font-mono">{usageTarget.offer.offerNumber}</span>
              </h3>
              <button type="button" onClick={() => setUsageTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <input
                type="number"
                min="1"
                step="1"
                required
                value={usageTarget.qty}
                onChange={(e) => setUsageTarget({ ...usageTarget, qty: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono font-semibold bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUsageTarget(null)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loggingUsage}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                {loggingUsage ? 'Updating...' : 'Confirm & Deduct'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
