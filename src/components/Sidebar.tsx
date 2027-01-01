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
  Mail,
  ShieldCheck,
  FileArchive,
  GitCompare,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ALL_MODULES_META, CCVMenuLabel, ModuleId, UserRole } from '../types/erp';
import { canAccessModule } from '../lib/rbac';
import { useAuth } from '../context/AuthContext';
import { resolveBrandIdentity } from '../lib/version';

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
  pendingTransferOutCount?: number;
  activeRecallCount?: number;
  damageHoldCount?: number;
  warehouseReceiptsForwardedCount?: number;
  isOnline?: boolean;
  pendingOutboxCount?: number;
  syncingOutbox?: boolean;
  lastSyncedAt?: string | null;
  onSyncNow?: () => Promise<void> | void;
  portalReadOnly?: boolean;
}

interface MenuItemDef {
  id: ModuleId;
  label: string;
  icon: typeof LayoutDashboard;
  subGroup?: string;
}

interface MenuCategoryDef {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  items: MenuItemDef[];
}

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
  pendingTransferOutCount = 0,
  activeRecallCount = 0,
  damageHoldCount = 0,
  warehouseReceiptsForwardedCount = 0,
  isOnline = true,
  syncingOutbox = false,
  onSyncNow,
  portalReadOnly = false,
}: SidebarProps) {
  const { profile, effectiveRole, simulatedRole, setSimulatedRole, logout } = useAuth();
  const [openCategoryId, setOpenCategoryId] = useState<string | null>(null);
  const [mobileExpandedId, setMobileExpandedId] = useState<string>('accounts');
  const navRef = useRef<HTMLDivElement>(null);

  const customModules = profile?.role !== 'admin' ? profile?.allowedModules : undefined;
  const brand = resolveBrandIdentity({ erpName, companyName });

  const categories: MenuCategoryDef[] = [
    {
      id: 'sales',
      label: 'Sales & Dispatch',
      icon: FileSpreadsheet,
      items: [
        { id: 'sales', label: 'Sales & Invoices', icon: FileSpreadsheet, subGroup: 'Sales & Claims' },
        { id: 'sales_offers', label: 'Offers & Approvals', icon: BadgePercent, subGroup: 'Sales & Claims' },
        { id: 'expiry_offers', label: 'Expiry / Batch Offers', icon: CalendarClock, subGroup: 'Sales & Claims' },
        { id: 'claims', label: 'Customer Claims', icon: FileCheck2, subGroup: 'Sales & Claims' },
        { id: 'claim_settlements', label: 'Claim Settlement / Stock', icon: PackageCheck, subGroup: 'Sales & Claims' },
        { id: 'returns_hub', label: 'Sales Return (SRN)', icon: RotateCcw, subGroup: 'Sales & Claims' },
        { id: 'transfer_out', label: 'Transfer Out (Company Return)', icon: ArrowUpRight, subGroup: 'Sales & Claims' },
        { id: 'damage_stock', label: 'Damage Stock & Transfer Out', icon: PackageX, subGroup: 'Sales & Claims' },
        { id: 'salesman_booker', label: 'Salesman + Booker Hub', icon: Users, subGroup: 'Salesman' },
        { id: 'salesman_portal', label: 'Booker / Salesman Portal', icon: Smartphone, subGroup: 'Salesman' },
        { id: 'salesman_new', label: 'New Salesman', icon: UserCheck, subGroup: 'Salesman' },
        { id: 'salesman_list', label: 'Salesman List', icon: Users, subGroup: 'Salesman' },
        { id: 'salesman_reports', label: 'Salesman Reports', icon: BarChart3, subGroup: 'Salesman' },
        { id: 'ccv_new', label: `New ${ccvLabel}`, icon: FilePlus2, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'ccv_list', label: `${ccvLabel} List`, icon: ListChecks, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'ccv_pending', label: 'Pending Handover', icon: Clock, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'ccv_handed_over', label: 'Handed Over', icon: PackageCheck, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'ccv_reports', label: `${ccvLabel} Reports`, icon: BarChart3, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'ccv_unassigned', label: 'Unassigned Invoices', icon: FileWarning, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'ccv_warehouse', label: 'Warehouse Queue', icon: Warehouse, subGroup: `${ccvLabel} & Dispatch` },
        { id: 'item_ledger', label: 'Item Ledger (Batch/Exp/Bonus)', icon: FileSpreadsheet, subGroup: `${ccvLabel} & Dispatch` },
      ],
    },
    {
      id: 'accounts',
      label: 'Accounts & Finance',
      icon: Wallet,
      items: [
        { id: 'cashbook', label: 'Cash Book', icon: BookOpen, subGroup: 'Cash & Recovery' },
        { id: 'payment_out', label: 'Payment Out', icon: ArrowUpRight, subGroup: 'Cash & Recovery' },
        { id: 'cash_receipt', label: 'Cash Receipt Single', icon: Receipt, subGroup: 'Cash & Recovery' },
        { id: 'invoice_receipt', label: 'Invoice Cash Receipt', icon: Receipt, subGroup: 'Cash & Recovery' },
        { id: 'cash_summary_multi', label: 'CASH SUMMARY MULTIPLE', icon: Layers, subGroup: 'Cash & Recovery' },
        { id: 'recovery_reports', label: 'Recovery & Balance Reports', icon: BarChart3, subGroup: 'Cash & Recovery' },
        { id: 'banks', label: 'Banks & Ledgers', icon: Building2, subGroup: 'Ledgers & Banking' },
        { id: 'party_ledger', label: 'Party Balance Ledger', icon: Landmark, subGroup: 'Ledgers & Banking' },
        { id: 'pdc_tracker', label: 'PDC / Cheque Tracker', icon: Landmark, subGroup: 'Ledgers & Banking' },
        { id: 'pdc_register', label: 'PDC Cheques Register', icon: CreditCard, subGroup: 'Ledgers & Banking' },
        { id: 'finance', label: 'Finance & Expenses', icon: Wallet, subGroup: 'Accounting & Profit' },
        { id: 'deep_accounting', label: 'Capital, JV & Trial Balance', icon: BookOpen, subGroup: 'Accounting & Profit' },
        { id: 'profit', label: 'Profit & Loss (Bonus Net)', icon: Calculator, subGroup: 'Accounting & Profit' },
        { id: 'tax_register', label: 'Tax Register (WHT)', icon: Landmark, subGroup: 'Accounting & Profit' },
        { id: 'investments', label: 'Investments & Doctors', icon: Stethoscope, subGroup: 'Accounting & Profit' },
        { id: 'investor_portal', label: 'Investor Profiles & Profit', icon: Users, subGroup: 'Accounting & Profit' },
      ],
    },
    {
      id: 'stock',
      label: 'Stock & Purchase',
      icon: Package,
      items: [
        { id: 'inventory', label: 'Inventory', icon: Package },
        { id: 'warehouse_receipts', label: 'Warehouse GRN Receipts & Expiry', icon: ClipboardList },
        { id: 'procurement', label: 'Purchases & GRN', icon: Truck },
        { id: 'items', label: 'Item List (Code/TP/Cost/%)', icon: ListOrdered },
        { id: 'reorder_planner', label: 'Auto Reorder Suggestions', icon: ShoppingCart },
        { id: 'short_expiry', label: 'Expired / Short Expiry', icon: AlertTriangle },
        { id: 'license_alerts', label: 'Drug License & Form-9', icon: FileBadge2 },
      ],
    },
    {
      id: 'reports',
      label: 'Reports & Analytics',
      icon: BarChart3,
      items: [
        { id: 'devotech_reports', label: 'Devotech Reports Portal', icon: BarChart3 },
        { id: 'distribution', label: 'Distribution & Reports', icon: BarChart3 },
        { id: 'ssr', label: 'SSR Report (Sales & Stock)', icon: ClipboardList },
        { id: 'sales_drops', label: 'Sales Drop & Up Focus', icon: TrendingDown },
        { id: 'aging_profit', label: 'Aging & Route Profit', icon: Clock },
        { id: 'smart_analytics', label: 'Analytics & Report Builder', icon: Sparkles },
        { id: 'followup_claims_sla', label: 'Follow-Ups & Claim SLA', icon: PhoneCall },
        { id: 'automail_policy', label: 'AutoMail Policy (Daily SSR)', icon: Mail },
        { id: 'loss_prevention_hub', label: 'Loss Prevention & Alerts', icon: ShieldAlert },
        { id: 'discount_claim_report', label: 'Discount Claim Report', icon: FileSpreadsheet },
        { id: 'sas_export', label: 'SAS Data Export (ZIP)', icon: FileArchive },
      ],
    },
    {
      id: 'field',
      label: 'Field, Targets & HR',
      icon: Target,
      items: [
        { id: 'targets', label: 'Customer Targets', icon: Target },
        { id: 'mr_targets', label: 'MR & Rep Targets', icon: UserCheck },
        { id: 'booker', label: 'MR Portal (Targets & Hazri)', icon: Smartphone },
        { id: 'mr_sales', label: 'MR Sales (Area / Party)', icon: BarChart3 },
        { id: 'field_recovery', label: 'Field Recovery & Approvals', icon: Receipt },
        { id: 'tracking', label: 'Live Map & Attendance Sheet', icon: MapPin },
        { id: 'office_geofence_hazri', label: 'Store & Office Geofence Hazri', icon: MapPin },
        { id: 'salary_slips', label: 'MR Salary Slip', icon: FileCheck2 },
        { id: 'hr_payroll_suite', label: 'HR, Loans & Commissions', icon: Award },
        { id: 'employee_joining', label: 'Employee Joining Form', icon: FileCheck2 },
      ],
    },
    {
      id: 'admin',
      label: 'Admin & Settings',
      icon: Settings,
      items: [
        { id: 'credit_policy', label: 'Credit Limits & Closing Day', icon: ShieldCheck },
        { id: 'team', label: 'Team & Access', icon: Users },
        { id: 'compliance_log', label: 'Cold-Chain & Narcotics', icon: ThermometerSnowflake },
        { id: 'batch_recall', label: 'Batch Recall & Quarantine', icon: Ban },
        { id: 'fleet_compliance', label: 'Fleet, Certs & Narcotics', icon: Fuel },
        { id: 'audit', label: 'Audit Trail', icon: ShieldAlert },
        { id: 'backup', label: 'Auto-Backup (30m)', icon: Database },
        { id: 'devotech_import', label: 'Devotech SQL Importer', icon: Database },
        { id: 'repo_sync', label: 'Two-Way GitHub Sync', icon: GitCompare },
        { id: 'settings', label: 'Org Settings', icon: Settings },
      ],
    },
  ];

  const portalCategories: MenuCategoryDef[] = [
    {
      id: 'tracking_ledgers',
      label: 'Tracking & Ledgers',
      icon: Landmark,
      items: [
        { id: 'party_ledger', label: 'Party Balance Ledger', icon: Landmark, subGroup: 'Ledgers & Recovery' },
        { id: 'recovery_reports', label: 'Recovery & Balance Reports', icon: BarChart3, subGroup: 'Ledgers & Recovery' },
        { id: 'banks', label: 'Banks & Ledgers (View)', icon: Building2, subGroup: 'Ledgers & Recovery' },
        { id: 'aging_profit', label: 'Aging & Route Profit', icon: Clock, subGroup: 'Ledgers & Recovery' },
        { id: 'profit', label: 'Profit & Loss (Bonus Net)', icon: Calculator, subGroup: 'Ledgers & Recovery' },
        { id: 'deep_accounting', label: 'Capital, JV & Trial Balance', icon: BookOpen, subGroup: 'Ledgers & Recovery' },
        { id: 'tax_register', label: 'Tax Register (WHT)', icon: Landmark, subGroup: 'Ledgers & Recovery' },
        { id: 'sales_drops', label: 'Sales Drop & Up Focus', icon: TrendingDown, subGroup: 'Sales & Stock Reports' },
        { id: 'ssr', label: 'SSR Report (Sales & Stock)', icon: ClipboardList, subGroup: 'Sales & Stock Reports' },
        { id: 'distribution', label: 'Distribution & Reports', icon: BarChart3, subGroup: 'Sales & Stock Reports' },
        { id: 'item_ledger', label: 'Item Ledger (Batch/Exp/Bonus)', icon: FileSpreadsheet, subGroup: 'Sales & Stock Reports' },
        { id: 'items', label: 'Item List (Code/TP/Cost)', icon: ListOrdered, subGroup: 'Sales & Stock Reports' },
        { id: 'discount_claim_report', label: 'Discount Claim Report', icon: FileSpreadsheet, subGroup: 'Sales & Stock Reports' },
        { id: 'short_expiry', label: 'Expired / Short Expiry', icon: AlertTriangle, subGroup: 'Tracking & Alerts' },
        { id: 'license_alerts', label: 'Drug License & Form-9', icon: FileBadge2, subGroup: 'Tracking & Alerts' },
        { id: 'salesman_reports', label: 'Salesman Reports', icon: UserCheck, subGroup: 'Tracking & Alerts' },
        { id: 'mr_sales', label: 'MR Sales (Area / Party)', icon: BarChart3, subGroup: 'Tracking & Alerts' },
        { id: 'tracking', label: 'Live Map & Attendance', icon: MapPin, subGroup: 'Tracking & Alerts' },
        { id: 'smart_analytics', label: 'Analytics & Report Builder', icon: Sparkles, subGroup: 'Tracking & Alerts' },
        { id: 'sas_export', label: 'SAS Data Export (ZIP)', icon: FileArchive, subGroup: 'Tracking & Alerts' },
      ],
    },
    {
      id: 'portal_import_admin',
      label: 'Import & Admin',
      icon: Database,
      items: [
        { id: 'devotech_import', label: 'Devotech Daily SQL Import', icon: Database },
        { id: 'backup', label: 'Auto-Backup & Snapshots', icon: Database },
        { id: 'team', label: 'Team & Access', icon: Users },
        { id: 'audit', label: 'Audit Trail', icon: ShieldAlert },
        { id: 'repo_sync', label: 'Two-Way GitHub Sync', icon: GitCompare },
        { id: 'settings', label: 'Org Settings', icon: Settings },
      ],
    },
  ];

  const visibleCategories = (portalReadOnly ? portalCategories : categories)
    .map((cat) => ({
      ...cat,
      items: cat.items.filter((item) => canAccessModule(effectiveRole, item.id, customModules)),
    }))
    .filter((cat) => cat.items.length > 0);

  const canOverview = !portalReadOnly && canAccessModule(effectiveRole, 'dashboard', customModules);
  const canPortalReports = portalReadOnly && canAccessModule(effectiveRole, 'devotech_reports', customModules);
  const canPortalImport = portalReadOnly && canAccessModule(effectiveRole, 'devotech_import', customModules);

  // Keep mobile accordion synced to active category
  useEffect(() => {
    const activeCat = visibleCategories.find((c) => c.items.some((i) => i.id === activeModule));
    if (activeCat) setMobileExpandedId(activeCat.id);
  }, [activeModule]);

  // Close desktop dropdown on outside click or Escape
  useEffect(() => {
    if (!openCategoryId) return;
    const handleOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenCategoryId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenCategoryId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [openCategoryId]);

  const getItemBadge = (id: ModuleId): { count: number; critical?: boolean; title?: string } | null => {
    if (id === 'short_expiry' && expiryAlertCount > 0) {
      return { count: expiryAlertCount, critical: hasExpiredStock, title: 'Short-expiry / Expired stock' };
    }
    if (id === 'license_alerts' && licenseAlertCount > 0) {
      return { count: licenseAlertCount, critical: hasExpiredLicense, title: 'Drug License / Form-9 alert' };
    }
    if (id === 'returns_hub' && pendingReturnCount > 0) {
      return { count: pendingReturnCount, critical: false, title: 'Pending sales returns (SRN)' };
    }
    if (id === 'transfer_out' && pendingTransferOutCount > 0) {
      return { count: pendingTransferOutCount, critical: false, title: 'Pending transfer out (PRN)' };
    }
    if (id === 'damage_stock' && damageHoldCount > 0) {
      return { count: damageHoldCount, critical: true, title: 'Damaged stock hold' };
    }
    if (id === 'ccv_warehouse' && unreadCcvNotifCount > 0) {
      return { count: unreadCcvNotifCount, critical: false, title: 'Unread warehouse alerts' };
    }
    if (id === 'warehouse_receipts' && warehouseReceiptsForwardedCount > 0) {
      return {
        count: warehouseReceiptsForwardedCount,
        critical: false,
        title: 'Forwarded receipts pending GRN',
      };
    }
    if (id === 'procurement' && warehouseReceiptsForwardedCount > 0) {
      return {
        count: warehouseReceiptsForwardedCount,
        critical: false,
        title: 'Warehouse receipts ready for GRN',
      };
    }
    if (id === 'batch_recall' && activeRecallCount > 0) {
      return { count: activeRecallCount, critical: true, title: 'Active batch recalls' };
    }
    return null;
  };

  const getCategoryAlertTotal = (cat: MenuCategoryDef): { count: number; critical: boolean } => {
    let count = 0;
    let critical = false;
    for (const item of cat.items) {
      const b = getItemBadge(item.id);
      if (b) {
        count += b.count;
        if (b.critical) critical = true;
      }
    }
    return { count, critical };
  };

  const selectAndClose = (mod: ModuleId) => {
    onSelectModule(mod);
    setOpenCategoryId(null);
    onCloseMobile();
  };

  const renderSubGroupedItems = (items: MenuItemDef[], isMobile: boolean) => {
    const groups: Array<{ label: string | null; list: MenuItemDef[] }> = [];
    for (const item of items) {
      const gLabel = item.subGroup || null;
      const existing = groups.find((g) => g.label === gLabel);
      if (existing) existing.list.push(item);
      else groups.push({ label: gLabel, list: [item] });
    }

    const useColumns = !isMobile && (items.length >= 10 || groups.length >= 3);

    return (
      <div className={useColumns ? 'grid grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2' : 'space-y-1'}>
        {groups.map((grp) => (
          <div key={grp.label || '_default'} className="min-w-0">
            {grp.label && (
              <div className="px-2.5 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 mb-1">
                {grp.label}
              </div>
            )}
            <div className="space-y-0.5">
              {grp.list.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const shortKey = shortcutMap?.[item.id];
                const badge = getItemBadge(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectAndClose(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-xs rounded-lg transition-colors text-left ${
                      active
                        ? 'bg-slate-900 text-white font-semibold'
                        : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      {badge && (
                        <span
                          title={badge.title}
                          className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white ${
                            badge.critical ? 'bg-rose-600' : 'bg-amber-500'
                          }`}
                        >
                          {badge.count}
                        </span>
                      )}
                      {shortKey && (
                        <kbd
                          className={`text-[9px] font-mono font-semibold px-1 py-0.5 rounded ${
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
        ))}
      </div>
    );
  };

  return (
    <>
      {/* Desktop Full-Width Category-Wise Top Main Menu Bar (Large Categories Only) */}
      <div
        ref={navRef}
        className="hidden lg:block w-full bg-slate-900 text-white border-b border-slate-800 relative z-40 print:hidden"
      >
        <nav
          className="w-full flex items-stretch divide-x divide-slate-800/90"
          aria-label="Main category menu"
        >
          {canOverview && (
            <button
              type="button"
              onClick={() => selectAndClose('dashboard')}
              className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-3.5 text-[13px] xl:text-sm font-bold tracking-wide transition-colors whitespace-nowrap ${
                activeModule === 'dashboard'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-100 hover:text-white hover:bg-slate-800'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span>Overview</span>
            </button>
          )}

          {canPortalReports && (
            <button
              type="button"
              onClick={() => selectAndClose('devotech_reports')}
              className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-3.5 text-[13px] xl:text-sm font-bold tracking-wide transition-colors whitespace-nowrap ${
                activeModule === 'devotech_reports'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-100 hover:text-white hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              <span>Reports Portal</span>
            </button>
          )}

          {canPortalImport && (
            <button
              type="button"
              onClick={() => selectAndClose('devotech_import')}
              className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-3.5 text-[13px] xl:text-sm font-bold tracking-wide transition-colors whitespace-nowrap ${
                activeModule === 'devotech_import'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-100 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Database className="w-4 h-4 shrink-0" />
              <span>Daily SQL Import</span>
            </button>
          )}

          {visibleCategories.map((cat) => {
            const Icon = cat.icon;
            const isOpen = openCategoryId === cat.id;
            const hasActiveChild = cat.items.some((i) => i.id === activeModule);
            const alert = getCategoryAlertTotal(cat);

            return (
              <button
                key={cat.id}
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenCategoryId((prev) => (prev === cat.id ? null : cat.id))}
                className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-3.5 text-[13px] xl:text-sm font-bold tracking-wide transition-colors whitespace-nowrap ${
                  isOpen
                    ? 'bg-white text-slate-900 shadow-sm'
                    : hasActiveChild
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-100 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{cat.label}</span>
                {alert.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded text-white leading-none ${
                      alert.critical ? 'bg-rose-600' : 'bg-amber-500'
                    }`}
                  >
                    {alert.count}
                  </span>
                )}
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                />
              </button>
            );
          })}
        </nav>

        {/* Full-Width Category Dropdown Mega-Panel */}
        {openCategoryId && (() => {
          const activeCat = visibleCategories.find((c) => c.id === openCategoryId);
          if (!activeCat) return null;
          const CatIcon = activeCat.icon;
          return (
            <div className="absolute left-0 right-0 top-full bg-white text-slate-900 border-b border-slate-300 shadow-xl z-50">
              <div className="px-6 py-4 max-w-[1600px] mx-auto">
                <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-slate-200">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <CatIcon className="w-4 h-4 text-blue-700" />
                    <span>{activeCat.label}</span>
                    <span className="text-xs font-normal text-slate-500">
                      ({activeCat.items.length} options)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenCategoryId(null)}
                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                    aria-label="Close menu"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {renderSubGroupedItems(activeCat.items, false)}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Mobile Slide-Over Category Accordion Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-[290px] max-w-[85vw] bg-white border-r border-slate-200 flex flex-col">
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="font-display text-xs font-bold truncate">{brand.softwareName}</div>
                <div className="text-[11px] text-slate-300 truncate">{brand.companyName}</div>
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation"
                className="p-1.5 text-slate-300 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-2" aria-label="Mobile category menu">
              {canOverview && (
                <button
                  type="button"
                  onClick={() => selectAndClose('dashboard')}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded-lg ${
                    activeModule === 'dashboard'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-800 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <LayoutDashboard className="w-4 h-4" />
                  <span>Overview</span>
                </button>
              )}

              {canPortalReports && (
                <button
                  type="button"
                  onClick={() => selectAndClose('devotech_reports')}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold rounded-lg ${
                    activeModule === 'devotech_reports'
                      ? 'bg-emerald-700 text-white'
                      : 'text-emerald-900 bg-emerald-50 hover:bg-emerald-100'
                  }`}
                >
                  <BarChart3 className="w-4 h-4" />
                  <span>Reports Portal</span>
                </button>
              )}

              {canPortalImport && (
                <button
                  type="button"
                  onClick={() => selectAndClose('devotech_import')}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold rounded-lg ${
                    activeModule === 'devotech_import'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-800 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <Database className="w-4 h-4" />
                  <span>Daily SQL Import</span>
                </button>
              )}

              {visibleCategories.map((cat) => {
                const Icon = cat.icon;
                const expanded = mobileExpandedId === cat.id;
                const alert = getCategoryAlertTotal(cat);
                return (
                  <div key={cat.id} className="border border-slate-200 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setMobileExpandedId((prev) => (prev === cat.id ? '' : cat.id))}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-50 text-xs font-bold text-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="w-4 h-4 text-slate-600" />
                        <span>{cat.label}</span>
                        {alert.count > 0 && (
                          <span
                            className={`px-1.5 py-0.2 text-[10px] font-mono font-bold rounded text-white ${
                              alert.critical ? 'bg-rose-600' : 'bg-amber-500'
                            }`}
                          >
                            {alert.count}
                          </span>
                        )}
                      </span>
                      {expanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </button>
                    {expanded && (
                      <div className="p-2 bg-white border-t border-slate-200">
                        {renderSubGroupedItems(cat.items, true)}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="min-w-0 text-xs">
                <div className="font-semibold text-slate-900 truncate">
                  {profile?.displayName || 'Staff Member'}
                </div>
                <div className="text-[11px] text-slate-500 truncate">{profile?.role}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
