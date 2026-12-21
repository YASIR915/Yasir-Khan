import React, { useMemo, useState } from 'react';
import {
  BadgePercent,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  MessageCircle,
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
  SalesOfferType,
  SalesRep,
  SalesmanDocument,
  StockBatch,
  UserRole,
} from '../../types/erp';
import {
  OFFER_STATUS_LABELS,
  OFFER_TYPE_LABELS,
  findApplicableOffers,
  formatOfferCapsSummary,
  formatOfferRuleSummary,
  getEffectiveUsedQty,
  getOfferCustomerLabels,
  getOfferProductLabels,
  getOfferScope,
  isOfferActiveOnDate,
  isOfferExpiringSoon,
  summarizeSalesOffers,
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

interface SalesOffersViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  distributionSales?: DistributionSale[];
  products: Product[];
  stockBatches?: StockBatch[];
  salesReps?: SalesRep[];
  salesmen?: SalesmanDocument[];
  offers: SalesOffer[];
  onReload: () => Promise<void>;
  onOpenExpiryOffers?: () => void;
}

type OffersTab = 'queue' | 'all' | 'checker';

const OFFER_TYPE_BADGE: Record<SalesOfferType, string> = {
  trade_offer: 'bg-blue-50 text-blue-700 border-blue-200',
  discount_approval: 'bg-amber-50 text-amber-800 border-amber-200',
  bonus_approval: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  special_rate: 'bg-indigo-50 text-indigo-700 border-indigo-200',
};

const OFFER_STATUS_BADGE: Record<SalesOfferStatus, string> = {
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-rose-100 text-rose-800',
  expired: 'bg-slate-200 text-slate-600',
};

export function SalesOffersView({
  role,
  actor,
  companyName,
  currency,
  companies,
  customers,
  distributionSales = [],
  products,
  stockBatches = [],
  salesReps = [],
  salesmen = [],
  offers,
  onReload,
  onOpenExpiryOffers,
}: SalesOffersViewProps) {
  const canApprove = rbac.isManagerOrAdmin(role);
  const canDelete = rbac.canDeleteRecord(role);
  const { openWhatsAppPdf } = useWhatsAppShare();
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [tab, setTab] = useState<OffersTab>('queue');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SalesOfferStatus>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | SalesOfferType>('ALL');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);

  // Review Modal
  const [reviewTarget, setReviewTarget] = useState<{
    offer: SalesOffer;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [reviewing, setReviewing] = useState(false);

  // Log Usage Modal
  const [usageTarget, setUsageTarget] = useState<{ offer: SalesOffer; qty: string } | null>(null);
  const [loggingUsage, setLoggingUsage] = useState(false);

  // Active Offer Checker State
  const [checkCompany, setCheckCompany] = useState(companies[0] || 'ALL');
  const [checkCustomerKey, setCheckCustomerKey] = useState('');
  const [checkProductId, setCheckProductId] = useState('');
  const [checkExpiry, setCheckExpiry] = useState('');
  const [checkBatch, setCheckBatch] = useState('');
  const [checkQty, setCheckQty] = useState('120');
  const [checkUnitPrice, setCheckUnitPrice] = useState('');

  const summary = useMemo(() => summarizeSalesOffers(offers, todayIso), [offers, todayIso]);

  const customerOptions = useMemo(
    () => buildOfferCustomerOptions(customers, distributionSales),
    [customers, distributionSales]
  );

  const sortedProducts = useMemo(
    () => [...products].sort((a, b) => a.name.localeCompare(b.name)),
    [products]
  );

  const pendingOffers = useMemo(() => offers.filter((o) => o.status === 'pending'), [offers]);

  const filteredOffers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return offers.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && o.offerType !== typeFilter) return false;
      if (companyFilter !== 'ALL' && (o.company || '').toUpperCase() !== companyFilter) return false;
      if (q) {
        const custText = getOfferCustomerLabels(o).join(' ');
        const prodText = getOfferProductLabels(o).join(' ');
        const expText = (o.targetExpiries || []).join(' ');
        const hay = `${o.offerNumber} ${o.title} ${o.company} ${custText} ${prodText} ${expText} ${o.salesmanName || ''} ${o.remarks || ''} ${o.createdByName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [offers, searchTerm, statusFilter, typeFilter, companyFilter]);

  const checkerMatches = useMemo(() => {
    const cust = customerOptions.find((c) => c.key === checkCustomerKey);
    const prod = products.find((p) => p.id === checkProductId);
    const qty = Math.max(0, Number(checkQty) || 0);
    const unitPrice =
      checkUnitPrice.trim() !== ''
        ? Math.max(0, Number(checkUnitPrice) || 0)
        : prod?.unitPrice || 0;
    return {
      qty,
      unitPrice,
      matches: findApplicableOffers(offers, {
        asOfDate: todayIso,
        company: checkCompany === 'ALL' ? '' : checkCompany,
        customerId: cust?.id || undefined,
        customerName: cust?.name || undefined,
        productId: prod?.id || undefined,
        productCode: prod?.sku || undefined,
        expiryDate: checkExpiry || undefined,
        batchCode: checkBatch || undefined,
        qty,
        unitPrice,
        includeExhausted: true,
      }),
    };
  }, [
    offers,
    todayIso,
    checkCompany,
    checkCustomerKey,
    checkProductId,
    checkExpiry,
    checkBatch,
    checkQty,
    checkUnitPrice,
    customerOptions,
    products,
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
        text: `${reviewTarget.offer.offerNumber} ${
          reviewTarget.decision === 'approved' ? 'approved' : 'rejected'
        } successfully.`,
      });
      setReviewTarget(null);
      setDecisionNote('');
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Review action failed.',
      });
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
        text: `Logged ${qty} pack(s) used on ${usageTarget.offer.offerNumber}. Day/Month/Total caps updated.`,
      });
      setUsageTarget(null);
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to log offer usage.',
      });
    } finally {
      setLoggingUsage(false);
    }
  };

  const handleStatusChange = async (offer: SalesOffer, nextStatus: SalesOfferStatus) => {
    setFeedback(null);
    try {
      await updateSalesOfferStatus(actor, offer, nextStatus);
      setFeedback({
        kind: 'success',
        text: `${offer.offerNumber} marked as ${OFFER_STATUS_LABELS[nextStatus]}.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Status update failed.',
      });
    }
  };

  const handleDelete = async (offer: SalesOffer) => {
    setFeedback(null);
    try {
      await deleteSalesOffer(actor, offer);
      setConfirmDeleteId(null);
      setFeedback({ kind: 'success', text: `Deleted ${offer.offerNumber}.` });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Offer #',
      'Scope',
      'Type',
      'Title',
      'Company',
      'Customers',
      'Items',
      'Terms & Caps',
      'Expiry Targets',
      'Valid From',
      'Valid To',
      'Status',
    ];
    const rows = filteredOffers.map((o) => {
      const custs = getOfferCustomerLabels(o);
      const prods = getOfferProductLabels(o);
      return [
        o.offerNumber,
        getOfferScope(o) === 'expiry_batch' ? 'Expiry/Batch' : 'General',
        OFFER_TYPE_LABELS[o.offerType],
        o.title,
        o.company,
        custs.length > 0 ? custs.join(', ') : 'All Customers',
        prods.length > 0 ? prods.join(', ') : 'All Items',
        formatOfferRuleSummary(o),
        o.targetExpiries?.join(', ') || 'Any',
        o.validFrom,
        o.validTo || 'Open',
        OFFER_STATUS_LABELS[o.status],
      ];
    });
    const file = `sales_offers_approvals_${todayIso}`;
    const reportTitle = 'Sales Offers & Discount / Bonus Approvals';
    const subtitle = `Pending: ${summary.pendingCount} · Active Approved: ${summary.approvedActiveCount} · Expiring Soon: ${summary.expiringSoonCount}`;
    if (kind === 'excel') exportReportToExcel(file, 'Sales Offers', headers, rows);
    else if (kind === 'pdf') exportReportToPdf(file, companyName, reportTitle, subtitle, headers, rows);
    else {
      openWhatsAppPdf({
        title: reportTitle,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, reportTitle, subtitle, headers, rows),
      });
    }
  };

  const renderScopeCell = (offer: SalesOffer) => {
    const custs = getOfferCustomerLabels(offer);
    const prods = getOfferProductLabels(offer);
    return (
      <div className="space-y-1 text-[11px] max-w-[210px]">
        <div className="text-slate-700 font-medium" title={custs.join(', ')}>
          {custs.length === 0 ? (
            <span className="text-slate-500">All Customers</span>
          ) : custs.length === 1 ? (
            custs[0]
          ) : (
            <span>
              {custs[0]}{' '}
              <span className="px-1.5 py-0.2 bg-slate-100 border border-slate-200 rounded font-mono text-[10px] text-slate-600">
                +{custs.length - 1} more
              </span>
            </span>
          )}
        </div>
        <div className="text-slate-500" title={prods.join(', ')}>
          {prods.length === 0 ? (
            'All Items'
          ) : prods.length === 1 ? (
            prods[0]
          ) : (
            <span>
              {prods[0]}{' '}
              <span className="px-1.5 py-0.2 bg-emerald-50 border border-emerald-200 rounded font-mono text-[10px] text-emerald-700">
                +{prods.length - 1} more
              </span>
            </span>
          )}
        </div>
      </div>
    );
  };

  const renderCapUsage = (offer: SalesOffer) => {
    const capText = formatOfferCapsSummary(offer);
    if (!capText) return null;
    const used = getEffectiveUsedQty(offer, todayIso);
    return (
      <div className="mt-1 space-y-0.5 text-[10px] font-mono text-blue-800 bg-blue-50 border border-blue-200 rounded px-1.5 py-1">
        {offer.maxQtyPerDay ? (
          <div>
            Day: {used.usedToday} / {offer.maxQtyPerDay}
          </div>
        ) : null}
        {offer.maxQtyPerMonth ? (
          <div>
            Month: {used.usedThisMonth} / {offer.maxQtyPerMonth}
          </div>
        ) : null}
        {offer.maxQtyTotal ? (
          <div>
            Total: {used.usedTotal} / {offer.maxQtyTotal}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <BadgePercent className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              Sales Offers &amp; Discount / Bonus Approval
            </h2>
            <p className="text-xs text-slate-500">
              Multi-customer, multi-item schemes with Day / Month / Total Qty capping &amp; TP split calculation
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenExpiryOffers && (
            <button
              type="button"
              onClick={onOpenExpiryOffers}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg"
            >
              <CalendarClock className="w-4 h-4 text-amber-700" />
              <span>Expiry / Batch Offers</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            <Plus className="w-4 h-4" />
            <span>{canApprove ? 'New Offer / Approval' : 'Request Approval'}</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-amber-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>Pending Approval</span>
            <Clock className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {summary.pendingCount}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {summary.discountApprovalsPending} discount · {summary.bonusApprovalsPending} bonus
          </div>
        </div>

        <div className="bg-white border border-emerald-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-700">
            <span>Active Approved</span>
            <CheckCircle2 className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {summary.approvedActiveCount}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Valid for sales billing today</div>
        </div>

        <div className="bg-white border border-blue-200 rounded-xl p-5">
          <div className="text-xs font-medium text-blue-700">Expiring Soon (≤7 Days)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {summary.expiringSoonCount}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Review before end date</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Rejected / Expired</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.rejectedCount + summary.expiredCount}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {summary.rejectedCount} rejected · {summary.expiredCount} expired
          </div>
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
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-60 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Tabbed Workspace */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {([
              ['queue', `Approval Queue (${summary.pendingCount})`],
              ['all', `All Offers & Schemes (${offers.length})`],
              ['checker', 'Active Offer & Cap Checker'],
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

          {tab === 'all' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExport('excel')}
                disabled={filteredOffers.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={filteredOffers.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => handleExport('whatsapp')}
                disabled={filteredOffers.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp PDF
              </button>
            </div>
          )}
        </div>

        {/* Tab 1: Approval Queue */}
        {tab === 'queue' && (
          <div>
            {pendingOffers.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                <div className="text-sm font-semibold text-slate-800">Approval queue is clear</div>
                <p className="text-xs text-slate-500">
                  No pending discount, bonus, or trade offer requests awaiting review.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {pendingOffers.map((offer) => {
                  const custs = getOfferCustomerLabels(offer);
                  const prods = getOfferProductLabels(offer);
                  const isExp = getOfferScope(offer) === 'expiry_batch';
                  return (
                    <div
                      key={offer.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-slate-50"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {offer.offerNumber}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded border ${OFFER_TYPE_BADGE[offer.offerType]}`}
                          >
                            {OFFER_TYPE_LABELS[offer.offerType]}
                          </span>
                          {isExp && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-900 border border-amber-300">
                              <CalendarClock className="w-3 h-3" />
                              EXPIRY: {offer.targetExpiries?.join(', ') || 'BATCH'}
                            </span>
                          )}
                          <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                            {offer.company}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900">{offer.title}</div>
                        <div className="text-xs font-mono font-semibold text-emerald-700">
                          {formatOfferRuleSummary(offer)}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                          <span>
                            Customers:{' '}
                            <strong className="text-slate-700">
                              {custs.length === 0 ? 'All Customers' : custs.join(', ')}
                            </strong>
                          </span>
                          <span>
                            Items:{' '}
                            <strong className="text-slate-700">
                              {prods.length === 0 ? 'All Items' : prods.join(', ')}
                            </strong>
                          </span>
                          <span>
                            Valid: <strong className="font-mono text-slate-700">{offer.validFrom}</strong> to{' '}
                            <strong className="font-mono text-slate-700">{offer.validTo || 'Open'}</strong>
                          </span>
                          <span>
                            Requested by: <strong className="text-slate-700">{offer.createdByName}</strong>
                          </span>
                        </div>
                        {offer.remarks && (
                          <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 inline-block max-w-2xl">
                            {offer.remarks}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {canApprove ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTarget({ offer, decision: 'approved' });
                                setDecisionNote('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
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
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-amber-700 font-medium">
                            Awaiting Manager / Admin review
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: All Offers & Schemes */}
        {tab === 'all' && (
          <>
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search offer #, title, customer, item, expiry..."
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
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'ALL' | SalesOfferType)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Offer Types</option>
                {Object.entries(OFFER_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | SalesOfferStatus)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Status</option>
                {Object.entries(OFFER_STATUS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {filteredOffers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No sales offers or approval requests match the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Offer # / Type</th>
                      <th className="py-2.5 px-3 font-medium">Title &amp; Company</th>
                      <th className="py-2.5 px-3 font-medium">Customers / Items</th>
                      <th className="py-2.5 px-3 font-medium">Terms &amp; Qty Caps</th>
                      <th className="py-2.5 px-3 font-medium">Validity</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      {(canApprove || canDelete) && (
                        <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredOffers.map((offer) => {
                      const activeNow = isOfferActiveOnDate(offer, todayIso);
                      const expiring = isOfferExpiringSoon(offer, todayIso);
                      const isExp = getOfferScope(offer) === 'expiry_batch';
                      return (
                        <tr key={offer.id} className="hover:bg-slate-50 align-top">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900">
                              {offer.offerNumber}
                            </div>
                            <span
                              className={`mt-1 inline-flex px-1.5 py-0.5 text-[10px] font-semibold rounded border ${OFFER_TYPE_BADGE[offer.offerType]}`}
                            >
                              {OFFER_TYPE_LABELS[offer.offerType]}
                            </span>
                            {isExp && (
                              <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-900">
                                <CalendarClock className="w-2.5 h-2.5" />
                                Expiry Offer
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{offer.title}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Company: <span className="font-mono font-medium text-slate-700">{offer.company}</span>
                              {offer.companyMailRef ? ` · ${offer.companyMailRef}` : ''}
                            </div>
                            {offer.targetExpiries && offer.targetExpiries.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {offer.targetExpiries.map((ex) => (
                                  <span
                                    key={ex}
                                    className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-amber-600 text-white rounded"
                                  >
                                    {ex}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">{renderScopeCell(offer)}</td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono font-semibold text-emerald-700">
                              {formatOfferRuleSummary(offer)}
                            </div>
                            {renderCapUsage(offer)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                            <div className="text-slate-700">{offer.validFrom}</div>
                            <div className="text-slate-400">to {offer.validTo || 'Open'}</div>
                            {expiring && (
                              <span className="mt-0.5 inline-flex px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                Expiring Soon
                              </span>
                            )}
                            {offer.status === 'approved' && !activeNow && offer.validTo && todayIso > offer.validTo && (
                              <span className="mt-0.5 inline-flex px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-slate-100 text-slate-600 rounded">
                                Date Passed
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded ${OFFER_STATUS_BADGE[offer.status]}`}
                            >
                              {OFFER_STATUS_LABELS[offer.status]}
                            </span>
                            <div className="text-[10px] text-slate-500 mt-1">
                              By: {offer.createdByName}
                            </div>
                            {offer.approvedByName && (
                              <div className="text-[10px] text-slate-500">
                                {offer.status === 'rejected' ? 'Rej' : 'Appr'}: {offer.approvedByName}
                              </div>
                            )}
                          </td>
                          {(canApprove || canDelete) && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {canApprove && offer.status === 'approved' && (
                                  <button
                                    type="button"
                                    onClick={() => setUsageTarget({ offer, qty: '10' })}
                                    className="px-2 py-1 text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded"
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
                                      title="Approve"
                                      className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                                    >
                                      <CheckCircle2 className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReviewTarget({ offer, decision: 'rejected' });
                                        setDecisionNote('');
                                      }}
                                      title="Reject"
                                      className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                                    >
                                      <XCircle className="w-4 h-4" />
                                    </button>
                                  </>
                                )}
                                {canApprove && offer.status === 'approved' && (
                                  <button
                                    type="button"
                                    onClick={() => handleStatusChange(offer, 'expired')}
                                    className="px-2 py-1 text-[10px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                                  >
                                    Expire
                                  </button>
                                )}
                                {canApprove && (offer.status === 'expired' || offer.status === 'rejected') && (
                                  <button
                                    type="button"
                                    onClick={() => handleStatusChange(offer, 'pending')}
                                    title="Reopen for approval"
                                    className="p-1 text-blue-600 hover:bg-blue-50 rounded"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDelete &&
                                  (confirmDeleteId === offer.id ? (
                                    <button
                                      type="button"
                                      onClick={() => handleDelete(offer)}
                                      className="px-1.5 py-0.5 text-[10px] font-semibold bg-rose-600 text-white rounded"
                                    >
                                      Confirm
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(offer.id)}
                                      title="Delete Offer"
                                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  ))}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* Tab 3: Active Offer & Cap Split Checker */}
        {tab === 'checker' && (
          <div className="p-5 space-y-5">
            <div className="flex items-start gap-2.5 bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-xs text-blue-900">
              <Sparkles className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <span>
                Check exact <strong>Offer Qty vs Full TP Qty split</strong> under Day / Month / Total caps (e.g., if Monthly Cap is <strong>100</strong> and order is <strong>120</strong>, first <strong>100</strong> packs get discount/bonus &amp; remaining <strong>20</strong> bill at regular TP). Optionally enter Expiry/Batch to test Expiry Offers too.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer / Party</label>
                <select
                  value={checkCustomerKey}
                  onChange={(e) => setCheckCustomerKey(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Any Customer —</option>
                  {customerOptions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.name}
                      {c.code ? ` (${c.code})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product / Item</label>
                <select
                  value={checkProductId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setCheckProductId(id);
                    const p = products.find((item) => item.id === id);
                    if (p) setCheckUnitPrice(String(p.unitPrice || ''));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Any Item —</option>
                  {sortedProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} · {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Order Qty (Packs)
                </label>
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
                  TP / Unit Price ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={checkUnitPrice}
                  onChange={(e) => setCheckUnitPrice(e.target.value)}
                  placeholder="Auto from item"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Expiry Month (Optional)
                </label>
                <input
                  type="text"
                  value={checkExpiry}
                  onChange={(e) => setCheckExpiry(e.target.value)}
                  placeholder="e.g. 04-2027"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Batch Code (Optional)
                </label>
                <input
                  type="text"
                  value={checkBatch}
                  onChange={(e) => setCheckBatch(e.target.value)}
                  placeholder="e.g. B-101"
                  className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {checkerMatches.matches.length === 0 ? (
              <div className="p-8 text-center border border-dashed border-slate-300 rounded-xl text-xs text-slate-500">
                No approved active offers match these criteria right now. Entire order bills at regular TP.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Offer &amp; Rank</th>
                      <th className="py-2.5 px-3 font-medium">On Offer Qty</th>
                      <th className="py-2.5 px-3 font-medium">Regular TP Qty</th>
                      <th className="py-2.5 px-3 font-medium text-right">Bonus</th>
                      <th className="py-2.5 px-3 font-medium text-right">Discount</th>
                      <th className="py-2.5 px-3 font-medium text-right">Net Order Total</th>
                      <th className="py-2.5 px-3 font-medium">Cap Remaining</th>
                      {canApprove && <th className="py-2.5 px-3 font-medium text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {checkerMatches.matches.map((m, idx) => {
                      const s = m.capSplit;
                      return (
                        <tr
                          key={m.offer.id}
                          className={
                            s.capExhausted
                              ? 'bg-slate-50 opacity-75'
                              : idx === 0
                                ? 'bg-emerald-50/40'
                                : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                                  s.capExhausted
                                    ? 'bg-rose-100 text-rose-800'
                                    : idx === 0
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {s.capExhausted ? 'Cap Full' : idx === 0 ? 'Best Match' : `#${idx + 1}`}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-slate-900">
                                {m.offer.offerNumber}
                              </span>
                            </div>
                            <div className="font-medium text-slate-800 mt-0.5">{m.offer.title}</div>
                            <div className="font-mono text-[10px] text-emerald-700">
                              {formatOfferRuleSummary(m.offer)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold text-emerald-700 whitespace-nowrap">
                            {s.eligibleQty} pcs
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-slate-700 whitespace-nowrap">
                            {s.fullRateQty > 0 ? (
                              <span className="text-amber-800">{s.fullRateQty} pcs @ TP</span>
                            ) : (
                              '0'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900">
                            {s.bonusQty > 0 ? `+${s.bonusQty}` : '0'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                            {formatMoney(s.discountAmount, currency)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                            {checkerMatches.unitPrice > 0 ? formatMoney(s.netOrderTotal, currency) : '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[10px] text-slate-600 whitespace-nowrap">
                            {s.remainingDayQty !== null && <div>Day: {s.remainingDayQty}</div>}
                            {s.remainingMonthQty !== null && <div>Mo: {s.remainingMonthQty}</div>}
                            {s.remainingTotalQty !== null && <div>Tot: {s.remainingTotalQty}</div>}
                            {s.remainingCapQty === null && <span>Unlimited</span>}
                          </td>
                          {canApprove && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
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

      {/* Shared Create Offer Modal */}
      {createOpen && (
        <SalesOfferFormModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          defaultScope="general"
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
            setTab(created.status === 'pending' ? 'queue' : 'all');
            await onReload();
          }}
        />
      )}

      {/* Approve / Reject Decision Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReview}
            className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {reviewTarget.decision === 'approved' ? 'Approve Offer' : 'Reject Offer'} ·{' '}
                <span className="font-mono">{reviewTarget.offer.offerNumber}</span>
              </h3>
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="text-xs text-slate-700 font-semibold">{reviewTarget.offer.title}</div>
              <div className="text-xs font-mono font-semibold text-emerald-700">
                {formatOfferRuleSummary(reviewTarget.offer)}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Decision Note (Optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={300}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder={
                    reviewTarget.decision === 'approved'
                      ? 'e.g. Approved for current month target.'
                      : 'e.g. Margin below threshold.'
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg resize-none"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reviewing}
                className={`px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-50 ${
                  reviewTarget.decision === 'approved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {reviewing
                  ? 'Saving...'
                  : reviewTarget.decision === 'approved'
                    ? 'Confirm Approval'
                    : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Log Usage Qty Modal */}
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
              <button
                type="button"
                onClick={() => setUsageTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="text-xs text-slate-600">
                Deduct packs from today&apos;s, this month&apos;s, and total capped allowance for{' '}
                <strong className="text-slate-900">{usageTarget.offer.title}</strong>.
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Qty Used Today ({todayIso})
                </label>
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
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUsageTarget(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loggingUsage}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg"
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
