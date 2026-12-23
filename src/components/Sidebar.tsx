import {
  LayoutDashboard,
  BarChart3,
  Target,
  Stethoscope,
  BookOpen,
  Calculator,
  FileSpreadsheet,
  Package,
  Truck,
  Wallet,
  Users,
  ShieldAlert,
  Settings,
  LogOut,
  X,
  UserCheck,
  Smartphone,
  MapPin,
  Database,
  ClipboardList,
  TrendingDown,
  ListOrdered,
  Keyboard,
  Receipt,
  Layers,
  Landmark,
  FileCheck2,
  ChevronDown,
  ChevronRight,
  PackageCheck,
  Clock,
  FilePlus2,
  ListChecks,
  FileWarning,
  Warehouse,
  Wifi,
  WifiOff,
  RefreshCw,
  ArrowUpRight,
  Building2,
  BadgePercent,
  CalendarClock,
  AlertTriangle,
  FileBadge2,
  ShoppingCart,
  RotateCcw,
  ThermometerSnowflake,
  Ban,
  PackageX,
  CreditCard,
  Fuel,
  PhoneCall,
  Sparkles,
  Award,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ALL_MODULES_META, CCVMenuLabel, ModuleId, UserRole } from '../types/erp';
import { canAccessModule, ROLE_META } from '../lib/rbac';
import { useAuth } from '../context/AuthContext';
import { APP_BUILD_NUMBER, APP_REVISION_LABEL, resolveBrandIdentity } from '../lib/version';

interface SidebarProps {
  activeModule: ModuleId;
  onSelectModule: (mod: ModuleId) => void;
  erpName?: string;
  companyName: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  shortcutMap?: Record<ModuleId, string>;
  onOpenShortcuts?: () => void;
  ccvLabel?: CCVMenuLabel;
  unreadCcvNotifCount?: number;
  expiryAlertCount?: number;
  hasExpiredStock?: boolean;
  licenseAlertCount?: number;
  hasExpiredLicense?: boolean;
  pendingReturnCount?: number;
  activeRecallCount?: number;
  damageHoldCount?: number;
  isOnline?: boolean;
  pendingOutboxCount?: number;
  syncingOutbox?: boolean;
  lastSyncedAt?: string | null;
  onSyncNow?: () => Promise<void> | void;
}

interface NavItem {
  id: ModuleId;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'Operations' | 'Governance';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, group: 'Operations' },
  { id: 'distribution', label: 'Distribution & Reports', icon: BarChart3, group: 'Operations' },
  { id: 'ssr', label: 'SSR Report (Sales & Stock)', icon: ClipboardList, group: 'Operations' },
  { id: 'sales_drops', label: 'Sales Drop & Up Focus', icon: TrendingDown, group: 'Operations' },
  { id: 'items', label: 'Item List (Code/TP/Cost/%)', icon: ListOrdered, group: 'Operations' },
  { id: 'targets', label: 'Customer Targets', icon: Target, group: 'Operations' },
  { id: 'mr_targets', label: 'MR & Rep Targets', icon: UserCheck, group: 'Operations' },
  { id: 'investments', label: 'Investments & Doctors', icon: Stethoscope, group: 'Operations' },
  { id: 'cashbook', label: 'Cash Book', icon: BookOpen, group: 'Operations' },
  { id: 'payment_out', label: 'Payment Out', icon: ArrowUpRight, group: 'Operations' },
  { id: 'banks', label: 'Banks & Ledgers', icon: Building2, group: 'Operations' },
  { id: 'party_ledger', label: 'Party Balance Ledger', icon: Landmark, group: 'Operations' },
  { id: 'cash_receipt', label: 'Cash Receipt Single', icon: Receipt, group: 'Operations' },
  { id: 'invoice_receipt', label: 'Invoice Cash Receipt', icon: Receipt, group: 'Operations' },
  { id: 'cash_summary_multi', label: 'CASH SUMMARY MULTIPLE', icon: Layers, group: 'Operations' },
  { id: 'recovery_reports', label: 'Recovery & Balance Reports', icon: BarChart3, group: 'Operations' },
  { id: 'salary_slips', label: 'MR Salary Slip', icon: FileCheck2, group: 'Operations' },
  { id: 'profit', label: 'Profit & Loss (Bonus Net)', icon: Calculator, group: 'Operations' },
  { id: 'sales', label: 'Sales & Invoices', icon: FileSpreadsheet, group: 'Operations' },
  { id: 'tax_register', label: 'Tax Register (WHT)', icon: Landmark, group: 'Operations' },
  { id: 'booker', label: 'My Targets & CP Hazri', icon: Smartphone, group: 'Operations' },
  { id: 'mr_sales', label: 'MR Sales (Area / Party)', icon: BarChart3, group: 'Operations' },
  { id: 'tracking', label: 'Live Map & Attendance Sheet', icon: MapPin, group: 'Operations' },
  { id: 'inventory', label: 'Inventory', icon: Package, group: 'Operations' },
  { id: 'procurement', label: 'Purchases & GRN', icon: Truck, group: 'Operations' },
  { id: 'claims', label: 'Customer Claims', icon: FileCheck2, group: 'Operations' },
  { id: 'claim_settlements', label: 'Claim Settlement / Stock', icon: PackageCheck, group: 'Operations' },
  { id: 'sales_offers', label: 'Offers & Approvals', icon: BadgePercent, group: 'Operations' },
  { id: 'expiry_offers', label: 'Expiry / Batch Offers', icon: CalendarClock, group: 'Operations' },
  { id: 'short_expiry', label: 'Expired / Short Expiry', icon: AlertTriangle, group: 'Operations' },
  { id: 'license_alerts', label: 'Drug License & Form-9', icon: FileBadge2, group: 'Operations' },
  { id: 'reorder_planner', label: 'Auto Reorder Suggestions', icon: ShoppingCart, group: 'Operations' },
  { id: 'returns_hub', label: 'Sales & Company Returns', icon: RotateCcw, group: 'Operations' },
  { id: 'damage_stock', label: 'Damage Stock & Transfer Out', icon: PackageX, group: 'Operations' },
  { id: 'pdc_tracker', label: 'PDC / Cheque Tracker', icon: Landmark, group: 'Operations' },
  { id: 'aging_profit', label: 'Aging & Route Profit', icon: Clock, group: 'Operations' },
  { id: 'finance', label: 'Finance & Expenses', icon: Wallet, group: 'Operations' },
  { id: 'pdc_register', label: 'PDC Cheques Register', icon: CreditCard, group: 'Operations' },
  { id: 'deep_accounting', label: 'Deep Accounting & Budgets', icon: BookOpen, group: 'Operations' },
  { id: 'hr_payroll_suite', label: 'HR, Loans & Commissions', icon: Award, group: 'Operations' },
  { id: 'fleet_compliance', label: 'Fleet, Certs & Narcotics', icon: Fuel, group: 'Operations' },
  { id: 'followup_claims_sla', label: 'Follow-Ups & Claim SLA', icon: PhoneCall, group: 'Operations' },
  { id: 'smart_analytics', label: 'Analytics & Report Builder', icon: Sparkles, group: 'Operations' },
  { id: 'team', label: 'Team & Access', icon: Users, group: 'Governance' },
  { id: 'compliance_log', label: 'Cold-Chain & Narcotics', icon: ThermometerSnowflake, group: 'Governance' },
  { id: 'batch_recall', label: 'Batch Recall & Quarantine', icon: Ban, group: 'Governance' },
  { id: 'audit', label: 'Audit Trail', icon: ShieldAlert, group: 'Governance' },
  { id: 'backup', label: 'Auto-Backup (30m)', icon: Database, group: 'Governance' },
  { id: 'settings', label: 'Org Settings', icon: Settings, group: 'Governance' },
];

const CCV_MODULE_SET = new Set<ModuleId>([
  'ccv_new',
  'ccv_list',
  'ccv_pending',
  'ccv_handed_over',
  'ccv_reports',
  'ccv_unassigned',
  'ccv_warehouse',
]);

const SALESMAN_MODULE_SET = new Set<ModuleId>([
  'salesman_new',
  'salesman_list',
  'salesman_reports',
]);

export function Sidebar({
  activeModule,
  onSelectModule,
  erpName,
  companyName,
  mobileOpen,
  onCloseMobile,
  shortcutMap,
  onOpenShortcuts,
  ccvLabel = 'CCV',
  unreadCcvNotifCount = 0,
  expiryAlertCount = 0,
  hasExpiredStock = false,
  licenseAlertCount = 0,
  hasExpiredLicense = false,
  pendingReturnCount = 0,
  activeRecallCount = 0,
  damageHoldCount = 0,
  isOnline = true,
  pendingOutboxCount = 0,
  syncingOutbox = false,
  lastSyncedAt = null,
  onSyncNow,
}: SidebarProps) {
  const { profile, effectiveRole, simulatedRole, setSimulatedRole, logout } = useAuth();
  const [ccvOpen, setCcvOpen] = useState(true);
  const [salesmanOpen, setSalesmanOpen] = useState(true);

  useEffect(() => {
    if (CCV_MODULE_SET.has(activeModule)) {
      setCcvOpen(true);
    }
    if (SALESMAN_MODULE_SET.has(activeModule)) {
      setSalesmanOpen(true);
    }
  }, [activeModule]);

  const salesmanItems: Array<{ id: ModuleId; label: string; icon: typeof Users }> = [
    { id: 'salesman_new', label: 'New Salesman', icon: UserCheck },
    { id: 'salesman_list', label: 'Salesman List', icon: Users },
    { id: 'salesman_reports', label: 'Salesman Reports', icon: BarChart3 },
  ];

  const ccvItems: Array<{ id: ModuleId; label: string; icon: typeof FilePlus2 }> = [
    { id: 'ccv_new', label: `New ${ccvLabel}`, icon: FilePlus2 },
    { id: 'ccv_list', label: `${ccvLabel} List`, icon: ListChecks },
    { id: 'ccv_pending', label: 'Pending Handover', icon: Clock },
    { id: 'ccv_handed_over', label: 'Handed Over', icon: PackageCheck },
    { id: 'ccv_reports', label: `${ccvLabel} Reports`, icon: BarChart3 },
    { id: 'ccv_unassigned', label: 'Unassigned Invoices', icon: FileWarning },
    { id: 'ccv_warehouse', label: 'Warehouse Queue', icon: Warehouse },
  ];

  const customModules = profile?.role !== 'admin' ? profile?.allowedModules : undefined;
  const visibleItems = NAV_ITEMS.filter((item) => canAccessModule(effectiveRole, item.id, customModules));
  const visibleSalesmanItems = salesmanItems.filter((item) => canAccessModule(effectiveRole, item.id, customModules));
  const visibleCcvItems = ccvItems.filter((item) => canAccessModule(effectiveRole, item.id, customModules));
  const opsItems = visibleItems.filter((i) => i.group === 'Operations');
  const govItems = visibleItems.filter((i) => i.group === 'Governance');
  const brand = resolveBrandIdentity({ erpName, companyName });

  const content = (
    <div className="h-full flex flex-col bg-white border-r border-slate-200 w-[252px] select-none">
      {/* Brand header */}
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 bg-slate-900 text-white">
        <div className="min-w-0">
          <div className="font-display text-xs font-bold tracking-wide truncate">
            {brand.softwareName}
          </div>
          <div className="text-[11px] text-slate-300 truncate mt-0.5">
            {brand.companyName}
          </div>
          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
            {APP_REVISION_LABEL} · Build #{APP_BUILD_NUMBER} · {ROLE_META[effectiveRole].label}
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation links */}
      <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6" aria-label="Primary modules">
        <div>
          <div className="px-2.5 mb-2 text-xs font-semibold text-slate-400">
            Operations
          </div>
          <div className="space-y-1">
            {opsItems.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              const shortKey = shortcutMap?.[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectModule(item.id);
                    onCloseMobile();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white font-medium'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {item.id === 'short_expiry' && expiryAlertCount > 0 && (
                      <span
                        title={hasExpiredStock ? 'Expired & short-expiry stock reminder' : 'Short-expiry stock reminder'}
                        className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white ${
                          hasExpiredStock ? 'bg-rose-600' : 'bg-amber-500'
                        }`}
                      >
                        {expiryAlertCount}
                      </span>
                    )}
                    {item.id === 'license_alerts' && licenseAlertCount > 0 && (
                      <span
                        title={hasExpiredLicense ? 'Expired Drug License / Form-9 alert' : 'Drug License / Form-9 expiring soon'}
                        className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white ${
                          hasExpiredLicense ? 'bg-rose-600' : 'bg-amber-500'
                        }`}
                      >
                        {licenseAlertCount}
                      </span>
                    )}
                    {item.id === 'returns_hub' && pendingReturnCount > 0 && (
                      <span
                        title="Pending return pickups awaiting warehouse verification"
                        className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white bg-amber-500"
                      >
                        {pendingReturnCount}
                      </span>
                    )}
                    {item.id === 'damage_stock' && damageHoldCount > 0 && (
                      <span
                        title="Damaged stock held for Transfer Out (excluded from Sales Invoices)"
                        className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white bg-rose-600"
                      >
                        {damageHoldCount}
                      </span>
                    )}
                    {shortKey && (
                      <kbd
                        className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                          active ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {shortKey}
                      </kbd>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {visibleSalesmanItems.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setSalesmanOpen((v) => !v)}
              aria-expanded={salesmanOpen}
              className="w-full px-2.5 mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <span>Salesman</span>
              {salesmanOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {salesmanOpen && (
              <div className="space-y-1">
                {visibleSalesmanItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectModule(item.id);
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center gap-3 px-2.5 py-2 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 text-white font-medium'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {visibleCcvItems.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setCcvOpen((v) => !v)}
              aria-expanded={ccvOpen}
              className="w-full px-2.5 mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <span className="flex items-center gap-2">
                <span>{ccvLabel} &amp; Dispatch</span>
                {unreadCcvNotifCount > 0 && (
                  <span className="px-1.5 py-0.2 text-[10px] font-mono font-bold bg-amber-100 text-amber-900 rounded">
                    {unreadCcvNotifCount}
                  </span>
                )}
              </span>
              {ccvOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {ccvOpen && (
              <div className="space-y-1">
                {visibleCcvItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  const shortKey = shortcutMap?.[item.id];
                  const showNotifBadge = item.id === 'ccv_warehouse' && unreadCcvNotifCount > 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectModule(item.id);
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 text-white font-medium'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        {showNotifBadge && (
                          <span className="px-1.5 py-0.2 text-[10px] font-mono font-bold bg-amber-500 text-white rounded">
                            {unreadCcvNotifCount}
                          </span>
                        )}
                        {shortKey && (
                          <kbd
                            className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                              active ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {shortKey}
                          </kbd>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {govItems.length > 0 && (
          <div>
            <div className="px-2.5 mb-2 text-xs font-semibold text-slate-400">
              Governance
            </div>
            <div className="space-y-1">
              {govItems.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const shortKey = shortcutMap?.[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectModule(item.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 text-white font-medium'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      {item.id === 'batch_recall' && activeRecallCount > 0 && (
                        <span
                          title="Active batch recalls / quarantined batches"
                          className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white bg-rose-600"
                        >
                          {activeRecallCount}
                        </span>
                      )}
                      {shortKey && (
                        <kbd
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                            active ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {shortKey}
                        </kbd>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      {onOpenShortcuts && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => {
              onOpenShortcuts();
              onCloseMobile();
            }}
            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg"
          >
            <span className="inline-flex items-center gap-2">
              <Keyboard className="w-3.5 h-3.5 text-slate-500" />
              <span>Short Keys Setup</span>
            </span>
            <kbd className="font-mono text-[10px] px-1.5 py-0.5 bg-white border border-slate-300 rounded text-slate-600">
              ?
            </kbd>
          </button>
        </div>
      )}

      {/* Admin Role View Simulator */}
      {profile?.role === 'admin' && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50">
          <label htmlFor="role-preview-select" className="block text-xs font-medium text-slate-600 mb-1.5">
            Preview Role Workspace
          </label>
          <select
            id="role-preview-select"
            value={simulatedRole ?? 'admin'}
            onChange={(e) => {
              const next = e.target.value as UserRole;
              const resolved = next === 'admin' ? null : next;
              setSimulatedRole(resolved);
              if (!canAccessModule(next, activeModule)) {
                const firstMod = ALL_MODULES_META.find((m) => canAccessModule(next, m.id))?.id || 'dashboard';
                onSelectModule(firstMod);
              }
            }}
            className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="admin">Admin (Actual)</option>
            <option value="manager">Simulate Manager</option>
            <option value="employee">Simulate Employee</option>
          </select>
        </div>
      )}

      {/* Connectivity & Cloud Sync Status */}
      <div className="px-3 py-2.5 border-t border-slate-200 bg-slate-50/80 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${
              isOnline ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5 shrink-0" /> : <WifiOff className="w-3.5 h-3.5 shrink-0" />}
            <span>{isOnline ? 'Online' : 'Offline Mode'}</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap">
            {pendingOutboxCount > 0 ? `${pendingOutboxCount} pending` : 'Synced'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
            {lastSyncedAt
              ? `Last: ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : 'Not synced'}
          </span>
          {onSyncNow && (
            <button
              type="button"
              onClick={() => void onSyncNow()}
              disabled={!isOnline || syncingOutbox}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3 h-3 shrink-0 ${syncingOutbox ? 'animate-spin' : ''}`} />
              <span>{syncingOutbox ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Profile Footer */}
      <div className="p-4 border-t border-slate-200 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-slate-900 truncate">
            {profile?.displayName || 'Staff Member'}
          </div>
          <div className="text-xs text-slate-500 truncate">
            {profile?.department} · <span className="font-mono">{profile?.role}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={logout}
          title="Sign out"
          aria-label="Sign out"
          className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0 print:hidden">
        {content}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
