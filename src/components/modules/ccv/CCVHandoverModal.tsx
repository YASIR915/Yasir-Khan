import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eraser, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { CCVDocument, CCVMenuLabel, CCVPermissionKey, SalesmanDocument, SalesRep } from '../../../types/erp';
import { ActorContext } from '../../../lib/erpService';
import { fetchStaffRoster, StaffRosterItem } from '../../../lib/serverAuthClient';
import { handoverCCV } from '../../../lib/ccvService';

interface CCVHandoverModalProps {
  ccv: CCVDocument | null;
  actor: ActorContext;
  salesReps: SalesRep[];
  salesmen?: SalesmanDocument[];
  ccvLabel?: CCVMenuLabel;
  ccvPermissions?: CCVPermissionKey[];
  onClose: () => void;
  onCompleted: (updated: CCVDocument) => Promise<void> | void;
}

export function CCVHandoverModal({
  ccv,
  actor,
  salesReps,
  salesmen = [],
  ccvLabel = 'CCV',
  ccvPermissions,
  onClose,
  onCompleted,
}: CCVHandoverModalProps) {
  const [receiverType, setReceiverType] = useState<'salesman' | 'staff' | 'custom'>('salesman');
  const [selectedSalesmanId, setSelectedSalesmanId] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const [receiverMobile, setReceiverMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [remarks, setRemarks] = useState('');
  const [staffRoster, setStaffRoster] = useState<StaffRosterItem[]>([]);
  const [hasSignature, setHasSignature] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (!ccv) return;
    setErrorMsg(null);
    setOtpCode('');
    setRemarks('');
    setHasSignature(false);

    const activeSalesmen = salesmen.filter((s) => s.status === 'active');
    const matchedMaster = activeSalesmen.find(
      (s) =>
        (ccv.salesmanId && s.id === ccv.salesmanId) ||
        s.name.trim().toLowerCase() === (ccv.salesmanName || '').trim().toLowerCase()
    );
    const matchedRep = salesReps.find(
      (r) => r.repName.trim().toLowerCase() === (ccv.salesmanName || '').trim().toLowerCase()
    );
    if (matchedMaster) {
      setReceiverType('salesman');
      setSelectedSalesmanId(matchedMaster.id);
      setReceiverName(`${matchedMaster.salesmanCode} - ${matchedMaster.name}`);
      setReceiverMobile(matchedMaster.mobile || '');
    } else if (activeSalesmen.length > 0) {
      setReceiverType('salesman');
      setSelectedSalesmanId('');
      setReceiverName('');
      setReceiverMobile('');
    } else if (matchedRep) {
      setReceiverType('salesman');
      setSelectedSalesmanId(matchedRep.id);
      setReceiverName(matchedRep.repName);
      setReceiverMobile(matchedRep.phone || '');
    } else if (salesReps.length > 0) {
      setReceiverType('salesman');
      setSelectedSalesmanId('');
      setReceiverName(ccv.salesmanName && ccv.salesmanName !== 'Unassigned' ? ccv.salesmanName : '');
      setReceiverMobile('');
    } else {
      setReceiverType('staff');
      setReceiverName('');
      setReceiverMobile('');
    }

    fetchStaffRoster()
      .then((list) => setStaffRoster(list))
      .catch(() => setStaffRoster([]));
  }, [ccv, salesReps, salesmen]);

  if (!ccv) return null;

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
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
    ctx.lineWidth = 2.2;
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
    setHasSignature(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  const generateOtp = () => {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    setOtpCode(code);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanName = receiverName.trim();
    if (!cleanName) {
      setErrorMsg('Receiver name is required before locking handover.');
      return;
    }

    let signatureDataUrl: string | undefined;
    if (hasSignature && canvasRef.current) {
      signatureDataUrl = canvasRef.current.toDataURL('image/png');
    }

    setBusy(true);
    try {
      const updated = await handoverCCV(
        actor,
        ccv,
        {
          receiverName: cleanName,
          receiverType,
          receiverMobile: receiverMobile.trim() || undefined,
          signatureDataUrl,
          otpCode: otpCode.trim() || undefined,
          remarks: remarks.trim() || undefined,
        },
        ccvPermissions
      );
      await onCompleted(updated);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to complete CCV handover.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ccv-handover-title"
        className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6"
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 id="ccv-handover-title" className="text-base font-bold text-slate-900">
                Handover &amp; Lock {ccvLabel}: <span className="font-mono">{ccv.ccvNumber}</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {ccv.area} · {ccv.invoiceCount} Invoices · Salesman: {ccv.salesmanName}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close handover modal"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
          <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            After handover, status changes to <strong>Handed Over</strong> and this {ccvLabel} becomes strictly{' '}
            <strong>locked</strong>. Only a user with <strong>CCV Reopen</strong> permission can unlock it with a
            reason.
          </span>
        </div>

        {errorMsg && (
          <div className="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Receiver Source Tabs */}
          <div>
            <span className="block text-xs font-medium text-slate-700 mb-1.5">Receiver Source</span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'salesman' as const, label: 'Salesman' },
                { id: 'staff' as const, label: 'Employee / Staff' },
                { id: 'custom' as const, label: 'Free Text' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReceiverType(opt.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    receiverType === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {receiverType === 'salesman' && (
            <div>
              <label htmlFor="handover-salesman-select" className="block text-xs font-medium text-slate-700 mb-1">
                Select Salesman / Booker (Master List)
              </label>
              <select
                id="handover-salesman-select"
                value={selectedSalesmanId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedSalesmanId(id);
                  const master = salesmen.find((s) => s.id === id);
                  if (master) {
                    setReceiverName(`${master.salesmanCode} - ${master.name}`);
                    if (master.mobile) setReceiverMobile(master.mobile);
                    return;
                  }
                  const found = salesReps.find((r) => r.id === id);
                  if (found) {
                    setReceiverName(found.repName);
                    if (found.phone) setReceiverMobile(found.phone);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Choose from Salesman Master --</option>
                {salesmen.some((s) => s.status === 'active')
                  ? salesmen
                      .filter((s) => s.status === 'active')
                      .sort((a, b) => a.salesmanCode.localeCompare(b.salesmanCode))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.salesmanCode} - {s.name} ({s.type}){s.mobile ? ` · ${s.mobile}` : ''}
                        </option>
                      ))
                  : salesReps.map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {rep.repCode ? `${rep.repCode} - ` : ''}{rep.repName} {rep.phone ? `· ${rep.phone}` : ''}
                      </option>
                    ))}
              </select>
            </div>
          )}

          {receiverType === 'staff' && (
            <div>
              <label htmlFor="handover-staff-select" className="block text-xs font-medium text-slate-700 mb-1">
                Select Staff / Employee
              </label>
              <select
                id="handover-staff-select"
                value={selectedStaffId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedStaffId(id);
                  const found = staffRoster.find((s) => s.id === id);
                  if (found) {
                    setReceiverName(found.displayName);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Choose Staff Account --</option>
                {staffRoster.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.displayName} ({st.department} · {st.jobTitle})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="handover-receiver-name" className="block text-xs font-medium text-slate-700 mb-1">
                Receiver Name *
              </label>
              <input
                id="handover-receiver-name"
                type="text"
                required
                maxLength={120}
                value={receiverName}
                onChange={(e) => setReceiverName(e.target.value)}
                placeholder="e.g. Ali Khan / Rider"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="handover-receiver-mobile" className="block text-xs font-medium text-slate-700 mb-1">
                Receiver Mobile (Optional)
              </label>
              <input
                id="handover-receiver-mobile"
                type="tel"
                maxLength={40}
                value={receiverMobile}
                onChange={(e) => setReceiverMobile(e.target.value)}
                placeholder="03XX-XXXXXXX"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Optional OTP */}
          <div>
            <label htmlFor="handover-otp" className="block text-xs font-medium text-slate-700 mb-1">
              Handover OTP / Confirmation Code (Optional)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="handover-otp"
                type="text"
                maxLength={16}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="e.g. 4829"
                className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={generateOtp}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Generate 4-Digit OTP</span>
              </button>
            </div>
          </div>

          {/* Signature Pad */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-slate-700">Receiver Signature (Optional)</span>
              <button
                type="button"
                onClick={clearSignature}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
              >
                <Eraser className="w-3 h-3" />
                <span>Clear Pad</span>
              </button>
            </div>
            <canvas
              ref={canvasRef}
              width={440}
              height={130}
              data-testid="ccv-signature-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              className="w-full h-32 bg-slate-50 border border-dashed border-slate-300 rounded-lg touch-none cursor-crosshair"
            />
          </div>

          <div>
            <label htmlFor="handover-remarks" className="block text-xs font-medium text-slate-700 mb-1">
              Handover Remarks (Optional)
            </label>
            <input
              id="handover-remarks"
              type="text"
              maxLength={300}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Carton count, dispatch van note..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span>
              Handed Over By: <strong className="text-slate-900">{actor.displayName}</strong>
            </span>
            <span>Timestamp: Auto-recorded on confirmation</span>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{busy ? 'Locking Handover...' : 'Confirm Handover & Lock'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
