import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Eye,
  Lock,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AvailabilityDocument,
  AvailabilityStatus,
  CCVDocument,
  CCVInvoiceLock,
  Customer,
  InvoiceStatus,
  ItemNetRate,
  OrgSettings,
  Product,
  SalesmanDocument,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { formatMoney, rbac } from '../../lib/rbac';
import { ActorContext, createInvoiceWithItems } from '../../lib/erpService';
import {
  cancelAvailabilityDoc,
  createAvailabilityDoc,
  recordAvailabilityConversion,
} from '../../lib/availabilityService';
import {
  calculateAvailabilityTotals,
  getPendingSummary,
  getRemainingAvailabilityItems,
  isAvailabilityCcvEligible,
  validateConversionSelection,
} from '../../lib/availabilityEngine';
import { resolveLockedBatchForProduct } from '../../lib/batchLock';
import { checkBillSummaryDeleteProtection, resolveAvailabilityClosedCcv } from '../../lib/ccvEngine';
import { checkNarcoticsSaleLock, isItemNarcotic } from '../../lib/narcoticsEngine';
import { checkStockBatchExpiryLines, validateStockLine } from '../../lib/batchExpiryGuard';
import { SearchableSelect } from '../SearchableSelect';

interface DraftAvailLine {
  productId: string;
  batchNo: string;
  expiryDate: string;
  batchExp: string;
  mrp: number;
  unitPrice: number;
  quantity: number;
  bonus: number;
  cartons: number;
  discountAmount: number;
}

interface AvailabilityViewProps {
  mode: 'availability' | 'sales_from_availability';
  role: UserRole;
  actor: ActorContext;
  settings: OrgSettings;
  customers: Customer[];
  products: Product[];
  itemRates?: ItemNetRate[];
  stockBatches: StockBatch[];
  salesmen: SalesmanDocument[];
  availabilities: AvailabilityDocument[];
  ccvs?: CCVDocument[];
  ccvInvoiceLocks?: CCVInvoiceLock[];
  onReload: () => Promise<void>;
  onJumpToConvert?: (availId: string) => void;
  preselectedAvailId?: string;
  onClearPreselected?: () => void;
}

const EMPTY_LINE: DraftAvailLine = {
  productId: '',
  batchNo: '',
  expiryDate: '',
  batchExp: '',
  mrp: 0,
  unitPrice: 0,
  quantity: 1,
  bonus: 0,
  cartons: 0,
  discountAmount: 0,
};

function statusLabel(status: AvailabilityStatus): string {
  if (status === 'pending') return 'Pending';
  if (status === 'partial') return 'Partial (Pending)';
  if (status === 'converted') return 'Converted to Sale';
  return 'Cancelled';
}

function statusClass(status: AvailabilityStatus): string {
  if (status === 'pending') return 'text-amber-700 font-medium';
  if (status === 'partial') return 'text-blue-700 font-medium';
  if (status === 'converted') return 'text-emerald-700 font-medium';
  return 'text-red-700 font-medium';
}

export function AvailabilityView({
  mode,
  role,
  actor,
  settings,
  customers,
  products,
  itemRates = [],
  stockBatches,
  salesmen,
  availabilities,
  ccvs = [],
  ccvInvoiceLocks = [],
  onReload,
  onJumpToConvert,
  preselectedAvailId,
  onClearPreselected,
}: AvailabilityViewProps) {
  const currency = settings.currency || 'PKR';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AvailabilityStatus>('all');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Availability modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [salesmanId, setSalesmanId] = useState('');
  const [bookerId, setBookerId] = useState('');
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [taxRate, setTaxRate] = useState<number>(settings.defaultTaxRate || 0);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftAvailLine[]>([{ ...EMPTY_LINE }]);

  // View / Print slip modal
  const [viewDoc, setViewDoc] = useState<AvailabilityDocument | null>(null);

  // Conversion state (Sales from Availability)
  const [convertAvailId, setConvertAvailId] = useState(preselectedAvailId || '');
  const [soldQtyMap, setSoldQtyMap] = useState<Record<number, number>>({});
  const [convIssueDate, setConvIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [convDueDate, setConvDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  });
  const [convStatus, setConvStatus] = useState<InvoiceStatus>('issued');
  const [convNotes, setConvNotes] = useState('');

  // Sync external preselection cleanly
  const activeConvertId = preselectedAvailId || convertAvailId;
  const activeConvertDoc = useMemo(
    () => availabilities.find((a) => a.id === activeConvertId) || null,
    [availabilities, activeConvertId]
  );

  const summary = useMemo(() => getPendingSummary(availabilities), [availabilities]);

  const activeSalesmen = useMemo(
    () => salesmen.filter((s) => s.status === 'active'),
    [salesmen]
  );

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: `${c.custCode ? `${c.custCode} · ` : ''}${c.company || c.name}${c.cashOnly ? ' [CASH]' : ''}`,
        subLabel: [c.custType || 'Pharmacy', c.phone, c.address].filter(Boolean).join(' · '),
        keywords: `${c.custCode || ''} ${c.name || ''} ${c.company || ''} ${c.phone || ''} ${c.address || ''}`,
      })),
    [customers]
  );

  const productOptions = useMemo(
    () =>
      products.map((p) => {
        const narc = isItemNarcotic({ product: p, itemRates });
        return {
          value: p.id,
          label: `${p.name} (${p.sku})${narc ? ' [NARCOTIC]' : ''}`,
          subLabel: [narc ? 'NARCOTIC — License Required' : '', p.category, `Stock: ${p.stockQty ?? 0}`]
            .filter(Boolean)
            .join(' · '),
          keywords: `${p.sku || ''} ${p.name || ''} ${p.category || ''} ${narc ? 'narcotic' : ''}`,
        };
      }),
    [products, itemRates]
  );

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return availabilities
      .filter((d) => {
        if (statusFilter !== 'all' && d.status !== statusFilter) return false;
        if (q) {
          const hay = `${d.availNumber} ${d.customerName} ${d.partyCode || ''} ${d.salesmanName} ${d.ccv || ''} ${(d.convertedInvoiceNumbers || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.sequence || 0) - (a.sequence || 0));
  }, [availabilities, statusFilter, search]);

  const eligibleForConversion = useMemo(
    () =>
      availabilities
        .filter((d) => isAvailabilityCcvEligible(d))
        .sort((a, b) => (b.sequence || 0) - (a.sequence || 0)),
    [availabilities]
  );

  const openCreateModal = () => {
    setErrorMsg(null);
    setNotice(null);
    setSelectedCustomerId('');
    setSalesmanId('');
    setBookerId('');
    setIssueDate(new Date().toISOString().slice(0, 10));
    setTaxRate(settings.defaultTaxRate || 0);
    setNotes('');
    setLines([{ ...EMPTY_LINE }]);
    setShowCreateModal(true);
  };

  const handleSelectProduct = (idx: number, prodId: string) => {
    const prod = products.find((p) => p.id === prodId);
    const locked = prod ? resolveLockedBatchForProduct(prod, stockBatches, undefined) : null;
    setLines((prev) => {
      const next = [...prev];
      next[idx] = {
        ...next[idx],
        productId: prodId,
        batchNo: locked?.batchNo || '',
        expiryDate: locked?.expiryDate || '',
        batchExp: locked?.batchExp || '',
        mrp: locked?.mrp ?? prod?.mrp ?? 0,
        unitPrice: locked?.tp ?? prod?.unitPrice ?? 0,
      };
      return next;
    });
  };

  const draftTotals = useMemo(
    () => calculateAvailabilityTotals(lines, taxRate),
    [lines, taxRate]
  );

  const handleSaveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const customer = customers.find((c) => c.id === selectedCustomerId);
    if (!customer) {
      setErrorMsg('Please search and select a customer first.');
      return;
    }
    const salesman = salesmen.find((s) => s.id === salesmanId);
    if (!salesman) {
      setErrorMsg('Please select a Salesman.');
      return;
    }
    const validItems = lines
      .map((li) => {
        const prod = products.find((p) => p.id === li.productId);
        if (!prod) return null;
        return {
          product: prod,
          batchNo: li.batchNo,
          expiryDate: li.expiryDate,
          batchExp: li.batchExp,
          mrp: li.mrp,
          unitPrice: Math.max(0, Number(li.unitPrice) || 0),
          quantity: Math.max(1, Number(li.quantity) || 1),
          bonus: Math.max(0, Number(li.bonus) || 0),
          cartons: Math.max(0, Number(li.cartons) || 0),
          discountAmount: Math.max(0, Number(li.discountAmount) || 0),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (validItems.length === 0) {
      setErrorMsg('Please search and select an item on at least one line.');
      return;
    }

    const batchCheck = checkStockBatchExpiryLines(
      'AVAILABILITY',
      validItems.map((it) => ({
        itemName: it.product.name,
        batchNo: it.batchNo,
        expiryDate: it.expiryDate,
        batchExp: it.batchExp,
        qty: it.quantity,
      })),
    );
    if (!batchCheck.valid) {
      setErrorMsg(
        batchCheck.firstError || 'Valid Batch No & Expiry Date zaroori hai (NIL / 0 allowed nahi).'
      );
      return;
    }

    const narcoticsCheck = checkNarcoticsSaleLock({
      customer,
      lineProducts: validItems.map((it) => it.product),
      itemRates,
      refDateIso: issueDate || new Date().toISOString().slice(0, 10),
    });
    if (!narcoticsCheck.allowed) {
      setErrorMsg(`BLOCKED BY NARCOTICS LOCK — ${narcoticsCheck.reason}`);
      return;
    }

    const booker = salesmen.find((s) => s.id === bookerId);
    setBusy(true);
    try {
      const created = await createAvailabilityDoc(actor, {
        customer,
        salesmanId: salesman.id,
        salesmanCode: salesman.salesmanCode,
        salesmanName: salesman.name,
        bookerId: booker?.id,
        bookerCode: booker?.salesmanCode,
        bookerName: booker?.name,
        issueDate,
        taxRate,
        notes,
        accountOn: customer.accountOn === 'fake' ? 'fake' : 'normal',
        settlementPartyId: customer.settlementPartyId,
        settlementPartyCode: customer.settlementPartyCode,
        settlementPartyName: customer.settlementPartyName,
        existingDocs: availabilities,
        items: validItems,
      });
      await onReload();
      setShowCreateModal(false);
      setNotice(`Saved ${created.availNumber} in Pending status. You can now add it to a CCV or convert it in Sales from Availability.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save availability.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelAvail = async (doc: AvailabilityDocument) => {
    setErrorMsg(null);
    const guard = checkBillSummaryDeleteProtection(
      resolveAvailabilityClosedCcv(doc, ccvs, ccvInvoiceLocks),
      doc.availNumber
    );
    if (!guard.allowed) {
      setErrorMsg(guard.reason || 'Remove this Availability slip from Summary (CCV) first.');
      return;
    }
    setBusy(true);
    try {
      await cancelAvailabilityDoc(doc.id);
      await onReload();
      setNotice(`${doc.availNumber} cancelled.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to cancel availability.');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectConvertAvail = (nextId: string) => {
    setErrorMsg(null);
    setNotice(null);
    setConvertAvailId(nextId);
    if (onClearPreselected) onClearPreselected();
    const target = availabilities.find((a) => a.id === nextId);
    if (target) {
      const initialQty: Record<number, number> = {};
      getRemainingAvailabilityItems(target).forEach((l) => {
        initialQty[l.lineIndex] = l.remainingQty;
      });
      setSoldQtyMap(initialQty);
      const cust = customers.find((c) => c.id === target.customerId);
      setConvStatus(cust?.cashOnly && rbac.canIssueOrPayInvoice(role) ? 'paid' : 'issued');
      setConvNotes(`Converted from ${target.availNumber}`);
    } else {
      setSoldQtyMap({});
    }
  };

  const conversionRemainingLines = useMemo(() => {
    if (!activeConvertDoc) return [];
    return getRemainingAvailabilityItems(activeConvertDoc);
  }, [activeConvertDoc]);

  const effectiveSoldQtyMap = useMemo(() => {
    if (!activeConvertDoc) return {};
    if (Object.keys(soldQtyMap).length > 0) return soldQtyMap;
    const defaults: Record<number, number> = {};
    conversionRemainingLines.forEach((l) => {
      defaults[l.lineIndex] = l.remainingQty;
    });
    return defaults;
  }, [activeConvertDoc, soldQtyMap, conversionRemainingLines]);

  const conversionPreview = useMemo(() => {
    if (!activeConvertDoc) return { units: 0, netSubtotal: 0, taxAmount: 0, grandTotal: 0 };
    let units = 0;
    let netSubtotal = 0;
    conversionRemainingLines.forEach((line) => {
      const sq = Math.max(0, Math.min(line.remainingQty, Number(effectiveSoldQtyMap[line.lineIndex] ?? 0)));
      if (sq <= 0) return;
      const ratio = line.quantity > 0 ? sq / line.quantity : 1;
      const discPart = (line.discountAmount || 0) * ratio;
      netSubtotal += Math.max(0, sq * (line.unitPrice || 0) - discPart);
      units += sq;
    });
    const taxAmt = (netSubtotal * (activeConvertDoc.taxRate || 0)) / 100;
    return {
      units,
      netSubtotal,
      taxAmount: taxAmt,
      grandTotal: netSubtotal + taxAmt,
    };
  }, [activeConvertDoc, conversionRemainingLines, effectiveSoldQtyMap]);

  const handleConvertToSale = async () => {
    if (!activeConvertDoc) return;
    setErrorMsg(null);
    setNotice(null);

    const customer = customers.find((c) => c.id === activeConvertDoc.customerId);
    if (!customer) {
      setErrorMsg('Original customer record not found.');
      return;
    }

    const selection = conversionRemainingLines.map((l) => ({
      lineIndex: l.lineIndex,
      soldQty: Number(effectiveSoldQtyMap[l.lineIndex] ?? 0),
    }));
    const check = validateConversionSelection(activeConvertDoc, selection);
    if (!check.valid) {
      setErrorMsg(check.error || 'Invalid conversion quantities.');
      return;
    }

    const invItems = check.lines.map((sel) => {
      const existingProd = products.find((p) => p.id === sel.item.productId);
      const fallbackProd: Product = existingProd || {
        id: sel.item.productId,
        orgId: 'atlas-hq',
        sku: sel.item.sku,
        name: sel.item.productName,
        category: '',
        unit: 'Pack',
        costPrice: sel.item.unitPrice,
        unitPrice: sel.item.unitPrice,
        mrp: sel.item.mrp,
        stockQty: 0,
        reorderLevel: 0,
        status: 'active',
        createdBy: actor.uid,
      };
      const ratio = sel.item.quantity > 0 ? sel.soldQty / sel.item.quantity : 1;
      const proportionalBonus = sel.soldQty === sel.item.quantity ? sel.item.bonus : 0;
      const proportionalDisc = Number(((sel.item.discountAmount || 0) * ratio).toFixed(2));
      return {
        product: fallbackProd,
        quantity: sel.soldQty,
        bonus: proportionalBonus,
        cartons: 0,
        packets: sel.soldQty + proportionalBonus,
        batchExp: sel.item.batchExp,
        mrp: sel.item.mrp,
        unitPrice: sel.item.unitPrice,
        discountAmount: proportionalDisc,
      };
    });

    const narcoticsCheck = checkNarcoticsSaleLock({
      customer,
      lineProducts: invItems.map((it) => it.product),
      itemRates,
      refDateIso: convIssueDate || new Date().toISOString().slice(0, 10),
    });
    if (!narcoticsCheck.allowed) {
      setErrorMsg(`BLOCKED BY NARCOTICS LOCK — ${narcoticsCheck.reason}`);
      return;
    }

    const convBatchCheck = checkStockBatchExpiryLines(
      'SALES_INVOICE',
      invItems.map((it) => ({
        itemName: it.product.name,
        batchExp: it.batchExp,
        qty: it.quantity,
      })),
    );
    if (!convBatchCheck.valid) {
      setErrorMsg(
        convBatchCheck.firstError || 'Invoice block — valid Batch No & Expiry Date zaroori hai (NIL / 0 allowed nahi).'
      );
      return;
    }

    setBusy(true);
    try {
      let assignedInvNo = '';
      const invId = await createInvoiceWithItems(actor, {
        customer,
        ccv: activeConvertDoc.ccv || undefined,
        bookerId: activeConvertDoc.bookerId,
        bookerCode: activeConvertDoc.bookerCode,
        bookerName: activeConvertDoc.bookerName,
        salesmanId: activeConvertDoc.salesmanId,
        salesmanCode: activeConvertDoc.salesmanCode,
        salesmanName: activeConvertDoc.salesmanName,
        status: customer.cashOnly && rbac.canIssueOrPayInvoice(role) ? 'paid' : convStatus,
        issueDate: convIssueDate,
        dueDate: convDueDate,
        taxRate: activeConvertDoc.taxRate || 0,
        notes: convNotes || `Converted from ${activeConvertDoc.availNumber}`,
        invoicePrefix: 'INV',
        onAssignedInvoiceNumber: (num) => {
          assignedInvNo = num;
        },
        items: invItems,
      });

      const finalInvNo = assignedInvNo || invId.slice(0, 12);
      await recordAvailabilityConversion(
        activeConvertDoc,
        check.lines.map((l) => ({ lineIndex: l.lineIndex, soldQty: l.soldQty })),
        invId,
        finalInvNo
      );

      await onReload();
      setSoldQtyMap({});
      setConvertAvailId('');
      if (onClearPreselected) onClearPreselected();
      setNotice(`${activeConvertDoc.availNumber} successfully converted into Sales Invoice ${finalInvNo}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to convert availability to sale.');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'sales_from_availability') {
    return (
      <div className="space-y-5">
        {errorMsg && (
          <div className="px-4 py-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">{errorMsg}</div>
        )}
        {notice && (
          <div className="px-4 py-3 rounded-lg border border-emerald-200 bg-emerald-50 text-sm text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Sales from Availability</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Select a pending Availability / Handcarry number (e.g. AVAIL-1) and convert sold stock into an official Sales Invoice.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {eligibleForConversion.length} pending slip(s)
            </span>
          </div>

          <div className="max-w-xl">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Select Availability Number
            </label>
            <SearchableSelect
              value={activeConvertDoc?.id || ''}
              onChange={handleSelectConvertAvail}
              placeholder="Search AVAIL#, customer, or salesman..."
              emptyText="No pending Availability slips available"
              options={eligibleForConversion.map((d) => ({
                value: d.id,
                label: `${d.availNumber} · ${d.customerName}`,
                subLabel: `${statusLabel(d.status)} · ${d.issueDate} · ${d.salesmanName} · ${formatMoney(d.totalAmount, currency)}`,
                keywords: `${d.availNumber} ${d.customerName} ${d.partyCode || ''} ${d.salesmanName}`,
              }))}
            />
          </div>
        </section>

        {activeConvertDoc && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {activeConvertDoc.availNumber} — {activeConvertDoc.customerName}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Date: {activeConvertDoc.issueDate} · Salesman: {activeConvertDoc.salesmanName}
                  {activeConvertDoc.ccv ? ` · CCV: ${activeConvertDoc.ccv}` : ''} · {statusLabel(activeConvertDoc.status)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<number, number> = {};
                    conversionRemainingLines.forEach((l) => (next[l.lineIndex] = l.remainingQty));
                    setSoldQtyMap(next);
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Fill All Pending
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<number, number> = {};
                    conversionRemainingLines.forEach((l) => (next[l.lineIndex] = 0));
                    setSoldQtyMap(next);
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Item</th>
                    <th className="py-2.5 px-3 font-medium">Batch / Exp</th>
                    <th className="py-2.5 px-3 font-medium text-right">Rate</th>
                    <th className="py-2.5 px-3 font-medium text-right">Avail Qty</th>
                    <th className="py-2.5 px-3 font-medium text-right">Already Sold</th>
                    <th className="py-2.5 px-3 font-medium text-right">Pending Qty</th>
                    <th className="py-2.5 px-4 font-medium text-right">Convert to Sale Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {conversionRemainingLines.map((line) => (
                    <tr key={line.lineIndex} className={line.remainingQty === 0 ? 'opacity-50 bg-slate-50' : ''}>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-slate-900">{line.productName}</span>
                          {isItemNarcotic({
                            product: products.find((p) => p.id === line.productId),
                            itemRates,
                            prodCode: line.sku,
                          }) && (
                            <span className="text-[10px] font-bold uppercase text-rose-700">
                              Narcotic
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">{line.sku}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{line.batchExp || '—'}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatMoney(line.unitPrice, currency)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{line.quantity}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">{line.convertedQty}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-amber-700">{line.remainingQty}</td>
                      <td className="py-2.5 px-4 text-right">
                        <input
                          type="number"
                          min={0}
                          max={line.remainingQty}
                          disabled={line.remainingQty === 0}
                          value={effectiveSoldQtyMap[line.lineIndex] ?? 0}
                          onChange={(e) => {
                            const v = Math.max(0, Math.min(line.remainingQty, Number(e.target.value) || 0));
                            setSoldQtyMap((prev) => ({ ...effectiveSoldQtyMap, ...prev, [line.lineIndex]: v }));
                          }}
                          className="w-24 px-2 py-1 text-right font-mono border border-slate-300 rounded-md bg-white"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-5 border-t border-slate-200 bg-slate-50 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Invoice Issue Date</label>
                <input
                  type="date"
                  value={convIssueDate}
                  onChange={(e) => setConvIssueDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Due Date</label>
                <input
                  type="date"
                  value={convDueDate}
                  onChange={(e) => setConvDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Invoice Status</label>
                <select
                  value={convStatus}
                  onChange={(e) => setConvStatus(e.target.value as InvoiceStatus)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="issued">Issued (Credit)</option>
                  <option value="paid">Paid (Cash)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Notes</label>
                <input
                  type="text"
                  value={convNotes}
                  onChange={(e) => setConvNotes(e.target.value)}
                  placeholder="Optional invoice note"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                Converting <span className="font-semibold text-slate-900">{conversionPreview.units} unit(s)</span> · Net Invoice Total:{' '}
                <span className="font-semibold text-slate-900">{formatMoney(conversionPreview.grandTotal, currency)}</span>
              </div>
              <button
                type="button"
                disabled={busy || conversionPreview.units <= 0}
                onClick={handleConvertToSale}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
              >
                <span>{busy ? 'Converting...' : 'Convert to Sales Invoice'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="px-4 py-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">{errorMsg}</div>
      )}
      {notice && (
        <div className="px-4 py-3 rounded-lg border border-emerald-200 bg-emerald-50 text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Row */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Availability</div>
          <div className="text-xl font-semibold text-amber-700 font-mono tabular-nums mt-1">{summary.pendingCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{summary.partialCount} partial</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Stock Qty</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">{summary.pendingUnits.toLocaleString()}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Value</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">{formatMoney(summary.pendingAmount, currency)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Converted to Sales</div>
          <div className="text-xl font-semibold text-emerald-700 font-mono tabular-nums mt-1">{summary.convertedCount}</div>
        </div>
      </section>

      {/* Toolbar */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(['all', 'pending', 'partial', 'converted', 'cancelled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search AVAIL#, party, CCV..."
              className="pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg w-56"
            />
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Availability</span>
          </button>
        </div>
      </section>

      {/* Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">AVAIL #</th>
                <th className="py-3 px-4 font-medium">Date</th>
                <th className="py-3 px-4 font-medium">Party / Customer</th>
                <th className="py-3 px-4 font-medium">Salesman</th>
                <th className="py-3 px-4 font-medium">CCV</th>
                <th className="py-3 px-4 font-medium text-right">Units (Sold/Total)</th>
                <th className="py-3 px-4 font-medium text-right">Amount</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-sm text-slate-500">
                    No Availability / Handcarry slips found. Click &quot;New Availability&quot; to issue credit stock that stays Pending until converted to a sale.
                  </td>
                </tr>
              ) : (
                filteredList.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{doc.availNumber}</td>
                    <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">{doc.issueDate}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{doc.customerName}</div>
                      {doc.convertedInvoiceNumbers?.length > 0 && (
                        <div className="font-mono text-[11px] text-emerald-700">
                          INV: {doc.convertedInvoiceNumbers.join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{doc.salesmanName}</td>
                    <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">{doc.ccv || '—'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {doc.convertedUnits}/{doc.totalUnits}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatMoney(doc.totalAmount, currency)}
                    </td>
                    <td className={`py-3 px-4 whitespace-nowrap ${statusClass(doc.status)}`}>
                      {statusLabel(doc.status)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewDoc(doc)}
                          className="p-1 text-slate-500 hover:text-slate-900 rounded"
                          title="View / Print Slip"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {isAvailabilityCcvEligible(doc) && onJumpToConvert && (
                          <button
                            type="button"
                            onClick={() => onJumpToConvert(doc.id)}
                            className="px-2 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded"
                          >
                            Convert
                          </button>
                        )}
                        {isAvailabilityCcvEligible(doc) && (() => {
                          const cancelGuard = checkBillSummaryDeleteProtection(
                            resolveAvailabilityClosedCcv(doc, ccvs, ccvInvoiceLocks),
                            doc.availNumber
                          );
                          return (
                            <button
                              type="button"
                              disabled={busy || !cancelGuard.allowed}
                              onClick={() => handleCancelAvail(doc)}
                              className={`p-1 rounded ${
                                cancelGuard.allowed
                                  ? 'text-slate-400 hover:text-red-700'
                                  : 'text-amber-600 cursor-not-allowed'
                              }`}
                              title={cancelGuard.allowed ? 'Cancel Availability' : cancelGuard.reason}
                            >
                              {cancelGuard.allowed ? (
                                <Ban className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                            </button>
                          );
                        })()}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create Availability Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-4xl max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-semibold text-slate-900">New Availability / Handcarry</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Separate AVAIL-# sequence · stays in Pending until sold · can be dispatched in CCV
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAvailability} className="p-5 space-y-5">
              {errorMsg && (
                <div className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">{errorMsg}</div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Party / Customer</label>
                  <SearchableSelect
                    required
                    value={selectedCustomerId}
                    onChange={setSelectedCustomerId}
                    options={customerOptions}
                    placeholder="Search customer by name, code, phone, or area..."
                    emptyText="No matching customer found"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Salesman *</label>
                  <select
                    required
                    value={salesmanId}
                    onChange={(e) => setSalesmanId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Salesman...</option>
                    {activeSalesmen.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} ({s.salesmanCode})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Booker (optional)</label>
                  <select
                    value={bookerId}
                    onChange={(e) => setBookerId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {activeSalesmen.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tax %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={taxRate}
                    onChange={(e) => setTaxRate(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Handcarry / credit availability note..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {(() => {
                const draftCust = customers.find((c) => c.id === selectedCustomerId);
                const draftLineProds = lines
                  .map((li) => products.find((p) => p.id === li.productId))
                  .filter((p): p is Product => Boolean(p));
                const narcCheck = checkNarcoticsSaleLock({
                  customer: draftCust,
                  lineProducts: draftLineProds,
                  itemRates,
                  refDateIso: issueDate || new Date().toISOString().slice(0, 10),
                });
                if (!narcCheck.hasNarcoticItems) return null;
                return (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs font-medium flex flex-wrap items-center gap-2 ${
                      narcCheck.allowed
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-rose-50 border-rose-300 text-rose-900'
                    }`}
                  >
                    <Lock className={`w-3.5 h-3.5 shrink-0 ${narcCheck.allowed ? 'text-emerald-700' : 'text-rose-700'}`} />
                    {narcCheck.allowed ? (
                      <span>
                        <strong>Narcotics Verified:</strong> {narcCheck.narcoticItemNames.join(', ')} — License #{narcCheck.license.licenseNo} valid till {narcCheck.license.expiryIso}.
                      </span>
                    ) : (
                      <span>
                        <strong>NARCOTICS LOCK BLOCKED:</strong> {narcCheck.reason}
                      </span>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Items</span>
                  <button
                    type="button"
                    onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800"
                  >
                    + Add Line Item
                  </button>
                </div>

                <div className="space-y-2 overflow-x-auto">
                  <div className="grid grid-cols-12 gap-1.5 text-[11px] font-semibold text-slate-500 px-1 min-w-[700px]">
                    <div className="col-span-4">ITEM</div>
                    <div className="col-span-2">BATCH &amp; EXP <span className="text-rose-600">*</span></div>
                    <div className="col-span-2 text-right">RATE</div>
                    <div className="col-span-1 text-right">QTY</div>
                    <div className="col-span-1 text-right">BON</div>
                    <div className="col-span-1 text-right">DISC</div>
                    <div className="col-span-1 text-right">DEL</div>
                  </div>
                  {lines.map((li, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center min-w-[700px]">
                      <div className="col-span-4">
                        <SearchableSelect
                          value={li.productId}
                          onChange={(val) => handleSelectProduct(idx, val)}
                          options={productOptions}
                          placeholder="Search item name or code..."
                          emptyText="No matching item"
                          inputClassName="py-1.5 text-xs"
                        />
                      </div>
                      <input
                        type="text"
                        required
                        value={li.batchExp}
                        onChange={(e) => {
                          const v = e.target.value;
                          setLines((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, batchExp: v, batchNo: '', expiryDate: '' } : x
                            )
                          );
                        }}
                        placeholder="B-102 09/27 *"
                        title="Mandatory — valid Batch No & Expiry Date likhein (NIL / 0 allowed nahi)"
                        className={`col-span-2 px-2 py-1.5 text-xs font-mono border rounded-lg ${
                          validateStockLine({
                            itemName: 'Item',
                            batchNo: li.batchNo,
                            expiryDate: li.expiryDate,
                            batchExp: li.batchExp,
                          }).valid
                            ? 'border-emerald-300 bg-emerald-50/30'
                            : 'border-rose-400 bg-rose-50/40'
                        }`}
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={li.unitPrice}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 0;
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, unitPrice: v } : x)));
                        }}
                        className="col-span-2 px-2 py-1.5 text-xs text-right font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min={1}
                        value={li.quantity}
                        onChange={(e) => {
                          const v = Math.max(1, Number(e.target.value) || 1);
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, quantity: v } : x)));
                        }}
                        className="col-span-1 px-2 py-1.5 text-xs text-right font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min={0}
                        value={li.bonus}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, bonus: v } : x)));
                        }}
                        className="col-span-1 px-2 py-1.5 text-xs text-right font-mono border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={li.discountAmount}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, discountAmount: v } : x)));
                        }}
                        className="col-span-1 px-2 py-1.5 text-xs text-right font-mono border border-slate-300 rounded-lg"
                      />
                      <div className="col-span-1 text-right">
                        <button
                          type="button"
                          disabled={lines.length === 1}
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-slate-400 hover:text-red-700 disabled:opacity-30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-200">
                <div className="text-xs font-mono text-slate-700 tabular-nums">
                  Units: <strong>{draftTotals.totalUnits}</strong> · Bonus: <strong>{draftTotals.totalBonus}</strong> · Total:{' '}
                  <strong>{formatMoney(draftTotals.totalAmount, currency)}</strong> (Saved as <strong>Pending</strong>)
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
                  >
                    {busy ? 'Saving...' : 'Save Availability (Pending)'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View / Print Slip Modal */}
      {viewDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">AVAILABILITY / HANDCARRY — {viewDoc.availNumber}</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Status: <strong>{statusLabel(viewDoc.status)}</strong> · Date: {viewDoc.issueDate}
                  {viewDoc.ccv ? ` · CCV: ${viewDoc.ccv}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewDoc(null)}
                className="p-1 text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-700 grid grid-cols-2 gap-2">
              <div><strong>Party:</strong> {viewDoc.customerName}</div>
              <div><strong>Salesman:</strong> {viewDoc.salesmanName}</div>
              {viewDoc.partyAddress && <div className="col-span-2"><strong>Address:</strong> {viewDoc.partyAddress}</div>}
              {viewDoc.notes && <div className="col-span-2"><strong>Notes:</strong> {viewDoc.notes}</div>}
            </div>
            <table className="w-full text-left text-xs border border-slate-200">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3">Item</th>
                  <th className="py-2 px-3">Batch</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Sold</th>
                  <th className="py-2 px-3 text-right">Rate</th>
                  <th className="py-2 px-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {viewDoc.items.map((it, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3">{it.productName}</td>
                    <td className="py-2 px-3 font-mono">{it.batchExp || '—'}</td>
                    <td className="py-2 px-3 text-right font-mono">{it.quantity}</td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-700">{it.convertedQty}</td>
                    <td className="py-2 px-3 text-right font-mono">{formatMoney(it.unitPrice, currency)}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold">{formatMoney(it.lineTotal, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex items-center justify-between pt-2">
              <span className="font-mono text-sm font-bold text-slate-900">
                Total: {formatMoney(viewDoc.totalAmount, currency)}
              </span>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Slip
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
