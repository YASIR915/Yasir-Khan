import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type { SalesRep, SalesmanDocument, UserRole } from '../../types/erp';
import type {
  EmployeeJoiningForm,
  ErpExtensionsState,
  GuarantorInfo,
  JoiningAttachmentRef,
  JoiningAttachmentSlot,
  JoiningFormStatus,
} from '../../types/extensions';
import {
  DEFAULT_GUARANTOR_UNDERTAKING,
  DEFAULT_JOINING_DECLARATION,
  computeJoiningFormStats,
  formatPakCnicInput,
  generateJoiningFormNo,
  isGuarantorComplete,
  resolveJoiningFormProgress,
  validateJoiningForm,
} from '../../lib/joiningFormEngine';
import {
  deleteJoiningAttachmentFile,
  downloadJoiningFormPdf,
  resolveJoiningAttachmentUrl,
  uploadJoiningAttachment,
} from '../../lib/joiningFormFileService';
import { exportRowsToExcel, formatPkr, makeExtId } from '../../lib/erpExtensionsStore';

interface EmployeeJoiningFormViewProps {
  role: UserRole;
  actorName: string;
  companyName: string;
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  salesmen: SalesmanDocument[];
  salesReps: SalesRep[];
}

const DESIGNATION_OPTIONS = [
  'Salesman / Booker',
  'Medical Representative (MR)',
  'Computer Operator',
  'Warehouse Incharge / Picker',
  'Delivery Driver / Van Boy',
  'Accountant / Cashier',
  'Area Manager / Supervisor',
  'Office Boy / Guard',
  'Other',
];

const RELATION_OPTIONS = [
  'Father',
  'Brother',
  'Uncle',
  'Cousin',
  'Father-in-law',
  'Brother-in-law',
  'Business Partner',
  'Neighbor / Friend',
  'Colleague',
  'Other',
];

const STATUS_META: Record<JoiningFormStatus, { label: string; className: string }> = {
  draft: { label: 'Draft', className: 'bg-slate-100 text-slate-700 border-slate-200' },
  printed: { label: 'Printed · Awaiting Sign', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  signed_uploaded: { label: 'Signed Copy Uploaded', className: 'bg-blue-50 text-blue-800 border-blue-200' },
  verified: { label: 'Verified & Active', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  rejected: { label: 'Re-upload Required', className: 'bg-rose-50 text-rose-800 border-rose-200' },
};

const ATTACHMENT_SLOTS: ReadonlyArray<{
  slot: JoiningAttachmentSlot;
  title: string;
  hint: string;
  primary?: boolean;
}> = [
  {
    slot: 'signed_form_page1',
    title: 'Signed & Stamped Form — Page 1',
    hint: 'Employee + 2 Guarantors sign aur stamp wali main photo',
    primary: true,
  },
  {
    slot: 'signed_form_page2',
    title: 'Signed Form — Page 2 / Back',
    hint: 'Agar form 2 pages par print hua ho ya back page par stamp ho',
  },
  {
    slot: 'employee_photo',
    title: 'Employee Passport Photo',
    hint: 'Joining form header aur PDF mein automatically lagti hai',
  },
  {
    slot: 'employee_cnic',
    title: 'Employee CNIC Copy',
    hint: 'Front/Back photo',
  },
  {
    slot: 'guarantor1_cnic',
    title: 'Guarantor #1 CNIC Copy',
    hint: 'Zamanatdar 1 ka shanakhti card',
  },
  {
    slot: 'guarantor2_cnic',
    title: 'Guarantor #2 CNIC Copy',
    hint: 'Zamanatdar 2 ka shanakhti card',
  },
];

function emptyGuarantor(): GuarantorInfo {
  return {
    fullName: '',
    fatherName: '',
    cnic: '',
    phone: '',
    relation: 'Brother',
    occupation: '',
    address: '',
    guaranteeNote: DEFAULT_GUARANTOR_UNDERTAKING,
  };
}

function createEmptyFormState(today: string) {
  return {
    linkedSalesmanId: '',
    linkedRepId: '',
    employeeCode: '',
    fullName: '',
    fatherName: '',
    cnic: '',
    dateOfBirth: '',
    phone: '',
    emergencyContactName: '',
    emergencyPhone: '',
    email: '',
    city: 'Kohat',
    currentAddress: '',
    permanentAddress: '',
    designation: 'Salesman / Booker',
    department: 'Sales & Distribution',
    assignedArea: '',
    joiningDate: today,
    basicSalary: '',
    fuelAllowance: '',
    mobileAllowance: '',
    probationMonths: '3',
    guarantor1: emptyGuarantor(),
    guarantor2: { ...emptyGuarantor(), relation: 'Friend' },
    declarationNote: DEFAULT_JOINING_DECLARATION,
    notes: '',
  };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function EmployeeJoiningFormView({
  role,
  actorName,
  companyName,
  extensions,
  onUpdateExtensions,
  salesmen,
  salesReps,
}: EmployeeJoiningFormViewProps) {
  const isAdmin = role === 'admin';
  const today = new Date().toISOString().slice(0, 10);
  const forms = useMemo(
    () => (Array.isArray(extensions.employeeJoiningForms) ? extensions.employeeJoiningForms : []),
    [extensions.employeeJoiningForms]
  );

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | JoiningFormStatus>('all');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Modals
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => createEmptyFormState(today));
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [formWarnings, setFormWarnings] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [printFormId, setPrintFormId] = useState<string | null>(null);
  const [uploadFormId, setUploadFormId] = useState<string | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<JoiningAttachmentSlot | null>(null);
  const [previewUrls, setPreviewUrls] = useState<Partial<Record<JoiningAttachmentSlot, string>>>({});
  const [lightbox, setLightbox] = useState<{ title: string; url: string } | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => setToast(null), 4000);
  };

  const stats = useMemo(() => computeJoiningFormStats(forms), [forms]);

  const filteredForms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return forms.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        f.formNo,
        f.fullName,
        f.fatherName,
        f.cnic,
        f.phone,
        f.designation,
        f.employeeCode,
        f.guarantor1.fullName,
        f.guarantor1.cnic,
        f.guarantor2.fullName,
        f.guarantor2.cnic,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [forms, search, statusFilter]);

  const activePrintForm = useMemo(
    () => forms.find((f) => f.id === printFormId) || null,
    [forms, printFormId]
  );

  const activeUploadForm = useMemo(
    () => forms.find((f) => f.id === uploadFormId) || null,
    [forms, uploadFormId]
  );

  // Load previews for active upload/print modal
  useEffect(() => {
    const target = activeUploadForm || activePrintForm;
    if (!target) {
      setPreviewUrls({});
      return;
    }
    let cancelled = false;
    const loadAll = async () => {
      const next: Partial<Record<JoiningAttachmentSlot, string>> = {};
      for (const meta of ATTACHMENT_SLOTS) {
        const ref = target.attachments?.[meta.slot];
        if (!ref) continue;
        const url = await resolveJoiningAttachmentUrl(ref);
        if (url && !cancelled) next[meta.slot] = url;
      }
      if (!cancelled) setPreviewUrls(next);
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [activeUploadForm, activePrintForm]);

  const persistForms = async (nextForms: EmployeeJoiningForm[]) => {
    await onUpdateExtensions({
      ...extensions,
      employeeJoiningForms: nextForms,
    });
  };

  const openCreateModal = () => {
    setEditingId(null);
    setDraft(createEmptyFormState(today));
    setFormErrors([]);
    setFormWarnings([]);
    setFormModalOpen(true);
  };

  const openEditModal = (f: EmployeeJoiningForm) => {
    setEditingId(f.id);
    setDraft({
      linkedSalesmanId: f.linkedSalesmanId || '',
      linkedRepId: f.linkedRepId || '',
      employeeCode: f.employeeCode || '',
      fullName: f.fullName,
      fatherName: f.fatherName,
      cnic: f.cnic,
      dateOfBirth: f.dateOfBirth || '',
      phone: f.phone,
      emergencyContactName: f.emergencyContactName || '',
      emergencyPhone: f.emergencyPhone || '',
      email: f.email || '',
      city: f.city || '',
      currentAddress: f.currentAddress,
      permanentAddress: f.permanentAddress || '',
      designation: f.designation,
      department: f.department || '',
      assignedArea: f.assignedArea || '',
      joiningDate: f.joiningDate || today,
      basicSalary: String(f.basicSalary ?? ''),
      fuelAllowance: f.fuelAllowance ? String(f.fuelAllowance) : '',
      mobileAllowance: f.mobileAllowance ? String(f.mobileAllowance) : '',
      probationMonths: String(f.probationMonths ?? 3),
      guarantor1: {
        ...emptyGuarantor(),
        ...f.guarantor1,
      },
      guarantor2: {
        ...emptyGuarantor(),
        ...f.guarantor2,
      },
      declarationNote: f.declarationNote || DEFAULT_JOINING_DECLARATION,
      notes: f.notes || '',
    });
    setFormErrors([]);
    setFormWarnings([]);
    setFormModalOpen(true);
  };

  const handlePrefillFromSalesman = (salesmanId: string) => {
    if (!salesmanId) {
      setDraft((d) => ({ ...d, linkedSalesmanId: '' }));
      return;
    }
    const sm = salesmen.find((s) => s.id === salesmanId);
    if (!sm) return;
    setDraft((d) => ({
      ...d,
      linkedSalesmanId: sm.id,
      employeeCode: sm.salesmanCode || d.employeeCode,
      fullName: sm.name || d.fullName,
      cnic: sm.cnic ? formatPakCnicInput(sm.cnic) : d.cnic,
      phone: sm.mobile || d.phone,
      currentAddress: sm.address || d.currentAddress,
      assignedArea: sm.areaRoute || d.assignedArea,
      joiningDate: sm.joiningDate || d.joiningDate,
      designation: sm.type === 'Booker' ? 'Salesman / Booker' : 'Salesman / Booker',
    }));
  };

  const handlePrefillFromRep = (repId: string) => {
    if (!repId) {
      setDraft((d) => ({ ...d, linkedRepId: '' }));
      return;
    }
    const rep = salesReps.find((r) => r.id === repId);
    if (!rep) return;
    setDraft((d) => ({
      ...d,
      linkedRepId: rep.id,
      employeeCode: rep.repCode || d.employeeCode,
      fullName: rep.repName || d.fullName,
      phone: rep.phone || d.phone,
      email: rep.email || d.email,
      assignedArea: rep.areas?.join(', ') || d.assignedArea,
      designation: 'Medical Representative (MR)',
    }));
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = {
      fullName: draft.fullName.trim(),
      fatherName: draft.fatherName.trim(),
      cnic: formatPakCnicInput(draft.cnic),
      phone: draft.phone.trim(),
      currentAddress: draft.currentAddress.trim(),
      designation: draft.designation.trim(),
      joiningDate: draft.joiningDate || today,
      basicSalary: Number(draft.basicSalary) || 0,
      guarantor1: {
        ...draft.guarantor1,
        fullName: draft.guarantor1.fullName.trim(),
        fatherName: draft.guarantor1.fatherName?.trim() || undefined,
        cnic: formatPakCnicInput(draft.guarantor1.cnic),
        phone: draft.guarantor1.phone.trim(),
        relation: draft.guarantor1.relation.trim() || 'Relative',
        occupation: draft.guarantor1.occupation?.trim() || undefined,
        address: draft.guarantor1.address.trim(),
        guaranteeNote: draft.guarantor1.guaranteeNote?.trim() || DEFAULT_GUARANTOR_UNDERTAKING,
      },
      guarantor2: {
        ...draft.guarantor2,
        fullName: draft.guarantor2.fullName.trim(),
        fatherName: draft.guarantor2.fatherName?.trim() || undefined,
        cnic: formatPakCnicInput(draft.guarantor2.cnic),
        phone: draft.guarantor2.phone.trim(),
        relation: draft.guarantor2.relation.trim() || 'Friend',
        occupation: draft.guarantor2.occupation?.trim() || undefined,
        address: draft.guarantor2.address.trim(),
        guaranteeNote: draft.guarantor2.guaranteeNote?.trim() || DEFAULT_GUARANTOR_UNDERTAKING,
      },
    };

    const result = validateJoiningForm(candidate);
    setFormErrors(result.errors);
    setFormWarnings(result.warnings);
    if (!result.valid) return;

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      if (editingId) {
        const nextForms = forms.map((item) =>
          item.id === editingId
            ? {
                ...item,
                ...candidate,
                linkedSalesmanId: draft.linkedSalesmanId || undefined,
                linkedRepId: draft.linkedRepId || undefined,
                employeeCode: draft.employeeCode.trim() || undefined,
                dateOfBirth: draft.dateOfBirth || undefined,
                emergencyContactName: draft.emergencyContactName.trim() || undefined,
                emergencyPhone: draft.emergencyPhone.trim() || undefined,
                email: draft.email.trim() || undefined,
                city: draft.city.trim() || undefined,
                permanentAddress: draft.permanentAddress.trim() || undefined,
                department: draft.department.trim() || undefined,
                assignedArea: draft.assignedArea.trim() || undefined,
                fuelAllowance: Number(draft.fuelAllowance) || 0,
                mobileAllowance: Number(draft.mobileAllowance) || 0,
                probationMonths: Math.max(0, Number(draft.probationMonths) || 0),
                declarationNote: draft.declarationNote.trim() || DEFAULT_JOINING_DECLARATION,
                notes: draft.notes.trim() || undefined,
                updatedAt: nowIso,
              }
            : item
        );
        await persistForms(nextForms);
        showToast('ok', 'Joining form update ho gaya.');
      } else {
        const newForm: EmployeeJoiningForm = {
          id: makeExtId('ejf'),
          formNo: generateJoiningFormNo(forms),
          ...candidate,
          linkedSalesmanId: draft.linkedSalesmanId || undefined,
          linkedRepId: draft.linkedRepId || undefined,
          employeeCode: draft.employeeCode.trim() || undefined,
          dateOfBirth: draft.dateOfBirth || undefined,
          emergencyContactName: draft.emergencyContactName.trim() || undefined,
          emergencyPhone: draft.emergencyPhone.trim() || undefined,
          email: draft.email.trim() || undefined,
          city: draft.city.trim() || undefined,
          permanentAddress: draft.permanentAddress.trim() || undefined,
          department: draft.department.trim() || undefined,
          assignedArea: draft.assignedArea.trim() || undefined,
          fuelAllowance: Number(draft.fuelAllowance) || 0,
          mobileAllowance: Number(draft.mobileAllowance) || 0,
          probationMonths: Math.max(0, Number(draft.probationMonths) || 0),
          declarationNote: draft.declarationNote.trim() || DEFAULT_JOINING_DECLARATION,
          notes: draft.notes.trim() || undefined,
          status: 'draft',
          printedCount: 0,
          attachments: {},
          createdBy: actorName,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await persistForms([newForm, ...forms]);
        showToast('ok', `Joining Form ${newForm.formNo} save ho gaya. Ab print ya PDF nikal kar sign/stamp karwayein.`);
        setFormModalOpen(false);
        setPrintFormId(newForm.id);
        return;
      }
      setFormModalOpen(false);
    } catch {
      showToast('err', 'Save karte waqt masla aya. Dobara koshish karein.');
    } finally {
      setSaving(false);
    }
  };

  const markPrinted = async (form: EmployeeJoiningForm) => {
    const nowIso = new Date().toISOString();
    const nextForms = forms.map((item) =>
      item.id === form.id
        ? {
            ...item,
            printedCount: (item.printedCount || 0) + 1,
            lastPrintedAt: nowIso,
            status: item.status === 'draft' ? 'printed' : item.status,
            updatedAt: nowIso,
          }
        : item
    );
    await persistForms(nextForms);
  };

  const handleBrowserPrint = async () => {
    if (!activePrintForm) return;
    await markPrinted(activePrintForm);
    document.body.classList.add('printing-joining-form');
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => {
        document.body.classList.remove('printing-joining-form');
      }, 300);
    }, 100);
  };

  const handleDownloadPdf = async () => {
    if (!activePrintForm) return;
    await markPrinted(activePrintForm);
    downloadJoiningFormPdf(activePrintForm, companyName, previewUrls.employee_photo || null);
    showToast('ok', 'A4 Joining Form PDF download ho gaya (2 Guarantors sign & stamp ke sath).');
  };

  const handleUploadFile = async (slot: JoiningAttachmentSlot, file: File | null) => {
    if (!file || !activeUploadForm) return;
    setUploadingSlot(slot);
    try {
      const prevRef = activeUploadForm.attachments?.[slot];
      const ref: JoiningAttachmentRef = await uploadJoiningAttachment(file, slot, actorName);
      const nowIso = new Date().toISOString();
      const nextAttachments = {
        ...activeUploadForm.attachments,
        [slot]: ref,
      };
      const shouldPromote =
        slot === 'signed_form_page1' &&
        (activeUploadForm.status === 'draft' ||
          activeUploadForm.status === 'printed' ||
          activeUploadForm.status === 'rejected');

      const nextForms = forms.map((item) =>
        item.id === activeUploadForm.id
          ? {
              ...item,
              attachments: nextAttachments,
              status: shouldPromote ? 'signed_uploaded' : item.status,
              updatedAt: nowIso,
            }
          : item
      );
      await persistForms(nextForms);
      if (isAdmin && prevRef && prevRef.fileId !== ref.fileId) {
        void deleteJoiningAttachmentFile(prevRef);
      }
      const previewUrl = await resolveJoiningAttachmentUrl(ref);
      if (previewUrl) {
        setPreviewUrls((prev) => ({ ...prev, [slot]: previewUrl }));
      }
      showToast(
        'ok',
        slot === 'signed_form_page1'
          ? 'Signed & stamped joining form upload ho gaya!'
          : 'Document photo upload ho gaya!'
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Upload fail ho gaya.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleRemoveAttachment = async (slot: JoiningAttachmentSlot) => {
    if (!isAdmin || !activeUploadForm) return;
    const ref = activeUploadForm.attachments?.[slot];
    if (!ref) return;
    await deleteJoiningAttachmentFile(ref);
    const nextAttachments = { ...activeUploadForm.attachments };
    delete nextAttachments[slot];
    const nowIso = new Date().toISOString();
    const nextForms = forms.map((item) =>
      item.id === activeUploadForm.id
        ? {
            ...item,
            attachments: nextAttachments,
            status:
              slot === 'signed_form_page1' &&
              (item.status === 'signed_uploaded' || item.status === 'verified')
                ? 'printed'
                : item.status,
            updatedAt: nowIso,
          }
        : item
    );
    await persistForms(nextForms);
    setPreviewUrls((prev) => {
      const copy = { ...prev };
      delete copy[slot];
      return copy;
    });
    showToast('ok', 'Uploaded document remove kar diya gaya.');
  };

  const handleVerifyForm = async (form: EmployeeJoiningForm) => {
    const nowIso = new Date().toISOString();
    const nextForms = forms.map((item) =>
      item.id === form.id
        ? {
            ...item,
            status: 'verified' as JoiningFormStatus,
            verifiedBy: actorName,
            verifiedAt: nowIso,
            updatedAt: nowIso,
          }
        : item
    );
    await persistForms(nextForms);
    showToast('ok', `${form.fullName} ka Joining Form Verify & Active mark ho gaya.`);
  };

  const handleRejectForm = async (form: EmployeeJoiningForm) => {
    const nowIso = new Date().toISOString();
    const noteText = rejectNote.trim() || 'Sign/stamp clear nahi hain, dobara upload karein.';
    const nextForms = forms.map((item) =>
      item.id === form.id
        ? {
            ...item,
            status: 'rejected' as JoiningFormStatus,
            notes: noteText,
            updatedAt: nowIso,
          }
        : item
    );
    await persistForms(nextForms);
    setRejectNote('');
    showToast('ok', 'Form re-upload ke liye mark kar diya gaya.');
  };

  const handleDeleteForm = async (form: EmployeeJoiningForm) => {
    if (!isAdmin) return;
    if (!window.confirm(`Delete joining form ${form.formNo} (${form.fullName})?`)) return;
    for (const ref of Object.values(form.attachments || {})) {
      if (ref) void deleteJoiningAttachmentFile(ref);
    }
    await persistForms(forms.filter((f) => f.id !== form.id));
    showToast('ok', `Joining form ${form.formNo} delete ho gaya.`);
  };

  const handleExportExcel = () => {
    const headers = [
      'Form No',
      'Employee Name',
      'Father Name',
      'CNIC',
      'Phone',
      'Designation',
      'Joining Date',
      'Basic Salary',
      'Guarantor 1',
      'G1 CNIC',
      'G1 Phone',
      'Guarantor 2',
      'G2 CNIC',
      'G2 Phone',
      'Signed Copy Uploaded',
      'Status',
    ];
    const rows = filteredForms.map((f) => [
      f.formNo,
      f.fullName,
      f.fatherName,
      f.cnic,
      f.phone,
      f.designation,
      f.joiningDate,
      f.basicSalary,
      f.guarantor1.fullName,
      f.guarantor1.cnic,
      f.guarantor1.phone,
      f.guarantor2.fullName,
      f.guarantor2.cnic,
      f.guarantor2.phone,
      f.attachments?.signed_form_page1 ? 'Yes' : 'No',
      STATUS_META[f.status].label,
    ]);
    exportRowsToExcel(`Employee_Joining_Forms_${today}.xlsx`, 'Joining Forms', headers, rows);
  };

  return (
    <div className="space-y-5 pb-10">
      {toast && (
        <div
          className={`fixed top-4 right-4 z-[90] flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium shadow-lg ${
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

      {/* Header */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Employee Joining Form (2 Guarantors · Sign & Stamp Upload)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Naye employee ka form banayein, 2 Zamanatdaron ke sign/stamp box wala A4 form print ya PDF download karein, aur sign/stamp ke baad photo system mein upload karein.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
            Excel Export
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <UserPlus className="h-3.5 w-3.5" />
            New Joining Form
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Joining Forms</span>
            <Users className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{stats.total}</p>
          <p className="mt-1 text-[11px] text-slate-500">2-Guarantor records</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>Awaiting Signed Copy</span>
            <Printer className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-amber-900">{stats.awaitingSignedCopy}</p>
          <p className="mt-1 text-[11px] text-amber-700">Print / sign / stamp pending</p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-blue-800">
            <span>Signed Copy Uploaded</span>
            <Upload className="h-4 w-4 text-blue-600" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-blue-900">{stats.signedUploaded}</p>
          <p className="mt-1 text-[11px] text-blue-700">Ready for HR verification</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-800">
            <span>Verified & Active</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-900">{stats.verified}</p>
          <p className="mt-1 text-[11px] text-emerald-700">Complete record filed</p>
        </div>
      </div>

      {/* Filters & List */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, CNIC, form no, guarantor..."
              className="w-full rounded-lg border border-slate-200 py-2 pr-3 pl-9 text-xs text-slate-800 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All'],
                ['draft', 'Draft'],
                ['printed', 'Printed'],
                ['signed_uploaded', 'Uploaded'],
                ['verified', 'Verified'],
                ['rejected', 'Re-upload'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  statusFilter === key
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredForms.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileText className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-800">
              {forms.length === 0 ? 'Abhi koi Employee Joining Form save nahi hai' : 'Search se koi form match nahi hua'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              &ldquo;New Joining Form&rdquo; par click kar ke employee aur 2 guarantors ka record add karein.
            </p>
            {forms.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Pehla Joining Form Banayein
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-3.5 py-2.5">Form No / Date</th>
                  <th className="px-3.5 py-2.5">Employee Details</th>
                  <th className="px-3.5 py-2.5">2 Guarantors (Zamanatdar)</th>
                  <th className="px-3.5 py-2.5">Signed Copy & Docs</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredForms.map((f) => {
                  const progress = resolveJoiningFormProgress(f);
                  const attachCount = Object.keys(f.attachments || {}).filter(
                    (k) => Boolean(f.attachments[k as JoiningAttachmentSlot])
                  ).length;
                  const hasSigned = Boolean(f.attachments?.signed_form_page1);
                  const statusMeta = STATUS_META[f.status];
                  return (
                    <tr key={f.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-3 align-top whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">{f.formNo}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">Join: {f.joiningDate}</div>
                        {f.printedCount > 0 && (
                          <div className="mt-0.5 text-[10px] text-slate-400">Printed {f.printedCount}x</div>
                        )}
                      </td>
                      <td className="px-3.5 py-3 align-top">
                        <div className="font-semibold text-slate-900">{f.fullName}</div>
                        <div className="text-[11px] text-slate-600">S/O {f.fatherName} · {f.designation}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          {f.cnic} · {f.phone}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Salary: {formatPkr(f.basicSalary)}
                        </div>
                      </td>
                      <td className="px-3.5 py-3 align-top">
                        <div className="space-y-1 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-block h-2 w-2 rounded-full ${
                                isGuarantorComplete(f.guarantor1) ? 'bg-emerald-500' : 'bg-amber-400'
                              }`}
                            />
                            <span className="font-medium text-slate-800">G1: {f.guarantor1.fullName}</span>
                            <span className="text-slate-400">({f.guarantor1.relation})</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-block h-2 w-2 rounded-full ${
                                isGuarantorComplete(f.guarantor2) ? 'bg-emerald-500' : 'bg-amber-400'
                              }`}
                            />
                            <span className="font-medium text-slate-800">G2: {f.guarantor2.fullName}</span>
                            <span className="text-slate-400">({f.guarantor2.relation})</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-3.5 py-3 align-top">
                        <div className="flex flex-col gap-1">
                          <span
                            className={`inline-flex w-fit items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              hasSigned
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-amber-200 bg-amber-50 text-amber-700'
                            }`}
                          >
                            {hasSigned ? <CheckCircle2 className="h-3 w-3" /> : <Camera className="h-3 w-3" />}
                            {hasSigned ? 'Signed Form Uploaded' : 'Upload Pending'}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {attachCount} / 6 docs · {progress.pct}% complete
                          </span>
                        </div>
                      </td>
                      <td className="px-3.5 py-3 align-top whitespace-nowrap">
                        <span className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.className}`}>
                          {statusMeta.label}
                        </span>
                        {f.verifiedBy && f.status === 'verified' && (
                          <div className="mt-1 text-[10px] text-slate-500">By {f.verifiedBy}</div>
                        )}
                      </td>
                      <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPrintFormId(f.id)}
                            title="Print / Download A4 Form"
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            Print/PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => setUploadFormId(f.id)}
                            title="Upload Signed & Stamped Photo"
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-medium text-blue-800 hover:bg-blue-100"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            {hasSigned ? 'Docs' : 'Upload'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(f)}
                            title="Edit Details"
                            className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleDeleteForm(f)}
                              title="Delete Joining Form"
                              className="rounded-md border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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

      {/* CREATE / EDIT MODAL */}
      {formModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-3 sm:p-6">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between rounded-t-2xl border-b border-slate-200 bg-white px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {editingId ? 'Edit Employee Joining Form' : 'New Employee Joining Form (2 Guarantors)'}
                </h3>
                <p className="text-xs text-slate-500">
                  Dono guarantors (Zamanatdar 1 & 2) ki alag alag CNIC aur complete address lazmi hain.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="space-y-5 p-5">
              {formErrors.length > 0 && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <div className="font-semibold">Please fix these fields:</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {formErrors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}
              {formWarnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  {formWarnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {/* Quick prefill */}
              {!editingId && (salesmen.length > 0 || salesReps.length > 0) && (
                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Quick Prefill from Salesman Master (Optional)
                    </label>
                    <select
                      value={draft.linkedSalesmanId}
                      onChange={(e) => handlePrefillFromSalesman(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      <option value="">-- Select Salesman --</option>
                      {salesmen.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.salesmanCode} — {s.name} ({s.mobile})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Quick Prefill from MR / Rep Roster (Optional)
                    </label>
                    <select
                      value={draft.linkedRepId}
                      onChange={(e) => handlePrefillFromRep(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      <option value="">-- Select MR / Rep --</option>
                      {salesReps.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.repCode} — {r.repName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Section A: Employee */}
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                  1. Employee Personal & Job Details
                </h4>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={draft.fullName}
                      onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                      placeholder="e.g. Muhammad Ali"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Father / Guardian Name *</label>
                    <input
                      type="text"
                      required
                      value={draft.fatherName}
                      onChange={(e) => setDraft({ ...draft, fatherName: e.target.value })}
                      placeholder="e.g. Ahmad Khan"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">CNIC (13 Digits) *</label>
                    <input
                      type="text"
                      required
                      value={draft.cnic}
                      onChange={(e) => setDraft({ ...draft, cnic: formatPakCnicInput(e.target.value) })}
                      placeholder="14301-1234567-1"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Mobile No. *</label>
                    <input
                      type="text"
                      required
                      value={draft.phone}
                      onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                      placeholder="0300-1234567"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Date of Birth</label>
                    <input
                      type="date"
                      value={draft.dateOfBirth}
                      onChange={(e) => setDraft({ ...draft, dateOfBirth: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">City</label>
                    <input
                      type="text"
                      value={draft.city}
                      onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Current Address *</label>
                    <input
                      type="text"
                      required
                      value={draft.currentAddress}
                      onChange={(e) => setDraft({ ...draft, currentAddress: e.target.value })}
                      placeholder="Mohallah / Street / Area / City"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Emergency Contact & Phone</label>
                    <input
                      type="text"
                      value={draft.emergencyPhone}
                      onChange={(e) => setDraft({ ...draft, emergencyPhone: e.target.value })}
                      placeholder="0301-0000000"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Permanent Address</label>
                    <input
                      type="text"
                      value={draft.permanentAddress}
                      onChange={(e) => setDraft({ ...draft, permanentAddress: e.target.value })}
                      placeholder="Same as current if blank"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Emergency Person Name</label>
                    <input
                      type="text"
                      value={draft.emergencyContactName}
                      onChange={(e) => setDraft({ ...draft, emergencyContactName: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Employee Code</label>
                    <input
                      type="text"
                      value={draft.employeeCode}
                      onChange={(e) => setDraft({ ...draft, employeeCode: e.target.value })}
                      placeholder="e.g. SM-001"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Designation / Post *</label>
                    <select
                      value={draft.designation}
                      onChange={(e) => setDraft({ ...draft, designation: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {DESIGNATION_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Department / Area Route</label>
                    <input
                      type="text"
                      value={draft.assignedArea}
                      onChange={(e) => setDraft({ ...draft, assignedArea: e.target.value })}
                      placeholder="e.g. Kohat City / Hangu"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Joining Date *</label>
                    <input
                      type="date"
                      required
                      value={draft.joiningDate}
                      onChange={(e) => setDraft({ ...draft, joiningDate: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Basic Salary (PKR) *</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.basicSalary}
                      onChange={(e) => setDraft({ ...draft, basicSalary: e.target.value })}
                      placeholder="35000"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Fuel Allowance (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.fuelAllowance}
                      onChange={(e) => setDraft({ ...draft, fuelAllowance: e.target.value })}
                      placeholder="0"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">Mobile Allowance / Probation (Mo)</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min={0}
                        value={draft.mobileAllowance}
                        onChange={(e) => setDraft({ ...draft, mobileAllowance: e.target.value })}
                        placeholder="Mob PKR"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                      />
                      <input
                        type="number"
                        min={0}
                        max={24}
                        value={draft.probationMonths}
                        onChange={(e) => setDraft({ ...draft, probationMonths: e.target.value })}
                        placeholder="3 mo"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section B & C: 2 Guarantors */}
              {(['guarantor1', 'guarantor2'] as const).map((gKey, idx) => {
                const g = draft[gKey];
                const updateG = (patch: Partial<GuarantorInfo>) =>
                  setDraft((prev) => ({
                    ...prev,
                    [gKey]: { ...prev[gKey], ...patch },
                  }));
                return (
                  <div
                    key={gKey}
                    className={`space-y-3 rounded-xl border p-4 ${
                      idx === 0 ? 'border-blue-200 bg-blue-50/30' : 'border-emerald-200 bg-emerald-50/30'
                    }`}
                  >
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                      {idx === 0
                        ? '2. Guarantor #1 (Zamanatdar 1) — Sign & Stamp Block'
                        : '3. Guarantor #2 (Zamanatdar 2) — Sign & Stamp Block'}
                    </h4>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Full Name *</label>
                        <input
                          type="text"
                          required
                          value={g.fullName}
                          onChange={(e) => updateG({ fullName: e.target.value })}
                          placeholder="Guarantor full name"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Father Name</label>
                        <input
                          type="text"
                          value={g.fatherName || ''}
                          onChange={(e) => updateG({ fatherName: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Relation *</label>
                        <select
                          value={g.relation}
                          onChange={(e) => updateG({ relation: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        >
                          {RELATION_OPTIONS.map((rel) => (
                            <option key={rel} value={rel}>
                              {rel}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">CNIC (13 Digits) *</label>
                        <input
                          type="text"
                          required
                          value={g.cnic}
                          onChange={(e) => updateG({ cnic: formatPakCnicInput(e.target.value) })}
                          placeholder="14301-0000000-0"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Mobile No. *</label>
                        <input
                          type="text"
                          required
                          value={g.phone}
                          onChange={(e) => updateG({ phone: e.target.value })}
                          placeholder="0300-0000000"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Occupation / Business</label>
                        <input
                          type="text"
                          value={g.occupation || ''}
                          onChange={(e) => updateG({ occupation: e.target.value })}
                          placeholder="e.g. Shopkeeper / Govt Employee"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-1 block text-[11px] font-medium text-slate-700">Complete Address *</label>
                        <input
                          type="text"
                          required
                          value={g.address}
                          onChange={(e) => updateG({ address: e.target.value })}
                          placeholder="Complete home/shop address"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Declaration */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                  4. Employee Declaration / Agreement Text (Prints on Form)
                </label>
                <textarea
                  rows={3}
                  value={draft.declarationNote}
                  onChange={(e) => setDraft({ ...draft, declarationNote: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  placeholder="Optional internal HR notes..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setFormModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save & Open Printable Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PRINTABLE A4 JOINING FORM MODAL */}
      {activePrintForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/70 p-2 sm:p-5">
          <div className="w-full max-w-[850px] rounded-2xl bg-white shadow-2xl">
            <div className="joining-no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-slate-200 bg-white px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  A4 Print Preview — {activePrintForm.formNo} ({activePrintForm.fullName})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Print/PDF kar ke 2 Guarantors & Employee ke sign/stamp lagwayein, phir photo upload karein.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download A4 PDF
                </button>
                <button
                  type="button"
                  onClick={handleBrowserPrint}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print A4 Form
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = activePrintForm.id;
                    setPrintFormId(null);
                    setUploadFormId(id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload Signed Pic
                </button>
                <button
                  type="button"
                  onClick={() => setPrintFormId(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* A4 Sheet */}
            <div className="joining-print-root p-5 text-[11px] text-slate-900">
              <div className="border-2 border-slate-900 p-3">
                {/* Header */}
                <div className="flex items-stretch justify-between gap-2 border-b-2 border-slate-900 pb-2">
                  <div className="flex-1 bg-slate-900 px-3.5 py-2.5 text-white">
                    <div className="text-base font-bold tracking-wide uppercase">{companyName}</div>
                    <div className="text-xs font-semibold tracking-wider text-slate-200">
                      EMPLOYEE JOINING FORM & 2-GUARANTOR SURETY BOND
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 text-[10px] text-slate-300">
                      <span>Form No: <strong className="text-white">{activePrintForm.formNo}</strong></span>
                      <span>Joining Date: <strong className="text-white">{activePrintForm.joiningDate}</strong></span>
                      <span>Printed: <strong className="text-white">{today}</strong></span>
                    </div>
                  </div>
                  <div className="flex h-[84px] w-[78px] shrink-0 items-center justify-center overflow-hidden border-2 border-slate-900 bg-slate-50 text-center text-[9px] font-bold uppercase text-slate-500">
                    {previewUrls.employee_photo ? (
                      <img src={previewUrls.employee_photo} alt="Employee" className="h-full w-full object-cover" />
                    ) : (
                      <span>Affix<br />Passport<br />Photo</span>
                    )}
                  </div>
                </div>

                {/* Section A */}
                <div className="mt-2 border border-slate-900">
                  <div className="border-b border-slate-900 bg-slate-200 px-2 py-1 text-[10px] font-bold uppercase">
                    Section A — Employee Personal & Employment Details
                  </div>
                  <div className="grid grid-cols-2 divide-x divide-y divide-slate-400 text-[10.5px]">
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Full Name</span><span className="font-semibold">{activePrintForm.fullName}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Father / Guardian Name</span><span className="font-semibold">{activePrintForm.fatherName}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">CNIC No.</span><span className="font-mono font-semibold">{activePrintForm.cnic}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Mobile / Emergency Phone</span><span>{activePrintForm.phone} {activePrintForm.emergencyPhone ? `/ ${activePrintForm.emergencyPhone}` : ''}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Current Address</span><span>{activePrintForm.currentAddress}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Permanent Address</span><span>{activePrintForm.permanentAddress || activePrintForm.currentAddress}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Designation / Area</span><span className="font-semibold">{activePrintForm.designation} {activePrintForm.assignedArea ? `(${activePrintForm.assignedArea})` : ''}</span></div>
                    <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Basic Salary / Allowances (PKR)</span><span className="font-semibold">{formatPkr(activePrintForm.basicSalary)} {activePrintForm.fuelAllowance ? `· Fuel ${formatPkr(activePrintForm.fuelAllowance)}` : ''} {activePrintForm.mobileAllowance ? `· Mob ${formatPkr(activePrintForm.mobileAllowance)}` : ''}</span></div>
                  </div>
                </div>

                {/* Section B & C: 2 Guarantors */}
                {[
                  { title: 'Section B — Guarantor #1 (Zamanatdar 1) Details, Signature & Stamp', g: activePrintForm.guarantor1 },
                  { title: 'Section C — Guarantor #2 (Zamanatdar 2) Details, Signature & Stamp', g: activePrintForm.guarantor2 },
                ].map(({ title, g }) => (
                  <div key={title} className="mt-2 border border-slate-900">
                    <div className="border-b border-slate-900 bg-slate-200 px-2 py-1 text-[10px] font-bold uppercase">
                      {title}
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-y divide-slate-400 text-[10.5px]">
                      <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Full Name</span><span className="font-semibold">{g.fullName}</span></div>
                      <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Father / Relation</span><span>{g.fatherName || '—'} ({g.relation})</span></div>
                      <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">CNIC No.</span><span className="font-mono font-semibold">{g.cnic}</span></div>
                      <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Mobile No.</span><span>{g.phone}</span></div>
                      <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Occupation / Business</span><span>{g.occupation || '—'}</span></div>
                      <div className="p-1.5"><span className="block text-[8.5px] font-bold uppercase text-slate-500">Address</span><span>{g.address}</span></div>
                    </div>
                    <div className="border-t border-slate-400 bg-slate-50 px-2 py-1 text-[9px] italic text-slate-700">
                      {g.guaranteeNote || DEFAULT_GUARANTOR_UNDERTAKING}
                    </div>
                    <div className="grid grid-cols-12 divide-x divide-slate-900 border-t border-slate-900">
                      <div className="col-span-5 flex h-16 flex-col justify-end p-1.5">
                        <div className="border-t border-dashed border-slate-500 pt-0.5 text-[8.5px] font-bold uppercase text-slate-600">
                          Guarantor Signature & Date
                        </div>
                      </div>
                      <div className="col-span-3 flex h-16 flex-col justify-end p-1.5 text-center">
                        <div className="border-t border-dashed border-slate-500 pt-0.5 text-[8.5px] font-bold uppercase text-slate-600">
                          Thumb Impression
                        </div>
                      </div>
                      <div className="col-span-4 flex h-16 flex-col justify-end p-1.5 text-center">
                        <div className="border-t border-dashed border-slate-500 pt-0.5 text-[8.5px] font-bold uppercase text-slate-600">
                          Guarantor Stamp (if any)
                        </div>
                      </div>
                    </div>
                  </div>
                ))}

                {/* Section D: Declaration */}
                <div className="mt-2 border border-slate-900">
                  <div className="border-b border-slate-900 bg-slate-200 px-2 py-1 text-[10px] font-bold uppercase">
                    Section D — Employee Declaration & Undertaking
                  </div>
                  <p className="px-2 py-1.5 text-[9.5px] leading-snug text-slate-800">
                    {activePrintForm.declarationNote || DEFAULT_JOINING_DECLARATION}
                  </p>
                  <div className="grid grid-cols-2 divide-x divide-slate-900 border-t border-slate-900">
                    <div className="flex h-16 flex-col justify-end p-2">
                      <div className="border-t border-dashed border-slate-500 pt-0.5 text-[9px] font-bold uppercase text-slate-700">
                        Employee Signature & Date
                      </div>
                    </div>
                    <div className="flex h-16 flex-col justify-end p-2 text-center">
                      <div className="border-t border-dashed border-slate-500 pt-0.5 text-[9px] font-bold uppercase text-slate-700">
                        Employee Left Thumb Impression
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section E: Office Stamp */}
                <div className="mt-2 border border-slate-900">
                  <div className="border-b border-slate-900 bg-slate-900 px-2 py-1 text-[9.5px] font-bold uppercase text-white">
                    Section E — For Office Use Only (HR / Admin Approval & Company Official Stamp)
                  </div>
                  <div className="grid grid-cols-3 divide-x divide-slate-900">
                    <div className="flex h-16 flex-col justify-end p-2 text-center">
                      <div className="border-t border-dashed border-slate-500 pt-0.5 text-[8.5px] font-bold uppercase text-slate-700">
                        Checked By (HR / Manager)
                      </div>
                    </div>
                    <div className="flex h-16 flex-col justify-end p-2 text-center">
                      <div className="border-t border-dashed border-slate-500 pt-0.5 text-[8.5px] font-bold uppercase text-slate-700">
                        Approved By (Admin / Director)
                      </div>
                    </div>
                    <div className="flex h-16 flex-col justify-end p-2 text-center">
                      <div className="border-t border-dashed border-slate-500 pt-0.5 text-[8.5px] font-bold uppercase text-slate-700">
                        Company Official Stamp
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* UPLOAD SIGNED & STAMPED COPY / VERIFICATION MODAL */}
      {activeUploadForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/65 p-3 sm:p-6">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border-b border-slate-200 bg-white px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Signed & Stamped Copy Upload — {activeUploadForm.formNo}
                </h3>
                <p className="text-xs text-slate-500">
                  {activeUploadForm.fullName} (S/O {activeUploadForm.fatherName}) · Status:{' '}
                  <strong>{STATUS_META[activeUploadForm.status].label}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadFormId(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-5 p-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {ATTACHMENT_SLOTS.map(({ slot, title, hint, primary }) => {
                  const ref = activeUploadForm.attachments?.[slot];
                  const url = previewUrls[slot];
                  const busy = uploadingSlot === slot;
                  return (
                    <div
                      key={slot}
                      className={`flex flex-col rounded-xl border p-3 ${
                        primary ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="mb-2">
                        <div className="text-xs font-semibold text-slate-900">
                          {title}
                          {primary && <span className="ml-1 text-blue-700">*</span>}
                        </div>
                        <p className="text-[10.5px] text-slate-500">{hint}</p>
                      </div>

                      <div className="relative mb-2.5 flex h-36 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-slate-50">
                        {url ? (
                          <button
                            type="button"
                            onClick={() => setLightbox({ title, url })}
                            className="group relative h-full w-full"
                          >
                            <img src={url} alt={title} className="h-full w-full object-cover" />
                            <span className="absolute inset-0 flex items-center justify-center bg-slate-900/0 text-white opacity-0 transition group-hover:bg-slate-900/40 group-hover:opacity-100">
                              <Eye className="h-5 w-5" />
                            </span>
                          </button>
                        ) : (
                          <div className="px-3 text-center text-[11px] text-slate-400">
                            <Camera className="mx-auto mb-1 h-6 w-6 text-slate-300" />
                            {ref ? 'Loading preview...' : 'No photo uploaded'}
                          </div>
                        )}
                      </div>

                      {ref && (
                        <div className="mb-2 text-[10px] text-slate-500">
                          {formatBytes(ref.sizeBytes)} · By {ref.uploadedBy} · {ref.uploadedAt.slice(0, 10)}
                        </div>
                      )}

                      <div className="mt-auto flex flex-wrap gap-1.5">
                        <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800">
                          <Upload className="h-3 w-3" />
                          {busy ? 'Uploading...' : ref ? 'Replace' : 'Upload / Camera'}
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            disabled={busy}
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              void handleUploadFile(slot, file);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {url && (
                          <a
                            href={url}
                            download={`${activeUploadForm.formNo}_${slot}.jpg`}
                            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            title="Download"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        )}
                        {isAdmin && ref && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAttachment(slot)}
                            className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-rose-600 hover:bg-rose-100"
                            title="Remove"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Verification Panel */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-800">HR / Admin Verification Decision</div>
                    <p className="text-[11px] text-slate-500">
                      Signed form aur 2 guarantors ke sign/stamp check kar ke form verify karein.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleVerifyForm(activeUploadForm)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verify & Active
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                    placeholder="Agar sign/stamp clear nahi to reason likhein..."
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleRejectForm(activeUploadForm)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Request Re-upload
                  </button>
                </div>
                {activeUploadForm.notes && (
                  <p className="mt-2 text-[11px] text-slate-600">
                    <strong>Note:</strong> {activeUploadForm.notes}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ZOOM LIGHTBOX */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-slate-950/90 p-4"
          onClick={() => setLightbox(null)}
        >
          <div className="mb-3 flex w-full max-w-5xl items-center justify-between text-white">
            <span className="text-sm font-semibold">{lightbox.title}</span>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <img
            src={lightbox.url}
            alt={lightbox.title}
            className="max-h-[82vh] max-w-full rounded-lg border border-white/20 object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
