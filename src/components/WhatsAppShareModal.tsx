import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  MessageCircle,
  Phone,
  Search,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import {
  WhatsAppRecipientOption,
  buildDefaultWhatsAppMessage,
  buildWhatsAppAppUrl,
  buildWhatsAppWebUrl,
  canSharePdfViaNativeSheet,
  copyTextToClipboard,
  downloadPdfFile,
  formatWhatsAppPhoneDisplay,
  normalizeWhatsAppPhone,
  sharePdfWithNativeSheet,
} from '../lib/whatsappShare';

export interface WhatsAppPdfRequest {
  title: string;
  subtitle?: string;
  suggestedRecipientName?: string;
  suggestedPhone?: string;
  defaultMessage?: string;
  buildFile: () => File | Promise<File>;
}

interface WhatsAppShareModalProps {
  request: WhatsAppPdfRequest | null;
  companyName: string;
  recipients: WhatsAppRecipientOption[];
  onClose: () => void;
}

export function WhatsAppShareModal({
  request,
  companyName,
  recipients,
  onClose,
}: WhatsAppShareModalProps) {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [message, setMessage] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!request) {
      setPdfFile(null);
      setBuildError(null);
      setStatusNotice(null);
      return;
    }

    let cancelled = false;
    setBuilding(true);
    setBuildError(null);
    setStatusNotice(null);
    setPhoneInput(request.suggestedPhone || '');
    setRecipientSearch(request.suggestedRecipientName || '');

    Promise.resolve(request.buildFile())
      .then((file) => {
        if (cancelled) return;
        setPdfFile(file);
        setMessage(
          request.defaultMessage ||
            buildDefaultWhatsAppMessage({
              companyName,
              title: request.title,
              subtitle: request.subtitle,
              fileName: file.name,
            })
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setBuildError(err instanceof Error ? err.message : 'Unable to generate PDF file.');
      })
      .finally(() => {
        if (!cancelled) setBuilding(false);
      });

    return () => {
      cancelled = true;
    };
  }, [request, companyName]);

  const normalizedPhone = useMemo(() => normalizeWhatsAppPhone(phoneInput), [phoneInput]);
  const formattedPhone = useMemo(() => formatWhatsAppPhoneDisplay(phoneInput), [phoneInput]);
  const supportsDirectFileShare = useMemo(
    () => Boolean(pdfFile && canSharePdfViaNativeSheet(pdfFile)),
    [pdfFile]
  );

  const filteredRecipients = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    const list = q
      ? recipients.filter((r) =>
          `${r.name} ${r.subLabel} ${r.phone} ${r.kind}`.toLowerCase().includes(q)
        )
      : recipients;
    return list.slice(0, 12);
  }, [recipients, recipientSearch]);

  if (!request) return null;

  const waWebUrl = buildWhatsAppWebUrl(phoneInput, message);
  const waAppUrl = buildWhatsAppAppUrl(phoneInput, message);

  const handleNativeShare = async () => {
    if (!pdfFile) return;
    const result = await sharePdfWithNativeSheet(pdfFile, request.title, message);
    if (result === 'shared') {
      setStatusNotice('PDF file shared directly! Select WhatsApp recipient to complete sending.');
    } else if (result === 'cancelled') {
      setStatusNotice('Share cancelled. You can retry or use Download + Open WhatsApp below.');
    } else {
      downloadPdfFile(pdfFile);
      await copyTextToClipboard(message);
      setStatusNotice(
        'Direct file share is unavailable on this browser. PDF downloaded — click "Open WhatsApp Web" and attach the PDF.'
      );
    }
  };

  const handlePrepareDesktopWhatsApp = async () => {
    if (pdfFile) {
      downloadPdfFile(pdfFile);
    }
    await copyTextToClipboard(message);
    setStatusNotice(
      `PDF (${pdfFile?.name || 'report.pdf'}) downloaded to your device! WhatsApp chat is opening — click Attach (+) and choose this PDF.`
    );
  };

  const handleCopyMessage = async () => {
    const ok = await copyTextToClipboard(message);
    setStatusNotice(ok ? 'WhatsApp summary message copied to clipboard.' : 'Copy failed — select and copy text manually.');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Send PDF via WhatsApp (Free)"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-emerald-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                WhatsApp Direct PDF Send (100% Free)
              </h3>
              <p className="text-[11px] text-slate-600 truncate">{request.title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close WhatsApp share modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Prepared PDF badge */}
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-slate-700 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  {building ? 'Generating PDF document...' : pdfFile?.name || 'PDF not ready'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {pdfFile
                    ? `${Math.max(1, Math.round(pdfFile.size / 1024))} KB · Ready for free WhatsApp transfer`
                    : buildError || 'Preparing document'}
                </div>
              </div>
            </div>
            {pdfFile && (
              <button
                type="button"
                onClick={() => downloadPdfFile(pdfFile)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save Copy</span>
              </button>
            )}
          </div>

          {buildError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
              {buildError}
            </div>
          )}

          {/* Recipient WhatsApp Phone */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800">
              Recipient WhatsApp Number (Optional — leave blank to pick inside WhatsApp)
            </label>
            <div className="relative">
              <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="e.g. 0300-1234567 or +92 333 1234567"
                className="w-full pl-8 pr-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            {phoneInput.trim() && (
              <div className="text-[11px] text-slate-600">
                {normalizedPhone ? (
                  <span className="text-emerald-700 font-medium">
                    WhatsApp Format Ready: {formattedPhone}
                  </span>
                ) : (
                  <span className="text-amber-700">
                    Enter at least 10 digits (e.g. 03001234567 -&gt; +92 300 1234567).
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Directory Quick-Pick (Customers & MRs) */}
          {recipients.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Quick Pick Customer / MR Phone
                </span>
                <span className="text-[11px] text-slate-500">{recipients.length} saved contacts</span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={recipientSearch}
                  onChange={(e) => setRecipientSearch(e.target.value)}
                  placeholder="Search pharmacy, party, or MR name..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredRecipients.map((r) => {
                  const selected =
                    normalizedPhone !== '' && normalizeWhatsAppPhone(r.phone) === normalizedPhone;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setPhoneInput(r.phone)}
                      className={`text-left px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                        selected
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                          : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="font-medium truncate">{r.name}</div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">
                        {r.kind} · {r.phone}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Message text */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800">
                WhatsApp Message Caption
              </label>
              <button
                type="button"
                onClick={handleCopyMessage}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
              >
                <Copy className="w-3 h-3" />
                <span>Copy Text</span>
              </button>
            </div>
            <textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {statusNotice && (
            <div className="flex items-start gap-2 px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>{statusNotice}</span>
            </div>
          )}

          {/* Free Send Actions */}
          <div className="pt-2 border-t border-slate-200 space-y-2.5">
            {supportsDirectFileShare && (
              <button
                type="button"
                disabled={!pdfFile || building}
                onClick={handleNativeShare}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg shadow-sm"
              >
                <Share2 className="w-4 h-4" />
                <span>Direct Send PDF File to WhatsApp (Mobile / Share Sheet)</span>
              </button>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <a
                href={waWebUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handlePrepareDesktopWhatsApp}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg text-center"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Download PDF &amp; Open WhatsApp Web</span>
              </a>

              <a
                href={waAppUrl}
                onClick={handlePrepareDesktopWhatsApp}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-lg text-center"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Download PDF &amp; Open WhatsApp App</span>
              </a>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              <strong>Free Mode Tip:</strong> Mobile phone par <em>Direct Send PDF File</em> seedha PDF file WhatsApp mein attach kar deta hai. Desktop PC par PDF download hoti hai aur WhatsApp chat direct khulti hai — sirf PDF drag/attach karein (no API fee).
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
