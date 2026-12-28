import jsPDF from 'jspdf';
import type {
  EmployeeJoiningForm,
  JoiningAttachmentRef,
  JoiningAttachmentSlot,
} from '../types/extensions';
import {
  DEFAULT_GUARANTOR_UNDERTAKING,
  DEFAULT_JOINING_DECLARATION,
  isValidJoiningFileId,
} from './joiningFormEngine';
import { getActiveBearerToken, resolveApiUrl } from './serverAuthClient';

const MAX_SCAN_CHARS = 480_000; // ~360 KB crisp readable A4 scan
const MAX_ID_PHOTO_CHARS = 200_000; // ~150 KB crisp CNIC / passport photo
const blobUrlCache = new Map<string, string>();

/**
 * Compresses an uploaded/camera image to a crisp JPEG data URL suitable for
 * printing/reading handwritten signatures and stamps.
 */
export async function compressJoiningImageFile(
  file: File,
  slot: JoiningAttachmentSlot
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Sirf JPG, PNG ya WEBP image file select karein.');
  }
  const isFormPage = slot === 'signed_form_page1' || slot === 'signed_form_page2';
  const maxChars = isFormPage ? MAX_SCAN_CHARS : MAX_ID_PHOTO_CHARS;

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('File read nahi ho saki.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image open nahi hui. Doosri clear photo try karein.'));
    el.src = rawDataUrl;
  });

  const attempts = isFormPage
    ? [
        { maxDim: 1450, quality: 0.78 },
        { maxDim: 1280, quality: 0.7 },
        { maxDim: 1080, quality: 0.62 },
        { maxDim: 900, quality: 0.54 },
      ]
    : [
        { maxDim: 1000, quality: 0.74 },
        { maxDim: 820, quality: 0.62 },
        { maxDim: 680, quality: 0.52 },
      ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image compression browser mein available nahi.');

  for (const step of attempts) {
    const scale = Math.min(1, step.maxDim / Math.max(img.width || 1, img.height || 1));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/jpeg', step.quality);
    if (out.length <= maxChars) return out;
  }

  return canvas.toDataURL('image/jpeg', 0.44);
}

export async function uploadJoiningAttachment(
  file: File,
  slot: JoiningAttachmentSlot,
  actorName: string
): Promise<JoiningAttachmentRef> {
  const dataUrl = await compressJoiningImageFile(file, slot);
  const nowIso = new Date().toISOString();

  try {
    const token = await getActiveBearerToken();
    if (token) {
      const res = await fetch(resolveApiUrl('/api/erp/joining-form-file'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ dataUrl }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          fileId: string;
          mimeType: string;
          sizeBytes: number;
          uploadedAt: string;
        };
        const ref: JoiningAttachmentRef = {
          slot,
          fileId: json.fileId,
          mimeType: json.mimeType || 'image/jpeg',
          sizeBytes: json.sizeBytes || Math.round((dataUrl.length * 3) / 4),
          uploadedAt: json.uploadedAt || nowIso,
          uploadedBy: actorName,
        };
        // Pre-warm cache so preview renders immediately without extra roundtrip
        blobUrlCache.set(ref.fileId, dataUrl);
        return ref;
      }
    }
  } catch {
    // Fallback below keeps offline upload working locally
  }

  return {
    slot,
    fileId: `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: Math.round((dataUrl.length * 3) / 4),
    uploadedAt: nowIso,
    uploadedBy: actorName,
    inlineFallback: dataUrl,
  };
}

export async function resolveJoiningAttachmentUrl(
  ref?: JoiningAttachmentRef | null
): Promise<string | null> {
  if (!ref) return null;
  if (ref.inlineFallback) return ref.inlineFallback;
  if (!ref.fileId) return null;
  const cached = blobUrlCache.get(ref.fileId);
  if (cached) return cached;
  if (!isValidJoiningFileId(ref.fileId)) return null;

  try {
    const token = await getActiveBearerToken();
    if (!token) return null;
    const res = await fetch(resolveApiUrl(`/api/erp/joining-form-file/${encodeURIComponent(ref.fileId)}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(ref.fileId, url);
    return url;
  } catch {
    return null;
  }
}

export async function deleteJoiningAttachmentFile(ref?: JoiningAttachmentRef | null): Promise<void> {
  if (!ref?.fileId) return;
  const cached = blobUrlCache.get(ref.fileId);
  if (cached && cached.startsWith('blob:')) {
    URL.revokeObjectURL(cached);
  }
  blobUrlCache.delete(ref.fileId);
  if (!isValidJoiningFileId(ref.fileId)) return;
  try {
    const token = await getActiveBearerToken();
    if (!token) return;
    await fetch(resolveApiUrl(`/api/erp/joining-form-file/${encodeURIComponent(ref.fileId)}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // ignore network error; metadata deletion still completes
  }
}

function drawBoxedField(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string
) {
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.5);
  doc.rect(x, y, w, h);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text(label.toUpperCase(), x + 4, y + 8.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  const clipped = doc.splitTextToSize(value || '—', w - 8);
  doc.text(clipped[0] || '—', x + 4, y + 19.5);
}

/**
 * Exports a crisp A4 printable PDF of the Employee Joining Form including
 * both Guarantor (Zamanatdar) Signature, Thumb Impression & Stamp blocks.
 */
export function downloadJoiningFormPdf(
  form: EmployeeJoiningForm,
  companyName: string,
  photoDataUrl?: string | null
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 595.28
  const margin = 28;
  const contentW = pageW - margin * 2; // ~539
  let y = 26;

  // Outer border
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(1.2);
  doc.rect(margin - 6, y - 6, contentW + 12, 796);

  // Header
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, y, contentW - 88, 56, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(companyName.toUpperCase(), margin + 10, y + 20);
  doc.setFontSize(10);
  doc.text('EMPLOYEE JOINING FORM & 2-GUARANTOR SURETY BOND', margin + 10, y + 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`Form No: ${form.formNo}    |    Joining Date: ${form.joiningDate}    |    Printed: ${new Date().toISOString().slice(0, 10)}`, margin + 10, y + 49);

  // Passport Photo Box
  const photoX = margin + contentW - 80;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.8);
  doc.rect(photoX, y, 80, 74);
  if (photoDataUrl && photoDataUrl.startsWith('data:image/')) {
    try {
      doc.addImage(photoDataUrl, 'JPEG', photoX + 2, y + 2, 76, 70);
    } catch {
      doc.setTextColor(100);
      doc.setFontSize(7);
      doc.text('AFFIX PHOTO', photoX + 16, y + 40);
    }
  } else {
    doc.setTextColor(100);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.text('PASSPORT', photoX + 20, y + 33);
    doc.text('PHOTO', photoX + 27, y + 43);
  }

  y += 62;

  // Section A: Employee Personal & Employment Details
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, contentW - 88, 16, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('SECTION A — EMPLOYEE PERSONAL & EMPLOYMENT DETAILS', margin + 6, y + 11);
  y += 18;

  const halfW = contentW / 2;
  const thirdW = contentW / 3;
  drawBoxedField(doc, margin, y, halfW, 25, 'Full Name', form.fullName);
  drawBoxedField(doc, margin + halfW, y, halfW, 25, 'Father / Guardian Name', form.fatherName);
  y += 25;
  drawBoxedField(doc, margin, y, thirdW, 25, 'CNIC No.', form.cnic);
  drawBoxedField(doc, margin + thirdW, y, thirdW, 25, 'Mobile No.', form.phone);
  drawBoxedField(doc, margin + thirdW * 2, y, thirdW, 25, 'Date of Birth / City', `${form.dateOfBirth || '—'} / ${form.city || '—'}`);
  y += 25;
  drawBoxedField(doc, margin, y, halfW, 25, 'Current Address', form.currentAddress);
  drawBoxedField(doc, margin + halfW, y, halfW, 25, 'Permanent Address', form.permanentAddress || form.currentAddress);
  y += 25;
  drawBoxedField(doc, margin, y, halfW, 25, 'Emergency Contact Person', form.emergencyContactName || '—');
  drawBoxedField(doc, margin + halfW, y, halfW, 25, 'Emergency Contact Phone', form.emergencyPhone || '—');
  y += 25;
  drawBoxedField(doc, margin, y, thirdW, 25, 'Designation / Post', form.designation);
  drawBoxedField(doc, margin + thirdW, y, thirdW, 25, 'Department / Area', `${form.department || '—'} / ${form.assignedArea || '—'}`);
  drawBoxedField(doc, margin + thirdW * 2, y, thirdW, 25, 'Emp Code / Probation', `${form.employeeCode || '—'} / ${form.probationMonths || 3} Mo`);
  y += 25;
  drawBoxedField(doc, margin, y, thirdW, 25, 'Basic Salary (PKR)', Number(form.basicSalary || 0).toLocaleString('en-US'));
  drawBoxedField(doc, margin + thirdW, y, thirdW, 25, 'Fuel Allowance (PKR)', Number(form.fuelAllowance || 0).toLocaleString('en-US'));
  drawBoxedField(doc, margin + thirdW * 2, y, thirdW, 25, 'Mobile Allowance (PKR)', Number(form.mobileAllowance || 0).toLocaleString('en-US'));
  y += 32;

  // Helper to draw Guarantor Block
  const drawGuarantorBlock = (title: string, g: EmployeeJoiningForm['guarantor1']) => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.7);
    doc.rect(margin, y, contentW, 17, 'FD');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(title, margin + 6, y + 11.5);
    y += 17;

    drawBoxedField(doc, margin, y, halfW, 24, 'Guarantor Full Name', g.fullName);
    drawBoxedField(doc, margin + halfW, y, halfW, 24, 'Father Name / Relation', `${g.fatherName || '—'} (${g.relation || '—'})`);
    y += 24;
    drawBoxedField(doc, margin, y, thirdW, 24, 'CNIC No.', g.cnic);
    drawBoxedField(doc, margin + thirdW, y, thirdW, 24, 'Mobile No.', g.phone);
    drawBoxedField(doc, margin + thirdW * 2, y, thirdW, 24, 'Occupation / Business', g.occupation || '—');
    y += 24;
    drawBoxedField(doc, margin, y, contentW, 24, 'Complete Address', g.address);
    y += 24;

    // Undertaking text
    doc.setDrawColor(148, 163, 184);
    doc.rect(margin, y, contentW, 28);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.6);
    doc.setTextColor(51, 65, 85);
    const lines = doc.splitTextToSize(g.guaranteeNote || DEFAULT_GUARANTOR_UNDERTAKING, contentW - 10);
    doc.text(lines.slice(0, 3), margin + 5, y + 9);
    y += 28;

    // Signature + Thumb + Stamp boxes
    const sigW = contentW * 0.44;
    const thumbW = contentW * 0.24;
    const stampW = contentW - sigW - thumbW;
    doc.setDrawColor(71, 85, 105);
    doc.setLineWidth(0.6);
    doc.rect(margin, y, sigW, 56);
    doc.rect(margin + sigW, y, thumbW, 56);
    doc.rect(margin + sigW + thumbW, y, stampW, 56);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    doc.text('SIGNATURE & DATE', margin + 6, y + 48);
    doc.text('THUMB IMPRESSION', margin + sigW + 22, y + 48);
    doc.text('GUARANTOR STAMP (IF ANY)', margin + sigW + thumbW + 20, y + 48);
    doc.setDrawColor(148, 163, 184);
    doc.line(margin + 8, y + 38, margin + sigW - 10, y + 38);
    y += 64;
  };

  drawGuarantorBlock('SECTION B — GUARANTOR #1 (ZAMANATDAR 1) DETAILS, SIGNATURE & STAMP', form.guarantor1);
  drawGuarantorBlock('SECTION C — GUARANTOR #2 (ZAMANATDAR 2) DETAILS, SIGNATURE & STAMP', form.guarantor2);

  // Declaration
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, contentW, 15, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text('SECTION D — EMPLOYEE DECLARATION & AFFIDAVIT', margin + 6, y + 10.5);
  y += 15;
  doc.setDrawColor(148, 163, 184);
  doc.rect(margin, y, contentW, 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.9);
  doc.setTextColor(30, 41, 59);
  const declLines = doc.splitTextToSize(form.declarationNote || DEFAULT_JOINING_DECLARATION, contentW - 10);
  doc.text(declLines.slice(0, 4), margin + 5, y + 10);
  y += 42;

  // Employee sign + Thumb
  const half = contentW / 2;
  doc.setDrawColor(15, 23, 42);
  doc.rect(margin, y, half - 4, 58);
  doc.rect(margin + half + 4, y, half - 4, 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(51, 65, 85);
  doc.text('EMPLOYEE SIGNATURE & DATE', margin + 8, y + 50);
  doc.text('EMPLOYEE LEFT THUMB IMPRESSION', margin + half + 14, y + 50);
  doc.line(margin + 10, y + 40, margin + half - 14, y + 40);
  y += 66;

  // Office Use Only + Company Official Stamp
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, y, contentW, 15, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text('SECTION E — FOR OFFICE USE ONLY (HR / ADMIN APPROVAL & OFFICIAL STAMP)', margin + 6, y + 10.5);
  y += 15;

  const boxW = contentW / 3;
  doc.setDrawColor(15, 23, 42);
  doc.rect(margin, y, boxW, 56);
  doc.rect(margin + boxW, y, boxW, 56);
  doc.rect(margin + boxW * 2, y, boxW, 56);
  doc.setTextColor(71, 85, 105);
  doc.setFontSize(6.8);
  doc.text('CHECKED BY (HR / MANAGER)', margin + 10, y + 48);
  doc.text('APPROVED BY (ADMIN / DIRECTOR)', margin + boxW + 10, y + 48);
  doc.text('COMPANY OFFICIAL STAMP', margin + boxW * 2 + 28, y + 48);

  const safeFile = `${form.formNo}_${form.fullName.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`;
  doc.save(safeFile);
}
