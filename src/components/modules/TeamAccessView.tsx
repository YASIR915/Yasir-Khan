import React, { useEffect, useState } from 'react';
import {
  UserPlus,
  Check,
  X,
  Shield,
  Mail,
  Trash2,
  LogOut,
  Users,
  Link2,
  Copy,
  Sliders,
  KeyRound,
  Edit3,
  RefreshCw,
} from 'lucide-react';
import {
  ALL_CCV_PERMISSIONS_META,
  ALL_MODULES_META,
  BOOTSTRAP_ADMIN_EMAIL,
  CCVPermissionKey,
  ModuleId,
  RoleInvite,
  SalesRep,
  UserProfile,
  UserRole,
  UserStatus,
} from '../../types/erp';
import {
  DEFAULT_MANAGER_CCV_PERMISSIONS,
  MR_ONLY_ALLOWED_MODULES,
  PERMISSION_MATRIX,
  ROLE_META,
  WAREHOUSE_CCV_PERMISSIONS,
  WAREHOUSE_ONLY_MODULES,
} from '../../lib/rbac';
import {
  ActorContext,
  cleanWorkspaceData,
  createRoleInvite,
  fetchRoleInvites,
  fetchTeamMembers,
  fetchUserPrivateContact,
  revokeRoleInvite,
  updateTeamMemberRole,
} from '../../lib/erpService';
import {
  deleteStaffCredential,
  fetchStaffCredentials,
  saveStaffCredential,
  StaffCredentialView,
} from '../../lib/serverAuthClient';
import { auth } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  removeOfflineStaffVerifier,
  saveOfflineStaffVerifier,
} from '../../lib/offlineQueue';
import {
  deleteStaffVaultRecordFromCloud,
  reconcileStaffVaultWithServer,
  saveStaffVaultRecordToCloud,
} from '../../lib/staffVaultService';

interface TeamAccessViewProps {
  actor: ActorContext;
  currentUid: string;
  salesReps?: SalesRep[];
  onWorkspaceReset?: () => Promise<void>;
}

const SHARED_APP_URL = 'https://al-harram-erp.ai.studio';
const REPORT_ONLY_MODULES: ModuleId[] = ['dashboard', 'distribution', 'sales_drops', 'targets', 'mr_targets'];
const BOOKER_PORTAL_ONLY_MODULES: ModuleId[] = ['salesman_portal', 'returns_hub', 'field_recovery'];
const MR_PORTAL_ONLY_MODULES: ModuleId[] = ['booker', 'mr_sales'];
const BOOKER_ONLY_MODULES: ModuleId[] = ['salesman_portal', 'booker', 'mr_sales', 'returns_hub', 'field_recovery'];
const FIELD_STAFF_MODULES = ALL_MODULES_META.filter((m) => MR_ONLY_ALLOWED_MODULES.has(m.id));
const OPERATOR_APPROVAL_MODULES: ModuleId[] = [
  'field_recovery',
  'booker',
  'mr_sales',
  'returns_hub',
  'warehouse_receipts',
  'salesman_booker',
  'recovery_reports',
  'party_ledger',
  'ccv_list',
  'ccv_pending',
];
const ASSIGNABLE_MODULES = ALL_MODULES_META.filter(
  (m) => m.id !== 'team' && m.id !== 'settings' && m.id !== 'sales'
);

export function TeamAccessView({ actor, currentUid, salesReps = [], onWorkspaceReset }: TeamAccessViewProps) {
  const { logout, refreshOfflineVaultAccounts } = useAuth();
  const [members, setMembers] = useState<UserProfile[]>([]);
  const [invites, setInvites] = useState<RoleInvite[]>([]);
  const [staffCredentials, setStaffCredentials] = useState<StaffCredentialView[]>([]);
  const [contactMap, setContactMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedLinkKey, setCopiedLinkKey] = useState<string | null>(null);

  // Username & Password Account Modal
  const [showCredModal, setShowCredModal] = useState(false);
  const [editingCred, setEditingCred] = useState<StaffCredentialView | null>(null);
  const [credForm, setCredForm] = useState({
    username: '',
    password: '',
    displayName: '',
    role: 'employee' as UserRole,
    department: 'Field Sales',
    jobTitle: 'Medical Sales Rep',
    repId: '',
    status: 'active' as UserStatus,
    customAccess: true,
    allowedModules: [...BOOKER_ONLY_MODULES] as ModuleId[],
    ccvPermissions: [...DEFAULT_MANAGER_CCV_PERMISSIONS] as CCVPermissionKey[],
  });

  // Quick setup for Abdul Rehman & Yasir
  const [abdulEmail, setAbdulEmail] = useState('');
  const [abdulRole, setAbdulRole] = useState<UserRole>('manager');
  const [yasirEmail, setYasirEmail] = useState('');
  const [yasirRole, setYasirRole] = useState<UserRole>('employee');

  // Two-step clean workspace confirmation (no window.confirm)
  const [confirmCleanStep, setConfirmCleanStep] = useState(false);
  const [cleaningData, setCleaningData] = useState(false);

  // Invite Modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    assignedRole: 'manager' as UserRole,
    department: 'Operations',
    jobTitle: 'Operations Manager',
    customAccess: false,
    allowedModules: [...REPORT_ONLY_MODULES] as ModuleId[],
    ccvPermissions: [...DEFAULT_MANAGER_CCV_PERMISSIONS] as CCVPermissionKey[],
  });

  // Edit Existing Member Access Modal
  const [editingMember, setEditingMember] = useState<UserProfile | null>(null);
  const [editMemberForm, setEditMemberForm] = useState({
    role: 'employee' as UserRole,
    status: 'active' as UserStatus,
    department: 'Operations',
    jobTitle: 'Staff',
    customAccess: false,
    allowedModules: [] as ModuleId[],
    ccvPermissions: [...DEFAULT_MANAGER_CCV_PERMISSIONS] as CCVPermissionKey[],
  });

  const currentOriginUrl = typeof window !== 'undefined' ? window.location.origin : SHARED_APP_URL;

  const copyShortcutUrl = async (url: string, key: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkKey(key);
      setTimeout(() => setCopiedLinkKey(null), 2000);
    } catch {
      setSuccessMsg(`Copy this URL manually: ${url}`);
    }
  };

  const loadData = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const canListUsers = Boolean(auth.currentUser && (actor.role === 'admin' || actor.role === 'manager'));
      const canListInvites = Boolean(auth.currentUser && actor.role === 'admin');
      let vaultWarning: string | null = null;
      let restoredMsg: string | null = null;
      if (canListInvites && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
          const syncRes = await reconcileStaffVaultWithServer();
          if (syncRes.restoredToServer > 0) {
            restoredMsg = `Restored ${syncRes.restoredToServer} staff login(s) from Cloud Vault.`;
          }
        } catch (vaultErr) {
          vaultWarning = `Cloud vault sync failed: ${vaultErr instanceof Error ? vaultErr.message : 'permission denied'}`;
          console.warn(vaultWarning, vaultErr);
        }
      }
      let credsError: string | null = null;
      const [usersList, invitesList, credsList] = await Promise.all([
        canListUsers ? fetchTeamMembers() : Promise.resolve([] as UserProfile[]),
        canListInvites ? fetchRoleInvites() : Promise.resolve([] as RoleInvite[]),
        fetchStaffCredentials().catch((err) => {
          credsError = err instanceof Error ? err.message : 'Unable to load staff username/password accounts.';
          return [] as StaffCredentialView[];
        }),
      ]);
      setMembers(usersList);
      setInvites(invitesList);
      setStaffCredentials(credsList);
      if (restoredMsg) {
        setSuccessMsg(restoredMsg);
      }
      if (credsError || vaultWarning) {
        setErrorMsg([credsError, vaultWarning].filter(Boolean).join(' • '));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load team directory.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openNewCredentialModal = (presetRole: UserRole | 'warehouse' | 'salesman_booker' | 'mr_only' = 'employee') => {
    const isWarehouse = presetRole === 'warehouse';
    const isBookerPortal = presetRole === 'salesman_booker';
    const isMrOnly = presetRole === 'mr_only';
    const resolvedRole: UserRole =
      isWarehouse ? 'manager' : isBookerPortal || isMrOnly ? 'employee' : presetRole;
    setEditingCred(null);
    setErrorMsg(null);
    setCredForm({
      username: '',
      password: '',
      displayName: '',
      role: resolvedRole,
      department: isWarehouse
        ? 'Warehouse'
        : isBookerPortal
        ? 'Sales & Booking'
        : isMrOnly
        ? 'Field Sales (MR)'
        : resolvedRole === 'manager'
        ? 'Operations'
        : 'Field Sales',
      jobTitle: isWarehouse
        ? 'Warehouse Team'
        : isBookerPortal
        ? 'Booker / Salesman'
        : isMrOnly
        ? 'Medical Sales Rep'
        : resolvedRole === 'manager'
        ? 'Manager'
        : 'Field Staff',
      repId: '',
      status: 'active',
      customAccess: isWarehouse || resolvedRole === 'employee',
      allowedModules: isWarehouse
        ? [...WAREHOUSE_ONLY_MODULES]
        : isBookerPortal
        ? [...BOOKER_PORTAL_ONLY_MODULES]
        : isMrOnly
        ? [...MR_PORTAL_ONLY_MODULES]
        : resolvedRole === 'employee'
        ? [...BOOKER_ONLY_MODULES]
        : ASSIGNABLE_MODULES.map((m) => m.id),
      ccvPermissions: isWarehouse
        ? [...WAREHOUSE_CCV_PERMISSIONS]
        : resolvedRole === 'manager'
        ? [...DEFAULT_MANAGER_CCV_PERMISSIONS]
        : [],
    });
    setShowCredModal(true);
  };

  const openEditCredentialModal = (cred: StaffCredentialView) => {
    setEditingCred(cred);
    setErrorMsg(null);
    const hasCustom = Array.isArray(cred.allowedModules) && cred.allowedModules.length > 0;
    setCredForm({
      username: cred.username,
      password: '',
      displayName: cred.displayName,
      role: cred.role,
      department: cred.department,
      jobTitle: cred.jobTitle,
      repId: cred.repId || '',
      status: cred.status,
      customAccess: hasCustom,
      allowedModules: hasCustom
        ? ([...cred.allowedModules!].filter((m) => m !== 'sales') as ModuleId[])
        : [...BOOKER_ONLY_MODULES],
      ccvPermissions:
        Array.isArray(cred.ccvPermissions) && cred.ccvPermissions.length > 0
          ? [...cred.ccvPermissions]
          : cred.role === 'manager'
          ? [...DEFAULT_MANAGER_CCV_PERMISSIONS]
          : [],
    });
    setShowCredModal(true);
  };

  const handleSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = credForm.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (cleanUsername.length < 3 || cleanUsername.length > 40) {
      setErrorMsg('Username must have 3–40 letters, numbers, dots (.), underscores (_), or dashes (-).');
      return;
    }
    if (!credForm.displayName.trim()) {
      setErrorMsg('Full Display Name is required.');
      return;
    }
    if (!editingCred && credForm.password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }
    if (credForm.customAccess && credForm.allowedModules.length === 0) {
      setErrorMsg('Select at least one module or choose Full Role Default.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const savedCred = await saveStaffCredential({
        id: editingCred?.id,
        username: cleanUsername,
        password: credForm.password || undefined,
        displayName: credForm.displayName.trim(),
        role: credForm.role,
        department: credForm.department.trim() || 'Operations',
        jobTitle: credForm.jobTitle.trim() || (credForm.role === 'manager' ? 'Manager' : 'Field Staff'),
        repId: credForm.repId || undefined,
        allowedModules:
          credForm.role === 'employee'
            ? (() => {
                const picked = credForm.allowedModules.filter((m) => MR_ONLY_ALLOWED_MODULES.has(m));
                return picked.length > 0 ? picked : [...BOOKER_ONLY_MODULES];
              })()
            : credForm.role !== 'admin' && credForm.customAccess
            ? credForm.allowedModules.filter((m) => m !== 'sales')
            : undefined,
        ccvPermissions:
          credForm.role === 'manager' ? credForm.ccvPermissions : undefined,
        status: credForm.status,
      });
      let cloudBackupWarn = '';
      if (savedCred.vaultRecord && auth.currentUser) {
        await saveStaffVaultRecordToCloud(savedCred.vaultRecord).catch((vaultErr) => {
          cloudBackupWarn = ` (Cloud backup warning: ${vaultErr instanceof Error ? vaultErr.message : 'failed'})`;
          console.warn('Cloud staff vault backup warning:', vaultErr);
        });
      }
      if (credForm.password) {
        try {
          await saveOfflineStaffVerifier(
            savedCred,
            {
              uid: savedCred.id,
              displayName: savedCred.displayName,
              role: savedCred.role,
              department: savedCred.department,
              jobTitle: savedCred.jobTitle,
              status: savedCred.status,
              allowedModules:
                Array.isArray(savedCred.allowedModules) && savedCred.allowedModules.length > 0
                  ? savedCred.allowedModules
                  : undefined,
              ccvPermissions:
                Array.isArray(savedCred.ccvPermissions) && savedCred.ccvPermissions.length > 0
                  ? savedCred.ccvPermissions
                  : undefined,
            },
            credForm.password
          );
          void refreshOfflineVaultAccounts();
        } catch {
          // Offline verifier cache is best-effort; server account is already saved
        }
      }
      setShowCredModal(false);
      setSuccessMsg(
        `${editingCred ? 'Updated' : 'Created'} login "${savedCred.username}" (${ROLE_META[savedCred.role].label}). Share the published app URL with them!${cloudBackupWarn}`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save staff credentials.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCredential = async (cred: StaffCredentialView) => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await deleteStaffCredential(cred.id);
      if (auth.currentUser) {
        await deleteStaffVaultRecordFromCloud(cred.id).catch(() => null);
      }
      await removeOfflineStaffVerifier(cred.username);
      void refreshOfflineVaultAccounts();
      setSuccessMsg(`Deleted login "${cred.username}".`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete login.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevealEmail = async (uid: string) => {
    if (contactMap[uid]) return;
    try {
      const contact = await fetchUserPrivateContact(uid);
      if (contact?.email) {
        setContactMap((prev) => ({ ...prev, [uid]: contact.email }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read private contact.');
    }
  };

  const handleRoleUpdate = async (
    target: UserProfile,
    nextRole: UserRole,
    nextStatus: UserStatus
  ) => {
    if (target.uid === currentUid && nextStatus === 'suspended') {
      setErrorMsg('You cannot suspend your own active administrator session.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateTeamMemberRole(actor, target, {
        role: nextRole,
        status: nextStatus,
        department: target.department,
        jobTitle: target.jobTitle,
        allowedModules: target.allowedModules,
      });
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setBusy(false);
    }
  };

  const openEditMemberAccess = (member: UserProfile) => {
    const hasCustom = Array.isArray(member.allowedModules) && member.allowedModules.length > 0;
    const hasCcv = Array.isArray(member.ccvPermissions) && member.ccvPermissions.length > 0;
    setEditingMember(member);
    setEditMemberForm({
      role: member.role,
      status: member.status,
      department: member.department,
      jobTitle: member.jobTitle,
      customAccess: hasCustom,
      allowedModules: hasCustom ? [...(member.allowedModules || [])] : [...REPORT_ONLY_MODULES],
      ccvPermissions: hasCcv
        ? [...(member.ccvPermissions || [])]
        : [...DEFAULT_MANAGER_CCV_PERMISSIONS],
    });
  };

  const handleSaveMemberAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    if (editMemberForm.customAccess && editMemberForm.allowedModules.length === 0) {
      setErrorMsg('Select at least one module for custom limited access, or switch to Role Default.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await updateTeamMemberRole(actor, editingMember, {
        role: editMemberForm.role,
        status: editMemberForm.status,
        department: editMemberForm.department,
        jobTitle: editMemberForm.jobTitle,
        allowedModules: editMemberForm.customAccess ? editMemberForm.allowedModules : [],
        ccvPermissions: editMemberForm.role === 'manager' ? editMemberForm.ccvPermissions : [],
      });
      setEditingMember(null);
      setSuccessMsg(`Updated access permissions for ${editingMember.displayName}.`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update user access.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inviteForm.customAccess && inviteForm.allowedModules.length === 0) {
      setErrorMsg('Select at least one module for custom limited access.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await createRoleInvite(actor, {
        email: inviteForm.email,
        assignedRole: inviteForm.assignedRole,
        department: inviteForm.department,
        jobTitle: inviteForm.jobTitle,
        allowedModules:
          inviteForm.assignedRole !== 'admin' && inviteForm.customAccess
            ? inviteForm.allowedModules
            : undefined,
        ccvPermissions:
          inviteForm.assignedRole === 'manager' ? inviteForm.ccvPermissions : undefined,
      });
      setShowInviteModal(false);
      setInviteForm({
        email: '',
        assignedRole: 'manager',
        department: 'Operations',
        jobTitle: 'Operations Manager',
        customAccess: false,
        allowedModules: [...REPORT_ONLY_MODULES],
        ccvPermissions: [...DEFAULT_MANAGER_CCV_PERMISSIONS],
      });
      setSuccessMsg('Pre-authorized email invitation created.');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create role invite.');
    } finally {
      setBusy(false);
    }
  };

  const handleProvisionStaffPair = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const created: string[] = [];

    if (!abdulEmail.trim() && !yasirEmail.trim()) {
      setErrorMsg('Enter the Google email address for Abdul Rehman, Yasir, or both.');
      return;
    }

    setBusy(true);
    try {
      if (abdulEmail.trim()) {
        await createRoleInvite(actor, {
          email: abdulEmail.trim(),
          assignedRole: abdulRole,
          department: 'Sales & Distribution',
          jobTitle: 'Abdul Rehman',
        });
        created.push(`Abdul Rehman (${abdulEmail.trim()})`);
      }
      if (yasirEmail.trim()) {
        await createRoleInvite(actor, {
          email: yasirEmail.trim(),
          assignedRole: yasirRole,
          department: 'Accounts & Dispatch',
          jobTitle: 'Yasir',
        });
        created.push(`Yasir (${yasirEmail.trim()})`);
      }
      setAbdulEmail('');
      setYasirEmail('');
      setSuccessMsg(`Pre-authorized Google sign-in for: ${created.join(' and ')}.`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not provision staff invites.');
    } finally {
      setBusy(false);
    }
  };

  const handleCleanWorkspace = async () => {
    setCleaningData(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const removed = await cleanWorkspaceData(actor);
      setConfirmCleanStep(false);
      setSuccessMsg(
        `Cleaned ${removed} old records (sales, stock, targets, investments, cash book, invoices, customers). Workspace is ready for ${BOOTSTRAP_ADMIN_EMAIL}.`
      );
      if (onWorkspaceReset) {
        await onWorkspaceReset();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clean old workspace data.');
    } finally {
      setCleaningData(false);
    }
  };

  const toggleModuleInList = (list: ModuleId[], id: ModuleId): ModuleId[] =>
    list.includes(id) ? list.filter((m) => m !== id) : [...list, id];

  const toggleCcvPermInList = (list: CCVPermissionKey[], perm: CCVPermissionKey): CCVPermissionKey[] =>
    list.includes(perm) ? list.filter((p) => p !== perm) : [...list, perm];

  return (
    <div className="space-y-6">
      {/* Header action bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Staff Accounts &amp; Custom Access Control</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Primary Admin Gmail: <strong className="font-mono text-slate-800">{BOOTSTRAP_ADMIN_EMAIL}</strong> · Control full roles or select exact allowed modules per user.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowInviteModal(true)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-4 h-4" />
          <span>Pre-Authorize User</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-900">
          {successMsg}
        </div>
      )}

      {/* Direct ERP & Mobile Shortcut Links */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Link2 className="w-4 h-4 text-slate-700" />
            <span>Direct ERP &amp; Mobile Booker Links</span>
          </h3>
        </div>
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
          <strong>Important (Fixing 403 / 404 Error for Team &amp; Mobile Phones):</strong> Preview links (<span className="font-mono">ais-pre-...</span> / <span className="font-mono">ais-dev-...</span>) only work for your own AI Studio creator account. Always open and share the live published link (<span className="font-mono">https://al-harram-erp.ai.studio</span>) below!
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold text-slate-800">Current Open Tab Origin</div>
              <div className="font-mono text-[11px] text-slate-600 truncate mt-0.5">{currentOriginUrl}</div>
            </div>
            <button
              type="button"
              onClick={() => copyShortcutUrl(currentOriginUrl, 'current')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedLinkKey === 'current' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold text-slate-800">Published Live URL (Team &amp; APK)</div>
              <div className="font-mono text-[11px] text-slate-600 truncate mt-0.5">{SHARED_APP_URL}</div>
            </div>
            <button
              type="button"
              onClick={() => copyShortcutUrl(SHARED_APP_URL, 'shared')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedLinkKey === 'shared' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Username & Password Logins for Managers & MRs (Shareable Link Access) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-700" />
              <span>Username &amp; Password Staff Logins (Manager &amp; MR Accounts)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Share the published app link with anyone — when they open it, they can sign in directly with these usernames and passwords (no Gmail needed). Sales Invoices remain Admin-only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {actor.role === 'admin' && auth.currentUser && (
              <button
                type="button"
                disabled={loading || busy}
                onClick={() => void loadData()}
                title="Restore old staff logins from Cloud Vault and back up current server accounts"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 text-emerald-900 rounded-lg disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Sync Cloud Users</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openNewCredentialModal('warehouse')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 rounded-lg"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>+ Warehouse Login</span>
            </button>
            <button
              type="button"
              onClick={() => openNewCredentialModal('manager')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Manager Login</span>
            </button>
            <button
              type="button"
              onClick={() => openNewCredentialModal('salesman_booker')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>+ Booker / Salesman Login</span>
            </button>
            <button
              type="button"
              onClick={() => openNewCredentialModal('mr_only')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>+ MR Login</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Username</th>
                <th className="py-2.5 px-4">Staff Name &amp; Title</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">Linked MR</th>
                <th className="py-2.5 px-4">Allowed Modules</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {staffCredentials.map((c) => {
                const linkedRep = salesReps.find((r) => r.id === c.repId);
                return (
                  <tr key={c.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">{c.username}</td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900">{c.displayName}</div>
                      <div className="text-[11px] text-slate-500">{c.department} · {c.jobTitle}</div>
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-800">
                      {ROLE_META[c.role]?.label || c.role}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {linkedRep ? `${linkedRep.repName} (${linkedRep.repCode})` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {c.role === 'admin'
                        ? 'All Modules'
                        : c.allowedModules && c.allowedModules.length > 0
                        ? `${c.allowedModules.length} modules`
                        : 'Role Default (No Invoices)'}
                    </td>
                    <td className={`py-2.5 px-4 font-medium ${c.status === 'active' ? 'text-green-700' : 'text-red-700'}`}>
                      {c.status === 'active' ? 'Active' : 'Suspended'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditCredentialModal(c)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-100 rounded"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteCredential(c)}
                          className="p-1 text-red-600 hover:bg-red-50 rounded"
                          title="Delete credential"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {staffCredentials.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                    No Manager or MR username/password accounts created yet. Click <strong>+ Manager Login</strong> or <strong>+ MR / Booker Login</strong> above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recommended App Settings & Approval Guide */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="pb-2 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Recommended App Settings &amp; Approvals (Kis Ko Kia Approval Dena Hai)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Pre-authorize staff Gmail or create username/password logins above, then customize allowed modules per user.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 rounded-lg space-y-1">
            <div className="font-semibold text-slate-900">1. Owner / Admin</div>
            <div className="font-mono text-[11px] text-blue-700">{BOOTSTRAP_ADMIN_EMAIL}</div>
            <p className="text-slate-600">Full Access: User approvals, Invoices Menu (Admin Only), Clean data, Net Cost/Profit, Settings.</p>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg space-y-1">
            <div className="font-semibold text-slate-900">2. Office Manager (e.g. Abdul Rehman)</div>
            <div className="font-mono text-[11px] text-slate-700">Role: Manager · Full Role Default</div>
            <p className="text-slate-600">SSR, Sales Drop/Up Focus, Item List (Cost/%), Doctor % Investments, MR Plan Reports. Invoices blocked.</p>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg space-y-1">
            <div className="font-semibold text-slate-900">3. Accounts / Viewer (e.g. Yasir)</div>
            <div className="font-mono text-[11px] text-slate-700">Role: Employee · Preset: Reports Only</div>
            <p className="text-slate-600">Can view Dashboard, Distribution, Sales Drops &amp; Targets. Invoices, Cost/Profit, and Delete hidden.</p>
          </div>
          <div className="p-3 bg-slate-50 rounded-lg space-y-1">
            <div className="font-semibold text-slate-900">4. Field Bookers / MRs (e.g. Rifaqat)</div>
            <div className="font-mono text-[11px] text-slate-700">Role: Employee · Linked to Sales Rep</div>
            <p className="text-slate-600">Logs in via Username/Password. Sees own Value % &amp; Unit % targets, Sales Drop Focus, 9 AM Hazri &amp; Bookings.</p>
          </div>
        </div>
      </section>

      {/* Quick Provisioning: Abdul Rehman & Yasir + Admin Gmail / Clean Reset */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-700" />
              <span>Quick Team Setup: Abdul Rehman &amp; Yasir</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter their Gmail addresses below. You can also customize exact modules anytime from the table below.
            </p>
          </div>

          <form onSubmit={handleProvisionStaffPair} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff User 1</label>
                <input
                  type="text"
                  readOnly
                  value="Abdul Rehman"
                  className="w-full px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                />
              </div>
              <div className="sm:col-span-6">
                <label className="block text-xs font-medium text-slate-700 mb-1">Abdul Rehman Gmail</label>
                <input
                  type="email"
                  value={abdulEmail}
                  onChange={(e) => setAbdulEmail(e.target.value)}
                  placeholder="abdulrehman...@gmail.com"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                <select
                  value={abdulRole}
                  onChange={(e) => setAbdulRole(e.target.value as UserRole)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="manager">Manager</option>
                  <option value="employee">Employee</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff User 2</label>
                <input
                  type="text"
                  readOnly
                  value="Yasir"
                  className="w-full px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                />
              </div>
              <div className="sm:col-span-6">
                <label className="block text-xs font-medium text-slate-700 mb-1">Yasir Gmail</label>
                <input
                  type="email"
                  value={yasirEmail}
                  onChange={(e) => setYasirEmail(e.target.value)}
                  placeholder="yasir...@gmail.com"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                <select
                  value={yasirRole}
                  onChange={(e) => setYasirRole(e.target.value as UserRole)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="manager">Manager</option>
                  <option value="employee">Employee</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{busy ? 'Saving...' : 'Authorize Abdul Rehman & Yasir'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Clean Old / Al-Harram Data & Admin Gmail Switch */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="pb-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Admin Gmail Switch &amp; Clean Old Data
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Primary Admin is set to <span className="font-mono text-slate-800">{BOOTSTRAP_ADMIN_EMAIL}</span>. Wipe old test data below before or after signing in with {BOOTSTRAP_ADMIN_EMAIL}.
              </p>
            </div>

            <div className="mt-3 text-xs text-slate-600 space-y-1.5">
              <p>Cleaning removes uploaded Sales, Stock, Rates, Targets, MRs, Booker Orders, Investments, Cash Book, Invoices, Customers, and Products.</p>
              <p className="text-slate-500">User accounts, team invites, and audit logs are preserved.</p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            {!confirmCleanStep ? (
              <button
                type="button"
                onClick={() => setConfirmCleanStep(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clean Old Data (Reset)</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={cleaningData}
                  onClick={handleCleanWorkspace}
                  className="px-3 py-2 text-xs font-medium bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-lg"
                >
                  {cleaningData ? 'Cleaning...' : 'Yes, Delete All Old Data'}
                </button>
                <button
                  type="button"
                  disabled={cleaningData}
                  onClick={() => setConfirmCleanStep(false)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out / Switch Gmail</span>
            </button>
          </div>
        </section>
      </div>

      {/* Active Staff Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Department &amp; Title</th>
                <th className="py-3 px-4">Private Contact</th>
                <th className="py-3 px-4">Assigned Role</th>
                <th className="py-3 px-4">Module Access</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Access Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                    Loading staff directory...
                  </td>
                </tr>
              ) : (
                members.map((m) => {
                  const hasCustom = m.role !== 'admin' && Array.isArray(m.allowedModules) && m.allowedModules.length > 0;
                  return (
                    <tr key={m.uid} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">
                          {m.displayName} {m.uid === currentUid && <span className="text-xs text-blue-700">(You)</span>}
                        </div>
                        <div className="font-mono text-xs text-slate-400">{m.uid.slice(0, 12)}</div>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700">
                        {m.department} · {m.jobTitle}
                      </td>
                      <td className="py-2.5 px-4 text-xs">
                        {contactMap[m.uid] ? (
                          <span className="font-mono text-slate-700">{contactMap[m.uid]}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRevealEmail(m.uid)}
                            className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-800 font-medium"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            <span>View Email</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <select
                          disabled={busy || m.uid === currentUid}
                          value={m.role}
                          onChange={(e) => handleRoleUpdate(m, e.target.value as UserRole, m.status)}
                          className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                        >
                          <option value="admin">Admin</option>
                          <option value="manager">Manager</option>
                          <option value="employee">Employee</option>
                        </select>
                      </td>
                      <td className="py-2.5 px-4 text-xs">
                        {m.role === 'admin' ? (
                          <span className="text-slate-600">All Modules (Admin)</span>
                        ) : hasCustom ? (
                          <span className="text-blue-700 font-medium">
                            Limited ({m.allowedModules?.length} modules)
                          </span>
                        ) : (
                          <span className="text-slate-500">Role Default</span>
                        )}
                      </td>
                      <td className={`py-2.5 px-4 text-xs ${m.status === 'active' ? 'text-green-700 font-medium' : 'text-red-700 font-medium'}`}>
                        {m.status === 'active' ? 'Active' : 'Suspended'}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {m.uid !== currentUid ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditMemberAccess(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-100 rounded-md"
                            >
                              <Sliders className="w-3 h-3" />
                              <span>Modules</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleRoleUpdate(m, m.role, m.status === 'active' ? 'suspended' : 'active')
                              }
                              className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                m.status === 'active'
                                  ? 'text-red-700 hover:bg-red-50'
                                  : 'text-green-700 hover:bg-green-50'
                              }`}
                            >
                              {m.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Protected</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Invitations */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Pre-Authorized Email Invitations</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Users signing in with an invited Google email automatically inherit the assigned role and limited modules.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Email</th>
                <th className="py-2.5 px-4">Assigned Role</th>
                <th className="py-2.5 px-4">Allowed Scope</th>
                <th className="py-2.5 px-4">Department · Title</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {invites.map((inv) => (
                <tr key={inv.id}>
                  <td className="py-2.5 px-4 font-mono text-xs text-slate-900">{inv.email}</td>
                  <td className="py-2.5 px-4 text-xs font-medium text-slate-800">{ROLE_META[inv.assignedRole].label}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">
                    {inv.allowedModules && inv.allowedModules.length > 0
                      ? `${inv.allowedModules.length} selected (${inv.allowedModules.join(', ')})`
                      : 'Role Default'}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">{inv.department} · {inv.jobTitle}</td>
                  <td className={`py-2.5 px-4 text-xs ${inv.status === 'pending' ? 'text-amber-700 font-medium' : inv.status === 'accepted' ? 'text-green-700' : 'text-slate-400'}`}>
                    {inv.status}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    {inv.status === 'pending' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          await revokeRoleInvite(actor, inv.id, inv.email);
                          await loadData();
                          setBusy(false);
                        }}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {invites.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    No pending or past role invitations.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* RBAC Permissions Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Shield className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">Enforced Role Permissions Matrix</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Capability</th>
                <th className="py-2.5 px-4">Module</th>
                <th className="py-2.5 px-4 text-center">Admin</th>
                <th className="py-2.5 px-4 text-center">Manager</th>
                <th className="py-2.5 px-4 text-center">Employee</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {PERMISSION_MATRIX.map((row) => (
                <tr key={row.capability}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{row.capability}</td>
                  <td className="py-2.5 px-4 text-slate-500">{row.module}</td>
                  <td className="py-2.5 px-4 text-center">
                    {row.admin ? <Check className="w-4 h-4 text-green-700 mx-auto" /> : <X className="w-4 h-4 text-slate-300 mx-auto" />}
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    {row.manager ? <Check className="w-4 h-4 text-green-700 mx-auto" /> : <X className="w-4 h-4 text-slate-300 mx-auto" />}
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    {row.employee ? <Check className="w-4 h-4 text-green-700 mx-auto" /> : <X className="w-4 h-4 text-slate-300 mx-auto" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invite Modal with Custom Module Selector */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Pre-Authorize Team Member</h3>
              <button type="button" onClick={() => setShowInviteModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateInvite} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Google Email Address</label>
                <input
                  type="email"
                  required
                  maxLength={160}
                  value={inviteForm.email}
                  onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                  placeholder="teammate@gmail.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={inviteForm.assignedRole}
                    onChange={(e) => setInviteForm({ ...inviteForm, assignedRole: e.target.value as UserRole })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="manager">Manager</option>
                    <option value="employee">Employee / Booker</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <input required maxLength={60} value={inviteForm.department} onChange={(e) => setInviteForm({ ...inviteForm, department: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Title / Name</label>
                  <input required maxLength={80} value={inviteForm.jobTitle} onChange={(e) => setInviteForm({ ...inviteForm, jobTitle: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>

              {inviteForm.assignedRole !== 'admin' && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inviteForm.customAccess}
                        onChange={(e) => setInviteForm({ ...inviteForm, customAccess: e.target.checked })}
                      />
                      <span>Restrict to Selected Modules Only (Limited Access)</span>
                    </label>
                  </div>

                  {inviteForm.customAccess && (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInviteForm({ ...inviteForm, allowedModules: [...REPORT_ONLY_MODULES] })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Reports Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setInviteForm({ ...inviteForm, allowedModules: [...BOOKER_ONLY_MODULES] })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Mobile Booker Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setInviteForm({ ...inviteForm, allowedModules: ASSIGNABLE_MODULES.map((m) => m.id) })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Select All
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pt-1">
                        {ASSIGNABLE_MODULES.map((mod) => (
                          <label key={mod.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={inviteForm.allowedModules.includes(mod.id)}
                              onChange={() =>
                                setInviteForm({
                                  ...inviteForm,
                                  allowedModules: toggleModuleInList(inviteForm.allowedModules, mod.id),
                                })
                              }
                            />
                            <span className="truncate">{mod.label}</span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {inviteForm.assignedRole === 'manager' && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg space-y-2">
                  <div className="text-xs font-semibold text-slate-900">
                    Granular CCV Action Permissions
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {ALL_CCV_PERMISSIONS_META.map((perm) => (
                      <label key={perm.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={inviteForm.ccvPermissions.includes(perm.key)}
                          onChange={() =>
                            setInviteForm({
                              ...inviteForm,
                              ccvPermissions: toggleCcvPermInList(inviteForm.ccvPermissions, perm.key),
                            })
                          }
                        />
                        <span className="truncate">{perm.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowInviteModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Creating...' : 'Create Invite'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Existing User Limited Modules Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Customize Access: {editingMember.displayName}</h3>
                <p className="text-xs text-slate-500 mt-0.5">Choose full role access or exact menus this user can open.</p>
              </div>
              <button type="button" onClick={() => setEditingMember(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMemberAccess} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={editMemberForm.role}
                    onChange={(e) => setEditMemberForm({ ...editMemberForm, role: e.target.value as UserRole })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="employee">Employee / Booker</option>
                    <option value="manager">Manager</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={editMemberForm.status}
                    onChange={(e) => setEditMemberForm({ ...editMemberForm, status: e.target.value as UserStatus })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>

              {editMemberForm.role !== 'admin' && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="flex items-center gap-4 text-xs font-medium">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={!editMemberForm.customAccess}
                        onChange={() => setEditMemberForm({ ...editMemberForm, customAccess: false })}
                      />
                      <span>Full Role Default</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={editMemberForm.customAccess}
                        onChange={() => setEditMemberForm({ ...editMemberForm, customAccess: true })}
                      />
                      <span>Custom Limited Modules</span>
                    </label>
                  </div>

                  {editMemberForm.customAccess && (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditMemberForm({ ...editMemberForm, allowedModules: [...REPORT_ONLY_MODULES] })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Reports Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditMemberForm({ ...editMemberForm, allowedModules: [...BOOKER_ONLY_MODULES] })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Mobile Booker Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditMemberForm({ ...editMemberForm, allowedModules: ASSIGNABLE_MODULES.map((m) => m.id) })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          All Operations
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pt-1">
                        {ASSIGNABLE_MODULES.map((mod) => (
                          <label key={mod.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editMemberForm.allowedModules.includes(mod.id)}
                              onChange={() =>
                                setEditMemberForm({
                                  ...editMemberForm,
                                  allowedModules: toggleModuleInList(editMemberForm.allowedModules, mod.id),
                                })
                              }
                            />
                            <span className="truncate">{mod.label}</span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {editMemberForm.role === 'manager' && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg space-y-2">
                  <div className="text-xs font-semibold text-slate-900">
                    Granular CCV Action Permissions
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {ALL_CCV_PERMISSIONS_META.map((perm) => (
                      <label key={perm.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editMemberForm.ccvPermissions.includes(perm.key)}
                          onChange={() =>
                            setEditMemberForm({
                              ...editMemberForm,
                              ccvPermissions: toggleCcvPermInList(editMemberForm.ccvPermissions, perm.key),
                            })
                          }
                        />
                        <span className="truncate">{perm.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setEditingMember(null)} className="px-4 py-2 text-sm font-medium text-slate-600">Cancel</button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : 'Save Access'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Staff Username & Password Modal */}
      {showCredModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {editingCred ? `Edit Login: ${editingCred.username}` : 'Create Username & Password Account'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Staff can sign in directly on the shared link with this username &amp; password.
                </p>
              </div>
              <button type="button" onClick={() => setShowCredModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCredential} className="mt-4 space-y-3">
              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {errorMsg}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
                  <input
                    required
                    minLength={3}
                    maxLength={40}
                    value={credForm.username}
                    onChange={(e) => setCredForm({ ...credForm, username: e.target.value })}
                    placeholder="e.g. manager.abdul or mr.rifaqat"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Password {editingCred ? '(leave blank to keep)' : '(min 6 chars)'}
                  </label>
                  <input
                    type="password"
                    required={!editingCred}
                    minLength={editingCred ? 0 : 6}
                    maxLength={128}
                    value={credForm.password}
                    onChange={(e) => setCredForm({ ...credForm, password: e.target.value })}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Display Name</label>
                  <input
                    required
                    maxLength={100}
                    value={credForm.displayName}
                    onChange={(e) => setCredForm({ ...credForm, displayName: e.target.value })}
                    placeholder="e.g. Abdul Rehman / Rifaqat Ali"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Link to Sales Rep (Optional MR)</label>
                  <select
                    value={credForm.repId}
                    onChange={(e) => setCredForm({ ...credForm, repId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Not Linked / Office Staff --</option>
                    {salesReps.map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {rep.repName} ({rep.repCode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={credForm.role}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setCredForm({
                        ...credForm,
                        role: nextRole,
                        customAccess: nextRole === 'employee',
                        allowedModules:
                          nextRole === 'employee'
                            ? [...BOOKER_ONLY_MODULES]
                            : ASSIGNABLE_MODULES.map((m) => m.id),
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="manager">Manager</option>
                    <option value="employee">MR / Employee</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <input
                    required
                    maxLength={60}
                    value={credForm.department}
                    onChange={(e) => setCredForm({ ...credForm, department: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={credForm.status}
                    onChange={(e) => setCredForm({ ...credForm, status: e.target.value as UserStatus })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>

              {credForm.role === 'employee' && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2.5 text-xs text-emerald-950">
                  <div>
                    <strong>Field Staff Access (Booker / Salesman vs MR):</strong> Select exactly what this user can open. Profit &amp; Loss, Item Cost, Inventory, Sales Invoices, Cash Book, and Admin pages remain strictly blocked.
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setCredForm({
                          ...credForm,
                          department: 'Sales & Booking',
                          jobTitle: credForm.jobTitle === 'Medical Sales Rep' ? 'Booker / Salesman' : credForm.jobTitle,
                          customAccess: true,
                          allowedModules: [...BOOKER_PORTAL_ONLY_MODULES],
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold bg-blue-600 text-white rounded-md hover:bg-blue-700"
                    >
                      Booker / Salesman Portal Only
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCredForm({
                          ...credForm,
                          department: 'Field Sales (MR)',
                          jobTitle: credForm.jobTitle === 'Booker / Salesman' ? 'Medical Sales Rep' : credForm.jobTitle,
                          customAccess: true,
                          allowedModules: [...MR_PORTAL_ONLY_MODULES],
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-emerald-300 text-emerald-900 rounded-md hover:bg-emerald-100"
                    >
                      MR Portal Only (Targets &amp; Hazri)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCredForm({
                          ...credForm,
                          department: 'Store & Office',
                          jobTitle: credForm.jobTitle || 'Store / Office Staff',
                          customAccess: true,
                          allowedModules: ['office_geofence_hazri'],
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800"
                    >
                      Store / Office (Hazri Only)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCredForm({
                          ...credForm,
                          customAccess: true,
                          allowedModules: [...BOOKER_ONLY_MODULES],
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-100"
                    >
                      Both (Booker + MR)
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    {FIELD_STAFF_MODULES.map((mod) => (
                      <label key={mod.id} className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer bg-white/80 px-2 py-1.5 rounded border border-emerald-200/80">
                        <input
                          type="checkbox"
                          checked={credForm.allowedModules.includes(mod.id)}
                          onChange={() =>
                            setCredForm({
                              ...credForm,
                              customAccess: true,
                              allowedModules: toggleModuleInList(credForm.allowedModules, mod.id),
                            })
                          }
                        />
                        <span className="truncate font-medium">{mod.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {credForm.role === 'manager' && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="flex items-center gap-4 text-xs font-medium">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={!credForm.customAccess}
                        onChange={() => setCredForm({ ...credForm, customAccess: false })}
                      />
                      <span>Full Role Default (No Invoices)</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={credForm.customAccess}
                        onChange={() => setCredForm({ ...credForm, customAccess: true })}
                      />
                      <span>Custom Selected Modules</span>
                    </label>
                  </div>

                  {credForm.customAccess && (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCredForm({
                              ...credForm,
                              role: 'manager',
                              department: 'Warehouse',
                              jobTitle: credForm.jobTitle || 'Warehouse Team',
                              allowedModules: [...WAREHOUSE_ONLY_MODULES],
                              ccvPermissions: [...WAREHOUSE_CCV_PERMISSIONS],
                            })
                          }
                          title="Includes Warehouse GRN Receipts, Expiry Intimation, Physical Stock, CCV Queue, Pending Handover, Handed Over, List & Reports. Blocks New CCV creation."
                          className="px-2 py-1 text-[11px] font-semibold bg-amber-50 border border-amber-300 text-amber-900 rounded-md hover:bg-amber-100"
                        >
                          Warehouse Portal (No CCV Create)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCredForm({
                              ...credForm,
                              role: 'employee',
                              department: 'Field Sales',
                              jobTitle: credForm.jobTitle || 'Salesman',
                              allowedModules: [...BOOKER_ONLY_MODULES],
                            })
                          }
                          title="Booking (QTY only), Sales Returns & Cash Recovery — NO Invoicing allowed."
                          className="px-2 py-1 text-[11px] font-semibold bg-blue-50 border border-blue-300 text-blue-900 rounded-md hover:bg-blue-100"
                        >
                          Salesman Mobile (Book+Return+Recovery)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCredForm({
                              ...credForm,
                              role: 'manager',
                              department: 'Computer Operator',
                              jobTitle: credForm.jobTitle || 'Computer Operator',
                              allowedModules: [...OPERATOR_APPROVAL_MODULES],
                            })
                          }
                          title="Approve Salesman Bookings, Returns & Cash Recoveries — NO Sales Invoicing."
                          className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-md hover:bg-emerald-100"
                        >
                          Computer Operator (Approvals)
                        </button>
                        <button
                          type="button"
                          onClick={() => setCredForm({ ...credForm, allowedModules: [...REPORT_ONLY_MODULES] })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Reports Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setCredForm({ ...credForm, allowedModules: ASSIGNABLE_MODULES.map((m) => m.id) })}
                          className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Select All
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pt-1">
                        {ASSIGNABLE_MODULES.map((mod) => (
                          <label key={mod.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={credForm.allowedModules.includes(mod.id)}
                              onChange={() =>
                                setCredForm({
                                  ...credForm,
                                  allowedModules: toggleModuleInList(credForm.allowedModules, mod.id),
                                })
                              }
                            />
                            <span className="truncate">{mod.label}</span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-900">
                      Granular CCV Action Permissions
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {ALL_CCV_PERMISSIONS_META.map((perm) => (
                        <label key={perm.key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={credForm.ccvPermissions.includes(perm.key)}
                            onChange={() =>
                              setCredForm({
                                ...credForm,
                                ccvPermissions: toggleCcvPermInList(credForm.ccvPermissions, perm.key),
                              })
                            }
                          />
                          <span className="truncate">{perm.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowCredModal(false)} className="px-4 py-2 text-sm font-medium text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={busy} className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg">
                  {busy ? 'Saving...' : editingCred ? 'Update Login' : 'Create Login'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
