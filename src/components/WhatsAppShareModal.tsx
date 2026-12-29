import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Phone,
  Search,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import {
  RecentWhatsAppContact,
  WhatsAppRecipientOption,
  buildDefaultWhatsAppMessage,
  buildWhatsAppAppUrl,
  buildWhatsAppDirectWebUrl,
  canCopyImageToClipboard,
  canSharePdfViaNativeSheet,
  copyImageBlobToClipboard,
  copyTextToClipboard,
  downloadBlobFile,
  downloadPdfFile,
  formatWhatsAppPhoneDisplay,
  loadRecentWhatsAppRecipients,
  normalizeWhatsAppPhone,
  saveRecentWhatsAppRecipient,
  sharePdfWithNativeSheet,
} from '../lib/whatsappShare';
import { renderPdfFirstPageToPngBlob } from '../lib/pdfToImage';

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
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPageCount, setPreviewPageCount] = useState(1);
  const [renderingImage, setRenderingImage] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [selectedLabel, setSelectedLabel] = useState('');
  const [message, setMessage] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [recentContacts, setRecentContacts] = useState<RecentWhatsAppContact[]>([]);

  useEffect(() => {
    if (!request) {
      setPdfFile(null);
      setPreviewBlob(null);
      setPreviewPageCount(1);
      setBuildError(null);
      setStatusNotice(null);
      return;
    }

    let cancelled = false;
    setBuilding(true);
    setBuildError(null);
    setStatusNotice(null);
    setPreviewBlob(null);
    setPreviewPageCount(1);
    setPhoneInput(request.suggestedPhone || '');
    setRecipientSearch(request.suggestedRecipientName || '');
    setSelectedLabel(request.suggestedRecipientName || '');
    setRecentContacts(loadRecentWhatsAppRecipients());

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
        setRenderingImage(true);
        renderPdfFirstPageToPngBlob(file, 2.0)
          .then((res) => {
            if (cancelled) return;
            setPreviewBlob(res.blob);
            setPreviewPageCount(res.pageCount);
          })
          .catch(() => {
            // Optional image preview fallback — PDF download still works
          })
          .finally(() => {
            if (!cancelled) setRenderingImage(false);
          });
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

  useEffect(() => {
    if (!previewBlob) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(previewBlob);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [previewBlob]);

  const normalizedPhone = useMemo(() => normalizeWhatsAppPhone(phoneInput), [phoneInput]);
  const formattedPhone = useMemo(() => formatWhatsAppPhoneDisplay(phoneInput), [phoneInput]);
  const supportsDirectFileShare = useMemo(
    () => Boolean(pdfFile && canSharePdfViaNativeSheet(pdfFile)),
    [pdfFile]
  );
  const supportsImageCopy = useMemo(() => canCopyImageToClipboard(), []);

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

  const waDirectWebUrl = buildWhatsAppDirectWebUrl(phoneInput, message);
  const waAppUrl = buildWhatsAppAppUrl(phoneInput, message);
  const pngFileName = `${(pdfFile?.name || 'document.pdf').replace(/\.pdf$/i, '')}.png`;

  const rememberPhone = () => {
    if (!normalizedPhone) return;
    setRecentContacts(saveRecentWhatsAppRecipient(phoneInput, selectedLabel));
  };

  const handleNativeShare = async () => {
    if (!pdfFile) return;
    rememberPhone();
    const result = await sharePdfWithNativeSheet(pdfFile, request.title, message);
    if (result === 'shared') {
      setStatusNotice('PDF file shared directly! Select WhatsApp recipient to complete sending.');
    } else if (result === 'cancelled') {
      setStatusNotice('Share cancelled. You can retry or use WhatsApp Web below.');
    } else {
      downloadPdfFile(pdfFile);
      await copyTextToClipboard(message);
      setStatusNotice(
        'Direct file share is unavailable on this browser. PDF downloaded — open WhatsApp Web and attach the PDF.'
      );
    }
  };

  const handleCopyImageAndOpenWeb = async () => {
    rememberPhone();
    if (previewBlob && supportsImageCopy) {
      const ok = await copyImageBlobToClipboard(previewBlob);
      if (ok) {
        setStatusNotice(
          `Bill/Report Image copy ho gayi! WhatsApp Web khul raha hai — chat mein Ctrl+V dabayein aur Send kar dein.${
            previewPageCount > 1 ? ` (Page 1 of ${previewPageCount}; mukammal PDF ke liye "Save PDF" dabayein.)` : ''
          }`
        );
        return;
      }
    }
    if (pdfFile) {
      downloadPdfFile(pdfFile);
    }
    await copyTextToClipboard(message);
    setStatusNotice(
      `Image copy support nahi mili, is liye PDF (${pdfFile?.name || 'report.pdf'}) download ho gayi. WhatsApp Web mein Attach (+) se bhej dein.`
    );
  };

  const handleCopyImageOnly = async () => {
    if (!previewBlob) return;
    const ok = await copyImageBlobToClipboard(previewBlob);
    if (ok) {
      setStatusNotice('Bill/Report Image clipboard mein copy ho gayi! WhatsApp Web mein Ctrl+V press karein.');
    } else {
      downloadBlobFile(previewBlob, pngFileName);
      setStatusNotice('Clipboard blocked tha — PNG image download ho gayi.');
    }
  };

  const handlePrepareDesktopWhatsApp = async () => {
    rememberPhone();
    if (pdfFile) {
      downloadPdfFile(pdfFile);
    }
    await copyTextToClipboard(message);
    setStatusNotice(
      `PDF (${pdfFile?.name || 'report.pdf'}) download ho gayi! WhatsApp Web direct chat khul rahi hai — Attach (+) click karke PDF bhej dein.`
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
      aria-label="Send PDF via WhatsApp Web (Free)"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-emerald-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                WhatsApp Web Direct Send (100% Free)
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
          {/* Prepared PDF + Live Page-1 Image Preview */}
          <div className="flex flex-col sm:flex-row gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
            {previewUrl ? (
              <div className="w-full sm:w-28 h-32 rounded-md border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                <img
                  src={previewUrl}
                  alt="Preview of document page 1"
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="w-full sm:w-28 h-24 sm:h-32 rounded-md border border-dashed border-slate-300 bg-white shrink-0 flex flex-col items-center justify-center text-[10px] text-slate-400">
                <FileText className="w-5 h-5 mb-1" />
                <span>{renderingImage ? 'Rendering...' : 'PDF Ready'}</span>
              </div>
            )}

            <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  {building ? 'Generating PDF document...' : pdfFile?.name || 'PDF not ready'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {pdfFile
                    ? `${Math.max(1, Math.round(pdfFile.size / 1024))} KB · ${previewPageCount} page${
                        previewPageCount > 1 ? 's' : ''
                      } · Free WhatsApp Web (No API Fee)`
                    : buildError || 'Preparing document'}
                </div>
                {previewBlob && (
                  <div className="text-[10.5px] text-emerald-700 font-medium mt-1">
                    Fast Mode Ready: Copy Image dabaa kar WhatsApp Web mein direct Ctrl+V paste karein!
                  </div>
                )}
              </div>

              {pdfFile && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {previewBlob && supportsImageCopy && (
                    <button
                      type="button"
                      onClick={handleCopyImageOnly}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>Copy Image</span>
                    </button>
                  )}
                  {previewBlob && (
                    <button
                      type="button"
                      onClick={() => downloadBlobFile(previewBlob, pngFileName)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Save PNG</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadPdfFile(pdfFile)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save PDF</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {buildError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
              {buildError}
            </div>
          )}

          {/* Recipient WhatsApp Phone */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800">
              Recipient WhatsApp Number (Optional — leave blank to pick inside WhatsApp Web)
            </label>
            <div className="relative">
              <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  setSelectedLabel('');
                }}
                placeholder="e.g. 0300-1234567 or +92 333 1234567"
                className="w-full pl-8 pr-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            {phoneInput.trim() && (
              <div className="text-[11px] text-slate-600">
                {normalizedPhone ? (
                  <span className="text-emerald-700 font-medium">
                    Direct WhatsApp Web Format Ready: {formattedPhone}
                  </span>
                ) : (
                  <span className="text-amber-700">
                    Enter at least 10 digits (e.g. 03001234567 -&gt; +92 300 1234567).
                  </span>
                )}
              </div>
            )}

            {recentContacts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[10.5px] font-medium text-slate-500">Recent:</span>
                {recentContacts.map((c) => {
                  const active = normalizedPhone === c.normalized;
                  return (
                    <button
                      key={c.normalized}
                      type="button"
                      onClick={() => {
                        setPhoneInput(c.phone);
                        setSelectedLabel(c.label || '');
                      }}
                      className={`px-2 py-0.5 text-[10.5px] font-mono rounded-md border transition-colors ${
                        active
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-semibold'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {c.label ? `${c.label} (${c.phone})` : c.phone}
                    </button>
                  );
                })}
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
                      onClick={() => {
                        setPhoneInput(r.phone);
                        setSelectedLabel(r.name);
                      }}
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

            <a
              href={waDirectWebUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleCopyImageAndOpenWeb}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-sm text-center"
            >
              <ImageIcon className="w-4 h-4" />
              <span>Copy Image &amp; Open WhatsApp Web Directly (Ctrl+V Paste)</span>
            </a>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <a
                href={waDirectWebUrl}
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
              <strong>100% Free Flow:</strong> PC par <em>Copy Image &amp; Open WhatsApp Web</em> dabaa kar chat mein sirf <strong>Ctrl+V</strong> press karein aur bhej dein — ya multi-page PDF ke liye <em>Download PDF &amp; Open WhatsApp Web</em> use karein. Koi Meta API fee nahi.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

