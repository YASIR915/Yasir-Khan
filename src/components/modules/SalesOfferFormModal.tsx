import React, { useMemo, useState } from 'react';
import { CalendarClock, Plus, Search, X } from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DistributionSale,
  Product,
  SalesOffer,
  SalesOfferScope,
  SalesOfferType,
  SalesRep,
  SalesmanDocument,
  StockBatch,
} from '../../types/erp';
import {
  OFFER_TYPE_LABELS,
  formatOfferRuleSummary,
  normalizeExpiryMonth,
  parseBatchList,
  parseExpiryList,
} from '../../lib/salesOffersEngine';
import { createSalesOffer } from '../../lib/salesOffersService';
import type { ActorContext } from '../../lib/erpService';

export interface OfferCustomerOption {
  key: string;
  id: string;
  code: string;
  name: string;
}

interface SalesOfferFormModalProps {
  open: boolean;
  onClose: () => void;
  defaultScope: SalesOfferScope;
  canApprove: boolean;
  actor: ActorContext;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  distributionSales?: DistributionSale[];
  products: Product[];
  stockBatches?: StockBatch[];
  salesReps?: SalesRep[];
  salesmen?: SalesmanDocument[];
  onSaved: (created: SalesOffer) => Promise<void> | void;
}

export function buildOfferCustomerOptions(
  customers: Customer[],
  distributionSales: DistributionSale[] = []
): OfferCustomerOption[] {
  const map = new Map<string, OfferCustomerOption>();
  for (const c of customers) {
    const code = (c.custCode || '').trim();
    const name = (c.company || c.name || '').trim();
    if (!name) continue;
    map.set(`cust:${c.id}`, { key: `cust:${c.id}`, id: c.id, code, name });
  }
  const existingNames = new Set(Array.from(map.values()).map((x) => x.name.toLowerCase()));
  for (const s of distributionSales) {
    const name = (s.custName || '').trim();
    if (!name || existingNames.has(name.toLowerCase())) continue;
    existingNames.add(name.toLowerCase());
    const code = (s.custCode || '').trim();
    const key = `dist:${code}:${name}`;
    map.set(key, { key, id: '', code, name });
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function SalesOfferFormModal({
  open,
  onClose,
  defaultScope,
  canApprove,
  actor,
  currency,
  companies,
  customers,
  distributionSales = [],
  products,
  stockBatches = [],
  salesReps = [],
  salesmen = [],
  onSaved,
}: SalesOfferFormModalProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const defaultValidTo = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  }, []);

  const [offerScope, setOfferScope] = useState<SalesOfferScope>(defaultScope);
  const [offerType, setOfferType] = useState<SalesOfferType>(
    defaultScope === 'expiry_batch' ? 'bonus_approval' : 'trade_offer'
  );
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState(defaultScope === 'expiry_batch' ? companies[0] || 'ALL' : 'ALL');
  const [validFrom, setValidFrom] = useState(todayIso);
  const [validTo, setValidTo] = useState(defaultValidTo);
  const [minQty, setMinQty] = useState('1');
  const [bonusQty, setBonusQty] = useState('');
  const [discountPct, setDiscountPct] = useState('');
  const [flatDiscountAmount, setFlatDiscountAmount] = useState('');
  const [specialRate, setSpecialRate] = useState('');
  const [maxQtyPerDay, setMaxQtyPerDay] = useState('');
  const [maxQtyPerMonth, setMaxQtyPerMonth] = useState('');
  const [maxQtyTotal, setMaxQtyTotal] = useState('');
  const [maxUsageCount, setMaxUsageCount] = useState('');
  const [salesmanName, setSalesmanName] = useState('');
  const [remarks, setRemarks] = useState('');
  const [autoApprove, setAutoApprove] = useState(false);

  // Multi-Customer & Multi-Item
  const [selectedCustKeys, setSelectedCustKeys] = useState<string[]>([]);
  const [custSearch, setCustSearch] = useState('');
  const [selectedProdIds, setSelectedProdIds] = useState<string[]>([]);
  const [prodSearch, setProdSearch] = useState('');
  const [filterProdByCompany, setFilterProdByCompany] = useState(true);

  // Expiry / Batch targeting
  const [targetExpiries, setTargetExpiries] = useState<string[]>([]);
  const [expiryMonthInput, setExpiryMonthInput] = useState('');
  const [expiryTextInput, setExpiryTextInput] = useState('');
  const [targetBatches, setTargetBatches] = useState<string[]>([]);
  const [batchTextInput, setBatchTextInput] = useState('');
  const [companyMailRef, setCompanyMailRef] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const customerOptions = useMemo(
    () => buildOfferCustomerOptions(customers, distributionSales),
    [customers, distributionSales]
  );

  const filteredCustomers = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    if (!q) return customerOptions.slice(0, 80);
    return customerOptions
      .filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(q))
      .slice(0, 80);
  }, [customerOptions, custSearch]);

  const sortedProducts = useMemo(
    () => [...products].sort((a, b) => a.name.localeCompare(b.name)),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    const compLow = company.trim().toLowerCase();
    return sortedProducts.filter((p) => {
      if (filterProdByCompany && compLow && compLow !== 'all') {
        const cat = (p.category || '').trim().toLowerCase();
        if (cat && !cat.includes(compLow)) return false;
      }
      if (!q) return true;
      return `${p.sku} ${p.name} ${p.category || ''}`.toLowerCase().includes(q);
    });
  }, [sortedProducts, prodSearch, company, filterProdByCompany]);

  const availableExpiriesFromStock = useMemo(() => {
    const compLow = company.trim().toLowerCase();
    const set = new Set<string>();
    for (const b of stockBatches) {
      if ((Number(b.closingUnits) || 0) <= 0) continue;
      if (compLow && compLow !== 'all' && (b.company || '').trim().toLowerCase() !== compLow) {
        continue;
      }
      const norm = normalizeExpiryMonth(b.expiryDate);
      if (norm) set.add(norm);
    }
    return Array.from(set).sort((a, b) => {
      const [am, ay] = a.split('-').map(Number);
      const [bm, by] = b.split('-').map(Number);
      return ay !== by ? ay - by : am - bm;
    });
  }, [stockBatches, company]);

  const availableBatchesFromStock = useMemo(() => {
    const compLow = company.trim().toLowerCase();
    const selectedCodeSet = new Set(
      selectedProdIds
        .map((id) => products.find((p) => p.id === id)?.sku.toLowerCase())
        .filter(Boolean) as string[]
    );
    const set = new Set<string>();
    for (const b of stockBatches) {
      if ((Number(b.closingUnits) || 0) <= 0) continue;
      if (compLow && compLow !== 'all' && (b.company || '').trim().toLowerCase() !== compLow) {
        continue;
      }
      if (selectedCodeSet.size > 0 && !selectedCodeSet.has((b.prodCode || '').toLowerCase())) {
        continue;
      }
      if (targetExpiries.length > 0) {
        const norm = normalizeExpiryMonth(b.expiryDate);
        if (!norm || !targetExpiries.includes(norm)) continue;
      }
      if (b.batchCode?.trim()) set.add(b.batchCode.trim().toUpperCase());
    }
    return Array.from(set).sort().slice(0, 20);
  }, [stockBatches, company, selectedProdIds, products, targetExpiries]);

  const salesmanOptions = useMemo(() => {
    const set = new Set<string>();
    for (const sm of salesmen) {
      if (sm.name?.trim()) set.add(sm.name.trim());
    }
    for (const r of salesReps) {
      if (r.repName?.trim()) set.add(r.repName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [salesmen, salesReps]);

  const previewRuleText = useMemo(
    () =>
      formatOfferRuleSummary({
        minQty: Math.max(1, Math.floor(Number(minQty) || 1)),
        bonusQty: Math.max(0, Math.floor(Number(bonusQty) || 0)),
        discountPct: Number(discountPct) || 0,
        flatDiscountAmount: Number(flatDiscountAmount) || 0,
        specialRate: Number(specialRate) > 0 ? Number(specialRate) : undefined,
        maxQtyPerDay: Number(maxQtyPerDay) > 0 ? Math.floor(Number(maxQtyPerDay)) : undefined,
        maxQtyPerMonth: Number(maxQtyPerMonth) > 0 ? Math.floor(Number(maxQtyPerMonth)) : undefined,
        maxQtyTotal: Number(maxQtyTotal) > 0 ? Math.floor(Number(maxQtyTotal)) : undefined,
        targetExpiries: offerScope === 'expiry_batch' ? targetExpiries : undefined,
      }),
    [
      minQty,
      bonusQty,
      discountPct,
      flatDiscountAmount,
      specialRate,
      maxQtyPerDay,
      maxQtyPerMonth,
      maxQtyTotal,
      offerScope,
      targetExpiries,
    ]
  );

  if (!open) return null;

  const toggleCust = (key: string) => {
    setSelectedCustKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleProd = (id: string) => {
    setSelectedProdIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const addExpiryChip = (raw: string) => {
    const parsed = parseExpiryList(raw);
    if (parsed.length === 0) return;
    setTargetExpiries((prev) => Array.from(new Set([...prev, ...parsed])).slice(0, 30));
  };

  const addBatchChip = (raw: string) => {
    const parsed = parseBatchList(raw);
    if (parsed.length === 0) return;
    setTargetBatches((prev) => Array.from(new Set([...prev, ...parsed])).slice(0, 40));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    // Include any un-clicked text still in expiry/batch inputs
    const mergedExpiries = Array.from(
      new Set([...targetExpiries, ...parseExpiryList(expiryTextInput)])
    ).slice(0, 30);
    const mergedBatches = Array.from(
      new Set([...targetBatches, ...parseBatchList(batchTextInput)])
    ).slice(0, 40);

    if (offerScope === 'expiry_batch' && mergedExpiries.length === 0 && mergedBatches.length === 0) {
      setFormError('Add at least one Target Expiry Month (e.g. 04-2027) or Batch Code.');
      return;
    }

    const pickedCusts = selectedCustKeys
      .map((k) => customerOptions.find((c) => c.key === k))
      .filter(Boolean) as OfferCustomerOption[];
    const pickedProds = selectedProdIds
      .map((id) => products.find((p) => p.id === id))
      .filter(Boolean) as Product[];

    setSaving(true);
    try {
      const created = await createSalesOffer(actor, {
        title,
        offerType,
        offerScope,
        company,
        customerId: pickedCusts.length === 1 ? pickedCusts[0].id || undefined : undefined,
        customerCode: pickedCusts.length === 1 ? pickedCusts[0].code || undefined : undefined,
        customerName: pickedCusts.length === 1 ? pickedCusts[0].name : undefined,
        customerIds: pickedCusts.map((c) => c.id || c.key).filter(Boolean),
        customerNames: pickedCusts.map((c) => c.name),
        productId: pickedProds.length === 1 ? pickedProds[0].id : undefined,
        productCode: pickedProds.length === 1 ? pickedProds[0].sku : undefined,
        productName: pickedProds.length === 1 ? pickedProds[0].name : undefined,
        productIds: pickedProds.map((p) => p.id),
        productCodes: pickedProds.map((p) => p.sku),
        productNames: pickedProds.map((p) => p.name),
        targetExpiries: offerScope === 'expiry_batch' ? mergedExpiries : undefined,
        targetBatches: offerScope === 'expiry_batch' ? mergedBatches : undefined,
        companyMailRef: offerScope === 'expiry_batch' ? companyMailRef : undefined,
        validFrom,
        validTo: validTo || undefined,
        minQty: Number(minQty) || 1,
        bonusQty: Number(bonusQty) || 0,
        discountPct: Number(discountPct) || 0,
        flatDiscountAmount: Number(flatDiscountAmount) || 0,
        specialRate: Number(specialRate) > 0 ? Number(specialRate) : undefined,
        maxQtyPerDay: Number(maxQtyPerDay) > 0 ? Number(maxQtyPerDay) : undefined,
        maxQtyPerMonth: Number(maxQtyPerMonth) > 0 ? Number(maxQtyPerMonth) : undefined,
        maxQtyTotal: Number(maxQtyTotal) > 0 ? Number(maxQtyTotal) : undefined,
        maxUsageCount: Number(maxUsageCount) > 0 ? Number(maxUsageCount) : undefined,
        salesmanName: salesmanName || undefined,
        remarks: remarks || undefined,
        autoApprove: canApprove && autoApprove,
      });
      await onSaved(created);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save sales offer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-20">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {offerScope === 'expiry_batch'
                ? 'New Expiry / Batch Stock Offer'
                : canApprove
                  ? 'Create Sales Offer / Approval'
                  : 'Submit Discount / Bonus Request'}
            </h3>
            <p className="text-xs text-slate-500">
              Auto-numbered <span className="font-mono">OFR-YYYY-0001</span> · Supports multiple customers, multiple items &amp; Day/Month/Total caps
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {formError && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              {formError}
            </div>
          )}

          {/* Scope switcher */}
          <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setOfferScope('general')}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors ${
                offerScope === 'general'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              General Sales / Discount Offer
            </button>
            <button
              type="button"
              onClick={() => setOfferScope('expiry_batch')}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 ${
                offerScope === 'expiry_batch'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Expiry / Batch Stock Offer
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Offer Type</label>
              <select
                value={offerType}
                onChange={(e) => setOfferType(e.target.value as SalesOfferType)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                {Object.entries(OFFER_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
              <select
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">ALL Companies</option>
                {companies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Offer / Approval Title *
            </label>
            <input
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                offerScope === 'expiry_batch'
                  ? 'e.g. Company Mail Offer: 10+2 Bonus ONLY on 04-2027 & 05-2027 Stock'
                  : 'e.g. Monthly Cap 100 Packs · 10% Discount'
              }
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>

          {/* Expiry / Batch Stock Rule Section */}
          {offerScope === 'expiry_batch' && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-amber-900 inline-flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-amber-700" />
                  <span>Target Expiry Months &amp; Batches (Company Mail Rule)</span>
                </div>
                <span className="text-[10px] font-medium text-amber-800">
                  Only matching stock gets bonus / discount
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-amber-900 mb-1">
                    Pick Month &amp; Add (e.g. 04-2027)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="month"
                      value={expiryMonthInput}
                      onChange={(e) => setExpiryMonthInput(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (expiryMonthInput) {
                          addExpiryChip(expiryMonthInput);
                          setExpiryMonthInput('');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-amber-700 text-white hover:bg-amber-800 rounded-lg"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-amber-900 mb-1">
                    Or Type Multiple (e.g. 04-2027, 05-2027)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={expiryTextInput}
                      onChange={(e) => setExpiryTextInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addExpiryChip(expiryTextInput);
                          setExpiryTextInput('');
                        }
                      }}
                      placeholder="04-2027, 05-2027"
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addExpiryChip(expiryTextInput);
                        setExpiryTextInput('');
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 rounded-lg"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              {targetExpiries.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {targetExpiries.map((exp) => (
                    <span
                      key={exp}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono font-bold bg-amber-700 text-white rounded"
                    >
                      {exp}
                      <button
                        type="button"
                        onClick={() => setTargetExpiries((prev) => prev.filter((x) => x !== exp))}
                        className="opacity-80 hover:opacity-100"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {availableExpiriesFromStock.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-medium text-amber-800">
                    Quick Pick from Current Stock Expiries:
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {availableExpiriesFromStock.slice(0, 14).map((exp) => {
                      const picked = targetExpiries.includes(exp);
                      return (
                        <button
                          key={exp}
                          type="button"
                          onClick={() =>
                            setTargetExpiries((prev) =>
                              picked ? prev.filter((x) => x !== exp) : [...prev, exp]
                            )
                          }
                          className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                            picked
                              ? 'bg-amber-700 text-white border-amber-700'
                              : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-100'
                          }`}
                        >
                          {exp}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-medium text-amber-900 mb-1">
                    Specific Batch Codes (Optional)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={batchTextInput}
                      onChange={(e) => setBatchTextInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addBatchChip(batchTextInput);
                          setBatchTextInput('');
                        }
                      }}
                      placeholder="e.g. B-101, LK-44"
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg font-mono uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addBatchChip(batchTextInput);
                        setBatchTextInput('');
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 rounded-lg"
                    >
                      Add
                    </button>
                  </div>
                  {targetBatches.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {targetBatches.map((bc) => (
                        <span
                          key={bc}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-800 text-white rounded"
                        >
                          {bc}
                          <button
                            type="button"
                            onClick={() => setTargetBatches((prev) => prev.filter((x) => x !== bc))}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  {availableBatchesFromStock.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {availableBatchesFromStock.slice(0, 8).map((bc) => (
                        <button
                          key={bc}
                          type="button"
                          onClick={() =>
                            setTargetBatches((prev) =>
                              prev.includes(bc) ? prev.filter((x) => x !== bc) : [...prev, bc]
                            )
                          }
                          className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                            targetBatches.includes(bc)
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-amber-300 hover:bg-amber-100'
                          }`}
                        >
                          {bc}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-amber-900 mb-1">
                    Company Email / Circular Ref #
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={companyMailRef}
                    onChange={(e) => setCompanyMailRef(e.target.value)}
                    placeholder="e.g. Lisko Mail 21-Dec / Circular #12"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Multi-Customer & Multi-Item Pickers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Multiple Customers */}
            <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/60">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Customers / Parties{' '}
                  <span className="font-mono text-[11px] text-slate-500">
                    ({selectedCustKeys.length === 0 ? 'All' : `${selectedCustKeys.length} selected`})
                  </span>
                </span>
                {selectedCustKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCustKeys([])}
                    className="text-[10px] font-medium text-rose-600 hover:underline"
                  >
                    Clear (All)
                  </button>
                )}
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={custSearch}
                  onChange={(e) => setCustSearch(e.target.value)}
                  placeholder="Search & tick multiple customers..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              {selectedCustKeys.length > 0 && (
                <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                  {selectedCustKeys.map((k) => {
                    const opt = customerOptions.find((c) => c.key === k);
                    if (!opt) return null;
                    return (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-slate-900 text-white rounded"
                      >
                        <span className="truncate max-w-[140px]">{opt.name}</span>
                        <button type="button" onClick={() => toggleCust(k)}>
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                {filteredCustomers.length === 0 ? (
                  <div className="p-3 text-[11px] text-slate-400 text-center">No matching customers</div>
                ) : (
                  filteredCustomers.map((c) => {
                    const checked = selectedCustKeys.includes(c.key);
                    return (
                      <label
                        key={c.key}
                        className={`flex items-center gap-2 px-2.5 py-1.5 text-[11px] cursor-pointer hover:bg-slate-50 ${
                          checked ? 'bg-blue-50/70' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCust(c.key)}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate flex-1 text-slate-800">{c.name}</span>
                        {c.code && (
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">{c.code}</span>
                        )}
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Multiple Products / Items */}
            <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/60">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Products / Items{' '}
                  <span className="font-mono text-[11px] text-slate-500">
                    ({selectedProdIds.length === 0 ? 'All' : `${selectedProdIds.length} selected`})
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  {company !== 'ALL' && (
                    <label className="inline-flex items-center gap-1 text-[10px] text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={filterProdByCompany}
                        onChange={(e) => setFilterProdByCompany(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>{company} only</span>
                    </label>
                  )}
                  {selectedProdIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedProdIds([])}
                      className="text-[10px] font-medium text-rose-600 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={prodSearch}
                  onChange={(e) => setProdSearch(e.target.value)}
                  placeholder="Search SKU or name & tick multiple..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              {selectedProdIds.length > 0 && (
                <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                  {selectedProdIds.map((id) => {
                    const p = products.find((item) => item.id === id);
                    if (!p) return null;
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-emerald-700 text-white rounded"
                      >
                        <span className="font-mono">{p.sku}</span>
                        <button type="button" onClick={() => toggleProd(id)}>
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                {filteredProducts.length === 0 ? (
                  <div className="p-3 text-[11px] text-slate-400 text-center">No matching products</div>
                ) : (
                  filteredProducts.map((p) => {
                    const checked = selectedProdIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`flex items-center gap-2 px-2.5 py-1.5 text-[11px] cursor-pointer hover:bg-slate-50 ${
                          checked ? 'bg-emerald-50/70' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProd(p.id)}
                          className="rounded border-slate-300"
                        />
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">{p.sku}</span>
                        <span className="truncate flex-1 text-slate-800">{p.name}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Dates & Offer Terms */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Valid From *</label>
              <input
                type="date"
                required
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Valid To</label>
              <input
                type="date"
                value={validTo}
                onChange={(e) => setValidTo(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Min Qty</label>
              <input
                type="number"
                min="1"
                step="1"
                value={minQty}
                onChange={(e) => setMinQty(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bonus Qty</label>
              <input
                type="number"
                min="0"
                step="1"
                value={bonusQty}
                onChange={(e) => setBonusQty(e.target.value)}
                placeholder="0"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Discount %</label>
              <input
                type="number"
                min="0"
                max="100"
                step="any"
                value={discountPct}
                onChange={(e) => setDiscountPct(e.target.value)}
                placeholder="0"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Flat Disc ({currency})
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={flatDiscountAmount}
                onChange={(e) => setFlatDiscountAmount(e.target.value)}
                placeholder="0"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Special Rate ({currency})
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={specialRate}
                onChange={(e) => setSpecialRate(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Max Invoices</label>
              <input
                type="number"
                min="1"
                step="1"
                value={maxUsageCount}
                onChange={(e) => setMaxUsageCount(e.target.value)}
                placeholder="Unlimited"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Quantity Capping Section */}
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2.5">
            <div>
              <div className="text-xs font-bold text-blue-950">
                Maximum Qty Capping (Optional)
              </div>
              <p className="text-[11px] text-blue-800">
                Example: Monthly cap <strong>100 packs</strong> — first 100 packs get offer discount/bonus, any extra qty automatically bills at regular <strong>TP</strong>.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-blue-900 mb-1">
                  Max Qty / Day
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={maxQtyPerDay}
                  onChange={(e) => setMaxQtyPerDay(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-blue-900 mb-1">
                  Max Qty / Month
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={maxQtyPerMonth}
                  onChange={(e) => setMaxQtyPerMonth(e.target.value)}
                  placeholder="e.g. 100"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-blue-900 mb-1">
                  Max Qty Total
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={maxQtyTotal}
                  onChange={(e) => setMaxQtyTotal(e.target.value)}
                  placeholder="Unlimited"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-emerald-800 font-medium">Terms Preview:</span>
            <span className="font-mono font-semibold text-emerald-900">{previewRuleText}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Salesman / MR (Optional)
              </label>
              <select
                value={salesmanName}
                onChange={(e) => setSalesmanName(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="">— Select —</option>
                {salesmanOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                maxLength={400}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Reason, competitor rate, approval ref..."
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {canApprove && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
              <input
                type="checkbox"
                checked={autoApprove}
                onChange={(e) => setAutoApprove(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Approve Immediately (skip pending queue)</span>
            </label>
          )}

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
            >
              {saving
                ? 'Saving...'
                : canApprove && autoApprove
                  ? 'Save & Approve'
                  : 'Submit for Approval'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
