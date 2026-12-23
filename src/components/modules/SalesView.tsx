import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Eye,
  X,
  CheckCircle2,
  FileText,
  Ban,
  Printer,
  Download,
  ShieldAlert,
  MessageCircle,
  Lock,
} from 'lucide-react';
import {
  AccountOnMode,
  CCVDocument,
  CCVInvoiceLock,
  CurrencyCode,
  Customer,
  DistributionSale,
  Invoice,
  InvoiceItem,
  InvoiceStatus,
  ItemNetRate,
  BatchRecall,
  DamagedStockEntry,
  OrgSettings,
  Product,
  SalesmanDocument,
  SalesOffer,
  SalesRep,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { InvoiceLocksBar } from '../InvoiceLocksBar';
import {
  buildCustomerLockMetaMap,
  buildProductLockMetaMap,
  clearAllInvoiceLocks,
  clearInvoiceLockFieldFromConfig,
  doesCustomerMatchLocks,
  doesProductMatchLocks,
  filterBatchesByExpiryLock,
  filterCustomersByLocks,
  filterProductsByLocks,
  getUniqueAreaOptions,
  getUniqueCityOptions,
  getUniqueCompanyOptions,
  getUniqueGroupOptions,
  isBatchAllowedByExpiryLock,
  loadInvoiceLocks,
  saveInvoiceLocks,
  type InvoiceLockConfig,
  type InvoiceLockFieldKey,
} from '../../lib/invoiceLocksEngine';
import { SalesmanSelect } from '../SalesmanSelect';
import { calcMrpFromTp, calcTpFromMrp, formatMoney, numberToWordsPKR, rbac } from '../../lib/rbac';
import { getAvailableProductBatches, resolveLockedBatchForProduct } from '../../lib/batchLock';
import { formatDaysLeftLabel, pickFefoBatchNo } from '../../lib/expiryAlerts';
import { checkCustomerLicense } from '../../lib/licenseAlerts';
import { findActiveBatchRecall } from '../../lib/batchRecallEngine';
import { inspectBatchDamageHold } from '../../lib/damageStockEngine';
import { previewNextInvoiceNumber } from '../../lib/invoiceNumberEngine';
import { resolveInvoiceClosedCcv } from '../../lib/ccvEngine';
import {
  resolveInvoiceEffectiveNtn,
  resolveWhtRateForParty,
} from '../../lib/taxEngine';
import {
  buildUnifiedPartyList,
  matchesPartyFilter,
  resolveInvoiceParties,
  UnifiedParty,
} from '../../lib/dualAccount';
import { DualAccountConfigModal } from '../DualAccountConfigModal';
import {
  ActorContext,
  assignInvoiceSalesman,
  createInvoiceWithItems,
  deleteCustomer,
  deleteInvoice,
  fetchInvoiceItems,
  saveCustomer,
  updateInvoiceStatus,
} from '../../lib/erpService';
import { createDistributionInvoicePdfFile, exportDistributionInvoicePdf } from '../../lib/importExport';
import { getOfflineQueue, OFFLINE_QUEUE_EVENT } from '../../lib/offlineQueue';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import {
  formatOfferRuleSummary,
  resolveInvoiceLinesWithOffers,
} from '../../lib/salesOffersEngine';
import { recordSalesOfferUsage } from '../../lib/salesOffersService';

interface SalesViewProps {
  role: UserRole;
  actor: ActorContext;
  settings: OrgSettings;
  customers: Customer[];
  distributionSales?: DistributionSale[];
  invoices: Invoice[];
  products: Product[];
  stockBatches?: StockBatch[];
  itemRates?: ItemNetRate[];
  salesReps?: SalesRep[];
  salesmen?: SalesmanDocument[];
  salesOffers?: SalesOffer[];
  batchRecalls?: BatchRecall[];
  damagedStock?: DamagedStockEntry[];
  ccvs?: CCVDocument[];
  ccvInvoiceLocks?: CCVInvoiceLock[];
  newInvoiceTrigger?: number;
  onReload: () => Promise<void>;
}

const STATUS_LABEL: Record<InvoiceStatus, { label: string; colorClass: string }> = {
  draft: { label: 'Draft', colorClass: 'text-slate-600' },
  issued: { label: 'Issued', colorClass: 'text-blue-700 font-medium' },
  paid: { label: 'Paid', colorClass: 'text-green-700 font-medium' },
  overdue: { label: 'Overdue', colorClass: 'text-red-700 font-medium' },
  void: { label: 'Void', colorClass: 'text-slate-400 line-through' },
};

interface DraftInvoiceLine {
  productId: string;
  batchNo: string;
  expiryDate: string;
  batchExp: string;
  batchLocked: boolean;
  priceLocked: boolean;
  mrp: number;
  unitPrice: number;
  quantity: number;
  bonus: number;
  cartons: number;
  discountAmount: number;
  appliedOfferId?: string;
  appliedOfferNumber?: string;
  appliedOfferRule?: string;
  appliedEligibleQty?: number;
  appliedFullRateQty?: number;
  appliedRemainingCap?: number | null;
  appliedLimitingCap?: 'day' | 'month' | 'total' | 'none';
  appliedCapExhausted?: boolean;
  appliedHintText?: string;
  offerManualOverride?: boolean;
}

export function SalesView({
  role,
  actor,
  settings,
  customers,
  distributionSales = [],
  invoices,
  products,
  stockBatches = [],
  itemRates = [],
  salesReps = [],
  salesmen = [],
  salesOffers = [],
  batchRecalls = [],
  damagedStock = [],
  ccvs = [],
  ccvInvoiceLocks = [],
  newInvoiceTrigger = 0,
  onReload,
}: SalesViewProps) {
  const { openWhatsAppPdf, findCustomerPhone } = useWhatsAppShare();
  const [tab, setTab] = useState<'invoices' | 'customers'>('invoices');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [accountOnFilter, setAccountOnFilter] = useState<'ALL' | 'normal' | 'fake'>('ALL');
  const [originalPartyFilter, setOriginalPartyFilter] = useState('');
  const [settlementPartyFilter, setSettlementPartyFilter] = useState('');
  const [dualModalParty, setDualModalParty] = useState<UnifiedParty | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ tone: 'success' | 'offline'; text: string } | null>(null);
  const [pendingOfflineInvIds, setPendingOfflineInvIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let active = true;
    const refreshPending = () => {
      getOfflineQueue()
        .then((q) => {
          if (!active) return;
          const ids = new Set<string>();
          q.forEach((item) => {
            if (item.kind === 'create_invoice') ids.add(item.payload.clientDocId);
            else if (item.kind === 'update_invoice_status' || item.kind === 'assign_invoice_salesman') {
              ids.add(item.payload.invoiceId);
            }
          });
          setPendingOfflineInvIds(ids);
        })
        .catch(() => undefined);
    };
    refreshPending();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
    window.addEventListener('online', refreshPending);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshPending);
      window.removeEventListener('online', refreshPending);
    };
  }, []);

  // Invoice Modal
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [draftAccountOn, setDraftAccountOn] = useState<AccountOnMode>('normal');
  const [draftSettlementPartyId, setDraftSettlementPartyId] = useState('');
  const [bookerName, setBookerName] = useState('');
  const [selectedBookerObj, setSelectedBookerObj] = useState<SalesmanDocument | null>(null);
  const [salesmanName, setSalesmanName] = useState('');
  const [selectedSalesmanObj, setSelectedSalesmanObj] = useState<SalesmanDocument | null>(null);
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
  const [invoiceStatus, setInvoiceStatus] = useState<InvoiceStatus>('draft');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [lineItems, setLineItems] = useState<DraftInvoiceLine[]>([]);
  const [invoiceLocks, setInvoiceLocks] = useState<InvoiceLockConfig>(() => loadInvoiceLocks(actor.uid));

  useEffect(() => {
    setInvoiceLocks(loadInvoiceLocks(actor.uid));
  }, [actor.uid]);

  // Invoice Inspect Modal (Distribution Layout)
  const [inspectInvoice, setInspectInvoice] = useState<Invoice | null>(null);
  const [inspectItems, setInspectItems] = useState<InvoiceItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [assignSalesmanValue, setAssignSalesmanValue] = useState('');
  const [assignSalesmanObj, setAssignSalesmanObj] = useState<SalesmanDocument | null>(null);

  // Customer Modal
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [custForm, setCustForm] = useState({
    custCode: '',
    name: '',
    company: '',
    email: '',
    phone: '',
    address: '',
    ntn: '',
    custType: 'Pharmacy',
    licenseNo: '',
    licenseExpiry: '',
    form9No: '',
    form9Expiry: '',
    creditLimit: 100000,
    balance: 0,
    status: 'active' as 'active' | 'inactive',
    accountOn: 'normal' as AccountOnMode,
    settlementPartyId: '',
  });

  const currency: CurrencyCode = settings.currency || 'PKR';
  const nextInvoicePreview = useMemo(
    () => previewNextInvoiceNumber(invoices, settings.invoicePrefix, issueDate),
    [invoices, settings.invoicePrefix, issueDate]
  );
  const unifiedParties = useMemo(
    () => buildUnifiedPartyList(customers, distributionSales),
    [customers, distributionSales]
  );

  const salesmanOptions = useMemo(() => {
    const ordered: Array<{ label: string; value: string }> = [];
    const seen = new Set<string>();
    const activeFirst = [...salesReps].sort(
      (a, b) => Number(b.status === 'active') - Number(a.status === 'active') || a.repName.localeCompare(b.repName)
    );
    activeFirst.forEach((r) => {
      const val = r.repName.trim();
      if (!val || seen.has(val.toLowerCase())) return;
      seen.add(val.toLowerCase());
      ordered.push({
        value: val,
        label: r.repCode ? `${r.repCode} — ${val}` : val,
      });
    });
    return ordered;
  }, [salesReps]);

  const customerLockMetaMap = useMemo(
    () => buildCustomerLockMetaMap(customers, distributionSales),
    [customers, distributionSales]
  );
  const areaOptions = useMemo(
    () => getUniqueAreaOptions(customers, distributionSales, invoiceLocks.area),
    [customers, distributionSales, invoiceLocks.area]
  );
  const cityOptions = useMemo(
    () => getUniqueCityOptions(customers, distributionSales, invoiceLocks.city),
    [customers, distributionSales, invoiceLocks.city]
  );
  const lockedCustomers = useMemo(
    () => filterCustomersByLocks(customers, distributionSales, invoiceLocks),
    [customers, distributionSales, invoiceLocks]
  );

  const productLockMetaMap = useMemo(
    () => buildProductLockMetaMap(products, itemRates, stockBatches, distributionSales, settings),
    [products, itemRates, stockBatches, distributionSales, settings]
  );
  const companyOptions = useMemo(
    () => getUniqueCompanyOptions(productLockMetaMap, settings, invoiceLocks.company),
    [productLockMetaMap, settings, invoiceLocks.company]
  );
  const groupOptions = useMemo(
    () => getUniqueGroupOptions(productLockMetaMap, settings, invoiceLocks.group),
    [productLockMetaMap, settings, invoiceLocks.group]
  );
  const lockedProducts = useMemo(
    () => filterProductsByLocks(products, productLockMetaMap, invoiceLocks),
    [products, productLockMetaMap, invoiceLocks]
  );

  const isSalesmanLocked = Boolean(invoiceLocks.salesmanId || invoiceLocks.salesmanName);
  const isBookerLocked = Boolean(invoiceLocks.bookerId || invoiceLocks.bookerName);

  const resolveSalesmanFromLock = (id?: string, name?: string): SalesmanDocument | null => {
    if (id) {
      const byId = salesmen.find((s) => s.id === id);
      if (byId) return byId;
    }
    const norm = (name || '').trim().toLowerCase();
    if (norm) {
      const byName = salesmen.find((s) => s.name.trim().toLowerCase() === norm);
      if (byName) return byName;
    }
    return null;
  };

  useEffect(() => {
    if (!showInvoiceModal) return;
    if (isSalesmanLocked) {
      const sm = resolveSalesmanFromLock(invoiceLocks.salesmanId, invoiceLocks.salesmanName);
      setSelectedSalesmanObj(sm);
      setSalesmanName(sm?.name || invoiceLocks.salesmanName || '');
    }
    if (isBookerLocked) {
      const bk = resolveSalesmanFromLock(invoiceLocks.bookerId, invoiceLocks.bookerName);
      setSelectedBookerObj(bk);
      setBookerName(bk?.name || invoiceLocks.bookerName || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    showInvoiceModal,
    isSalesmanLocked,
    isBookerLocked,
    invoiceLocks.salesmanId,
    invoiceLocks.salesmanName,
    invoiceLocks.bookerId,
    invoiceLocks.bookerName,
    salesmen,
  ]);

  const handleUpdateInvoiceLock = (patch: Partial<InvoiceLockConfig>) => {
    const next = saveInvoiceLocks(actor.uid, { ...invoiceLocks, ...patch });
    setInvoiceLocks(next);
    if (showInvoiceModal) {
      if (patch.area !== undefined || patch.city !== undefined) {
        const nextAllowed = filterCustomersByLocks(customers, distributionSales, next);
        if (selectedCustomerId && !nextAllowed.some((c) => c.id === selectedCustomerId)) {
          const fallbackCust = nextAllowed.find((c) => c.status === 'active') || nextAllowed[0];
          const nextId = fallbackCust?.id || '';
          setSelectedCustomerId(nextId);
          syncDraftDualFromCustomer(nextId);
          setLineItems((prev) => applyOffersToDraftLines(prev, nextId, issueDate));
        }
      }
      if (patch.salesmanId !== undefined || patch.salesmanName !== undefined) {
        const sm = resolveSalesmanFromLock(next.salesmanId, next.salesmanName);
        setSelectedSalesmanObj(sm);
        setSalesmanName(sm?.name || next.salesmanName || '');
      }
      if (patch.bookerId !== undefined || patch.bookerName !== undefined) {
        const bk = resolveSalesmanFromLock(next.bookerId, next.bookerName);
        setSelectedBookerObj(bk);
        setBookerName(bk?.name || next.bookerName || '');
      }
    }
  };

  const handleUnlockInvoiceField = (field: InvoiceLockFieldKey) => {
    const next = saveInvoiceLocks(actor.uid, clearInvoiceLockFieldFromConfig(invoiceLocks, field));
    setInvoiceLocks(next);
  };

  const handleUnlockAllInvoices = () => {
    const next = clearAllInvoiceLocks(actor.uid);
    setInvoiceLocks(next);
  };

  useUnsavedWorkGuard(
    'sales_view',
    'Sales Invoice / Customer Form',
    showInvoiceModal || showCustomerModal
  );

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      const resolved = resolveInvoiceParties(inv, unifiedParties);
      if (
        !matchesPartyFilter(
          {
            originalCode: resolved.originalCode,
            originalName: resolved.originalName,
            settlementCode: resolved.settlementCode,
            settlementName: resolved.settlementName,
            accountOn: resolved.accountOn,
          },
          {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          }
        )
      ) {
        return false;
      }
      if (!q) return true;
      const ccvMeta = resolveInvoiceClosedCcv(inv, ccvs, ccvInvoiceLocks);
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        ccvMeta.label.toLowerCase().includes(q) ||
        (ccvMeta.ccvStatus || '').toLowerCase().includes(q) ||
        (ccvMeta.pendingCcvNumber || '').toLowerCase().includes(q) ||
        resolved.originalName.toLowerCase().includes(q) ||
        resolved.settlementName.toLowerCase().includes(q) ||
        (resolved.originalCode || '').toLowerCase().includes(q) ||
        (resolved.settlementCode || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, unifiedParties, ccvs, ccvInvoiceLocks, search, statusFilter, accountOnFilter, originalPartyFilter, settlementPartyFilter]);

  const filteredUnifiedParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedParties.filter((p) => {
      if (
        !matchesPartyFilter(
          {
            originalCode: p.custCode,
            originalName: p.company,
            settlementCode: p.settlementPartyCode || p.custCode,
            settlementName: p.settlementPartyName || p.company,
            accountOn: p.accountOn,
          },
          {
            accountOnFilter,
            originalQuery: originalPartyFilter,
            settlementQuery: settlementPartyFilter,
          }
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.company.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.custCode.toLowerCase().includes(q) ||
        (p.ntn || '').toLowerCase().includes(q) ||
        (p.settlementPartyName || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q)
      );
    });
  }, [unifiedParties, search, accountOnFilter, originalPartyFilter, settlementPartyFilter]);

  if (role !== 'admin') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto my-8">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-slate-900">Invoices Menu Restricted (Admin Only)</h2>
        <p className="text-xs text-slate-600 mt-2">
          Sales &amp; Distribution Invoicing is temporarily blocked for all non-Administrator accounts. Only an Administrator can open, issue, or manage invoices.
        </p>
      </div>
    );
  }

  const syncDraftDualFromCustomer = (custId: string) => {
    const cust = customers.find((c) => c.id === custId);
    if (cust?.accountOn === 'fake' && cust.settlementPartyName) {
      setDraftAccountOn('fake');
      setDraftSettlementPartyId(cust.settlementPartyId || '');
    } else {
      setDraftAccountOn('normal');
      setDraftSettlementPartyId('');
    }
  };

  const applyOffersToDraftLines = (
    drafts: DraftInvoiceLine[],
    custId: string,
    asOf: string
  ): DraftInvoiceLine[] => {
    if (salesOffers.length === 0 || drafts.length === 0) return drafts;
    const cust = customers.find((c) => c.id === custId);
    const resolved = resolveInvoiceLinesWithOffers(
      salesOffers,
      drafts.map((li) => {
        const prod = products.find((p) => p.id === li.productId);
        const locked = prod ? resolveLockedBatchForProduct(prod, stockBatches, li.batchNo) : null;
        const matchedBatch = prod
          ? stockBatches.find(
              (b) =>
                (b.prodCode || '').trim().toLowerCase() === (prod.sku || '').trim().toLowerCase() &&
                (!locked?.batchNo ||
                  (b.batchCode || '').trim().toUpperCase() === locked.batchNo.trim().toUpperCase())
            )
          : undefined;
        return {
          productId: li.productId,
          productCode: prod?.sku || '',
          company: matchedBatch?.company || prod?.category || '',
          batchNo: locked?.batchNo || li.batchNo,
          expiryDate: locked?.isLocked ? locked.expiryDate : li.expiryDate,
          quantity: li.quantity,
          unitPrice: locked?.isPriceLocked ? locked.tp : li.unitPrice,
          manualOverride: li.offerManualOverride,
        };
      }),
      {
        asOfDate: asOf || new Date().toISOString().slice(0, 10),
        customerId: cust?.id,
        customerName: cust?.company || cust?.name,
      }
    );

    return drafts.map((li, idx) => {
      const r = resolved[idx];
      if (!r) return li;
      if (r.appliedOffer) {
        return {
          ...li,
          bonus: li.offerManualOverride ? li.bonus : r.bonusQty,
          discountAmount: li.offerManualOverride ? li.discountAmount : r.discountAmount,
          appliedOfferId: r.appliedOffer.id,
          appliedOfferNumber: r.appliedOffer.offerNumber,
          appliedOfferRule: formatOfferRuleSummary(r.appliedOffer),
          appliedEligibleQty: r.eligibleQty,
          appliedFullRateQty: r.fullRateQty,
          appliedRemainingCap: r.remainingCapAfterLine,
          appliedLimitingCap: r.limitingCap,
          appliedCapExhausted: r.capExhausted,
          appliedHintText: undefined,
        };
      }
      return {
        ...li,
        bonus: li.offerManualOverride ? li.bonus : 0,
        discountAmount: li.offerManualOverride ? li.discountAmount : 0,
        appliedOfferId: undefined,
        appliedOfferNumber: undefined,
        appliedOfferRule: undefined,
        appliedEligibleQty: 0,
        appliedFullRateQty: li.quantity,
        appliedRemainingCap: null,
        appliedLimitingCap: 'none',
        appliedCapExhausted: false,
        appliedHintText: r.pendingMinQtyOffer
          ? `${r.pendingMinQtyOffer.offer.offerNumber} applies from qty ${r.pendingMinQtyOffer.minQty}`
          : undefined,
      };
    });
  };

  const resolveFefoLockedBatch = (prod: Product, refDate: string) => {
    const effectiveDate = refDate || new Date().toISOString().slice(0, 10);
    const baseCandidates = getAvailableProductBatches(prod, stockBatches).filter(
      (b) =>
        !findActiveBatchRecall(prod.sku, b.batchNo, batchRecalls) &&
        !inspectBatchDamageHold(prod.sku, b.batchNo, stockBatches, damagedStock).isFullyInDamage
    );
    const candidates = filterBatchesByExpiryLock(baseCandidates, effectiveDate, invoiceLocks.minExpiryDays);
    const fefo = pickFefoBatchNo(candidates, effectiveDate);
    if (fefo?.batchNo) {
      return resolveLockedBatchForProduct(prod, stockBatches, fefo.batchNo);
    }
    if ((invoiceLocks.minExpiryDays || 0) > 0 && baseCandidates.length > 0 && candidates.length === 0) {
      return {
        batchNo: '',
        expiryDate: '',
        batchExp: '',
        mrp: calcMrpFromTp(prod.unitPrice || 0),
        tp: prod.unitPrice || 0,
        isLocked: false,
        isPriceLocked: false,
        options: [],
      };
    }
    return resolveLockedBatchForProduct(prod, stockBatches, undefined);
  };

  const openNewInvoiceModal = () => {
    setErrorMsg(null);
    const firstCust = lockedCustomers.find((c) => c.status === 'active') || lockedCustomers[0];
    const firstProd = lockedProducts.find((p) => p.status === 'active') || lockedProducts[0];
    const custId = firstCust?.id || '';
    setSelectedCustomerId(custId);
    syncDraftDualFromCustomer(custId);
    if (isBookerLocked) {
      const bk = resolveSalesmanFromLock(invoiceLocks.bookerId, invoiceLocks.bookerName);
      setSelectedBookerObj(bk);
      setBookerName(bk?.name || invoiceLocks.bookerName || '');
    } else {
      setBookerName('');
      setSelectedBookerObj(null);
    }
    if (isSalesmanLocked) {
      const sm = resolveSalesmanFromLock(invoiceLocks.salesmanId, invoiceLocks.salesmanName);
      setSelectedSalesmanObj(sm);
      setSalesmanName(sm?.name || invoiceLocks.salesmanName || '');
    } else {
      setSalesmanName('');
      setSelectedSalesmanObj(null);
    }
    setInvoiceStatus(rbac.canIssueOrPayInvoice(role) ? 'issued' : 'draft');
    setInvoiceNotes('');
    const initialLines: DraftInvoiceLine[] = firstProd
      ? (() => {
          const locked = resolveFefoLockedBatch(firstProd, issueDate);
          return [
            {
              productId: firstProd.id,
              batchNo: locked.batchNo,
              expiryDate: locked.expiryDate,
              batchExp: locked.batchExp,
              batchLocked: locked.isLocked,
              priceLocked: locked.isPriceLocked,
              mrp: locked.mrp,
              unitPrice: locked.tp,
              quantity: 1,
              bonus: 0,
              cartons: 0,
              discountAmount: 0,
            },
          ];
        })()
      : [];
    setLineItems(applyOffersToDraftLines(initialLines, custId, issueDate));
    setShowInvoiceModal(true);
  };

  useEffect(() => {
    if (newInvoiceTrigger > 0 && role === 'admin') {
      setTab('invoices');
      openNewInvoiceModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newInvoiceTrigger]);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const customer = customers.find((c) => c.id === selectedCustomerId);
    if (!customer) {
      setErrorMsg('Please select a party / customer first.');
      return;
    }
    const custMeta = customerLockMetaMap.get(customer.id) || {
      areas: [],
      cities: [],
      allTokensNorm: [],
      primaryArea: '',
      primaryCity: '',
    };
    const custLockCheck = doesCustomerMatchLocks(customer, custMeta, invoiceLocks);
    if (!custLockCheck.allowed) {
      setErrorMsg(`BLOCKED BY INVOICE LOCK — ${custLockCheck.reasons.join(' ')}`);
      return;
    }
    if (!salesmanName.trim()) {
      setErrorMsg('Salesman selection is mandatory! Please select a Salesman before saving or proceeding with any invoice.');
      return;
    }
    if (isSalesmanLocked) {
      const lockedSm = (invoiceLocks.salesmanName || '').trim().toLowerCase();
      if (
        (invoiceLocks.salesmanId && selectedSalesmanObj?.id !== invoiceLocks.salesmanId && (!lockedSm || salesmanName.trim().toLowerCase() !== lockedSm)) ||
        (!invoiceLocks.salesmanId && lockedSm && salesmanName.trim().toLowerCase() !== lockedSm)
      ) {
        setErrorMsg(`BLOCKED BY SALESMAN LOCK — Only "${invoiceLocks.salesmanName || invoiceLocks.salesmanId}" is allowed.`);
        return;
      }
    }
    if (isBookerLocked) {
      const lockedBk = (invoiceLocks.bookerName || '').trim().toLowerCase();
      if (
        (invoiceLocks.bookerId && selectedBookerObj?.id !== invoiceLocks.bookerId && (!lockedBk || bookerName.trim().toLowerCase() !== lockedBk)) ||
        (!invoiceLocks.bookerId && lockedBk && bookerName.trim().toLowerCase() !== lockedBk)
      ) {
        setErrorMsg(`BLOCKED BY BOOKER LOCK — Only "${invoiceLocks.bookerName || invoiceLocks.bookerId}" is allowed.`);
        return;
      }
    }
    const chosenSettlement =
      draftAccountOn === 'fake'
        ? unifiedParties.find((p) => p.id === draftSettlementPartyId) || null
        : null;
    if (draftAccountOn === 'fake' && !chosenSettlement) {
      setErrorMsg('Please select a Payment / Settlement Account party for Fake Account mode.');
      return;
    }
    const validLines = lineItems
      .map((li) => {
        const prod = products.find((p) => p.id === li.productId);
        if (!prod) return null;
        const locked = resolveLockedBatchForProduct(prod, stockBatches, li.batchNo);
        return {
          product: prod,
          batchExp: locked.isLocked ? locked.batchExp : li.batchExp,
          mrp: locked.isPriceLocked ? locked.mrp : li.mrp,
          quantity: Math.max(1, li.quantity),
          bonus: Math.max(0, li.bonus),
          cartons: Math.max(0, li.cartons),
          packets: Math.max(1, li.quantity) + Math.max(0, li.bonus),
          unitPrice: locked.isPriceLocked ? locked.tp : Math.max(0, li.unitPrice),
          discountAmount: Math.max(0, li.discountAmount),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (validLines.length === 0) {
      setErrorMsg('Add at least one valid item line.');
      return;
    }

    const effectiveRefDate = issueDate || new Date().toISOString().slice(0, 10);
    for (const li of lineItems) {
      const prod = products.find((p) => p.id === li.productId);
      if (prod) {
        const prodLockCheck = doesProductMatchLocks(productLockMetaMap.get(prod.id), invoiceLocks);
        if (!prodLockCheck.allowed) {
          setErrorMsg(`BLOCKED BY INVOICE LOCK — ${prod.name}: ${prodLockCheck.reasons.join(' ')}`);
          return;
        }
      }
      const locked = prod ? resolveLockedBatchForProduct(prod, stockBatches, li.batchNo) : null;
      const batchNoToCheck = locked?.batchNo || li.batchNo;
      const expiryToCheck = locked?.isLocked ? locked.expiryDate : li.expiryDate;
      if ((invoiceLocks.minExpiryDays || 0) > 0) {
        const expCheck = isBatchAllowedByExpiryLock(expiryToCheck, effectiveRefDate, invoiceLocks.minExpiryDays);
        if (!expCheck.allowed) {
          setErrorMsg(
            `BLOCKED BY SHORT EXPIRY LOCK — ${prod?.name || 'Item'}${batchNoToCheck ? ` (${batchNoToCheck})` : ''}: ${expCheck.reason}`
          );
          return;
        }
      }
      const recalled = findActiveBatchRecall(prod?.sku, batchNoToCheck, batchRecalls);
      if (recalled) {
        setErrorMsg(
          `BLOCKED — Batch ${recalled.batchCode} of ${recalled.prodName} is under active ${recalled.severity.replace(/_/g, ' ').toUpperCase()} (${recalled.recallNumber}). Choose another batch or remove this line.`
        );
        return;
      }
      const dmgHold = inspectBatchDamageHold(prod?.sku, batchNoToCheck, stockBatches, damagedStock);
      const requestedQty = Math.max(1, li.quantity) + Math.max(0, li.bonus);
      if (dmgHold.isFullyInDamage) {
        setErrorMsg(
          `BLOCKED — All units (${dmgHold.damagedQty}) of batch ${batchNoToCheck} are in Damage Hold. Damaged items cannot be added to Sales Invoices — use Damage Transfer Out (D2).`
        );
        return;
      }
      if (dmgHold.damagedQty > 0 && dmgHold.saleableQty !== null && requestedQty > dmgHold.saleableQty) {
        setErrorMsg(
          `BLOCKED — Only ${dmgHold.saleableQty} saleable units left in batch ${batchNoToCheck} (${dmgHold.damagedQty} units held in Damage Stock). Reduce Qty or use Damage Transfer Out (D2).`
        );
        return;
      }
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      let assignedInvoiceNumber = nextInvoicePreview.invoiceNumber;
      const enforcedStatus: InvoiceStatus = rbac.canIssueOrPayInvoice(role) ? invoiceStatus : 'draft';
      const createdId = await createInvoiceWithItems(actor, {
        invoiceNumber: nextInvoicePreview.invoiceNumber,
        invoicePrefix: settings.invoicePrefix || 'INV',
        invoiceYear: nextInvoicePreview.year,
        invoiceSequence: nextInvoicePreview.sequence,
        onAssignedInvoiceNumber: (num) => {
          assignedInvoiceNumber = num;
        },
        customer,
        bookerId: selectedBookerObj?.id,
        bookerCode: selectedBookerObj?.salesmanCode,
        bookerName: selectedBookerObj?.name || bookerName,
        salesmanId: selectedSalesmanObj?.id,
        salesmanCode: selectedSalesmanObj?.salesmanCode,
        salesmanName: selectedSalesmanObj?.name || salesmanName,
        status: enforcedStatus,
        issueDate,
        dueDate,
        taxRate: settings.defaultTaxRate ?? 0,
        whtRate: draftWhtMeta.whtRate,
        notes: invoiceNotes,
        dualAccount: {
          accountOn: draftAccountOn,
          settlementParty: chosenSettlement,
          settlementPartyId: chosenSettlement?.id,
          settlementPartyCode: chosenSettlement?.custCode,
          settlementPartyName: chosenSettlement?.company,
        },
        items: validLines,
      });
      setShowInvoiceModal(false);
      const q = await getOfflineQueue();
      const queuedOffline = q.some((it) => it.kind === 'create_invoice' && it.payload.clientDocId === createdId);

      // Record consumed offer quantities against day/month/total caps when saved online
      const capFailures: string[] = [];
      let loggedOffersCount = 0;
      if (!queuedOffline && enforcedStatus !== 'void') {
        const consumedByOffer = new Map<string, number>();
        for (const li of lineItems) {
          if (
            !li.offerManualOverride &&
            li.appliedOfferId &&
            (li.appliedEligibleQty || 0) > 0 &&
            (li.bonus > 0 || li.discountAmount > 0)
          ) {
            consumedByOffer.set(
              li.appliedOfferId,
              (consumedByOffer.get(li.appliedOfferId) || 0) + (li.appliedEligibleQty || 0)
            );
          }
        }
        for (const [offerId, usedQty] of consumedByOffer.entries()) {
          const offerObj = salesOffers.find((o) => o.id === offerId);
          if (!offerObj || usedQty <= 0) continue;
          try {
            await recordSalesOfferUsage(actor, offerObj, usedQty, issueDate);
            loggedOffersCount += 1;
          } catch {
            capFailures.push(offerObj.offerNumber);
          }
        }
      }

      await onReload();
      setStatusNotice(
        queuedOffline || (typeof navigator !== 'undefined' && !navigator.onLine)
          ? {
              tone: 'offline',
              text: `Offline Mode: Invoice #${assignedInvoiceNumber} saved locally on this device — will auto-sync when internet connects.`,
            }
          : capFailures.length > 0
            ? {
                tone: 'offline',
                text: `Invoice #${assignedInvoiceNumber} saved, but offer cap usage could not update for: ${capFailures.join(', ')}. Log manually in Sales Offers.`,
              }
            : {
                tone: 'success',
                text:
                  loggedOffersCount > 0
                    ? `Distribution Invoice #${assignedInvoiceNumber} saved & offer cap usage updated (${loggedOffersCount} offer${loggedOffersCount > 1 ? 's' : ''}).`
                    : `Distribution Invoice #${assignedInvoiceNumber} saved successfully.`,
              }
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenInspect = async (inv: Invoice) => {
    setInspectInvoice(inv);
    setAssignSalesmanValue(inv.salesmanName || '');
    setAssignSalesmanObj(null);
    setInspectItems([]);
    setLoadingItems(true);
    try {
      const items = await fetchInvoiceItems(inv.id);
      setInspectItems(items);
    } finally {
      setLoadingItems(false);
    }
  };

  const handleStatusChange = async (inv: Invoice, next: InvoiceStatus) => {
    if (next !== 'void' && !inv.salesmanName?.trim()) {
      setErrorMsg(
        `Invoice #${inv.invoiceNumber} has no Salesman selected. Assign a Salesman first before issuing or marking paid.`
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await updateInvoiceStatus(actor, inv, next);
      if (inspectInvoice?.id === inv.id) {
        setInspectInvoice({ ...inv, status: next });
      }
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Status update denied.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignInspectSalesman = async () => {
    if (!inspectInvoice) return;
    if (!assignSalesmanValue.trim()) {
      setErrorMsg('Select a Salesman before saving.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const assignedName = assignSalesmanObj?.name || assignSalesmanValue.trim();
      await assignInvoiceSalesman(
        actor,
        inspectInvoice,
        assignedName,
        assignSalesmanObj
          ? { salesmanId: assignSalesmanObj.id, salesmanCode: assignSalesmanObj.salesmanCode }
          : undefined
      );
      setInspectInvoice({
        ...inspectInvoice,
        salesmanName: assignedName,
        salesmanId: assignSalesmanObj?.id,
        salesmanCode: assignSalesmanObj?.salesmanCode,
      });
      await onReload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to assign Salesman.');
    } finally {
      setBusy(false);
    }
  };

  const openCustomerModal = (cust?: Customer) => {
    setErrorMsg(null);
    if (cust) {
      setEditingCustomer(cust);
      setCustForm({
        custCode: cust.custCode || '',
        name: cust.name,
        company: cust.company,
        email: cust.email,
        phone: cust.phone || '',
        address: cust.address || '',
        ntn: cust.ntn || '',
        custType: cust.custType || 'Pharmacy',
        licenseNo: cust.licenseNo || '',
        licenseExpiry: cust.licenseExpiry || '',
        form9No: cust.form9No || '',
        form9Expiry: cust.form9Expiry || '',
        creditLimit: cust.creditLimit,
        balance: cust.balance,
        status: cust.status,
        accountOn: cust.accountOn === 'fake' ? 'fake' : 'normal',
        settlementPartyId: cust.settlementPartyId || '',
      });
    } else {
      setEditingCustomer(null);
      setCustForm({
        custCode: `${3945 + customers.length}`,
        name: '',
        company: '',
        email: '',
        phone: '',
        address: '',
        ntn: '',
        custType: 'Pharmacy',
        licenseNo: '',
        licenseExpiry: '',
        form9No: '',
        form9Expiry: '',
        creditLimit: 100000,
        balance: 0,
        status: 'active',
        accountOn: 'normal',
        settlementPartyId: '',
      });
    }
    setShowCustomerModal(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const settParty =
      custForm.accountOn === 'fake'
        ? unifiedParties.find((p) => p.id === custForm.settlementPartyId)
        : undefined;
    if (custForm.accountOn === 'fake' && !settParty) {
      setErrorMsg('Please select a Payment / Settlement Account when Account On = Fake.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const savedCustId = await saveCustomer(actor, {
        id: editingCustomer?.id,
        ...custForm,
        email: custForm.email.trim() || `${custForm.custCode || 'party'}@customer.local`,
        accountOn: custForm.accountOn,
        settlementPartyId: settParty?.id,
        settlementPartyCode: settParty?.custCode,
        settlementPartyName: settParty?.company,
      });
      setShowCustomerModal(false);
      await onReload();
      const q = await getOfflineQueue();
      const queuedOffline = q.some((it) => it.kind === 'save_customer' && it.payload.clientDocId === savedCustId);
      setStatusNotice(
        queuedOffline || (typeof navigator !== 'undefined' && !navigator.onLine)
          ? {
              tone: 'offline',
              text: `Offline Mode: Party "${custForm.company || custForm.name}" saved locally — will auto-sync online.`,
            }
          : {
              tone: 'success',
              text: `Party "${custForm.company || custForm.name}" saved successfully.`,
            }
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setBusy(false);
    }
  };

  const draftSubtotal = lineItems.reduce((sum, li) => {
    const prod = products.find((p) => p.id === li.productId);
    const locked = prod ? resolveLockedBatchForProduct(prod, stockBatches, li.batchNo) : null;
    const effectiveTp = locked?.isPriceLocked ? locked.tp : li.unitPrice;
    return sum + Math.max(0, li.quantity * effectiveTp - li.discountAmount);
  }, 0);
  const draftTax = (draftSubtotal * (settings.defaultTaxRate ?? 0)) / 100;
  const draftCustomerObj = customers.find((c) => c.id === selectedCustomerId) || null;
  const draftSettlementObj =
    draftAccountOn === 'fake'
      ? unifiedParties.find((p) => p.id === draftSettlementPartyId) || null
      : null;
  const draftEffectiveNtn = resolveInvoiceEffectiveNtn({
    accountOn: draftAccountOn,
    customerNtn: draftCustomerObj?.ntn,
    settlementPartyName: draftSettlementObj?.company,
    settlementPartyNtn: draftSettlementObj?.ntn,
  });
  const draftWhtMeta = resolveWhtRateForParty(draftEffectiveNtn);
  const draftWht = (draftSubtotal * draftWhtMeta.whtRate) / 100;
  const draftGrandTotal = draftSubtotal + draftTax + draftWht;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setTab('invoices')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'invoices' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Distribution Invoices ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('customers')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'customers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Parties &amp; Dual Accounts ({unifiedParties.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'invoices' ? 'Search INV# or party...' : 'Search party, code, NTN...'}
              className="pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {tab === 'invoices' ? (
            <button
              type="button"
              onClick={openNewInvoiceModal}
              disabled={customers.length === 0 || products.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{rbac.canIssueOrPayInvoice(role) ? 'New TP Invoice' : 'New Draft Invoice'}</span>
            </button>
          ) : (
            rbac.canManageDirectory(role) && (
              <button
                type="button"
                onClick={() => openCustomerModal()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Party / Pharmacy</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Dual Account Filter Strip (Original Party / Settlement Party / Mode) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
        <select
          value={accountOnFilter}
          onChange={(e) => setAccountOnFilter(e.target.value as 'ALL' | 'normal' | 'fake')}
          className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
        >
          <option value="ALL">Account On: All</option>
          <option value="normal">Normal Only</option>
          <option value="fake">Fake (Dual Account)</option>
        </select>
        <input
          type="text"
          value={originalPartyFilter}
          onChange={(e) => setOriginalPartyFilter(e.target.value)}
          placeholder="Filter Original Party (Sales)..."
          className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-52 focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <input
          type="text"
          value={settlementPartyFilter}
          onChange={(e) => setSettlementPartyFilter(e.target.value)}
          placeholder="Filter Settlement / Printed Party..."
          className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-amber-600"
        />
        {(accountOnFilter !== 'ALL' || originalPartyFilter || settlementPartyFilter) && (
          <button
            type="button"
            onClick={() => {
              setAccountOnFilter('ALL');
              setOriginalPartyFilter('');
              setSettlementPartyFilter('');
            }}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 px-2 py-1"
          >
            Clear Dual Filters
          </button>
        )}
      </div>

      {/* Invoice Locks Bar (Area / City / Salesman / Booker / Company / Group / Short Expiry) */}
      {tab === 'invoices' && (
        <InvoiceLocksBar
          locks={invoiceLocks}
          areaOptions={areaOptions}
          cityOptions={cityOptions}
          companyOptions={companyOptions}
          groupOptions={groupOptions}
          salesmen={salesmen}
          salesmanOptions={salesmanOptions}
          matchingCustomerCount={lockedCustomers.length}
          totalCustomerCount={customers.length}
          matchingProductCount={lockedProducts.length}
          totalProductCount={products.length}
          onUpdateLock={handleUpdateInvoiceLock}
          onUnlockField={handleUnlockInvoiceField}
          onUnlockAll={handleUnlockAllInvoices}
        />
      )}

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {statusNotice && (
        <div
          className={`p-3 rounded-lg text-sm border flex items-center justify-between gap-3 ${
            statusNotice.tone === 'offline'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="p-1 opacity-70 hover:opacity-100"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {tab === 'invoices' && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'draft', 'issued', 'paid', 'overdue', 'void'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === st
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'All Statuses' : STATUS_LABEL[st].label}
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">INV#</th>
                    <th className="py-3 px-4">CCV</th>
                    <th className="py-3 px-4">Original Party (Sales &amp; Approval)</th>
                    <th className="py-3 px-4">Settlement / Printed Party</th>
                    <th className="py-3 px-4">Saleman / Booker</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">INV Total</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredInvoices.map((inv) => {
                    const meta = STATUS_LABEL[inv.status];
                    const resolved = resolveInvoiceParties(inv, unifiedParties);
                    const ccvMeta = resolveInvoiceClosedCcv(inv, ccvs, ccvInvoiceLocks);
                    const canPay = rbac.canIssueOrPayInvoice(role) && (inv.status === 'issued' || inv.status === 'overdue');
                    const canIssue = rbac.canIssueOrPayInvoice(role) && inv.status === 'draft';
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">
                          <div>{inv.invoiceNumber}</div>
                          {pendingOfflineInvIds.has(inv.id) && (
                            <div className="mt-0.5 text-[10px] font-sans font-semibold text-amber-700">
                              Offline · Pending Sync
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                          {ccvMeta.isClosed ? (
                            <span
                              title="Closed / Handed Over in this CCV"
                              className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold text-[11px]"
                            >
                              {ccvMeta.ccvNumber}
                            </span>
                          ) : ccvMeta.isAssigned ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <span
                                title={`Included in ${ccvMeta.ccvNumber} (${ccvMeta.ccvStatus || 'Active'})`}
                                className="inline-flex items-center px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-mono font-semibold text-[11px]"
                              >
                                {ccvMeta.ccvNumber}
                              </span>
                              {ccvMeta.ccvStatus && (
                                <span className="text-[10px] font-medium text-slate-500">
                                  {ccvMeta.ccvStatus}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span
                              title={
                                ccvMeta.pendingCcvNumber
                                  ? `Draft in ${ccvMeta.pendingCcvNumber} — not finalized yet`
                                  : 'Not included in any active CCV yet'
                              }
                              className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold text-[11px]"
                            >
                              Unposted
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          <div>
                            {resolved.originalCode ? `${resolved.originalCode}-` : ''}
                            {resolved.originalName}
                          </div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            {resolved.isFake ? 'Account On: Fake (Sales Owner)' : 'Normal Account'}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-xs">
                          {resolved.isFake ? (
                            <div className="font-semibold text-amber-800">
                              {resolved.settlementCode ? `${resolved.settlementCode}-` : ''}
                              {resolved.settlementName}
                            </div>
                          ) : (
                            <span className="text-slate-500">Same as Original</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-xs">
                          {inv.salesmanName?.trim() ? (
                            <span className="text-slate-700 font-medium">{inv.salesmanName}</span>
                          ) : (
                            <span className="text-red-700 font-semibold">Salesman Required</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums">{inv.issueDate}</td>
                        <td className={`py-2.5 px-4 text-xs ${meta.colorClass}`}>{meta.label}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900 tabular-nums">
                          {formatMoney(inv.totalAmount, currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenInspect(inv)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Print / View</span>
                            </button>
                            {canIssue && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleStatusChange(inv, 'issued')}
                                className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md"
                              >
                                Issue
                              </button>
                            )}
                            {canPay && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleStatusChange(inv, 'paid')}
                                className="px-2.5 py-1 text-xs font-medium text-green-700 hover:bg-green-50 rounded-md"
                              >
                                Mark Paid
                              </button>
                            )}
                            {rbac.canDeleteRecord(role) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  await deleteInvoice(actor, inv);
                                  await onReload();
                                  setBusy(false);
                                }}
                                aria-label={`Delete ${inv.invoiceNumber}`}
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
                  {filteredInvoices.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-sm text-slate-500">
                        {customers.length === 0 || products.length === 0
                          ? 'Add at least one Party/Customer and one Inventory SKU (or import CSV) before creating TP invoices.'
                          : 'No sales invoices match the current filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'customers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Code &amp; Original Party</th>
                  <th className="py-3 px-4">Account On</th>
                  <th className="py-3 px-4">Settlement / Printed Party</th>
                  <th className="py-3 px-4">Type / NTN</th>
                  <th className="py-3 px-4">License# &amp; Form 9</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredUnifiedParties.map((p) => {
                  const dirDoc = p.customerDoc;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">
                          {p.custCode ? `${p.custCode}-` : ''}
                          {p.company}
                        </div>
                        <div className="text-xs text-slate-500 truncate max-w-[240px]">
                          {p.address || p.name}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-xs font-semibold">
                        {p.accountOn === 'fake' ? (
                          <span className="text-amber-700">Fake (Dual)</span>
                        ) : (
                          <span className="text-teal-700">Normal</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs">
                        {p.accountOn === 'fake' && p.settlementPartyName ? (
                          <span className="font-semibold text-slate-900">
                            {p.settlementPartyCode ? `${p.settlementPartyCode}-` : ''}
                            {p.settlementPartyName}
                          </span>
                        ) : (
                          <span className="text-slate-400">Same as Original</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700">
                        <div>{p.custType || 'Pharmacy'}</div>
                        <div className="font-mono text-slate-500">{p.ntn || '—'}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600">
                        <div>{p.licenseNo || '—'}</div>
                        <div>{p.form9No || '—'}</div>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {rbac.canManageDualAccounts(role) && (
                            <button
                              type="button"
                              onClick={() => setDualModalParty(p)}
                              className="px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md"
                            >
                              Dual Account
                            </button>
                          )}
                          {dirDoc && rbac.canManageDirectory(role) && (
                            <button
                              type="button"
                              onClick={() => openCustomerModal(dirDoc)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                            >
                              Edit
                            </button>
                          )}
                          {dirDoc && rbac.canDeleteRecord(role) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                await deleteCustomer(actor, dirDoc.id, dirDoc.company);
                                await onReload();
                                setBusy(false);
                              }}
                              aria-label={`Delete ${p.company}`}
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
                {filteredUnifiedParties.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                      No parties found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Distribution TP Invoice Modal */}
      {showInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {rbac.canIssueOrPayInvoice(role) ? 'Create Distribution TP Invoice' : 'Create Draft Invoice'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All billing runs on TP (MRP - 15%) with Batch/Exp, QTY + BON, Cartons/Packets, and u/s 236H WHT.
                </p>
              </div>
              <button type="button" onClick={() => setShowInvoiceModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateInvoice} className="mt-5 space-y-4">
              <InvoiceLocksBar
                compact
                locks={invoiceLocks}
                areaOptions={areaOptions}
                cityOptions={cityOptions}
                companyOptions={companyOptions}
                groupOptions={groupOptions}
                salesmen={salesmen}
                salesmanOptions={salesmanOptions}
                matchingCustomerCount={lockedCustomers.length}
                totalCustomerCount={customers.length}
                matchingProductCount={lockedProducts.length}
                totalProductCount={products.length}
                onUpdateLock={handleUpdateInvoiceLock}
                onUnlockField={handleUnlockInvoiceField}
                onUnlockAll={handleUnlockAllInvoices}
              />

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    Invoice # <span className="text-red-600">*</span>
                  </label>
                  <div
                    className="relative"
                    title={`Mandatory • Auto-generated per year (resets to 0001 every Jan 1 — Year ${nextInvoicePreview.year})`}
                  >
                    <input
                      type="text"
                      required
                      readOnly
                      tabIndex={-1}
                      value={nextInvoicePreview.invoiceNumber}
                      className="w-full pl-2.5 pr-7 py-2 text-xs font-mono font-semibold border border-emerald-300 bg-emerald-50/50 text-emerald-950 rounded-lg cursor-not-allowed"
                    />
                    <Lock className="w-3.5 h-3.5 text-emerald-700 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                  <p className="text-[10px] text-emerald-700 mt-0.5 leading-tight">
                    Auto • Year {nextInvoicePreview.year} (starts 0001)
                  </p>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Original Party / Customer (Sales + Approval)
                  </label>
                  <select
                    required
                    value={selectedCustomerId}
                    onChange={(e) => {
                      const nextCustId = e.target.value;
                      setSelectedCustomerId(nextCustId);
                      syncDraftDualFromCustomer(nextCustId);
                      setLineItems((prev) =>
                        applyOffersToDraftLines(
                          prev.map((li) => ({ ...li, offerManualOverride: false })),
                          nextCustId,
                          issueDate
                        )
                      );
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {lockedCustomers.length === 0 && (
                      <option value="">-- No customers match active Area/City Lock --</option>
                    )}
                    {selectedCustomerId &&
                      !lockedCustomers.some((c) => c.id === selectedCustomerId) &&
                      customers.find((c) => c.id === selectedCustomerId) && (
                        <option value={selectedCustomerId}>
                          [LOCKED OUT] {customers.find((c) => c.id === selectedCustomerId)?.company}
                        </option>
                      )}
                    {lockedCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.custCode ? `${c.custCode}-` : ''}
                        {c.company} ({c.custType || 'Pharmacy'})
                      </option>
                    ))}
                  </select>
                  {(() => {
                    const selCust = customers.find((c) => c.id === selectedCustomerId);
                    if (!selCust) return null;
                    const cMeta = customerLockMetaMap.get(selCust.id) || {
                      areas: [],
                      cities: [],
                      allTokensNorm: [],
                      primaryArea: '',
                      primaryCity: '',
                    };
                    const lockRes = doesCustomerMatchLocks(selCust, cMeta, invoiceLocks);
                    if (lockRes.allowed) return null;
                    return (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold bg-rose-50 border-rose-300 text-rose-800">
                        LOCKED OUT: {lockRes.reasons.join(' ')}
                      </div>
                    );
                  })()}
                  {(() => {
                    const selCust = customers.find((c) => c.id === selectedCustomerId);
                    if (!selCust) return null;
                    const lic = checkCustomerLicense(selCust, issueDate || new Date().toISOString().slice(0, 10), 90);
                    if (!lic.needsAttention) return null;
                    const isExpired = lic.overallStatus === 'expired';
                    return (
                      <div
                        className={`mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex flex-wrap items-center gap-x-2 gap-y-0.5 ${
                          isExpired
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <strong className="uppercase">{isExpired ? 'License Alert:' : 'Renewal Soon:'}</strong>
                        {(lic.licenseStatus === 'expired' || lic.licenseStatus === 'critical' || lic.licenseStatus === 'expiring') && (
                          <span>
                            Drug Lic {lic.licenseNo || ''} ({formatDaysLeftLabel(lic.licenseDaysLeft)})
                          </span>
                        )}
                        {(lic.form9Status === 'expired' || lic.form9Status === 'critical' || lic.form9Status === 'expiring') && (
                          <span>
                            Form-9 {lic.form9No || ''} ({formatDaysLeftLabel(lic.form9DaysLeft)})
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={rbac.canIssueOrPayInvoice(role) ? invoiceStatus : 'draft'}
                    disabled={!rbac.canIssueOrPayInvoice(role)}
                    onChange={(e) => setInvoiceStatus(e.target.value as InvoiceStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    <option value="draft">Draft</option>
                    {rbac.canIssueOrPayInvoice(role) && <option value="issued">Issued</option>}
                    {rbac.canIssueOrPayInvoice(role) && <option value="paid">Paid</option>}
                  </select>
                </div>
              </div>

              {/* Dual Account Routing on Invoice Creation */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Account On
                    </label>
                    <select
                      value={draftAccountOn}
                      disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                      onChange={(e) => {
                        const mode = e.target.value as AccountOnMode;
                        setDraftAccountOn(mode);
                        if (mode === 'normal') setDraftSettlementPartyId('');
                      }}
                      className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                    >
                      <option value="normal">Normal (All on Original Party)</option>
                      <option value="fake">Fake (Dual Account)</option>
                    </select>
                  </div>

                  {draftAccountOn === 'fake' && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-amber-900 mb-1">
                        Payment / Settlement &amp; Printed Account *
                      </label>
                      <select
                        required
                        value={draftSettlementPartyId}
                        disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                        onChange={(e) => setDraftSettlementPartyId(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-medium border border-amber-300 rounded-lg bg-white disabled:bg-slate-100"
                      >
                        <option value="">-- Select Any Existing ERP Party --</option>
                        {unifiedParties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.custCode ? `[${p.custCode}] ` : ''}
                            {p.company}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-slate-600">
                  {draftAccountOn === 'fake' ? (
                    <span>
                      <strong>Sales &amp; Approval:</strong>{' '}
                      {customers.find((c) => c.id === selectedCustomerId)?.company || '—'} ·{' '}
                      <strong className="text-amber-800">Payment &amp; Printed Invoice Customer:</strong>{' '}
                      {unifiedParties.find((p) => p.id === draftSettlementPartyId)?.company || 'Select settlement party'}
                    </span>
                  ) : (
                    <span>Normal Account: Sales, Approval, Payment &amp; Printed Invoice stay on Original Party.</span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1">
                    Booker
                    {isBookerLocked && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800">
                        <Lock className="w-2.5 h-2.5" /> Locked
                      </span>
                    )}
                  </label>
                  {salesmen.length > 0 ? (
                    <SalesmanSelect
                      salesmen={salesmen}
                      valueId={selectedBookerObj?.id}
                      fallbackName={bookerName}
                      disabled={isBookerLocked}
                      roleFilter="Booker"
                      allowClear={!isBookerLocked}
                      placeholder="Optional (Booker)"
                      onChange={(s) => {
                        if (isBookerLocked) return;
                        setSelectedBookerObj(s);
                        setBookerName(s ? s.name : '');
                      }}
                    />
                  ) : (
                    <select
                      value={bookerName}
                      disabled={isBookerLocked}
                      onChange={(e) => setBookerName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-amber-50 disabled:text-amber-900"
                    >
                      <option value="">-- Optional --</option>
                      {salesmanOptions.map((rep) => (
                        <option key={rep.value} value={rep.value}>
                          {rep.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1 flex items-center gap-1">
                    Saleman <span className="text-red-600">*</span>
                    {isSalesmanLocked && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800">
                        <Lock className="w-2.5 h-2.5" /> Locked
                      </span>
                    )}
                  </label>
                  {salesmen.length > 0 ? (
                    <SalesmanSelect
                      salesmen={salesmen}
                      valueId={selectedSalesmanObj?.id}
                      fallbackName={salesmanName}
                      disabled={isSalesmanLocked}
                      roleFilter="Salesman"
                      required
                      placeholder="Select SM Code - Name..."
                      onChange={(s) => {
                        if (isSalesmanLocked) return;
                        setSelectedSalesmanObj(s);
                        setSalesmanName(s ? s.name : '');
                        if (errorMsg) setErrorMsg(null);
                      }}
                    />
                  ) : (
                    <select
                      required
                      value={salesmanName}
                      disabled={isSalesmanLocked}
                      onChange={(e) => {
                        setSalesmanName(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      className={`w-full px-3 py-2 text-sm border rounded-lg bg-white disabled:bg-amber-50 disabled:text-amber-900 ${
                        salesmanName.trim() ? 'border-slate-300' : 'border-amber-400 bg-amber-50/40'
                      }`}
                    >
                      <option value="">-- Add in Salesman Master first --</option>
                      {salesmanOptions.map((rep) => (
                        <option key={rep.value} value={rep.value}>
                          {rep.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={issueDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setIssueDate(nextDate);
                      setLineItems((prev) =>
                        applyOffersToDraftLines(prev, selectedCustomerId, nextDate)
                      );
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1">
                    <Lock className="w-3 h-3 text-slate-400" />
                    Auto WHT (NTN Rule)
                  </label>
                  <div
                    className={`w-full px-2.5 py-2 text-xs font-mono font-bold rounded-lg border flex flex-col justify-center ${
                      draftWhtMeta.hasNtn
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}
                  >
                    <span>{draftWhtMeta.whtRate.toFixed(2)}%</span>
                    <span className="font-sans font-medium text-[10px] leading-tight">
                      {draftWhtMeta.hasNtn ? `NTN: ${draftWhtMeta.ntn}` : 'No NTN Saved'}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Items (FEFO auto-picks earliest valid batch · Batch, Expiry, MRP &amp; TP locked)
                  </span>
                  <button
                    type="button"
                    disabled={lockedProducts.length === 0}
                    onClick={() => {
                      const p = lockedProducts.find((x) => x.status === 'active') || lockedProducts[0];
                      if (p) {
                        const locked = resolveFefoLockedBatch(p, issueDate);
                        const nextLines: DraftInvoiceLine[] = [
                          ...lineItems,
                          {
                            productId: p.id,
                            batchNo: locked.batchNo,
                            expiryDate: locked.expiryDate,
                            batchExp: locked.batchExp,
                            batchLocked: locked.isLocked,
                            priceLocked: locked.isPriceLocked,
                            mrp: locked.mrp,
                            unitPrice: locked.tp,
                            quantity: 1,
                            bonus: 0,
                            cartons: 0,
                            discountAmount: 0,
                          },
                        ];
                        setLineItems(applyOffersToDraftLines(nextLines, selectedCustomerId, issueDate));
                      }
                    }}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    + Add Line Item
                  </button>
                </div>

                <div className="space-y-2 overflow-x-auto">
                  <div className="grid grid-cols-12 gap-1.5 text-[11px] font-semibold text-slate-500 px-1 min-w-[740px]">
                    <div className="col-span-3">ITEM</div>
                    <div className="col-span-2">BATCH &amp; EXP</div>
                    <div className="col-span-1 text-right">MRP</div>
                    <div className="col-span-2 text-right">TP / RATE</div>
                    <div className="col-span-1 text-right">QTY</div>
                    <div className="col-span-1 text-right">BON</div>
                    <div className="col-span-1 text-right">DISC</div>
                    <div className="col-span-1 text-right">DEL</div>
                  </div>
                  {lineItems.map((li, idx) => {
                    const lineProd = products.find((p) => p.id === li.productId);
                    const batchInfo = lineProd
                      ? resolveLockedBatchForProduct(lineProd, stockBatches, li.batchNo)
                      : {
                          batchNo: li.batchNo,
                          expiryDate: li.expiryDate,
                          batchExp: li.batchExp,
                          mrp: li.mrp,
                          tp: li.unitPrice,
                          isLocked: false,
                          isPriceLocked: false,
                          options: [],
                        };
                    return (
                    <div key={idx} className="space-y-1 min-w-[740px]">
                    <div className="grid grid-cols-12 gap-1.5 items-center">
                      <select
                        value={li.productId}
                        onChange={(e) => {
                          const prod = products.find((p) => p.id === e.target.value);
                          const locked = prod
                            ? resolveFefoLockedBatch(prod, issueDate)
                            : {
                                batchNo: '',
                                expiryDate: '',
                                batchExp: '',
                                mrp: 0,
                                tp: 0,
                                isLocked: false,
                                isPriceLocked: false,
                                options: [],
                              };
                          const copy = [...lineItems];
                          copy[idx] = {
                            ...copy[idx],
                            productId: e.target.value,
                            batchNo: locked.batchNo,
                            expiryDate: locked.expiryDate,
                            batchExp: locked.batchExp,
                            batchLocked: locked.isLocked,
                            priceLocked: locked.isPriceLocked,
                            unitPrice: locked.tp,
                            mrp: locked.mrp,
                            offerManualOverride: false,
                          };
                          setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                        }}
                        className="col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {lockedProducts.length === 0 && (
                          <option value="">-- No items match active Company/Group Lock --</option>
                        )}
                        {lineProd && !lockedProducts.some((p) => p.id === lineProd.id) && (
                          <option value={lineProd.id}>
                            [LOCKED OUT] {lineProd.name} ({lineProd.sku})
                          </option>
                        )}
                        {lockedProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.sku})
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const expiryRefDate = issueDate || new Date().toISOString().slice(0, 10);
                        const filteredOptions = (invoiceLocks.minExpiryDays || 0) > 0
                          ? batchInfo.options.filter((o) =>
                              isBatchAllowedByExpiryLock(o.expiryDate, expiryRefDate, invoiceLocks.minExpiryDays).allowed
                            )
                          : batchInfo.options;
                        const hasSelectedInFiltered = filteredOptions.some((o) => o.batchNo === batchInfo.batchNo);
                        if (batchInfo.options.length > 1) {
                          return (
                            <select
                              value={batchInfo.batchNo}
                              onChange={(e) => {
                                const chosen = batchInfo.options.find((o) => o.batchNo === e.target.value);
                                if (!chosen) return;
                                const copy = [...lineItems];
                                copy[idx] = {
                                  ...copy[idx],
                                  batchNo: chosen.batchNo,
                                  expiryDate: chosen.expiryDate,
                                  batchExp: chosen.batchExp,
                                  batchLocked: true,
                                  priceLocked: chosen.tp > 0 || chosen.mrp > 0,
                                  mrp: chosen.mrp,
                                  unitPrice: chosen.tp,
                                  offerManualOverride: false,
                                };
                                setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                              }}
                              title="Locked to Purchase batches — select batch to load its fixed Expiry, MRP & TP"
                              className="col-span-2 px-2 py-1.5 text-xs font-mono border border-emerald-300 bg-emerald-50/40 text-slate-900 rounded-lg"
                            >
                              {!hasSelectedInFiltered && batchInfo.batchNo && (
                                <option value={batchInfo.batchNo}>
                                  [SHORT EXP] {batchInfo.batchExp}
                                </option>
                              )}
                              {filteredOptions.length === 0 && !batchInfo.batchNo && (
                                <option value="">No batch &gt; {invoiceLocks.minExpiryDays}d</option>
                              )}
                              {filteredOptions.map((o) => (
                                <option key={`${o.batchNo}-${o.expiryDate}-${o.tp}`} value={o.batchNo}>
                                  {o.batchExp} · TP {o.tp.toFixed(2)} ({o.closingUnits})
                                </option>
                              ))}
                            </select>
                          );
                        }
                        return null;
                      })()}
                      {batchInfo.options.length <= 1 && (batchInfo.isLocked ? (
                        <div className="col-span-2 relative" title="Fixed from Purchase — Batch & Expiry cannot be edited">
                          <input
                            type="text"
                            readOnly
                            tabIndex={-1}
                            value={batchInfo.batchExp}
                            className="w-full pl-2 pr-6 py-1.5 text-xs font-mono border border-emerald-300 bg-slate-100 text-slate-900 rounded-lg cursor-not-allowed"
                          />
                          <Lock className="w-3 h-3 text-emerald-700 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={li.batchExp}
                          onChange={(e) => {
                            const copy = [...lineItems];
                            copy[idx].batchExp = e.target.value;
                            setLineItems(copy);
                          }}
                          placeholder="No PO batch (manual)"
                          title="No received Purchase batch found for this item yet"
                          className="col-span-2 px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      ))}
                      {batchInfo.isPriceLocked ? (
                        <div className="col-span-1 relative" title="Fixed MRP for this batch — cannot be edited in Invoice">
                          <input
                            type="number"
                            readOnly
                            tabIndex={-1}
                            value={batchInfo.mrp}
                            className="w-full pl-1.5 pr-5 py-1.5 text-xs font-mono text-right border border-emerald-300 bg-slate-100 text-slate-900 rounded-lg cursor-not-allowed"
                          />
                          <Lock className="w-2.5 h-2.5 text-emerald-700 absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={li.mrp}
                          onChange={(e) => {
                            const mrpVal = Math.max(0, Number(e.target.value) || 0);
                            const copy = [...lineItems];
                            copy[idx].mrp = mrpVal;
                            copy[idx].unitPrice = calcTpFromMrp(mrpVal);
                            setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                          }}
                          className="col-span-1 px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                        />
                      )}
                      {batchInfo.isPriceLocked ? (
                        <div className="col-span-2 relative" title="Fixed TP from Purchase for this batch — cannot be edited in Invoice">
                          <input
                            type="number"
                            readOnly
                            tabIndex={-1}
                            value={batchInfo.tp}
                            className="w-full pl-2 pr-6 py-1.5 text-xs font-mono font-semibold text-right border border-emerald-300 bg-slate-100 text-emerald-900 rounded-lg cursor-not-allowed"
                          />
                          <Lock className="w-3 h-3 text-emerald-700 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={li.unitPrice}
                          onChange={(e) => {
                            const tpVal = Math.max(0, Number(e.target.value) || 0);
                            const copy = [...lineItems];
                            copy[idx].unitPrice = tpVal;
                            copy[idx].mrp = calcMrpFromTp(tpVal);
                            setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                          }}
                          className="col-span-2 px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                        />
                      )}
                      <input
                        type="number"
                        min={1}
                        value={li.quantity}
                        onChange={(e) => {
                          const copy = [...lineItems];
                          copy[idx] = {
                            ...copy[idx],
                            quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                            offerManualOverride: false,
                          };
                          setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                        }}
                        className="col-span-1 px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        min={0}
                        value={li.bonus}
                        onChange={(e) => {
                          const copy = [...lineItems];
                          copy[idx] = {
                            ...copy[idx],
                            bonus: Math.max(0, Number(e.target.value) || 0),
                            offerManualOverride: true,
                          };
                          setLineItems(copy);
                        }}
                        className={`col-span-1 px-2 py-1.5 text-xs font-mono text-right border rounded-lg ${
                          li.appliedOfferId && !li.offerManualOverride && li.bonus > 0
                            ? 'border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold'
                            : 'border-slate-300'
                        }`}
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={li.discountAmount}
                        onChange={(e) => {
                          const copy = [...lineItems];
                          copy[idx] = {
                            ...copy[idx],
                            discountAmount: Math.max(0, Number(e.target.value) || 0),
                            offerManualOverride: true,
                          };
                          setLineItems(copy);
                        }}
                        className={`col-span-1 px-2 py-1.5 text-xs font-mono text-right border rounded-lg ${
                          li.appliedOfferId && !li.offerManualOverride && li.discountAmount > 0
                            ? 'border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold'
                            : 'border-slate-300'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setLineItems(
                            applyOffersToDraftLines(
                              lineItems.filter((_, i) => i !== idx),
                              selectedCustomerId,
                              issueDate
                            )
                          )
                        }
                        className="col-span-1 p-1.5 text-slate-400 hover:text-red-700 justify-self-end"
                        aria-label="Remove line"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {(() => {
                      const recalled = findActiveBatchRecall(
                        lineProd?.sku,
                        batchInfo.batchNo || li.batchNo,
                        batchRecalls
                      );
                      const dmgHold = inspectBatchDamageHold(
                        lineProd?.sku,
                        batchInfo.batchNo || li.batchNo,
                        stockBatches,
                        damagedStock
                      );
                      const prodLockCheck = lineProd
                        ? doesProductMatchLocks(productLockMetaMap.get(lineProd.id), invoiceLocks)
                        : { allowed: true, reasons: [] as string[] };
                      const expLockCheck = (invoiceLocks.minExpiryDays || 0) > 0
                        ? isBatchAllowedByExpiryLock(
                            batchInfo.isLocked ? batchInfo.expiryDate : li.expiryDate,
                            issueDate || new Date().toISOString().slice(0, 10),
                            invoiceLocks.minExpiryDays
                          )
                        : { allowed: true, daysLeft: null, expiryIso: null };
                      return (
                        <>
                          {!prodLockCheck.allowed && (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-amber-600 text-white flex items-center justify-between gap-2">
                              <span>LOCKED OUT — {prodLockCheck.reasons.join(' ')}</span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Remove / Switch</span>
                            </div>
                          )}
                          {!expLockCheck.allowed && (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-rose-600 text-white flex items-center justify-between gap-2">
                              <span>SHORT EXPIRY LOCK — {expLockCheck.reason}</span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Cannot Bill</span>
                            </div>
                          )}
                          {recalled && (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-rose-600 text-white flex items-center justify-between gap-2">
                              <span>
                                BLOCKED / QUARANTINED — {recalled.recallNumber} ({recalled.batchCode}): {recalled.reason}
                              </span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Cannot Bill</span>
                            </div>
                          )}
                          {dmgHold.isFullyInDamage ? (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-rose-700 text-white flex items-center justify-between gap-2">
                              <span>
                                DAMAGE HOLD — All {dmgHold.damagedQty} units of batch {batchInfo.batchNo || li.batchNo} are in Damage Stock (available in Transfer Out only).
                              </span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Cannot Bill</span>
                            </div>
                          ) : dmgHold.damagedQty > 0 ? (
                            <div className="px-2.5 py-1 rounded text-[11px] font-medium bg-amber-50 border border-amber-300 text-amber-900 flex items-center justify-between gap-2">
                              <span>
                                Damage Hold Active: {dmgHold.damagedQty} unit(s) excluded from Sales Invoice
                                {dmgHold.saleableQty !== null ? ` · ${dmgHold.saleableQty} saleable left` : ''}
                              </span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Transfer Out Only</span>
                            </div>
                          ) : null}
                        </>
                      );
                    })()}
                    {(li.appliedOfferId || li.appliedHintText) && (
                      <div className="flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] leading-tight border bg-slate-50/80 border-slate-200/80">
                        {li.appliedOfferId ? (
                          li.appliedCapExhausted ? (
                            <span className="text-rose-700 font-medium">
                              {li.appliedOfferNumber}: {li.appliedLimitingCap !== 'none' ? `${li.appliedLimitingCap} ` : ''}cap reached — billed at regular TP
                            </span>
                          ) : li.offerManualOverride ? (
                            <span className="text-slate-600">
                              {li.appliedOfferNumber} ({li.appliedOfferRule}) · Manual override active
                            </span>
                          ) : (li.appliedFullRateQty || 0) > 0 ? (
                            <span className="text-amber-800 font-medium">
                              {li.appliedOfferNumber} ({li.appliedOfferRule}) · {li.appliedEligibleQty} on offer, {li.appliedFullRateQty} at regular TP ({li.appliedLimitingCap} cap)
                            </span>
                          ) : (
                            <span className="text-emerald-800 font-medium">
                              {li.appliedOfferNumber} ({li.appliedOfferRule}) · Auto-applied
                              {li.appliedRemainingCap !== null && li.appliedLimitingCap !== 'none'
                                ? ` · ${li.appliedRemainingCap} left (${li.appliedLimitingCap})`
                                : ''}
                            </span>
                          )
                        ) : (
                          <span className="text-slate-500">{li.appliedHintText}</span>
                        )}
                        {li.appliedOfferId && li.offerManualOverride && (
                          <button
                            type="button"
                            onClick={() => {
                              const copy = [...lineItems];
                              copy[idx] = { ...copy[idx], offerManualOverride: false };
                              setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                            }}
                            className="text-blue-700 hover:text-blue-900 font-semibold whitespace-nowrap"
                          >
                            Re-apply offer
                          </button>
                        )}
                      </div>
                    )}
                    </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  maxLength={500}
                  value={invoiceNotes}
                  onChange={(e) => setInvoiceNotes(e.target.value)}
                  placeholder="Optional payment or dispatch terms"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div>
                    Net Subtotal (TP): <span className="font-mono text-slate-900">{formatMoney(draftSubtotal, currency)}</span> · WHT u/s 236H ({draftWhtMeta.whtRate.toFixed(2)}% — {draftWhtMeta.hasNtn ? 'NTN Saved' : 'No NTN'}):{' '}
                    <span className="font-mono text-slate-900">{formatMoney(draftWht, currency)}</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    INV Total: <span className="font-mono">{formatMoney(draftGrandTotal, currency)}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    In Words: {numberToWordsPKR(draftGrandTotal)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {!salesmanName.trim() && (
                    <span className="text-[11px] font-semibold text-red-700">
                      Select Salesman to proceed
                    </span>
                  )}
                  <button type="button" onClick={() => setShowInvoiceModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !salesmanName.trim()}
                    title={!salesmanName.trim() ? 'Select a Salesman first to create or save an invoice' : ''}
                    className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg"
                  >
                    {busy ? 'Saving...' : 'Save Distribution Invoice'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect Distribution Invoice Modal (Exact Layout Matching Reference Photo) */}
      {inspectInvoice && (() => {
        const resolvedInspect = resolveInvoiceParties(inspectInvoice, unifiedParties);
        const inspectCcvMeta = resolveInvoiceClosedCcv(inspectInvoice, ccvs, ccvInvoiceLocks);
        const exportPayload: Invoice = {
          ...inspectInvoice,
          ccv: inspectCcvMeta.isAssigned ? inspectCcvMeta.ccvNumber : 'Unposted',
          accountOn: resolvedInspect.accountOn,
          settlementPartyId: resolvedInspect.settlementId,
          settlementPartyCode: resolvedInspect.settlementCode,
          settlementPartyName: resolvedInspect.settlementName,
          settlementPartyAddress: resolvedInspect.printedAddress,
          settlementPartyNtn: resolvedInspect.printedNtn,
          settlementPartyType: resolvedInspect.printedType,
          settlementLicenseNo: resolvedInspect.printedLicenseNo,
          settlementLicenseExpiry: resolvedInspect.printedLicenseExpiry,
          settlementForm9No: resolvedInspect.printedForm9No,
          settlementForm9Expiry: resolvedInspect.printedForm9Expiry,
        };
        return (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[94vh] overflow-y-auto p-5 sm:p-7 space-y-4">
            {/* Modal Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 print:hidden">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <FileText className="w-4 h-4 text-slate-700" />
                <span>Status: <strong className={STATUS_LABEL[inspectInvoice.status].colorClass}>{STATUS_LABEL[inspectInvoice.status].label}</strong></span>
                {resolvedInspect.isFake && (
                  <span className="ml-2 px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-900 rounded font-medium">
                    Dual Account · Sales: {resolvedInspect.originalName} → Printed/Payment: {resolvedInspect.printedName}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportDistributionInvoicePdf(exportPayload, inspectItems)}
                  disabled={loadingItems || !inspectInvoice.salesmanName?.trim()}
                  title={!inspectInvoice.salesmanName?.trim() ? 'Assign a Salesman before printing or exporting PDF' : ''}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openWhatsAppPdf({
                      title: `Invoice #${inspectInvoice.invoiceNumber} — ${resolvedInspect.printedName}`,
                      subtitle: `Date: ${inspectInvoice.issueDate} · Net Total: PKR ${Math.round(inspectInvoice.totalAmount).toLocaleString('en-US')}`,
                      suggestedRecipientName: resolvedInspect.printedName,
                      suggestedPhone: findCustomerPhone(
                        resolvedInspect.printedCode || resolvedInspect.printedName
                      ),
                      buildFile: () => createDistributionInvoicePdfFile(exportPayload, inspectItems),
                    })
                  }
                  disabled={loadingItems || !inspectInvoice.salesmanName?.trim()}
                  title={!inspectInvoice.salesmanName?.trim() ? 'Assign a Salesman before sharing invoice' : ''}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp PDF</span>
                </button>
                <button
                  type="button"
                  disabled={!inspectInvoice.salesmanName?.trim()}
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                {rbac.canIssueOrPayInvoice(role) && inspectInvoice.status !== 'paid' && inspectInvoice.status !== 'void' && (
                  <>
                    <button
                      type="button"
                      disabled={busy || !inspectInvoice.salesmanName?.trim()}
                      onClick={() => handleStatusChange(inspectInvoice, 'paid')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-green-700 hover:bg-green-800 disabled:opacity-50 rounded-lg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Mark Paid</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleStatusChange(inspectInvoice, 'void')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Void</span>
                    </button>
                  </>
                )}
                <button type="button" onClick={() => setInspectInvoice(null)} className="p-1.5 text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {!inspectInvoice.salesmanName?.trim() && inspectInvoice.status !== 'void' && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="text-xs text-amber-900">
                  <strong>Salesman Required:</strong> This invoice cannot be issued, paid, or printed until a Salesman is selected.
                </div>
                <div className="flex items-center gap-2">
                  {salesmen.length > 0 ? (
                    <div className="min-w-[220px]">
                      <SalesmanSelect
                        salesmen={salesmen}
                        valueId={assignSalesmanObj?.id}
                        roleFilter="Salesman"
                        placeholder="Select SM Code - Name..."
                        onChange={(s) => {
                          setAssignSalesmanObj(s);
                          setAssignSalesmanValue(s ? s.name : '');
                        }}
                      />
                    </div>
                  ) : (
                    <select
                      value={assignSalesmanValue}
                      onChange={(e) => setAssignSalesmanValue(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-amber-400 rounded-md bg-white"
                    >
                      <option value="">-- Select Salesman --</option>
                      {salesmanOptions.map((rep) => (
                        <option key={rep.value} value={rep.value}>
                          {rep.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={busy || !assignSalesmanValue.trim()}
                    onClick={handleAssignInspectSalesman}
                    className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md disabled:opacity-50"
                  >
                    Assign Salesman
                  </button>
                </div>
              </div>
            )}

            {/* Exact Distribution Invoice Sheet */}
            <div className="text-slate-900 space-y-2 text-xs">
              <div className="flex items-baseline justify-between">
                <span
                  className={`font-mono font-bold text-sm ${
                    inspectCcvMeta.isAssigned ? 'text-slate-900' : 'text-amber-700'
                  }`}
                >
                  CCV: {inspectCcvMeta.label}
                </span>
                <h2 className="font-display text-2xl font-bold tracking-wide text-center flex-1">INVOICE</h2>
                <span className="w-24" />
              </div>

              {/* Boxed Party & Compliance Header (Uses Settlement Party when Fake) */}
              <div className="border border-slate-800 p-3 space-y-1">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline">
                  <div className="sm:col-span-3 font-bold text-base font-mono">INV# {inspectInvoice.invoiceNumber}</div>
                  <div className="sm:col-span-3 font-semibold">Date: <span className="font-mono">{inspectInvoice.issueDate}</span></div>
                  <div className="sm:col-span-3">Booker: {inspectInvoice.bookerName || ''}</div>
                  <div className="sm:col-span-3 sm:text-right">License# <span className="font-mono">{resolvedInspect.printedLicenseNo}</span></div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-baseline">
                  <div className="sm:col-span-6 font-semibold">
                    Party: {resolvedInspect.printedCode ? `${resolvedInspect.printedCode}-` : ''}
                    {resolvedInspect.printedName}
                  </div>
                  <div className="sm:col-span-3">Saleman: <strong>{inspectInvoice.salesmanName || '—'}</strong></div>
                  <div className="sm:col-span-3 sm:text-right">License Expiry: <span className="font-mono">{resolvedInspect.printedLicenseExpiry}</span></div>
                </div>
                <div>Address: <strong>{resolvedInspect.printedAddress}</strong></div>
                <div>NTN: <span className="font-mono">{resolvedInspect.printedNtn}</span></div>
                <div>Type: {resolvedInspect.printedType}</div>
                <div>
                  Form 9: <span className="font-mono">{resolvedInspect.printedForm9No}</span>
                  {resolvedInspect.printedForm9Expiry ? ` (Exp: ${resolvedInspect.printedForm9Expiry})` : ''}
                </div>
              </div>

              {/* Exact Line Items Grid */}
              {loadingItems ? (
                <p className="text-sm text-slate-500 py-6 text-center">Loading invoice line items...</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border border-slate-800 border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-50">
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-left">S#</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-left">ITEM</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-left">BATCH &amp; EXP</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-right">TP / RATE</th>
                        <th colSpan={5} className="border border-slate-700 px-2 py-1 text-center">QUANTITY</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-right">GROSS AMT</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-right">DISCOUNT</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-right">TAX</th>
                        <th rowSpan={2} className="border border-slate-700 px-2 py-1.5 text-right">NET</th>
                      </tr>
                      <tr className="bg-slate-50">
                        <th className="border border-slate-700 px-1.5 py-1 text-right">QTY</th>
                        <th className="border border-slate-700 px-1.5 py-1 text-right">BON</th>
                        <th className="border border-slate-700 px-1.5 py-1 text-right">TTL</th>
                        <th className="border border-slate-700 px-1.5 py-1 text-right">CRTN</th>
                        <th className="border border-slate-700 px-1.5 py-1 text-right">PKT</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inspectItems.map((it, idx) => {
                        const qty = it.quantity || 0;
                        const bon = it.bonus || 0;
                        const ttl = qty + bon;
                        const crtn = it.cartons || 0;
                        const pkt = it.packets ?? ttl;
                        const gross = it.grossAmount ?? qty * it.unitPrice;
                        const disc = it.discountAmount || 0;
                        const lineWht =
                          it.whtAmount ??
                          Number(
                            (
                              (it.lineTotal *
                                (inspectInvoice.whtRate ??
                                  resolveWhtRateForParty(
                                    resolveInvoiceEffectiveNtn({
                                      accountOn: inspectInvoice.accountOn,
                                      customerNtn: inspectInvoice.partyNtn,
                                      settlementPartyName: inspectInvoice.settlementPartyName,
                                      settlementPartyNtn: inspectInvoice.settlementPartyNtn,
                                    })
                                  ).whtRate)) /
                              100
                            ).toFixed(2)
                          );
                        return (
                          <tr key={it.id} className="font-mono">
                            <td className="border border-slate-400 px-2 py-1">{idx + 1}</td>
                            <td className="border border-slate-400 px-2 py-1 font-sans font-medium">{it.productName}</td>
                            <td className="border border-slate-400 px-2 py-1">{it.batchExp || '—'}</td>
                            <td className="border border-slate-400 px-2 py-1 text-right">
                              <div>{it.unitPrice.toFixed(2)}</div>
                              {it.mrp && it.mrp > 0 ? (
                                <div className="text-[9px] text-slate-500">MRP {it.mrp.toFixed(2)}</div>
                              ) : null}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1 text-right">{qty}</td>
                            <td className="border border-slate-400 px-1.5 py-1 text-right">{bon}</td>
                            <td className="border border-slate-400 px-1.5 py-1 text-right">{ttl}</td>
                            <td className="border border-slate-400 px-1.5 py-1 text-right">{crtn}</td>
                            <td className="border border-slate-400 px-1.5 py-1 text-right">{pkt}</td>
                            <td className="border border-slate-400 px-2 py-1 text-right">{gross.toFixed(2)}</td>
                            <td className="border border-slate-400 px-2 py-1 text-right">{disc > 0 ? disc.toFixed(2) : ''}</td>
                            <td className="border border-slate-400 px-2 py-1 text-right">WHT: {lineWht.toFixed(2)}</td>
                            <td className="border border-slate-400 px-2 py-1 text-right font-semibold">{it.lineTotal.toFixed(2)}</td>
                          </tr>
                        );
                      })}
                      {/* Gray Summary Row */}
                      <tr className="bg-slate-200 font-bold font-mono">
                        <td colSpan={2} className="border border-slate-700 px-2 py-1.5 font-sans">
                          Items: {inspectItems.length}
                        </td>
                        <td colSpan={2} className="border border-slate-700 px-2 py-1.5 text-center">
                          &lt;&lt;INV# {inspectInvoice.invoiceNumber}&gt;&gt;
                        </td>
                        <td className="border border-slate-700 px-1.5 py-1.5 text-right">
                          {inspectInvoice.totalUnits ?? inspectItems.reduce((s, i) => s + i.quantity, 0)}
                        </td>
                        <td className="border border-slate-700 px-1.5 py-1.5 text-right">
                          {inspectInvoice.totalBonus ?? inspectItems.reduce((s, i) => s + (i.bonus || 0), 0)}
                        </td>
                        <td className="border border-slate-700 px-1.5 py-1.5 text-right">
                          {(inspectInvoice.totalUnits ?? inspectItems.reduce((s, i) => s + i.quantity, 0)) +
                            (inspectInvoice.totalBonus ?? inspectItems.reduce((s, i) => s + (i.bonus || 0), 0))}
                        </td>
                        <td className="border border-slate-700 px-1.5 py-1.5 text-right">
                          {inspectInvoice.totalCartons ?? 0}
                        </td>
                        <td className="border border-slate-700 px-1.5 py-1.5 text-right">
                          {inspectInvoice.totalPackets ??
                            inspectItems.reduce((s, i) => s + (i.packets ?? i.quantity + (i.bonus || 0)), 0)}
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right">
                          {inspectInvoice.subtotal.toFixed(2)}
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right">
                          {inspectInvoice.discountTotal ?? 0}
                        </td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right">0</td>
                        <td className="border border-slate-700 px-2 py-1.5 text-right">
                          {Math.round(inspectInvoice.subtotal).toLocaleString('en-US')}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Withholding Tax 236H + Total in Words + INV Total */}
              <div className="pt-2 space-y-2">
                <div className="flex justify-end items-center gap-6 font-mono text-xs">
                  <span>
                    Withholding / Advance Tax u/s 236H On Net Total @{' '}
                    {(
                      inspectInvoice.whtRate ??
                      resolveWhtRateForParty(
                        resolveInvoiceEffectiveNtn({
                          accountOn: inspectInvoice.accountOn,
                          customerNtn: inspectInvoice.partyNtn,
                          settlementPartyName: inspectInvoice.settlementPartyName,
                          settlementPartyNtn: inspectInvoice.settlementPartyNtn,
                        })
                      ).whtRate
                    ).toFixed(2)}
                    % on {Math.round(inspectInvoice.subtotal)}
                  </span>
                  <span className="font-semibold">
                    {(
                      inspectInvoice.whtAmount ??
                      Number(
                        (
                          (inspectInvoice.subtotal *
                            (inspectInvoice.whtRate ??
                              resolveWhtRateForParty(
                                resolveInvoiceEffectiveNtn({
                                  accountOn: inspectInvoice.accountOn,
                                  customerNtn: inspectInvoice.partyNtn,
                                  settlementPartyName: inspectInvoice.settlementPartyName,
                                  settlementPartyNtn: inspectInvoice.settlementPartyNtn,
                                })
                              ).whtRate)) /
                          100
                        ).toFixed(2)
                      )
                    ).toFixed(2)}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pt-1">
                  <div>
                    Inv Total In Words:{' '}
                    <strong>{inspectInvoice.amountInWords || numberToWordsPKR(inspectInvoice.totalAmount)}</strong>
                  </div>
                  <div className="font-mono text-lg font-bold text-slate-900">
                    INV Total: {Math.round(inspectInvoice.totalAmount).toLocaleString('en-US')}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-300 flex items-center justify-between text-[11px] font-semibold">
                  <span>Warranty: FORM 2A (See Rules 19 and 30)</span>
                  <span className="font-mono">INV# {inspectInvoice.invoiceNumber}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Party / Customer Modal with License, NTN, Form 9 */}
      {showCustomerModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingCustomer ? 'Edit Party / Pharmacy' : 'Add Party / Pharmacy'}
              </h3>
              <button type="button" onClick={() => setShowCustomerModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCustomer} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Party Code {editingCustomer ? '(Locked)' : ''}
                  </label>
                  <input
                    maxLength={40}
                    readOnly={Boolean(editingCustomer)}
                    disabled={Boolean(editingCustomer)}
                    value={custForm.custCode}
                    onChange={(e) => {
                      if (editingCustomer) return;
                      setCustForm({ ...custForm, custCode: e.target.value });
                    }}
                    placeholder="3945"
                    className={`w-full px-3 py-2 text-sm font-mono border rounded-lg ${
                      editingCustomer
                        ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                        : 'border-slate-300'
                    }`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Party / Pharmacy Name</label>
                  <input required maxLength={120} value={custForm.company} onChange={(e) => setCustForm({ ...custForm, company: e.target.value, name: custForm.name || e.target.value })} placeholder="MEDASK PHARMACY KOHAT-3" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact Name</label>
                  <input required maxLength={120} value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Party Type</label>
                  <select value={custForm.custType} onChange={(e) => setCustForm({ ...custForm, custType: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    <option value="Doctor">Doctor</option>
                    <option value="Pharmacy">Pharmacy</option>
                    <option value="Retailer">Retailer</option>
                    <option value="Hospital">Hospital</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">NTN</label>
                  <input maxLength={40} value={custForm.ntn} onChange={(e) => setCustForm({ ...custForm, ntn: e.target.value })} placeholder="7944576" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                  <div className="text-[10px] text-slate-500 mt-1">
                    {resolveWhtRateForParty(custForm.ntn).hasNtn
                      ? 'Auto WHT on invoice: 0.5% (NTN Saved)'
                      : 'Blank NTN → Auto WHT on invoice: 2.50%'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">License#</label>
                  <input maxLength={60} value={custForm.licenseNo} onChange={(e) => setCustForm({ ...custForm, licenseNo: e.target.value })} placeholder="8B-ZP1923D29" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">License Expiry</label>
                  <input maxLength={20} value={custForm.licenseExpiry} onChange={(e) => setCustForm({ ...custForm, licenseExpiry: e.target.value })} placeholder="28/10/2028" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Form 9#</label>
                  <input maxLength={60} value={custForm.form9No} onChange={(e) => setCustForm({ ...custForm, form9No: e.target.value })} placeholder="8D-023EA29B1" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Form 9 Expiry</label>
                  <input maxLength={20} value={custForm.form9Expiry} onChange={(e) => setCustForm({ ...custForm, form9Expiry: e.target.value })} placeholder="28/10/2028" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input maxLength={40} value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email (Optional)</label>
                  <input type="email" maxLength={160} value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select value={custForm.status} onChange={(e) => setCustForm({ ...custForm, status: e.target.value as 'active' | 'inactive' })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input maxLength={240} value={custForm.address} onChange={(e) => setCustForm({ ...custForm, address: e.target.value })} placeholder="CMH KOHAT CANTONMENT KOHAT" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>

              {/* Dual Account Configuration inside Party Modal */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Account On</label>
                    <select
                      value={custForm.accountOn}
                      onChange={(e) =>
                        setCustForm({
                          ...custForm,
                          accountOn: e.target.value as AccountOnMode,
                          settlementPartyId: e.target.value === 'normal' ? '' : custForm.settlementPartyId,
                        })
                      }
                      className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="normal">Normal (All transactions on this party)</option>
                      <option value="fake">Fake (Dual Account)</option>
                    </select>
                  </div>

                  {custForm.accountOn === 'fake' && (
                    <div>
                      <label className="block text-xs font-semibold text-amber-900 mb-1">
                        Payment / Settlement Account *
                      </label>
                      <select
                        required
                        value={custForm.settlementPartyId}
                        onChange={(e) => setCustForm({ ...custForm, settlementPartyId: e.target.value })}
                        className="w-full px-3 py-2 text-xs border border-amber-300 rounded-lg bg-white"
                      >
                        <option value="">-- Select Settlement Party --</option>
                        {unifiedParties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.custCode ? `[${p.custCode}] ` : ''}
                            {p.company}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Original Party always keeps Sales &amp; Approval. Settlement Party receives Payments &amp; Printed Invoice Customer Name when Account On = Fake.
                </p>
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowCustomerModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : 'Save Party'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <DualAccountConfigModal
        open={Boolean(dualModalParty)}
        party={dualModalParty}
        allParties={unifiedParties}
        actor={actor}
        onClose={() => setDualModalParty(null)}
        onSaved={() => {
          void onReload();
        }}
      />
    </div>
  );
}
