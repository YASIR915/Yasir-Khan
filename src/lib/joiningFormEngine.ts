import type { EmployeeJoiningForm, GuarantorInfo } from '../types/extensions';

export const DEFAULT_JOINING_DECLARATION =
  'I solemnly declare that all personal, educational, and employment information provided above is true and accurate. I agree to abide by all company rules, policies, stock/cash accountability norms, and confidentiality obligations. In case of any loss, shortage, or misconduct verified by management, I and my two undersigned Guarantors shall be jointly and severally responsible for recovery.';

export const DEFAULT_GUARANTOR_UNDERTAKING =
  'I hereby stand as personal Guarantor for the above-named employee and certify that I know them personally. In case of any verified financial loss, stock/cash shortage, or breach of trust during employment, I undertake to ensure full recovery and remain reachable at the contact/address provided below.';

export const JOINING_FILE_ID_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;

export function isValidJoiningFileId(id: unknown): id is string {
  return typeof id === 'string' && JOINING_FILE_ID_REGEX.test(id);
}

export function getSafeUploadExt(mimeType: string): 'jpg' | 'png' | 'webp' | null {
  const lower = (mimeType || '').toLowerCase();
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'jpg';
  if (lower === 'image/png') return 'png';
  if (lower === 'image/webp') return 'webp';
  return null;
}

export function formatPakCnicInput(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 13);
  if (digits.length <= 5) return digits;
  if (digits.length <= 12) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

export function normalizeCnicDigits(raw: string): string {
  return (raw || '').replace(/\D/g, '');
}

export function isValidPakCnicFormat(raw: string): boolean {
  return normalizeCnicDigits(raw).length === 13;
}

export function generateJoiningFormNo(
  existing: Array<Pick<EmployeeJoiningForm, 'formNo'>>,
  year: number = new Date().getFullYear()
): string {
  const prefix = `EJF-${year}-`;
  let maxSeq = 0;
  for (const row of existing) {
    const num = (row.formNo || '').trim().toUpperCase();
    if (!num.startsWith(prefix)) continue;
    const tail = num.slice(prefix.length);
    const parsed = Number.parseInt(tail, 10);
    if (Number.isFinite(parsed) && parsed > maxSeq) {
      maxSeq = parsed;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

export function isGuarantorComplete(g?: GuarantorInfo | null): boolean {
  if (!g) return false;
  return Boolean(
    g.fullName.trim() &&
      g.phone.trim() &&
      g.address.trim() &&
      isValidPakCnicFormat(g.cnic)
  );
}

export interface JoiningFormValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateJoiningForm(
  form: Pick<
    EmployeeJoiningForm,
    | 'fullName'
    | 'fatherName'
    | 'cnic'
    | 'phone'
    | 'currentAddress'
    | 'designation'
    | 'joiningDate'
    | 'basicSalary'
    | 'guarantor1'
    | 'guarantor2'
  >
): JoiningFormValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!form.fullName.trim()) errors.push('Employee full name is required.');
  if (!form.fatherName.trim()) errors.push('Father / Guardian name is required.');
  if (!isValidPakCnicFormat(form.cnic)) errors.push('Employee CNIC must be 13 digits.');
  if (!form.phone.trim()) errors.push('Employee mobile number is required.');
  if (!form.currentAddress.trim()) errors.push('Employee current address is required.');
  if (!form.designation.trim()) errors.push('Designation / role is required.');
  if (!form.joiningDate.trim()) errors.push('Joining date is required.');
  if (!Number.isFinite(Number(form.basicSalary)) || Number(form.basicSalary) < 0) {
    errors.push('Basic salary must be 0 or greater.');
  }

  // Guarantor 1 validation
  if (!form.guarantor1.fullName.trim()) errors.push('Guarantor 1 full name is required.');
  if (!isValidPakCnicFormat(form.guarantor1.cnic)) errors.push('Guarantor 1 CNIC must be 13 digits.');
  if (!form.guarantor1.phone.trim()) errors.push('Guarantor 1 mobile number is required.');
  if (!form.guarantor1.address.trim()) errors.push('Guarantor 1 address is required.');

  // Guarantor 2 validation
  if (!form.guarantor2.fullName.trim()) errors.push('Guarantor 2 full name is required.');
  if (!isValidPakCnicFormat(form.guarantor2.cnic)) errors.push('Guarantor 2 CNIC must be 13 digits.');
  if (!form.guarantor2.phone.trim()) errors.push('Guarantor 2 mobile number is required.');
  if (!form.guarantor2.address.trim()) errors.push('Guarantor 2 address is required.');

  const empCnic = normalizeCnicDigits(form.cnic);
  const g1Cnic = normalizeCnicDigits(form.guarantor1.cnic);
  const g2Cnic = normalizeCnicDigits(form.guarantor2.cnic);

  if (empCnic.length === 13 && g1Cnic.length === 13 && empCnic === g1Cnic) {
    errors.push('Guarantor 1 CNIC cannot be the same as Employee CNIC.');
  }
  if (empCnic.length === 13 && g2Cnic.length === 13 && empCnic === g2Cnic) {
    errors.push('Guarantor 2 CNIC cannot be the same as Employee CNIC.');
  }
  if (g1Cnic.length === 13 && g2Cnic.length === 13 && g1Cnic === g2Cnic) {
    errors.push('Guarantor 1 and Guarantor 2 must be two different persons (different CNIC).');
  }

  if (
    form.guarantor1.phone.trim() &&
    form.guarantor2.phone.trim() &&
    form.guarantor1.phone.replace(/\D/g, '') === form.guarantor2.phone.replace(/\D/g, '')
  ) {
    warnings.push('Both guarantors share the same phone number.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export interface JoiningFormProgress {
  infoReady: boolean;
  guarantor1Ready: boolean;
  guarantor2Ready: boolean;
  signedFormUploaded: boolean;
  verified: boolean;
  completedSteps: number;
  totalSteps: number;
  pct: number;
}

export function resolveJoiningFormProgress(form: EmployeeJoiningForm): JoiningFormProgress {
  const infoReady = Boolean(
    form.fullName.trim() &&
      form.fatherName.trim() &&
      isValidPakCnicFormat(form.cnic) &&
      form.phone.trim() &&
      form.designation.trim()
  );
  const guarantor1Ready = isGuarantorComplete(form.guarantor1);
  const guarantor2Ready = isGuarantorComplete(form.guarantor2);
  const signedFormUploaded = Boolean(form.attachments?.signed_form_page1?.fileId || form.attachments?.signed_form_page1?.inlineFallback);
  const verified = form.status === 'verified';

  const checks = [infoReady, guarantor1Ready, guarantor2Ready, signedFormUploaded, verified];
  const completedSteps = checks.filter(Boolean).length;
  const totalSteps = checks.length;
  return {
    infoReady,
    guarantor1Ready,
    guarantor2Ready,
    signedFormUploaded,
    verified,
    completedSteps,
    totalSteps,
    pct: Math.round((completedSteps / totalSteps) * 100),
  };
}

export interface JoiningFormStats {
  total: number;
  draft: number;
  awaitingSignedCopy: number;
  signedUploaded: number;
  verified: number;
  rejected: number;
  missingGuarantorCount: number;
}

export function computeJoiningFormStats(forms: EmployeeJoiningForm[]): JoiningFormStats {
  let draft = 0;
  let awaitingSignedCopy = 0;
  let signedUploaded = 0;
  let verified = 0;
  let rejected = 0;
  let missingGuarantorCount = 0;

  for (const f of forms) {
    if (f.status === 'draft') {
      draft += 1;
      awaitingSignedCopy += 1;
    } else if (f.status === 'printed') {
      awaitingSignedCopy += 1;
    } else if (f.status === 'signed_uploaded') {
      signedUploaded += 1;
    } else if (f.status === 'verified') {
      verified += 1;
    } else if (f.status === 'rejected') {
      rejected += 1;
      awaitingSignedCopy += 1;
    }
    if (!isGuarantorComplete(f.guarantor1) || !isGuarantorComplete(f.guarantor2)) {
      missingGuarantorCount += 1;
    }
  }

  return {
    total: forms.length,
    draft,
    awaitingSignedCopy,
    signedUploaded,
    verified,
    rejected,
    missingGuarantorCount,
  };
}
