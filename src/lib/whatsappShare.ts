export interface WhatsAppRecipientOption {
  id: string;
  name: string;
  subLabel: string;
  phone: string;
  kind: 'Customer' | 'MR / Staff';
}

/**
 * Normalizes Pakistani & international phone numbers into pure WhatsApp E.164 digits (without '+').
 * Examples:
 * - "0300-1234567" -> "923001234567"
 * - "0092 300 1234567" -> "923001234567"
 * - "+92 333 1234567" -> "923331234567"
 * - "3001234567" -> "923001234567"
 */
export function normalizeWhatsAppPhone(raw: string): string {
  const digits = (raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    return digits.slice(2);
  }
  if (digits.startsWith('03') && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  if (digits.startsWith('3') && digits.length === 10) {
    return `92${digits}`;
  }
  if (digits.startsWith('0') && digits.length >= 10) {
    return `92${digits.slice(1)}`;
  }
  return digits.length >= 10 ? digits : '';
}

export function formatWhatsAppPhoneDisplay(raw: string): string {
  const norm = normalizeWhatsAppPhone(raw);
  if (!norm) return '';
  if (norm.startsWith('92') && norm.length === 12) {
    return `+92 ${norm.slice(2, 5)} ${norm.slice(5)}`;
  }
  return `+${norm}`;
}

export function canSharePdfViaNativeSheet(file?: File): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const sample = file || new File(['pdf'], 'report.pdf', { type: 'application/pdf' });
    return navigator.canShare({ files: [sample] });
  } catch {
    return false;
  }
}

export async function sharePdfWithNativeSheet(
  file: File,
  title: string,
  text: string
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canSharePdfViaNativeSheet(file)) {
    return 'unsupported';
  }
  try {
    await navigator.share({
      files: [file],
      title,
      text,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}

export function buildWhatsAppWebUrl(phone: string, message: string): string {
  const normalized = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(message.trim());
  if (normalized) {
    return `https://wa.me/${normalized}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

/**
 * Direct WhatsApp Web URL (skips the intermediate wa.me landing page on desktop PC).
 */
export function buildWhatsAppDirectWebUrl(phone: string, message: string): string {
  const normalized = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(message.trim());
  if (normalized) {
    return `https://web.whatsapp.com/send?phone=${normalized}&text=${encodedText}`;
  }
  return `https://web.whatsapp.com/`;
}

export function buildWhatsAppAppUrl(phone: string, message: string): string {
  const normalized = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(message.trim());
  if (normalized) {
    return `whatsapp://send?phone=${normalized}&text=${encodedText}`;
  }
  return `whatsapp://send?text=${encodedText}`;
}

export function downloadPdfFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name.endsWith('.pdf') ? file.name : `${file.name}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function canCopyImageToClipboard(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  );
}

export async function copyImageBlobToClipboard(blob: Blob): Promise<boolean> {
  if (!canCopyImageToClipboard()) return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export interface RecentWhatsAppContact {
  phone: string;
  normalized: string;
  label?: string;
  usedAt: string;
}

const RECENT_WA_KEY = 'alharram_wa_recent_recipients_v1';

export function loadRecentWhatsAppRecipients(): RecentWhatsAppContact[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_WA_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RecentWhatsAppContact[]) : [];
  } catch {
    return [];
  }
}

export function saveRecentWhatsAppRecipient(phone: string, label?: string): RecentWhatsAppContact[] {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return loadRecentWhatsAppRecipients();
  const existing = loadRecentWhatsAppRecipients().filter((c) => c.normalized !== normalized);
  const next: RecentWhatsAppContact[] = [
    {
      phone: phone.trim(),
      normalized,
      label: label?.trim() || undefined,
      usedAt: new Date().toISOString(),
    },
    ...existing,
  ].slice(0, 8);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(RECENT_WA_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }
  return next;
}

export function buildDefaultWhatsAppMessage(opts: {
  companyName: string;
  title: string;
  subtitle?: string;
  fileName: string;
}): string {
  const lines = [
    `*${opts.companyName || 'AL-HARRAM ENTERPRISES, KOHAT.'}*`,
    `Report / Document: ${opts.title}`,
  ];
  if (opts.subtitle) {
    lines.push(opts.subtitle);
  }
  lines.push(`PDF File: ${opts.fileName}`);
  return lines.join('\n');
}
