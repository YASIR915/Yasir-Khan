import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileSpreadsheet,
  Filter,
  Package,
  Printer,
  RotateCcw,
  Search,
  Truck,
  Users,
} from 'lucide-react';
import type {
  CCVDocument,
  CCVInvoiceLock,
  DamagedStockEntry,
  DistributionSale,
  Invoice,
  InvoiceItem,
  ModuleId,
  PharmaReturn,
  Product,
  StockBatch,
} from '../../../types/erp';
import { getLocalDateKey } from '../../../lib/erpService';
import {
  buildCcvItemDistribution,
  buildItemLedger,
  buildItemLedgerOptions,
  formatLedgerDate,
  type ItemLedgerType,
} from '../../../lib/itemLedgerEngine';

interface ItemLedgerViewProps {
  companyName: string;
  ccvLabel?: string;
  products: Product[];
  stockBatches: StockBatch[];
  distributionSales: DistributionSale[];
  invoices: Invoice[];
  invoiceItemsById: Record<string, InvoiceItem[]>;
  pharmaReturns: PharmaReturn[];
  damagedStock: DamagedStockEntry[];
  ccvs: CCVDocument[];
  ccvInvoiceLocks: CCVInvoiceLock[];
  onNavigate?: (mod: ModuleId) => void;
}

function csvCell(value: string | number): string {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

function getMonthStartIso(todayIso: string): string {
  return `${todayIso.slice(0, 7)}-01`;
}

function shiftIsoDays(todayIso: string, deltaDays: number): string {
  const [y, m, d] = todayIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function ItemLedgerView({
  companyName,
  ccvLabel = 'CCV',
  products,
  stockBatches,
  distributionSales,
  invoices,
  invoiceItemsById,
  pharmaReturns,
  damagedStock,
  ccvs,
  ccvInvoiceLocks,
  onNavigate,
}: ItemLedgerViewProps) {
  const todayIso = getLocalDateKey();

  // Top-level CCV selector ('ALL' = full date-range item ledger; otherwise selected CCV ID)
  const [ccvSearch, setCcvSearch] = useState('');
  const [selectedCcvId, setSelectedCcvId] = useState<string>('ALL');

  const [itemSearch, setItemSearch] = useState('');
  const [selectedItemKey, setSelectedItemKey] = useState('');
  const [fromDate, setFromDate] = useState(todayIso);
  const [toDate, setToDate] = useState(todayIso);
  const [ledgerType, setLedgerType] = useState<ItemLedgerType>('normal');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [includeBonusInBalance, setIncludeBonusInBalance] = useState(true);

  const activeCcvs = useMemo(
    () =>
      [...ccvs]
        .filter((c) => c.status !== 'Cancelled')
        .sort((a, b) => {
          const dateCmp = String(b.ccvDate || '').localeCompare(String(a.ccvDate || ''));
          if (dateCmp !== 0) return dateCmp;
          return String(b.ccvNumber || '').localeCompare(String(a.ccvNumber || ''));
        }),
    [ccvs]
  );

  const filteredCcvs = useMemo(() => {
    const q = ccvSearch.trim().toUpperCase();
    if (!q) return activeCcvs;
    return activeCcvs.filter(
      (c) =>
        String(c.ccvNumber || '').toUpperCase().includes(q) ||
        String(c.area || '').toUpperCase().includes(q) ||
        String(c.salesmanName || '').toUpperCase().includes(q) ||
        (c.invoices || []).some((inv) =>
          String(inv.custName || '').toUpperCase().includes(q) ||
          String(inv.invoiceNo || '').toUpperCase().includes(q)
        )
    );
  }, [activeCcvs, ccvSearch]);

  const selectedCcv = useMemo(
    () => (selectedCcvId !== 'ALL' ? activeCcvs.find((c) => c.id === selectedCcvId) || null : null),
    [activeCcvs, selectedCcvId]
  );

  // Full Item Ledger options (when ALL CCVs)
  const itemOptions = useMemo(
    () =>
      buildItemLedgerOptions({
        products,
        stockBatches,
        distributionSales,
        invoices,
        invoiceItemsById,
        ccvs,
      }),
    [products, stockBatches, distributionSales, invoices, invoiceItemsById, ccvs]
  );

  const filteredItemOptions = useMemo(() => {
    const q = itemSearch.trim().toUpperCase();
    if (!q) return itemOptions.slice(0, 250);
    return itemOptions
      .filter(
        (opt) =>
          opt.prodName.toUpperCase().includes(q) ||
          opt.prodCode.toUpperCase().includes(q) ||
          opt.company.toUpperCase().includes(q)
      )
      .slice(0, 250);
  }, [itemOptions, itemSearch]);

  const activeItemKey = useMemo(() => {
    if (selectedItemKey && itemOptions.some((o) => o.key === selectedItemKey)) {
      return selectedItemKey;
    }
    return itemOptions[0]?.key || '';
  }, [itemOptions, selectedItemKey]);

  // Mode A: CCV-Scoped Item Distribution (when a specific CCV number is selected)
  const ccvDistribution = useMemo(() => {
    if (!selectedCcv) return null;
    const itemKeyForCcv = selectedItemKey || 'ALL';
    return buildCcvItemDistribution({
      ccv: selectedCcv,
      itemKey: itemKeyForCcv,
      batchFilter,
      stockBatches,
      products,
    });
  }, [selectedCcv, selectedItemKey, batchFilter, stockBatches, products]);

  const filteredCcvItems = useMemo(() => {
    if (!ccvDistribution) return [];
    const q = itemSearch.trim().toUpperCase();
    if (!q) return ccvDistribution.items;
    return ccvDistribution.items.filter(
      (it) =>
        it.prodName.toUpperCase().includes(q) ||
        it.prodCode.toUpperCase().includes(q) ||
        it.company.toUpperCase().includes(q)
    );
  }, [ccvDistribution, itemSearch]);

  // Mode B: Full Date-Range Item Ledger (when ALL CCVs is selected)
  const ledger = useMemo(() => {
    if (selectedCcv || !activeItemKey) return null;
    return buildItemLedger({
      itemKey: activeItemKey,
      fromDate,
      toDate,
      ledgerType,
      batchFilter,
      includeBonusInBalance,
      products,
      stockBatches,
      distributionSales,
      invoices,
      invoiceItemsById,
      pharmaReturns,
      damagedStock,
      ccvs,
      ccvInvoiceLocks,
    });
  }, [
    selectedCcv,
    activeItemKey,
    fromDate,
    toDate,
    ledgerType,
    batchFilter,
    includeBonusInBalance,
    products,
    stockBatches,
    distributionSales,
    invoices,
    invoiceItemsById,
    pharmaReturns,
    damagedStock,
    ccvs,
    ccvInvoiceLocks,
  ]);

  const printedOn = formatLedgerDate(todayIso);

  const handleSelectCcv = (ccvId: string) => {
    setSelectedCcvId(ccvId);
    setBatchFilter('ALL');
    setItemSearch('');
    if (ccvId !== 'ALL') {
      // Default to ALL items in that CCV so user sees immediately what went out (or pick one item)
      setSelectedItemKey('ALL');
    } else {
      setSelectedItemKey('');
    }
  };

  const handleSelectItem = (key: string) => {
    setSelectedItemKey(key);
    setBatchFilter('ALL');
  };

  const handleExportCsv = () => {
    if (ccvDistribution) {
      const showItemCol = ccvDistribution.itemKey === 'ALL';
      const header = showItemCol
        ? ['DATE', 'INVOICE#', 'PARTY', 'AREA', 'ITEM', 'BATCH', 'EXPIRY', 'ISSUED', 'BONUS', 'TOTAL']
        : ['DATE', 'INVOICE#', 'PARTY', 'AREA', 'BATCH', 'EXPIRY', 'ISSUED', 'BONUS', 'TOTAL'];
      const lines: string[] = [
        csvCell(`${companyName} - ITEM LEDGER (${ccvDistribution.ccv.ccvNumber})`),
        csvCell(
          `${ccvLabel}: ${ccvDistribution.ccv.ccvNumber} | Date: ${formatLedgerDate(ccvDistribution.ccv.ccvDate)} | Item: ${ccvDistribution.itemLabel} | Salesman: ${ccvDistribution.ccv.salesmanName || '—'} | Area: ${ccvDistribution.ccv.area || '—'}`
        ),
        '',
        header.map(csvCell).join(','),
      ];
      ccvDistribution.rows.forEach((r) => {
        const vals = showItemCol
          ? [
              r.displayDate,
              r.invoiceNo,
              r.party,
              r.area,
              r.prodName,
              r.batch,
              r.expiry,
              formatQty(r.issued),
              formatQty(r.bonus),
              formatQty(r.totalUnits),
            ]
          : [
              r.displayDate,
              r.invoiceNo,
              r.party,
              r.area,
              r.batch,
              r.expiry,
              formatQty(r.issued),
              formatQty(r.bonus),
              formatQty(r.totalUnits),
            ];
        lines.push(vals.map(csvCell).join(','));
      });
      lines.push(
        (showItemCol
          ? ['', 'TOTAL', `${ccvDistribution.totalParties} Parties`, '', '', '', '', formatQty(ccvDistribution.totalIssued), formatQty(ccvDistribution.totalBonus), formatQty(ccvDistribution.totalUnits)]
          : ['', 'TOTAL', `${ccvDistribution.totalParties} Parties`, '', '', '', formatQty(ccvDistribution.totalIssued), formatQty(ccvDistribution.totalBonus), formatQty(ccvDistribution.totalUnits)]
        )
          .map(csvCell)
          .join(',')
      );
      const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeCcv = ccvDistribution.ccv.ccvNumber.replace(/[^a-zA-Z0-9_-]+/g, '_');
      a.href = url;
      a.download = `Item_Ledger_${safeCcv}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return;
    }

    if (!ledger) return;
    const header = [
      'DATE',
      'DETAIL',
      'PARTY',
      `${ccvLabel.toUpperCase()}#`,
      'BATCH',
      'EXPIRY',
      'RECEIVED',
      'ISSUED',
      'BONUS',
      'BALANCE',
    ];
    const lines: string[] = [
      csvCell(`${companyName} - ITEM LEDGER`),
      csvCell(
        `Item: ${ledger.prodName}${ledger.prodCode ? ` (${ledger.prodCode})` : ''} | From: ${formatLedgerDate(ledger.fromDate)} To: ${formatLedgerDate(ledger.toDate)} | Ledger Type: ${ledger.ledgerTypeLabel}`
      ),
      '',
      header.map(csvCell).join(','),
      [
        formatLedgerDate(ledger.fromDate),
        'Opening Balance',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        formatQty(ledger.openingBalance),
      ]
        .map(csvCell)
        .join(','),
    ];

    ledger.rows.forEach((row) => {
      lines.push(
        [
          row.displayDate,
          row.detail,
          row.party,
          row.ccvNumber || '',
          row.batch,
          row.expiry,
          formatQty(row.received),
          formatQty(row.issued),
          formatQty(row.bonus),
          formatQty(row.balance),
        ]
          .map(csvCell)
          .join(',')
      );
    });

    lines.push(
      [
        '',
        'TOTAL',
        '',
        '',
        '',
        '',
        formatQty(ledger.totalReceived),
        formatQty(ledger.totalIssued),
        formatQty(ledger.totalBonus),
        formatQty(ledger.closingBalance),
      ]
        .map(csvCell)
        .join(',')
    );

    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = ledger.prodName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
    a.href = url;
    a.download = `Item_Ledger_${safeName}_${ledger.fromDate}_to_${ledger.toDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* CCV Sub-Navigation Strip (hidden on print) */}
      {onNavigate && (
        <div className="print:hidden bg-white border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['ccv_new', `New ${ccvLabel}`],
                ['ccv_list', `${ccvLabel} List`],
                ['ccv_pending', 'Pending Handover'],
                ['ccv_handed_over', 'Handed Over'],
                ['ccv_reports', 'Reports'],
                ['ccv_warehouse', 'Warehouse Queue'],
                ['item_ledger', 'Item Ledger'],
              ] as Array<[ModuleId, string]>
            ).map(([modId, label]) => {
              const active = modId === 'item_ledger';
              return (
                <button
                  key={modId}
                  type="button"
                  onClick={() => onNavigate(modId)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('ccv_list')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to {ccvLabel}</span>
          </button>
        </div>
      )}

      {/* Header & Top CCV Number Selector (hidden when printing) */}
      <div className="print:hidden bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Item Ledger under {ccvLabel}
              </h2>
              <p className="text-xs text-slate-500">
                Upar {ccvLabel} Number select karein — dekhain ke kis kis party ko ye item gaya (Batch, Expiry &amp; Bonus ke sath)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!ledger && !ccvDistribution}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!ledger && !ccvDistribution}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>
          </div>
        </div>

        {/* PROMINENT TOP CCV NUMBER SELECTOR */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4 space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wide text-emerald-900 flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-emerald-700" />
                Step 1: Search {ccvLabel} Number
              </label>
              <input
                type="text"
                value={ccvSearch}
                onChange={(e) => setCcvSearch(e.target.value)}
                placeholder={`Type ${ccvLabel} # (e.g. 1001), Area or Party...`}
                className="w-full px-3 py-2 text-xs bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
              />
            </div>

            <div className="md:col-span-6 space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                Select {ccvLabel} Number ({filteredCcvs.length})
              </label>
              <select
                value={selectedCcvId}
                onChange={(e) => handleSelectCcv(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white border border-emerald-300 rounded-lg text-slate-900"
              >
                <option value="ALL">
                  All {ccvLabel}s (Full Date-Range Item Ledger with Opening / Closing Balance)
                </option>
                {filteredCcvs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.ccvNumber} · {formatLedgerDate(c.ccvDate)} · {c.area || 'All Areas'} · {c.invoiceCount || c.invoices?.length || 0} Inv · Qty: {formatQty(c.totalUnits)}
                    {c.totalBonus > 0 ? `+${formatQty(c.totalBonus)}B` : ''} ({c.status})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 flex justify-end">
              {selectedCcvId !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => handleSelectCcv('ALL')}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>All {ccvLabel}s</span>
                </button>
              )}
            </div>
          </div>

          {selectedCcv && (
            <div className="mt-3 pt-3 border-t border-emerald-200/80 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-emerald-950">
              <span>
                <strong>{ccvLabel}:</strong>{' '}
                <span className="font-mono font-bold">{selectedCcv.ccvNumber}</span>
              </span>
              <span>
                <strong>Date:</strong> {formatLedgerDate(selectedCcv.ccvDate)}
              </span>
              <span>
                <strong>Area:</strong> {selectedCcv.area || '—'}
              </span>
              <span>
                <strong>Salesman:</strong> {selectedCcv.salesmanName || '—'}
              </span>
              <span>
                <strong>Status:</strong>{' '}
                <span className="font-semibold">{selectedCcv.status}</span>
              </span>
              <span>
                <strong>Invoices:</strong> {selectedCcv.invoiceCount || selectedCcv.invoices?.length || 0}
              </span>
            </div>
          )}
        </div>

        {/* Step 2: Item + Filter Controls */}
        {selectedCcv && ccvDistribution ? (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100">
            <div className="md:col-span-5 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                <Search className="w-3 h-3" /> Step 2: Search Item inside {selectedCcv.ccvNumber}
              </label>
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                placeholder="Search item name, code or company..."
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="md:col-span-4 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Select Item ({filteredCcvItems.length})
              </label>
              <select
                value={ccvDistribution.itemKey}
                onChange={(e) => handleSelectItem(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="ALL">
                  ALL ITEMS in {selectedCcv.ccvNumber} ({ccvDistribution.items.length} items)
                </option>
                {filteredCcvItems.map((it) => (
                  <option key={it.key} value={it.key}>
                    {it.prodName}
                    {it.prodCode ? ` [${it.prodCode}]` : ''} — {formatQty(it.totalQty)}
                    {it.totalBonus > 0 ? `+${formatQty(it.totalBonus)}B` : ''} ({it.partyCount}{' '}
                    {it.partyCount === 1 ? 'Party' : 'Parties'})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Batch Filter
              </label>
              <select
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="ALL">All Batches</option>
                {ccvDistribution.availableBatches.map((b) => (
                  <option key={b} value={b}>
                    Batch {b}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100">
            <div className="md:col-span-4 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                <Search className="w-3 h-3" /> Search &amp; Select Item
              </label>
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                placeholder="Search item name, code or company..."
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
              />
              <select
                value={activeItemKey}
                onChange={(e) => handleSelectItem(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                {filteredItemOptions.length === 0 ? (
                  <option value="">No items found</option>
                ) : (
                  filteredItemOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.prodName}
                      {opt.prodCode ? ` [${opt.prodCode}]` : ''}
                      {opt.company ? ` · ${opt.company}` : ''} — Stock: {formatQty(opt.liveStock)}
                      {opt.liveBonus > 0 ? `+${formatQty(opt.liveBonus)}` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                From Date
              </label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
              />
              <div className="flex items-center gap-1 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setFromDate(todayIso);
                    setToDate(todayIso);
                  }}
                  className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFromDate(getMonthStartIso(todayIso));
                    setToDate(todayIso);
                  }}
                  className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                >
                  Month
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFromDate(shiftIsoDays(todayIso, -29));
                    setToDate(todayIso);
                  }}
                  className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                >
                  30d
                </button>
              </div>
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                To Date
              </label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                <Filter className="w-3 h-3" /> Ledger Type
              </label>
              <select
                value={ledgerType}
                onChange={(e) => setLedgerType(e.target.value as ItemLedgerType)}
                className="w-full px-2.5 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                <option value="normal">Normal Ledger</option>
                <option value="fake">Fake / Med.Rep Ledger</option>
                <option value="all">All Ledgers</option>
              </select>
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Batch Filter
              </label>
              <select
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-900"
              >
                <option value="ALL">All Batches</option>
                {(ledger?.availableBatches || []).map((b) => (
                  <option key={b} value={b}>
                    Batch {b}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={includeBonusInBalance}
                  onChange={(e) => setIncludeBonusInBalance(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700"
                />
                <span>Include Bonus in Balance</span>
              </label>
            </div>
          </div>
        )}

        {/* Batch & Expiry Quick Summary Strip (Full Ledger mode) */}
        {ledger && ledger.batchSummaries.length > 0 && (
          <div className="pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-emerald-700" />
                Live Batch &amp; Expiry Summary ({ledger.batchSummaries.length})
              </div>
              {batchFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setBatchFilter('ALL')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" /> Show All Batches
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {ledger.batchSummaries.map((bs) => {
                const isSelected = batchFilter !== 'ALL' && batchFilter === bs.batch;
                return (
                  <button
                    key={`${bs.batch}-${bs.expiry}`}
                    type="button"
                    onClick={() =>
                      setBatchFilter((prev) => (prev === bs.batch ? 'ALL' : bs.batch))
                    }
                    className={`text-left px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                      isSelected
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <span className="font-bold">Batch {bs.batch}</span>
                    <span className={isSelected ? 'text-emerald-100' : 'text-slate-500'}>
                      {' '}
                      · Exp: {bs.expiry}
                    </span>
                    <span className="ml-2 font-mono font-semibold">
                      Stock: {formatQty(bs.closingUnits)}
                      {bs.closingBonus > 0 ? `+${formatQty(bs.closingBonus)}B` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* MODE A: CCV-SCOPED PRINTABLE SHEET ("CCV 1001 MAI YE ITEM KIS KIS KO GYA HAI") */}
      {ccvDistribution && (
        <div className="space-y-4">
          {/* Quick KPI strip */}
          <div className="print:hidden grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Parties Served
              </div>
              <div className="mt-1 text-xl font-extrabold font-mono text-slate-900">
                {ccvDistribution.totalParties}
              </div>
              <div className="text-[11px] text-slate-500">
                {ccvDistribution.totalInvoices} Invoice(s)
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Issued Qty
              </div>
              <div className="mt-1 text-xl font-extrabold font-mono text-slate-900">
                {formatQty(ccvDistribution.totalIssued)}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Bonus Qty
              </div>
              <div className="mt-1 text-xl font-extrabold font-mono text-emerald-800">
                {formatQty(ccvDistribution.totalBonus)}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Units (Qty + Bonus)
              </div>
              <div className="mt-1 text-xl font-extrabold font-mono text-slate-900">
                {formatQty(ccvDistribution.totalUnits)}
              </div>
            </div>
          </div>

          {/* Printable Classic CCV Item Ledger Sheet */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-sm print:rounded-none print:border-0 print:shadow-none print:p-0">
            <div className="text-center mb-2">
              <h1 className="text-lg font-extrabold tracking-wide underline underline-offset-4 text-slate-900">
                ITEM LEDGER — {ccvDistribution.ccv.ccvNumber}
              </h1>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-xs font-bold text-slate-900 mb-1">
              <div>Item: {ccvDistribution.itemLabel}</div>
              <div>
                {ccvLabel}: {ccvDistribution.ccv.ccvNumber} ({formatLedgerDate(ccvDistribution.ccv.ccvDate)})
              </div>
              <div>Salesman: {ccvDistribution.ccv.salesmanName || '—'}</div>
              <div>Area: {ccvDistribution.ccv.area || '—'}</div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-700 mb-1.5">
              <div className="font-medium">
                {companyName} · Status: {ccvDistribution.ccv.status}
              </div>
              <div>
                Page No 1 of 1 &nbsp;&nbsp; Printed On: {printedOn}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse border border-slate-800 text-xs text-slate-900">
                <thead>
                  <tr className="bg-slate-100 text-[11px] font-extrabold uppercase tracking-wide">
                    <th className="border border-slate-800 px-2.5 py-2 text-left whitespace-nowrap">
                      Date
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-left whitespace-nowrap">
                      Invoice #
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-left">
                      Party (Kis Ko Gya)
                    </th>
                    {ccvDistribution.itemKey === 'ALL' && (
                      <th className="border border-slate-800 px-2.5 py-2 text-left">Item</th>
                    )}
                    <th className="border border-slate-800 px-2.5 py-2 text-center whitespace-nowrap">
                      Batch
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-center whitespace-nowrap">
                      Expiry
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                      Issued
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                      Bonus
                    </th>
                    <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ccvDistribution.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={ccvDistribution.itemKey === 'ALL' ? 9 : 8}
                        className="border border-slate-800 px-3 py-5 text-center text-slate-500 italic"
                      >
                        No matching items found inside {ccvDistribution.ccv.ccvNumber}.
                      </td>
                    </tr>
                  ) : (
                    ccvDistribution.rows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="border border-slate-800 px-2.5 py-1.5 whitespace-nowrap font-mono">
                          {r.displayDate}
                        </td>
                        <td className="border border-slate-800 px-2.5 py-1.5 whitespace-nowrap font-mono font-semibold">
                          #{r.invoiceNo || '—'}
                        </td>
                        <td className="border border-slate-800 px-2.5 py-1.5 font-medium">
                          {r.party}
                        </td>
                        {ccvDistribution.itemKey === 'ALL' && (
                          <td className="border border-slate-800 px-2.5 py-1.5 font-semibold">
                            {r.prodName}
                          </td>
                        )}
                        <td className="border border-slate-800 px-2.5 py-1.5 text-center font-mono font-bold whitespace-nowrap">
                          {r.batch}
                        </td>
                        <td
                          className={`border border-slate-800 px-2.5 py-1.5 text-center font-mono whitespace-nowrap ${
                            r.expiry === '—'
                              ? 'text-amber-700 font-semibold'
                              : 'font-semibold text-slate-800'
                          }`}
                        >
                          {r.expiry}
                        </td>
                        <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono font-semibold">
                          {formatQty(r.issued)}
                        </td>
                        <td
                          className={`border border-slate-800 px-2.5 py-1.5 text-right font-mono ${
                            r.bonus > 0
                              ? 'font-extrabold text-emerald-800 print:text-slate-900'
                              : 'text-slate-500'
                          }`}
                        >
                          {formatQty(r.bonus)}
                        </td>
                        <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono font-bold">
                          {formatQty(r.totalUnits)}
                        </td>
                      </tr>
                    ))
                  )}

                  <tr className="font-extrabold bg-slate-100 border-t-2 border-slate-900">
                    <td
                      colSpan={ccvDistribution.itemKey === 'ALL' ? 6 : 5}
                      className="border border-slate-800 px-3 py-2 text-right tracking-wide"
                    >
                      TOTAL ({ccvDistribution.totalParties}{' '}
                      {ccvDistribution.totalParties === 1 ? 'PARTY' : 'PARTIES'})
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                      {formatQty(ccvDistribution.totalIssued)}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                      {formatQty(ccvDistribution.totalBonus)}
                    </td>
                    <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                      {formatQty(ccvDistribution.totalUnits)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Party-Wise Summary Table inside this CCV */}
            {ccvDistribution.partySummaries.length > 0 && (
              <div className="mt-5 pt-4 border-t border-slate-200">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-800 flex items-center gap-1.5 mb-2">
                  <Users className="w-3.5 h-3.5 text-emerald-700" />
                  Party-Wise Summary — {ccvDistribution.ccv.ccvNumber} ({ccvDistribution.itemLabel})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse border border-slate-700 text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[11px] font-bold uppercase">
                        <th className="border border-slate-700 px-2.5 py-1.5 text-left">Party</th>
                        <th className="border border-slate-700 px-2.5 py-1.5 text-left">
                          Invoices
                        </th>
                        <th className="border border-slate-700 px-2.5 py-1.5 text-left">
                          Batch &amp; Expiry
                        </th>
                        <th className="border border-slate-700 px-2.5 py-1.5 text-right">
                          Issued
                        </th>
                        <th className="border border-slate-700 px-2.5 py-1.5 text-right">
                          Bonus
                        </th>
                        <th className="border border-slate-700 px-2.5 py-1.5 text-right">
                          Total Units
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {ccvDistribution.partySummaries.map((ps) => (
                        <tr key={ps.party}>
                          <td className="border border-slate-700 px-2.5 py-1.5 font-semibold">
                            {ps.party}
                          </td>
                          <td className="border border-slate-700 px-2.5 py-1.5 font-mono text-[11px]">
                            {ps.invoices.map((n) => `#${n}`).join(', ') || '—'}
                          </td>
                          <td className="border border-slate-700 px-2.5 py-1.5 font-mono text-[11px]">
                            {ps.batches.join(', ') || '—'}
                          </td>
                          <td className="border border-slate-700 px-2.5 py-1.5 text-right font-mono">
                            {formatQty(ps.totalIssued)}
                          </td>
                          <td className="border border-slate-700 px-2.5 py-1.5 text-right font-mono font-bold text-emerald-800 print:text-slate-900">
                            {formatQty(ps.totalBonus)}
                          </td>
                          <td className="border border-slate-700 px-2.5 py-1.5 text-right font-mono font-bold">
                            {formatQty(ps.totalUnits)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE B: EMPTY STATE */}
      {!ccvDistribution && !ledger && (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
          Upar {ccvLabel} Number ya Item select karein Ledger dekhne ke liye.
        </div>
      )}

      {/* MODE B: FULL DATE-RANGE ITEM LEDGER (when All CCVs selected) */}
      {!ccvDistribution && ledger && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-sm print:rounded-none print:border-0 print:shadow-none print:p-0">
          <div className="text-center mb-2">
            <h1 className="text-lg font-extrabold tracking-wide underline underline-offset-4 text-slate-900">
              ITEM LEDGER
            </h1>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-xs font-bold text-slate-900 mb-1">
            <div>
              Item:{' '}
              <span className="font-extrabold">
                {ledger.prodName}
                {ledger.prodCode ? ` (${ledger.prodCode})` : ''}
              </span>
            </div>
            <div>
              From: {formatLedgerDate(ledger.fromDate)} To {formatLedgerDate(ledger.toDate)}
            </div>
            <div>Ledger Type: {ledger.ledgerTypeLabel}</div>
            {batchFilter !== 'ALL' && <div>Batch: {batchFilter}</div>}
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-700 mb-1.5">
            <div className="font-medium">
              {companyName}
              {ledger.company ? ` · ${ledger.company}` : ''}
            </div>
            <div>
              Page No 1 of 1 &nbsp;&nbsp; Printed On: {printedOn}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-slate-800 text-xs text-slate-900">
              <thead>
                <tr className="bg-slate-100 text-[11px] font-extrabold uppercase tracking-wide">
                  <th className="border border-slate-800 px-2.5 py-2 text-left whitespace-nowrap">
                    Date
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-left">Detail</th>
                  <th className="border border-slate-800 px-2.5 py-2 text-left">Party</th>
                  <th className="border border-slate-800 px-2.5 py-2 text-center whitespace-nowrap">
                    {ccvLabel}#
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-center whitespace-nowrap">
                    Batch
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-center whitespace-nowrap">
                    Expiry
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                    Received
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                    Issued
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                    Bonus
                  </th>
                  <th className="border border-slate-800 px-2.5 py-2 text-right whitespace-nowrap">
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="font-bold bg-slate-50/70">
                  <td className="border border-slate-800 px-2.5 py-1.5 whitespace-nowrap font-mono">
                    {formatLedgerDate(ledger.fromDate)}
                  </td>
                  <td className="border border-slate-800 px-2.5 py-1.5">Opening Balance</td>
                  <td className="border border-slate-800 px-2.5 py-1.5" />
                  <td className="border border-slate-800 px-2.5 py-1.5" />
                  <td className="border border-slate-800 px-2.5 py-1.5" />
                  <td className="border border-slate-800 px-2.5 py-1.5" />
                  <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono" />
                  <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono" />
                  <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono" />
                  <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono">
                    {formatQty(ledger.openingBalance)}
                  </td>
                </tr>

                {ledger.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="border border-slate-800 px-3 py-5 text-center text-slate-500 italic"
                    >
                      No stock movements found for the selected date range and filters.
                    </td>
                  </tr>
                ) : (
                  ledger.rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="border border-slate-800 px-2.5 py-1.5 whitespace-nowrap font-mono">
                        {row.displayDate}
                      </td>
                      <td className="border border-slate-800 px-2.5 py-1.5 font-medium">
                        {row.detail}
                      </td>
                      <td className="border border-slate-800 px-2.5 py-1.5">{row.party}</td>
                      <td className="border border-slate-800 px-2.5 py-1.5 text-center font-mono whitespace-nowrap">
                        {row.ccvNumber && row.ccvId ? (
                          <button
                            type="button"
                            onClick={() => handleSelectCcv(row.ccvId!)}
                            className="text-emerald-800 hover:underline font-bold print:text-slate-900 print:no-underline"
                            title={`Filter to ${row.ccvNumber}`}
                          >
                            {row.ccvNumber}
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="border border-slate-800 px-2.5 py-1.5 text-center font-mono font-bold whitespace-nowrap">
                        {row.batch}
                      </td>
                      <td
                        className={`border border-slate-800 px-2.5 py-1.5 text-center font-mono whitespace-nowrap ${
                          row.expiry === '—'
                            ? 'text-amber-700 font-semibold'
                            : 'font-semibold text-slate-800'
                        }`}
                      >
                        {row.expiry}
                      </td>
                      <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono">
                        {formatQty(row.received)}
                      </td>
                      <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono font-semibold">
                        {formatQty(row.issued)}
                      </td>
                      <td
                        className={`border border-slate-800 px-2.5 py-1.5 text-right font-mono ${
                          row.bonus > 0
                            ? 'font-extrabold text-emerald-800 print:text-slate-900'
                            : 'text-slate-500'
                        }`}
                      >
                        {formatQty(row.bonus)}
                      </td>
                      <td className="border border-slate-800 px-2.5 py-1.5 text-right font-mono font-bold">
                        {formatQty(row.balance)}
                      </td>
                    </tr>
                  ))
                )}

                <tr className="font-extrabold bg-slate-100 border-t-2 border-slate-900">
                  <td
                    colSpan={6}
                    className="border border-slate-800 px-3 py-2 text-right tracking-wide"
                  >
                    TOTAL
                  </td>
                  <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                    {formatQty(ledger.totalReceived)}
                  </td>
                  <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                    {formatQty(ledger.totalIssued)}
                  </td>
                  <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                    {formatQty(ledger.totalBonus)}
                  </td>
                  <td className="border border-slate-800 px-2.5 py-2 text-right font-mono">
                    {formatQty(ledger.closingBalance)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Total Movements: <strong>{ledger.rows.length}</strong> · Closing Stock Balance:{' '}
              <strong className="font-mono">{formatQty(ledger.closingBalance)}</strong>
              {includeBonusInBalance
                ? ' (Issued + Bonus deducted)'
                : ' (Issued only; Bonus shown separately)'}
            </span>
            <span className="print:hidden text-slate-400">
              Kisi bhi {ccvLabel}# par click kar ke usi {ccvLabel} ki party-wise detail dekhein.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
