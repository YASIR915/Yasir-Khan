export type ReceivingProofType = 'signature' | 'photo' | 'both' | 'otp' | 'none';

export const MAX_SIGNATURE_DATA_URL_LEN = 88_000;
export const MAX_RECEIVING_PHOTO_DATA_URL_LEN = 155_000;

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function isValidImageDataUrl(value: unknown, maxLen: number): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return false;
  return SAFE_IMAGE_DATA_URL_RE.test(trimmed);
}

export function resolveReceivingProofType(input: {
  signatureDataUrl?: string;
  receivingPhotoDataUrl?: string;
  otpCode?: string;
}): ReceivingProofType {
  const hasSig = Boolean(input.signatureDataUrl?.trim());
  const hasPhoto = Boolean(input.receivingPhotoDataUrl?.trim());
  const hasOtp = Boolean(input.otpCode?.trim());
  if (hasSig && hasPhoto) return 'both';
  if (hasSig) return 'signature';
  if (hasPhoto) return 'photo';
  if (hasOtp) return 'otp';
  return 'none';
}

export function formatApproxKb(dataUrl?: string): string {
  if (!dataUrl) return '0 KB';
  const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] || '' : dataUrl;
  const bytes = Math.floor((base64Part.length * 3) / 4);
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Compresses an uploaded/captured image File into a Firestore-safe JPEG data URL
 * strictly below `maxChars` (default 155,000 chars ~115 KB binary).
 */
export async function compressImageFileToDataUrl(
  file: File,
  maxChars: number = MAX_RECEIVING_PHOTO_DATA_URL_LEN
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WEBP).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read the selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode the selected image. Try another photo.'));
    el.src = rawDataUrl;
  });

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 960, quality: 0.72 },
    { maxDim: 820, quality: 0.62 },
    { maxDim: 680, quality: 0.52 },
    { maxDim: 540, quality: 0.45 },
    { maxDim: 420, quality: 0.4 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas compression is unavailable on this browser.');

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

  // Last resort smallest thumbnail
  const fallbackScale = Math.min(1, 320 / Math.max(img.width || 1, img.height || 1));
  canvas.width = Math.max(1, Math.round(img.width * fallbackScale));
  canvas.height = Math.max(1, Math.round(img.height * fallbackScale));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const smallest = canvas.toDataURL('image/jpeg', 0.35);
  if (smallest.length > maxChars) {
    throw new Error('Image is still too large after compression. Please take a closer, simpler photo.');
  }
  return smallest;
}

/**
 * Exports a signature canvas as a compact PNG/JPEG data URL under `maxChars`.
 */
export function exportCanvasSignatureDataUrl(
  canvas: HTMLCanvasElement,
  maxChars: number = MAX_SIGNATURE_DATA_URL_LEN
): string {
  const png = canvas.toDataURL('image/png');
  if (png.length <= maxChars) return png;

  const tmp = document.createElement('canvas');
  tmp.width = canvas.width;
  tmp.height = canvas.height;
  const ctx = tmp.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tmp.width, tmp.height);
    ctx.drawImage(canvas, 0, 0);
    const jpg = tmp.toDataURL('image/jpeg', 0.72);
    if (jpg.length <= maxChars) return jpg;
    return tmp.toDataURL('image/jpeg', 0.5).slice(0, maxChars);
  }
  return png.slice(0, maxChars);
}
