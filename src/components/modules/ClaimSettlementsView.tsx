import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  Download,
  FileCheck2,
  FileText,
  MessageCircle,
  PackagePlus,
  Search,
} from 'lucide-react';
import type {
  BankAccount,
  CashBookEntry,
  ClaimSettlement,
  ClaimSettlementType,
  CurrencyCode,
  CustomerClaim,
  Product,
  UserRole,
  Vendor,
} from '../../types/erp';
import { buildBankBalanceMap, formatBankLabel } from '../../lib/bankLedgerEngine';
import {
  SETTLEMENT_TYPE_LABELS,
  computeClaimAging,
  computeReplacementStockValue,
  summarizeClaims,
} from '../../lib/claimsEngine';
import { recordClaimSettlement } from '../../lib/claimsService';
import type { ActorContext } from '../../lib/erpService';
import {
  createReportPdfFile,
  exportReportToExcel,
  exportReportToPdf,
} from '../../lib/importExport';
import { formatMoney, rbac } from '../../lib/rbac';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';

interface ClaimSettlementsViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  claims: CustomerClaim[];
  settlements: ClaimSettlement[];
  products: Product[];
  vendors: Vendor[];
  banks: BankAccount[];
  cashBookEntries: CashBookEntry[];
  initialClaimId?: string | null;
  onClearInitialClaim?: () => void;
  onReload: () => Promise<void>;
  onOpenBanks: () => void;
}

export function ClaimSettlementsView({
  role,
  actor,
  companyName,
  currency,
  companies,
  claims,
  settlements,
  products,
  vendors,
  banks,
  cashBookEntries,
  initialClaimId,
  onClearInitialClaim,
  onReload,
  onOpenBanks,
}: ClaimSettlementsViewProps) {
  const canManage = rbac.isManagerOrAdmin(role);
  const { openWhatsAppPdf } = useWhatsAppShare();
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [selectedClaimId, setSelectedClaimId] = useState('');
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [receivedCompanyName, setReceivedCompanyName] = useState('');
  const [settlementDate, setSettlementDate] = useState(todayIso);
  const [settlementType, setSettlementType] = useState<ClaimSettlementType>('credit_note');
  const [amount, setAmount] = useState('');
  const [refNo, setRefNo] = useState('');
  const [selectedBankId, setSelectedBankId] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [manualProductCode, setManualProductCode] = useState('');
  const [manualProductName, setManualProductName] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [stockQty, setStockQty] = useState('');
  const [stockUnitRate, setStockUnitRate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ClaimSettlementType>('ALL');
  const [companyFilter, setCompanyFilter] = useState('ALL');

  const pendingClaims = useMemo(
    () =>
      claims
        .filter((c) => c.status !== 'settled' && c.status !== 'rejected' && c.remainingAmount > 0.01)
        .sort((a, b) => a.expectedSettleDate.localeCompare(b.expectedSettleDate)),
    [claims]
  );

  const selectedClaim = useMemo(
    () => pendingClaims.find((c) => c.id === selectedClaimId) || null,
    [pendingClaims, selectedClaimId]
  );

  const activeBanks = useMemo(() => banks.filter((b) => b.status === 'active'), [banks]);
  const bankBalances = useMemo(
    () => buildBankBalanceMap(banks, cashBookEntries),
    [banks, cashBookEntries]
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || undefined,
    [products, selectedProductId]
  );

  const companyOptions = useMemo(() => {
    const list: Array<{ id: string; label: string; isVendor: boolean }> = [];
    const seen = new Set<string>();
    for (const v of vendors) {
      const label = (v.company || v.name || '').trim();
      if (!label) continue;
      seen.add(label.toUpperCase());
      list.push({ id: v.id, label, isVendor: true });
    }
    for (const c of companies) {
      const clean = (c || '').trim();
      if (!clean || seen.has(clean.toUpperCase())) continue;
      seen.add(clean.toUpperCase());
      list.push({ id: `co:${clean}`, label: clean, isVendor: false });
    }
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [vendors, companies]);

  const syncCompanyFromClaim = (claim: CustomerClaim) => {
    const targetUpper = (claim.company || '').trim().toUpperCase();
    const matchedVendor = vendors.find(
      (v) =>
        (v.company || '').trim().toUpperCase() === targetUpper ||
        (v.name || '').trim().toUpperCase() === targetUpper
    );
    if (matchedVendor) {
      setSelectedVendorId(matchedVendor.id);
      setReceivedCompanyName(matchedVendor.company || matchedVendor.name);
      return;
    }
    if (claim.company) {
      setSelectedVendorId(`co:${claim.company}`);
      setReceivedCompanyName(claim.company);
    } else {
      setSelectedVendorId('');
      setReceivedCompanyName('');
    }
  };

  // Pre-select claim when jumped from Customer Claims view
  useEffect(() => {
    if (initialClaimId) {
      const target = pendingClaims.find((c) => c.id === initialClaimId);
      if (target) {
        setSelectedClaimId(target.id);
        setAmount(String(target.remainingAmount));
        syncCompanyFromClaim(target);
      }
      onClearInitialClaim?.();
    }
  }, [initialClaimId, pendingClaims, onClearInitialClaim]);

  // Auto-calculate settlement amount when replacement stock qty/rate changes
  const stockValue = useMemo(
    () => computeReplacementStockValue(Number(stockQty) || 0, Number(stockUnitRate) || 0),
    [stockQty, stockUnitRate]
  );

  useEffect(() => {
    if (settlementType === 'replacement_stock' && stockValue > 0) {
      setAmount(String(stockValue));
    }
  }, [settlementType, stockValue]);

  const totals = useMemo(
    () => summarizeClaims(claims, settlements, todayIso),
    [claims, settlements, todayIso]
  );

  const filteredSettlements = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return settlements.filter((s) => {
      if (typeFilter !== 'ALL' && s.settlementType !== typeFilter) return false;
      if (
        companyFilter !== 'ALL' &&
        (s.company || '').toUpperCase() !== companyFilter &&
        (s.vendorName || '').toUpperCase() !== companyFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${s.settlementNumber} ${s.claimNumber} ${s.customerName} ${s.vendorName || ''} ${s.company} ${s.refNo || ''} ${s.productName || ''} ${s.batchCode || ''} ${s.bankName || ''} ${s.remarks || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [settlements, typeFilter, companyFilter, searchTerm]);

  const handleSelectClaim = (claimId: string) => {
    setSelectedClaimId(claimId);
    const c = pendingClaims.find((x) => x.id === claimId);
    if (c) {
      if (settlementType !== 'replacement_stock') {
        setAmount(String(c.remainingAmount));
      }
      syncCompanyFromClaim(c);
    }
    setFeedback(null);
  };

  const handleSelectProduct = (productId: string) => {
    setSelectedProductId(productId);
    const p = products.find((x) => x.id === productId);
    if (p) {
      setManualProductCode(p.sku);
      setManualProductName(p.name);
      const suggestedRate = p.costPrice && p.costPrice > 0 ? p.costPrice : p.unitPrice || 0;
      if (suggestedRate > 0) setStockUnitRate(String(suggestedRate));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!selectedClaim) {
      setFeedback({ kind: 'error', text: 'Please select a pending claim to settle.' });
      return;
    }
    const effectiveCompanyName = receivedCompanyName.trim();
    if (!effectiveCompanyName) {
      setFeedback({ kind: 'error', text: 'Please select the Company from whom the claim was received.' });
      return;
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ kind: 'error', text: 'Enter a valid settlement amount greater than zero.' });
      return;
    }
    if (amt > selectedClaim.remainingAmount + 0.01) {
      setFeedback({
        kind: 'error',
        text: `Amount exceeds remaining balance (${formatMoney(selectedClaim.remainingAmount, currency)}).`,
      });
      return;
    }

    const chosenBank =
      settlementType === 'bank_refund' ? banks.find((b) => b.id === selectedBankId) : undefined;
    if (settlementType === 'bank_refund' && !chosenBank) {
      setFeedback({
        kind: 'error',
        text:
          activeBanks.length === 0
            ? 'No active bank account found. Add a bank in Banks & Ledgers first.'
            : 'Select a Bank Account for Bank Refund.',
      });
      return;
    }

    const realVendorId = selectedVendorId && !selectedVendorId.startsWith('co:') ? selectedVendorId : undefined;

    setSaving(true);
    try {
      const res = await recordClaimSettlement(actor, {
        claim: selectedClaim,
        vendorId: realVendorId,
        vendorName: effectiveCompanyName,
        settlementDate,
        settlementType,
        amount: amt,
        refNo: refNo.trim() || undefined,
        bankId: chosenBank?.id,
        bankName: chosenBank ? formatBankLabel(chosenBank) : undefined,
        product: selectedProduct,
        manualProductCode: manualProductCode.trim() || undefined,
        manualProductName: manualProductName.trim() || undefined,
        batchCode: batchCode.trim() || undefined,
        expiryDate: expiryDate || undefined,
        stockQty: Number(stockQty) || undefined,
        stockUnitRate: Number(stockUnitRate) || undefined,
        remarks: remarks.trim() || undefined,
      });

      setAmount('');
      setRefNo('');
      setSelectedProductId('');
      setManualProductCode('');
      setManualProductName('');
      setBatchCode('');
      setExpiryDate('');
      setStockQty('');
      setStockUnitRate('');
      setRemarks('');
      if (res.nextStatus === 'settled') {
        setSelectedClaimId('');
        setSelectedVendorId('');
        setReceivedCompanyName('');
      }

      const effectNote =
        settlementType === 'replacement_stock'
          ? 'Stock batch & inventory updated automatically.'
          : settlementType === 'credit_note'
          ? 'Adjusted against company credit note.'
          : settlementType === 'bank_refund'
          ? 'Bank deposit recorded in Cash Book & Bank Ledger.'
          : 'Cash inflow recorded in Cash Book.';

      setFeedback({
        kind: 'success',
        text: `Settlement ${res.settlementNumber} from ${effectiveCompanyName} posted on ${selectedClaim.claimNumber} (${formatMoney(amt, currency)}). ${effectNote}`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to post settlement.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = [
      'Settlement #',
      'Date',
      'Claim #',
      'Party',
      'Received From Company',
      'Mode',
      'Ref / Bank / Stock',
      'Amount (PKR)',
      'Remarks',
    ];
    const rows = filteredSettlements.map((s) => {
      const detail =
        s.settlementType === 'replacement_stock'
          ? `${s.productName || s.productCode || 'Item'} · B:${s.batchCode || '—'} · Qty:${s.stockQty || 0}`
          : s.settlementType === 'bank_refund'
          ? `${s.bankName || 'Bank'}${s.refNo ? ` · #${s.refNo}` : ''}`
          : s.refNo || '—';
      return [
        s.settlementNumber,
        s.settlementDate,
        s.claimNumber,
        s.customerName,
        s.vendorName || s.company,
        SETTLEMENT_TYPE_LABELS[s.settlementType],
        detail,
        Math.round(s.amount),
        s.remarks || '—',
      ];
    });
    const file = `claim_settlements_${todayIso}`;
    const title = 'Company Claim Settlements (Adjustments & Replacement Stock)';
    const subtitle = `Total Settled: ${formatMoney(totals.totalSettledAmount, currency)} · Replacement Stock: ${formatMoney(totals.stockSettledValue, currency)}`;
    if (kind === 'excel') exportReportToExcel(file, 'Settlements', headers, rows);
    else if (kind === 'pdf') exportReportToPdf(file, companyName, title, subtitle, headers, rows);
    else {
      openWhatsAppPdf({
        title,
        subtitle,
        buildFile: () => createReportPdfFile(file, companyName, title, subtitle, headers, rows),
      });
    }
  };

  const modeBadgeClass = (mode: ClaimSettlementType) => {
    switch (mode) {
      case 'replacement_stock':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'credit_note':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'bank_refund':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      default:
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    }
  };

  const selectedAging = selectedClaim ? computeClaimAging(selectedClaim, todayIso) : null;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-amber-200 rounded-xl p-5">
          <div className="text-xs font-medium text-amber-800">Pending to Settle</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {formatMoney(totals.totalPendingAmount, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">
            {pendingClaims.length} open claim(s) awaiting company
          </div>
        </div>

        <div className="bg-white border border-emerald-200 rounded-xl p-5">
          <div className="text-xs font-medium text-emerald-800">Cash / Bank Refunds</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {formatMoney(totals.cashBankSettledValue, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Auto-posted to Cash Book / Bank</div>
        </div>

        <div className="bg-white border border-indigo-200 rounded-xl p-5">
          <div className="text-xs font-medium text-indigo-800">Credit Note Adjustments</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-indigo-700 tabular-nums">
            {formatMoney(totals.creditNoteSettledValue, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Company CN / bill adjustments</div>
        </div>

        <div className="bg-white border border-purple-200 rounded-xl p-5">
          <div className="text-xs font-medium text-purple-800">Replacement Stock Received</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-purple-700 tabular-nums">
            {formatMoney(totals.stockSettledValue, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Auto-added to Stock Batches &amp; Qty</div>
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Settlement Form */}
        {canManage && (
          <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Record Claim Adjustment / Stock Replacement
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Settle pending claims (20–30 days later) via Credit Note, Cash/Bank, or Free Stock
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Select Pending Claim
                </label>
                <select
                  value={selectedClaimId}
                  onChange={(e) => handleSelectClaim(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Choose open claim ({pendingClaims.length}) —</option>
                  {pendingClaims.map((c) => {
                    const ag = computeClaimAging(c, todayIso);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.claimNumber} · {c.customerName} ({c.company}) — Rem: {formatMoney(c.remainingAmount, currency)} [{ag.daysOpen}d]
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedClaim && selectedAging && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-900">
                      {selectedClaim.claimNumber} · {selectedClaim.company}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        selectedAging.bucket === 'overdue'
                          ? 'bg-red-100 text-red-700'
                          : selectedAging.bucket === 'due_window'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {selectedAging.label}
                    </span>
                  </div>
                  <div className="text-slate-700 font-medium">{selectedClaim.customerName}</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1">
                    <span>Total: <strong className="text-slate-800">{formatMoney(selectedClaim.claimAmount, currency)}</strong></span>
                    <span>Settled: <strong className="text-emerald-700">{formatMoney(selectedClaim.settledAmount, currency)}</strong></span>
                    <span>Remaining: <strong className="text-amber-700">{formatMoney(selectedClaim.remainingAmount, currency)}</strong></span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Received From Company *
                </label>
                <select
                  value={selectedVendorId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedVendorId(val);
                    const opt = companyOptions.find((o) => o.id === val);
                    setReceivedCompanyName(opt ? opt.label : '');
                  }}
                  required
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Select Company (Claim Received From) —</option>
                  {companyOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10px] text-slate-500">
                  Jis company se claim receive / adjust ho raha hai uska naam zaroori hai.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Settlement Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ['credit_note', 'Credit Note', FileCheck2],
                    ['replacement_stock', 'Company Stock', PackagePlus],
                    ['bank_refund', 'Bank Refund', Building2],
                    ['cash_refund', 'Cash Refund', Banknote],
                  ] as const).map(([mode, label, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSettlementType(mode)}
                      className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                        settlementType === mode
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Settlement Date
                  </label>
                  <input
                    type="date"
                    value={settlementDate}
                    onChange={(e) => setSettlementDate(e.target.value)}
                    required
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {settlementType === 'credit_note'
                      ? 'Credit Note #'
                      : settlementType === 'replacement_stock'
                      ? 'Stock DC / Inv #'
                      : 'Cheque / Slip / Ref #'}
                  </label>
                  <input
                    type="text"
                    value={refNo}
                    onChange={(e) => setRefNo(e.target.value)}
                    placeholder="Optional ref #"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {settlementType === 'bank_refund' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700">Deposit Bank Account</label>
                    <button
                      type="button"
                      onClick={onOpenBanks}
                      className="text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      + Manage Banks
                    </button>
                  </div>
                  <select
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                    required
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">— Select Bank Account —</option>
                    {activeBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {formatBankLabel(b)} (Bal: {formatMoney(bankBalances.get(b.id) ?? b.openingBalance, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {settlementType === 'replacement_stock' && (
                <div className="p-3 bg-purple-50/60 border border-purple-200 rounded-lg space-y-2.5">
                  <div className="text-[11px] font-semibold text-purple-900">
                    Free / Replacement Stock Details (Auto-adds to Inventory)
                  </div>
                  <select
                    value={selectedProductId}
                    onChange={(e) => handleSelectProduct(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-purple-200 rounded-lg"
                  >
                    <option value="">— Pick Catalog Product (or enter manually below) —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name} (Stock: {p.stockQty})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={manualProductCode}
                      onChange={(e) => setManualProductCode(e.target.value)}
                      placeholder="Prod Code *"
                      required
                      className="px-2 py-1.5 text-xs bg-white border border-purple-200 rounded"
                    />
                    <input
                      type="text"
                      value={manualProductName}
                      onChange={(e) => setManualProductName(e.target.value)}
                      placeholder="Prod Name"
                      className="px-2 py-1.5 text-xs bg-white border border-purple-200 rounded"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={batchCode}
                      onChange={(e) => setBatchCode(e.target.value)}
                      placeholder="Batch # *"
                      required
                      className="px-2 py-1.5 text-xs bg-white border border-purple-200 rounded"
                    />
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      title="Expiry Date"
                      className="px-2 py-1.5 text-xs bg-white border border-purple-200 rounded"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={stockQty}
                      onChange={(e) => setStockQty(e.target.value)}
                      placeholder="Received Qty *"
                      required
                      className="px-2 py-1.5 text-xs bg-white border border-purple-200 rounded"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={stockUnitRate}
                      onChange={(e) => setStockUnitRate(e.target.value)}
                      placeholder="Unit Rate (PKR)"
                      className="px-2 py-1.5 text-xs bg-white border border-purple-200 rounded"
                    />
                  </div>
                  {stockValue > 0 && (
                    <div className="text-[11px] font-mono text-purple-900">
                      Calculated Stock Value: <strong>{formatMoney(stockValue, currency)}</strong>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">
                    Settled Amount ({currency})
                  </label>
                  {selectedClaim && (
                    <button
                      type="button"
                      onClick={() => setAmount(String(selectedClaim.remainingAmount))}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline"
                    >
                      Full Bal ({formatMoney(selectedClaim.remainingAmount, currency)})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                  placeholder="Enter adjusted / received value"
                  className="w-full px-3 py-2 text-sm font-mono font-semibold bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  maxLength={400}
                  placeholder="Company approval note, adjustment details..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={saving || !selectedClaim}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                {saving
                  ? 'Posting Settlement...'
                  : settlementType === 'replacement_stock'
                  ? 'Receive Stock & Settle Claim'
                  : 'Post Claim Settlement'}
              </button>
            </form>
          </section>
        )}

        {/* Settlements History */}
        <section className={`${canManage ? 'xl:col-span-7' : 'xl:col-span-12'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Settlement History</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                All company adjustments, refunds &amp; free replacement stock receipts
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExport('excel')}
                disabled={filteredSettlements.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={filteredSettlements.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => handleExport('whatsapp')}
                disabled={filteredSettlements.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp PDF
              </button>
            </div>
          </div>

          <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search STL #, claim #, party, batch..."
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
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ClaimSettlementType)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Modes</option>
              {Object.entries(SETTLEMENT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>

          {filteredSettlements.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No claim settlements recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">STL # / Date</th>
                    <th className="py-2.5 px-3 font-medium">Claim &amp; Party</th>
                    <th className="py-2.5 px-3 font-medium">Mode</th>
                    <th className="py-2.5 px-3 font-medium">Ref / Stock Detail</th>
                    <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredSettlements.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50 align-top">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">{s.settlementNumber}</div>
                        <div className="text-[11px] text-slate-500">{s.settlementDate}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-[11px] font-semibold text-blue-800">
                          From: {s.vendorName || s.company}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {s.claimNumber}
                        </div>
                        <div className="font-medium text-slate-900">{s.customerName}</div>
                        {s.remarks && (
                          <div className="text-[11px] text-slate-400 line-clamp-1">{s.remarks}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-semibold ${modeBadgeClass(s.settlementType)}`}>
                          {SETTLEMENT_TYPE_LABELS[s.settlementType]}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600">
                        {s.settlementType === 'replacement_stock' ? (
                          <div>
                            <div className="font-medium text-purple-900">
                              {s.productName || s.productCode}
                            </div>
                            <div>
                              Batch: {s.batchCode} · Qty: {s.stockQty}
                              {s.expiryDate ? ` · Exp: ${s.expiryDate}` : ''}
                            </div>
                          </div>
                        ) : s.settlementType === 'bank_refund' ? (
                          <div>
                            <div className="font-medium text-blue-800">{s.bankName || 'Bank'}</div>
                            {s.refNo && <div>Ref: #{s.refNo}</div>}
                          </div>
                        ) : (
                          <span>{s.refNo || '—'}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatMoney(s.amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
