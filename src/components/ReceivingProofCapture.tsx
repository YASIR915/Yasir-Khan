import React, { useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  Eraser,
  ImagePlus,
  PenTool,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  compressImageFileToDataUrl,
  exportCanvasSignatureDataUrl,
  formatApproxKb,
  ReceivingProofType,
} from '../lib/imageProof';

export interface ReceivingProofValue {
  signatureDataUrl?: string;
  receivingPhotoDataUrl?: string;
}

interface ReceivingProofCaptureProps {
  value: ReceivingProofValue;
  onChange: (next: ReceivingProofValue) => void;
  label?: string;
  testIdPrefix?: string;
  compact?: boolean;
}

/**
 * Dual-mode receiving proof capture widget:
 * 1. Draw digital signature directly on screen (touch / mouse / stylus)
 * 2. Take a camera photo or upload a picture of a signed paper slip (auto-compressed JPEG)
 */
export function ReceivingProofCapture({
  value,
  onChange,
  label = 'Receiving Proof (Sign Here OR Upload Signed Page Photo)',
  testIdPrefix = 'receiving-proof',
  compact = false,
}: ReceivingProofCaptureProps) {
  const [tab, setTab] = useState<'sign' | 'photo'>('sign');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErr, setPhotoErr] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const hasStrokeRef = useRef(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasSig = Boolean(value.signatureDataUrl);
  const hasPhoto = Boolean(value.receivingPhotoDataUrl);

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
      y: (e.clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pos = getPointerPos(e);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    hasStrokeRef.current = true;
  };

  const commitCanvas = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (hasStrokeRef.current && canvasRef.current) {
      const dataUrl = exportCanvasSignatureDataUrl(canvasRef.current);
      onChange({ ...value, signatureDataUrl: dataUrl });
    }
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasStrokeRef.current = false;
    onChange({ ...value, signatureDataUrl: undefined });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoErr(null);
    setPhotoBusy(true);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      onChange({ ...value, receivingPhotoDataUrl: compressed });
    } catch (err) {
      setPhotoErr(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{label}</span>
        <div className="flex items-center gap-1.5 text-[10px] font-semibold">
          {hasSig && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
              <CheckCircle2 className="w-3 h-3" />
              Signed
            </span>
          )}
          {hasPhoto && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
              <CheckCircle2 className="w-3 h-3" />
              Photo ({formatApproxKb(value.receivingPhotoDataUrl)})
            </span>
          )}
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg border border-slate-200">
        <button
          type="button"
          onClick={() => setTab('sign')}
          className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
            tab === 'sign'
              ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <PenTool className="w-3.5 h-3.5" />
          <span>Sign on Screen</span>
          {hasSig && <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />}
        </button>
        <button
          type="button"
          onClick={() => setTab('photo')}
          className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
            tab === 'photo'
              ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          <span>Signed Page Photo</span>
          {hasPhoto && <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />}
        </button>
      </div>

      {tab === 'sign' ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Finger ya mouse se sign karein:</span>
            <button
              type="button"
              onClick={clearSignature}
              className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
            >
              <Eraser className="w-3 h-3" />
              <span>Clear Pad</span>
            </button>
          </div>
          <div className="relative">
            <canvas
              ref={canvasRef}
              width={460}
              height={compact ? 110 : 135}
              data-testid={`${testIdPrefix}-canvas`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={commitCanvas}
              onPointerLeave={commitCanvas}
              onPointerCancel={commitCanvas}
              className={`w-full ${
                compact ? 'h-24' : 'h-32'
              } bg-white border-2 border-dashed border-slate-300 rounded-lg touch-none cursor-crosshair`}
            />
            {!hasSig && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-slate-400">
                Sign inside this box
              </div>
            )}
          </div>
          {hasSig && !hasStrokeRef.current && (
            <div className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-lg">
              <img
                src={value.signatureDataUrl}
                alt="Saved signature preview"
                className="h-10 object-contain bg-white border border-slate-200 rounded px-1"
              />
              <span className="text-[11px] text-emerald-700 font-medium">Signature captured</span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />

          {photoErr && (
            <div className="px-2.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
              {photoErr}
            </div>
          )}

          {value.receivingPhotoDataUrl ? (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <img
                src={value.receivingPhotoDataUrl}
                alt="Signed receiving slip"
                className="w-full max-h-48 object-contain rounded border border-slate-200 bg-white"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600 font-mono">
                  Compressed JPEG · {formatApproxKb(value.receivingPhotoDataUrl)}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-medium"
                  >
                    <Camera className="w-3 h-3" />
                    <span>Retake</span>
                  </button>
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-medium"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Replace</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange({ ...value, receivingPhotoDataUrl: undefined })}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-medium"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 text-center space-y-2.5">
              <ImagePlus className="w-6 h-6 text-slate-400 mx-auto" />
              <div className="text-[11px] text-slate-600">
                Paper page / challan par receiver ka sign karwa kar camera se pic lein ya upload karein.
                <span className="block text-[10px] text-slate-400 mt-0.5">
                  Image khud auto-compress ho kar secure save hogi.
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{photoBusy ? 'Compressing...' : 'Take Camera Photo'}</span>
                </button>
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white text-slate-800 border border-slate-300 hover:bg-slate-100 disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Image</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface ReceivingProofViewerData {
  title: string;
  refNumber: string;
  receiverName: string;
  receiverMobile?: string;
  receivedAt?: string;
  handedOverBy?: string;
  otpCode?: string;
  remarks?: string;
  proofType?: ReceivingProofType;
  signatureDataUrl?: string;
  receivingPhotoDataUrl?: string;
}

interface ReceivingProofModalProps {
  proof: ReceivingProofViewerData | null;
  onClose: () => void;
}

export function ReceivingProofModal({ proof, onClose }: ReceivingProofModalProps) {
  if (!proof) return null;

  const downloadImage = (dataUrl: string, filename: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 print:hidden">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{proof.title}</h3>
            <p className="text-[11px] font-mono text-slate-500">{proof.refNumber}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receiving proof"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <span className="text-slate-500 block">Received By</span>
              <strong className="text-slate-900 text-sm">{proof.receiverName}</strong>
              {proof.receiverMobile && (
                <div className="font-mono text-[11px] text-slate-600">{proof.receiverMobile}</div>
              )}
            </div>
            <div>
              <span className="text-slate-500 block">Handover Details</span>
              <div className="font-mono text-slate-900">
                {proof.receivedAt ? proof.receivedAt.slice(0, 16).replace('T', ' ') : '—'}
              </div>
              <div className="text-[11px] text-slate-600">
                {proof.handedOverBy ? `By: ${proof.handedOverBy}` : ''}
                {proof.otpCode ? ` · OTP: ${proof.otpCode}` : ''}
              </div>
            </div>
            {proof.remarks && (
              <div className="sm:col-span-2 text-slate-700 border-t border-slate-200 pt-2">
                <span className="font-semibold">Remarks:</span> {proof.remarks}
              </div>
            )}
          </div>

          {!proof.signatureDataUrl && !proof.receivingPhotoDataUrl ? (
            <div className="p-6 rounded-lg border border-dashed border-slate-300 text-center text-slate-500">
              No signature or signed page photo attached.
              {proof.otpCode ? ` Verified via OTP: ${proof.otpCode}` : ''}
            </div>
          ) : (
            <div className="space-y-4">
              {proof.signatureDataUrl && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">Digital Signature</span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadImage(proof.signatureDataUrl!, `${proof.refNumber}-signature.png`)
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 print:hidden"
                    >
                      <Download className="w-3 h-3" />
                      Download
                    </button>
                  </div>
                  <div className="p-3 bg-white border border-slate-200 rounded-lg">
                    <img
                      src={proof.signatureDataUrl}
                      alt={`Signature of ${proof.receiverName}`}
                      className="max-h-36 mx-auto object-contain"
                    />
                  </div>
                </div>
              )}

              {proof.receivingPhotoDataUrl && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">Signed Receiving Page Photo</span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadImage(
                          proof.receivingPhotoDataUrl!,
                          `${proof.refNumber}-receiving-photo.jpg`
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900 print:hidden"
                    >
                      <Download className="w-3 h-3" />
                      Download
                    </button>
                  </div>
                  <div className="p-2 bg-white border border-slate-200 rounded-lg">
                    <img
                      src={proof.receivingPhotoDataUrl}
                      alt={`Signed receiving page for ${proof.refNumber}`}
                      className="w-full max-h-[60vh] mx-auto object-contain rounded"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
