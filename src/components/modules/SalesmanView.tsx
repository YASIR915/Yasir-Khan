import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Lock,
  Plus,
  Search,
  TrendingUp,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import {
  BookerOrder,
  CCVDocument,
  DistributionSale,
  Expense,
  Invoice,
  MRSalarySlip,
  PartyLedgerNote,
  RecoveryVoucher,
  SalesmanDocument,
  SalesmanStatus,
  SalesmanType,
  SalesRep,
  UserProfile,
} from '../../types/erp';
import { formatShortDate, hasSalesmanPermission } from '../../lib/rbac';
import {
  analyzeSalesmanMigration,
  formatSalesmanCode,
} from '../../lib/salesmanEngine';
import {
  createSalesman,
  setSalesmanStatus,
  updateSalesman,
} from '../../lib/salesmanService';
import { ActorContext } from '../../lib/erpService';
import {
  computeSalesmanRoiReport,
  loadSalesmanExpenseOverrides,
  saveSalesmanExpenseOverrides,
} from '../../lib/dispatchRoiEngine';

export type SalesmanTabMode = 'new' | 'list' | 'reports';

interface SalesmanViewProps {
  mode: SalesmanTabMode;
  onModeChange: (mode: SalesmanTabMode) => void;
  profile: UserProfile;
  salesmen: SalesmanDocument[];
  salesReps: SalesRep[];
  invoices: Invoice[];
  distributionSales: DistributionSale[];
  ccvs: CCVDocument[];
  recoveryVouchers: RecoveryVoucher[];
  partyLedgerNotes: PartyLedgerNote[];
  bookerOrders: BookerOrder[];
  salarySlips: MRSalarySlip[];
  expenses?: Expense[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface SalesmanFormState {
  name: string;
  mobile: string;
  cnic: string;
  address: string;
  areaRoute: string;
  joiningDate: string;
  type: SalesmanType;
  status: SalesmanStatus;
  remarks: string;
}

const emptyForm = (): SalesmanFormState => ({
  name: '',
  mobile: '',
  cnic: '',
  address: '',
  areaRoute: '',
  joiningDate: new Date().toISOString().slice(0, 10),
  type: 'Salesman',
  status: 'active',
  remarks: '',
});

export const SalesmanView: React.FC<SalesmanViewProps> = ({
  mode,
  onModeChange,
  profile,
  salesmen,
  salesReps,
  invoices,
  distributionSales,
  ccvs,
  recoveryVouchers,
  partyLedgerNotes,
  bookerOrders,
  salarySlips,
  expenses = [],
  onRefresh,
  notify,
}) => {
  const [roiExpOverrides, setRoiExpOverrides] = useState<Record<string, number>>(() =>
    loadSalesmanExpenseOverrides()
  );
  const actor: ActorContext = useMemo(
    () => ({
      uid: profile.uid,
      displayName: profile.displayName,
      role: profile.role,
    }),
    [profile.uid, profile.displayName, profile.role]
  );

  const canCreate = hasSalesmanPermission(profile.role, 'salesman_create', profile.salesmanPermissions);
  const canEdit = hasSalesmanPermission(profile.role, 'salesman_edit', profile.salesmanPermissions);
  const canDeactivate = hasSalesmanPermission(
    profile.role,
    'salesman_deactivate',
    profile.salesmanPermissions
  );

  const [form, setForm] = useState<SalesmanFormState>(emptyForm);
  const [submitting, setSubmitting] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SalesmanStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | SalesmanType>('all');
  const [areaFilter, setAreaFilter] = useState<string>('all');

  const [editing, setEditing] = useState<SalesmanDocument | null>(null);
  const [editForm, setEditForm] = useState<SalesmanFormState>(emptyForm);
  const [savingEdit, setSavingEdit] = useState(false);

  const [migratingKey, setMigratingKey] = useState<string | null>(null);

  const nextCodePreview = useMemo(() => {
    const maxSeq = salesmen.reduce((acc, s) => Math.max(acc, Number(s.sequence) || 0), 0);
    return formatSalesmanCode(maxSeq + 1);
  }, [salesmen]);

  const areas = useMemo(() => {
    const set = new Set<string>();
    salesmen.forEach((s) => {
      if (s.areaRoute?.trim()) set.add(s.areaRoute.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [salesmen]);

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salesmen.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (typeFilter !== 'all' && s.type !== typeFilter) return false;
      if (areaFilter !== 'all' && (s.areaRoute || '').trim() !== areaFilter) return false;
      if (q) {
        const hay = `${s.salesmanCode} ${s.name} ${s.mobile} ${s.cnic || ''} ${s.areaRoute || ''} ${s.address || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [salesmen, search, statusFilter, typeFilter, areaFilter]);

  const migration = useMemo(
    () =>
      analyzeSalesmanMigration({
        salesmen,
        salesReps,
        invoices,
        distributionSales,
        ccvs,
        recoveryVouchers,
        partyLedgerNotes,
        bookerOrders,
        salarySlips,
      }),
    [salesmen, salesReps, invoices, distributionSales, ccvs, recoveryVouchers, partyLedgerNotes, bookerOrders, salarySlips]
  );

  const summary = useMemo(() => {
    const active = salesmen.filter((s) => s.status === 'active').length;
    const inactive = salesmen.length - active;
    const byType = {
      Salesman: salesmen.filter((s) => s.type === 'Salesman').length,
      Booker: salesmen.filter((s) => s.type === 'Booker').length,
      Both: salesmen.filter((s) => s.type === 'Both').length,
    };
    return { total: salesmen.length, active, inactive, byType };
  }, [salesmen]);

  const roiRows = useMemo(
    () =>
      computeSalesmanRoiReport({
        salesmen,
        invoices,
        recoveryVouchers,
        salarySlips,
        expenses,
        expenseOverrides: roiExpOverrides,
      }),
    [salesmen, invoices, recoveryVouchers, salarySlips, expenses, roiExpOverrides]
  );

  const handleRoiOverrideChange = (salesmanId: string, val: number) => {
    const clean = Math.max(0, Math.round(Number(val) || 0));
    const next = { ...roiExpOverrides, [salesmanId]: clean };
    if (clean === 0) delete next[salesmanId];
    setRoiExpOverrides(next);
    saveSalesmanExpenseOverrides(next);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) {
      notify('You do not have permission to create salesmen.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const created = await createSalesman(
        {
          name: form.name,
          mobile: form.mobile,
          cnic: form.cnic,
          address: form.address,
          areaRoute: form.areaRoute,
          joiningDate: form.joiningDate,
          type: form.type,
          status: form.status,
          remarks: form.remarks,
        },
        actor
      );
      notify(`Created ${created.salesmanCode} - ${created.name}`, 'success');
      setForm(emptyForm());
      await onRefresh();
      onModeChange('list');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create salesman', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (sm: SalesmanDocument) => {
    setEditing(sm);
    setEditForm({
      name: sm.name,
      mobile: sm.mobile,
      cnic: sm.cnic || '',
      address: sm.address || '',
      areaRoute: sm.areaRoute || '',
      joiningDate: sm.joiningDate,
      type: sm.type,
      status: sm.status,
      remarks: sm.remarks || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !canEdit) return;
    setSavingEdit(true);
    try {
      await updateSalesman(
        editing,
        {
          name: editForm.name,
          mobile: editForm.mobile,
          cnic: editForm.cnic,
          address: editForm.address,
          areaRoute: editForm.areaRoute,
          joiningDate: editForm.joiningDate,
          type: editForm.type,
          remarks: editForm.remarks,
        },
        actor
      );
      notify(`Updated ${editing.salesmanCode} - ${editForm.name}`, 'success');
      setEditing(null);
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update salesman', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleStatus = async (sm: SalesmanDocument) => {
    if (!canDeactivate) {
      notify('You do not have permission to deactivate/reactivate salesmen.', 'error');
      return;
    }
    const next: SalesmanStatus = sm.status === 'active' ? 'inactive' : 'active';
    try {
      await setSalesmanStatus(sm, next, actor);
      notify(
        `${sm.salesmanCode} - ${sm.name} marked ${next === 'active' ? 'Active' : 'Inactive'}.`,
        'success'
      );
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to change status', 'error');
    }
  };

  const handleQuickMigrate = async (item: {
    key: string;
    name: string;
    mobile?: string;
    areaRoute?: string;
    type: SalesmanType;
    legacyRepId?: string;
    remarks?: string;
  }) => {
    if (!canCreate) {
      notify('Salesman Create permission is required to import.', 'error');
      return;
    }
    setMigratingKey(item.key);
    try {
      const created = await createSalesman(
        {
          name: item.name,
          mobile: item.mobile?.trim() || 'PENDING',
          areaRoute: item.areaRoute || '',
          joiningDate: new Date().toISOString().slice(0, 10),
          type: item.type,
          status: 'active',
          legacyRepId: item.legacyRepId,
          remarks: item.remarks || 'Migrated from legacy records',
        },
        actor
      );
      notify(`Imported ${created.salesmanCode} - ${created.name}`, 'success');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Migration import failed', 'error');
    } finally {
      setMigratingKey(null);
    }
  };

  const exportExcel = () => {
    const rows = filteredList.map((s) => ({
      'Salesman Code': s.salesmanCode,
      Name: s.name,
      Mobile: s.mobile,
      CNIC: s.cnic || '',
      Address: s.address || '',
      'Area / Route': s.areaRoute || '',
      'Joining Date': s.joiningDate,
      Type: s.type,
      Status: s.status,
      Remarks: s.remarks || '',
      'Created By': s.createdByName,
      'Created Date': formatShortDate(s.createdAt),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Salesmen');
    XLSX.writeFile(wb, `salesman-master-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const exportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(14);
    doc.text('Salesman Master Report', 40, 36);
    doc.setFontSize(9);
    doc.text(
      `Generated: ${new Date().toISOString().slice(0, 10)} | Records: ${filteredList.length}`,
      40,
      52
    );
    autoTable(doc, {
      startY: 64,
      head: [['Code', 'Name', 'Mobile', 'CNIC', 'Area/Route', 'Type', 'Status', 'Joined']],
      body: filteredList.map((s) => [
        s.salesmanCode,
        s.name,
        s.mobile,
        s.cnic || '-',
        s.areaRoute || '-',
        s.type,
        s.status,
        s.joiningDate,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [30, 41, 59] },
    });
    doc.save(`salesman-master-${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-600" />
            Salesman Master
          </h1>
          <p className="text-xs text-slate-500">
            Strict auto-coded registry (SM-0001). Codes are system-generated, permanently locked, and never reused.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1">
          {(
            [
              { id: 'new', label: 'New Salesman' },
              { id: 'list', label: `Salesman List (${salesmen.length})` },
              { id: 'reports', label: `Reports & Migration (${migration.unmatched.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onModeChange(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                mode === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* NEW SALESMAN TAB */}
      {mode === 'new' && (
        <form
          onSubmit={handleCreate}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900">Create New Salesman / Booker</h2>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono text-slate-700">
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              Next Auto Code: <strong>{nextCodePreview}</strong> (estimated)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 mb-1">
                <Lock className="w-3 h-3 text-slate-400" /> Salesman Code (Auto, Read-Only)
              </label>
              <input
                type="text"
                readOnly
                disabled
                value={`AUTO (${nextCodePreview})`}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-100 border border-slate-200 text-slate-600 cursor-not-allowed"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Ali Raza"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Mobile *
              </label>
              <input
                type="text"
                required
                value={form.mobile}
                onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))}
                placeholder="03xx-xxxxxxx"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                CNIC (Optional)
              </label>
              <input
                type="text"
                value={form.cnic}
                onChange={(e) => setForm((f) => ({ ...f, cnic: e.target.value }))}
                placeholder="xxxxx-xxxxxxx-x"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Area / Route (Optional)
              </label>
              <input
                type="text"
                value={form.areaRoute}
                onChange={(e) => setForm((f) => ({ ...f, areaRoute: e.target.value }))}
                placeholder="e.g. Cantt / City"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Joining Date *
              </label>
              <input
                type="date"
                required
                value={form.joiningDate}
                onChange={(e) => setForm((f) => ({ ...f, joiningDate: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Type *
              </label>
              <select
                value={form.type}
                onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as SalesmanType }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="Salesman">Salesman</option>
                <option value="Booker">Booker</option>
                <option value="Both">Both</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Status *
              </label>
              <select
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as SalesmanStatus }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Created By / Date (Auto)
              </label>
              <input
                type="text"
                readOnly
                disabled
                value={`${profile.displayName} • ${new Date().toISOString().slice(0, 10)}`}
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-100 border border-slate-200 text-slate-500 cursor-not-allowed"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Address
              </label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                placeholder="Street, Mohalla, City"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                Remarks
              </label>
              <input
                type="text"
                value={form.remarks}
                onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))}
                placeholder="Optional note"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setForm(emptyForm())}
              className="px-3.5 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Reset
            </button>
            <button
              type="submit"
              disabled={submitting || !canCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              {submitting ? 'Generating Code & Saving...' : 'Save Salesman'}
            </button>
          </div>
        </form>
      )}

      {/* SALESMAN LIST TAB */}
      {mode === 'list' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search code, name, mobile, area..."
                  className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | SalesmanStatus)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | SalesmanType)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">All Types</option>
                <option value="Salesman">Salesman</option>
                <option value="Booker">Booker</option>
                <option value="Both">Both</option>
              </select>
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">All Areas</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={exportPdf}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => onModeChange('new')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" /> New
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-3 py-2.5">Code</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Mobile</th>
                  <th className="px-3 py-2.5">Area / Route</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Joining</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Created By</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredList.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                      No salesman records found. Use <strong>New Salesman</strong> or import legacy names in{' '}
                      <strong>Reports &amp; Migration</strong>.
                    </td>
                  </tr>
                ) : (
                  filteredList.map((s) => (
                    <tr key={s.id} className={s.status === 'inactive' ? 'bg-slate-50/60 text-slate-500' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2.5 font-mono font-semibold text-indigo-700 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Lock className="w-3 h-3 text-slate-400" />
                          {s.salesmanCode}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">{s.name}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{s.mobile}</td>
                      <td className="px-3 py-2.5">{s.areaRoute || '—'}</td>
                      <td className="px-3 py-2.5">{s.type}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{s.joiningDate}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            s.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {s.status === 'active' ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-500">
                        {s.createdByName}
                        <div className="text-[10px]">{formatShortDate(s.createdAt)}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEdit(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100"
                          >
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                        )}
                        {canDeactivate && (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(s)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border ${
                              s.status === 'active'
                                ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                                : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {s.status === 'active' ? (
                              <>
                                <UserMinus className="w-3 h-3" /> Deactivate
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3 h-3" /> Activate
                              </>
                            )}
                          </button>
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

      {/* REPORTS & MIGRATION TAB */}
      {mode === 'reports' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Total Master</div>
              <div className="text-2xl font-bold text-slate-900 mt-0.5">{summary.total}</div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5">
              <div className="text-[10px] font-semibold text-emerald-700 uppercase">Active</div>
              <div className="text-2xl font-bold text-emerald-800 mt-0.5">{summary.active}</div>
            </div>
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5">
              <div className="text-[10px] font-semibold text-rose-700 uppercase">Inactive</div>
              <div className="text-2xl font-bold text-rose-800 mt-0.5">{summary.inactive}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Types (S / B / Both)</div>
              <div className="text-lg font-bold text-slate-900 mt-1">
                {summary.byType.Salesman} / {summary.byType.Booker} / {summary.byType.Both}
              </div>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5">
              <div className="text-[10px] font-semibold text-amber-700 uppercase">Unmatched Legacy</div>
              <div className="text-2xl font-bold text-amber-800 mt-0.5">
                {migration.unmatched.length}
              </div>
            </div>
          </div>

          {/* #19 Salesman Expense vs Recovery ROI Score */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-700" />
                  <span>Salesman Expense vs Recovery ROI Scorecard</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Ranks salesmen by Cash Collection % and Recovery ÷ Total Cost (Salary + Linked Expenses + Extra Fuel/TA-DA).
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
                  doc.setFontSize(13);
                  doc.text('Salesman Expense vs Recovery ROI Scorecard', 32, 34);
                  autoTable(doc, {
                    startY: 48,
                    head: [['Rank', 'Code', 'Salesman', 'Sales', 'Recovery', 'Coll %', 'Salary', 'Exp', 'Extra', 'Total Cost', 'Net Return', 'ROI', 'Score']],
                    body: roiRows.map((r, i) => [
                      `#${i + 1}`,
                      r.salesmanCode,
                      r.name,
                      r.totalSales.toLocaleString('en-PK'),
                      r.totalRecovery.toLocaleString('en-PK'),
                      `${r.collectionPct}%`,
                      r.salaryCost.toLocaleString('en-PK'),
                      r.linkedExpenses.toLocaleString('en-PK'),
                      r.manualExpenseOverride.toLocaleString('en-PK'),
                      r.totalCost.toLocaleString('en-PK'),
                      r.netReturn.toLocaleString('en-PK'),
                      r.totalCost > 0 ? `${r.roiRatio}x` : '—',
                      `${r.roiScore} (${r.grade})`,
                    ]),
                    styles: { fontSize: 7.5 },
                  });
                  doc.save(`salesman_roi_scorecard_${new Date().toISOString().slice(0, 10)}.pdf`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export ROI PDF</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2">Rank</th>
                    <th className="px-3 py-2">Salesman</th>
                    <th className="px-3 py-2 text-right">Sales</th>
                    <th className="px-3 py-2 text-right">Recovery</th>
                    <th className="px-3 py-2 text-right">Coll %</th>
                    <th className="px-3 py-2 text-right">Salary+Exp</th>
                    <th className="px-3 py-2 text-right">Fuel / TA-DA</th>
                    <th className="px-3 py-2 text-right">Net Return</th>
                    <th className="px-3 py-2 text-right">ROI</th>
                    <th className="px-3 py-2 text-center">Score / Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {roiRows.map((r, idx) => {
                    const gradeStyle =
                      r.grade === 'A+'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : r.grade === 'A'
                        ? 'bg-sky-100 text-sky-800 border-sky-300'
                        : r.grade === 'B'
                        ? 'bg-amber-100 text-amber-800 border-amber-300'
                        : 'bg-rose-100 text-rose-800 border-rose-300';
                    return (
                      <tr key={r.salesmanId} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono font-bold text-slate-700">#{idx + 1}</td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{r.name}</div>
                          <div className="font-mono text-[10px] text-slate-500">{r.salesmanCode} · {r.areaRoute}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{r.totalSales.toLocaleString('en-PK')}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                          {r.totalRecovery.toLocaleString('en-PK')}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{r.collectionPct}%</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-700">
                          {(r.salaryCost + r.linkedExpenses).toLocaleString('en-PK')}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="500"
                            value={roiExpOverrides[r.salesmanId] ?? ''}
                            placeholder="0"
                            title="Add extra monthly Fuel / TA-DA expense for ROI calculation"
                            onChange={(e) => handleRoiOverrideChange(r.salesmanId, Number(e.target.value))}
                            className="w-20 px-1.5 py-1 text-[11px] font-mono text-right border border-slate-300 rounded bg-white"
                          />
                        </td>
                        <td className={`px-3 py-2 text-right font-mono font-semibold ${r.netReturn >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                          {r.netReturn.toLocaleString('en-PK')}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-indigo-800">
                          {r.totalCost > 0 ? `${r.roiRatio}x` : '—'}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${gradeStyle}`}>
                            {r.roiScore} · {r.grade}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {roiRows.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-slate-500">
                        Add salesmen in Salesman Master to view ROI scorecards.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong>Backup Reminder:</strong> Before importing legacy names into Salesman Master, download a snapshot from{' '}
              <strong>Auto-Backup Center</strong>. Existing invoices, CCVs, and MR targets are never modified or deleted.
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                Unmatched Legacy Names Report ({migration.unmatched.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                Scanned {migration.totalLegacyRecords} historical references across Invoices, CCVs, Recovery, Distribution &amp; MR Roster
              </span>
            </div>

            {migration.unmatched.length === 0 ? (
              <div className="py-6 text-center text-xs text-emerald-700 flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4" /> Every legacy salesman/booker name is matched in Salesman Master.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2">Legacy Name</th>
                      <th className="px-3 py-2">Records</th>
                      <th className="px-3 py-2">Suggested Type</th>
                      <th className="px-3 py-2">Found In</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {migration.unmatched.map((u) => (
                      <tr key={u.normalized} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {u.name}
                          {u.legacyRep && (
                            <span className="ml-1.5 text-[10px] font-mono text-indigo-600">
                              ({u.legacyRep.repCode})
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">{u.totalCount}</td>
                        <td className="px-3 py-2">{u.suggestedType}</td>
                        <td className="px-3 py-2 text-[11px] text-slate-600">
                          {u.sources.map((src) => `${src.source} (${src.count})`).join(', ')}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            disabled={!canCreate || migratingKey === u.normalized}
                            onClick={() =>
                              handleQuickMigrate({
                                key: u.normalized,
                                name: u.name,
                                mobile: u.legacyRep?.phone || 'PENDING',
                                areaRoute: u.legacyRep?.areas?.join(', ') || '',
                                type: u.suggestedType,
                                legacyRepId: u.legacyRep?.id,
                                remarks: u.legacyRep
                                  ? `Linked to legacy MR ${u.legacyRep.repCode}`
                                  : `Imported from ${u.sources.map((s) => s.source).join(', ')}`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 rounded-md"
                          >
                            <Plus className="w-3 h-3" />
                            {migratingKey === u.normalized ? 'Adding...' : 'Add to Master'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* EDIT MODAL (CODE STRICTLY LOCKED) */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Edit Salesman</h3>
                <p className="text-[11px] text-slate-500">
                  Salesman Code is permanently locked and cannot be edited by anyone.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono font-bold text-slate-700">
                <Lock className="w-3.5 h-3.5" /> {editing.salesmanCode}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Salesman Code (Locked)
                </label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={editing.salesmanCode}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-100 border border-slate-200 text-slate-500 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Mobile *
                </label>
                <input
                  type="text"
                  required
                  value={editForm.mobile}
                  onChange={(e) => setEditForm((f) => ({ ...f, mobile: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">CNIC</label>
                <input
                  type="text"
                  value={editForm.cnic}
                  onChange={(e) => setEditForm((f) => ({ ...f, cnic: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Area / Route
                </label>
                <input
                  type="text"
                  value={editForm.areaRoute}
                  onChange={(e) => setEditForm((f) => ({ ...f, areaRoute: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Joining Date
                </label>
                <input
                  type="date"
                  required
                  value={editForm.joiningDate}
                  onChange={(e) => setEditForm((f) => ({ ...f, joiningDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">Type</label>
                <select
                  value={editForm.type}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, type: e.target.value as SalesmanType }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                >
                  <option value="Salesman">Salesman</option>
                  <option value="Booker">Booker</option>
                  <option value="Both">Both</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={editForm.address}
                  onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  Remarks
                </label>
                <input
                  type="text"
                  value={editForm.remarks}
                  onChange={(e) => setEditForm((f) => ({ ...f, remarks: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
