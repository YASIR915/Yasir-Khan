import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FileText,
  FolderArchive,
  Layers,
  RefreshCw,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DamagedStockEntry,
  DistributionSale,
  ItemNetRate,
  PharmaReturn,
  Product,
  StockBatch,
} from '../../types/erp';
import { formatMoney } from '../../lib/rbac';
import {
  SAS_LINE_LENGTHS,
  buildSasCompanyZip,
  loadSasDstbidMap,
  sanitizeDstbid,
  saveSasDstbidMap,
  triggerBinaryDownload,
  triggerTextDownload,
} from '../../lib/sasExportEngine';

interface SasDataExportViewProps {
  companyName: string;
  currency: CurrencyCode;
  companies: string[];
  customers: Customer[];
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  pharmaReturns: PharmaReturn[];
  damagedStock?: DamagedStockEntry[];
  itemRates?: ItemNetRate[];
}

type PreviewTab = 'stock' | 'inv' | 'cust';

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMonthRange(offsetMonths = 0): { from: string; to: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1);
  const end = new Date(now.getFullYear(), now.getMonth() + offsetMonths + 1, 0);
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  return { from: fmt(start), to: fmt(end) };
}

function getDaysAgoIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function SasDataExportView({
  companyName,
  currency,
  companies,
  customers,
  products,
  stockBatches,
  distributionSales,
  pharmaReturns,
  damagedStock = [],
  itemRates = [],
}: SasDataExportViewProps) {
  const initialMonth = useMemo(() => getMonthRange(0), []);
  const todayIso = useMemo(() => getTodayIso(), []);

  const companyOptions = useMemo(() => {
    const clean = companies.map((c) => c.trim().toUpperCase()).filter(Boolean);
    return Array.from(new Set(clean));
  }, [companies]);

  const [selectedCompany, setSelectedCompany] = useState<string>(companyOptions[0] || 'ALL');
  const [dstbidMap, setDstbidMap] = useState<Record<string, string>>(() => loadSasDstbidMap());
  const [fromDate, setFromDate] = useState<string>(initialMonth.from);
  const [toDate, setToDate] = useState<string>(todayIso);
  const [stockAsOfDate, setStockAsOfDate] = useState<string>(todayIso);

  const [includeBonusInClosing, setIncludeBonusInClosing] = useState<boolean>(true);
  const [includeZeroStock, setIncludeZeroStock] = useState<boolean>(false);
  const [includeApprovedReturns, setIncludeApprovedReturns] = useState<boolean>(true);
  const [includeDamagedAsShortage, setIncludeDamagedAsShortage] = useState<boolean>(true);

  const [previewTab, setPreviewTab] = useState<PreviewTab>('inv');
  const [previewLimit, setPreviewLimit] = useState<number>(30);
  const [notice, setNotice] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState<boolean>(false);

  const currentDstbid = dstbidMap[selectedCompany] || '116';

  const handleDstbidChange = (comp: string, rawVal: string) => {
    const sanitized = rawVal.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    setDstbidMap((prev) => {
      const next = { ...prev, [comp]: sanitized };
      saveSasDstbidMap(next);
      return next;
    });
  };

  const dataset = useMemo(
    () => ({
      customers,
      products,
      stockBatches,
      distributionSales,
      pharmaReturns,
      damagedStock,
      itemRates,
    }),
    [customers, products, stockBatches, distributionSales, pharmaReturns, damagedStock, itemRates]
  );

  // Build selected company bundle (live preview + instant direct ZIP download)
  const bundle = useMemo(
    () =>
      buildSasCompanyZip(dataset, {
        company: selectedCompany,
        dstbid: sanitizeDstbid(currentDstbid),
        fromDate,
        toDate,
        stockAsOfDate,
        includeBonusInClosing,
        includeZeroStock,
        includeApprovedReturns,
        includeDamagedAsShortage,
      }),
    [
      dataset,
      selectedCompany,
      currentDstbid,
      fromDate,
      toDate,
      stockAsOfDate,
      includeBonusInClosing,
      includeZeroStock,
      includeApprovedReturns,
      includeDamagedAsShortage,
    ]
  );

  // Summary across every individual principal company
  const companySummaries = useMemo(() => {
    return companyOptions.map((comp) => {
      const id = sanitizeDstbid(dstbidMap[comp] || '116');
      const b = buildSasCompanyZip(dataset, {
        company: comp,
        dstbid: id,
        fromDate,
        toDate,
        stockAsOfDate,
        includeBonusInClosing,
        includeZeroStock,
        includeApprovedReturns,
        includeDamagedAsShortage,
      });
      return { company: comp, dstbid: id, bundle: b };
    });
  }, [
    companyOptions,
    dstbidMap,
    dataset,
    fromDate,
    toDate,
    stockAsOfDate,
    includeBonusInClosing,
    includeZeroStock,
    includeApprovedReturns,
    includeDamagedAsShortage,
  ]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 5000);
  };

  const handleDownloadZip = (target = bundle) => {
    triggerBinaryDownload(target.zipBytes, target.zipFileName, 'application/zip');
    showNotice(
      `ZIP ready: ${target.zipFileName} (${target.fileNames.stock}, ${target.fileNames.inv}, ${target.fileNames.cust})`
    );
  };

  const handleDownloadAllCompanyZips = () => {
    if (companySummaries.length === 0 || batchBusy) return;
    setBatchBusy(true);
    companySummaries.forEach((entry, idx) => {
      setTimeout(() => {
        triggerBinaryDownload(entry.bundle.zipBytes, entry.bundle.zipFileName, 'application/zip');
        if (idx === companySummaries.length - 1) {
          setBatchBusy(false);
          showNotice(`${companySummaries.length} company SAS ZIP files downloaded.`);
        }
      }, idx * 350);
    });
  };

  const handleDownloadSingleTxt = (tab: PreviewTab) => {
    triggerTextDownload(bundle.files[tab], bundle.fileNames[tab]);
    showNotice(`Downloaded ${bundle.fileNames[tab]}`);
  };

  const activePreviewText = bundle.files[previewTab];
  const activePreviewLines = useMemo(
    () => activePreviewText.split('\r\n').filter((line) => line.length > 0),
    [activePreviewText]
  );
  const expectedWidth = SAS_LINE_LENGTHS[previewTab];
  const allLinesExact = useMemo(
    () => activePreviewLines.every((l) => l.length === expectedWidth),
    [activePreviewLines, expectedWidth]
  );

  const applyPreset = (preset: 'today' | 'this_month' | 'last_month' | 'last_30' | 'all') => {
    if (preset === 'today') {
      setFromDate(todayIso);
      setToDate(todayIso);
    } else if (preset === 'this_month') {
      const r = getMonthRange(0);
      setFromDate(r.from);
      setToDate(todayIso >= r.from && todayIso <= r.to ? todayIso : r.to);
    } else if (preset === 'last_month') {
      const r = getMonthRange(-1);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (preset === 'last_30') {
      setFromDate(getDaysAgoIso(29));
      setToDate(todayIso);
    } else {
      setFromDate('');
      setToDate('');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <FileArchive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                SAS Data Export (3-File ZIP)
              </h2>
              <p className="text-xs text-slate-500">
                {companyName} — Fixed-width CRLF files per Principal Company:{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {bundle.fileNames.stock}
                </span>
                ,{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {bundle.fileNames.inv}
                </span>
                ,{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {bundle.fileNames.cust}
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleDownloadZip(bundle)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Download ZIP ({selectedCompany})</span>
          </button>

          {companySummaries.length > 1 && (
            <button
              type="button"
              disabled={batchBusy}
              onClick={handleDownloadAllCompanyZips}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors disabled:opacity-60"
            >
              {batchBusy ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderArchive className="w-3.5 h-3.5" />
              )}
              <span>All Companies ({companySummaries.length} ZIPs)</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="truncate">{notice}</span>
        </div>
      )}

      {/* Filters & Options */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              Principal Company
            </label>
            <select
              value={selectedCompany}
              onChange={(e) => setSelectedCompany(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {companyOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="ALL">ALL COMPANIES (Combined)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              Distributor ID (dstbid)
            </label>
            <input
              type="text"
              value={currentDstbid}
              onChange={(e) => handleDstbidChange(selectedCompany, e.target.value)}
              placeholder="116"
              maxLength={6}
              className="w-full px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              Sales From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              Sales To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
              Stock As-Of Date
            </label>
            <input
              type="date"
              value={stockAsOfDate}
              onChange={(e) => setStockAsOfDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">Quick Range:</span>
            {[
              { id: 'today', label: 'Today' },
              { id: 'this_month', label: 'This Month' },
              { id: 'last_month', label: 'Last Month' },
              { id: 'last_30', label: 'Last 30 Days' },
              { id: 'all', label: 'All History' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id as 'today' | 'this_month' | 'last_month' | 'last_30' | 'all')}
                className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeBonusInClosing}
                onChange={(e) => setIncludeBonusInClosing(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Bonus in Closing Stock</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeApprovedReturns}
                onChange={(e) => setIncludeApprovedReturns(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Approved Returns (R)</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeDamagedAsShortage}
                onChange={(e) => setIncludeDamagedAsShortage(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Damaged → SHORTAGE</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeZeroStock}
                onChange={(e) => setIncludeZeroStock(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Zero-Stock Batches</span>
            </label>
          </div>
        </div>
      </div>

      {/* KPI Strip for Selected Export */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Stock Rows
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {bundle.stats.stockRows.toLocaleString('en-US')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
            Cls: {bundle.stats.closingUnits.toLocaleString('en-US')} · Exp: {bundle.stats.expiredUnits.toLocaleString('en-US')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Inv Lines (S / R)
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {bundle.stats.invRows.toLocaleString('en-US')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
            S: {bundle.stats.saleRows.toLocaleString('en-US')} · R: {bundle.stats.returnRows.toLocaleString('en-US')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Customers
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {bundle.stats.customerRows.toLocaleString('en-US')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
            {bundle.stats.uniqueAreas.toLocaleString('en-US')} unique areas
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Net Sale (S − R)
          </div>
          <div className="text-lg font-bold font-mono text-emerald-700 mt-1 truncate">
            {formatMoney(bundle.stats.netSaleValue, currency)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 font-mono truncate">
            Ret: {formatMoney(bundle.stats.returnValue, currency)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 col-span-2 md:col-span-1">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            ZIP Size / Disc
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {(bundle.zipBytes.length / 1024).toFixed(1)} KB
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 font-mono truncate">
            Disc: {formatMoney(bundle.stats.discountTotal, currency)}
          </div>
        </div>
      </div>

      {/* Company-Wise Quick Export Table */}
      {companySummaries.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-800">
            <Layers className="w-4 h-4 text-slate-600" />
            <span>Company-Wise SAS ZIP Ready</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50/70 text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2 font-bold">Company</th>
                  <th className="px-3 py-2 font-bold">dstbid</th>
                  <th className="px-3 py-2 font-bold text-right">Stock Rows</th>
                  <th className="px-3 py-2 font-bold text-right">Sales (S)</th>
                  <th className="px-3 py-2 font-bold text-right">Returns (R)</th>
                  <th className="px-3 py-2 font-bold text-right">Customers</th>
                  <th className="px-3 py-2 font-bold text-right">Net Value</th>
                  <th className="px-4 py-2 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companySummaries.map(({ company, dstbid, bundle: cb }) => {
                  const isActive = selectedCompany === company;
                  return (
                    <tr
                      key={company}
                      className={isActive ? 'bg-blue-50/60' : 'hover:bg-slate-50/80'}
                    >
                      <td className="px-4 py-2 font-bold text-slate-900">
                        <button
                          type="button"
                          onClick={() => setSelectedCompany(company)}
                          className="hover:underline text-left"
                        >
                          {company}
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={dstbidMap[company] ?? dstbid}
                          onChange={(e) => handleDstbidChange(company, e.target.value)}
                          maxLength={6}
                          aria-label={`Distributor ID for ${company}`}
                          className="w-16 px-2 py-0.5 font-mono text-xs font-semibold border border-slate-300 rounded bg-white"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {cb.stats.stockRows}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {cb.stats.saleRows}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-rose-700">
                        {cb.stats.returnRows}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {cb.stats.customerRows}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                        {formatMoney(cb.stats.netSaleValue, currency)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDownloadZip(cb)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-slate-900 hover:bg-blue-600 rounded transition-colors"
                        >
                          <Download className="w-3 h-3" />
                          <span>ZIP</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Live Fixed-Width File Preview */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: 'stock', label: bundle.fileNames.stock, rows: bundle.stats.stockRows, width: SAS_LINE_LENGTHS.stock },
              { id: 'inv', label: bundle.fileNames.inv, rows: bundle.stats.invRows, width: SAS_LINE_LENGTHS.inv },
              { id: 'cust', label: bundle.fileNames.cust, rows: bundle.stats.customerRows, width: SAS_LINE_LENGTHS.cust },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPreviewTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-colors ${
                  previewTab === t.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                <span className="text-[10px] opacity-75">({t.rows})</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              className={`font-mono font-semibold px-2 py-0.5 rounded border ${
                allLinesExact
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {allLinesExact ? 'Exact' : 'Check'} {expectedWidth} cols · CRLF
            </span>
            <select
              value={previewLimit}
              onChange={(e) => setPreviewLimit(Number(e.target.value))}
              className="px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white text-slate-700"
            >
              <option value={25}>First 25 lines</option>
              <option value={100}>First 100 lines</option>
              <option value={500}>First 500 lines</option>
            </select>
            <button
              type="button"
              onClick={() => handleDownloadSingleTxt(previewTab)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded"
            >
              <Download className="w-3 h-3" />
              <span>.txt</span>
            </button>
          </div>
        </div>

        <div className="bg-slate-950 text-slate-100 p-3 overflow-x-auto max-h-[360px] overflow-y-auto">
          <pre className="text-[11px] leading-relaxed font-mono whitespace-pre">
            {activePreviewLines.slice(0, previewLimit + 1).join('\n')}
          </pre>
          {activePreviewLines.length <= 1 && (
            <div className="text-xs text-slate-400 pt-2 font-sans">
              No data rows matched the selected company and date range (header line is still valid).
            </div>
          )}
          {activePreviewLines.length > previewLimit + 1 && (
            <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-800 mt-2 font-sans">
              Showing {previewLimit} of {activePreviewLines.length - 1} data rows — download the ZIP or .txt file for the complete dataset.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
