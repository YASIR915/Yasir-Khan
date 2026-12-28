import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  INVESTOR_PARTNER_HEADS,
  type ErpExtensionsState,
  type InvestorEntryType,
  type InvestorLedgerEntry,
  type InvestorPartnerHeadId,
  type InvestorPaymentMode,
  type InvestorProfile,
  type InvestorProfitPayoutType,
  type InvestorStatus,
  type WithdrawalIntimationStatus,
} from '../../types/extensions';
import type { UserRole } from '../../types/erp';
import {
  buildProfitBulkDistributionRows,
  computeInvestorSummary,
  computePartnerHeadSummaries,
  computeProfitBreakdownByInvestor,
  computeRunningLedger,
  generateInvestorCode,
  generateInvestorVoucherNo,
  getPartnerHeadLabel,
} from '../../lib/investorEngine';
import {
  deleteInvestorEntryFromCloud,
  deleteInvestorProfileFromCloud,
  fetchInvestorDataFromCloud,
  mergeByIdNewest,
  saveInvestorEntryToCloud,
  saveInvestorProfileToCloud,
} from '../../lib/investorService';
import {
  exportRowsToExcel,
  exportRowsToPdf,
  formatPkr,
  makeExtId,
} from '../../lib/erpExtensionsStore';
import { auth } from '../../lib/firebase';
import { numberToWordsPKR } from '../../lib/rbac';

interface InvestorPortalViewProps {
  role: UserRole;
  actorName: string;
  companyName: string;
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
}

type InvestorTab = 'profiles' | 'receipts' | 'profit' | 'withdrawals' | 'intimations';

const PAYMENT_MODE_LABELS: Record<InvestorPaymentMode, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  cheque: 'Cheque',
  online: 'Online / JazzCash / Easypaisa',
};

const INTIMATION_STATUS_BADGE: Record<WithdrawalIntimationStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  approved: 'bg-blue-50 text-blue-800 border-blue-200',
  paid: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
};

function getHeadBadgeClass(headId: InvestorPartnerHeadId): string {
  return (
    INVESTOR_PARTNER_HEADS.find((h) => h.id === headId)?.badgeClass ||
    'bg-slate-100 text-slate-700 border-slate-200'
  );
}

export function InvestorPortalView({
  role,
  actorName,
  companyName,
  extensions,
  onUpdateExtensions,
}: InvestorPortalViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);
  const isAdmin = role === 'admin';

  const profiles = useMemo(() => extensions.investorProfiles || [], [extensions.investorProfiles]);
  const entries = useMemo(() => extensions.investorEntries || [], [extensions.investorEntries]);

  const [tab, setTab] = useState<InvestorTab>('profiles');
  const [selectedHead, setSelectedHead] = useState<'ALL' | InvestorPartnerHeadId>('ALL');
  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [investorFilter, setInvestorFilter] = useState('ALL');
  const [payoutTypeFilter, setPayoutTypeFilter] = useState<'ALL' | InvestorProfitPayoutType>('ALL');
  const [intimationStatusFilter, setIntimationStatusFilter] = useState<'ALL' | WithdrawalIntimationStatus>('ALL');
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  // Modals
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<InvestorProfile | null>(null);
  const [detailInvestorId, setDetailInvestorId] = useState<string | null>(null);
  const [entryModal, setEntryModal] = useState<{
    type: InvestorEntryType;
    investorId?: string;
    partnerHead?: InvestorPartnerHeadId;
    linkedIntimation?: InvestorLedgerEntry;
  } | null>(null);
  const [showBulkProfitModal, setShowBulkProfitModal] = useState(false);
  const [printVoucher, setPrintVoucher] = useState<InvestorLedgerEntry | null>(null);

  // Profile form state
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    guardianName: '',
    cnic: '',
    phone: '',
    email: '',
    address: '',
    partnerHead: 'tahir_gul' as InvestorPartnerHeadId,
    profitRatePct: '2',
    profitFrequency: 'monthly' as InvestorProfile['profitFrequency'],
    bankName: '',
    bankAccountTitle: '',
    bankAccountNo: '',
    openingBalance: '0',
    joiningDate: today,
    status: 'active' as InvestorStatus,
    notes: '',
  });

  // Entry form state
  const [entryForm, setEntryForm] = useState({
    investorId: '',
    partnerHead: 'tahir_gul' as InvestorPartnerHeadId,
    date: today,
    amount: '',
    paymentMode: 'cash' as InvestorPaymentMode,
    bankOrRef: '',
    profitMonth: currentMonth,
    profitRatePct: '',
    payoutType: 'paid_out' as InvestorProfitPayoutType,
    expectedDate: today,
    notes: '',
  });

  // Bulk profit modal state
  const [bulkMonth, setBulkMonth] = useState(currentMonth);
  const [bulkDate, setBulkDate] = useState(today);
  const [bulkHead, setBulkHead] = useState<'ALL' | InvestorPartnerHeadId>('ALL');
  const [bulkOverrideRate, setBulkOverrideRate] = useState('');
  const [bulkPayoutType, setBulkPayoutType] = useState<InvestorProfitPayoutType>('paid_out');
  const [bulkPaymentMode, setBulkPaymentMode] = useState<InvestorPaymentMode>('bank_transfer');
  const [bulkAmounts, setBulkAmounts] = useState<Record<string, string>>({});

  // Auto-pull cloud investor records once when Firebase Auth admin session is active
  const syncFromCloud = async (silent = false) => {
    if (!auth.currentUser) {
      if (!silent) {
        setBanner({
          tone: 'error',
          text: 'Cloud sync sirf Google Admin login ke saath chalta hai; local/server save active hai.',
        });
      }
      return;
    }
    setSyncing(true);
    try {
      const cloud = await fetchInvestorDataFromCloud();
      if (!cloud) return;
      const mergedProfiles = mergeByIdNewest(cloud.profiles, profiles);
      const mergedEntries = mergeByIdNewest(cloud.entries, entries);
      const changed =
        mergedProfiles.length !== profiles.length ||
        mergedEntries.length !== entries.length ||
        JSON.stringify(mergedProfiles) !== JSON.stringify(profiles) ||
        JSON.stringify(mergedEntries) !== JSON.stringify(entries);
      if (changed) {
        await onUpdateExtensions({
          ...extensions,
          investorProfiles: mergedProfiles,
          investorEntries: mergedEntries,
        });
      }
      if (!silent) {
        setBanner({
          tone: 'success',
          text: `Cloud sync complete: ${mergedProfiles.length} investors, ${mergedEntries.length} records.`,
        });
      }
    } catch (err) {
      if (!silent) {
        setBanner({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Cloud sync fail ho gaya.',
        });
      }
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (auth.currentUser) {
      void syncFromCloud(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Computed KPIs
  const headSummaries = useMemo(
    () => computePartnerHeadSummaries(profiles, entries),
    [profiles, entries]
  );

  const overallSummary = useMemo(() => {
    return headSummaries.reduce(
      (acc, h) => ({
        investorCount: acc.investorCount + h.investorCount,
        activeInvestorCount: acc.activeInvestorCount + h.activeInvestorCount,
        totalOpening: acc.totalOpening + h.totalOpening,
        totalReceipts: acc.totalReceipts + h.totalReceipts,
        totalWithdrawals: acc.totalWithdrawals + h.totalWithdrawals,
        totalProfitPaidOut: acc.totalProfitPaidOut + h.totalProfitPaidOut,
        totalProfitReinvested: acc.totalProfitReinvested + h.totalProfitReinvested,
        totalProfitEarned: acc.totalProfitEarned + h.totalProfitEarned,
        pendingIntimationAmount: acc.pendingIntimationAmount + h.pendingIntimationAmount,
        pendingIntimationCount: acc.pendingIntimationCount + h.pendingIntimationCount,
        netCapitalHeld: acc.netCapitalHeld + h.netCapitalHeld,
      }),
      {
        investorCount: 0,
        activeInvestorCount: 0,
        totalOpening: 0,
        totalReceipts: 0,
        totalWithdrawals: 0,
        totalProfitPaidOut: 0,
        totalProfitReinvested: 0,
        totalProfitEarned: 0,
        pendingIntimationAmount: 0,
        pendingIntimationCount: 0,
        netCapitalHeld: 0,
      }
    );
  }, [headSummaries]);

  const investorSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles
      .map((p) => computeInvestorSummary(p, entries))
      .filter((s) => selectedHead === 'ALL' || s.profile.partnerHead === selectedHead)
      .filter((s) => {
        if (!q) return true;
        return `${s.profile.investorCode} ${s.profile.fullName} ${s.profile.phone || ''} ${s.profile.cnic || ''} ${s.profile.address || ''} ${getPartnerHeadLabel(s.profile.partnerHead)}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => b.currentCapitalBalance - a.currentCapitalBalance);
  }, [profiles, entries, selectedHead, search]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries
      .filter((e) => selectedHead === 'ALL' || e.partnerHead === selectedHead)
      .filter((e) => investorFilter === 'ALL' || e.investorId === investorFilter)
      .filter((e) => {
        if (!monthFilter) return true;
        const key = e.entryType === 'profit' ? e.profitMonth || e.date.slice(0, 7) : e.date.slice(0, 7);
        return key === monthFilter;
      })
      .filter((e) => {
        if (!q) return true;
        return `${e.voucherNo} ${e.investorName} ${e.investorCode} ${e.bankOrRef || ''} ${e.notes || ''} ${getPartnerHeadLabel(e.partnerHead)}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [entries, selectedHead, investorFilter, monthFilter, search]);

  const receiptEntries = useMemo(
    () => filteredEntries.filter((e) => e.entryType === 'receipt'),
    [filteredEntries]
  );

  const profitEntries = useMemo(
    () =>
      filteredEntries.filter(
        (e) => e.entryType === 'profit' && (payoutTypeFilter === 'ALL' || e.payoutType === payoutTypeFilter)
      ),
    [filteredEntries, payoutTypeFilter]
  );

  const profitBreakdown = useMemo(
    () => computeProfitBreakdownByInvestor(profitEntries),
    [profitEntries]
  );

  const withdrawalEntries = useMemo(
    () => filteredEntries.filter((e) => e.entryType === 'withdrawal'),
    [filteredEntries]
  );

  const intimationEntries = useMemo(
    () =>
      filteredEntries.filter(
        (e) =>
          e.entryType === 'intimation' &&
          (intimationStatusFilter === 'ALL' || e.intimationStatus === intimationStatusFilter)
      ),
    [filteredEntries, intimationStatusFilter]
  );

  const detailProfile = useMemo(
    () => (detailInvestorId ? profiles.find((p) => p.id === detailInvestorId) || null : null),
    [detailInvestorId, profiles]
  );

  const detailSummary = useMemo(
    () => (detailProfile ? computeInvestorSummary(detailProfile, entries) : null),
    [detailProfile, entries]
  );

  const detailLedger = useMemo(
    () => (detailProfile ? computeRunningLedger(detailProfile, entries) : []),
    [detailProfile, entries]
  );

  const detailIntimations = useMemo(
    () =>
      detailProfile
        ? entries
            .filter((e) => e.investorId === detailProfile.id && e.entryType === 'intimation')
            .sort((a, b) => (b.expectedDate || b.date).localeCompare(a.expectedDate || a.date))
        : [],
    [detailProfile, entries]
  );

  const selectedEntryInvestor = useMemo(
    () => profiles.find((p) => p.id === entryForm.investorId) || null,
    [profiles, entryForm.investorId]
  );

  const selectedEntryInvestorBalance = useMemo(() => {
    if (!selectedEntryInvestor) return 0;
    return computeInvestorSummary(selectedEntryInvestor, entries).currentCapitalBalance;
  }, [selectedEntryInvestor, entries]);

  // Bulk distribution preview rows
  const bulkRows = useMemo(() => {
    const rate = bulkOverrideRate.trim() !== '' ? Number(bulkOverrideRate) : undefined;
    return buildProfitBulkDistributionRows(profiles, entries, {
      partnerHeadFilter: bulkHead,
      overrideRatePct: Number.isFinite(rate) ? rate : undefined,
    });
  }, [profiles, entries, bulkHead, bulkOverrideRate]);

  // Open Profile Modal
  const openAddProfile = () => {
    setEditingProfile(null);
    setProfileForm({
      fullName: '',
      guardianName: '',
      cnic: '',
      phone: '',
      email: '',
      address: '',
      partnerHead: selectedHead === 'ALL' ? 'tahir_gul' : selectedHead,
      profitRatePct: '2',
      profitFrequency: 'monthly',
      bankName: '',
      bankAccountTitle: '',
      bankAccountNo: '',
      openingBalance: '0',
      joiningDate: today,
      status: 'active',
      notes: '',
    });
    setShowProfileModal(true);
  };

  const openEditProfile = (p: InvestorProfile) => {
    setEditingProfile(p);
    setProfileForm({
      fullName: p.fullName,
      guardianName: p.guardianName || '',
      cnic: p.cnic || '',
      phone: p.phone || '',
      email: p.email || '',
      address: p.address || '',
      partnerHead: p.partnerHead,
      profitRatePct: String(p.profitRatePct ?? 0),
      profitFrequency: p.profitFrequency || 'monthly',
      bankName: p.bankName || '',
      bankAccountTitle: p.bankAccountTitle || '',
      bankAccountNo: p.bankAccountNo || '',
      openingBalance: String(p.openingBalance ?? 0),
      joiningDate: p.joiningDate || today,
      status: p.status,
      notes: p.notes || '',
    });
    setShowProfileModal(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileForm.fullName.trim()) return;
    const now = new Date().toISOString();
    const record: InvestorProfile = editingProfile
      ? {
          ...editingProfile,
          fullName: profileForm.fullName.trim(),
          guardianName: profileForm.guardianName.trim(),
          cnic: profileForm.cnic.trim(),
          phone: profileForm.phone.trim(),
          email: profileForm.email.trim(),
          address: profileForm.address.trim(),
          partnerHead: profileForm.partnerHead,
          profitRatePct: Math.max(0, Number(profileForm.profitRatePct) || 0),
          profitFrequency: profileForm.profitFrequency,
          bankName: profileForm.bankName.trim(),
          bankAccountTitle: profileForm.bankAccountTitle.trim(),
          bankAccountNo: profileForm.bankAccountNo.trim(),
          openingBalance: Math.max(0, Number(profileForm.openingBalance) || 0),
          joiningDate: profileForm.joiningDate || today,
          status: profileForm.status,
          notes: profileForm.notes.trim(),
          updatedAt: now,
        }
      : {
          id: makeExtId('inv'),
          orgId: 'atlas-hq',
          investorCode: generateInvestorCode(profiles),
          fullName: profileForm.fullName.trim(),
          guardianName: profileForm.guardianName.trim(),
          cnic: profileForm.cnic.trim(),
          phone: profileForm.phone.trim(),
          email: profileForm.email.trim(),
          address: profileForm.address.trim(),
          partnerHead: profileForm.partnerHead,
          profitRatePct: Math.max(0, Number(profileForm.profitRatePct) || 0),
          profitFrequency: profileForm.profitFrequency,
          bankName: profileForm.bankName.trim(),
          bankAccountTitle: profileForm.bankAccountTitle.trim(),
          bankAccountNo: profileForm.bankAccountNo.trim(),
          openingBalance: Math.max(0, Number(profileForm.openingBalance) || 0),
          joiningDate: profileForm.joiningDate || today,
          status: profileForm.status,
          notes: profileForm.notes.trim(),
          createdAt: now,
          updatedAt: now,
        };

    const nextProfiles = editingProfile
      ? profiles.map((p) => (p.id === record.id ? record : p))
      : [record, ...profiles];

    await onUpdateExtensions({ ...extensions, investorProfiles: nextProfiles });
    try {
      await saveInvestorProfileToCloud(record);
    } catch {
      // local/server saved; cloud error surfaced separately if needed
    }
    setShowProfileModal(false);
    setBanner({
      tone: 'success',
      text: editingProfile
        ? `Investor "${record.fullName}" updated (${getPartnerHeadLabel(record.partnerHead)}).`
        : `New Investor "${record.fullName}" (${record.investorCode}) added under ${getPartnerHeadLabel(record.partnerHead)}.`,
    });
  };

  const handleDeleteProfile = async (p: InvestorProfile) => {
    if (!isAdmin) return;
    const count = entries.filter((e) => e.investorId === p.id).length;
    if (count > 0) {
      setBanner({
        tone: 'error',
        text: `${p.fullName} ke ${count} entries mojood hain — delete karne se pehle unhein Inactive mark kar dein.`,
      });
      return;
    }
    await onUpdateExtensions({
      ...extensions,
      investorProfiles: profiles.filter((x) => x.id !== p.id),
    });
    try {
      await deleteInvestorProfileFromCloud(p.id);
    } catch {
      // ignore offline
    }
    if (detailInvestorId === p.id) setDetailInvestorId(null);
    setBanner({ tone: 'success', text: `Investor ${p.fullName} deleted.` });
  };

  const openEntryModal = (
    type: InvestorEntryType,
    opts?: { investorId?: string; partnerHead?: InvestorPartnerHeadId; linkedIntimation?: InvestorLedgerEntry }
  ) => {
    if (profiles.length === 0) {
      setBanner({ tone: 'error', text: 'Pehle kam az kam 1 Investor Profile add karein.' });
      openAddProfile();
      return;
    }
    const targetInv =
      (opts?.investorId && profiles.find((p) => p.id === opts.investorId)) ||
      (selectedHead !== 'ALL' ? profiles.find((p) => p.partnerHead === selectedHead) : profiles[0]) ||
      profiles[0];

    setEntryModal({ type, ...opts });
    setEntryForm({
      investorId: targetInv.id,
      partnerHead: opts?.partnerHead || targetInv.partnerHead,
      date: today,
      amount: opts?.linkedIntimation ? String(opts.linkedIntimation.amount) : '',
      paymentMode: type === 'profit' ? 'bank_transfer' : 'cash',
      bankOrRef: '',
      profitMonth: currentMonth,
      profitRatePct: String(targetInv.profitRatePct ?? 0),
      payoutType: 'paid_out',
      expectedDate: opts?.linkedIntimation?.expectedDate || today,
      notes: opts?.linkedIntimation
        ? `Against intimation ${opts.linkedIntimation.voucherNo}${opts.linkedIntimation.notes ? ` — ${opts.linkedIntimation.notes}` : ''}`
        : '',
    });
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryModal) return;
    const inv = profiles.find((p) => p.id === entryForm.investorId);
    if (!inv) {
      setBanner({ tone: 'error', text: 'Investor select karein.' });
      return;
    }
    const amount = Math.max(0, Number(entryForm.amount) || 0);
    if (amount <= 0) {
      setBanner({ tone: 'error', text: 'Amount zero se zyada hona chahiye.' });
      return;
    }

    if (entryModal.type === 'withdrawal' && amount > selectedEntryInvestorBalance && !isAdmin) {
      setBanner({
        tone: 'error',
        text: `Available balance ${formatPkr(selectedEntryInvestorBalance)} hai. Is se zyada withdrawal sirf Admin post kar sakta hai.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const record: InvestorLedgerEntry = {
      id: makeExtId('ient'),
      orgId: 'atlas-hq',
      voucherNo: generateInvestorVoucherNo(entryModal.type, entries, entryForm.date || today),
      investorId: inv.id,
      investorName: inv.fullName,
      investorCode: inv.investorCode,
      entryType: entryModal.type,
      partnerHead: entryForm.partnerHead,
      date: entryForm.date || today,
      amount: Number(amount.toFixed(2)),
      paymentMode: entryForm.paymentMode,
      bankOrRef: entryForm.bankOrRef.trim(),
      profitMonth: entryModal.type === 'profit' ? entryForm.profitMonth || currentMonth : '',
      profitRatePct: entryModal.type === 'profit' ? Number(entryForm.profitRatePct) || 0 : 0,
      payoutType: entryModal.type === 'profit' ? entryForm.payoutType : 'paid_out',
      expectedDate: entryModal.type === 'intimation' ? entryForm.expectedDate || entryForm.date : '',
      intimationStatus: entryModal.type === 'intimation' ? 'pending' : 'pending',
      linkedIntimationId: entryModal.linkedIntimation?.id || '',
      linkedWithdrawalId: '',
      notes: entryForm.notes.trim(),
      createdBy: actorName || 'Admin',
      createdAt: now,
      updatedAt: now,
    };

    let nextEntries = [record, ...entries];
    const updatedIntimation = entryModal.linkedIntimation
      ? {
          ...entryModal.linkedIntimation,
          intimationStatus: 'paid' as WithdrawalIntimationStatus,
          linkedWithdrawalId: record.id,
          updatedAt: now,
        }
      : null;

    if (updatedIntimation) {
      nextEntries = nextEntries.map((x) => (x.id === updatedIntimation.id ? updatedIntimation : x));
    }

    await onUpdateExtensions({ ...extensions, investorEntries: nextEntries });
    try {
      await saveInvestorEntryToCloud(record);
      if (updatedIntimation) await saveInvestorEntryToCloud(updatedIntimation);
    } catch {
      // local/server saved
    }

    setEntryModal(null);
    if (entryModal.type === 'receipt') setTab('receipts');
    else if (entryModal.type === 'profit') setTab('profit');
    else if (entryModal.type === 'withdrawal') setTab('withdrawals');
    else if (entryModal.type === 'intimation') setTab('intimations');

    setBanner({
      tone: 'success',
      text: `${record.voucherNo} saved — ${inv.fullName} · ${getPartnerHeadLabel(record.partnerHead)} · ${formatPkr(record.amount)}`,
    });
  };

  const handleUpdateIntimationStatus = async (
    entry: InvestorLedgerEntry,
    nextStatus: WithdrawalIntimationStatus
  ) => {
    const now = new Date().toISOString();
    const updated: InvestorLedgerEntry = { ...entry, intimationStatus: nextStatus, updatedAt: now };
    await onUpdateExtensions({
      ...extensions,
      investorEntries: entries.map((x) => (x.id === entry.id ? updated : x)),
    });
    try {
      await saveInvestorEntryToCloud(updated);
    } catch {
      // ignore offline
    }
    setBanner({ tone: 'success', text: `Intimation ${entry.voucherNo} marked ${nextStatus}.` });
  };

  const handleDeleteEntry = async (entry: InvestorLedgerEntry) => {
    if (!isAdmin) return;
    await onUpdateExtensions({
      ...extensions,
      investorEntries: entries.filter((x) => x.id !== entry.id),
    });
    try {
      await deleteInvestorEntryFromCloud(entry.id);
    } catch {
      // ignore offline
    }
    setBanner({ tone: 'success', text: `Entry ${entry.voucherNo} deleted.` });
  };

  const handlePostBulkProfit = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    let runningList = [...entries];
    const created: InvestorLedgerEntry[] = [];

    for (const row of bulkRows) {
      const overrideVal = bulkAmounts[row.investorId];
      const amount = overrideVal !== undefined ? Math.max(0, Number(overrideVal) || 0) : row.suggestedAmount;
      if (amount <= 0) continue;
      const entry: InvestorLedgerEntry = {
        id: makeExtId('ient'),
        orgId: 'atlas-hq',
        voucherNo: generateInvestorVoucherNo('profit', runningList, bulkDate || today),
        investorId: row.investorId,
        investorName: row.investorName,
        investorCode: row.investorCode,
        entryType: 'profit',
        partnerHead: row.partnerHead,
        date: bulkDate || today,
        amount: Number(amount.toFixed(2)),
        paymentMode: bulkPaymentMode,
        bankOrRef: `Bulk ${bulkMonth}`,
        profitMonth: bulkMonth,
        profitRatePct: row.ratePct,
        payoutType: bulkPayoutType,
        expectedDate: '',
        intimationStatus: 'pending',
        linkedWithdrawalId: '',
        linkedIntimationId: '',
        notes: `Monthly Profit Distribution (${bulkMonth})`,
        createdBy: actorName || 'Admin',
        createdAt: now,
        updatedAt: now,
      };
      runningList = [entry, ...runningList];
      created.push(entry);
    }

    if (created.length === 0) {
      setBanner({ tone: 'error', text: 'Koi profit amount 0 se zyada nahi hai.' });
      return;
    }

    await onUpdateExtensions({ ...extensions, investorEntries: runningList });
    for (const item of created) {
      try {
        await saveInvestorEntryToCloud(item);
      } catch {
        // continue offline
      }
    }

    setShowBulkProfitModal(false);
    setBulkAmounts({});
    setTab('profit');
    const sum = created.reduce((s, r) => s + r.amount, 0);
    setBanner({
      tone: 'success',
      text: `${created.length} investors ko profit post ho gaya — Total ${formatPkr(sum)} (${bulkMonth}).`,
    });
  };

  // Exports
  const handleExportProfilesExcel = () => {
    exportRowsToExcel(
      `investor_profiles_${today}`,
      'Investor Profiles',
      [
        'Code',
        'Investor Name',
        'Partner Head',
        'Phone',
        'CNIC',
        'Rate %',
        'Opening',
        'Receipts',
        'Profit Paid',
        'Profit Reinvested',
        'Withdrawals',
        'Pending Intimation',
        'Net Capital Balance',
        'Status',
      ],
      investorSummaries.map((s) => [
        s.profile.investorCode,
        s.profile.fullName,
        getPartnerHeadLabel(s.profile.partnerHead),
        s.profile.phone || '',
        s.profile.cnic || '',
        s.profile.profitRatePct,
        s.openingBalance,
        s.totalReceipts,
        s.totalProfitPaidOut,
        s.totalProfitReinvested,
        s.totalWithdrawals,
        s.pendingIntimationAmount,
        s.currentCapitalBalance,
        s.profile.status,
      ])
    );
  };

  const handleExportProfitPdf = () => {
    exportRowsToPdf(
      `investor_profit_history_${today}`,
      `${companyName} — Investor Profit History`,
      `Filter: ${selectedHead === 'ALL' ? 'All Partner Heads' : getPartnerHeadLabel(selectedHead)}${monthFilter ? ` · Month: ${monthFilter}` : ''}`,
      ['Voucher', 'Date', 'Month', 'Investor', 'Partner Head', 'Type', 'Mode', 'Amount (PKR)'],
      profitEntries.map((e) => [
        e.voucherNo,
        e.date,
        e.profitMonth || '',
        `${e.investorName} (${e.investorCode})`,
        getPartnerHeadLabel(e.partnerHead),
        e.payoutType === 'reinvested' ? 'Reinvested' : 'Paid Out',
        PAYMENT_MODE_LABELS[e.paymentMode || 'cash'],
        Math.round(e.amount),
      ])
    );
  };

  const handleExportDetailStatementPdf = () => {
    if (!detailProfile || !detailSummary) return;
    exportRowsToPdf(
      `statement_${detailProfile.investorCode}_${today}`,
      `${companyName} — Investor Statement`,
      `${detailProfile.fullName} (${detailProfile.investorCode}) · Head: ${getPartnerHeadLabel(detailProfile.partnerHead)} · Net Capital: ${formatPkr(detailSummary.currentCapitalBalance)}`,
      ['Date', 'Voucher', 'Type', 'Partner Head', 'Mode / Info', 'Amount', 'Balance'],
      [
        [
          detailProfile.joiningDate || '',
          'OPENING',
          'Opening Capital',
          getPartnerHeadLabel(detailProfile.partnerHead),
          '',
          Math.round(detailSummary.openingBalance),
          Math.round(detailSummary.openingBalance),
        ],
        ...detailLedger.map((r) => [
          r.date,
          r.voucherNo,
          r.entryType === 'receipt'
            ? 'Receipt (+)'
            : r.entryType === 'withdrawal'
            ? 'Withdrawal (-)'
            : r.payoutType === 'reinvested'
            ? 'Profit Reinvested (+)'
            : 'Profit Paid Out',
          getPartnerHeadLabel(r.partnerHead),
          r.profitMonth || PAYMENT_MODE_LABELS[r.paymentMode || 'cash'],
          Math.round(r.amount),
          Math.round(r.runningBalance),
        ]),
      ]
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Wallet className="w-5 h-5 text-blue-700" />
            <span>Investor Profiles, Profit History &amp; Partner Heads</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Har investment receipt, profit payout, withdrawal aur intimation 3 partner heads ke tahat track hoti hai:{' '}
            <strong className="text-slate-700">Tahir Gul</strong>,{' '}
            <strong className="text-slate-700">Gul Rehman</strong>, aur{' '}
            <strong className="text-slate-700">Yasir Office</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAddProfile}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>+ Investor Profile</span>
          </button>
          <button
            type="button"
            onClick={() => openEntryModal('receipt')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
          >
            <ArrowDownLeft className="w-3.5 h-3.5" />
            <span>+ Receipt</span>
          </button>
          <button
            type="button"
            onClick={() => openEntryModal('profit')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>+ Profit</span>
          </button>
          <button
            type="button"
            onClick={() => openEntryModal('withdrawal')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
            <span>+ Withdrawal</span>
          </button>
          <button
            type="button"
            onClick={() => openEntryModal('intimation')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg"
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>+ Intimation</span>
          </button>
          <button
            type="button"
            onClick={() => void syncFromCloud(false)}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
            title="Sync with Cloud Firestore"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs print:hidden ${
            banner.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            {banner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </span>
          <button type="button" onClick={() => setBanner(null)} className="p-0.5 opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 3 Partner Head Summary Cards (+ All Heads) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 print:hidden">
        <button
          type="button"
          onClick={() => setSelectedHead('ALL')}
          className={`text-left p-4 rounded-xl border transition-all ${
            selectedHead === 'ALL'
              ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
              : 'border-slate-200 bg-white hover:border-slate-400 text-slate-900'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className={`text-[11px] font-bold uppercase tracking-wide ${selectedHead === 'ALL' ? 'text-slate-300' : 'text-slate-500'}`}>
              All 3 Partner Heads
            </span>
            <span className={`text-[11px] font-mono ${selectedHead === 'ALL' ? 'text-slate-300' : 'text-slate-500'}`}>
              {overallSummary.activeInvestorCount}/{overallSummary.investorCount} inv
            </span>
          </div>
          <div className="font-mono text-xl font-bold mt-1.5 tabular-nums">
            {formatPkr(overallSummary.netCapitalHeld)}
          </div>
          <div className={`mt-2 pt-2 border-t text-[11px] grid grid-cols-2 gap-1 ${selectedHead === 'ALL' ? 'border-slate-700 text-slate-300' : 'border-slate-100 text-slate-600'}`}>
            <span>Profit: {formatPkr(overallSummary.totalProfitEarned)}</span>
            <span className="text-right">Wdr: {formatPkr(overallSummary.totalWithdrawals)}</span>
            <span>Receipts: {formatPkr(overallSummary.totalReceipts)}</span>
            <span className="text-right">
              Intimations: {overallSummary.pendingIntimationCount}
            </span>
          </div>
        </button>

        {headSummaries.map((h) => {
          const active = selectedHead === h.id;
          return (
            <button
              key={h.id}
              type="button"
              onClick={() => setSelectedHead(h.id)}
              className={`text-left p-4 rounded-xl border transition-all ${
                active
                  ? 'border-blue-700 bg-blue-50 ring-1 ring-blue-700 shadow-sm'
                  : 'border-slate-200 bg-white hover:border-slate-400'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded border ${getHeadBadgeClass(h.id)}`}>
                  {h.label}
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {h.investorCount} investors
                </span>
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 mt-1.5 tabular-nums">
                {formatPkr(h.netCapitalHeld)}
              </div>
              <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-600 grid grid-cols-2 gap-1">
                <span>Receipts: {formatPkr(h.totalReceipts)}</span>
                <span className="text-right">Wdr: {formatPkr(h.totalWithdrawals)}</span>
                <span>Profit: {formatPkr(h.totalProfitEarned)}</span>
                <span className="text-right font-semibold text-amber-700">
                  Intim.: {h.pendingIntimationCount} ({formatPkr(h.pendingIntimationAmount)})
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Pending Intimation Alert Strip */}
      {overallSummary.pendingIntimationCount > 0 && tab !== 'intimations' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 print:hidden">
          <div className="flex items-center gap-2 font-medium">
            <BellRing className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>{overallSummary.pendingIntimationCount} Withdrawal Intimation(s)</strong> pending hain — Total{' '}
              <strong className="font-mono">{formatPkr(overallSummary.pendingIntimationAmount)}</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTab('intimations')}
            className="px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md"
          >
            View Intimations
          </button>
        </div>
      )}

      {/* Navigation Tabs + Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {([
            { id: 'profiles' as InvestorTab, label: 'Investor Profiles', count: investorSummaries.length, icon: Users },
            { id: 'receipts' as InvestorTab, label: 'Receipts', count: receiptEntries.length, icon: ArrowDownLeft },
            { id: 'profit' as InvestorTab, label: 'Profit History', count: profitEntries.length, icon: TrendingUp },
            { id: 'withdrawals' as InvestorTab, label: 'Withdrawals', count: withdrawalEntries.length, icon: ArrowUpRight },
            {
              id: 'intimations' as InvestorTab,
              label: 'Withdrawal Intimation',
              count: overallSummary.pendingIntimationCount,
              icon: BellRing,
              warn: overallSummary.pendingIntimationCount > 0,
            },
          ]).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                {t.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                      t.warn ? 'bg-amber-500 text-white' : active ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search investor / voucher / ref..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-48"
            />
          </div>
          {tab !== 'profiles' && (
            <>
              <select
                value={investorFilter}
                onChange={(e) => setInvestorFilter(e.target.value)}
                aria-label="Filter by investor"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Investors</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({p.investorCode})
                  </option>
                ))}
              </select>
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                aria-label="Filter by month"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
              {monthFilter && (
                <button
                  type="button"
                  onClick={() => setMonthFilter('')}
                  className="text-[11px] text-slate-600 hover:text-slate-900 underline"
                >
                  Clear Month
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* TAB 1: INVESTOR PROFILES */}
      {tab === 'profiles' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-800">
              Investor Directory ({investorSummaries.length})
              {selectedHead !== 'ALL' && (
                <span className="ml-2 text-blue-700">· Head: {getPartnerHeadLabel(selectedHead)}</span>
              )}
            </div>
            <button
              type="button"
              disabled={investorSummaries.length === 0}
              onClick={handleExportProfilesExcel}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>

          {investorSummaries.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-700">Abhi koi Investor Profile add nahi hua</div>
              <p className="text-xs text-slate-500">
                Upar se <strong>+ Investor Profile</strong> click karein aur <strong>Tahir Gul</strong>,{' '}
                <strong>Gul Rehman</strong>, ya <strong>Yasir Office</strong> select karein.
              </p>
              <button
                type="button"
                onClick={openAddProfile}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add First Investor</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Investor</th>
                    <th className="py-2.5 px-3 font-semibold">Partner Head</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Rate %</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Opening + Receipts</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Profit Earned</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Withdrawn</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Net Capital</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {investorSummaries.map((s) => (
                    <tr key={s.profile.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{s.profile.fullName}</span>
                          {s.profile.status === 'inactive' && (
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-200">
                              Inactive
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {s.profile.investorCode}
                          {s.profile.phone ? ` · ${s.profile.phone}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded border ${getHeadBadgeClass(s.profile.partnerHead)}`}>
                          {getPartnerHeadLabel(s.profile.partnerHead)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.profile.profitRatePct}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatPkr(s.openingBalance + s.totalReceipts)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-blue-700">{formatPkr(s.totalProfitEarned)}</div>
                        {s.totalProfitReinvested > 0 && (
                          <div className="text-[10px] text-slate-500">
                            Reinv: {formatPkr(s.totalProfitReinvested)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700">
                        <div>{formatPkr(s.totalWithdrawals)}</div>
                        {s.pendingIntimationCount > 0 && (
                          <div className="text-[10px] text-amber-700">
                            Intim.: {formatPkr(s.pendingIntimationAmount)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {formatPkr(s.currentCapitalBalance)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailInvestorId(s.profile.id)}
                            title="View Full Profile & Profit Ledger"
                            className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEntryModal('receipt', { investorId: s.profile.id, partnerHead: s.profile.partnerHead })}
                            title="Add Investment Receipt"
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"
                          >
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEntryModal('profit', { investorId: s.profile.id, partnerHead: s.profile.partnerHead })}
                            title="Add Profit Payout"
                            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded"
                          >
                            <TrendingUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditProfile(s.profile)}
                            title="Edit Profile"
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteProfile(s.profile)}
                              title="Delete Profile"
                              className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: INVESTMENT RECEIPTS */}
      {tab === 'receipts' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-800">
                Investment Receipts Register ({receiptEntries.length})
              </div>
              <div className="text-[11px] text-slate-500">
                Total Filtered Receipts:{' '}
                <strong className="font-mono text-emerald-700">
                  {formatPkr(receiptEntries.reduce((s, e) => s + e.amount, 0))}
                </strong>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openEntryModal('receipt')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Investment Receipt</span>
            </button>
          </div>
          <EntryTable
            rows={receiptEntries}
            emptyText="Koi investment receipt mojood nahi hai."
            isAdmin={isAdmin}
            onPrint={setPrintVoucher}
            onDelete={(r) => void handleDeleteEntry(r)}
          />
        </div>
      )}

      {/* TAB 3: PROFIT HISTORY ("Kis ko kitna profit mila hai") */}
      {tab === 'profit' && (
        <div className="space-y-4 print:hidden">
          {/* Summary KPI Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-500">Total Profit Paid Out</div>
              <div className="font-mono text-lg font-bold text-emerald-700 mt-1 tabular-nums">
                {formatPkr(profitEntries.filter((e) => e.payoutType !== 'reinvested').reduce((s, e) => s + e.amount, 0))}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-500">Total Reinvested in Capital</div>
              <div className="font-mono text-lg font-bold text-blue-700 mt-1 tabular-nums">
                {formatPkr(profitEntries.filter((e) => e.payoutType === 'reinvested').reduce((s, e) => s + e.amount, 0))}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-500">Grand Total Profit Distributed</div>
              <div className="font-mono text-lg font-bold text-slate-900 mt-1 tabular-nums">
                {formatPkr(profitEntries.reduce((s, e) => s + e.amount, 0))}
              </div>
            </div>
          </div>

          {/* Per-Investor Summary: Kis ko kitna profit mila */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                Profit Summary — Kis Ko Kitna Profit Mila ({profitBreakdown.length} Investors)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={payoutTypeFilter}
                  onChange={(e) => setPayoutTypeFilter(e.target.value as 'ALL' | InvestorProfitPayoutType)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Payout Types</option>
                  <option value="paid_out">Paid Cash / Bank</option>
                  <option value="reinvested">Added to Capital (Reinvested)</option>
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setBulkHead(selectedHead);
                    setBulkAmounts({});
                    setShowBulkProfitModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Bulk Monthly Profit</span>
                </button>
                <button
                  type="button"
                  disabled={profitEntries.length === 0}
                  onClick={handleExportProfitPdf}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
              </div>
            </div>
            {profitBreakdown.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Is filter mein abhi koi profit payout entry nahi hai.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 font-semibold">Investor</th>
                      <th className="py-2 px-3 font-semibold">Partner Head</th>
                      <th className="py-2 px-3 font-semibold text-right">Entries</th>
                      <th className="py-2 px-3 font-semibold text-right">Paid Out</th>
                      <th className="py-2 px-3 font-semibold text-right">Reinvested</th>
                      <th className="py-2 px-3 font-semibold text-right">Total Profit Mila</th>
                      <th className="py-2 px-3 font-semibold text-right">Last Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {profitBreakdown.map((r) => (
                      <tr key={r.investorId} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-medium text-slate-900">
                          {r.investorName}{' '}
                          <span className="font-mono text-[11px] text-slate-500">({r.investorCode})</span>
                        </td>
                        <td className="py-2 px-3">
                          <span className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded border ${getHeadBadgeClass(r.partnerHead)}`}>
                            {getPartnerHeadLabel(r.partnerHead)}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{r.profitEntries}</td>
                        <td className="py-2 px-3 text-right font-mono text-emerald-700">{formatPkr(r.paidOut)}</td>
                        <td className="py-2 px-3 text-right font-mono text-blue-700">{formatPkr(r.reinvested)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">{formatPkr(r.totalProfit)}</td>
                        <td className="py-2 px-3 text-right font-mono text-slate-500">{r.lastProfitDate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Detailed Profit Entries */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="text-xs font-bold text-slate-800">Detailed Profit Payout History ({profitEntries.length})</div>
              <button
                type="button"
                onClick={() => openEntryModal('profit')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded-md"
              >
                <Plus className="w-3 h-3" />
                <span>Single Profit Entry</span>
              </button>
            </div>
            <EntryTable
              rows={profitEntries}
              showProfitCols
              emptyText="Koi profit payout history nahi mili."
              isAdmin={isAdmin}
              onPrint={setPrintVoucher}
              onDelete={(r) => void handleDeleteEntry(r)}
            />
          </div>
        </div>
      )}

      {/* TAB 4: WITHDRAWALS */}
      {tab === 'withdrawals' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-800">
                Withdrawal Payout Register ({withdrawalEntries.length})
              </div>
              <div className="text-[11px] text-slate-500">
                Total Filtered Withdrawals:{' '}
                <strong className="font-mono text-rose-700">
                  {formatPkr(withdrawalEntries.reduce((s, e) => s + e.amount, 0))}
                </strong>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openEntryModal('withdrawal')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record Withdrawal</span>
            </button>
          </div>
          <EntryTable
            rows={withdrawalEntries}
            emptyText="Koi withdrawal record mojood nahi hai."
            isAdmin={isAdmin}
            onPrint={setPrintVoucher}
            onDelete={(r) => void handleDeleteEntry(r)}
          />
        </div>
      )}

      {/* TAB 5: WITHDRAWAL INTIMATIONS */}
      {tab === 'intimations' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-800">
                Withdrawal Intimations ({intimationEntries.length})
              </div>
              <div className="text-[11px] text-slate-500">
                Advance notice for upcoming capital payouts — approve karke 1 click mein actual Withdrawal bana dein.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={intimationStatusFilter}
                onChange={(e) => setIntimationStatusFilter(e.target.value as 'ALL' | WithdrawalIntimationStatus)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Status</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="paid">Paid / Converted</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <button
                type="button"
                onClick={() => openEntryModal('intimation')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-100 border border-amber-300 hover:bg-amber-200 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Intimation</span>
              </button>
            </div>
          </div>
          {intimationEntries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Abhi koi withdrawal intimation darj nahi hui.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Ref / Date</th>
                    <th className="py-2.5 px-3 font-semibold">Expected Payout</th>
                    <th className="py-2.5 px-3 font-semibold">Investor</th>
                    <th className="py-2.5 px-3 font-semibold">Partner Head</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {intimationEntries.map((r) => {
                    const st = r.intimationStatus || 'pending';
                    const isDue = (st === 'pending' || st === 'approved') && r.expectedDate && r.expectedDate <= today;
                    return (
                      <tr key={r.id} className={isDue ? 'bg-amber-50/50' : 'hover:bg-slate-50/70'}>
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-900">{r.voucherNo}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{r.date}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          <span className={isDue ? 'font-bold text-rose-700' : 'text-slate-700'}>
                            {r.expectedDate || '—'}
                          </span>
                          {isDue && (
                            <span className="ml-1.5 text-[10px] font-sans font-semibold text-rose-700">
                              DUE
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{r.investorName}</div>
                          {r.notes && <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{r.notes}</div>}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded border ${getHeadBadgeClass(r.partnerHead)}`}>
                            {getPartnerHeadLabel(r.partnerHead)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                          {formatPkr(r.amount)}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-flex px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${INTIMATION_STATUS_BADGE[st]}`}>
                            {st}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {st === 'pending' && (
                              <button
                                type="button"
                                onClick={() => void handleUpdateIntimationStatus(r, 'approved')}
                                className="px-2 py-1 text-[10px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800"
                              >
                                Approve
                              </button>
                            )}
                            {(st === 'pending' || st === 'approved') && (
                              <button
                                type="button"
                                onClick={() =>
                                  openEntryModal('withdrawal', {
                                    investorId: r.investorId,
                                    partnerHead: r.partnerHead,
                                    linkedIntimation: r,
                                  })
                                }
                                className="px-2 py-1 text-[10px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                              >
                                Pay / Withdraw
                              </button>
                            )}
                            {(st === 'pending' || st === 'approved') && (
                              <button
                                type="button"
                                onClick={() => void handleUpdateIntimationStatus(r, 'cancelled')}
                                title="Cancel intimation"
                                className="p-1 text-slate-500 hover:text-rose-700 rounded"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintVoucher(r)}
                              title="Print Intimation Slip"
                              className="p-1 text-slate-600 hover:bg-slate-100 rounded"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteEntry(r)}
                                title="Delete"
                                className="p-1 text-slate-400 hover:text-rose-700 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL: ADD / EDIT INVESTOR PROFILE */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={handleSaveProfile}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {editingProfile ? `Edit Investor — ${editingProfile.investorCode}` : 'New Investor Profile'}
              </h3>
              <button type="button" onClick={() => setShowProfileModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  required
                  value={profileForm.fullName}
                  onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Partner Head (Zaroori) *</label>
                <select
                  required
                  value={profileForm.partnerHead}
                  onChange={(e) =>
                    setProfileForm({ ...profileForm, partnerHead: e.target.value as InvestorPartnerHeadId })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {INVESTOR_PARTNER_HEADS.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">S/O / Guardian Name</label>
                <input
                  value={profileForm.guardianName}
                  onChange={(e) => setProfileForm({ ...profileForm, guardianName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone / WhatsApp</label>
                <input
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                  placeholder="03XX-XXXXXXX"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">CNIC No.</label>
                <input
                  value={profileForm.cnic}
                  onChange={(e) => setProfileForm({ ...profileForm, cnic: e.target.value })}
                  placeholder="XXXXX-XXXXXXX-X"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email (Optional)</label>
                <input
                  type="email"
                  value={profileForm.email}
                  onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Expected Profit Rate %</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={profileForm.profitRatePct}
                  onChange={(e) => setProfileForm({ ...profileForm, profitRatePct: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Profit Cycle</label>
                <select
                  value={profileForm.profitFrequency}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      profitFrequency: e.target.value as InvestorProfile['profitFrequency'],
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="on_settlement">On Settlement</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Opening Capital (PKR)</label>
                <input
                  type="number"
                  min="0"
                  value={profileForm.openingBalance}
                  onChange={(e) => setProfileForm({ ...profileForm, openingBalance: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Joining Date</label>
                <input
                  type="date"
                  value={profileForm.joiningDate}
                  onChange={(e) => setProfileForm({ ...profileForm, joiningDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Bank Name</label>
                <input
                  value={profileForm.bankName}
                  onChange={(e) => setProfileForm({ ...profileForm, bankName: e.target.value })}
                  placeholder="e.g. Meezan Bank / HBL"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Account No. / IBAN</label>
                <input
                  value={profileForm.bankAccountNo}
                  onChange={(e) => setProfileForm({ ...profileForm, bankAccountNo: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Account Title</label>
                <input
                  value={profileForm.bankAccountTitle}
                  onChange={(e) => setProfileForm({ ...profileForm, bankAccountTitle: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={profileForm.status}
                  onChange={(e) => setProfileForm({ ...profileForm, status: e.target.value as InvestorStatus })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Address</label>
                <input
                  value={profileForm.address}
                  onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Agreement / Notes</label>
                <textarea
                  rows={2}
                  value={profileForm.notes}
                  onChange={(e) => setProfileForm({ ...profileForm, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                {editingProfile ? 'Update Investor' : 'Save Investor Profile'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ADD RECEIPT / PROFIT / WITHDRAWAL / INTIMATION */}
      {entryModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={handleSaveEntry}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {entryModal.type === 'receipt'
                  ? 'Record Investment Receipt'
                  : entryModal.type === 'profit'
                  ? 'Record Investor Profit Payout'
                  : entryModal.type === 'withdrawal'
                  ? 'Record Capital Withdrawal'
                  : 'New Withdrawal Intimation'}
              </h3>
              <button type="button" onClick={() => setEntryModal(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Investor *</label>
                <select
                  required
                  value={entryForm.investorId}
                  onChange={(e) => {
                    const inv = profiles.find((p) => p.id === e.target.value);
                    setEntryForm({
                      ...entryForm,
                      investorId: e.target.value,
                      partnerHead: inv?.partnerHead || entryForm.partnerHead,
                      profitRatePct: inv ? String(inv.profitRatePct ?? 0) : entryForm.profitRatePct,
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({p.investorCode}) — {getPartnerHeadLabel(p.partnerHead)}
                    </option>
                  ))}
                </select>
                {selectedEntryInvestor && (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Current Capital Balance:{' '}
                    <strong className="font-mono text-slate-900">
                      {formatPkr(selectedEntryInvestorBalance)}
                    </strong>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Partner Head *</label>
                  <select
                    required
                    value={entryForm.partnerHead}
                    onChange={(e) =>
                      setEntryForm({ ...entryForm, partnerHead: e.target.value as InvestorPartnerHeadId })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    {INVESTOR_PARTNER_HEADS.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {entryModal.type === 'intimation' ? 'Intimation Date *' : 'Date *'}
                  </label>
                  <input
                    required
                    type="date"
                    value={entryForm.date}
                    onChange={(e) => setEntryForm({ ...entryForm, date: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Amount (PKR) *</label>
                  <input
                    required
                    type="number"
                    min="1"
                    step="0.01"
                    value={entryForm.amount}
                    onChange={(e) => setEntryForm({ ...entryForm, amount: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-semibold"
                  />
                </div>
                {entryModal.type === 'intimation' ? (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Expected Payout Date *</label>
                    <input
                      required
                      type="date"
                      value={entryForm.expectedDate}
                      onChange={(e) => setEntryForm({ ...entryForm, expectedDate: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Payment Mode</label>
                    <select
                      value={entryForm.paymentMode}
                      onChange={(e) =>
                        setEntryForm({ ...entryForm, paymentMode: e.target.value as InvestorPaymentMode })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="cash">Cash</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="cheque">Cheque</option>
                      <option value="online">Online / JazzCash / Easypaisa</option>
                    </select>
                  </div>
                )}
              </div>

              {entryModal.type === 'profit' && (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Profit Month</label>
                    <input
                      type="month"
                      value={entryForm.profitMonth}
                      onChange={(e) => setEntryForm({ ...entryForm, profitMonth: e.target.value })}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Rate %</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={entryForm.profitRatePct}
                      onChange={(e) => {
                        const val = e.target.value;
                        const pct = Number(val);
                        const suggested =
                          Number.isFinite(pct) && pct > 0 && selectedEntryInvestorBalance > 0
                            ? String(Math.round((selectedEntryInvestorBalance * pct) / 100))
                            : entryForm.amount;
                        setEntryForm({ ...entryForm, profitRatePct: val, amount: suggested });
                      }}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Payout Type</label>
                    <select
                      value={entryForm.payoutType}
                      onChange={(e) =>
                        setEntryForm({ ...entryForm, payoutType: e.target.value as InvestorProfitPayoutType })
                      }
                      className="w-full px-2 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="paid_out">Paid Cash/Bank</option>
                      <option value="reinvested">Add to Capital</option>
                    </select>
                  </div>
                </div>
              )}

              {entryModal.type !== 'intimation' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Bank / Cheque / Ref No.</label>
                  <input
                    value={entryForm.bankOrRef}
                    onChange={(e) => setEntryForm({ ...entryForm, bankOrRef: e.target.value })}
                    placeholder="e.g. Meezan #12345 or Slip Ref"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Remarks / Notes</label>
                <input
                  value={entryForm.notes}
                  onChange={(e) => setEntryForm({ ...entryForm, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEntryModal(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                Save Entry
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: BULK MONTHLY PROFIT DISTRIBUTION */}
      {showBulkProfitModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={handlePostBulkProfit}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-700" />
                <span>Bulk Monthly Profit Distribution</span>
              </h3>
              <button type="button" onClick={() => setShowBulkProfitModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 border-b border-slate-200 bg-slate-50 grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">Month</label>
                <input type="month" value={bulkMonth} onChange={(e) => setBulkMonth(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Payout Date</label>
                <input type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Partner Head</label>
                <select value={bulkHead} onChange={(e) => setBulkHead(e.target.value as 'ALL' | InvestorPartnerHeadId)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
                  <option value="ALL">All 3 Heads</option>
                  {INVESTOR_PARTNER_HEADS.map((h) => (
                    <option key={h.id} value={h.id}>{h.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Override %</label>
                <input type="number" step="0.01" min="0" placeholder="Auto" value={bulkOverrideRate} onChange={(e) => setBulkOverrideRate(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Type</label>
                <select value={bulkPayoutType} onChange={(e) => setBulkPayoutType(e.target.value as InvestorProfitPayoutType)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
                  <option value="paid_out">Paid Cash/Bank</option>
                  <option value="reinvested">Reinvested</option>
                </select>
              </div>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {bulkRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">Koi active investor nahi mila.</div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-2">Investor</th>
                      <th className="py-2 px-2">Head</th>
                      <th className="py-2 px-2 text-right">Capital</th>
                      <th className="py-2 px-2 text-right">Rate %</th>
                      <th className="py-2 px-2 text-right">Profit (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {bulkRows.map((r) => (
                      <tr key={r.investorId}>
                        <td className="py-2 px-2 font-medium text-slate-900">
                          {r.investorName} <span className="font-mono text-[11px] text-slate-400">({r.investorCode})</span>
                        </td>
                        <td className="py-2 px-2">{getPartnerHeadLabel(r.partnerHead)}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatPkr(r.capitalBalance)}</td>
                        <td className="py-2 px-2 text-right font-mono">{r.ratePct}%</td>
                        <td className="py-2 px-2 text-right">
                          <input
                            type="number"
                            min="0"
                            value={bulkAmounts[r.investorId] ?? String(r.suggestedAmount)}
                            onChange={(e) => setBulkAmounts({ ...bulkAmounts, [r.investorId]: e.target.value })}
                            className="w-28 px-2 py-1 text-right border border-slate-300 rounded font-mono"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-600">Mode:</span>
                <select value={bulkPaymentMode} onChange={(e) => setBulkPaymentMode(e.target.value as InvestorPaymentMode)} className="px-2 py-1 border border-slate-300 rounded bg-white">
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                  <option value="cheque">Cheque</option>
                  <option value="online">Online</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setShowBulkProfitModal(false)} className="px-3.5 py-2 font-medium bg-white border border-slate-300 rounded-lg">Cancel</button>
                <button type="submit" disabled={bulkRows.length === 0} className="px-4 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50">
                  Post Profit to All
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: INVESTOR FULL PROFILE & RUNNING LEDGER */}
      {detailProfile && detailSummary && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">{detailProfile.fullName}</h3>
                  <span className="font-mono text-xs text-slate-500">({detailProfile.investorCode})</span>
                  <span className={`px-2 py-0.5 text-[10px] font-bold rounded border ${getHeadBadgeClass(detailProfile.partnerHead)}`}>
                    {getPartnerHeadLabel(detailProfile.partnerHead)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {detailProfile.phone ? `Tel: ${detailProfile.phone} · ` : ''}
                  {detailProfile.cnic ? `CNIC: ${detailProfile.cnic} · ` : ''}
                  {detailProfile.bankName ? `${detailProfile.bankName} ${detailProfile.bankAccountNo || ''}` : 'No bank info'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportDetailStatementPdf}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Statement PDF</span>
                </button>
                <button type="button" onClick={() => setDetailInvestorId(null)} className="p-1 text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] uppercase text-slate-500 font-semibold">Opening</div>
                  <div className="font-mono font-bold text-slate-900 mt-1">{formatPkr(detailSummary.openingBalance)}</div>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] uppercase text-emerald-700 font-semibold">Receipts</div>
                  <div className="font-mono font-bold text-emerald-800 mt-1">{formatPkr(detailSummary.totalReceipts)}</div>
                </div>
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                  <div className="text-[10px] uppercase text-blue-700 font-semibold">Profit Mila</div>
                  <div className="font-mono font-bold text-blue-800 mt-1">{formatPkr(detailSummary.totalProfitEarned)}</div>
                  <div className="text-[10px] text-blue-700">Paid {formatPkr(detailSummary.totalProfitPaidOut)}</div>
                </div>
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] uppercase text-rose-700 font-semibold">Withdrawn</div>
                  <div className="font-mono font-bold text-rose-800 mt-1">{formatPkr(detailSummary.totalWithdrawals)}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-900 text-white">
                  <div className="text-[10px] uppercase text-slate-300 font-semibold">Net Capital</div>
                  <div className="font-mono font-bold mt-1">{formatPkr(detailSummary.currentCapitalBalance)}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => openEntryModal('receipt', { investorId: detailProfile.id, partnerHead: detailProfile.partnerHead })} className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg">+ Receipt</button>
                <button type="button" onClick={() => openEntryModal('profit', { investorId: detailProfile.id, partnerHead: detailProfile.partnerHead })} className="px-3 py-1.5 text-xs font-semibold bg-blue-700 text-white rounded-lg">+ Profit</button>
                <button type="button" onClick={() => openEntryModal('withdrawal', { investorId: detailProfile.id, partnerHead: detailProfile.partnerHead })} className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg">+ Withdrawal</button>
                <button type="button" onClick={() => openEntryModal('intimation', { investorId: detailProfile.id, partnerHead: detailProfile.partnerHead })} className="px-3 py-1.5 text-xs font-semibold bg-amber-100 border border-amber-300 text-amber-950 rounded-lg">+ Intimation</button>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-800 mb-2">Running Capital &amp; Profit History</h4>
                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Voucher</th>
                        <th className="py-2 px-3">Type</th>
                        <th className="py-2 px-3">Partner Head</th>
                        <th className="py-2 px-3 text-right">Amount</th>
                        <th className="py-2 px-3 text-right">Capital Bal.</th>
                        <th className="py-2 px-3 text-right">Slip</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      <tr className="bg-slate-50/50">
                        <td className="py-2 px-3 font-mono">{detailProfile.joiningDate}</td>
                        <td className="py-2 px-3 font-mono text-slate-500">OPENING</td>
                        <td className="py-2 px-3">Opening Capital</td>
                        <td className="py-2 px-3">{getPartnerHeadLabel(detailProfile.partnerHead)}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatPkr(detailSummary.openingBalance)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold">{formatPkr(detailSummary.openingBalance)}</td>
                        <td />
                      </tr>
                      {detailLedger.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-3 font-mono">{r.date}</td>
                          <td className="py-2 px-3 font-mono font-semibold">{r.voucherNo}</td>
                          <td className="py-2 px-3">
                            {r.entryType === 'receipt'
                              ? 'Investment Receipt'
                              : r.entryType === 'withdrawal'
                              ? 'Withdrawal'
                              : r.payoutType === 'reinvested'
                              ? `Profit Reinvested (${r.profitMonth || ''})`
                              : `Profit Paid Out (${r.profitMonth || ''})`}
                          </td>
                          <td className="py-2 px-3">{getPartnerHeadLabel(r.partnerHead)}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold">
                            {formatPkr(r.amount)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                            {formatPkr(r.runningBalance)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button type="button" onClick={() => setPrintVoucher(r)} className="p-1 text-slate-600 hover:bg-slate-100 rounded">
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {detailIntimations.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-slate-800 mb-2">Withdrawal Intimations ({detailIntimations.length})</h4>
                  <div className="space-y-1.5">
                    {detailIntimations.map((i) => (
                      <div key={i.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-mono font-semibold">{i.voucherNo}</span> · Expected{' '}
                          <strong className="font-mono">{i.expectedDate}</strong> · {getPartnerHeadLabel(i.partnerHead)}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold">{formatPkr(i.amount)}</span>
                          <span className={`px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${INTIMATION_STATUS_BADGE[i.intimationStatus || 'pending']}`}>
                            {i.intimationStatus || 'pending'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PRINTABLE VOUCHER / RECEIPT / PROFIT SLIP / INTIMATION */}
      {printVoucher && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className="bg-white border border-slate-300 rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden print:border-0 print:shadow-none print:rounded-none print:max-w-none">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50 print:hidden">
              <span className="text-xs font-bold text-slate-800">Printable Voucher — {printVoucher.voucherNo}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button type="button" onClick={() => setPrintVoucher(null)} className="p-1 text-slate-500 hover:text-slate-900">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 space-y-4 text-xs text-slate-900">
              <div className="text-center border-b border-slate-300 pb-3">
                <div className="text-base font-bold uppercase tracking-wide">{companyName}</div>
                <div className="text-xs font-semibold text-blue-800 mt-0.5 uppercase">
                  {printVoucher.entryType === 'receipt'
                    ? 'INVESTMENT RECEIPT VOUCHER'
                    : printVoucher.entryType === 'profit'
                    ? 'INVESTOR PROFIT PAYOUT SLIP'
                    : printVoucher.entryType === 'withdrawal'
                    ? 'CAPITAL WITHDRAWAL VOUCHER'
                    : 'WITHDRAWAL INTIMATION SLIP'}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><strong>Voucher No:</strong> <span className="font-mono">{printVoucher.voucherNo}</span></div>
                <div className="text-right"><strong>Date:</strong> <span className="font-mono">{printVoucher.date}</span></div>
                <div><strong>Investor:</strong> {printVoucher.investorName} ({printVoucher.investorCode})</div>
                <div className="text-right"><strong>Partner Head:</strong> {getPartnerHeadLabel(printVoucher.partnerHead)}</div>
                {printVoucher.entryType === 'profit' && (
                  <>
                    <div><strong>Profit Month:</strong> {printVoucher.profitMonth || '—'}</div>
                    <div className="text-right"><strong>Type:</strong> {printVoucher.payoutType === 'reinvested' ? 'Reinvested' : 'Paid Out'}</div>
                  </>
                )}
                {printVoucher.entryType === 'intimation' && (
                  <div className="col-span-2"><strong>Expected Payout Date:</strong> <span className="font-mono">{printVoucher.expectedDate || '—'}</span></div>
                )}
                {printVoucher.entryType !== 'intimation' && (
                  <>
                    <div><strong>Payment Mode:</strong> {PAYMENT_MODE_LABELS[printVoucher.paymentMode || 'cash']}</div>
                    <div className="text-right"><strong>Ref / Bank:</strong> {printVoucher.bankOrRef || '—'}</div>
                  </>
                )}
              </div>
              <div className="p-4 bg-slate-50 border border-slate-300 rounded-lg flex items-center justify-between">
                <span className="font-semibold uppercase text-slate-600">Amount</span>
                <span className="font-mono text-xl font-bold">{formatPkr(printVoucher.amount)}</span>
              </div>
              <div className="text-[11px] text-slate-700 italic">
                In Words: Rupees {numberToWordsPKR(printVoucher.amount)}
              </div>
              {printVoucher.notes && (
                <div className="text-[11px] text-slate-700"><strong>Notes:</strong> {printVoucher.notes}</div>
              )}
              <div className="pt-10 grid grid-cols-3 gap-4 text-center text-[11px]">
                <div className="border-t border-slate-400 pt-1">Investor Signature</div>
                <div className="border-t border-slate-400 pt-1">{getPartnerHeadLabel(printVoucher.partnerHead)}</div>
                <div className="border-t border-slate-400 pt-1">Authorized Signatory</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EntryTable({
  rows,
  emptyText,
  isAdmin,
  showProfitCols = false,
  onPrint,
  onDelete,
}: {
  rows: InvestorLedgerEntry[];
  emptyText: string;
  isAdmin: boolean;
  showProfitCols?: boolean;
  onPrint: (r: InvestorLedgerEntry) => void;
  onDelete: (r: InvestorLedgerEntry) => void;
}) {
  if (rows.length === 0) {
    return <div className="p-8 text-center text-xs text-slate-500">{emptyText}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
          <tr>
            <th className="py-2.5 px-3 font-semibold">Voucher / Date</th>
            <th className="py-2.5 px-3 font-semibold">Investor</th>
            <th className="py-2.5 px-3 font-semibold">Partner Head</th>
            {showProfitCols && <th className="py-2.5 px-3 font-semibold">Month / Type</th>}
            <th className="py-2.5 px-3 font-semibold">Mode / Ref</th>
            <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
            <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50/70">
              <td className="py-2.5 px-3">
                <div className="font-mono font-semibold text-slate-900">{r.voucherNo}</div>
                <div className="text-[11px] font-mono text-slate-500">{r.date}</div>
              </td>
              <td className="py-2.5 px-3">
                <div className="font-medium text-slate-900">{r.investorName}</div>
                <div className="text-[11px] font-mono text-slate-500">{r.investorCode}</div>
              </td>
              <td className="py-2.5 px-3">
                <span className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded border ${getHeadBadgeClass(r.partnerHead)}`}>
                  {getPartnerHeadLabel(r.partnerHead)}
                </span>
              </td>
              {showProfitCols && (
                <td className="py-2.5 px-3">
                  <div className="font-mono">{r.profitMonth || '—'}</div>
                  <div className="text-[10px] text-slate-500">
                    {r.payoutType === 'reinvested' ? 'Reinvested' : 'Paid Out'}
                  </div>
                </td>
              )}
              <td className="py-2.5 px-3">
                <div>{PAYMENT_MODE_LABELS[r.paymentMode || 'cash']}</div>
                {(r.bankOrRef || r.notes) && (
                  <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                    {r.bankOrRef || r.notes}
                  </div>
                )}
              </td>
              <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                {formatPkr(r.amount)}
              </td>
              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onPrint(r)}
                    title="Print Voucher / Slip"
                    className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => onDelete(r)}
                      title="Delete Entry"
                      className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
