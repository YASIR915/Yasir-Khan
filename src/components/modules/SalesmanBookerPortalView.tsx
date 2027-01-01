import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShoppingBag,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BookerOrder,
  CurrencyCode,
  Customer,
  DistributionSale,
  PartyLedgerNote,
  PharmaReturn,
  PharmaReturnCondition,
  RecoveryVoucher,
  UserRole,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  buildAreaTotalStatementLines,
  buildPartyStatementLines,
  computePartyPendingActivity,
  computeSalesmanAreaSnapshot,
  parseAreaList,
  type SalesmanPartyBalanceRow,
} from '../../lib/salesmanPortalEngine';
import { getActiveBearerToken, resolveApiUrl } from '../../lib/serverAuthClient';
import { exportRowsToExcel, exportRowsToPdf } from '../../lib/erpExtensionsStore';
import { exportOrdersAsHaramkhtTxt } from '../../lib/bookerTxtExport';
import { BookerMobileKpiStrip } from './BookerMobileKpiStrip';
import {
  buildFieldScopeKey,
  enqueueFieldOutbox,
  flushFieldOutbox,
  formatCachedTime,
  isLikelyOfflineError,
  listFieldOutboxForScope,
  loadCachedSnapshot,
  SALESMAN_PORTAL_CACHE_PREFIX,
  saveCachedSnapshot,
} from '../../lib/offlineFieldCache';

interface SalesmanBookerPortalViewProps {
  role: UserRole;
  actorName: string;
  companyName: string;
  currency: CurrencyCode;
  onReloadWorkspace?: () => Promise<void>;
}

type PortalTab = 'overview' | 'balances' | 'ledger' | 'booking' | 'return' | 'recovery';

interface DirectoryMember {
  key: string;
  name: string;
  code: string;
  areas: string[];
  source: string;
}

interface CatalogItem {
  prodCode: string;
  prodName: string;
  company: string;
  mrp: number;
  tpRate: number;
}

interface FieldRecoveryRow {
  id: string;
  receiptRef: string;
  collectionDate: string;
  salesmanName: string;
  custCode?: string;
  custName: string;
  invoiceNo?: string;
  paymentMethod: 'cash' | 'bank_transfer' | 'cheque';
  referenceNo?: string;
  amount: number;
  remarks?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
}

interface PortalApiPayload {
  activeKey: string;
  assignedAreas: string[];
  availableAreas: string[];
  salesmanDirectory: DirectoryMember[];
  customers: Customer[];
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  bookerOrders: BookerOrder[];
  pharmaReturns: PharmaReturn[];
  fieldRecoveries: FieldRecoveryRow[];
  itemCatalog: CatalogItem[];
}

interface BookingCartLine {
  prodCode: string;
  prodName: string;
  company: string;
  mrp: number;
  tpRate: number;
  qty: number;
}

const CONDITION_LABELS: Record<PharmaReturnCondition, string> = {
  resaleable: 'Resaleable (Fresh)',
  short_expiry: 'Short Expiry',
  expired: 'Expired',
  damaged: 'Damaged / Breakage',
};

export function SalesmanBookerPortalView({
  role,
  actorName,
  companyName,
  currency,
  onReloadWorkspace,
}: SalesmanBookerPortalViewProps) {
  const isAdminOrMgr = role === 'admin' || role === 'manager';
  const today = new Date().toISOString().slice(0, 10);

  const [tab, setTab] = useState<PortalTab>('overview');
  const [selectedSalesmanKey, setSelectedSalesmanKey] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PortalApiPayload | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [isOfflineData, setIsOfflineData] = useState(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Filters
  const [areaFilter, setAreaFilter] = useState<string>('ALL');
  const [partySearch, setPartySearch] = useState('');

  // Ledger state
  const [ledgerMode, setLedgerMode] = useState<'party' | 'total'>('party');
  const [ledgerPartyKey, setLedgerPartyKey] = useState('');
  const [ledgerAreaFilter, setLedgerAreaFilter] = useState<string>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerFrom, setLedgerFrom] = useState('');
  const [ledgerTo, setLedgerTo] = useState('');
  const [showPendingInLedger, setShowPendingInLedger] = useState(true);

  // Area Assignment Modal (Admin/Manager only)
  const [areaModalOpen, setAreaModalOpen] = useState(false);
  const [areaTargetKey, setAreaTargetKey] = useState('');
  const [areaTargetName, setAreaTargetName] = useState('');
  const [areaSelected, setAreaSelected] = useState<string[]>([]);
  const [customAreaInput, setCustomAreaInput] = useState('');
  const [savingAreas, setSavingAreas] = useState(false);

  // Mobile Booking state
  const [bookPartyKey, setBookPartyKey] = useState('');
  const [bookItemQuery, setBookItemQuery] = useState('');
  const [bookCart, setBookCart] = useState<BookingCartLine[]>([]);
  const [bookNotes, setBookNotes] = useState('');
  const [bookBusy, setBookBusy] = useState(false);

  // Mobile Return state
  const [retPartyKey, setRetPartyKey] = useState('');
  const [retInvoiceNo, setRetInvoiceNo] = useState('');
  const [retItemQuery, setRetItemQuery] = useState('');
  const [retSelectedItem, setRetSelectedItem] = useState<CatalogItem | null>(null);
  const [retBatch, setRetBatch] = useState('');
  const [retExpiry, setRetExpiry] = useState('');
  const [retQty, setRetQty] = useState('');
  const [retCondition, setRetCondition] = useState<PharmaReturnCondition>('resaleable');
  const [retRemarks, setRetRemarks] = useState('');
  const [retBusy, setRetBusy] = useState(false);

  // Mobile Recovery state
  const [recPartyKey, setRecPartyKey] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recMethod, setRecMethod] = useState<'cash' | 'bank_transfer' | 'cheque'>('cash');
  const [recInvoiceNo, setRecInvoiceNo] = useState('');
  const [recRefNo, setRecRefNo] = useState('');
  const [recRemarks, setRecRemarks] = useState('');
  const [recBusy, setRecBusy] = useState(false);

  const showToast = useCallback((type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const activeScopeKey = useMemo(
    () =>
      buildFieldScopeKey({
        role,
        actorName,
        salesmanKey: isAdminOrMgr ? selectedSalesmanKey : '',
      }),
    [role, actorName, isAdminOrMgr, selectedSalesmanKey]
  );

  const refreshPendingOfflineCount = useCallback(
    (scopeOverride?: string) => {
      const targetScope = scopeOverride || activeScopeKey;
      const queued = listFieldOutboxForScope(targetScope, [
        'salesman_booking',
        'salesman_return',
        'salesman_recovery',
      ]);
      setPendingOfflineCount(queued.length);
    },
    [activeScopeKey]
  );

  const loadPortalData = useCallback(
    async (salesmanKeyOverride?: string) => {
      const keyToUse = isAdminOrMgr
        ? (salesmanKeyOverride !== undefined ? salesmanKeyOverride : selectedSalesmanKey)
        : '';
      const scopeKey = buildFieldScopeKey({ role, actorName, salesmanKey: keyToUse });
      const cacheKey = `${SALESMAN_PORTAL_CACHE_PREFIX}${scopeKey}`;
      refreshPendingOfflineCount(scopeKey);
      setLoading(true);
      try {
        const token = await getActiveBearerToken();
        const qs = keyToUse ? `?salesmanKey=${encodeURIComponent(keyToUse)}` : '';
        const res = await fetch(resolveApiUrl(`/api/erp/salesman-portal-data${qs}`), {
          headers: { Authorization: `Bearer ${token || ''}` },
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.error || `Failed to load portal data (HTTP ${res.status}).`);
        }
        const payload = (await res.json()) as PortalApiPayload;
        const nowIso = new Date().toISOString();
        setData(payload);
        setCachedAt(nowIso);
        setIsOfflineData(false);
        saveCachedSnapshot(cacheKey, payload, undefined, nowIso);
        // Auto-select first salesman for Admin/Manager if none selected yet
        if (isAdminOrMgr && !keyToUse && payload.salesmanDirectory.length > 0 && !selectedSalesmanKey) {
          setSelectedSalesmanKey('__all__');
        }
      } catch (err) {
        const cached = loadCachedSnapshot<PortalApiPayload>(cacheKey);
        if (cached && isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
          setData(cached.data);
          setCachedAt(cached.cachedAt);
          setIsOfflineData(true);
          showToast('ok', `Offline cache loaded (${formatCachedTime(cached.cachedAt)}).`);
        } else {
          showToast('err', err instanceof Error ? err.message : 'Unable to load portal.');
        }
      } finally {
        setLoading(false);
      }
    },
    [isAdminOrMgr, selectedSalesmanKey, role, actorName, refreshPendingOfflineCount, showToast]
  );

  const syncOfflineFieldEntries = useCallback(
    async (silent = false) => {
      if (syncingOffline) return;
      const queued = listFieldOutboxForScope(activeScopeKey, [
        'salesman_booking',
        'salesman_return',
        'salesman_recovery',
      ]);
      if (queued.length === 0) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!silent) showToast('err', 'Internet connect nahi hai — queued entries safe hain.');
        return;
      }
      setSyncingOffline(true);
      try {
        const token = await getActiveBearerToken();
        const summary = await flushFieldOutbox(
          async (entry) => {
            const endpoint =
              entry.kind === 'salesman_booking'
                ? '/api/erp/salesman-portal-booking'
                : entry.kind === 'salesman_return'
                ? '/api/erp/salesman-portal-return'
                : '/api/erp/field-recoveries';
            const res = await fetch(resolveApiUrl(endpoint), {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token || ''}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(entry.payload),
            });
            if (res.ok) return { status: 'synced' };
            const json = await res.json().catch(() => ({}));
            const msg = typeof json?.error === 'string' ? json.error : `HTTP ${res.status}`;
            if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408 && res.status !== 429) {
              return { status: 'drop', error: msg };
            }
            return { status: 'retry', error: msg };
          },
          {
            scopeKey: activeScopeKey,
            kinds: ['salesman_booking', 'salesman_return', 'salesman_recovery'],
          }
        );
        refreshPendingOfflineCount();
        if (summary.syncedCount > 0) {
          showToast('ok', `${summary.syncedCount} offline field entr${summary.syncedCount === 1 ? 'y' : 'ies'} sync ho gayi!`);
          await loadPortalData();
          if (onReloadWorkspace) void onReloadWorkspace();
        } else if (summary.errors.length > 0 && !silent) {
          showToast('err', summary.errors[0]);
        }
      } finally {
        setSyncingOffline(false);
      }
    },
    [activeScopeKey, syncingOffline, refreshPendingOfflineCount, loadPortalData, onReloadWorkspace, showToast]
  );

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  useEffect(() => {
    refreshPendingOfflineCount();
    const handleOnline = () => {
      void syncOfflineFieldEntries(true);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshPendingOfflineCount, syncOfflineFieldEntries]);

  const snapshot = useMemo(() => {
    if (!data) {
      return computeSalesmanAreaSnapshot({
        assignedAreas: [],
        customers: [],
        distributionSales: [],
        recoveryVouchers: [],
        partyLedgerNotes: [],
      });
    }
    return computeSalesmanAreaSnapshot({
      assignedAreas: data.assignedAreas,
      customers: data.customers,
      distributionSales: data.distributionSales,
      recoveryVouchers: data.recoveryVouchers,
      partyLedgerNotes: data.partyLedgerNotes,
    });
  }, [data]);

  const filteredParties = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    return snapshot.partyBalances.filter((p) => {
      if (areaFilter !== 'ALL' && p.area !== areaFilter) return false;
      if (!q) return true;
      return `${p.custCode} ${p.custName} ${p.area} ${p.address} ${p.phone}`.toLowerCase().includes(q);
    });
  }, [snapshot.partyBalances, areaFilter, partySearch]);

  const selectedLedgerParty = useMemo(
    () =>
      snapshot.partyBalances.find((p) => p.custKey === ledgerPartyKey) ||
      snapshot.partyBalances[0] ||
      null,
    [snapshot.partyBalances, ledgerPartyKey]
  );

  const pendingActivity = useMemo(
    () =>
      computePartyPendingActivity({
        parties: snapshot.partyBalances,
        bookerOrders: data?.bookerOrders,
        fieldRecoveries: data?.fieldRecoveries,
        pharmaReturns: data?.pharmaReturns,
      }),
    [snapshot.partyBalances, data?.bookerOrders, data?.fieldRecoveries, data?.pharmaReturns]
  );

  const recentMobileActivity = useMemo(() => {
    const items: Array<{
      id: string;
      kind: 'Booking' | 'Recovery' | 'Return';
      refNo: string;
      date: string;
      partyName: string;
      detail: string;
      amount: number;
      status: string;
    }> = [];
    for (const o of data?.bookerOrders || []) {
      items.push({
        id: `b_${o.id}`,
        kind: 'Booking',
        refNo: o.orderNumber,
        date: o.orderDate || (typeof o.createdAt === 'string' ? o.createdAt.slice(0, 10) : ''),
        partyName: o.custName,
        detail: `${o.totalPacks} packs`,
        amount: Number(o.totalTpValue) || 0,
        status: o.status,
      });
    }
    for (const f of data?.fieldRecoveries || []) {
      items.push({
        id: `r_${f.id}`,
        kind: 'Recovery',
        refNo: f.receiptRef,
        date: f.collectionDate,
        partyName: f.custName,
        detail: f.paymentMethod.replace(/_/g, ' '),
        amount: Number(f.amount) || 0,
        status: f.status,
      });
    }
    for (const ret of data?.pharmaReturns || []) {
      if (ret.returnType !== 'sales_return') continue;
      items.push({
        id: `s_${ret.id}`,
        kind: 'Return',
        refNo: ret.returnNumber,
        date: ret.returnDate,
        partyName: ret.partyName,
        detail: `${ret.prodName} × ${ret.qty}`,
        amount: Number(ret.totalAmount) || 0,
        status: ret.status,
      });
    }
    return items.sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 12);
  }, [data?.bookerOrders, data?.fieldRecoveries, data?.pharmaReturns]);

  const ledgerLines = useMemo(() => {
    if (!data) return [];
    if (ledgerMode === 'total') {
      return buildAreaTotalStatementLines({
        parties: snapshot.partyBalances,
        distributionSales: data.distributionSales,
        recoveryVouchers: data.recoveryVouchers,
        partyLedgerNotes: data.partyLedgerNotes,
        bookerOrders: data.bookerOrders,
        fieldRecoveries: data.fieldRecoveries,
        pharmaReturns: data.pharmaReturns,
        includePending: showPendingInLedger,
        areaFilter: ledgerAreaFilter,
        searchQuery: ledgerSearch,
        dateFrom: ledgerFrom || undefined,
        dateTo: ledgerTo || undefined,
      });
    }
    if (!selectedLedgerParty) return [];
    return buildPartyStatementLines({
      custCode: selectedLedgerParty.custCode,
      custName: selectedLedgerParty.custName,
      distributionSales: data.distributionSales,
      recoveryVouchers: data.recoveryVouchers,
      partyLedgerNotes: data.partyLedgerNotes,
      bookerOrders: data.bookerOrders,
      fieldRecoveries: data.fieldRecoveries,
      pharmaReturns: data.pharmaReturns,
      includePending: showPendingInLedger,
      dateFrom: ledgerFrom || undefined,
      dateTo: ledgerTo || undefined,
    });
  }, [
    selectedLedgerParty,
    data,
    ledgerMode,
    snapshot.partyBalances,
    showPendingInLedger,
    ledgerAreaFilter,
    ledgerSearch,
    ledgerFrom,
    ledgerTo,
  ]);

  const ledgerSummary = useMemo(() => {
    const postedLines = ledgerLines.filter((l) => !l.isPendingPreview);
    const pendingLines = ledgerLines.filter((l) => l.isPendingPreview);
    const debit = postedLines.reduce((s, l) => s + l.debit, 0);
    const credit = postedLines.reduce((s, l) => s + l.credit, 0);
    const pendingValue = pendingLines.reduce((s, l) => s + (l.previewAmount || 0), 0);
    const closing = postedLines.length > 0 ? postedLines[postedLines.length - 1].runningBalance : 0;
    return { debit, credit, pendingCount: pendingLines.length, pendingValue, closing };
  }, [ledgerLines]);

  const matchingBookItems = useMemo(() => {
    const list = data?.itemCatalog || [];
    const q = bookItemQuery.trim().toLowerCase();
    if (!q) return list.slice(0, 12);
    return list
      .filter((it) => `${it.prodCode} ${it.prodName} ${it.company}`.toLowerCase().includes(q))
      .slice(0, 20);
  }, [data?.itemCatalog, bookItemQuery]);

  const matchingRetItems = useMemo(() => {
    const list = data?.itemCatalog || [];
    const q = retItemQuery.trim().toLowerCase();
    if (!q) return list.slice(0, 10);
    return list
      .filter((it) => `${it.prodCode} ${it.prodName} ${it.company}`.toLowerCase().includes(q))
      .slice(0, 15);
  }, [data?.itemCatalog, retItemQuery]);

  const jumpToPartyAction = (party: SalesmanPartyBalanceRow, nextTab: PortalTab) => {
    if (nextTab === 'ledger') {
      setLedgerMode('party');
      setLedgerPartyKey(party.custKey);
    }
    if (nextTab === 'booking') setBookPartyKey(party.custKey);
    if (nextTab === 'return') setRetPartyKey(party.custKey);
    if (nextTab === 'recovery') setRecPartyKey(party.custKey);
    setTab(nextTab);
  };

  const openAreaAssignModal = (member?: DirectoryMember) => {
    const key = member?.key || (selectedSalesmanKey && selectedSalesmanKey !== '__all__' ? selectedSalesmanKey : '');
    const found = member || data?.salesmanDirectory.find((m) => m.key === key);
    setAreaTargetKey(found?.key || key || '');
    setAreaTargetName(found?.name || '');
    setAreaSelected(found?.areas ? [...found.areas] : [...(data?.assignedAreas || [])]);
    setCustomAreaInput('');
    setAreaModalOpen(true);
  };

  const toggleAreaChip = (area: string) => {
    setAreaSelected((prev) =>
      prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area]
    );
  };

  const addCustomAreas = () => {
    const parsed = parseAreaList(customAreaInput);
    if (parsed.length === 0) return;
    setAreaSelected((prev) => Array.from(new Set([...prev, ...parsed])));
    setCustomAreaInput('');
  };

  const handleSaveAreas = async () => {
    const key = areaTargetKey.trim() || areaTargetName.trim();
    if (!key) {
      showToast('err', 'Salesman select karein ya naam likhein.');
      return;
    }
    const finalAreas = Array.from(new Set([...areaSelected, ...parseAreaList(customAreaInput)]));
    setSavingAreas(true);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl('/api/erp/salesman-portal-areas'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ salesmanKey: key, areas: finalAreas }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Could not save areas.');
      setAreaModalOpen(false);
      setCustomAreaInput('');
      showToast('ok', `Areas updated: ${finalAreas.join(', ') || 'None'}`);
      setSelectedSalesmanKey(json.salesmanKey || key);
      await loadPortalData(json.salesmanKey || key);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to save area assignments.');
    } finally {
      setSavingAreas(false);
    }
  };

  // --- Mobile Booking ---
  const addItemToCart = (item: CatalogItem) => {
    setBookCart((prev) => {
      const idx = prev.findIndex((x) => x.prodCode === item.prodCode);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], qty: copy[idx].qty + 1 };
        return copy;
      }
      return [...prev, { ...item, qty: 1 }];
    });
  };

  const bookCartTotals = useMemo(() => {
    const packs = bookCart.reduce((s, l) => s + (Number(l.qty) || 0), 0);
    const tpTotal = bookCart.reduce((s, l) => s + (Number(l.qty) || 0) * l.tpRate, 0);
    return { packs, tpTotal };
  }, [bookCart]);

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    const party = snapshot.partyBalances.find((p) => p.custKey === bookPartyKey);
    if (!party) {
      showToast('err', 'Apne assigned area ki party select karein.');
      return;
    }
    if (bookCart.length === 0) {
      showToast('err', 'Kam az kam 1 item add karein.');
      return;
    }
    const payload = {
      custCode: party.custCode,
      custName: party.custName,
      partyAddress: party.address || party.area,
      orderDate: today,
      notes: bookNotes.trim(),
      items: bookCart,
    };
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!isOnline) {
      enqueueFieldOutbox({
        clientRef: `bk_${Date.now()}_${party.custCode || 'p'}`,
        kind: 'salesman_booking',
        scopeKey: activeScopeKey,
        label: `Booking ${party.custName}`,
        payload,
      });
      refreshPendingOfflineCount();
      setBookCart([]);
      setBookNotes('');
      setBookItemQuery('');
      showToast('ok', 'Booking offline queue mein save ho gayi — internet aane par auto-sync hogi.');
      return;
    }
    setBookBusy(true);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl('/api/erp/salesman-portal-booking'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Booking submit nahi hui.');
      setBookCart([]);
      setBookNotes('');
      setBookItemQuery('');
      showToast('ok', `Order ${json?.record?.orderNumber || ''} bhej diya gaya — Computer Operator approve/invoice karenge.`);
      await loadPortalData();
      if (onReloadWorkspace) void onReloadWorkspace();
    } catch (err) {
      if (isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        enqueueFieldOutbox({
          clientRef: `bk_${Date.now()}_${party.custCode || 'p'}`,
          kind: 'salesman_booking',
          scopeKey: activeScopeKey,
          label: `Booking ${party.custName}`,
          payload,
        });
        refreshPendingOfflineCount();
        setBookCart([]);
        setBookNotes('');
        setBookItemQuery('');
        showToast('ok', 'Network down — Booking offline queue mein save ho gayi, auto-sync hogi.');
      } else {
        showToast('err', err instanceof Error ? err.message : 'Booking error.');
      }
    } finally {
      setBookBusy(false);
    }
  };

  // --- Mobile Return ---
  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    const party = snapshot.partyBalances.find((p) => p.custKey === retPartyKey);
    if (!party) {
      showToast('err', 'Apne assigned area ki party select karein.');
      return;
    }
    const qtyNum = Number(retQty) || 0;
    if (!retSelectedItem || qtyNum <= 0) {
      showToast('err', 'Item aur return quantity (> 0) select karein.');
      return;
    }
    const payload = {
      partyCode: party.custCode,
      partyName: party.custName,
      partyAddress: party.address || party.area,
      prodCode: retSelectedItem.prodCode,
      prodName: retSelectedItem.prodName,
      company: retSelectedItem.company,
      batchCode: retBatch.trim(),
      expiryDate: retExpiry.trim(),
      qty: qtyNum,
      rate: retSelectedItem.tpRate,
      condition: retCondition,
      refNo: retInvoiceNo.trim(),
      remarks: retRemarks.trim(),
      returnDate: today,
    };
    const clearReturnForm = () => {
      setRetSelectedItem(null);
      setRetItemQuery('');
      setRetBatch('');
      setRetExpiry('');
      setRetQty('');
      setRetInvoiceNo('');
      setRetRemarks('');
    };
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!isOnline) {
      enqueueFieldOutbox({
        clientRef: `ret_${Date.now()}_${party.custCode || 'p'}`,
        kind: 'salesman_return',
        scopeKey: activeScopeKey,
        label: `Return ${party.custName}`,
        payload,
      });
      refreshPendingOfflineCount();
      clearReturnForm();
      showToast('ok', 'Return request offline queue mein save ho gayi — internet aane par auto-sync hogi.');
      return;
    }
    setRetBusy(true);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl('/api/erp/salesman-portal-return'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Return request submit nahi hui.');
      clearReturnForm();
      showToast('ok', `Return ${json?.record?.returnNumber || ''} PENDING bhej di gayi hai.`);
      await loadPortalData();
      if (onReloadWorkspace) void onReloadWorkspace();
    } catch (err) {
      if (isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        enqueueFieldOutbox({
          clientRef: `ret_${Date.now()}_${party.custCode || 'p'}`,
          kind: 'salesman_return',
          scopeKey: activeScopeKey,
          label: `Return ${party.custName}`,
          payload,
        });
        refreshPendingOfflineCount();
        clearReturnForm();
        showToast('ok', 'Network down — Return request offline queue mein save ho gayi.');
      } else {
        showToast('err', err instanceof Error ? err.message : 'Return error.');
      }
    } finally {
      setRetBusy(false);
    }
  };

  // --- Mobile Recovery ---
  const handleSubmitRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    const party = snapshot.partyBalances.find((p) => p.custKey === recPartyKey);
    if (!party) {
      showToast('err', 'Apne assigned area ki party select karein.');
      return;
    }
    const amt = Math.round((Number(recAmount) || 0) * 100) / 100;
    if (amt <= 0) {
      showToast('err', 'Recovery amount 0 se zyada likhein.');
      return;
    }
    const payload = {
      collectionDate: today,
      custCode: party.custCode,
      custName: party.custName,
      area: party.area,
      invoiceNo: recInvoiceNo.trim() || undefined,
      paymentMethod: recMethod,
      referenceNo: recRefNo.trim() || undefined,
      amount: amt,
      remarks: recRemarks.trim() || `Area: ${party.area}`,
    };
    const clearRecoveryForm = () => {
      setRecAmount('');
      setRecInvoiceNo('');
      setRecRefNo('');
      setRecRemarks('');
    };
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!isOnline) {
      enqueueFieldOutbox({
        clientRef: `rec_${Date.now()}_${party.custCode || 'p'}`,
        kind: 'salesman_recovery',
        scopeKey: activeScopeKey,
        label: `Recovery ${party.custName}`,
        payload,
      });
      refreshPendingOfflineCount();
      clearRecoveryForm();
      showToast('ok', 'Recovery offline queue mein save ho gayi — internet aane par auto-sync hogi.');
      return;
    }
    setRecBusy(true);
    try {
      const token = await getActiveBearerToken();
      const res = await fetch(resolveApiUrl('/api/erp/field-recoveries'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token || ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Recovery submit nahi hui.');
      clearRecoveryForm();
      showToast('ok', `Recovery ${json?.record?.receiptRef || ''} PENDING bhej di gayi — Computer Operator approve karenge.`);
      await loadPortalData();
    } catch (err) {
      if (isLikelyOfflineError(err, typeof navigator !== 'undefined' ? navigator.onLine : true)) {
        enqueueFieldOutbox({
          clientRef: `rec_${Date.now()}_${party.custCode || 'p'}`,
          kind: 'salesman_recovery',
          scopeKey: activeScopeKey,
          label: `Recovery ${party.custName}`,
          payload,
        });
        refreshPendingOfflineCount();
        clearRecoveryForm();
        showToast('ok', 'Network down — Recovery offline queue mein save ho gayi.');
      } else {
        showToast('err', err instanceof Error ? err.message : 'Recovery error.');
      }
    } finally {
      setRecBusy(false);
    }
  };

  const handleExportBalancesExcel = () => {
    const headers = [
      'Area',
      'Code',
      'Party Name',
      `Sales (${snapshot.currentMonthKey})`,
      `Sales (${snapshot.lastMonthKey})`,
      `Recovery (${snapshot.currentMonthKey})`,
      `Recovery (${snapshot.lastMonthKey})`,
      'Net Balance',
      'Phone',
    ];
    const rows = filteredParties.map((p) => [
      p.area,
      p.custCode,
      p.custName,
      p.thisMonthSales,
      p.lastMonthSales,
      p.thisMonthRecovery,
      p.lastMonthRecovery,
      p.outstandingBalance,
      p.phone,
    ]);
    exportRowsToExcel(`Salesman_Party_Balances_${today}.xlsx`, 'Party Balances', headers, rows);
  };

  const handleExportLedgerPdf = () => {
    if (ledgerMode === 'total') {
      const headers = ['Date', 'Party', 'Area', 'Ref No', 'Description', 'Debit', 'Credit', 'Balance'];
      const rows = ledgerLines.map((l) => [
        l.date,
        l.partyName || '',
        l.area || '',
        l.refNo,
        l.isPendingPreview ? `[${l.statusLabel}] ${l.description} (${formatMoney(l.previewAmount || 0, currency)})` : l.description,
        l.debit > 0 ? l.debit.toLocaleString('en-US') : '',
        l.credit > 0 ? l.credit.toLocaleString('en-US') : '',
        l.isPendingPreview ? '(Pending)' : l.runningBalance.toLocaleString('en-US'),
      ]);
      exportRowsToPdf(
        `Total_Area_Ledger_${today}.pdf`,
        `${companyName} — Total Area Ledger`,
        `${activeMemberLabel} · Scope: ${ledgerAreaFilter === 'ALL' ? 'All Assigned Areas' : ledgerAreaFilter} · Closing: ${formatMoney(ledgerSummary.closing, currency)}`,
        headers,
        rows
      );
      return;
    }
    if (!selectedLedgerParty) return;
    const headers = ['Date', 'Ref No', 'Description', 'Debit', 'Credit', 'Balance'];
    const rows = ledgerLines.map((l) => [
      l.date,
      l.refNo,
      l.isPendingPreview ? `[${l.statusLabel}] ${l.description} (${formatMoney(l.previewAmount || 0, currency)})` : l.description,
      l.debit > 0 ? l.debit.toLocaleString('en-US') : '',
      l.credit > 0 ? l.credit.toLocaleString('en-US') : '',
      l.isPendingPreview ? '(Pending)' : l.runningBalance.toLocaleString('en-US'),
    ]);
    exportRowsToPdf(
      `Ledger_${selectedLedgerParty.custName.replace(/[^a-zA-Z0-9]+/g, '_')}_${today}.pdf`,
      `${companyName} — Party Ledger`,
      `${selectedLedgerParty.custName} (${selectedLedgerParty.area}) · Closing: ${formatMoney(ledgerSummary.closing, currency)}`,
      headers,
      rows
    );
  };

  const handleExportTotalLedgerExcel = () => {
    const headers = ['Date', 'Party', 'Code', 'Area', 'Ref No', 'Type', 'Description', 'Debit', 'Credit', 'Pending Value', 'Balance'];
    const rows = ledgerLines.map((l) => [
      l.date,
      l.partyName || selectedLedgerParty?.custName || '',
      l.partyCode || selectedLedgerParty?.custCode || '',
      l.area || selectedLedgerParty?.area || '',
      l.refNo,
      l.statusLabel || l.type,
      l.description,
      l.debit,
      l.credit,
      l.isPendingPreview ? l.previewAmount || 0 : 0,
      l.isPendingPreview ? '' : l.runningBalance,
    ]);
    const label = ledgerMode === 'total' ? 'Total_Area_Ledger' : `Party_Ledger_${(selectedLedgerParty?.custName || 'party').replace(/[^a-zA-Z0-9]+/g, '_')}`;
    exportRowsToExcel(`${label}_${today}.xlsx`, 'Ledger', headers, rows);
  };

  const activeMemberLabel = useMemo(() => {
    if (!isAdminOrMgr) return actorName;
    if (!selectedSalesmanKey || selectedSalesmanKey === '__all__') return 'All Salesmen / Areas';
    return data?.salesmanDirectory.find((m) => m.key === selectedSalesmanKey)?.name || selectedSalesmanKey;
  }, [isAdminOrMgr, actorName, selectedSalesmanKey, data?.salesmanDirectory]);

  const noAreasAssigned = !loading && data && data.assignedAreas.length === 0;

  return (
    <div className="space-y-4 pb-12">
      {toast && (
        <div
          className={`fixed top-4 right-4 z-[90] flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs font-semibold shadow-lg ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <AlertCircle className="h-4 w-4 text-rose-600" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Top Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">
                Booker / Salesman Portal
              </h2>
              <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                {activeMemberLabel}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-500">
                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                Selected Areas:
              </span>
              {(data?.assignedAreas || []).length > 0 ? (
                data!.assignedAreas.slice(0, 10).map((a) => (
                  <span
                    key={a}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-700"
                  >
                    {a}
                  </span>
                ))
              ) : (
                <span className="text-amber-700 font-medium">
                  No areas assigned yet
                </span>
              )}
              {(data?.assignedAreas?.length || 0) > 10 && (
                <span className="text-slate-500">+{data!.assignedAreas.length - 10} more</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdminOrMgr && (
              <>
                <select
                  value={selectedSalesmanKey}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    setSelectedSalesmanKey(nextKey);
                    setAreaFilter('ALL');
                    setLedgerPartyKey('');
                    void loadPortalData(nextKey);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
                >
                  <option value="__all__">All Salesmen / All Areas</option>
                  {(data?.salesmanDirectory || []).map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.name} {m.areas.length > 0 ? `(${m.areas.join(', ')})` : '(No area set)'}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => openAreaAssignModal()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Assign Areas
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void loadPortalData()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {!isAdminOrMgr && (
          <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] font-medium text-blue-900">
            Booker Rule: Mobile se sirf apne assigned area ki <strong>Booking</strong>, <strong>Cash Recovery</strong>, aur <strong>Sales Return</strong> request bhejein. Approval, bonus, invoice, aur final ledger posting <strong>Computer Operator</strong> karenge.
          </div>
        )}

        {(isOfflineData || pendingOfflineCount > 0) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-950">
            <div>
              {isOfflineData ? (
                <span>
                  Offline Cache Active — Last synced <strong>{formatCachedTime(cachedAt)}</strong>.
                </span>
              ) : (
                <span>Internet wapas aa gaya hai.</span>
              )}
              {pendingOfflineCount > 0 && (
                <span className="ml-1.5 font-semibold">
                  ({pendingOfflineCount} pending offline entr{pendingOfflineCount === 1 ? 'y' : 'ies'} ready to sync)
                </span>
              )}
            </div>
            {pendingOfflineCount > 0 && (
              <button
                type="button"
                disabled={syncingOffline}
                onClick={() => void syncOfflineFieldEntries(false)}
                className="rounded-md bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {syncingOffline ? 'Syncing...' : 'Sync Now'}
              </button>
            )}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="mt-4 flex gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { id: 'overview', label: 'Area Sales', icon: TrendingUp },
              { id: 'balances', label: `Party Sales & Bal (${snapshot.partyBalances.length})`, icon: Wallet },
              { id: 'ledger', label: 'Party / Total Ledger', icon: BookOpen },
              { id: 'booking', label: `Mobile Booking (${pendingActivity.totals.bookingPendingCount})`, icon: ShoppingBag },
              { id: 'return', label: `Mobile Return (${pendingActivity.totals.returnPendingCount})`, icon: RotateCcw },
              { id: 'recovery', label: `Cash Recovery (${pendingActivity.totals.recoveryPendingCount})`, icon: ArrowDownLeft },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                tab === id
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Empty area warning */}
      {noAreasAssigned && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-center">
          <MapPin className="mx-auto h-8 w-8 text-amber-500" />
          <p className="mt-2 text-sm font-semibold text-amber-900">
            Is salesman ke liye abhi koi area select nahi kiya gaya
          </p>
          <p className="mt-1 text-xs text-amber-800">
            {isAdminOrMgr
              ? '"Assign Areas" par click kar ke areas set karein (maslan Jahangir → THALL, HANGU | Ateeq → GUMBAT, DOABA).'
              : 'Admin se rabta karein taake aap ke areas (maslan THALL, HANGU) assign kar diye jayein.'}
          </p>
          {isAdminOrMgr && (
            <button
              type="button"
              onClick={() => openAreaAssignModal()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Assign Areas Now
            </button>
          )}
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-4">
          <BookerMobileKpiStrip
            snapshot={snapshot}
            distributionSales={data?.distributionSales || []}
            recoveryVouchers={data?.recoveryVouchers || []}
            pharmaReturns={data?.pharmaReturns || []}
            pendingFieldRecoveryAmount={(data?.fieldRecoveries || [])
              .filter((r) => r.status === 'pending')
              .reduce((sum, r) => sum + (Number(r.amount) || 0), 0)}
            currency={currency}
            title="Booker Dashboard (Sales, Recovery, Debit & Return %)"
            onTapRecovery={() => setTab('recovery')}
            onTapMarketDebit={() => setTab('balances')}
            onTapReturns={() => setTab('return')}
          />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>This Month Sales</span>
                <TrendingUp className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-2 text-lg font-bold tabular-nums text-slate-900">
                {formatMoney(snapshot.summary.thisMonthSales, currency)}
              </p>
              <p className="mt-1 text-[10.5px] text-slate-500">{snapshot.currentMonthKey}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>Last Month Sales</span>
                <TrendingDown className="h-4 w-4 text-slate-400" />
              </div>
              <p className="mt-2 text-lg font-bold tabular-nums text-slate-800">
                {formatMoney(snapshot.summary.lastMonthSales, currency)}
              </p>
              <p
                className={`mt-1 text-[10.5px] font-semibold ${
                  snapshot.summary.salesChangePct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {snapshot.summary.salesChangePct >= 0 ? '+' : ''}
                {snapshot.summary.salesChangePct}% vs last mo
              </p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-medium text-blue-800">
                <span>This Month Recovery</span>
                <ArrowDownLeft className="h-4 w-4 text-blue-600" />
              </div>
              <p className="mt-2 text-lg font-bold tabular-nums text-blue-950">
                {formatMoney(snapshot.summary.thisMonthRecovery, currency)}
              </p>
              <p className="mt-1 text-[10.5px] text-blue-700">{snapshot.currentMonthKey}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>Last Month Recovery</span>
                <ArrowUpRight className="h-4 w-4 text-slate-400" />
              </div>
              <p className="mt-2 text-lg font-bold tabular-nums text-slate-800">
                {formatMoney(snapshot.summary.lastMonthRecovery, currency)}
              </p>
              <p
                className={`mt-1 text-[10.5px] font-semibold ${
                  snapshot.summary.recoveryChangePct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {snapshot.summary.recoveryChangePct >= 0 ? '+' : ''}
                {snapshot.summary.recoveryChangePct}% vs last mo
              </p>
            </div>
            <div className="col-span-2 rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm lg:col-span-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-amber-800">
                <span>Total Area Balance</span>
                <Wallet className="h-4 w-4 text-amber-600" />
              </div>
              <p className="mt-2 text-lg font-bold tabular-nums text-amber-950">
                {formatMoney(snapshot.summary.totalOutstandingBalance, currency)}
              </p>
              <p className="mt-1 text-[10.5px] text-amber-700">
                {snapshot.summary.partyCount} parties · {snapshot.summary.areaCount} areas
              </p>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => setTab('booking')}
              className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-sm hover:border-slate-400"
            >
              <div className="rounded-lg bg-slate-900 p-2 text-white">
                <ShoppingBag className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-900">Mobile Booking</div>
                <div className="text-[10.5px] text-slate-500">
                  {(data?.bookerOrders || []).filter((o) => o.status === 'submitted').length} pending
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setTab('return')}
              className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-sm hover:border-slate-400"
            >
              <div className="rounded-lg bg-amber-600 p-2 text-white">
                <RotateCcw className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-900">Mobile Return</div>
                <div className="text-[10.5px] text-slate-500">
                  {(data?.pharmaReturns || []).filter((r) => r.status === 'pending').length} pending
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setTab('recovery')}
              className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-sm hover:border-slate-400"
            >
              <div className="rounded-lg bg-emerald-600 p-2 text-white">
                <ArrowDownLeft className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-900">Cash Recovery</div>
                <div className="text-[10.5px] text-slate-500">
                  {(data?.fieldRecoveries || []).filter((f) => f.status === 'pending').length} pending
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setTab('balances')}
              className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-sm hover:border-slate-400"
            >
              <div className="rounded-lg bg-blue-600 p-2 text-white">
                <ClipboardList className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-900">Party Balances</div>
                <div className="text-[10.5px] text-slate-500">
                  {snapshot.partyBalances.length} area parties
                </div>
              </div>
            </button>
          </div>

          {/* Area-Wise Breakdown */}
          {snapshot.areaBreakdown.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Area-Wise Summary ({snapshot.assignedAreas.length} Assigned Areas)
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setLedgerMode('total');
                    setLedgerAreaFilter('ALL');
                    setTab('ledger');
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <BookOpen className="h-3 w-3" />
                  Open Total Ledger
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Area</th>
                      <th className="px-4 py-2.5 text-right">Parties</th>
                      <th className="px-4 py-2.5 text-right">This Month Sales</th>
                      <th className="px-4 py-2.5 text-right">Last Month Sales</th>
                      <th className="px-4 py-2.5 text-right">This Month Recovery</th>
                      <th className="px-4 py-2.5 text-right">Last Month Recovery</th>
                      <th className="px-4 py-2.5 text-center">Pending Mobile</th>
                      <th className="px-4 py-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {snapshot.areaBreakdown.map((row) => {
                      const pend = pendingActivity.byArea.get(row.area);
                      return (
                        <tr key={row.area} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-semibold text-slate-900">
                            <button
                              type="button"
                              onClick={() => {
                                setAreaFilter(row.area);
                                setTab('balances');
                              }}
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                            >
                              <MapPin className="h-3.5 w-3.5" />
                              {row.area}
                            </button>
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">{row.partyCount}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums font-medium text-slate-900">
                            {formatMoney(row.thisMonthSales, currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                            {formatMoney(row.lastMonthSales, currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums font-medium text-emerald-700">
                            {formatMoney(row.thisMonthRecovery, currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                            {formatMoney(row.lastMonthRecovery, currency)}
                          </td>
                          <td className="px-4 py-2.5 text-center whitespace-nowrap">
                            {pend && (pend.bookingPendingCount > 0 || pend.recoveryPendingCount > 0 || pend.returnPendingCount > 0) ? (
                              <div className="inline-flex flex-wrap items-center justify-center gap-1 text-[10px] font-semibold">
                                {pend.bookingPendingCount > 0 && (
                                  <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-blue-800">
                                    B:{pend.bookingPendingCount}
                                  </span>
                                )}
                                {pend.recoveryPendingCount > 0 && (
                                  <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-emerald-800">
                                    R:{pend.recoveryPendingCount}
                                  </span>
                                )}
                                {pend.returnPendingCount > 0 && (
                                  <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-amber-800">
                                    SR:{pend.returnPendingCount}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10.5px] text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums font-bold text-amber-800">
                            {formatMoney(row.outstandingBalance, currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Combined Pending / Recent Mobile Activity */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Recent Bookings, Cash Recoveries &amp; Sales Returns
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold">
                <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800">
                  Bookings Pending: {pendingActivity.totals.bookingPendingCount}
                </span>
                <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
                  Recoveries Pending: {pendingActivity.totals.recoveryPendingCount}
                </span>
                <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
                  Returns Pending: {pendingActivity.totals.returnPendingCount}
                </span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Date</th>
                    <th className="px-4 py-2">Type</th>
                    <th className="px-4 py-2">Ref #</th>
                    <th className="px-4 py-2">Party</th>
                    <th className="px-4 py-2">Details</th>
                    <th className="px-4 py-2 text-right">Amount</th>
                    <th className="px-4 py-2 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentMobileActivity.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                        Abhi koi mobile booking, recovery ya return request nahi hai.
                      </td>
                    </tr>
                  ) : (
                    recentMobileActivity.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono whitespace-nowrap">{item.date}</td>
                        <td className="px-4 py-2 font-semibold text-slate-800 whitespace-nowrap">{item.kind}</td>
                        <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{item.refNo}</td>
                        <td className="px-4 py-2 font-medium text-slate-900">{item.partyName}</td>
                        <td className="px-4 py-2 text-slate-600">{item.detail}</td>
                        <td className="px-4 py-2 text-right tabular-nums font-semibold">
                          {formatMoney(item.amount, currency)}
                        </td>
                        <td className="px-4 py-2 text-center whitespace-nowrap">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              item.status === 'approved' || item.status === 'converted' || item.status === 'settled'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : item.status === 'rejected' || item.status === 'cancelled'
                                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                                  : 'border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                          >
                            {item.status === 'submitted' || item.status === 'pending'
                              ? 'Pending Approval'
                              : item.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PARTY-WISE BALANCES */}
      {tab === 'balances' && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={partySearch}
                onChange={(e) => setPartySearch(e.target.value)}
                placeholder="Search party name, code, phone..."
                className="w-full rounded-lg border border-slate-200 py-2 pr-3 pl-9 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="ALL">All My Areas</option>
                {snapshot.assignedAreas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleExportBalancesExcel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Excel
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5">Party & Area</th>
                  <th className="px-3.5 py-2.5 text-right">This Mo Sales</th>
                  <th className="px-3.5 py-2.5 text-right">Last Mo Sales</th>
                  <th className="px-3.5 py-2.5 text-right">This Mo Recovery</th>
                  <th className="px-3.5 py-2.5 text-right">Last Mo Recovery</th>
                  <th className="px-3.5 py-2.5 text-right">Net Balance</th>
                  <th className="px-3.5 py-2.5 text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredParties.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      Is filter mein koi party nahi mili.
                    </td>
                  </tr>
                ) : (
                  filteredParties.map((p) => {
                    const pend = pendingActivity.byPartyKey.get(p.custKey);
                    return (
                    <tr key={p.custKey} className="hover:bg-slate-50">
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-slate-900">{p.custName}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-500">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                            {p.area}
                          </span>
                          {p.custCode && <span className="font-mono">{p.custCode}</span>}
                          {p.phone && <span>· {p.phone}</span>}
                        </div>
                        {pend && (pend.bookingCount > 0 || pend.recoveryCount > 0 || pend.returnCount > 0) && (
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-semibold">
                            {pend.bookingPendingCount > 0 && (
                              <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-blue-800">
                                Pending Booking: {pend.bookingPendingCount} ({formatMoney(pend.bookingTotalValue, currency)})
                              </span>
                            )}
                            {pend.recoveryPendingCount > 0 && (
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-emerald-800">
                                Pending Rec: {pend.recoveryPendingCount} ({formatMoney(pend.recoveryPendingAmount, currency)})
                              </span>
                            )}
                            {pend.returnPendingCount > 0 && (
                              <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-amber-800">
                                Pending Ret: {pend.returnPendingCount} ({formatMoney(pend.returnPendingAmount, currency)})
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums font-medium">
                        {formatMoney(p.thisMonthSales, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-600">
                        {formatMoney(p.lastMonthSales, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-emerald-700 font-medium">
                        {formatMoney(p.thisMonthRecovery, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-600">
                        {formatMoney(p.lastMonthRecovery, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums font-bold text-amber-900">
                        {formatMoney(p.outstandingBalance, currency)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            onClick={() => jumpToPartyAction(p, 'ledger')}
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            Ledger
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToPartyAction(p, 'booking')}
                            className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[10.5px] font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            Book
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToPartyAction(p, 'return')}
                            className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10.5px] font-semibold text-amber-800 hover:bg-amber-100"
                          >
                            Return
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToPartyAction(p, 'recovery')}
                            className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10.5px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            Recover
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PARTY LEDGER & TOTAL LEDGER (ALL ASSIGNED AREAS) */}
      {tab === 'ledger' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setLedgerMode('party')}
                  className={`rounded-md px-3 py-1.5 transition ${
                    ledgerMode === 'party' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  Party Ledger
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerMode('total')}
                  className={`rounded-md px-3 py-1.5 transition ${
                    ledgerMode === 'total' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  Total Ledger (All Areas)
                </button>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={showPendingInLedger}
                  onChange={(e) => setShowPendingInLedger(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Show Pending Booking / Recovery / Return Requests</span>
              </label>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              {ledgerMode === 'party' ? (
                <div className="flex-1">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Select Party (Assigned Areas Only)
                  </label>
                  <select
                    value={selectedLedgerParty?.custKey || ''}
                    onChange={(e) => setLedgerPartyKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
                  >
                    {snapshot.partyBalances.map((p) => (
                      <option key={p.custKey} value={p.custKey}>
                        {p.custName} — {p.area} (Bal: {formatMoney(p.outstandingBalance, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="sm:w-44">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Area Filter</label>
                    <select
                      value={ledgerAreaFilter}
                      onChange={(e) => setLedgerAreaFilter(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      <option value="ALL">All Assigned Areas</option>
                      {snapshot.assignedAreas.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Search Ledger</label>
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder="Party, area, invoice #, SRN #..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">From</label>
                <input
                  type="date"
                  value={ledgerFrom}
                  onChange={(e) => setLedgerFrom(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">To</label>
                <input
                  type="date"
                  value={ledgerTo}
                  onChange={(e) => setLedgerTo(e.target.value)}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportTotalLedgerExcel}
                  disabled={ledgerLines.length === 0}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={handleExportLedgerPdf}
                  disabled={(ledgerMode === 'party' && !selectedLedgerParty) || ledgerLines.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="text-[11px] text-slate-500">Total Debit (Sales)</div>
              <div className="mt-1 text-base font-bold tabular-nums text-slate-900">
                {formatMoney(ledgerSummary.debit, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-sm">
              <div className="text-[11px] text-emerald-700">Total Credit (Posted Rec/Ret)</div>
              <div className="mt-1 text-base font-bold tabular-nums text-emerald-900">
                {formatMoney(ledgerSummary.credit, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 shadow-sm">
              <div className="text-[11px] text-blue-800">Pending Requests ({ledgerSummary.pendingCount})</div>
              <div className="mt-1 text-base font-bold tabular-nums text-blue-950">
                {formatMoney(ledgerSummary.pendingValue, currency)}
              </div>
              <div className="text-[10px] text-blue-700">Approval ke baad balance mein shamil</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 shadow-sm">
              <div className="text-[11px] text-amber-800">Official Closing Balance</div>
              <div className="mt-1 text-base font-bold tabular-nums text-amber-950">
                {formatMoney(ledgerSummary.closing, currency)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  {ledgerMode === 'total' && <th className="px-4 py-2.5">Party / Area</th>}
                  <th className="px-4 py-2.5">Ref No</th>
                  <th className="px-4 py-2.5">Details</th>
                  <th className="px-4 py-2.5 text-right">Debit</th>
                  <th className="px-4 py-2.5 text-right">Credit</th>
                  <th className="px-4 py-2.5 text-right">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledgerLines.length === 0 ? (
                  <tr>
                    <td colSpan={ledgerMode === 'total' ? 7 : 6} className="px-4 py-10 text-center text-slate-500">
                      Is filter / dates mein koi transaction nahi mili.
                    </td>
                  </tr>
                ) : (
                  ledgerLines.map((l) => (
                    <tr
                      key={l.id}
                      className={l.isPendingPreview ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50'}
                    >
                      <td className="px-4 py-2.5 font-mono whitespace-nowrap">{l.date}</td>
                      {ledgerMode === 'total' && (
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{l.partyName || '—'}</div>
                          {l.area && <div className="text-[10px] text-slate-500">{l.area}</div>}
                        </td>
                      )}
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">{l.refNo}</td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {l.isPendingPreview && l.statusLabel && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                l.type === 'pending_booking'
                                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                                  : l.type === 'pending_recovery'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-900'
                              }`}
                            >
                              {l.statusLabel}
                            </span>
                          )}
                          <span>{l.description}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-900">
                        {l.isPendingPreview ? (
                          <span className="text-[11px] font-medium text-blue-700">
                            {l.type === 'pending_booking' ? `(${formatMoney(l.previewAmount || 0, currency)})` : '—'}
                          </span>
                        ) : l.debit > 0 ? (
                          formatMoney(l.debit, currency)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700 font-medium">
                        {l.isPendingPreview ? (
                          <span className="text-[11px] font-medium text-amber-800">
                            {l.type !== 'pending_booking' ? `(${formatMoney(l.previewAmount || 0, currency)})` : '—'}
                          </span>
                        ) : l.credit > 0 ? (
                          formatMoney(l.credit, currency)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-slate-900">
                        {l.isPendingPreview ? (
                          <span className="text-[10.5px] font-semibold text-amber-700">Pending</span>
                        ) : (
                          formatMoney(l.runningBalance, currency)
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: MOBILE BOOKING (QTY ONLY — NO INVOICING) */}
      {tab === 'booking' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleSubmitBooking}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Mobile Booking (QTY Only · Computer Operator Approval)
              </h3>
              <p className="text-[11px] text-slate-500">
                Sirf aap ke assigned areas ki parties select hongi. Bonus, discount aur invoice Computer Operator lagayenge.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Select Party *
              </label>
              <select
                required
                value={bookPartyKey}
                onChange={(e) => setBookPartyKey(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">-- Choose Party from My Areas --</option>
                {snapshot.partyBalances.map((p) => (
                  <option key={p.custKey} value={p.custKey}>
                    {p.custName} ({p.area}) — Bal: {formatMoney(p.outstandingBalance, currency)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Search Item & Add
              </label>
              <input
                type="text"
                value={bookItemQuery}
                onChange={(e) => setBookItemQuery(e.target.value)}
                placeholder="Type item name or code..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <div className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {matchingBookItems.map((it) => (
                  <button
                    key={it.prodCode}
                    type="button"
                    onClick={() => addItemToCart(it)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-blue-50"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{it.prodName}</span>
                      <span className="ml-2 text-[10.5px] text-slate-500">
                        {it.prodCode} · {it.company}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                      <Plus className="h-3 w-3" /> Add
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {bookCart.length > 0 && (
              <div className="rounded-lg border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10.5px] uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2 w-24 text-center">Qty</th>
                      <th className="px-3 py-2 text-right">Est. TP</th>
                      <th className="px-2 py-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookCart.map((line) => (
                      <tr key={line.prodCode}>
                        <td className="px-3 py-2 font-medium text-slate-900">{line.prodName}</td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min={1}
                            value={line.qty}
                            onChange={(e) => {
                              const v = Math.max(1, Number(e.target.value) || 1);
                              setBookCart((prev) =>
                                prev.map((x) =>
                                  x.prodCode === line.prodCode ? { ...x, qty: v } : x
                                )
                              );
                            }}
                            className="w-full rounded border border-slate-300 px-2 py-1 text-center text-xs font-semibold"
                          />
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {formatMoney(line.qty * line.tpRate, currency)}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setBookCart((prev) => prev.filter((x) => x.prodCode !== line.prodCode))
                            }
                            className="text-rose-500 hover:text-rose-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold">
                  <span>Total Qty: {bookCartTotals.packs} packs</span>
                  <span>Est. TP: {formatMoney(bookCartTotals.tpTotal, currency)}</span>
                </div>
              </div>
            )}

            <input
              type="text"
              value={bookNotes}
              onChange={(e) => setBookNotes(e.target.value)}
              placeholder="Optional order notes / delivery instruction..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />

            <button
              type="submit"
              disabled={bookBusy || bookCart.length === 0}
              className="w-full rounded-lg bg-slate-900 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {bookBusy ? 'Submitting Booking...' : 'Submit Mobile Booking (Send to Operator)'}
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Recent Bookings &amp; Status ({(data?.bookerOrders || []).length})
              </h3>
              <button
                type="button"
                disabled={!(data?.bookerOrders || []).some((o) => o.status !== 'cancelled')}
                onClick={() => {
                  exportOrdersAsHaramkhtTxt(data?.bookerOrders || [], {
                    filePrefix: 'haramkht',
                    bookerName:
                      !isAdminOrMgr
                        ? actorName
                        : selectedSalesmanKey && selectedSalesmanKey !== '__all__'
                          ? activeMemberLabel
                          : undefined,
                    uploadedAt: new Date(),
                  });
                }}
                title="Download haramkht_<booker>_orders_YYYYMMDDHHmm.txt"
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Download className="h-3 w-3" />
                <span>Sync .TXT</span>
              </button>
            </div>
            <div className="mt-3 space-y-2 max-h-[460px] overflow-y-auto">
              {(data?.bookerOrders || []).length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">Abhi koi mobile booking nahi hai.</p>
              ) : (
                (data?.bookerOrders || []).slice(0, 25).map((o) => (
                  <div key={o.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">{o.orderNumber}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          o.status === 'converted'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : o.status === 'cancelled'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {o.status}
                      </span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-800">{o.custName}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {o.orderDate} · {o.totalPacks} packs · {formatMoney(o.totalTpValue, currency)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: MOBILE RETURN */}
      {tab === 'return' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleSubmitReturn}
            className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Mobile Sales Return (Pending Approval)
              </h3>
              <p className="text-[11px] text-slate-500">
                Return request seedha Warehouse / Computer Operator ke approval queue mein pending jayegi.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Party *</label>
                <select
                  required
                  value={retPartyKey}
                  onChange={(e) => setRetPartyKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">-- Choose Party from My Areas --</option>
                  {snapshot.partyBalances.map((p) => (
                    <option key={p.custKey} value={p.custKey}>
                      {p.custName} ({p.area})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Search Item *</label>
                <input
                  type="text"
                  value={retItemQuery}
                  onChange={(e) => setRetItemQuery(e.target.value)}
                  placeholder="Search item name or code..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                {!retSelectedItem && (
                  <div className="mt-1.5 max-h-36 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {matchingRetItems.map((it) => (
                      <button
                        key={it.prodCode}
                        type="button"
                        onClick={() => {
                          setRetSelectedItem(it);
                          setRetItemQuery(it.prodName);
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-amber-50"
                      >
                        <span className="font-medium text-slate-900">{it.prodName}</span>
                        <span className="text-[10.5px] text-slate-500">{it.company}</span>
                      </button>
                    ))}
                  </div>
                )}
                {retSelectedItem && (
                  <div className="mt-1.5 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs">
                    <span className="font-semibold text-amber-900">
                      {retSelectedItem.prodName} ({retSelectedItem.prodCode})
                    </span>
                    <button
                      type="button"
                      onClick={() => setRetSelectedItem(null)}
                      className="text-amber-700 hover:underline"
                    >
                      Change
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Quantity *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={retQty}
                  onChange={(e) => setRetQty(e.target.value)}
                  placeholder="e.g. 5"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Condition *</label>
                <select
                  value={retCondition}
                  onChange={(e) => setRetCondition(e.target.value as PharmaReturnCondition)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {Object.entries(CONDITION_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>{lbl}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Invoice Ref No</label>
                <input
                  type="text"
                  value={retInvoiceNo}
                  onChange={(e) => setRetInvoiceNo(e.target.value)}
                  placeholder="Optional invoice #"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Batch / Expiry</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={retBatch}
                    onChange={(e) => setRetBatch(e.target.value)}
                    placeholder="Batch"
                    className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={retExpiry}
                    onChange={(e) => setRetExpiry(e.target.value)}
                    placeholder="MM/YY"
                    className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <input
                  type="text"
                  value={retRemarks}
                  onChange={(e) => setRetRemarks(e.target.value)}
                  placeholder="Optional remarks / return reason..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={retBusy}
              className="w-full rounded-lg bg-amber-600 py-2.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {retBusy ? 'Submitting Return...' : 'Submit Sales Return (Pending Approval)'}
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              Return Requests ({(data?.pharmaReturns || []).length})
            </h3>
            <div className="mt-3 space-y-2 max-h-[460px] overflow-y-auto">
              {(data?.pharmaReturns || []).length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">Koi return request nahi hai.</p>
              ) : (
                (data?.pharmaReturns || []).slice(0, 25).map((r) => (
                  <div key={r.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">{r.returnNumber}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          r.status === 'approved' || r.status === 'settled'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : r.status === 'rejected'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-800">{r.partyName}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {r.prodName} · Qty {r.qty} · {r.returnDate}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: MOBILE RECOVERY */}
      {tab === 'recovery' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <form
            onSubmit={handleSubmitRecovery}
            className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-7"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Mobile Cash Recovery (Pending Operator Approval)
              </h3>
              <p className="text-[11px] text-slate-500">
                Wasooli ki entry bhejein — Computer Operator check kar ke approve karenge to party ledger mein credit hogi.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Party *</label>
                <select
                  required
                  value={recPartyKey}
                  onChange={(e) => setRecPartyKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">-- Choose Party from My Areas --</option>
                  {snapshot.partyBalances.map((p) => (
                    <option key={p.custKey} value={p.custKey}>
                      {p.custName} ({p.area}) — Bal: {formatMoney(p.outstandingBalance, currency)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Amount (PKR) *</label>
                <input
                  type="number"
                  min={1}
                  step="any"
                  required
                  value={recAmount}
                  onChange={(e) => setRecAmount(e.target.value)}
                  placeholder="e.g. 25000"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Payment Mode</label>
                <select
                  value={recMethod}
                  onChange={(e) => setRecMethod(e.target.value as 'cash' | 'bank_transfer' | 'cheque')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank / Online Transfer</option>
                  <option value="cheque">Cheque</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Invoice Ref (Optional)</label>
                <input
                  type="text"
                  value={recInvoiceNo}
                  onChange={(e) => setRecInvoiceNo(e.target.value)}
                  placeholder="Inv #"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">Cheque / Slip Ref</label>
                <input
                  type="text"
                  value={recRefNo}
                  onChange={(e) => setRecRefNo(e.target.value)}
                  placeholder="Optional ref no"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <input
                  type="text"
                  value={recRemarks}
                  onChange={(e) => setRecRemarks(e.target.value)}
                  placeholder="Optional remarks..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={recBusy}
              className="w-full rounded-lg bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {recBusy ? 'Submitting Recovery...' : 'Submit Recovery Request (Pending Approval)'}
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              Recovery Requests ({(data?.fieldRecoveries || []).length})
            </h3>
            <div className="mt-3 space-y-2 max-h-[460px] overflow-y-auto">
              {(data?.fieldRecoveries || []).length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">Abhi koi recovery request nahi hai.</p>
              ) : (
                (data?.fieldRecoveries || []).slice(0, 25).map((f) => (
                  <div key={f.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900">{f.receiptRef}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          f.status === 'approved'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : f.status === 'rejected'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {f.status}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between font-semibold text-slate-800">
                      <span>{f.custName}</span>
                      <span className="tabular-nums text-emerald-700">
                        {formatMoney(f.amount, currency)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {f.collectionDate} · {f.paymentMethod}
                      {f.reviewNote ? ` · ${f.reviewNote}` : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADMIN / MANAGER AREA ASSIGNMENT MODAL */}
      {areaModalOpen && isAdminOrMgr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Assign Selected Areas to Salesman / Booker
                </h3>
                <p className="text-[11px] text-slate-500">
                  Example: Jahangir → THALL, HANGU | Ateeq → GUMBAT, DOABA
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAreaModalOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                  Salesman / Booker
                </label>
                <select
                  value={areaTargetKey}
                  onChange={(e) => {
                    const m = data?.salesmanDirectory.find((x) => x.key === e.target.value);
                    setAreaTargetKey(e.target.value);
                    setAreaTargetName(m?.name || e.target.value);
                    setAreaSelected(m?.areas ? [...m.areas] : []);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">-- Select Salesman --</option>
                  {(data?.salesmanDirectory || []).map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.name} {m.code ? `(${m.code})` : ''}
                    </option>
                  ))}
                </select>
                {!areaTargetKey && (
                  <input
                    type="text"
                    value={areaTargetName}
                    onChange={(e) => setAreaTargetName(e.target.value)}
                    placeholder="Ya naya salesman naam likhein (e.g. Jahangir)"
                    className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                  Add Custom Areas (Comma Separated)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customAreaInput}
                    onChange={(e) => setCustomAreaInput(e.target.value)}
                    placeholder="e.g. THALL, HANGU"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs uppercase"
                  />
                  <button
                    type="button"
                    onClick={addCustomAreas}
                    className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white"
                  >
                    Add
                  </button>
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                  Selected Areas ({areaSelected.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {areaSelected.length === 0 ? (
                    <span className="text-[11px] text-slate-400">Abhi koi area select nahi hai.</span>
                  ) : (
                    areaSelected.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => toggleAreaChip(a)}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                      >
                        {a}
                        <X className="h-3 w-3" />
                      </button>
                    ))
                  )}
                </div>
              </div>

              {(data?.availableAreas || []).length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                    Click to Add / Remove Detected Areas
                  </div>
                  <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
                    {data!.availableAreas.map((a) => {
                      const active = areaSelected.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAreaChip(a)}
                          className={`rounded-md border px-2 py-1 text-[10.5px] font-semibold ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {a}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setAreaModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingAreas}
                  onClick={handleSaveAreas}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {savingAreas ? 'Saving...' : 'Save Area Assignment'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
