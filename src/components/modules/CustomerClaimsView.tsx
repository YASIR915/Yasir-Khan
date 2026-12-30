import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Ban,
  Clock,
  Download,
  FileText,
  MessageCircle,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ClaimSettlement,
  ClaimStatus,
  ClaimType,
  CurrencyCode,
  Customer,
  CustomerClaim,
  DistributionSale,
  Invoice,
  SalesRep,
  UserRole,
} from '../../types/erp';
import {
  CLAIM_STATUS_LABELS,
  CLAIM_TYPE_LABELS,
  addDaysToIsoDate,
  computeClaimAging,
  computeClaimLineAmount,
  groupClaimsByCompany,
  groupClaimsByParty,
  summarizeClaims,
  type ClaimAgingBucket,
} from '../../lib/claimsEngine';
import {
  createCustomerClaim,
  deleteCustomerClaim,
  updateClaimTracking,
} from '../../lib/claimsService';
import type { ActorContext } from '../../lib/erpService';
import {
  createReportPdfFile,
  exportReportToExcel,
  exportReportToPdf,
} from '../../lib/importExport';
import { formatMoney, rbac } from '../../lib/rbac';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  flattenDiscountReportRows,
  summarizeDiscountClaims,
  type DiscountClaimViewMode,
  type InvoiceDiscountPoolEntry,
} from '../../lib/discountPoolEngine';
import { fetchInvoiceDiscountAdjustments } from '../../lib/serverAuthClient';

interface CustomerClaimsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  salesReps: SalesRep[];
  claims: CustomerClaim[];
  settlements: ClaimSettlement[];
  onReload: () => Promise<void>;
  onOpenSettlementForClaim: (claimId: string) => void;
  onOpenFullDiscountClaimReport?: () => void;
}

type ClaimTab = 'register' | 'company' | 'party' | 'discount_report';

const WAITING_PRESETS = [20, 25, 30] as const;

export function CustomerClaimsView({
  role,
  actor,
  companyName,
  currency,
  companies,
  customers,
  distributionSales,
  invoices,
  salesReps,
  claims,
  settlements,
  onReload,
  onOpenSettlementForClaim,
  onOpenFullDiscountClaimReport,
}: CustomerClaimsViewProps) {
  const canManage = rbac.isManagerOrAdmin(role);
  const canDelete = rbac.canDeleteRecord(role);
  const { openWhatsAppPdf } = useWhatsAppShare();
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [tab, setTab] = useState<ClaimTab>('register');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [discountPoolEntries, setDiscountPoolEntries] = useState<InvoiceDiscountPoolEntry[]>([]);
  const [discountLoading, setDiscountLoading] = useState(false);
  const [discountViewMode, setDiscountViewMode] = useState<DiscountClaimViewMode>('both');
  const [discFromDate, setDiscFromDate] = useState('');
  const [discToDate, setDiscToDate] = useState('');
  const [discCompanyFilter, setDiscCompanyFilter] = useState('ALL');
  const [discSearch, setDiscSearch] = useState('');

  useEffect(() => {
    let active = true;
    setDiscountLoading(true);
    fetchInvoiceDiscountAdjustments()
      .then((entries) => {
        if (active) setDiscountPoolEntries(entries);
      })
      .finally(() => {
        if (active) setDiscountLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, invoices.length]);

  const discountReportRows = useMemo(
    () =>
      flattenDiscountReportRows(discountPoolEntries, {
        fromDate: discFromDate,
        toDate: discToDate,
        company: discCompanyFilter,
        search: discSearch,
      }),
    [discountPoolEntries, discFromDate, discToDate, discCompanyFilter, discSearch]
  );

  const discountSummary = useMemo(
    () => summarizeDiscountClaims(discountReportRows),
    [discountReportRows]
  );

  const handleExportDiscountReport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const modeLabel: Record<DiscountClaimViewMode, string> = {
      normal: 'Normal Discount & Bonus',
      special: 'Special Discount',
      both: 'Normal + Special (Separate)',
      combined: 'Combined (Invoice Print)',
    };
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    if (discountViewMode === 'normal') {
      headers = ['Date', 'Inv #', 'Party', 'Item', 'Company', 'Qty', 'Bonus', 'Normal %', 'Normal Amt', '- Pool (+Profit)'];
      rows = discountReportRows.map((r) => [
        r.issueDate,
        r.invoiceNumber,
        r.customerName,
        r.productName,
        r.company,
        r.qty,
        r.bonus,
        `${r.normalDiscountPct}%`,
        r.normalDiscountAmount.toFixed(2),
        r.negativeNormalPoolAmount.toFixed(2),
      ]);
    } else if (discountViewMode === 'special') {
      headers = ['Date', 'Inv #', 'Party', 'Item', 'Company', 'Qty', 'Gross', 'Special %', 'Special Amt'];
      rows = discountReportRows.map((r) => [
        r.issueDate,
        r.invoiceNumber,
        r.customerName,
        r.productName,
        r.company,
        r.qty,
        r.grossAmount.toFixed(2),
        `${r.specialDiscountPct}%`,
        r.specialDiscountAmount.toFixed(2),
      ]);
    } else if (discountViewMode === 'combined') {
      headers = ['Date', 'Inv #', 'Party', 'Item', 'Company', 'Qty', 'Bonus', 'Print %', 'Print Disc', 'Profit Effect'];
      rows = discountReportRows.map((r) => [
        r.issueDate,
        r.invoiceNumber,
        r.customerName,
        r.productName,
        r.company,
        r.qty,
        r.bonus,
        `${r.totalDiscountPct}%`,
        r.totalDiscountAmount.toFixed(2),
        r.profitEffect.toFixed(2),
      ]);
    } else {
      headers = ['Date', 'Inv #', 'Party', 'Item', 'Company', 'Qty', 'Bonus', 'Normal %', 'Normal Amt', 'Special %', 'Special Amt', 'Print %', 'Print Amt'];
      rows = discountReportRows.map((r) => [
        r.issueDate,
        r.invoiceNumber,
        r.customerName,
        r.productName,
        r.company,
        r.qty,
        r.bonus,
        `${r.normalDiscountPct}%`,
        r.normalDiscountAmount.toFixed(2),
        `${r.specialDiscountPct}%`,
        r.specialDiscountAmount.toFixed(2),
        `${r.totalDiscountPct}%`,
        r.totalDiscountAmount.toFixed(2),
      ]);
    }
    const file = `discount_bonus_report_${discountViewMode}_${todayIso}`;
    const title = `Discount & Bonus Claim Report — ${modeLabel[discountViewMode]}`;
    const subtitle = `- Normal Pool (+Profit): ${formatMoney(discountSummary.totalNegativeNormalPool, currency)} · Special: ${formatMoney(discountSummary.totalSpecial, currency)} · Combined Print: ${formatMoney(discountSummary.totalCombinedPrinted, currency)} · Bonus Qty: ${discountSummary.totalBonusQty}`;
    if (kind === 'excel') exportReportToExcel(file, 'DiscountReport', headers, rows);
    else if (kind === 'pdf') exportReportToPdf(file, companyName, title, subtitle, headers, rows);
    else {
      openWhatsAppPdf({
        title,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, title, subtitle, headers, rows),
      });
    }
  };

  // Create form state
  const [claimDate, setClaimDate] = useState(todayIso);
  const [waitingDays, setWaitingDays] = useState<number>(25);
  const [expectedSettleDate, setExpectedSettleDate] = useState(() => addDaysToIsoDate(todayIso, 25));
  const [partySearch, setPartySearch] = useState('');
  const [showPartyMenu, setShowPartyMenu] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [customerCode, setCustomerCode] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [company, setCompany] = useState(companies[0] || 'LISKO');
  const [claimType, setClaimType] = useState<ClaimType>('discount_claim');
  const [linkedInvoiceNo, setLinkedInvoiceNo] = useState('');
  const [partyRefNo, setPartyRefNo] = useState('');
  const [salesmanName, setSalesmanName] = useState('');
  const [itemCode, setItemCode] = useState('');
  const [itemName, setItemName] = useState('');
  const [qty, setQty] = useState('');
  const [rate, setRate] = useState('');
  const [discountPct, setDiscountPct] = useState('');
  const [directAmount, setDirectAmount] = useState('');
  const [sendNow, setSendNow] = useState(false);
  const [companyRefNo, setCompanyRefNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ClaimStatus>('ALL');
  const [agingFilter, setAgingFilter] = useState<'ALL' | ClaimAgingBucket>('ALL');
  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Send to Company modal
  const [sendModalClaim, setSendModalClaim] = useState<CustomerClaim | null>(null);
  const [sendRefNo, setSendRefNo] = useState('');
  const [sendDate, setSendDate] = useState(todayIso);
  const [sendSaving, setSendSaving] = useState(false);

  const partyOptions = useMemo(() => {
    const map = new Map<string, { id: string; code: string; name: string }>();
    for (const c of customers) {
      const key = `${(c.custCode || '').toLowerCase()}::${c.company.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, { id: c.id, code: c.custCode || '', name: c.company });
      }
    }
    for (const s of distributionSales) {
      const name = (s.custName || '').trim();
      if (!name) continue;
      const key = `${(s.custCode || '').toLowerCase()}::${name.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, { id: '', code: s.custCode || '', name });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [customers, distributionSales]);

  const filteredPartyOptions = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    if (!q) return partyOptions.slice(0, 40);
    return partyOptions
      .filter((p) => `${p.code} ${p.name}`.toLowerCase().includes(q))
      .slice(0, 40);
  }, [partyOptions, partySearch]);

  const invoiceSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const inv of invoices) {
      if (inv.invoiceNumber) set.add(inv.invoiceNumber);
    }
    for (const s of distributionSales) {
      if (s.invoiceNo) set.add(s.invoiceNo);
      if (set.size > 300) break;
    }
    return Array.from(set).slice(0, 200);
  }, [invoices, distributionSales]);

  const computedAmount = useMemo(
    () =>
      computeClaimLineAmount({
        qty: Number(qty) || 0,
        rate: Number(rate) || 0,
        discountPct: Number(discountPct) || 0,
        directAmount: Number(directAmount) || 0,
      }),
    [qty, rate, discountPct, directAmount]
  );

  const totals = useMemo(() => summarizeClaims(claims, settlements, todayIso), [claims, settlements, todayIso]);
  const companyRows = useMemo(() => groupClaimsByCompany(claims, todayIso), [claims, todayIso]);
  const partyRows = useMemo(() => groupClaimsByParty(claims), [claims]);

  const filteredClaims = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return claims
      .map((c) => ({ claim: c, aging: computeClaimAging(c, todayIso) }))
      .filter(({ claim, aging }) => {
        if (statusFilter !== 'ALL' && claim.status !== statusFilter) return false;
        if (agingFilter !== 'ALL' && aging.bucket !== agingFilter) return false;
        if (companyFilter !== 'ALL' && claim.company.toUpperCase() !== companyFilter) return false;
        if (q) {
          const hay = `${claim.claimNumber} ${claim.customerName} ${claim.customerCode || ''} ${claim.company} ${claim.linkedInvoiceNo || ''} ${claim.partyRefNo || ''} ${claim.companyRefNo || ''} ${claim.itemName || ''} ${claim.remarks || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [claims, todayIso, statusFilter, agingFilter, companyFilter, searchTerm]);

  const handleDateChange = (nextDate: string) => {
    setClaimDate(nextDate);
    setExpectedSettleDate(addDaysToIsoDate(nextDate, waitingDays));
  };

  const handleWaitingPreset = (days: number) => {
    setWaitingDays(days);
    setExpectedSettleDate(addDaysToIsoDate(claimDate, days));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const effectiveParty = (customerName || partySearch).trim();
    if (!effectiveParty) {
      setFeedback({ kind: 'error', text: 'Please select or enter a Customer / Party name.' });
      return;
    }
    if (computedAmount <= 0) {
      setFeedback({ kind: 'error', text: 'Enter Claim Amount (or Qty × Rate × Disc %).' });
      return;
    }

    setSaving(true);
    try {
      const created = await createCustomerClaim(actor, {
        claimDate,
        waitingDays,
        expectedSettleDate,
        customerId: customerId || undefined,
        customerCode: customerCode || undefined,
        customerName: effectiveParty,
        company,
        claimType,
        linkedInvoiceNo: linkedInvoiceNo || undefined,
        partyRefNo: partyRefNo || undefined,
        salesmanName: salesmanName || undefined,
        itemCode: itemCode || undefined,
        itemName: itemName || undefined,
        qty: Number(qty) || undefined,
        rate: Number(rate) || undefined,
        discountPct: Number(discountPct) || undefined,
        claimAmount: computedAmount,
        status: sendNow ? 'sent_to_company' : 'pending',
        companyRefNo: sendNow ? companyRefNo : undefined,
        sentToCompanyDate: sendNow ? claimDate : undefined,
        remarks: remarks || undefined,
      });

      setPartySearch('');
      setCustomerId('');
      setCustomerCode('');
      setCustomerName('');
      setLinkedInvoiceNo('');
      setPartyRefNo('');
      setItemCode('');
      setItemName('');
      setQty('');
      setRate('');
      setDiscountPct('');
      setDirectAmount('');
      setCompanyRefNo('');
      setSendNow(false);
      setRemarks('');
      setFeedback({
        kind: 'success',
        text: `Claim ${created.claimNumber} saved for ${effectiveParty} (${formatMoney(computedAmount, currency)}). Expected settlement: ${expectedSettleDate}.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to save claim.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendToCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendModalClaim) return;
    setSendSaving(true);
    setFeedback(null);
    try {
      await updateClaimTracking(actor, sendModalClaim, {
        status: 'sent_to_company',
        companyRefNo: sendRefNo.trim() || undefined,
        sentToCompanyDate: sendDate,
      });
      setSendModalClaim(null);
      setFeedback({
        kind: 'success',
        text: `${sendModalClaim.claimNumber} marked Sent to Company${sendRefNo.trim() ? ` (Ref: ${sendRefNo.trim()})` : ''}.`,
      });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setSendSaving(false);
    }
  };

  const handleMarkRejected = async (claim: CustomerClaim) => {
    setFeedback(null);
    try {
      await updateClaimTracking(actor, claim, { status: 'rejected' });
      setFeedback({ kind: 'success', text: `${claim.claimNumber} marked Rejected.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  const handleDelete = async (claim: CustomerClaim) => {
    setFeedback(null);
    try {
      await deleteCustomerClaim(actor, claim);
      setConfirmDeleteId(null);
      setFeedback({ kind: 'success', text: `Deleted ${claim.claimNumber}.` });
      await onReload();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Delete failed.' });
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Claim #',
      'Date',
      'Due Date',
      'Aging',
      'Party',
      'Company',
      'Type',
      'Inv # / Ref',
      'Claim Amt',
      'Settled',
      'Remaining',
      'Status',
    ];
    const rows = filteredClaims.map(({ claim, aging }) => [
      claim.claimNumber,
      claim.claimDate,
      claim.expectedSettleDate,
      aging.label,
      claim.customerName,
      claim.company,
      CLAIM_TYPE_LABELS[claim.claimType],
      [claim.linkedInvoiceNo, claim.companyRefNo].filter(Boolean).join(' / ') || '—',
      Math.round(claim.claimAmount),
      Math.round(claim.settledAmount),
      Math.round(claim.remainingAmount),
      CLAIM_STATUS_LABELS[claim.status],
    ]);
    const file = `customer_claims_${todayIso}`;
    const title = 'Customer Discount Claims & 20-30 Day Tracker';
    const subtitle = `Pending: ${formatMoney(totals.totalPendingAmount, currency)} · Settled: ${formatMoney(totals.totalSettledAmount, currency)}`;
    if (kind === 'excel') exportReportToExcel(file, 'Claims', headers, rows);
    else if (kind === 'pdf') exportReportToPdf(file, companyName, title, subtitle, headers, rows);
    else {
      openWhatsAppPdf({
        title,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, title, subtitle, headers, rows),
      });
    }
  };

  const agingBadgeClass = (bucket: ClaimAgingBucket) => {
    switch (bucket) {
      case 'overdue':
        return 'bg-red-50 text-red-700 border-red-200';
      case 'due_window':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'settled':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'rejected':
        return 'bg-slate-100 text-slate-600 border-slate-200';
      default:
        return 'bg-blue-50 text-blue-700 border-blue-200';
    }
  };

  const statusBadgeClass = (status: ClaimStatus) => {
    switch (status) {
      case 'settled':
        return 'bg-emerald-100 text-emerald-800';
      case 'partial':
        return 'bg-indigo-100 text-indigo-800';
      case 'sent_to_company':
        return 'bg-sky-100 text-sky-800';
      case 'rejected':
        return 'bg-slate-200 text-slate-600';
      default:
        return 'bg-amber-100 text-amber-800';
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Pending Claims</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totals.totalPendingAmount, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {totals.waitingCount + totals.dueWindowCount + totals.overdueCount} open claim(s)
          </div>
        </div>

        <div className="bg-white border border-amber-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>Due Window (20–30 Days)</span>
            <Clock className="w-3.5 h-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatMoney(totals.dueWindowAmount, currency)}
          </div>
          <div className="mt-1.5 text-xs text-amber-700">{totals.dueWindowCount} claim(s) ready for follow-up</div>
        </div>

        <div className="bg-white border border-red-200 rounded-xl p-5">
          <div className="text-xs font-medium text-red-700">Overdue (30+ Days)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {formatMoney(totals.overdueAmount, currency)}
          </div>
          <div className="mt-1.5 text-xs text-red-600">{totals.overdueCount} overdue claim(s)</div>
        </div>

        <div className="bg-white border border-emerald-200 rounded-xl p-5">
          <div className="text-xs font-medium text-emerald-700">Total Settled (Cash / Stock / CN)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {formatMoney(totals.totalSettledAmount, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">{totals.settledCount} fully settled</div>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg text-sm border ${
            feedback.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Main layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* New Customer Claim Form */}
        {canManage && tab !== 'discount_report' && (
          <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">New Customer Claim</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Discount/scheme claim auto-numbered (CLM-YYYY-0001)
                </p>
              </div>
              <Plus className="w-4 h-4 text-slate-400" />
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Claim Date</label>
                  <input
                    type="date"
                    value={claimDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    required
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Expected Settle</label>
                  <input
                    type="date"
                    value={expectedSettleDate}
                    onChange={(e) => setExpectedSettleDate(e.target.value)}
                    required
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-500 mr-1">Claim Window:</span>
                {WAITING_PRESETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleWaitingPreset(d)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                      waitingDays === d
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {d} Days
                  </button>
                ))}
              </div>

              {/* Searchable Customer Picker */}
              <div className="relative">
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer / Party</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={partySearch}
                    onChange={(e) => {
                      setPartySearch(e.target.value);
                      setCustomerName(e.target.value);
                      setCustomerId('');
                      setCustomerCode('');
                      setShowPartyMenu(true);
                    }}
                    onFocus={() => setShowPartyMenu(true)}
                    onBlur={() => setTimeout(() => setShowPartyMenu(false), 180)}
                    placeholder="Search party name or code..."
                    required
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                {showPartyMenu && filteredPartyOptions.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full max-h-48 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg divide-y divide-slate-100">
                    {filteredPartyOptions.map((opt) => (
                      <button
                        key={`${opt.id}-${opt.code}-${opt.name}`}
                        type="button"
                        onMouseDown={() => {
                          setCustomerId(opt.id);
                          setCustomerCode(opt.code);
                          setCustomerName(opt.name);
                          setPartySearch(opt.name);
                          setShowPartyMenu(false);
                        }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-slate-800 truncate">{opt.name}</span>
                        {opt.code && (
                          <span className="font-mono text-[10px] text-slate-500 shrink-0">{opt.code}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
                  <select
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {companies.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                    <option value="GENERAL">GENERAL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Claim Type</label>
                  <select
                    value={claimType}
                    onChange={(e) => setClaimType(e.target.value as ClaimType)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {Object.entries(CLAIM_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>{label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Linked Invoice #</label>
                  <input
                    type="text"
                    list="claim-invoice-list"
                    value={linkedInvoiceNo}
                    onChange={(e) => setLinkedInvoiceNo(e.target.value)}
                    placeholder="INV-2026-..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <datalist id="claim-invoice-list">
                    {invoiceSuggestions.map((no) => (
                      <option key={no} value={no} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Party Slip / Ref #</label>
                  <input
                    type="text"
                    value={partyRefNo}
                    onChange={(e) => setPartyRefNo(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Salesman / MR (Optional)</label>
                <select
                  value={salesmanName}
                  onChange={(e) => setSalesmanName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Select —</option>
                  {salesReps.map((r) => (
                    <option key={r.id} value={r.repName}>{r.repName}</option>
                  ))}
                </select>
              </div>

              {/* Optional Item / Discount Calculator */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-700">
                  Discount Calculator (Optional)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={itemCode}
                    onChange={(e) => setItemCode(e.target.value)}
                    placeholder="Item Code"
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  />
                  <input
                    type="text"
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    placeholder="Item Name"
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    placeholder="Qty"
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                    placeholder="Rate"
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  />
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={discountPct}
                    onChange={(e) => setDiscountPct(e.target.value)}
                    placeholder="Disc %"
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Direct Claim Amount ({currency})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={directAmount}
                  onChange={(e) => setDirectAmount(e.target.value)}
                  disabled={Number(qty) > 0 && Number(rate) > 0}
                  placeholder={Number(qty) > 0 && Number(rate) > 0 ? 'Auto-calculated above' : 'e.g. 12500'}
                  className="w-full px-2.5 py-1.5 text-sm font-mono font-semibold bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                />
                <div className="mt-1 text-xs font-mono text-slate-600">
                  Final Claim Amount: <span className="font-semibold text-slate-900">{formatMoney(computedAmount, currency)}</span>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendNow}
                  onChange={(e) => setSendNow(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Already sent to company</span>
              </label>

              {sendNow && (
                <input
                  type="text"
                  value={companyRefNo}
                  onChange={(e) => setCompanyRefNo(e.target.value)}
                  placeholder="Company Claim Ref / Email #"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  maxLength={400}
                  placeholder="Discount details, approved rate, etc."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
              >
                {saving ? 'Saving Claim...' : 'Save Customer Claim'}
              </button>
            </form>
          </section>
        )}

        {/* Register & Summaries */}
        <section className={`${canManage && tab !== 'discount_report' ? 'xl:col-span-8' : 'xl:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          {/* Header tabs + exports */}
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {([
                ['register', 'Claims Register'],
                ['company', 'Company Summary'],
                ['party', 'Party Summary'],
                ['discount_report', 'Discount & Bonus Report'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`px-3 py-1 text-xs font-medium rounded-md ${
                    tab === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (tab === 'discount_report' ? handleExportDiscountReport('excel') : handleExport('excel'))}
                disabled={tab === 'discount_report' ? discountReportRows.length === 0 : filteredClaims.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => (tab === 'discount_report' ? handleExportDiscountReport('pdf') : handleExport('pdf'))}
                disabled={tab === 'discount_report' ? discountReportRows.length === 0 : filteredClaims.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => (tab === 'discount_report' ? handleExportDiscountReport('whatsapp') : handleExport('whatsapp'))}
                disabled={tab === 'discount_report' ? discountReportRows.length === 0 : filteredClaims.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp PDF
              </button>
            </div>
          </div>

          {tab === 'register' && (
            <>
              <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search claim #, party, invoice, company..."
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
                    <option key={c} value={c.toUpperCase()}>{c}</option>
                  ))}
                  <option value="GENERAL">GENERAL</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ClaimStatus)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="ALL">All Status</option>
                  {Object.entries(CLAIM_STATUS_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <select
                  value={agingFilter}
                  onChange={(e) => setAgingFilter(e.target.value as 'ALL' | ClaimAgingBucket)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="ALL">All Aging</option>
                  <option value="waiting">Waiting (&lt;20d)</option>
                  <option value="due_window">Due Window (20–30d)</option>
                  <option value="overdue">Overdue (30+d)</option>
                  <option value="settled">Settled</option>
                </select>
              </div>

              {filteredClaims.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No customer discount claims match the selected filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">Claim / Date</th>
                        <th className="py-2.5 px-3 font-medium">Party &amp; Details</th>
                        <th className="py-2.5 px-3 font-medium">Company</th>
                        <th className="py-2.5 px-3 font-medium">Aging (20–30d)</th>
                        <th className="py-2.5 px-3 font-medium text-right">Claim / Bal</th>
                        <th className="py-2.5 px-3 font-medium">Status</th>
                        {canManage && <th className="py-2.5 px-3 font-medium text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredClaims.map(({ claim, aging }) => (
                        <tr key={claim.id} className="hover:bg-slate-50 align-top">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900">{claim.claimNumber}</div>
                            <div className="text-[11px] text-slate-500">{claim.claimDate}</div>
                            <div className="text-[10px] text-slate-400">Due: {claim.expectedSettleDate}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">{claim.customerName}</div>
                            <div className="text-[11px] text-slate-500">
                              {CLAIM_TYPE_LABELS[claim.claimType]}
                              {claim.linkedInvoiceNo ? ` · Inv: ${claim.linkedInvoiceNo}` : ''}
                              {claim.companyRefNo ? ` · Co Ref: ${claim.companyRefNo}` : ''}
                            </div>
                            {claim.itemName && (
                              <div className="text-[11px] text-slate-500">
                                {claim.itemName}
                                {claim.qty ? ` × ${claim.qty}` : ''}
                                {claim.discountPct ? ` @ ${claim.discountPct}%` : ''}
                              </div>
                            )}
                            {claim.remarks && (
                              <div className="text-[11px] text-slate-400 line-clamp-1">{claim.remarks}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-medium text-slate-700 whitespace-nowrap">
                            {claim.company}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-semibold ${agingBadgeClass(aging.bucket)}`}>
                              {aging.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-slate-900">
                              {formatMoney(claim.claimAmount, currency)}
                            </div>
                            {claim.settledAmount > 0 && (
                              <div className="text-[10px] text-emerald-700">
                                Paid: {formatMoney(claim.settledAmount, currency)}
                              </div>
                            )}
                            {claim.remainingAmount > 0 && claim.status !== 'rejected' && (
                              <div className="text-[10px] text-amber-700 font-medium">
                                Rem: {formatMoney(claim.remainingAmount, currency)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`inline-flex px-2 py-0.5 rounded text-[10px] font-semibold ${statusBadgeClass(claim.status)}`}>
                              {CLAIM_STATUS_LABELS[claim.status]}
                            </span>
                          </td>
                          {canManage && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {claim.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSendModalClaim(claim);
                                      setSendRefNo(claim.companyRefNo || '');
                                      setSendDate(todayIso);
                                    }}
                                    title="Mark Sent to Company"
                                    className="p-1 text-sky-600 hover:bg-sky-50 rounded"
                                  >
                                    <Send className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {claim.status !== 'settled' && claim.status !== 'rejected' && claim.remainingAmount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenSettlementForClaim(claim.id)}
                                    title="Settle / Receive Stock"
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded"
                                  >
                                    <span>Settle</span>
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                )}
                                {claim.settledAmount === 0 && claim.status !== 'rejected' && (
                                  <button
                                    type="button"
                                    onClick={() => handleMarkRejected(claim)}
                                    title="Reject Claim"
                                    className="p-1 text-slate-400 hover:text-amber-700 rounded"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDelete && claim.settledAmount === 0 && (
                                  confirmDeleteId === claim.id ? (
                                    <button
                                      type="button"
                                      onClick={() => handleDelete(claim)}
                                      className="px-1.5 py-0.5 text-[10px] font-semibold bg-red-600 text-white rounded"
                                    >
                                      Confirm
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(claim.id)}
                                      title="Delete Claim"
                                      className="p-1 text-slate-400 hover:text-red-600 rounded"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )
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
            </>
          )}

          {tab === 'company' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Company</th>
                    <th className="py-3 px-4 font-medium text-right">Claims</th>
                    <th className="py-3 px-4 font-medium text-right">Due 20–30d</th>
                    <th className="py-3 px-4 font-medium text-right">Overdue</th>
                    <th className="py-3 px-4 font-medium text-right">Total Claim</th>
                    <th className="py-3 px-4 font-medium text-right">Settled</th>
                    <th className="py-3 px-4 font-medium text-right">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {companyRows.length === 0 ? (
                    <tr><td colSpan={7} className="p-8 text-center text-slate-500">No claim records yet.</td></tr>
                  ) : companyRows.map((row) => (
                    <tr key={row.company} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">{row.company}</td>
                      <td className="py-3 px-4 text-right font-mono">{row.claimCount}</td>
                      <td className="py-3 px-4 text-right font-mono text-amber-700">{row.dueWindowCount}</td>
                      <td className="py-3 px-4 text-right font-mono text-red-700">{row.overdueCount}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMoney(row.totalClaimAmount, currency)}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">{formatMoney(row.settledAmount, currency)}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">{formatMoney(row.pendingAmount, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'party' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Party / Customer</th>
                    <th className="py-3 px-4 font-medium text-right">Claims</th>
                    <th className="py-3 px-4 font-medium text-right">Total Claim</th>
                    <th className="py-3 px-4 font-medium text-right">Settled</th>
                    <th className="py-3 px-4 font-medium text-right">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {partyRows.length === 0 ? (
                    <tr><td colSpan={5} className="p-8 text-center text-slate-500">No claim records yet.</td></tr>
                  ) : partyRows.map((row) => (
                    <tr key={row.partyKey} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <span className="font-medium text-slate-900">{row.customerName}</span>
                        {row.customerCode && (
                          <span className="ml-2 font-mono text-[11px] text-slate-400">{row.customerCode}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono">{row.claimCount}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMoney(row.totalClaimAmount, currency)}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">{formatMoney(row.settledAmount, currency)}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">{formatMoney(row.pendingAmount, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'discount_report' && (
            <div className="space-y-4 p-4">
              {/* View mode toggles */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
                  {([
                    ['normal', 'Normal (Disc + Bonus)'],
                    ['special', 'Special Discount'],
                    ['both', 'Both (Separate)'],
                    ['combined', 'Combined (Print)'],
                  ] as const).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDiscountViewMode(mode)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        discountViewMode === mode
                          ? 'bg-teal-700 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenFullDiscountClaimReport && (
                    <button
                      type="button"
                      onClick={onOpenFullDiscountClaimReport}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white"
                    >
                      <span>Open Full Claim Report (After %, Between %, Returns &amp; Formats)</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <span className="text-[11px] font-mono text-slate-500">
                    {discountLoading
                      ? 'Refreshing pool...'
                      : `${discountSummary.invoiceCount} inv · ${discountSummary.lineCount} lines`}
                  </span>
                </div>
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                  <div className="text-[10.5px] font-medium text-emerald-800">− Normal Pool (+Profit)</div>
                  <div className="mt-1 font-mono text-base font-bold text-emerald-700 tabular-nums">
                    +{formatMoney(discountSummary.totalNegativeNormalPool, currency)}
                  </div>
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3">
                  <div className="text-[10.5px] font-medium text-blue-800">+ Normal Discount</div>
                  <div className="mt-1 font-mono text-base font-bold text-blue-900 tabular-nums">
                    {formatMoney(discountSummary.totalPositiveNormal, currency)}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <div className="text-[10.5px] font-medium text-amber-800">Special Discount</div>
                  <div className="mt-1 font-mono text-base font-bold text-amber-900 tabular-nums">
                    {formatMoney(discountSummary.totalSpecial, currency)}
                  </div>
                </div>
                <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-3">
                  <div className="text-[10.5px] font-medium text-teal-800">Combined (Print Total)</div>
                  <div className="mt-1 font-mono text-base font-bold text-teal-900 tabular-nums">
                    {formatMoney(discountSummary.totalCombinedPrinted, currency)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[10.5px] font-medium text-slate-600">Total Bonus Qty</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                    {discountSummary.totalBonusQty.toLocaleString('en-PK')}
                  </div>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={discSearch}
                    onChange={(e) => setDiscSearch(e.target.value)}
                    placeholder="Search invoice #, party, item, company..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <select
                  value={discCompanyFilter}
                  onChange={(e) => setDiscCompanyFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="ALL">All Companies</option>
                  {companies.map((c) => (
                    <option key={c} value={c.toUpperCase()}>{c}</option>
                  ))}
                  <option value="GENERAL">GENERAL</option>
                </select>
                <input
                  type="date"
                  value={discFromDate}
                  onChange={(e) => setDiscFromDate(e.target.value)}
                  aria-label="Discount report from date"
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
                <input
                  type="date"
                  value={discToDate}
                  onChange={(e) => setDiscToDate(e.target.value)}
                  aria-label="Discount report to date"
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
                {(discFromDate || discToDate || discCompanyFilter !== 'ALL' || discSearch) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiscFromDate('');
                      setDiscToDate('');
                      setDiscCompanyFilter('ALL');
                      setDiscSearch('');
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Clear
                  </button>
                )}
              </div>

              {/* Dynamic Table */}
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Date</th>
                      <th className="py-2.5 px-3 font-medium">Inv #</th>
                      <th className="py-2.5 px-3 font-medium">Party</th>
                      <th className="py-2.5 px-3 font-medium">Item</th>
                      <th className="py-2.5 px-3 font-medium">Company</th>
                      <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                      {discountViewMode !== 'special' && (
                        <th className="py-2.5 px-3 font-medium text-right">Bonus</th>
                      )}
                      {(discountViewMode === 'normal' || discountViewMode === 'both') && (
                        <>
                          <th className="py-2.5 px-3 font-medium text-right">Normal %</th>
                          <th className="py-2.5 px-3 font-medium text-right">Normal Amt</th>
                        </>
                      )}
                      {discountViewMode === 'normal' && (
                        <th className="py-2.5 px-3 font-medium text-right">− Pool (+Profit)</th>
                      )}
                      {(discountViewMode === 'special' || discountViewMode === 'both') && (
                        <>
                          <th className="py-2.5 px-3 font-medium text-right">Special %</th>
                          <th className="py-2.5 px-3 font-medium text-right">Special Amt</th>
                        </>
                      )}
                      {(discountViewMode === 'both' || discountViewMode === 'combined') && (
                        <>
                          <th className="py-2.5 px-3 font-medium text-right">Print %</th>
                          <th className="py-2.5 px-3 font-medium text-right">Print Disc</th>
                        </>
                      )}
                      {discountViewMode === 'combined' && (
                        <th className="py-2.5 px-3 font-medium text-right">Profit Effect</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {discountReportRows.length === 0 ? (
                      <tr>
                        <td colSpan={13} className="p-8 text-center text-slate-500">
                          No saved invoice discount records match the current filters. Save a new Sales Invoice with Normal / Special discount or Bonus to track it here.
                        </td>
                      </tr>
                    ) : (
                      discountReportRows.map((r, idx) => (
                        <tr key={`${r.entryId}_${idx}`} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{r.issueDate}</td>
                          <td className="py-2.5 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">{r.invoiceNumber}</td>
                          <td className="py-2.5 px-3 text-slate-800">{r.customerName}</td>
                          <td className="py-2.5 px-3 text-slate-800">{r.productName}</td>
                          <td className="py-2.5 px-3 text-slate-600">{r.company}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{r.qty}</td>
                          {discountViewMode !== 'special' && (
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                              {r.bonus > 0 ? r.bonus : '—'}
                            </td>
                          )}
                          {(discountViewMode === 'normal' || discountViewMode === 'both') && (
                            <>
                              <td
                                className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                  r.normalDiscountPct < 0 ? 'text-emerald-700' : 'text-blue-800'
                                }`}
                              >
                                {r.normalDiscountPct}%
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                  r.normalDiscountAmount < 0 ? 'text-emerald-700' : 'text-blue-800'
                                }`}
                              >
                                {r.normalDiscountAmount.toFixed(2)}
                              </td>
                            </>
                          )}
                          {discountViewMode === 'normal' && (
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-emerald-700">
                              {r.negativeNormalPoolAmount > 0 ? `+${r.negativeNormalPoolAmount.toFixed(2)}` : '—'}
                            </td>
                          )}
                          {(discountViewMode === 'special' || discountViewMode === 'both') && (
                            <>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-800 font-semibold">
                                {r.specialDiscountPct}%
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-800 font-semibold">
                                {r.specialDiscountAmount.toFixed(2)}
                              </td>
                            </>
                          )}
                          {(discountViewMode === 'both' || discountViewMode === 'combined') && (
                            <>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-800 font-semibold">
                                {r.totalDiscountPct}%
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-800 font-semibold">
                                {r.totalDiscountAmount.toFixed(2)}
                              </td>
                            </>
                          )}
                          {discountViewMode === 'combined' && (
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                                r.profitEffect > 0
                                  ? 'text-emerald-700'
                                  : r.profitEffect < 0
                                  ? 'text-red-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {r.profitEffect > 0 ? `+${r.profitEffect.toFixed(2)}` : r.profitEffect.toFixed(2)}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Send to Company Modal */}
      {sendModalClaim && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Send {sendModalClaim.claimNumber} to {sendModalClaim.company}
              </h3>
              <button type="button" onClick={() => setSendModalClaim(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSendToCompany} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Sent Date</label>
                <input
                  type="date"
                  value={sendDate}
                  onChange={(e) => setSendDate(e.target.value)}
                  required
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Company Claim / Mail Ref #</label>
                <input
                  type="text"
                  value={sendRefNo}
                  onChange={(e) => setSendRefNo(e.target.value)}
                  placeholder="Optional tracking number"
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSendModalClaim(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendSaving}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg"
                >
                  {sendSaving ? 'Updating...' : 'Mark Sent'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
