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
  History,
  ShieldAlert,
  MessageCircle,
  Lock,
  Copy,
  Tag,
  CalendarOff,
  ClipboardList,
  Keyboard,
  WifiOff,
  Users,
} from 'lucide-react';
import { SearchableSelect } from '../SearchableSelect';
import {
  AccountOnMode,
  AvailabilityDocument,
  CashBookEntry,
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
  checkAvailableStockLock,
  checkCashOnlyPartyLock,
  checkCreditLimitLock,
  checkDuplicateSameDayLock,
  checkInvoiceDateLock,
  checkLineDiscountBonusLock,
  checkOverdueBillsLock,
  clearAllInvoiceLocks,
  clearInvoiceLockFieldFromConfig,
  doesCustomerMatchLocks,
  doesProductMatchLocks,
  filterBatchesByExpiryLock,
  filterCustomersByLocks,
  filterProductsByLocks,
  findSameDayDuplicateInvoices,
  getUniqueAreaOptions,
  getUniqueCityOptions,
  getUniqueCompanyOptions,
  getUniqueCustTypeOptions,
  getUniqueGroupOptions,
  isBatchAllowedByExpiryLock,
  loadInvoiceLocks,
  saveInvoiceLocks,
  type InvoiceLockConfig,
  type InvoiceLockFieldKey,
} from '../../lib/invoiceLocksEngine';
import {
  checkPeriodLock,
  findSaleHistoryForProduct,
  makeCashReversalDocId,
  shouldReverseCashBookOnInvoiceAction,
} from '../../lib/accountingControlsEngine';
import {
  calcDiscountAmountFromPct,
  calcDiscountPct,
  calcDualLineDiscount,
  findPartyRateContract,
  formatDiscountPctAndValue,
  loadPartyRateContracts,
  matchRepeatInvoiceItems,
  savePartyRateContracts,
  upsertPartyRateContract,
  type InvoicePrintFormat,
  type PartyRateContract,
} from '../../lib/opsEnhancementsEngine';
import {
  buildCombinedPickingSheet,
  computeShiftedDueDateFromIssue,
  loadHolidayCalendar,
  saveHolidayCalendar,
  shiftDueDateToWorkingDay,
  type CombinedPickingSheet,
  type HolidayCalendarConfig,
} from '../../lib/dispatchRoiEngine';
import { SalesmanSelect } from '../SalesmanSelect';
import { calcMrpFromTp, calcTpFromMrp, formatMoney, numberToWordsPKR, rbac } from '../../lib/rbac';
import { getAvailableProductBatches, resolveLockedBatchForProduct } from '../../lib/batchLock';
import { formatDaysLeftLabel, pickFefoBatchNo } from '../../lib/expiryAlerts';
import { checkCustomerLicense } from '../../lib/licenseAlerts';
import { findActiveBatchRecall } from '../../lib/batchRecallEngine';
import { inspectBatchDamageHold } from '../../lib/damageStockEngine';
import { previewNextInvoiceNumber } from '../../lib/invoiceNumberEngine';
import { checkBillSummaryDeleteProtection, resolveInvoiceClosedCcv } from '../../lib/ccvEngine';
import {
  resolveInvoiceEffectiveNtn,
  resolveWhtRateForParty,
} from '../../lib/taxEngine';
import {
  buildCustomMedRepParty,
  buildMedRepSettlementParties,
  buildUnifiedPartyList,
  isMedRepSettlement,
  matchesPartyFilter,
  MED_REP_SETTLEMENT_TYPE,
  resolveInvoiceParties,
  type AccountOnFilterMode,
  type AccountOnSelectMode,
  UnifiedParty,
} from '../../lib/dualAccount';
import { DualAccountConfigModal } from '../DualAccountConfigModal';
import {
  ActorContext,
  assignInvoiceSalesman,
  createCashBookEntry,
  createInvoiceWithItems,
  deleteCustomer,
  deleteInvoice,
  fetchInvoiceItems,
  saveCustomer,
  updateInvoiceStatus,
} from '../../lib/erpService';
import {
  isDevotechInvoiceId,
  synthesizeInvoiceItemsFromDistributionSales,
} from '../../lib/devotechPersistence';
import { buildDiscountPoolEntry } from '../../lib/discountPoolEngine';
import {
  DEFAULT_CREDIT_POLICY,
  computeOutstandingMaps,
  evaluateCreditAndClosingPolicy,
  type CreditPolicyConfig,
} from '../../lib/creditPolicyEngine';
import {
  deleteInvoiceDiscountBreakdown,
  fetchCreditPolicy,
  saveInvoiceDiscountBreakdown,
  setInvoiceDiscountPoolStatus,
} from '../../lib/serverAuthClient';
import {
  createDistributionInvoicePdfFile,
  exportBulkDistributionInvoicesPdf,
  exportCombinedPickingSheetPdf,
  exportDistributionInvoicePdf,
} from '../../lib/importExport';
import { getOfflineQueue, OFFLINE_QUEUE_EVENT } from '../../lib/offlineQueue';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { useMenuPresence } from '../../hooks/useMenuPresence';
import { useOnlineStatus } from '../../lib/usePWAInstall';
import { getOrCreateDeviceCode } from '../../lib/multiUserSafetyEngine';
import {
  formatOfferRuleSummary,
  resolveInvoiceLinesWithOffers,
} from '../../lib/salesOffersEngine';
import { recordSalesOfferUsage } from '../../lib/salesOffersService';
import {
  checkNarcoticsSaleLock,
  evaluateCustomerNarcoticsLicense,
  isItemNarcotic,
} from '../../lib/narcoticsEngine';
import { validateStockLine } from '../../lib/batchExpiryGuard';
import { AvailabilityView } from './AvailabilityView';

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
  availabilities?: AvailabilityDocument[];
  cashBookEntries?: CashBookEntry[];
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
  normalDiscountPct?: number;
  specialDiscountPct?: number;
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
  contractRateApplied?: boolean;
  contractRateNote?: string;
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
  availabilities = [],
  cashBookEntries = [],
  newInvoiceTrigger = 0,
  onReload,
}: SalesViewProps) {
  const { openWhatsAppPdf, findCustomerPhone } = useWhatsAppShare();
  const isOnline = useOnlineStatus();
  const menuPeers = useMenuPresence('sales', actor.displayName);
  const [tab, setTab] = useState<'invoices' | 'availability' | 'sales_from_availability' | 'customers'>('invoices');
  const [convertPreselectId, setConvertPreselectId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [accountOnFilter, setAccountOnFilter] = useState<AccountOnFilterMode>('ALL');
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
  const [draftAccountMode, setDraftAccountMode] = useState<AccountOnSelectMode>('normal');
  const draftAccountOn: AccountOnMode = draftAccountMode === 'normal' ? 'normal' : 'fake';
  const [draftSettlementPartyId, setDraftSettlementPartyId] = useState('');
  const [draftMedRepId, setDraftMedRepId] = useState('');
  const [draftCustomMedRepName, setDraftCustomMedRepName] = useState('');
  const [bookerName, setBookerName] = useState('');
  const [selectedBookerObj, setSelectedBookerObj] = useState<SalesmanDocument | null>(null);
  const [salesmanName, setSalesmanName] = useState('');
  const [selectedSalesmanObj, setSelectedSalesmanObj] = useState<SalesmanDocument | null>(null);
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
  const [invoiceStatus, setInvoiceStatus] = useState<InvoiceStatus>('draft');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [lineItems, setLineItems] = useState<DraftInvoiceLine[]>([]);
  const [invoiceEntryMode, setInvoiceEntryMode] = useState<'normal' | 'special'>('normal');
  const [normDiscTextMap, setNormDiscTextMap] = useState<Record<number, string>>({});
  const [activeHistoryLineIdx, setActiveHistoryLineIdx] = useState<number | null>(null);
  const [historyScope, setHistoryScope] = useState<'party' | 'all'>('party');
  const [invoiceLocks, setInvoiceLocks] = useState<InvoiceLockConfig>(() => loadInvoiceLocks(actor.uid));
  const [creditPolicy, setCreditPolicy] = useState<CreditPolicyConfig>(DEFAULT_CREDIT_POLICY);

  useEffect(() => {
    setInvoiceLocks(loadInvoiceLocks(actor.uid));
  }, [actor.uid]);

  useEffect(() => {
    let active = true;
    fetchCreditPolicy()
      .then((pol) => {
        if (active) setCreditPolicy(pol);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [showInvoiceModal]);

  const outstandingMaps = useMemo(() => computeOutstandingMaps(invoices), [invoices]);

  // Invoice Inspect Modal (Distribution Layout)
  const [inspectInvoice, setInspectInvoice] = useState<Invoice | null>(null);
  const [inspectItems, setInspectItems] = useState<InvoiceItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [assignSalesmanValue, setAssignSalesmanValue] = useState('');
  const [assignSalesmanObj, setAssignSalesmanObj] = useState<SalesmanDocument | null>(null);
  const [printFormat, setPrintFormat] = useState<InvoicePrintFormat>('a4');

  // Party-wise Custom Rate Contracts (#4)
  const [partyContracts, setPartyContracts] = useState<PartyRateContract[]>(() =>
    loadPartyRateContracts()
  );
  const [showContractsModal, setShowContractsModal] = useState(false);
  const [contractForm, setContractForm] = useState({
    customerId: '',
    productId: '',
    contractTp: 0,
    contractDiscountPct: 0,
    notes: '',
  });

  // Bulk Invoice Print & Combined Picking Sheet (#1)
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [pickingSheetModal, setPickingSheetModal] = useState<CombinedPickingSheet | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Holiday / Sunday Auto Due-Date Shift (#29)
  const [holidayConfig, setHolidayConfig] = useState<HolidayCalendarConfig>(() => loadHolidayCalendar());
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayLabel, setNewHolidayLabel] = useState('');
  const [dueShiftNotice, setDueShiftNotice] = useState<string>('');

  // Quick Keyboard Billing Mode (#38)
  const [posFocusLineIdx, setPosFocusLineIdx] = useState<number | null>(null);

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
    narcoticsLicenseNo: '',
    narcoticsLicenseExpiry: '',
    creditLimit: 100000,
    balance: 0,
    status: 'active' as 'active' | 'inactive',
    accountOn: 'normal' as AccountOnMode,
    settlementPartyId: '',
    cashOnly: false,
    cashOnlyReason: '',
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
  const medRepParties = useMemo(
    () => buildMedRepSettlementParties(salesReps),
    [salesReps]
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
  const custTypeOptions = useMemo(
    () => getUniqueCustTypeOptions(customers, invoiceLocks.custType),
    [customers, invoiceLocks.custType]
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
      if (patch.area !== undefined || patch.city !== undefined || patch.custType !== undefined) {
        const nextAllowed = filterCustomersByLocks(customers, distributionSales, next);
        if (selectedCustomerId && !nextAllowed.some((c) => c.id === selectedCustomerId)) {
          setSelectedCustomerId('');
          syncDraftDualFromCustomer('');
          setLineItems((prev) => applyOffersToDraftLines(prev, '', issueDate));
        }
      }
      if (patch.maxBackdateDays !== undefined && patch.maxBackdateDays === 0) {
        const todayIso = new Date().toISOString().slice(0, 10);
        if (issueDate !== todayIso) {
          setIssueDate(todayIso);
          setLineItems((prev) => applyOffersToDraftLines(prev, selectedCustomerId, todayIso));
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
            settlementPartyType: resolved.printedType,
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
    setDraftMedRepId('');
    setDraftCustomMedRepName('');
    if (cust?.accountOn === 'fake' && cust.settlementPartyName) {
      setDraftAccountMode('fake');
      setDraftSettlementPartyId(cust.settlementPartyId || '');
    } else {
      setDraftAccountMode('normal');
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
        const offerGross = Math.max(0, li.quantity) * (Number(r.eligibleQty ? li.unitPrice : li.unitPrice) || 0);
        const autoOfferDiscPct =
          !li.offerManualOverride && offerGross > 0 && r.discountAmount > 0
            ? calcDiscountPct(r.discountAmount, offerGross)
            : 0;
        return {
          ...li,
          bonus: li.offerManualOverride ? li.bonus : r.bonusQty,
          normalDiscountPct: li.offerManualOverride ? li.normalDiscountPct : autoOfferDiscPct,
          specialDiscountPct: li.offerManualOverride ? li.specialDiscountPct : 0,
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
        normalDiscountPct: li.offerManualOverride ? li.normalDiscountPct : 0,
        specialDiscountPct: li.offerManualOverride ? li.specialDiscountPct : 0,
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

  const switchInvoiceEntryMode = (nextMode: 'normal' | 'special') => {
    setInvoiceEntryMode(nextMode);
    setNormDiscTextMap({});
    setErrorMsg(null);
    if (nextMode === 'normal') {
      setLineItems((prev) =>
        prev.map((li) => {
          const prod = products.find((p) => p.id === li.productId);
          const locked = prod ? resolveLockedBatchForProduct(prod, stockBatches, li.batchNo) : null;
          const tp = locked?.isPriceLocked ? locked.tp : Math.max(0, li.unitPrice);
          const gross = Math.max(0, li.quantity) * tp;
          const safeNorm = Math.max(0, li.normalDiscountPct ?? calcDiscountPct(li.discountAmount, gross));
          const dual = calcDualLineDiscount({
            grossAmount: gross,
            normalDiscountPct: safeNorm,
            specialDiscountPct: 0,
            allowNegativeNormal: false,
          });
          return {
            ...li,
            normalDiscountPct: dual.normalDiscountPct,
            specialDiscountPct: 0,
            discountAmount: dual.totalDiscountAmount,
          };
        })
      );
    }
  };

  const openNewInvoiceModal = (mode: 'normal' | 'special' = 'normal') => {
    setInvoiceEntryMode(mode);
    setErrorMsg(null);
    setActiveHistoryLineIdx(null);
    setHistoryScope('party');
    // Do NOT pre-select customer or item — user searches and selects explicitly
    setSelectedCustomerId('');
    syncDraftDualFromCustomer('');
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
    const modalDate =
      invoiceLocks.maxBackdateDays === 0 ? new Date().toISOString().slice(0, 10) : issueDate;
    if (modalDate !== issueDate) {
      setIssueDate(modalDate);
    }
    const shiftedDue = computeShiftedDueDateFromIssue(modalDate, 14, holidayConfig);
    setDueDate(shiftedDue.shiftedDate);
    setDueShiftNotice(shiftedDue.wasShifted ? shiftedDue.reason : '');
    const initialLines: DraftInvoiceLine[] = [
      {
        productId: '',
        batchNo: '',
        expiryDate: '',
        batchExp: '',
        batchLocked: false,
        priceLocked: false,
        mrp: 0,
        unitPrice: 0,
        quantity: 1,
        bonus: 0,
        cartons: 0,
        normalDiscountPct: 0,
        specialDiscountPct: 0,
        discountAmount: 0,
      },
    ];
    setLineItems(initialLines);
    setNormDiscTextMap({});
    setShowInvoiceModal(true);
  };

  const applyContractsToDraftLines = (
    drafts: DraftInvoiceLine[],
    custId: string
  ): DraftInvoiceLine[] => {
    if (!custId || drafts.length === 0) {
      return drafts.map((li) => ({ ...li, contractRateApplied: false, contractRateNote: undefined }));
    }
    return drafts.map((li) => {
      const contract = findPartyRateContract(partyContracts, custId, li.productId);
      if (!contract) {
        return { ...li, contractRateApplied: false, contractRateNote: undefined };
      }
      const nextTp = !li.priceLocked && contract.contractTp > 0 ? contract.contractTp : li.unitPrice;
      const nextMrp = !li.priceLocked && contract.contractTp > 0 ? calcMrpFromTp(contract.contractTp) : li.mrp;
      const pct = contract.contractDiscountPct || 0;
      const nextGross = Math.max(0, nextTp * Math.max(1, li.quantity));
      const useContractDisc = !li.offerManualOverride && pct > 0;
      const dual = useContractDisc
        ? calcDualLineDiscount({ grossAmount: nextGross, normalDiscountPct: pct, specialDiscountPct: 0 })
        : null;
      const nextDisc = dual ? dual.totalDiscountAmount : li.discountAmount;
      const noteParts: string[] = [];
      if (!li.priceLocked && contract.contractTp > 0) noteParts.push(`TP ${contract.contractTp}`);
      if (pct > 0) noteParts.push(`Disc ${pct}%`);
      if (noteParts.length === 0) {
        return { ...li, contractRateApplied: false, contractRateNote: undefined };
      }
      return {
        ...li,
        unitPrice: nextTp,
        mrp: nextMrp,
        normalDiscountPct: dual ? pct : li.normalDiscountPct,
        specialDiscountPct: dual ? 0 : li.specialDiscountPct,
        discountAmount: nextDisc,
        contractRateApplied: true,
        contractRateNote: noteParts.join(' · '),
      };
    });
  };

  const loadInvoiceItems = async (inv: Invoice): Promise<InvoiceItem[]> => {
    if (isDevotechInvoiceId(inv.id)) {
      return synthesizeInvoiceItemsFromDistributionSales(inv, distributionSales);
    }
    const rawItems = await fetchInvoiceItems(inv.id);
    return rawItems.length > 0
      ? rawItems
      : synthesizeInvoiceItemsFromDistributionSales(inv, distributionSales);
  };

  const handleRepeatInvoice = async (inv: Invoice) => {
    setErrorMsg(null);
    setStatusNotice(null);
    setActiveHistoryLineIdx(null);
    setHistoryScope('party');
    setBusy(true);
    try {
      const sourceItems = await loadInvoiceItems(inv);
      const matched = matchRepeatInvoiceItems(sourceItems, products);
      const todayIso = new Date().toISOString().slice(0, 10);
      const cust = customers.find((c) => c.id === inv.customerId);
      const custId = cust?.id || inv.customerId || customers[0]?.id || '';
      setSelectedCustomerId(custId);
      if (isMedRepSettlement(inv)) {
        setDraftAccountMode('med_rep');
        setDraftSettlementPartyId('');
        const matchedRep = medRepParties.find(
          (r) =>
            (inv.settlementPartyId && r.id === inv.settlementPartyId) ||
            (inv.settlementPartyCode && r.custCode.toLowerCase() === inv.settlementPartyCode.toLowerCase()) ||
            (inv.settlementPartyName && r.company.toLowerCase() === inv.settlementPartyName.toLowerCase())
        );
        if (matchedRep) {
          setDraftMedRepId(matchedRep.id);
          setDraftCustomMedRepName('');
        } else {
          setDraftMedRepId('__custom__');
          setDraftCustomMedRepName(inv.settlementPartyName || '');
        }
      } else if (inv.accountOn === 'fake' && inv.settlementPartyId) {
        setDraftAccountMode('fake');
        setDraftSettlementPartyId(inv.settlementPartyId);
        setDraftMedRepId('');
        setDraftCustomMedRepName('');
      } else {
        syncDraftDualFromCustomer(custId);
      }
      setBookerName(inv.bookerName || '');
      const bkObj = salesmen.find(
        (s) => s.name.trim().toLowerCase() === (inv.bookerName || '').trim().toLowerCase()
      );
      setSelectedBookerObj(bkObj || null);
      setSalesmanName(inv.salesmanName || '');
      const smObj = salesmen.find(
        (s) => s.name.trim().toLowerCase() === (inv.salesmanName || '').trim().toLowerCase()
      );
      setSelectedSalesmanObj(smObj || null);
      setIssueDate(todayIso);
      const repeatDue = computeShiftedDueDateFromIssue(todayIso, 14, holidayConfig);
      setDueDate(repeatDue.shiftedDate);
      setDueShiftNotice(repeatDue.wasShifted ? repeatDue.reason : '');
      setInvoiceStatus(
        rbac.canIssueOrPayInvoice(role)
          ? cust?.cashOnly
            ? 'paid'
            : 'issued'
          : 'draft'
      );
      setInvoiceNotes(inv.notes ? `${inv.notes} (Copy of #${inv.invoiceNumber})` : `Copy of #${inv.invoiceNumber}`);

      const draftLines: DraftInvoiceLine[] = matched.map((m) => {
        const prod = products.find((p) => p.id === m.product.id)!;
        const locked = resolveFefoLockedBatch(prod, todayIso);
        return {
          productId: prod.id,
          batchNo: locked.batchNo,
          expiryDate: locked.expiryDate,
          batchExp: locked.batchExp,
          batchLocked: locked.isLocked,
          priceLocked: locked.isPriceLocked,
          mrp: locked.isPriceLocked ? locked.mrp : m.unitPrice > 0 ? calcMrpFromTp(m.unitPrice) : locked.mrp,
          unitPrice: locked.isPriceLocked ? locked.tp : m.unitPrice > 0 ? m.unitPrice : locked.tp,
          quantity: m.quantity,
          bonus: m.bonus,
          cartons: m.cartons,
          normalDiscountPct:
            m.discountAmount > 0
              ? calcDiscountPct(
                  m.discountAmount,
                  Math.max(
                    0,
                    m.quantity * (locked.isPriceLocked ? locked.tp : m.unitPrice > 0 ? m.unitPrice : locked.tp)
                  )
                )
              : 0,
          specialDiscountPct: 0,
          discountAmount: m.discountAmount,
          offerManualOverride: m.bonus > 0 || m.discountAmount > 0,
        };
      });

      const finalLines = draftLines.length > 0
        ? applyOffersToDraftLines(applyContractsToDraftLines(draftLines, custId), custId, todayIso)
        : [];
      setLineItems(finalLines);
      setInvoiceEntryMode('normal');
      setNormDiscTextMap({});
      setShowInvoiceModal(true);
      if (matched.length < sourceItems.length) {
        setStatusNotice({
          tone: 'success',
          text: `Copied ${matched.length}/${sourceItems.length} items from INV #${inv.invoiceNumber} with fresh FEFO batches.`,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to copy invoice items.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveContract = (e: React.FormEvent) => {
    e.preventDefault();
    const cust = customers.find((c) => c.id === contractForm.customerId);
    const prod = products.find((p) => p.id === contractForm.productId);
    if (!cust || !prod) return;
    const next = upsertPartyRateContract(partyContracts, {
      customerId: cust.id,
      customerName: cust.company || cust.name,
      customerCode: cust.custCode,
      productId: prod.id,
      productSku: prod.sku,
      productName: prod.name,
      contractTp: Number(contractForm.contractTp) || 0,
      contractDiscountPct:
        Number(contractForm.contractDiscountPct) > 0
          ? Number(contractForm.contractDiscountPct)
          : undefined,
      notes: contractForm.notes.trim() || undefined,
    });
    setPartyContracts(next);
    savePartyRateContracts(next);
    setContractForm({ customerId: cust.id, productId: '', contractTp: 0, contractDiscountPct: 0, notes: '' });
  };

  const handleDeleteContract = (id: string) => {
    const next = partyContracts.filter((c) => c.id !== id);
    setPartyContracts(next);
    savePartyRateContracts(next);
  };

  // #1 Bulk Invoice Print & Combined Picking Sheet helpers
  const buildInvoicePdfPayload = (inv: Invoice) => {
    const resolved = resolveInvoiceParties(inv, unifiedParties);
    const ccvMeta = resolveInvoiceClosedCcv(inv, ccvs, ccvInvoiceLocks);
    return {
      companyName: settings.companyName || 'AL-HARRAM ENTERPRISES',
      ccv: ccvMeta.label,
      invoiceNumber: inv.invoiceNumber,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      status: inv.status,
      notes: inv.notes,
      taxAmount: inv.taxAmount,
      bookerName: inv.bookerName,
      salesmanName: inv.salesmanName,
      licenseNo: inv.licenseNo,
      licenseExpiry: inv.licenseExpiry,
      partyCode: resolved.originalCode,
      customerName: resolved.originalName,
      partyAddress: resolved.printedAddress,
      partyNtn: resolved.printedNtn,
      partyType: resolved.printedType,
      form9No: resolved.printedForm9No,
      form9Expiry: resolved.printedForm9Expiry,
      subtotal: inv.subtotal,
      whtRate: inv.whtRate,
      whtAmount: inv.whtAmount,
      discountTotal: inv.discountTotal,
      totalUnits: inv.totalUnits,
      totalBonus: inv.totalBonus,
      totalCartons: inv.totalCartons,
      totalPackets: inv.totalPackets,
      totalAmount: inv.totalAmount,
      amountInWords: inv.amountInWords || numberToWordsPKR(inv.totalAmount),
      accountOn: resolved.accountOn,
      settlementPartyId: inv.settlementPartyId,
      settlementPartyCode: resolved.settlementCode,
      settlementPartyName: resolved.settlementName,
      settlementPartyAddress: resolved.printedAddress,
      settlementPartyNtn: resolved.printedNtn,
      settlementPartyType: resolved.printedType,
      settlementLicenseNo: resolved.printedLicenseNo,
      settlementLicenseExpiry: resolved.printedLicenseExpiry,
      settlementForm9No: resolved.printedForm9No,
      settlementForm9Expiry: resolved.printedForm9Expiry,
    };
  };

  const handleBulkExportPdf = async (format: 'a4' | 'a5' = 'a4') => {
    const chosen = filteredInvoices.filter((i) => selectedInvoiceIds.includes(i.id));
    if (chosen.length === 0) return;
    setBulkBusy(true);
    setErrorMsg(null);
    try {
      const bundles = await Promise.all(
        chosen.map(async (inv) => {
          const items = await loadInvoiceItems(inv);
          return {
            inv: buildInvoicePdfPayload(inv),
            items,
          };
        })
      );
      exportBulkDistributionInvoicesPdf(bundles, format);
      setStatusNotice({
        tone: 'success',
        text: `Bulk PDF exported with ${bundles.length} invoice(s) in ${format.toUpperCase()} format.`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate bulk invoice PDF.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBuildPickingSheet = async () => {
    const chosen = filteredInvoices.filter((i) => selectedInvoiceIds.includes(i.id));
    if (chosen.length === 0) return;
    setBulkBusy(true);
    setErrorMsg(null);
    try {
      const bundles = await Promise.all(
        chosen.map(async (inv) => {
          const items = await loadInvoiceItems(inv);
          return {
            invoice: inv,
            items,
          };
        })
      );
      const sheet = buildCombinedPickingSheet(bundles);
      setPickingSheetModal(sheet);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to build combined picking sheet.');
    } finally {
      setBulkBusy(false);
    }
  };

  // #29 Holiday Calendar handlers
  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHolidayDate) return;
    const label = newHolidayLabel.trim() || 'Holiday';
    const nextHolidays = [
      ...holidayConfig.holidays.filter((h) => h.date !== newHolidayDate),
      { date: newHolidayDate, label },
    ].sort((a, b) => a.date.localeCompare(b.date));
    const nextCfg = { ...holidayConfig, holidays: nextHolidays };
    setHolidayConfig(nextCfg);
    saveHolidayCalendar(nextCfg);
    setNewHolidayDate('');
    setNewHolidayLabel('');
  };

  const handleToggleSkipSundays = (checked: boolean) => {
    const nextCfg = { ...holidayConfig, skipSundays: checked };
    setHolidayConfig(nextCfg);
    saveHolidayCalendar(nextCfg);
  };

  const handleRemoveHoliday = (date: string) => {
    const nextCfg = {
      ...holidayConfig,
      holidays: holidayConfig.holidays.filter((h) => h.date !== date),
    };
    setHolidayConfig(nextCfg);
    saveHolidayCalendar(nextCfg);
  };

  // #38 Quick Keyboard POS add-line helper (starts unselected so user searches & picks item)
  const addNewDraftLine = (focusNew = false) => {
    const nextIdx = lineItems.length;
    const nextLines: DraftInvoiceLine[] = [
      ...lineItems,
      {
        productId: '',
        batchNo: '',
        expiryDate: '',
        batchExp: '',
        batchLocked: false,
        priceLocked: false,
        mrp: 0,
        unitPrice: 0,
        quantity: 1,
        bonus: 0,
        cartons: 0,
        normalDiscountPct: 0,
        specialDiscountPct: 0,
        discountAmount: 0,
      },
    ];
    setLineItems(nextLines);
    if (focusNew) setPosFocusLineIdx(nextIdx);
  };

  useEffect(() => {
    if (posFocusLineIdx === null) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-pos-field="prod-${posFocusLineIdx}"]`
      );
      if (el) el.focus();
      setPosFocusLineIdx(null);
    }, 30);
    return () => clearTimeout(t);
  }, [posFocusLineIdx, lineItems.length]);

  useEffect(() => {
    if (!showInvoiceModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        addNewDraftLine(true);
      } else if (e.key === 'F9' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        const form = document.getElementById('new-invoice-pos-form') as HTMLFormElement | null;
        form?.requestSubmit();
      } else if (e.key === 'Escape') {
        if (activeHistoryLineIdx !== null) {
          setActiveHistoryLineIdx(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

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
      setErrorMsg('Please search and select a customer first.');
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
    const chosenSettlement: UnifiedParty | null =
      draftAccountMode === 'fake'
        ? unifiedParties.find((p) => p.id === draftSettlementPartyId) || null
        : draftAccountMode === 'med_rep'
        ? draftMedRepId === '__custom__'
          ? draftCustomMedRepName.trim()
            ? buildCustomMedRepParty(draftCustomMedRepName.trim())
            : null
          : medRepParties.find((r) => r.id === draftMedRepId) || null
        : null;
    if (draftAccountMode === 'fake' && !chosenSettlement) {
      setErrorMsg('Please select a Payment / Settlement Account party for Fake Party mode.');
      return;
    }
    if (draftAccountMode === 'med_rep' && !chosenSettlement) {
      setErrorMsg('Please select or enter a Medical Rep name for Med.Rep mode.');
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
      setErrorMsg('Please search and select an item on at least one line.');
      return;
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const effectiveRefDate = issueDate || todayIso;

    const effectiveStatusForLock: InvoiceStatus = rbac.canIssueOrPayInvoice(role)
      ? invoiceStatus
      : 'draft';
    const cashOnlyCheck = checkCashOnlyPartyLock(customer, effectiveStatusForLock);
    if (!cashOnlyCheck.allowed) {
      setErrorMsg(`BLOCKED BY CASH-ONLY LOCK — ${cashOnlyCheck.reason}`);
      return;
    }

    // Strict Narcotics License Lock: narcotics items require valid non-expired license
    const narcoticsCheck = checkNarcoticsSaleLock({
      customer,
      lineProducts: validLines.map((l) => l.product),
      itemRates,
      refDateIso: effectiveRefDate,
    });
    if (!narcoticsCheck.allowed) {
      setErrorMsg(`BLOCKED BY NARCOTICS LOCK — ${narcoticsCheck.reason}`);
      return;
    }

    // Safety guard: Discount can NEVER drop below 0% (and Normal Invoice never allows negative)
    const allowNegInMode = invoiceEntryMode === 'special';
    for (const li of lineItems) {
      if (!li.productId) continue;
      const prod = products.find((p) => p.id === li.productId);
      if (!prod) continue;
      const locked = resolveLockedBatchForProduct(prod, stockBatches, li.batchNo);
      const effectiveTp = locked.isPriceLocked ? locked.tp : Math.max(0, li.unitPrice);
      const gross = Math.max(0, li.quantity) * effectiveTp;
      const normPct =
        li.normalDiscountPct !== undefined
          ? li.normalDiscountPct
          : calcDiscountPct(li.discountAmount, gross);
      const specPct = allowNegInMode ? Math.max(0, li.specialDiscountPct ?? 0) : 0;
      if (!allowNegInMode && normPct < 0) {
        setErrorMsg(`Normal Invoice mein minus discount allowed nahi (${prod.name}).`);
        return;
      }
      if (normPct + specPct < 0) {
        setErrorMsg(`Discount 0% se kam nahi ho sakta (${prod.name}).`);
        return;
      }
    }

    // #4 Month-End / Period Accounting Lock
    const periodCheck = checkPeriodLock(effectiveRefDate, settings.periodLockDate);
    if (!periodCheck.allowed) {
      setErrorMsg(`BLOCKED BY PERIOD LOCK — ${periodCheck.reason}`);
      return;
    }

    // #4 Invoice Date / Backdate Lock
    const dateLockCheck = checkInvoiceDateLock(effectiveRefDate, todayIso, invoiceLocks.maxBackdateDays);
    if (!dateLockCheck.allowed) {
      setErrorMsg(`BLOCKED BY DATE LOCK — ${dateLockCheck.reason}`);
      return;
    }

    // #2b Overdue Bills Lock
    const overdueCheck = checkOverdueBillsLock(customer, invoices, effectiveRefDate, invoiceLocks.maxOverdueDays);
    if (!overdueCheck.allowed) {
      setErrorMsg(`BLOCKED BY OVERDUE BILL LOCK — ${overdueCheck.reason}`);
      return;
    }

    // #8 Same-Day Duplicate Invoice Lock
    const dupCheck = checkDuplicateSameDayLock(
      customer,
      effectiveRefDate,
      invoices,
      invoiceLocks.blockDuplicateSameDay
    );
    if (!dupCheck.allowed) {
      setErrorMsg(`BLOCKED BY DUPLICATE INVOICE LOCK — ${dupCheck.reason}`);
      return;
    }

    // #2a Credit Limit Lock
    const submitSubtotal = validLines.reduce(
      (sum, ln) => sum + Math.max(0, ln.quantity * ln.unitPrice - ln.discountAmount),
      0
    );
    const submitTax = (submitSubtotal * (settings.defaultTaxRate ?? 0)) / 100;
    const submitWht = (submitSubtotal * draftWhtMeta.whtRate) / 100;
    const submitGrandTotal = submitSubtotal + submitTax + submitWht;
    const creditCheck = checkCreditLimitLock(customer, submitGrandTotal, invoiceLocks.creditLimitLock);
    if (!creditCheck.allowed) {
      setErrorMsg(`BLOCKED BY CREDIT LIMIT LOCK — ${creditCheck.reason}`);
      return;
    }

    // 3-Tier Credit Policy (Med.Rep / Salesman / Party) & Monthly Closing Day Lock
    const policyEval = evaluateCreditAndClosingPolicy({
      policy: creditPolicy,
      refDateIso: effectiveRefDate,
      invoiceAmount: submitGrandTotal,
      customer,
      salesmanName: selectedSalesmanObj?.name || salesmanName,
      salesmanCode: selectedSalesmanObj?.salesmanCode,
      medRepName: draftAccountMode === 'med_rep' ? chosenSettlement?.company : undefined,
      isMedRepMode: draftAccountMode === 'med_rep',
      outstanding: outstandingMaps,
    });
    if (!policyEval.allowed) {
      const canOverrideSpecial =
        invoiceEntryMode === 'special' && (role === 'admin' || role === 'manager');
      if (!canOverrideSpecial) {
        const prefix = policyEval.closingDayBlocked
          ? 'BLOCKED BY CLOSING DAY POLICY'
          : 'BLOCKED BY CREDIT LIMIT POLICY';
        setErrorMsg(`${prefix} — ${policyEval.blockedReasons.join(' • ')}`);
        return;
      }
    }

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
      const effectiveTp = locked?.isPriceLocked ? locked.tp : Math.max(0, li.unitPrice);

      // Mandatory Batch & Expiry check (blocks blank, NIL, N/A, 0, DEFAULT, missing expiry)
      const batchExpCheck = validateStockLine({
        itemName: prod?.name || 'Item',
        batchNo: locked?.isLocked ? locked.batchNo : undefined,
        expiryDate: locked?.isLocked ? locked.expiryDate : undefined,
        batchExp: locked?.isLocked ? locked.batchExp : li.batchExp,
        qty: Math.max(1, li.quantity),
      });
      if (!batchExpCheck.valid) {
        setErrorMsg(
          `BLOCKED — ${prod?.name || 'Item'}: ${batchExpCheck.error || 'Valid Batch No & Expiry Date zaroori hai (NIL / 0 allowed nahi).'}`
        );
        return;
      }

      // #3 Max Discount & Bonus Limit Lock
      const discBonusCheck = checkLineDiscountBonusLock({
        quantity: Math.max(1, li.quantity),
        unitPrice: effectiveTp,
        discountAmount: Math.max(0, li.discountAmount),
        bonus: Math.max(0, li.bonus),
        maxDiscountPct: invoiceLocks.maxDiscountPct,
        maxBonusPct: invoiceLocks.maxBonusPct,
      });
      if (!discBonusCheck.allowed) {
        setErrorMsg(
          `BLOCKED BY DISC/BONUS LOCK — ${prod?.name || 'Item'}: ${discBonusCheck.reasons.join(' ')}`
        );
        return;
      }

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

      // #6 Available Stock (Zero/Negative) Lock
      if (invoiceLocks.preventNegativeStock && prod) {
        const matchedOpt = locked?.options.find((o) => o.batchNo === batchNoToCheck);
        const availQty =
          dmgHold.damagedQty > 0 && dmgHold.saleableQty !== null
            ? dmgHold.saleableQty
            : matchedOpt && matchedOpt.source === 'stock_batch'
              ? Math.max(0, matchedOpt.closingUnits)
              : Math.max(0, Number(prod.stockQty) || 0);
        const stockCheck = checkAvailableStockLock({
          requestedQty,
          availableQty: availQty,
          enabled: true,
          label: `${prod.name}${batchNoToCheck ? ` [${batchNoToCheck}]` : ''}`,
        });
        if (!stockCheck.allowed) {
          setErrorMsg(`BLOCKED BY STOCK LOCK — ${stockCheck.reason}`);
          return;
        }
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
          settlementParty: draftAccountMode === 'med_rep' ? null : chosenSettlement,
          settlementPartyId: chosenSettlement?.id,
          settlementPartyCode: chosenSettlement?.custCode,
          settlementPartyName: chosenSettlement?.company,
          settlementPartyType:
            draftAccountMode === 'med_rep'
              ? MED_REP_SETTLEMENT_TYPE
              : chosenSettlement?.custType,
        },
        items: validLines,
      });
      setShowInvoiceModal(false);
      // Persist signed Normal (incl. negative -% profit pool) + Special + Bonus breakdown to server/local pool
      const discountLines = lineItems
        .map((li) => {
          const prod = products.find((p) => p.id === li.productId);
          if (!prod) return null;
          const locked = resolveLockedBatchForProduct(prod, stockBatches, li.batchNo);
          const effectiveTp = locked.isPriceLocked ? locked.tp : Math.max(0, li.unitPrice);
          const qty = Math.max(1, li.quantity);
          const gross = Math.round(qty * effectiveTp * 100) / 100;
          const allowNegInMode = invoiceEntryMode === 'special';
          const hasSplit = li.normalDiscountPct !== undefined || li.specialDiscountPct !== undefined;
          const dual = hasSplit
            ? calcDualLineDiscount({
                grossAmount: gross,
                normalDiscountPct: allowNegInMode ? li.normalDiscountPct : Math.max(0, li.normalDiscountPct ?? 0),
                specialDiscountPct: allowNegInMode ? li.specialDiscountPct : 0,
                allowNegativeNormal: allowNegInMode,
              })
            : calcDualLineDiscount({
                grossAmount: gross,
                normalDiscountPct: calcDiscountPct(li.discountAmount, gross),
                specialDiscountPct: 0,
                allowNegativeNormal: false,
              });
          const batchMatch = stockBatches.find(
            (b) =>
              (b.prodCode && prod.sku && b.prodCode.trim().toLowerCase() === prod.sku.trim().toLowerCase()) ||
              (b.prodName && prod.name && b.prodName.trim().toLowerCase() === prod.name.trim().toLowerCase())
          );
          return {
            productId: prod.id,
            sku: prod.sku,
            productName: prod.name,
            company: (batchMatch?.company || prod.category || 'GENERAL').toUpperCase(),
            qty,
            bonus: Math.max(0, li.bonus),
            tp: effectiveTp,
            grossAmount: gross,
            normalDiscountPct: dual.normalDiscountPct,
            normalDiscountAmount: dual.normalDiscountAmount,
            specialDiscountPct: dual.specialDiscountPct,
            specialDiscountAmount: dual.specialDiscountAmount,
            totalDiscountPct: dual.totalDiscountPct,
            totalDiscountAmount: dual.totalDiscountAmount,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (discountLines.length > 0) {
        const poolEntry = buildDiscountPoolEntry({
          invoiceId: createdId,
          invoiceNumber: assignedInvoiceNumber,
          issueDate,
          customerId: customer.id,
          customerCode: customer.custCode,
          customerName: customer.company || customer.name,
          salesmanName: selectedSalesmanObj?.name || salesmanName || undefined,
          createdBy: actor.displayName,
          lines: discountLines,
        });
        void saveInvoiceDiscountBreakdown(poolEntry);
      }
      const q = await getOfflineQueue();
      const queuedOffline = q.some((it) => it.kind === 'create_invoice' && it.payload.clientDocId === createdId);

      // Direct Cash Party: auto-post paid invoice cash amount directly into Cash Book (idempotent ID)
      let cashBookPosted = false;
      let cashBookQueuedOffline = false;
      let cashBookError: string | null = null;
      if (customer.cashOnly && enforcedStatus === 'paid' && submitGrandTotal > 0) {
        const cbDocId = `cb_inv_${createdId}`;
        try {
          await createCashBookEntry(actor, {
            clientDocId: cbDocId,
            entryDate: issueDate,
            type: 'in',
            category: 'Customer Receipt',
            partyName: chosenSettlement?.company || customer.company || customer.name,
            amount: submitGrandTotal,
            paymentMethod: 'cash',
            chequeOrRefNo: assignedInvoiceNumber,
            linkedInvoiceId: createdId,
            accountOn: draftAccountOn,
            originalPartyId: customer.id,
            originalPartyCode: customer.custCode,
            originalPartyName: customer.company || customer.name,
            settlementPartyId: chosenSettlement?.id,
            settlementPartyCode: chosenSettlement?.custCode,
            settlementPartyName: chosenSettlement?.company,
            notes: `Direct Cash Invoice #${assignedInvoiceNumber}`,
          });
          cashBookPosted = true;
          const qAfterCb = await getOfflineQueue();
          cashBookQueuedOffline = qAfterCb.some(
            (it) => it.kind === 'create_cashbook_entry' && it.payload.clientDocId === cbDocId
          );
        } catch (cbErr) {
          cashBookError = cbErr instanceof Error ? cbErr.message : 'Cash Book posting failed.';
        }
      }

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
      const cbSuffix = cashBookError
        ? ` (Cash Book warning: ${cashBookError})`
        : cashBookPosted
          ? cashBookQueuedOffline
            ? ` • Cash PKR ${Math.round(submitGrandTotal).toLocaleString('en-PK')} queued for Cash Book.`
            : ` • Cash PKR ${Math.round(submitGrandTotal).toLocaleString('en-PK')} posted directly to Cash Book.`
          : '';
      setStatusNotice(
        queuedOffline || cashBookQueuedOffline || (typeof navigator !== 'undefined' && !navigator.onLine)
          ? {
              tone: 'offline',
              text: `Offline Mode: Invoice #${assignedInvoiceNumber} saved locally on this device — will auto-sync when internet connects.${cbSuffix}`,
            }
          : cashBookError
            ? {
                tone: 'offline',
                text: `Invoice #${assignedInvoiceNumber} saved, but Cash Book entry could not be posted: ${cashBookError}`,
              }
            : capFailures.length > 0
              ? {
                  tone: 'offline',
                  text: `Invoice #${assignedInvoiceNumber} saved, but offer cap usage could not update for: ${capFailures.join(', ')}. Log manually in Sales Offers.${cbSuffix}`,
                }
              : {
                  tone: 'success',
                  text:
                    loggedOffersCount > 0
                      ? `Distribution Invoice #${assignedInvoiceNumber} saved & offer cap usage updated (${loggedOffersCount} offer${loggedOffersCount > 1 ? 's' : ''}).${cbSuffix}`
                      : `Distribution Invoice #${assignedInvoiceNumber} saved successfully.${cbSuffix}`,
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
      const items = await loadInvoiceItems(inv);
      setInspectItems(items);
    } catch (err) {
      setInspectItems(synthesizeInvoiceItemsFromDistributionSales(inv, distributionSales));
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load invoice line items.');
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
    const periodCheck = checkPeriodLock(inv.issueDate, settings.periodLockDate);
    if (!periodCheck.allowed) {
      setErrorMsg(`BLOCKED BY PERIOD LOCK — ${periodCheck.reason}`);
      return;
    }
    if (next === 'void') {
      const ccvLock = checkBillSummaryDeleteProtection(
        resolveInvoiceClosedCcv(inv, ccvs, ccvInvoiceLocks),
        `Invoice #${inv.invoiceNumber}`
      );
      if (!ccvLock.allowed) {
        setErrorMsg(ccvLock.reason || 'This bill is closed in a Summary (CCV). Remove it from the Summary first.');
        return;
      }
    }
    const cust = customers.find((c) => c.id === inv.customerId);
    const cashOnlyCheck = checkCashOnlyPartyLock(cust, next);
    if (!cashOnlyCheck.allowed) {
      setErrorMsg(`BLOCKED BY CASH-ONLY LOCK — ${cashOnlyCheck.reason}`);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      await updateInvoiceStatus(actor, inv, next);
      if (next === 'void') {
        void setInvoiceDiscountPoolStatus(inv.id, 'void');
      } else if (inv.status === 'void') {
        void setInvoiceDiscountPoolStatus(inv.id, 'active');
      }
      let cashBookNote = '';
      if (cust?.cashOnly && next === 'paid' && inv.status !== 'paid' && inv.totalAmount > 0) {
        const resolved = resolveInvoiceParties(inv, unifiedParties);
        const cbDocId = `cb_inv_${inv.id}`;
        try {
          await createCashBookEntry(actor, {
            clientDocId: cbDocId,
            entryDate: inv.issueDate,
            type: 'in',
            category: 'Customer Receipt',
            partyName: resolved.settlementName || cust.company || cust.name,
            amount: inv.totalAmount,
            paymentMethod: 'cash',
            chequeOrRefNo: inv.invoiceNumber,
            linkedInvoiceId: inv.id,
            accountOn: resolved.accountOn,
            originalPartyId: inv.customerId || cust.id,
            originalPartyCode: resolved.originalCode || cust.custCode,
            originalPartyName: resolved.originalName || cust.company || cust.name,
            settlementPartyId: inv.settlementPartyId,
            settlementPartyCode: resolved.settlementCode,
            settlementPartyName: resolved.accountOn === 'fake' ? resolved.settlementName : undefined,
            notes: `Direct Cash Invoice #${inv.invoiceNumber}`,
          });
          cashBookNote = ` • Cash PKR ${Math.round(inv.totalAmount).toLocaleString('en-PK')} posted directly to Cash Book.`;
        } catch (cbErr) {
          cashBookNote = ` (Cash Book warning: ${cbErr instanceof Error ? cbErr.message : 'failed'})`;
        }
      } else {
        // #3 Auto Cash Book Reversal when a Paid invoice is voided or reverted away from Paid
        const revDocId = makeCashReversalDocId(inv.id);
        const hasLinkedReceipt = cashBookEntries.some(
          (e) => e.linkedInvoiceId === inv.id && e.type === 'in'
        );
        const alreadyReversed = cashBookEntries.some(
          (e) => e.id === revDocId || (e.linkedInvoiceId === inv.id && e.type === 'out')
        );
        const revCheck = shouldReverseCashBookOnInvoiceAction({
          action: next === 'void' ? 'void' : 'status_change',
          prevStatus: inv.status,
          nextStatus: next,
          amount: inv.totalAmount,
          hasLinkedReceipt,
          alreadyReversed,
        });
        if (revCheck.shouldReverse) {
          const resolved = resolveInvoiceParties(inv, unifiedParties);
          try {
            await createCashBookEntry(actor, {
              clientDocId: revDocId,
              entryDate: new Date().toISOString().slice(0, 10),
              type: 'out',
              category: 'Customer Receipt',
              partyName: resolved.settlementName || cust?.company || cust?.name || inv.customerName,
              amount: inv.totalAmount,
              paymentMethod: 'cash',
              chequeOrRefNo: inv.invoiceNumber,
              linkedInvoiceId: inv.id,
              accountOn: resolved.accountOn,
              originalPartyId: inv.customerId || cust?.id,
              originalPartyCode: resolved.originalCode || cust?.custCode,
              originalPartyName: resolved.originalName || cust?.company || inv.customerName,
              settlementPartyId: inv.settlementPartyId,
              settlementPartyCode: resolved.settlementCode,
              settlementPartyName: resolved.accountOn === 'fake' ? resolved.settlementName : undefined,
              notes: `Auto Reversal: Invoice #${inv.invoiceNumber} ${next === 'void' ? 'Voided' : `reverted to ${next}`}`,
            });
            cashBookNote = ` • Cash Book reversal PKR ${Math.round(inv.totalAmount).toLocaleString('en-PK')} auto-posted.`;
          } catch (cbErr) {
            cashBookNote = ` (Cash Book reversal warning: ${cbErr instanceof Error ? cbErr.message : 'failed'})`;
          }
        }
      }
      if (inspectInvoice?.id === inv.id) {
        setInspectInvoice({ ...inv, status: next });
      }
      await onReload();
      if (cashBookNote) {
        setStatusNotice({
          tone: cashBookNote.includes('warning:') ? 'offline' : 'success',
          text: `Invoice #${inv.invoiceNumber} updated to ${next.toUpperCase()}.${cashBookNote}`,
        });
      }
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
        narcoticsLicenseNo: cust.narcoticsLicenseNo || '',
        narcoticsLicenseExpiry: cust.narcoticsLicenseExpiry || '',
        creditLimit: cust.creditLimit,
        balance: cust.balance,
        status: cust.status,
        accountOn: cust.accountOn === 'fake' ? 'fake' : 'normal',
        settlementPartyId: cust.settlementPartyId || '',
        cashOnly: Boolean(cust.cashOnly),
        cashOnlyReason: cust.cashOnlyReason || '',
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
        narcoticsLicenseNo: '',
        narcoticsLicenseExpiry: '',
        creditLimit: 100000,
        balance: 0,
        status: 'active',
        accountOn: 'normal',
        settlementPartyId: '',
        cashOnly: false,
        cashOnlyReason: '',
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

  const draftDiscountBreakdown = lineItems.reduce(
    (acc, li) => {
      const prod = products.find((p) => p.id === li.productId);
      const locked = prod ? resolveLockedBatchForProduct(prod, stockBatches, li.batchNo) : null;
      const effectiveTp = locked?.isPriceLocked ? locked.tp : li.unitPrice;
      const gross = Math.max(0, li.quantity) * Math.max(0, effectiveTp);
      const allowNegInMode = invoiceEntryMode === 'special';
      const hasSplit = li.normalDiscountPct !== undefined || li.specialDiscountPct !== undefined;
      const dual = hasSplit
        ? calcDualLineDiscount({
            grossAmount: gross,
            normalDiscountPct: allowNegInMode ? li.normalDiscountPct : Math.max(0, li.normalDiscountPct ?? 0),
            specialDiscountPct: allowNegInMode ? li.specialDiscountPct : 0,
            allowNegativeNormal: allowNegInMode,
          })
        : calcDualLineDiscount({
            grossAmount: gross,
            normalDiscountPct: calcDiscountPct(li.discountAmount, gross),
            specialDiscountPct: 0,
            allowNegativeNormal: false,
          });
      return {
        gross: acc.gross + gross,
        normal: acc.normal + dual.normalDiscountAmount,
        negativeNormalPool: acc.negativeNormalPool + dual.negativeNormalPoolAmount,
        special: acc.special + dual.specialDiscountAmount,
        positiveAll: acc.positiveAll + dual.positiveDiscountAmount,
        total: acc.total + (hasSplit ? dual.totalDiscountAmount : Math.max(0, li.discountAmount)),
        subtotal: acc.subtotal + Math.max(0, gross - (hasSplit ? dual.totalDiscountAmount : Math.max(0, li.discountAmount))),
      };
    },
    { gross: 0, normal: 0, negativeNormalPool: 0, special: 0, positiveAll: 0, total: 0, subtotal: 0 }
  );
  const draftSubtotal = draftDiscountBreakdown.subtotal;
  const draftTax = (draftSubtotal * (settings.defaultTaxRate ?? 0)) / 100;
  const draftCustomerObj = customers.find((c) => c.id === selectedCustomerId) || null;
  const draftSettlementObj: UnifiedParty | null =
    draftAccountMode === 'fake'
      ? unifiedParties.find((p) => p.id === draftSettlementPartyId) || null
      : draftAccountMode === 'med_rep'
      ? draftMedRepId === '__custom__'
        ? draftCustomMedRepName.trim()
          ? buildCustomMedRepParty(draftCustomMedRepName.trim())
          : null
        : medRepParties.find((r) => r.id === draftMedRepId) || null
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
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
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
            onClick={() => setTab('availability')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'availability' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Availability / Handcarry ({availabilities.filter((a) => a.status === 'pending' || a.status === 'partial').length})
          </button>
          <button
            type="button"
            onClick={() => setTab('sales_from_availability')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'sales_from_availability' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sales from Availability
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

        {(tab === 'invoices' || tab === 'customers') && (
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowHolidayModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-amber-50 text-amber-900 border border-amber-200 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <CalendarOff className="w-3.5 h-3.5" />
                <span>Holidays ({holidayConfig.holidays.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContractForm((prev) => ({
                    ...prev,
                    customerId: prev.customerId || customers[0]?.id || '',
                  }));
                  setShowContractsModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Tag className="w-3.5 h-3.5" />
                <span>Contracts ({partyContracts.length})</span>
              </button>
              <button
                type="button"
                onClick={() => openNewInvoiceModal('normal')}
                disabled={customers.length === 0 || products.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{rbac.canIssueOrPayInvoice(role) ? 'Normal Invoice' : 'New Draft Invoice'}</span>
              </button>
              <button
                type="button"
                onClick={() => openNewInvoiceModal('special')}
                disabled={customers.length === 0 || products.length === 0}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Special Invoice</span>
              </button>
            </div>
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
        )}
      </div>

      {(!isOnline || menuPeers.length > 0) && (
        <div className="flex flex-wrap items-center gap-4 px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl">
          {!isOnline && (
            <span className="inline-flex items-center gap-1.5 text-amber-800 font-medium">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>
                Offline Mode · Terminal {getOrCreateDeviceCode()} (provisional OFF# auto-assigned until synced)
              </span>
            </span>
          )}
          {menuPeers.length > 0 && (
            <span className="inline-flex items-center gap-1.5 text-teal-800 font-medium">
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>{menuPeers.length + 1} tabs active in Sales menu</span>
            </span>
          )}
        </div>
      )}

      {/* Dual Account Filter Strip (Original Party / Settlement Party / Mode) */}
      {(tab === 'invoices' || tab === 'customers') && (
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2.5">
        <select
          value={accountOnFilter}
          onChange={(e) => setAccountOnFilter(e.target.value as AccountOnFilterMode)}
          className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
        >
          <option value="ALL">Account On: All</option>
          <option value="normal">Normal Only</option>
          <option value="fake">Fake Party (Dual Account)</option>
          <option value="med_rep">Med.Rep (Dual Account)</option>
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
      )}

      {/* Invoice Locks Bar (Area / City / Salesman / Booker / Company / Group / Short Expiry) */}
      {tab === 'invoices' && (
        <InvoiceLocksBar
          locks={invoiceLocks}
          areaOptions={areaOptions}
          cityOptions={cityOptions}
          custTypeOptions={custTypeOptions}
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

          {selectedInvoiceIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5 text-xs">
              <div className="font-semibold text-indigo-950">
                {selectedInvoiceIds.length} invoice(s) selected for Bulk Print / Dispatch Load Sheet
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleBuildPickingSheet}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white font-semibold rounded-lg"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  <span>{bulkBusy ? 'Loading...' : 'Picking / Load Sheet'}</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkExportPdf('a4')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Bulk PDF (A4)</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkExportPdf('a5')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Bulk PDF (A5)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedInvoiceIds([])}
                  className="px-2 py-1 text-slate-600 hover:text-slate-900 font-medium"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all visible invoices"
                        checked={
                          filteredInvoices.length > 0 &&
                          filteredInvoices.every((i) => selectedInvoiceIds.includes(i.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedInvoiceIds(filteredInvoices.map((i) => i.id));
                          } else {
                            setSelectedInvoiceIds([]);
                          }
                        }}
                        className="rounded border-slate-300"
                      />
                    </th>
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
                    const isChecked = selectedInvoiceIds.includes(inv.id);
                    return (
                      <tr key={inv.id} className={`transition-colors ${isChecked ? 'bg-indigo-50/40' : 'hover:bg-slate-50/80'}`}>
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            aria-label={`Select invoice ${inv.invoiceNumber}`}
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedInvoiceIds((prev) =>
                                e.target.checked
                                  ? [...prev, inv.id]
                                  : prev.filter((id) => id !== inv.id)
                              );
                            }}
                            className="rounded border-slate-300"
                          />
                        </td>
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
                          <div
                            className={`text-[11px] font-semibold uppercase tracking-wide ${
                              resolved.isMedRep
                                ? 'text-teal-700'
                                : resolved.isFake
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {resolved.isMedRep
                              ? 'Account On: Med.Rep (Sales Owner)'
                              : resolved.isFake
                              ? 'Account On: Fake Party (Sales Owner)'
                              : 'Normal Account'}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-xs">
                          {resolved.isMedRep ? (
                            <div className="font-semibold text-teal-800">
                              Med.Rep: {resolved.settlementName}
                            </div>
                          ) : resolved.isFake ? (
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
                            <button
                              type="button"
                              disabled={busy}
                              title="Copy / Repeat this invoice with today's date and fresh FEFO batches"
                              onClick={() => handleRepeatInvoice(inv)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 rounded-md disabled:opacity-50"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Repeat</span>
                            </button>
                            {canIssue && (
                              <button
                                type="button"
                                disabled={busy || Boolean(customers.find((c) => c.id === inv.customerId)?.cashOnly)}
                                title={
                                  customers.find((c) => c.id === inv.customerId)?.cashOnly
                                    ? 'Blocked: Cash-Only / Defaulter party — use Mark Paid (Cash)'
                                    : ''
                                }
                                onClick={() => handleStatusChange(inv, 'issued')}
                                className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-40 disabled:cursor-not-allowed rounded-md"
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
                            {rbac.canDeleteRecord(role) && (() => {
                              const deleteGuard = checkBillSummaryDeleteProtection(
                                ccvMeta,
                                `Invoice #${inv.invoiceNumber}`
                              );
                              return (
                              <button
                                type="button"
                                disabled={busy || !deleteGuard.allowed}
                                title={
                                  deleteGuard.allowed
                                    ? `Delete ${inv.invoiceNumber}`
                                    : deleteGuard.reason
                                }
                                onClick={async () => {
                                  if (!deleteGuard.allowed) {
                                    setErrorMsg(deleteGuard.reason || 'Remove from Summary (CCV) first to delete.');
                                    return;
                                  }
                                  const periodCheck = checkPeriodLock(inv.issueDate, settings.periodLockDate);
                                  if (!periodCheck.allowed) {
                                    setErrorMsg(`BLOCKED BY PERIOD LOCK — ${periodCheck.reason}`);
                                    return;
                                  }
                                  setBusy(true);
                                  setErrorMsg(null);
                                  setStatusNotice(null);
                                  try {
                                    await deleteInvoice(actor, inv);
                                    void deleteInvoiceDiscountBreakdown(inv.id);
                                    const revDocId = makeCashReversalDocId(inv.id);
                                    const hasLinkedReceipt = cashBookEntries.some(
                                      (e) => e.linkedInvoiceId === inv.id && e.type === 'in'
                                    );
                                    const alreadyReversed = cashBookEntries.some(
                                      (e) => e.id === revDocId || (e.linkedInvoiceId === inv.id && e.type === 'out')
                                    );
                                    const revCheck = shouldReverseCashBookOnInvoiceAction({
                                      action: 'delete',
                                      prevStatus: inv.status,
                                      amount: inv.totalAmount,
                                      hasLinkedReceipt,
                                      alreadyReversed,
                                    });
                                    let noteText = `Invoice #${inv.invoiceNumber} deleted.`;
                                    if (revCheck.shouldReverse) {
                                      const resolved = resolveInvoiceParties(inv, unifiedParties);
                                      await createCashBookEntry(actor, {
                                        clientDocId: revDocId,
                                        entryDate: new Date().toISOString().slice(0, 10),
                                        type: 'out',
                                        category: 'Customer Receipt',
                                        partyName: resolved.settlementName || inv.customerName,
                                        amount: inv.totalAmount,
                                        paymentMethod: 'cash',
                                        chequeOrRefNo: inv.invoiceNumber,
                                        linkedInvoiceId: inv.id,
                                        accountOn: resolved.accountOn,
                                        originalPartyId: inv.customerId,
                                        originalPartyCode: resolved.originalCode,
                                        originalPartyName: resolved.originalName || inv.customerName,
                                        settlementPartyId: inv.settlementPartyId,
                                        settlementPartyCode: resolved.settlementCode,
                                        settlementPartyName:
                                          resolved.accountOn === 'fake' ? resolved.settlementName : undefined,
                                        notes: `Auto Reversal: Deleted Paid Invoice #${inv.invoiceNumber}`,
                                      });
                                      noteText += ` Cash Book reversal PKR ${Math.round(inv.totalAmount).toLocaleString('en-PK')} auto-posted.`;
                                    }
                                    await onReload();
                                    setStatusNotice({ tone: 'success', text: noteText });
                                  } catch (err) {
                                    setErrorMsg(err instanceof Error ? err.message : 'Failed to delete invoice.');
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                aria-label={
                                  deleteGuard.allowed
                                    ? `Delete ${inv.invoiceNumber}`
                                    : `Locked in ${deleteGuard.ccvNumber} — remove from Summary first`
                                }
                                className={`p-1 rounded-md ${
                                  deleteGuard.allowed
                                    ? 'text-slate-400 hover:text-red-700'
                                    : 'text-slate-300 cursor-not-allowed'
                                }`}
                              >
                                {deleteGuard.allowed ? (
                                  <Trash2 className="w-3.5 h-3.5" />
                                ) : (
                                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                                )}
                              </button>
                              );
                            })()}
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

      {(tab === 'availability' || tab === 'sales_from_availability') && (
        <AvailabilityView
          mode={tab}
          role={role}
          actor={actor}
          settings={settings}
          customers={customers}
          products={products}
          itemRates={itemRates}
          stockBatches={stockBatches}
          salesmen={salesmen}
          availabilities={availabilities}
          ccvs={ccvs}
          ccvInvoiceLocks={ccvInvoiceLocks}
          onReload={onReload}
          preselectedAvailId={convertPreselectId}
          onClearPreselected={() => setConvertPreselectId('')}
          onJumpToConvert={(availId) => {
            setConvertPreselectId(availId);
            setTab('sales_from_availability');
          }}
        />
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
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                          <span>
                            {p.custCode ? `${p.custCode}-` : ''}
                            {p.company}
                          </span>
                          {dirDoc?.cashOnly ? (
                            <span
                              title={
                                dirDoc.cashOnlyReason
                                  ? `Cash Party (${dirDoc.cashOnlyReason}) — Invoices auto-post to Cash Book`
                                  : 'Cash Party — Invoices save as Paid & post directly to Cash Book'
                              }
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 rounded"
                            >
                              CASH
                            </span>
                          ) : dirDoc ? (
                            <span
                              title="Credit Party — Normal credit/issued billing allowed"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 rounded"
                            >
                              CREDIT
                            </span>
                          ) : null}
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
                        {dirDoc && (dirDoc.narcoticsLicenseNo || dirDoc.narcoticsLicenseExpiry) && (() => {
                          const nl = evaluateCustomerNarcoticsLicense(dirDoc);
                          return (
                            <div
                              className={`text-[11px] font-semibold mt-0.5 ${
                                nl.isValid ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              NRC: {dirDoc.narcoticsLicenseNo || 'Missing'} ({nl.isValid ? 'Valid' : nl.statusLabel})
                            </div>
                          );
                        })()}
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
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {rbac.canIssueOrPayInvoice(role)
                    ? invoiceEntryMode === 'special'
                      ? 'Create Special TP Invoice'
                      : 'Create Normal TP Invoice'
                    : 'Create Draft Invoice'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All billing runs on TP (MRP - 15%) with Batch/Exp, QTY + BON, Cartons/Packets, and u/s 236H WHT.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => switchInvoiceEntryMode('normal')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                      invoiceEntryMode === 'normal'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Normal Invoice
                  </button>
                  <button
                    type="button"
                    onClick={() => switchInvoiceEntryMode('special')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                      invoiceEntryMode === 'special'
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Special Invoice
                  </button>
                </div>
                <button type="button" onClick={() => setShowInvoiceModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <form id="new-invoice-pos-form" onSubmit={handleCreateInvoice} className="mt-5 space-y-4">
              {/* POS Keyboard Billing Hint Bar (#38) */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-900 text-slate-100 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Keyboard className="w-3.5 h-3.5 text-emerald-400" />
                  <span>POS Speed Keys Active:</span>
                </span>
                <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
                  <span><kbd className="px-1.5 py-0.5 rounded bg-slate-700 text-white">F2</kbd> +Item</span>
                  <span><kbd className="px-1.5 py-0.5 rounded bg-slate-700 text-white">Enter</kbd> Next Field / New Line</span>
                  <span><kbd className="px-1.5 py-0.5 rounded bg-slate-700 text-white">F9</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-slate-700 text-white">Ctrl+Enter</kbd> Save Bill</span>
                </div>
              </div>
              <InvoiceLocksBar
                compact
                locks={invoiceLocks}
                areaOptions={areaOptions}
                cityOptions={cityOptions}
                custTypeOptions={custTypeOptions}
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
                  <SearchableSelect
                    required
                    value={selectedCustomerId}
                    placeholder={
                      lockedCustomers.length === 0
                        ? 'No customers match active Area/City/Type Lock'
                        : 'Search customer by name, code, phone, or area...'
                    }
                    emptyText="No matching customer found"
                    ariaLabel="Search and select customer"
                    options={[
                      ...(selectedCustomerId &&
                      !lockedCustomers.some((c) => c.id === selectedCustomerId) &&
                      customers.find((c) => c.id === selectedCustomerId)
                        ? (() => {
                            const lockedOut = customers.find((c) => c.id === selectedCustomerId)!;
                            return [
                              {
                                value: selectedCustomerId,
                                label: `[LOCKED OUT] ${lockedOut.company || lockedOut.name}`,
                                subLabel: [lockedOut.custCode, lockedOut.custType, lockedOut.phone].filter(Boolean).join(' · '),
                                disabled: true,
                              },
                            ];
                          })()
                        : []),
                      ...lockedCustomers.map((c) => ({
                        value: c.id,
                        label: `${c.custCode ? `${c.custCode} · ` : ''}${c.company || c.name}${c.cashOnly ? ' [CASH]' : ''}`,
                        subLabel: [c.custType || 'Pharmacy', c.phone, c.address].filter(Boolean).join(' · '),
                        keywords: `${c.custCode || ''} ${c.name || ''} ${c.company || ''} ${c.phone || ''} ${c.address || ''} ${c.ntn || ''} ${c.licenseNo || ''}`,
                      })),
                    ]}
                    onChange={(nextCustId) => {
                      setSelectedCustomerId(nextCustId);
                      syncDraftDualFromCustomer(nextCustId);
                      const nextCustObj = customers.find((c) => c.id === nextCustId);
                      if (nextCustObj?.cashOnly && rbac.canIssueOrPayInvoice(role)) {
                        setInvoiceStatus('paid');
                      }
                      setLineItems((prev) =>
                        applyOffersToDraftLines(
                          applyContractsToDraftLines(
                            prev.map((li) => ({ ...li, offerManualOverride: false })),
                            nextCustId
                          ),
                          nextCustId,
                          issueDate
                        )
                      );
                    }}
                    inputClassName="text-sm py-2"
                  />
                  {(() => {
                    const selCust = customers.find((c) => c.id === selectedCustomerId);
                    if (!selCust?.cashOnly) return null;
                    return (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold bg-emerald-50 border-emerald-300 text-emerald-900">
                        DIRECT CASH PARTY: Invoice auto-saves as <strong>Paid</strong> &amp; PKR{' '}
                        <span className="font-mono">{Math.round(draftGrandTotal).toLocaleString('en-PK')}</span> posts directly to <strong>Cash Book</strong>
                        {selCust.cashOnlyReason ? ` (${selCust.cashOnlyReason})` : ''}. Credit billing is blocked.
                      </div>
                    );
                  })()}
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
                    const refDate = issueDate || new Date().toISOString().slice(0, 10);
                    const creditRes = checkCreditLimitLock(selCust, draftGrandTotal, invoiceLocks.creditLimitLock);
                    const overdueRes = checkOverdueBillsLock(selCust, invoices, refDate, invoiceLocks.maxOverdueDays);
                    const policyEval = evaluateCreditAndClosingPolicy({
                      policy: creditPolicy,
                      refDateIso: refDate,
                      invoiceAmount: draftGrandTotal,
                      customer: selCust,
                      salesmanName: selectedSalesmanObj?.name || salesmanName,
                      salesmanCode: selectedSalesmanObj?.salesmanCode,
                      medRepName: draftAccountMode === 'med_rep' ? draftSettlementObj?.company : undefined,
                      isMedRepMode: draftAccountMode === 'med_rep',
                      outstanding: outstandingMaps,
                    });
                    const dupRes = checkDuplicateSameDayLock(selCust, refDate, invoices, invoiceLocks.blockDuplicateSameDay);
                    const softDups = !invoiceLocks.blockDuplicateSameDay
                      ? findSameDayDuplicateInvoices(selCust, refDate, invoices)
                      : [];
                    return (
                      <>
                        {!creditRes.allowed && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold bg-rose-50 border-rose-300 text-rose-800">
                            CREDIT LIMIT LOCK: {creditRes.reason}
                          </div>
                        )}
                        {!policyEval.allowed && (
                          <div
                            className={`mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold ${
                              invoiceEntryMode === 'special' && (role === 'admin' || role === 'manager')
                                ? 'bg-amber-50 border-amber-300 text-amber-900'
                                : 'bg-rose-50 border-rose-300 text-rose-800'
                            }`}
                          >
                            {policyEval.closingDayBlocked ? 'CLOSING DAY LOCK' : 'CREDIT POLICY LOCK'}:{' '}
                            {policyEval.blockedReasons.join(' • ')}
                            {invoiceEntryMode === 'special' && (role === 'admin' || role === 'manager')
                              ? ' (Admin/Manager Special Invoice override enabled)'
                              : ' — Normal Invoice blocked.'}
                          </div>
                        )}
                        {!overdueRes.allowed && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold bg-rose-50 border-rose-300 text-rose-800">
                            OVERDUE BILL LOCK: {overdueRes.reason}
                          </div>
                        )}
                        {!dupRes.allowed && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold bg-rose-50 border-rose-300 text-rose-800">
                            DUPLICATE LOCK: {dupRes.reason}
                          </div>
                        )}
                        {dupRes.allowed && softDups.length > 0 && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium bg-amber-50 border-amber-300 text-amber-900">
                            Same-day alert: {softDups.length} bill(s) already exist for this party on {refDate} ({softDups.slice(0, 3).map((d) => `#${d.invoiceNumber}`).join(', ')}).
                          </div>
                        )}
                      </>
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
                    {rbac.canIssueOrPayInvoice(role) && (
                      <option
                        value="issued"
                        disabled={Boolean(customers.find((c) => c.id === selectedCustomerId)?.cashOnly)}
                      >
                        {customers.find((c) => c.id === selectedCustomerId)?.cashOnly
                          ? 'Issued (Blocked — Cash Only)'
                          : 'Issued'}
                      </option>
                    )}
                    {rbac.canIssueOrPayInvoice(role) && (
                      <option value="paid">
                        {customers.find((c) => c.id === selectedCustomerId)?.cashOnly
                          ? 'Paid (Direct Cash → Cash Book)'
                          : 'Paid (Cash / Advance)'}
                      </option>
                    )}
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
                      value={draftAccountMode}
                      disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                      onChange={(e) => {
                        const mode = e.target.value as AccountOnSelectMode;
                        setDraftAccountMode(mode);
                        if (mode === 'normal') {
                          setDraftSettlementPartyId('');
                          setDraftMedRepId('');
                          setDraftCustomMedRepName('');
                        } else if (mode === 'fake') {
                          setDraftMedRepId('');
                          setDraftCustomMedRepName('');
                        } else if (mode === 'med_rep') {
                          setDraftSettlementPartyId('');
                          if (medRepParties.length === 0) {
                            setDraftMedRepId('__custom__');
                          }
                        }
                      }}
                      className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                    >
                      <option value="normal">Normal (All on Original Party)</option>
                      <option value="fake">Fake Party (Dual Account)</option>
                      <option value="med_rep">Med.Rep (Sales on Party · Payment on Med.Rep)</option>
                    </select>
                  </div>

                  {draftAccountMode === 'fake' && (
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

                  {draftAccountMode === 'med_rep' && (
                    <div className="sm:col-span-2 space-y-2">
                      <div>
                        <label className="block text-xs font-semibold text-teal-900 mb-1">
                          Medical Rep (Payment / Ledger Account) *
                        </label>
                        <select
                          required
                          value={draftMedRepId}
                          disabled={!rbac.canChangeInvoiceSettlementAccount(role)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftMedRepId(val);
                            if (val !== '__custom__') setDraftCustomMedRepName('');
                          }}
                          className="w-full px-3 py-2 text-xs font-medium border border-teal-300 rounded-lg bg-white disabled:bg-slate-100"
                        >
                          <option value="">-- Select Medical Rep --</option>
                          {medRepParties.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.custCode ? `[${r.custCode}] ` : ''}
                              {r.company}
                            </option>
                          ))}
                          <option value="__custom__">+ Type Custom Med.Rep Name...</option>
                        </select>
                      </div>
                      {draftMedRepId === '__custom__' && (
                        <input
                          type="text"
                          required
                          value={draftCustomMedRepName}
                          onChange={(e) => setDraftCustomMedRepName(e.target.value)}
                          placeholder="Enter Med.Rep Name (e.g. AHMED KHAN EVECEENA)"
                          className="w-full px-3 py-2 text-xs font-medium border border-teal-300 rounded-lg bg-white"
                        />
                      )}
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-slate-600">
                  {draftAccountMode === 'med_rep' ? (
                    <span>
                      <strong>Company Sales Shown On:</strong>{' '}
                      {customers.find((c) => c.id === selectedCustomerId)?.company || '—'} ·{' '}
                      <strong className="text-teal-800">Payment / Balance Charged To (Med.Rep):</strong>{' '}
                      {draftSettlementObj?.company || 'Select or enter Medical Rep'}
                    </span>
                  ) : draftAccountMode === 'fake' ? (
                    <span>
                      <strong>Sales &amp; Approval:</strong>{' '}
                      {customers.find((c) => c.id === selectedCustomerId)?.company || '—'} ·{' '}
                      <strong className="text-amber-800">Payment &amp; Printed Invoice Customer:</strong>{' '}
                      {draftSettlementObj?.company || 'Select settlement party'}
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
                  <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1">
                    Date
                    {typeof invoiceLocks.maxBackdateDays === 'number' && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800">
                        <Lock className="w-2.5 h-2.5" />
                        {invoiceLocks.maxBackdateDays === 0 ? 'Today Only' : `Max ${invoiceLocks.maxBackdateDays}d`}
                      </span>
                    )}
                  </label>
                  <input
                    type="date"
                    required
                    value={issueDate}
                    readOnly={invoiceLocks.maxBackdateDays === 0}
                    max={typeof invoiceLocks.maxBackdateDays === 'number' ? new Date().toISOString().slice(0, 10) : undefined}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setIssueDate(nextDate);
                      const shifted = computeShiftedDueDateFromIssue(nextDate, 14, holidayConfig);
                      setDueDate(shifted.shiftedDate);
                      setDueShiftNotice(shifted.wasShifted ? shifted.reason : '');
                      setLineItems((prev) =>
                        applyOffersToDraftLines(prev, selectedCustomerId, nextDate)
                      );
                    }}
                    className={`w-full px-3 py-2 text-sm border rounded-lg ${
                      invoiceLocks.maxBackdateDays === 0
                        ? 'border-amber-300 bg-amber-50 text-amber-950 cursor-not-allowed'
                        : 'border-slate-300'
                    }`}
                  />
                  {(() => {
                    const dCheck = checkInvoiceDateLock(
                      issueDate,
                      new Date().toISOString().slice(0, 10),
                      invoiceLocks.maxBackdateDays
                    );
                    if (dCheck.allowed) return null;
                    return (
                      <p className="text-[10px] font-semibold text-rose-700 mt-0.5 leading-tight">
                        {dCheck.reason}
                      </p>
                    );
                  })()}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => {
                      const shifted = shiftDueDateToWorkingDay(e.target.value, holidayConfig);
                      setDueDate(shifted.shiftedDate);
                      setDueShiftNotice(shifted.wasShifted ? shifted.reason : '');
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  {dueShiftNotice && (
                    <p className="text-[10px] font-semibold text-amber-800 mt-0.5 leading-tight">
                      {dueShiftNotice}
                    </p>
                  )}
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

              {(() => {
                const draftCust = customers.find((c) => c.id === selectedCustomerId);
                const draftLineProds = lineItems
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
                    className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex flex-wrap items-center gap-2 ${
                      narcCheck.allowed
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-rose-50 border-rose-300 text-rose-900'
                    }`}
                  >
                    <Lock className={`w-3.5 h-3.5 shrink-0 ${narcCheck.allowed ? 'text-emerald-700' : 'text-rose-700'}`} />
                    {narcCheck.allowed ? (
                      <span>
                        <strong>Narcotics Verified:</strong> {narcCheck.narcoticItemNames.join(', ')} — Party license #{narcCheck.license.licenseNo} valid till {narcCheck.license.expiryIso}.
                      </span>
                    ) : (
                      <span>
                        <strong>NARCOTICS LOCK BLOCKED:</strong> {narcCheck.reason}
                      </span>
                    )}
                  </div>
                );
              })()}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Items (FEFO auto-picks earliest valid batch · Batch, Expiry, MRP &amp; TP locked)
                  </span>
                  <button
                    type="button"
                    disabled={lockedProducts.length === 0}
                    onClick={() => addNewDraftLine(true)}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    + Add Line Item
                  </button>
                </div>

                <div className="space-y-2 overflow-x-auto">
                  <div className="grid grid-cols-12 gap-1.5 text-[11px] font-semibold text-slate-500 px-1 min-w-[920px]">
                    <div className="col-span-3">ITEM</div>
                    <div className="col-span-2">BATCH &amp; EXP <span className="text-rose-600">*</span></div>
                    <div className="col-span-1 text-right">MRP</div>
                    <div className="col-span-1 text-right">TP / RATE</div>
                    <div className="col-span-1 text-right">QTY</div>
                    <div className="col-span-1 text-right">BON</div>
                    <div className="col-span-2 text-right">
                      {invoiceEntryMode === 'special' ? 'DISC % (NORM + SPEC)' : 'DISC % / VALUE'}
                    </div>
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
                    <div key={idx} className="space-y-1 min-w-[920px]">
                    <div className="grid grid-cols-12 gap-1.5 items-center">
                      <div className="col-span-3">
                        <SearchableSelect
                          dataPosField={`prod-${idx}`}
                          value={li.productId}
                          placeholder={
                            lockedProducts.length === 0
                              ? 'No items match active lock'
                              : 'Search item name or code...'
                          }
                          emptyText="No matching item found"
                          ariaLabel={`Search and select item for line ${idx + 1}`}
                          options={[
                            ...(lineProd && !lockedProducts.some((p) => p.id === lineProd.id)
                              ? [
                                  {
                                    value: lineProd.id,
                                    label: `[LOCKED OUT] ${lineProd.name} (${lineProd.sku})`,
                                    subLabel: lineProd.category || undefined,
                                    disabled: true,
                                  },
                                ]
                              : []),
                            ...lockedProducts.map((p) => {
                              const narc = isItemNarcotic({ product: p, itemRates });
                              return {
                                value: p.id,
                                label: `${p.name} (${p.sku})${narc ? ' [NARCOTIC]' : ''}`,
                                subLabel: [
                                  narc ? 'NARCOTIC — License Required' : '',
                                  p.category,
                                  `Stock: ${p.stockQty ?? 0}`,
                                ]
                                  .filter(Boolean)
                                  .join(' · '),
                                keywords: `${p.sku || ''} ${p.name || ''} ${p.category || ''} ${narc ? 'narcotic' : ''}`,
                              };
                            }),
                          ]}
                          onChange={(nextProdId) => {
                            const prod = products.find((p) => p.id === nextProdId);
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
                            const nextGross = Math.max(0, copy[idx].quantity) * Math.max(0, locked.tp);
                            const nextNorm = copy[idx].normalDiscountPct ?? 0;
                            const nextSpec = copy[idx].specialDiscountPct ?? 0;
                            copy[idx] = {
                              ...copy[idx],
                              productId: nextProdId,
                              batchNo: locked.batchNo,
                              expiryDate: locked.expiryDate,
                              batchExp: locked.batchExp,
                              batchLocked: locked.isLocked,
                              priceLocked: locked.isPriceLocked,
                              unitPrice: locked.tp,
                              mrp: locked.mrp,
                              discountAmount: calcDualLineDiscount({
                                grossAmount: nextGross,
                                normalDiscountPct: nextNorm,
                                specialDiscountPct: nextSpec,
                              }).totalDiscountAmount,
                              offerManualOverride: false,
                            };
                            setLineItems(
                              applyOffersToDraftLines(
                                applyContractsToDraftLines(copy, selectedCustomerId),
                                selectedCustomerId,
                                issueDate
                              )
                            );
                          }}
                          inputClassName="py-1.5 text-xs"
                        />
                      </div>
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
                                const nextGross = Math.max(0, copy[idx].quantity) * Math.max(0, chosen.tp);
                                copy[idx] = {
                                  ...copy[idx],
                                  batchNo: chosen.batchNo,
                                  expiryDate: chosen.expiryDate,
                                  batchExp: chosen.batchExp,
                                  batchLocked: true,
                                  priceLocked: chosen.tp > 0 || chosen.mrp > 0,
                                  mrp: chosen.mrp,
                                  unitPrice: chosen.tp,
                                  discountAmount: calcDualLineDiscount({
                                    grossAmount: nextGross,
                                    normalDiscountPct: copy[idx].normalDiscountPct,
                                    specialDiscountPct: copy[idx].specialDiscountPct,
                                  }).totalDiscountAmount,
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
                          required
                          value={li.batchExp}
                          onChange={(e) => {
                            const copy = [...lineItems];
                            copy[idx].batchExp = e.target.value;
                            setLineItems(copy);
                          }}
                          placeholder="B-102 09/27 *"
                          title="Mandatory — valid Batch No & Expiry Date likhein (NIL / 0 allowed nahi)"
                          className={`col-span-2 px-2 py-1.5 text-xs font-mono border rounded-lg ${
                            validateStockLine({ itemName: lineProd?.name || 'Item', batchExp: li.batchExp }).valid
                              ? 'border-emerald-300 bg-emerald-50/30'
                              : 'border-rose-400 bg-rose-50/40'
                          }`}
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
                            const nextTp = calcTpFromMrp(mrpVal);
                            const nextGross = Math.max(0, copy[idx].quantity) * Math.max(0, nextTp);
                            copy[idx] = {
                              ...copy[idx],
                              mrp: mrpVal,
                              unitPrice: nextTp,
                              discountAmount:
                                copy[idx].normalDiscountPct !== undefined || copy[idx].specialDiscountPct !== undefined
                                  ? calcDualLineDiscount({
                                      grossAmount: nextGross,
                                      normalDiscountPct: copy[idx].normalDiscountPct,
                                      specialDiscountPct: copy[idx].specialDiscountPct,
                                    }).totalDiscountAmount
                                  : copy[idx].discountAmount,
                            };
                            setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                          }}
                          className="col-span-1 px-2 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                        />
                      )}
                      {batchInfo.isPriceLocked ? (
                        <div className="col-span-1 relative" title="Fixed TP from Purchase for this batch — cannot be edited in Invoice">
                          <input
                            type="number"
                            readOnly
                            tabIndex={-1}
                            value={batchInfo.tp}
                            className="w-full pl-1.5 pr-5 py-1.5 text-xs font-mono font-semibold text-right border border-emerald-300 bg-slate-100 text-emerald-900 rounded-lg cursor-not-allowed"
                          />
                          <Lock className="w-2.5 h-2.5 text-emerald-700 absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                            const nextGross = Math.max(0, copy[idx].quantity) * Math.max(0, tpVal);
                            copy[idx] = {
                              ...copy[idx],
                              unitPrice: tpVal,
                              mrp: calcMrpFromTp(tpVal),
                              discountAmount:
                                copy[idx].normalDiscountPct !== undefined || copy[idx].specialDiscountPct !== undefined
                                  ? calcDualLineDiscount({
                                      grossAmount: nextGross,
                                      normalDiscountPct: copy[idx].normalDiscountPct,
                                      specialDiscountPct: copy[idx].specialDiscountPct,
                                    }).totalDiscountAmount
                                  : copy[idx].discountAmount,
                            };
                            setLineItems(applyOffersToDraftLines(copy, selectedCustomerId, issueDate));
                          }}
                          className="col-span-1 px-1.5 py-1.5 text-xs font-mono text-right border border-slate-300 rounded-lg"
                        />
                      )}
                      <input
                        type="number"
                        min={1}
                        data-pos-field={`qty-${idx}`}
                        value={li.quantity}
                        title="Click to open Sales History for this item · Enter moves to BON"
                        onFocus={() => setActiveHistoryLineIdx(idx)}
                        onClick={() => setActiveHistoryLineIdx(idx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            document.querySelector<HTMLInputElement>(`[data-pos-field="bon-${idx}"]`)?.focus();
                          }
                        }}
                        onChange={(e) => {
                          const copy = [...lineItems];
                          const nextQty = Math.max(1, Math.floor(Number(e.target.value) || 1));
                          const lineTp = batchInfo.isPriceLocked ? batchInfo.tp : Math.max(0, copy[idx].unitPrice);
                          const nextGross = nextQty * lineTp;
                          const hasSplit =
                            copy[idx].normalDiscountPct !== undefined || copy[idx].specialDiscountPct !== undefined;
                          copy[idx] = {
                            ...copy[idx],
                            quantity: nextQty,
                            discountAmount: hasSplit
                              ? calcDualLineDiscount({
                                  grossAmount: nextGross,
                                  normalDiscountPct: copy[idx].normalDiscountPct,
                                  specialDiscountPct: copy[idx].specialDiscountPct,
                                }).totalDiscountAmount
                              : copy[idx].discountAmount,
                            offerManualOverride: false,
                          };
                          setLineItems(
                            applyOffersToDraftLines(
                              applyContractsToDraftLines(copy, selectedCustomerId),
                              selectedCustomerId,
                              issueDate
                            )
                          );
                        }}
                        className={`col-span-1 px-2 py-1.5 text-xs font-mono text-right border rounded-lg cursor-pointer ${
                          activeHistoryLineIdx === idx
                            ? 'border-sky-500 ring-2 ring-sky-200 bg-sky-50/40'
                            : 'border-slate-300'
                        }`}
                      />
                      <input
                        type="number"
                        min={0}
                        data-pos-field={`bon-${idx}`}
                        value={li.bonus}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            document.querySelector<HTMLInputElement>(`[data-pos-field="norm-disc-${idx}"]`)?.focus();
                          }
                        }}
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
                      {(() => {
                        const lineTp = batchInfo.isPriceLocked ? batchInfo.tp : Math.max(0, li.unitPrice);
                        const lineGross = Math.max(0, li.quantity) * lineTp;
                        const isSpecialMode = invoiceEntryMode === 'special';
                        const rawNormPct =
                          li.normalDiscountPct !== undefined
                            ? li.normalDiscountPct
                            : calcDiscountPct(li.discountAmount, lineGross);
                        const specPct = isSpecialMode ? Math.max(0, li.specialDiscountPct ?? 0) : 0;
                        const dual = calcDualLineDiscount({
                          grossAmount: lineGross,
                          normalDiscountPct: isSpecialMode ? rawNormPct : Math.max(0, rawNormPct),
                          specialDiscountPct: specPct,
                          allowNegativeNormal: isSpecialMode,
                        });
                        const normPct = dual.normalDiscountPct;
                        const totalFmt = formatDiscountPctAndValue(dual.totalDiscountAmount, lineGross);

                        if (!isSpecialMode) {
                          return (
                            <div className="col-span-2 space-y-1">
                              <div className="flex items-center gap-1">
                                <div className="relative flex-1 min-w-0">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="0.1"
                                    data-pos-field={`norm-disc-${idx}`}
                                    title="Discount % · Enter jumps to next line or adds new item"
                                    placeholder="0"
                                    value={normPct > 0 ? normPct : ''}
                                    onKeyDown={(e) => {
                                      if (e.key === '-' || e.key === 'Minus') {
                                        e.preventDefault();
                                        return;
                                      }
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        const nextProd = document.querySelector<HTMLSelectElement>(
                                          `[data-pos-field="prod-${idx + 1}"]`
                                        );
                                        if (nextProd) {
                                          nextProd.focus();
                                        } else {
                                          addNewDraftLine(true);
                                        }
                                      }
                                    }}
                                    onChange={(e) => {
                                      const nextNorm = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                      const nextDual = calcDualLineDiscount({
                                        grossAmount: lineGross,
                                        normalDiscountPct: nextNorm,
                                        specialDiscountPct: 0,
                                        allowNegativeNormal: false,
                                      });
                                      const copy = [...lineItems];
                                      copy[idx] = {
                                        ...copy[idx],
                                        normalDiscountPct: nextDual.normalDiscountPct,
                                        specialDiscountPct: 0,
                                        discountAmount: nextDual.totalDiscountAmount,
                                        offerManualOverride: true,
                                      };
                                      setLineItems(copy);
                                    }}
                                    className={`w-full pl-1.5 pr-4 py-1.5 text-xs font-mono text-right border rounded-lg ${
                                      li.appliedOfferId && !li.offerManualOverride && dual.normalDiscountAmount > 0
                                        ? 'border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold'
                                        : dual.normalDiscountAmount > 0
                                        ? 'border-blue-300 bg-blue-50/40 text-blue-900 font-semibold'
                                        : 'border-slate-300'
                                    }`}
                                  />
                                  <span className="text-[9px] text-slate-500 absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none">%</span>
                                </div>
                                <span
                                  className="w-[58px] text-right font-mono text-[11px] text-slate-700 tabular-nums shrink-0"
                                  title="Discount Value"
                                >
                                  {dual.totalDiscountAmount.toFixed(2)}
                                </span>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="col-span-2 space-y-1">
                            {/* Normal Discount (no minus hint shown; operator entry blocked if net < 0%) */}
                            <div className="flex items-center gap-1">
                              <span
                                className={`w-4 text-[9px] font-bold shrink-0 ${
                                  normPct < 0 ? 'text-emerald-700' : 'text-blue-700'
                                }`}
                                title="Normal Discount %"
                              >
                                N
                              </span>
                              <div className="relative flex-1 min-w-0">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  data-pos-field={`norm-disc-${idx}`}
                                  title="Normal Discount % · Enter moves to Special Discount"
                                  placeholder="0"
                                  value={
                                    normDiscTextMap[idx] !== undefined
                                      ? normDiscTextMap[idx]
                                      : normPct !== 0
                                      ? String(normPct)
                                      : ''
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      document
                                        .querySelector<HTMLInputElement>(`[data-pos-field="spec-disc-${idx}"]`)
                                        ?.focus();
                                    }
                                  }}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (!/^-?\d*\.?\d*$/.test(raw)) return;
                                    if (raw.includes('-') && specPct <= 0) {
                                      setErrorMsg('Discount 0% se kam nahi ho sakta (pehle Special % darj karein).');
                                      return;
                                    }
                                    setNormDiscTextMap((prev) => ({ ...prev, [idx]: raw }));
                                    const parsed =
                                      raw === '' || raw === '-' || raw === '.' || raw === '-.'
                                        ? 0
                                        : Number(raw);
                                    if (!Number.isFinite(parsed)) return;
                                    const nextDual = calcDualLineDiscount({
                                      grossAmount: lineGross,
                                      normalDiscountPct: parsed,
                                      specialDiscountPct: specPct,
                                      allowNegativeNormal: true,
                                    });
                                    if (nextDual.wasClampedToZero) {
                                      setErrorMsg('Discount 0% se kam nahi ho sakta.');
                                      setNormDiscTextMap((prev) => ({
                                        ...prev,
                                        [idx]: nextDual.normalDiscountPct !== 0 ? String(nextDual.normalDiscountPct) : '',
                                      }));
                                    }
                                    const copy = [...lineItems];
                                    copy[idx] = {
                                      ...copy[idx],
                                      normalDiscountPct: nextDual.normalDiscountPct,
                                      specialDiscountPct: specPct,
                                      discountAmount: nextDual.totalDiscountAmount,
                                      offerManualOverride: true,
                                    };
                                    setLineItems(copy);
                                  }}
                                  onBlur={() => {
                                    setNormDiscTextMap((prev) => {
                                      if (!(idx in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[idx];
                                      return next;
                                    });
                                  }}
                                  className={`w-full pl-1.5 pr-4 py-1 text-[11px] font-mono text-right border rounded ${
                                    dual.normalDiscountAmount < 0
                                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold'
                                      : li.appliedOfferId && !li.offerManualOverride && dual.normalDiscountAmount > 0
                                      ? 'border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold'
                                      : dual.normalDiscountAmount > 0
                                      ? 'border-blue-300 bg-blue-50/40 text-blue-900 font-semibold'
                                      : 'border-slate-300'
                                  }`}
                                />
                                <span className="text-[9px] text-slate-500 absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">%</span>
                              </div>
                              <span
                                className={`w-[54px] text-right font-mono text-[10px] tabular-nums shrink-0 ${
                                  dual.normalDiscountAmount < 0
                                    ? 'text-emerald-700 font-bold'
                                    : 'text-slate-700'
                                }`}
                                title="Normal Discount Value"
                              >
                                {dual.normalDiscountAmount.toFixed(2)}
                              </span>
                            </div>

                            {/* Special Discount */}
                            <div className="flex items-center gap-1">
                              <span
                                className="w-4 text-[9px] font-bold text-amber-700 shrink-0"
                                title="Special Discount %"
                              >
                                S
                              </span>
                              <div className="relative flex-1 min-w-0">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step="0.1"
                                  data-pos-field={`spec-disc-${idx}`}
                                  title="Special Discount % · Enter jumps to next line or adds new item"
                                  placeholder="0"
                                  value={specPct > 0 ? specPct : ''}
                                  onKeyDown={(e) => {
                                    if (e.key === '-' || e.key === 'Minus') {
                                      e.preventDefault();
                                      return;
                                    }
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      const nextProd = document.querySelector<HTMLSelectElement>(
                                        `[data-pos-field="prod-${idx + 1}"]`
                                      );
                                      if (nextProd) {
                                        nextProd.focus();
                                      } else {
                                        addNewDraftLine(true);
                                      }
                                    }
                                  }}
                                  onChange={(e) => {
                                    const nextSpec = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                    const nextDual = calcDualLineDiscount({
                                      grossAmount: lineGross,
                                      normalDiscountPct: normPct,
                                      specialDiscountPct: nextSpec,
                                      allowNegativeNormal: true,
                                    });
                                    if (nextDual.wasClampedToZero) {
                                      setNormDiscTextMap((prev) => {
                                        if (!(idx in prev)) return prev;
                                        const next = { ...prev };
                                        delete next[idx];
                                        return next;
                                      });
                                    }
                                    const copy = [...lineItems];
                                    copy[idx] = {
                                      ...copy[idx],
                                      normalDiscountPct: nextDual.normalDiscountPct,
                                      specialDiscountPct: nextSpec,
                                      discountAmount: nextDual.totalDiscountAmount,
                                      offerManualOverride: true,
                                    };
                                    setLineItems(copy);
                                  }}
                                  className={`w-full pl-1.5 pr-4 py-1 text-[11px] font-mono text-right border rounded ${
                                    dual.specialDiscountAmount > 0
                                      ? 'border-amber-400 bg-amber-50/50 text-amber-950 font-semibold'
                                      : 'border-slate-300'
                                  }`}
                                />
                                <span className="text-[9px] text-slate-500 absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">%</span>
                              </div>
                              <span
                                className="w-[54px] text-right font-mono text-[10px] text-amber-800 tabular-nums shrink-0"
                                title="Special Discount Value"
                              >
                                {dual.specialDiscountAmount.toFixed(2)}
                              </span>
                            </div>

                            {dual.totalDiscountAmount > 0 && (
                              <div className="text-right font-mono text-[9.5px] font-semibold text-teal-700 leading-none">
                                Print: {totalFmt.pctLabel} ({totalFmt.valueLabel})
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveHistoryLineIdx((prev) =>
                            prev === idx ? null : prev !== null && prev > idx ? prev - 1 : prev
                          );
                          setNormDiscTextMap({});
                          setLineItems(
                            applyOffersToDraftLines(
                              lineItems.filter((_, i) => i !== idx),
                              selectedCustomerId,
                              issueDate
                            )
                          );
                        }}
                        className="col-span-1 p-1.5 text-slate-400 hover:text-red-700 justify-self-end"
                        aria-label="Remove line"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {li.contractRateApplied && li.contractRateNote && (
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-semibold">
                        <Tag className="w-2.5 h-2.5" />
                        <span>Contract Rate Auto-Applied: {li.contractRateNote}</span>
                      </div>
                    )}
                    {activeHistoryLineIdx === idx && lineProd && (() => {
                      const selCustForRate = customers.find((c) => c.id === selectedCustomerId);
                      const { partyHistory, allHistory } = findSaleHistoryForProduct({
                        customer: selCustForRate,
                        product: lineProd,
                        distributionSales,
                        limit: 12,
                      });
                      const rowsToShow =
                        historyScope === 'party' ? partyHistory : allHistory;
                      return (
                        <div className="rounded-lg border border-sky-300 bg-sky-50/70 p-2.5 space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-semibold text-sky-950">
                              <History className="w-3.5 h-3.5 text-sky-700" />
                              <span>Sales History — {lineProd.name}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setHistoryScope('party')}
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                  historyScope === 'party'
                                    ? 'bg-sky-700 text-white border-sky-700'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                This Party ({partyHistory.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setHistoryScope('all')}
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                  historyScope === 'all'
                                    ? 'bg-sky-700 text-white border-sky-700'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                All Parties ({allHistory.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveHistoryLineIdx(null)}
                                className="p-0.5 text-slate-500 hover:text-slate-900"
                                aria-label="Close sales history"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {rowsToShow.length === 0 ? (
                            <div className="text-[11px] text-slate-600 bg-white border border-sky-200 rounded px-2.5 py-2">
                              {historyScope === 'party'
                                ? 'No previous sale found for this party. Switch to "All Parties" tab to see general history.'
                                : 'No previous sales history found for this item.'}
                            </div>
                          ) : (
                            <div className="overflow-x-auto bg-white border border-sky-200 rounded">
                              <table className="w-full text-left border-collapse text-[10px]">
                                <thead>
                                  <tr className="bg-sky-100/70 text-sky-950 font-semibold border-b border-sky-200">
                                    <th className="py-1 px-2">Date</th>
                                    <th className="py-1 px-2">INV #</th>
                                    <th className="py-1 px-2">Party</th>
                                    <th className="py-1 px-2">Batch</th>
                                    <th className="py-1 px-2 text-right">TP</th>
                                    <th className="py-1 px-2 text-right">Qty</th>
                                    <th className="py-1 px-2 text-right">Bon</th>
                                    <th className="py-1 px-2 text-right">Disc</th>
                                    <th className="py-1 px-2 text-right">Apply</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {rowsToShow.map((h, hi) => (
                                    <tr key={`${h.invoiceNo}-${h.date}-${hi}`} className="hover:bg-sky-50/60">
                                      <td className="py-1 px-2 font-mono whitespace-nowrap">{h.date || '—'}</td>
                                      <td className="py-1 px-2 font-mono whitespace-nowrap">{h.invoiceNo || '—'}</td>
                                      <td className="py-1 px-2 max-w-[160px] truncate">{h.partyName || '—'}</td>
                                      <td className="py-1 px-2 font-mono">{h.batch || '—'}</td>
                                      <td className="py-1 px-2 font-mono text-right font-semibold">
                                        {Math.round(h.rate * 100) / 100}
                                      </td>
                                      <td className="py-1 px-2 font-mono text-right">{h.qty}</td>
                                      <td className="py-1 px-2 font-mono text-right">{h.bonus}</td>
                                      <td className="py-1 px-2 font-mono text-right">{h.discount}</td>
                                      <td className="py-1 px-2 text-right">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const copy = [...lineItems];
                                            const histQty = Math.max(1, Math.floor(h.qty || 1));
                                            const histTp = !batchInfo.isPriceLocked && h.rate > 0 ? h.rate : copy[idx].unitPrice;
                                            const histGross = histQty * Math.max(0, histTp);
                                            const histDiscAmt = Math.max(0, h.discount || 0);
                                            const nextLine = {
                                              ...copy[idx],
                                              quantity: histQty,
                                              bonus: Math.max(0, h.bonus || 0),
                                              normalDiscountPct: histDiscAmt > 0 ? calcDiscountPct(histDiscAmt, histGross) : 0,
                                              specialDiscountPct: 0,
                                              discountAmount: histDiscAmt,
                                              offerManualOverride: true,
                                            };
                                            if (!batchInfo.isPriceLocked && h.rate > 0) {
                                              nextLine.unitPrice = h.rate;
                                              nextLine.mrp = calcMrpFromTp(h.rate);
                                            }
                                            copy[idx] = nextLine;
                                            setLineItems(copy);
                                            setActiveHistoryLineIdx(null);
                                          }}
                                          className="px-2 py-0.5 rounded bg-sky-700 hover:bg-sky-800 text-white font-semibold"
                                        >
                                          Use
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })()}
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
                      const discBonusCheck = checkLineDiscountBonusLock({
                        quantity: Math.max(1, li.quantity),
                        unitPrice: batchInfo.isPriceLocked ? batchInfo.tp : Math.max(0, li.unitPrice),
                        discountAmount: Math.max(0, li.discountAmount),
                        bonus: Math.max(0, li.bonus),
                        maxDiscountPct: invoiceLocks.maxDiscountPct,
                        maxBonusPct: invoiceLocks.maxBonusPct,
                      });
                      const matchedOptForStock = batchInfo.options.find(
                        (o) => o.batchNo === (batchInfo.batchNo || li.batchNo)
                      );
                      const lineAvailStock = lineProd
                        ? dmgHold.damagedQty > 0 && dmgHold.saleableQty !== null
                          ? dmgHold.saleableQty
                          : matchedOptForStock && matchedOptForStock.source === 'stock_batch'
                            ? Math.max(0, matchedOptForStock.closingUnits)
                            : Math.max(0, Number(lineProd.stockQty) || 0)
                        : null;
                      const stockLockCheck = checkAvailableStockLock({
                        requestedQty: Math.max(1, li.quantity) + Math.max(0, li.bonus),
                        availableQty: lineAvailStock,
                        enabled: invoiceLocks.preventNegativeStock,
                        label: lineProd ? `${lineProd.name}${batchInfo.batchNo ? ` [${batchInfo.batchNo}]` : ''}` : undefined,
                      });
                      return (
                        <>
                          {!prodLockCheck.allowed && (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-amber-600 text-white flex items-center justify-between gap-2">
                              <span>LOCKED OUT — {prodLockCheck.reasons.join(' ')}</span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Remove / Switch</span>
                            </div>
                          )}
                          {!discBonusCheck.allowed && (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-rose-600 text-white flex items-center justify-between gap-2">
                              <span>DISC/BONUS LOCK — {discBonusCheck.reasons.join(' ')}</span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Cannot Bill</span>
                            </div>
                          )}
                          {!stockLockCheck.allowed && (
                            <div className="px-2.5 py-1.5 rounded text-[11px] font-bold bg-rose-700 text-white flex items-center justify-between gap-2">
                              <span>STOCK LOCK — {stockLockCheck.reason}</span>
                              <span className="font-mono text-[10px] uppercase shrink-0">Out of Stock</span>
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
                  {invoiceEntryMode === 'normal' ? (
                    draftDiscountBreakdown.total > 0 && (
                      <div className="text-[11px]">
                        Discount:{' '}
                        <span className="font-mono font-semibold text-blue-800">
                          {formatDiscountPctAndValue(draftDiscountBreakdown.total, draftDiscountBreakdown.gross).pctLabel} (
                          {formatMoney(draftDiscountBreakdown.total, currency)})
                        </span>
                      </div>
                    )
                  ) : (
                    (draftDiscountBreakdown.total > 0 || draftDiscountBreakdown.negativeNormalPool > 0 || draftDiscountBreakdown.special > 0) && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                        <span>
                          Normal Disc:{' '}
                          <span
                            className={`font-mono font-semibold ${
                              draftDiscountBreakdown.normal < 0 ? 'text-emerald-700' : 'text-blue-800'
                            }`}
                          >
                            {formatMoney(draftDiscountBreakdown.normal, currency)}
                          </span>
                        </span>
                        <span>·</span>
                        <span>
                          Special Disc:{' '}
                          <span className="font-mono font-semibold text-amber-800">
                            {formatMoney(draftDiscountBreakdown.special, currency)}
                          </span>
                        </span>
                        <span>·</span>
                        <span>
                          Total (Print):{' '}
                          <span className="font-mono font-semibold text-teal-800">
                            {formatDiscountPctAndValue(draftDiscountBreakdown.total, draftDiscountBreakdown.gross).pctLabel} (
                            {formatMoney(draftDiscountBreakdown.total, currency)})
                          </span>
                        </span>
                      </div>
                    )
                  )}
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
        const brandName = (settings.companyName || 'AL-HARRAM ENTERPRISES').trim().toUpperCase();
        const brandInitials = brandName
          .replace(/[^a-zA-Z0-9\s]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() || '')
          .join('') || 'AH';
        const resolvedWhtRate =
          inspectInvoice.whtRate ??
          resolveWhtRateForParty(
            resolveInvoiceEffectiveNtn({
              accountOn: inspectInvoice.accountOn,
              customerNtn: inspectInvoice.partyNtn,
              settlementPartyName: inspectInvoice.settlementPartyName,
              settlementPartyNtn: inspectInvoice.settlementPartyNtn,
            })
          ).whtRate;
        const resolvedWhtAmount =
          inspectInvoice.whtAmount ??
          Number(((inspectInvoice.subtotal * resolvedWhtRate) / 100).toFixed(2));
        const sumGrossAll = inspectItems.reduce(
          (s, i) => s + (i.grossAmount ?? i.quantity * i.unitPrice),
          0
        );
        const sumDiscAll =
          inspectInvoice.discountTotal ??
          inspectItems.reduce((s, i) => s + (i.discountAmount || 0), 0);
        const sumDiscFmtAll = formatDiscountPctAndValue(sumDiscAll, sumGrossAll);
        const sumQtyAll =
          inspectInvoice.totalUnits ?? inspectItems.reduce((s, i) => s + i.quantity, 0);
        const sumBonAll =
          inspectInvoice.totalBonus ?? inspectItems.reduce((s, i) => s + (i.bonus || 0), 0);
        const exportPayload = {
          ...inspectInvoice,
          companyName: brandName,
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 print:static print:bg-white print:p-0 print:block">
          <div
            className={`bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-h-[94vh] overflow-y-auto p-5 sm:p-7 space-y-5 print:border-0 print:shadow-none print:rounded-none print:max-h-none print:overflow-visible print:max-w-none print:p-0 ${
              printFormat === 'thermal'
                ? 'max-w-md'
                : printFormat === 'a5'
                ? 'max-w-2xl'
                : 'max-w-4xl'
            }`}
          >
            {/* Modal Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 print:hidden">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <FileText className="w-4 h-4 text-slate-700" />
                <span>Status: <strong className={STATUS_LABEL[inspectInvoice.status].colorClass}>{STATUS_LABEL[inspectInvoice.status].label}</strong></span>
                <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 ml-1">
                  {([
                    { id: 'a4', label: 'A4' },
                    { id: 'a5', label: 'A5' },
                    { id: 'thermal', label: 'Thermal 80mm' },
                  ] as const).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setPrintFormat(fmt.id)}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                        printFormat === fmt.id
                          ? 'bg-slate-900 text-white shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
                {resolvedInspect.isFake && (
                  <span className="ml-2 px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-900 rounded font-medium">
                    Dual Account · Sales: {resolvedInspect.originalName} → Printed/Payment: {resolvedInspect.printedName}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const invCopy = inspectInvoice;
                    setInspectInvoice(null);
                    void handleRepeatInvoice(invCopy);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 disabled:opacity-50 rounded-lg"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Repeat</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportDistributionInvoicePdf(exportPayload, inspectItems, printFormat)}
                  disabled={loadingItems || !inspectInvoice.salesmanName?.trim()}
                  title={!inspectInvoice.salesmanName?.trim() ? 'Assign a Salesman before printing or exporting PDF' : ''}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF ({printFormat.toUpperCase()})</span>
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
                      buildFile: () => createDistributionInvoicePdfFile(exportPayload, inspectItems, printFormat),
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
                    {(() => {
                      const voidGuard = checkBillSummaryDeleteProtection(
                        inspectCcvMeta,
                        `Invoice #${inspectInvoice.invoiceNumber}`
                      );
                      return (
                        <button
                          type="button"
                          disabled={busy || !voidGuard.allowed}
                          title={voidGuard.allowed ? 'Void Invoice' : voidGuard.reason}
                          onClick={() => handleStatusChange(inspectInvoice, 'void')}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                            voidGuard.allowed
                              ? 'text-red-700 border-red-200 hover:bg-red-50'
                              : 'text-slate-400 border-slate-200 bg-slate-50 cursor-not-allowed'
                          }`}
                        >
                          {voidGuard.allowed ? <Ban className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5 text-amber-600" />}
                          <span>{voidGuard.allowed ? 'Void' : `Locked (${voidGuard.ccvNumber})`}</span>
                        </button>
                      );
                    })()}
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

            {/* Executive Distribution Invoice Sheet / Thermal Preview */}
            {printFormat === 'thermal' ? (
              <div className="mx-auto w-full max-w-[310px] bg-white border border-slate-200 shadow-sm rounded-lg overflow-hidden font-mono text-[11px] text-slate-900 print:border-0 print:shadow-none print:rounded-none">
                {/* Top slate + teal accent bar */}
                <div className="h-1.5 w-full bg-slate-900 flex">
                  <div className="w-16 h-full bg-teal-700" />
                </div>
                <div className="p-4 space-y-2.5">
                  <div className="text-center border-b border-slate-900 pb-2.5 space-y-0.5">
                    <div className="font-display font-bold text-sm tracking-tight text-slate-900">
                      {brandName}
                    </div>
                    <div className="text-[9px] font-sans tracking-wider uppercase text-slate-500">
                      Pharmaceutical Distribution · Sales Invoice
                    </div>
                  </div>

                  <div className="text-[10px] space-y-1 border-b border-dashed border-slate-300 pb-2">
                    <div className="flex justify-between items-baseline">
                      <span className="font-bold text-[11px] text-slate-900">INV# {inspectInvoice.invoiceNumber}</span>
                      <span className="tabular-nums text-slate-700">{inspectInvoice.issueDate}</span>
                    </div>
                    <div className="flex justify-between text-[9.5px] text-slate-600">
                      <span>
                        CCV:{' '}
                        <strong className={inspectCcvMeta.isAssigned ? 'text-slate-900' : 'text-amber-700'}>
                          {inspectCcvMeta.label}
                        </strong>
                      </span>
                      {inspectInvoice.dueDate && <span className="tabular-nums">Due: {inspectInvoice.dueDate}</span>}
                    </div>
                    <div className="font-sans font-bold text-[10.5px] text-slate-900 pt-0.5">
                      {resolvedInspect.printedCode ? `${resolvedInspect.printedCode} · ` : ''}
                      {resolvedInspect.printedName}
                    </div>
                    <div className="flex justify-between text-[9.5px] text-slate-600 font-sans">
                      <span>{inspectInvoice.salesmanName ? `SM: ${inspectInvoice.salesmanName}` : ''}</span>
                      <span>{inspectInvoice.bookerName ? `BK: ${inspectInvoice.bookerName}` : ''}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-2">
                    <div className="grid grid-cols-12 font-bold text-[9.5px] text-slate-900 border-b border-slate-900 pb-1">
                      <span className="col-span-6">ITEM</span>
                      <span className="col-span-3 text-right">QTY×TP</span>
                      <span className="col-span-3 text-right">NET</span>
                    </div>
                    {inspectItems.map((it) => {
                      const tGross = it.grossAmount ?? it.quantity * it.unitPrice;
                      const tDisc = it.discountAmount || 0;
                      const tDiscFmt = formatDiscountPctAndValue(tDisc, tGross);
                      return (
                        <div key={it.id} className="text-[10px] pb-1 border-b border-slate-100 last:border-b-0">
                          <div className="truncate font-sans font-semibold text-slate-900">{it.productName}</div>
                          <div className="grid grid-cols-12 tabular-nums text-slate-700 text-[9.5px]">
                            <span className="col-span-5 truncate text-slate-500">{it.batchExp || '—'}</span>
                            <span className="col-span-4 text-right">
                              {it.quantity}{it.bonus ? `+${it.bonus}B` : ''}×{it.unitPrice.toFixed(0)}
                            </span>
                            <span className="col-span-3 text-right font-semibold text-slate-900">
                              {Math.round(it.lineTotal).toLocaleString('en-US')}
                            </span>
                          </div>
                          {tDisc > 0 && (
                            <div className="text-right text-[9px] text-teal-700 tabular-nums">
                              Disc: {tDiscFmt.pctLabel} ({tDiscFmt.valueLabel})
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-1 text-[10px] tabular-nums">
                    <div className="flex justify-between text-slate-600">
                      <span>Gross Amount</span>
                      <span>{sumGrossAll.toFixed(2)}</span>
                    </div>
                    {sumDiscAll > 0 && (
                      <div className="flex justify-between text-teal-700 font-medium">
                        <span>Discount ({sumDiscFmtAll.pctLabel})</span>
                        <span>-{sumDiscFmtAll.valueLabel}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-700">
                      <span>Net Subtotal</span>
                      <span>{inspectInvoice.subtotal.toFixed(2)}</span>
                    </div>
                    {(inspectInvoice.taxAmount || 0) > 0 && (
                      <div className="flex justify-between text-slate-700">
                        <span>Sales Tax</span>
                        <span>{formatMoney(inspectInvoice.taxAmount, currency)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-700">
                      <span>WHT 236H ({resolvedWhtRate.toFixed(2)}%)</span>
                      <span>{resolvedWhtAmount.toFixed(2)}</span>
                    </div>
                  </div>

                  <div className="bg-slate-900 text-white rounded-md px-3 py-2 flex items-center justify-between tabular-nums">
                    <span className="text-[10px] font-sans font-semibold tracking-wider text-slate-300">NET TOTAL</span>
                    <span className="text-sm font-bold">{formatMoney(inspectInvoice.totalAmount, currency)}</span>
                  </div>

                  <div className="text-center text-[9px] font-sans text-slate-500 pt-1.5 space-y-0.5">
                    <div className="font-semibold text-slate-700">Warranty: FORM 2A (See Rules 19 &amp; 30)</div>
                    <div>Thank you for your business</div>
                  </div>
                </div>
              </div>
            ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-sm text-slate-900 print:border-0 print:shadow-none print:rounded-none">
              {/* Top Executive Accent Bar */}
              <div className="h-1.5 w-full bg-slate-900 flex">
                <div className="w-36 sm:w-44 h-full bg-teal-700" />
              </div>

              <div className={`${printFormat === 'a5' ? 'p-4 sm:p-5 space-y-3' : 'p-5 sm:p-7 space-y-4'}`}>
                {/* Masthead */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-lg bg-slate-900 text-white flex flex-col items-center justify-center shrink-0">
                      <span className="font-display font-bold text-base tracking-tight leading-none">
                        {brandInitials}
                      </span>
                      <span className="w-5 h-0.5 bg-teal-500 mt-1 rounded-full" />
                    </div>
                    <div className="min-w-0">
                      <h2 className={`font-display font-bold tracking-tight text-slate-900 truncate ${printFormat === 'a5' ? 'text-base' : 'text-xl'}`}>
                        {brandName}
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Pharmaceutical Distribution · Tax / Sales Invoice
                      </p>
                    </div>
                  </div>

                  <div className="sm:text-right shrink-0">
                    <div className="text-[10px] font-semibold tracking-[0.14em] uppercase text-teal-700">
                      Tax / Sales Invoice
                    </div>
                    <div className={`font-mono font-bold text-slate-900 tabular-nums leading-tight ${printFormat === 'a5' ? 'text-lg' : 'text-2xl'}`}>
                      #{inspectInvoice.invoiceNumber}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      <span>CCV: </span>
                      <span className={`font-mono font-semibold ${inspectCcvMeta.isAssigned ? 'text-slate-800' : 'text-amber-700'}`}>
                        {inspectCcvMeta.label}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Two-Column Party & Dispatch Panel */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                  {/* Left: Bill To & Compliance */}
                  <div className="sm:col-span-8 bg-slate-50/80 border border-slate-200 rounded-lg p-3.5 space-y-2">
                    <div className="text-[10px] font-semibold tracking-[0.12em] uppercase text-teal-700">
                      Bill To &amp; License Compliance
                    </div>
                    <div>
                      <div className="font-display font-bold text-sm text-slate-900">
                        {resolvedInspect.printedCode ? `${resolvedInspect.printedCode} - ` : ''}
                        {resolvedInspect.printedName}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {resolvedInspect.printedAddress || '—'}
                      </div>
                      {resolvedInspect.isMedRep && (
                        <div className="text-[11px] text-teal-800 font-medium mt-1 print:hidden">
                          Company Sales Party:{' '}
                          <strong>
                            {resolvedInspect.originalCode ? `${resolvedInspect.originalCode}-` : ''}
                            {resolvedInspect.originalName}
                          </strong>{' '}
                          · Payment on Med.Rep
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-2 border-t border-slate-200/80 text-[11px]">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-slate-500 shrink-0">Type:</span>
                        <span className="font-medium text-slate-900">{resolvedInspect.printedType || 'Pharmacy'}</span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-slate-500 shrink-0">NTN:</span>
                        <span className="font-mono text-slate-900">{resolvedInspect.printedNtn || '—'}</span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-slate-500 shrink-0">Lic#:</span>
                        <span className="font-mono text-slate-900 truncate">
                          {resolvedInspect.printedLicenseNo || '—'}
                          {resolvedInspect.printedLicenseExpiry ? ` (Exp ${resolvedInspect.printedLicenseExpiry})` : ''}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-slate-500 shrink-0">Form 9:</span>
                        <span className="font-mono text-slate-900 truncate">
                          {resolvedInspect.printedForm9No || '—'}
                          {resolvedInspect.printedForm9Expiry ? ` (${resolvedInspect.printedForm9Expiry})` : ''}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Dispatch Details */}
                  <div className="sm:col-span-4 bg-white border border-slate-200 rounded-lg p-3.5 space-y-2">
                    <div className="text-[10px] font-semibold tracking-[0.12em] uppercase text-teal-700">
                      Dispatch Details
                    </div>
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Issue Date</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">{inspectInvoice.issueDate}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Due Date</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">{inspectInvoice.dueDate || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Salesman</span>
                        <span className="font-semibold text-slate-900 text-right truncate">{inspectInvoice.salesmanName || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Booker</span>
                        <span className="font-medium text-slate-900 text-right truncate">{inspectInvoice.bookerName || '—'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* High-Density Line Items Grid */}
                {loadingItems ? (
                  <p className="text-sm text-slate-500 py-8 text-center">Loading invoice line items...</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className={`w-full border-collapse tabular-nums ${printFormat === 'a5' ? 'text-[10px]' : 'text-[11px]'}`}>
                      <thead>
                        <tr className="bg-slate-900 text-white text-[10px] tracking-wider uppercase">
                          <th rowSpan={2} className="px-2 py-2 text-center font-semibold border-r border-slate-700/70">#</th>
                          <th rowSpan={2} className="px-2.5 py-2 text-left font-semibold border-r border-slate-700/70">Item Description</th>
                          <th rowSpan={2} className="px-2 py-2 text-left font-semibold border-r border-slate-700/70">Batch &amp; Exp</th>
                          <th rowSpan={2} className="px-2 py-2 text-right font-semibold border-r border-slate-700/70">TP / Rate</th>
                          <th colSpan={3} className="px-2 py-1 text-center font-semibold border-b border-r border-slate-700/70">Quantity</th>
                          <th rowSpan={2} className="px-2 py-2 text-right font-semibold border-r border-slate-700/70">Gross</th>
                          <th rowSpan={2} className="px-2 py-2 text-right font-semibold border-r border-slate-700/70">
                            Disc
                            <div className="text-[8.5px] font-normal text-slate-300 tracking-normal">% / Val</div>
                          </th>
                          <th rowSpan={2} className="px-2 py-2 text-right font-semibold border-r border-slate-700/70">WHT</th>
                          <th rowSpan={2} className="px-2.5 py-2 text-right font-semibold">Net Amt</th>
                        </tr>
                        <tr className="bg-slate-800 text-slate-200 text-[9.5px] tracking-wider uppercase">
                          <th className="px-1.5 py-1 text-right font-medium border-r border-slate-700/70">QTY</th>
                          <th className="px-1.5 py-1 text-right font-medium border-r border-slate-700/70">BON</th>
                          <th className="px-1.5 py-1 text-right font-medium border-r border-slate-700/70">TTL</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {inspectItems.map((it, idx) => {
                          const qty = it.quantity || 0;
                          const bon = it.bonus || 0;
                          const ttl = qty + bon;
                          const gross = it.grossAmount ?? qty * it.unitPrice;
                          const disc = it.discountAmount || 0;
                          const lineWht =
                            it.whtAmount ??
                            Number(((it.lineTotal * resolvedWhtRate) / 100).toFixed(2));
                          return (
                            <tr key={it.id} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                              <td className="px-2 py-2 text-center font-mono text-slate-500 border-r border-slate-100">{idx + 1}</td>
                              <td className="px-2.5 py-2 font-sans font-semibold text-slate-900 border-r border-slate-100">{it.productName}</td>
                              <td className="px-2 py-2 font-mono text-slate-600 border-r border-slate-100 whitespace-nowrap">{it.batchExp || '—'}</td>
                              <td className="px-2 py-2 text-right font-mono border-r border-slate-100">
                                <div className="text-slate-900">{it.unitPrice.toFixed(2)}</div>
                                {it.mrp && it.mrp > 0 ? (
                                  <div className="text-[9px] text-slate-500">MRP {it.mrp.toFixed(2)}</div>
                                ) : null}
                              </td>
                              <td className="px-1.5 py-2 text-right font-mono text-slate-900 border-r border-slate-100">{qty}</td>
                              <td className="px-1.5 py-2 text-right font-mono text-slate-600 border-r border-slate-100">{bon}</td>
                              <td className="px-1.5 py-2 text-right font-mono font-medium text-slate-900 border-r border-slate-100">{ttl}</td>
                              <td className="px-2 py-2 text-right font-mono text-slate-700 border-r border-slate-100">{gross.toFixed(2)}</td>
                              <td className="px-2 py-2 text-right font-mono border-r border-slate-100">
                                {disc > 0 ? (() => {
                                  const dFmt = formatDiscountPctAndValue(disc, gross);
                                  return (
                                    <div className="leading-tight">
                                      <div className="text-[9px] font-semibold text-teal-700">{dFmt.pctLabel}</div>
                                      <div className="text-slate-800">{dFmt.valueLabel}</div>
                                    </div>
                                  );
                                })() : <span className="text-slate-300">—</span>}
                              </td>
                              <td className="px-2 py-2 text-right font-mono text-slate-600 border-r border-slate-100">{lineWht.toFixed(2)}</td>
                              <td className="px-2.5 py-2 text-right font-mono font-bold text-slate-900">{it.lineTotal.toFixed(2)}</td>
                            </tr>
                          );
                        })}
                        {/* Clean Summary Row */}
                        <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                          <td colSpan={2} className="px-2.5 py-2 font-sans text-slate-900 border-r border-slate-200">
                            Total Items: {inspectItems.length}
                          </td>
                          <td colSpan={2} className="px-2 py-2 text-center font-mono text-slate-600 text-[10px] border-r border-slate-200">
                            INV# {inspectInvoice.invoiceNumber}
                          </td>
                          <td className="px-1.5 py-2 text-right font-mono text-slate-900 border-r border-slate-200">{sumQtyAll}</td>
                          <td className="px-1.5 py-2 text-right font-mono text-slate-700 border-r border-slate-200">{sumBonAll}</td>
                          <td className="px-1.5 py-2 text-right font-mono text-slate-900 border-r border-slate-200">{sumQtyAll + sumBonAll}</td>
                          <td className="px-2 py-2 text-right font-mono text-slate-900 border-r border-slate-200">{sumGrossAll.toFixed(2)}</td>
                          <td className="px-2 py-2 text-right font-mono border-r border-slate-200">
                            {sumDiscAll > 0 ? (
                              <div className="leading-tight">
                                <div className="text-[9px] font-semibold text-teal-800">{sumDiscFmtAll.pctLabel}</div>
                                <div className="text-slate-900">{sumDiscFmtAll.valueLabel}</div>
                              </div>
                            ) : '0'}
                          </td>
                          <td className="px-2 py-2 text-right font-mono text-slate-700 border-r border-slate-200">{resolvedWhtAmount.toFixed(2)}</td>
                          <td className="px-2.5 py-2 text-right font-mono text-slate-900">
                            {Math.round(inspectInvoice.subtotal).toLocaleString('en-US')}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Lower Settlement Section: Words & Warranty | Totals Card */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 pt-1 items-start">
                  <div className="sm:col-span-7 space-y-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[9.5px] font-semibold tracking-[0.12em] uppercase text-teal-700 mb-0.5">
                        Amount in Words
                      </div>
                      <div className="text-xs font-semibold text-slate-900 leading-snug">
                        {inspectInvoice.amountInWords || numberToWordsPKR(inspectInvoice.totalAmount)}
                      </div>
                    </div>

                    {inspectInvoice.notes?.trim() && (
                      <div className="text-[11px] text-slate-600 px-1">
                        <span className="font-semibold text-slate-800 uppercase tracking-wide text-[10px]">Remarks: </span>
                        {inspectInvoice.notes.trim()}
                      </div>
                    )}

                    <div className="px-1 space-y-0.5">
                      <div className="text-[11px] font-bold text-slate-900">
                        Warranty: FORM 2A (See Rules 19 and 30)
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Goods sold under standard warranty; please verify batch &amp; expiry upon delivery.
                      </div>
                    </div>
                  </div>

                  {/* Right Financial Summary Card */}
                  <div className="sm:col-span-5 border border-slate-200 rounded-lg overflow-hidden bg-white">
                    <div className="p-3 space-y-1.5 text-[11px] tabular-nums">
                      <div className="flex justify-between text-slate-600">
                        <span>Gross Amount</span>
                        <span className="font-mono font-semibold text-slate-900">{sumGrossAll.toFixed(2)}</span>
                      </div>
                      {sumDiscAll > 0 && (
                        <div className="flex justify-between text-teal-700 font-medium">
                          <span>Discount ({sumDiscFmtAll.pctLabel})</span>
                          <span className="font-mono font-semibold">-{sumDiscFmtAll.valueLabel}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-700 pt-1 border-t border-slate-100">
                        <span>Net Subtotal (TP)</span>
                        <span className="font-mono font-semibold text-slate-900">{inspectInvoice.subtotal.toFixed(2)}</span>
                      </div>
                      {(inspectInvoice.taxAmount || 0) > 0 && (
                        <div className="flex justify-between text-slate-600">
                          <span>Sales Tax</span>
                          <span className="font-mono font-semibold text-slate-900">{(inspectInvoice.taxAmount || 0).toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-slate-600">
                        <span>Advance Tax 236H ({resolvedWhtRate.toFixed(2)}%)</span>
                        <span className="font-mono font-semibold text-slate-900">{resolvedWhtAmount.toFixed(2)}</span>
                      </div>
                    </div>
                    <div className="bg-slate-900 text-white px-3.5 py-2.5 flex items-baseline justify-between gap-2 tabular-nums">
                      <span className="text-[10px] font-semibold tracking-[0.12em] uppercase text-slate-300">
                        Net Payable
                      </span>
                      <span className="font-mono text-base font-bold">
                        {formatMoney(inspectInvoice.totalAmount, currency)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Signature Strip */}
                <div className="grid grid-cols-3 gap-6 sm:gap-10 pt-8 pb-2">
                  {['Prepared By', 'Salesman / Delivery', 'Receiver Stamp & Sign'].map((label) => (
                    <div key={label} className="text-center">
                      <div className="border-t border-slate-400 pt-1.5 text-[10px] font-medium text-slate-600">
                        {label}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Quiet Footer */}
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
                  <span>{brandName} · Computer Generated Invoice</span>
                  <span className="font-mono">INV# {inspectInvoice.invoiceNumber}</span>
                </div>
              </div>
            </div>
            )}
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

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Cash / Credit</label>
                  <select
                    value={custForm.cashOnly ? 'cash' : 'credit'}
                    onChange={(e) => {
                      const isCash = e.target.value === 'cash';
                      setCustForm({
                        ...custForm,
                        cashOnly: isCash,
                        cashOnlyReason: isCash ? custForm.cashOnlyReason : '',
                      });
                    }}
                    className={`w-full px-3 py-2 text-sm font-semibold border rounded-lg bg-white ${
                      custForm.cashOnly
                        ? 'border-emerald-400 text-emerald-900 bg-emerald-50/40'
                        : 'border-slate-300 text-slate-800'
                    }`}
                  >
                    <option value="credit">Credit (Udhaar)</option>
                    <option value="cash">Cash (Direct Cash Book)</option>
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

              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Narcotics License (Required to Buy Narcotics Items)
                  </span>
                  {(() => {
                    const nl = evaluateCustomerNarcoticsLicense({
                      narcoticsLicenseNo: custForm.narcoticsLicenseNo,
                      narcoticsLicenseExpiry: custForm.narcoticsLicenseExpiry,
                      company: custForm.company,
                      name: custForm.name,
                    });
                    if (!custForm.narcoticsLicenseNo && !custForm.narcoticsLicenseExpiry) {
                      return <span className="text-[11px] text-slate-500">Not added (Narcotics sales blocked)</span>;
                    }
                    return (
                      <span
                        className={`text-[11px] font-semibold ${
                          nl.isValid ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {nl.isValid ? `Valid till ${nl.expiryIso}` : nl.statusLabel}
                      </span>
                    );
                  })()}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Narcotics License #</label>
                    <input
                      maxLength={60}
                      value={custForm.narcoticsLicenseNo}
                      onChange={(e) => setCustForm({ ...custForm, narcoticsLicenseNo: e.target.value })}
                      placeholder="e.g. NRC-9B-1024"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Narcotics License Expiry</label>
                    <input
                      maxLength={20}
                      value={custForm.narcoticsLicenseExpiry}
                      onChange={(e) => setCustForm({ ...custForm, narcoticsLicenseExpiry: e.target.value })}
                      placeholder="DD/MM/YYYY or YYYY-MM-DD"
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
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

              {/* Cash Mode Details / Note */}
              <div
                className={`rounded-lg border p-3 space-y-2 ${
                  custForm.cashOnly ? 'bg-emerald-50/70 border-emerald-300' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Lock className={`w-3.5 h-3.5 ${custForm.cashOnly ? 'text-emerald-700' : 'text-slate-400'}`} />
                  {custForm.cashOnly
                    ? 'Direct Cash Party Active — Auto-posts to Cash Book'
                    : 'Credit Party Active — Standard Issued / Paid billing'}
                </div>
                {custForm.cashOnly && (
                  <input
                    type="text"
                    maxLength={200}
                    value={custForm.cashOnlyReason}
                    onChange={(e) => setCustForm({ ...custForm, cashOnlyReason: e.target.value })}
                    placeholder="Optional note (e.g., Counter cash party, bounced cheque, advance only)"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-emerald-300 rounded-lg"
                  />
                )}
                <p className="text-[11px] text-slate-600">
                  {custForm.cashOnly ? (
                    <>
                      Every invoice created for this party will automatically be saved as <strong>Paid (Cash)</strong> and its full total will post directly into the <strong>Cash Book</strong> (credit billing is blocked).
                    </>
                  ) : (
                    <>
                      Change <strong>Cash / Credit</strong> above to <strong>Cash (Direct Cash Book)</strong> if this party should always bill on direct cash into Cash Book.
                    </>
                  )}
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

      {/* Party-wise Custom Rate Contracts Modal (#4) */}
      {showContractsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Tag className="w-4 h-4 text-indigo-700" />
                  <span>Party-wise Custom Rate Contracts</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Auto-applies contracted TP &amp; Discount % on New Invoices (when batch price is not locked).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowContractsModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveContract} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-indigo-50/60 border border-indigo-200 rounded-lg p-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Party / Customer</label>
                <select
                  required
                  value={contractForm.customerId}
                  onChange={(e) => setContractForm({ ...contractForm, customerId: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Select Party --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.custCode ? `${c.custCode}-` : ''}{c.company}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Product</label>
                <select
                  required
                  value={contractForm.productId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    const p = products.find((x) => x.id === pid);
                    setContractForm({
                      ...contractForm,
                      productId: pid,
                      contractTp: p?.unitPrice || 0,
                    });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Select Product --</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Contract TP</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={contractForm.contractTp || ''}
                  onChange={(e) => setContractForm({ ...contractForm, contractTp: Number(e.target.value) || 0 })}
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Disc %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  value={contractForm.contractDiscountPct || ''}
                  onChange={(e) => setContractForm({ ...contractForm, contractDiscountPct: Number(e.target.value) || 0 })}
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                />
              </div>
              <div className="sm:col-span-9">
                <input
                  type="text"
                  maxLength={120}
                  value={contractForm.notes}
                  onChange={(e) => setContractForm({ ...contractForm, notes: e.target.value })}
                  placeholder="Optional contract note (e.g. Q1 tender rate, wholesale agreement)"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                />
              </div>
              <div className="sm:col-span-3 flex justify-end">
                <button
                  type="submit"
                  className="w-full px-3 py-1.5 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg"
                >
                  Save Contract
                </button>
              </div>
            </form>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2 px-3">Party</th>
                    <th className="py-2 px-3">Product</th>
                    <th className="py-2 px-3 text-right">Contract TP</th>
                    <th className="py-2 px-3 text-right">Disc %</th>
                    <th className="py-2 px-3">Updated</th>
                    <th className="py-2 px-3 text-right">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {partyContracts.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-medium text-slate-900">
                        {c.customerCode ? `${c.customerCode}-` : ''}{c.customerName}
                      </td>
                      <td className="py-2 px-3">
                        <div className="text-slate-900">{c.productName}</div>
                        {c.notes && <div className="text-[10px] text-slate-500">{c.notes}</div>}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-indigo-800">
                        {formatMoney(c.contractTp, currency)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {c.contractDiscountPct ? `${c.contractDiscountPct}%` : '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{c.updatedAt}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteContract(c.id)}
                          className="p-1 text-slate-400 hover:text-red-700"
                          aria-label={`Delete contract for ${c.productName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {partyContracts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No custom party rate contracts saved yet. Add one above to auto-apply on invoices.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Combined Picking / Dispatch Load Sheet Modal (#1) */}
      {pickingSheetModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-indigo-700" />
                  <span>Combined Picking / Van Load Sheet</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {pickingSheetModal.invoiceCount} Invoices: {pickingSheetModal.invoiceNumbers.join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportCombinedPickingSheetPdf(settings.companyName || 'AL-HARRAM ENTERPRISES', pickingSheetModal)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Picking PDF</span>
                </button>
                <button type="button" onClick={() => setPickingSheetModal(null)} className="p-1 text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Invoices</div>
                <div className="font-mono font-bold text-lg text-slate-900">{pickingSheetModal.invoiceCount}</div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Unique Items</div>
                <div className="font-mono font-bold text-lg text-slate-900">{pickingSheetModal.totalItems}</div>
              </div>
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg">
                <div className="text-indigo-700">Paid + Bonus</div>
                <div className="font-mono font-bold text-lg text-indigo-900">
                  {pickingSheetModal.totalPaidQty} + {pickingSheetModal.totalBonusQty}
                </div>
              </div>
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
                <div className="text-emerald-700">Total Units to Load</div>
                <div className="font-mono font-bold text-lg text-emerald-900">{pickingSheetModal.totalUnits}</div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2 px-3">S#</th>
                    <th className="py-2 px-3">Product Name</th>
                    <th className="py-2 px-3">Batch &amp; Exp</th>
                    <th className="py-2 px-3 text-right">QTY</th>
                    <th className="py-2 px-3 text-right">BON</th>
                    <th className="py-2 px-3 text-right">TOTAL</th>
                    <th className="py-2 px-3">INV #s</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pickingSheetModal.rows.map((r, i) => (
                    <tr key={r.key} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono">{i + 1}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">{r.productName}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">{r.batchExp}</td>
                      <td className="py-2 px-3 text-right font-mono">{r.totalQty}</td>
                      <td className="py-2 px-3 text-right font-mono text-indigo-700">{r.totalBonus}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">{r.totalUnits}</td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-600">{r.invoiceNumbers.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Holiday / Sunday / Ramzan Due-Date Calendar Modal (#29) */}
      {showHolidayModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[88vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <CalendarOff className="w-4 h-4 text-amber-700" />
                  <span>Holiday &amp; Sunday Due-Date Shift</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically shifts invoice credit due dates to the next working day.
                </p>
              </div>
              <button type="button" onClick={() => setShowHolidayModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={holidayConfig.skipSundays}
                onChange={(e) => handleToggleSkipSundays(e.target.checked)}
                className="rounded border-amber-400"
              />
              <span>Auto-shift due dates falling on Sunday to Monday</span>
            </label>

            <form onSubmit={handleAddHoliday} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={newHolidayDate}
                  onChange={(e) => setNewHolidayDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Label (Eid / Ramzan)</label>
                <input
                  type="text"
                  maxLength={60}
                  required
                  value={newHolidayLabel}
                  onChange={(e) => setNewHolidayLabel(e.target.value)}
                  placeholder="e.g. Eid-ul-Fitr"
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full px-3 py-1.5 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded-lg"
                >
                  Add
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
              {holidayConfig.holidays.map((h) => (
                <div key={h.date} className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50">
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-semibold text-slate-900">{h.date}</span>
                    <span className="text-slate-700">{h.label}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveHoliday(h.date)}
                    className="p-1 text-slate-400 hover:text-red-700"
                    aria-label={`Remove holiday ${h.label}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {holidayConfig.holidays.length === 0 && (
                <div className="py-6 text-center text-xs text-slate-500">No custom holidays added.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
