import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  Grid,
  MessageSquare,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  Customer,
  CustomerClaim,
  DistributionSale,
  Expense,
  Invoice,
  ItemNetRate,
  Product,
  StockBatch,
} from '../../types/erp';
import type { ErpExtensionsState, SavedReportTemplate } from '../../types/extensions';
import {
  daysBetweenIso,
  exportRowsToCsv,
  exportRowsToExcel,
  exportRowsToPdf,
  formatPkr,
  makeExtId,
} from '../../lib/erpExtensionsStore';
import { normalizeWhatsAppPhone } from '../../lib/whatsappShare';

interface SmartAnalyticsViewProps {
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  distributionSales: DistributionSale[];
  stockBatches: StockBatch[];
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  itemRates: ItemNetRate[];
  expenses: Expense[];
  claims: CustomerClaim[];
  principalCompanies: string[];
  companyName: string;
}

type TabId = 'forecast' | 'churn' | 'cross_sell' | 'margin_leak' | 'report_builder';
type DatasetKey = SavedReportTemplate['dataset'];

const DATASET_COLUMNS: Record<DatasetKey, Array<{ key: string; label: string }>> = {
  distribution_sales: [
    { key: 'isoDate', label: 'Date' },
    { key: 'company', label: 'Company' },
    { key: 'invoiceNo', label: 'Invoice #' },
    { key: 'custName', label: 'Party' },
    { key: 'prodName', label: 'Item' },
    { key: 'unit', label: 'Units' },
    { key: 'bonus', label: 'Bonus' },
    { key: 'discount', label: 'Discount' },
    { key: 'netValue', label: 'Net Value' },
    { key: 'bookerName', label: 'Salesman' },
  ],
  invoices: [
    { key: 'issueDate', label: 'Date' },
    { key: 'invoiceNumber', label: 'Invoice #' },
    { key: 'customerName', label: 'Customer' },
    { key: 'salesmanName', label: 'Salesman' },
    { key: 'totalAmount', label: 'Total Amount' },
    { key: 'status', label: 'Status' },
  ],
  stock_batches: [
    { key: 'company', label: 'Company' },
    { key: 'prodCode', label: 'Code' },
    { key: 'prodName', label: 'Product' },
    { key: 'batchCode', label: 'Batch' },
    { key: 'expiryDate', label: 'Expiry' },
    { key: 'closingUnits', label: 'Units' },
    { key: 'closingBonus', label: 'Bonus' },
    { key: 'batchPrice', label: 'Price' },
  ],
  customers: [
    { key: 'custCode', label: 'Code' },
    { key: 'company', label: 'Party' },
    { key: 'name', label: 'Contact' },
    { key: 'phone', label: 'Phone' },
    { key: 'address', label: 'Address' },
    { key: 'status', label: 'Status' },
  ],
  expenses: [
    { key: 'expenseDate', label: 'Date' },
    { key: 'title', label: 'Title' },
    { key: 'category', label: 'Category' },
    { key: 'vendorName', label: 'Vendor' },
    { key: 'amount', label: 'Amount' },
    { key: 'status', label: 'Status' },
  ],
  claims: [
    { key: 'claimDate', label: 'Date' },
    { key: 'claimNumber', label: 'Claim #' },
    { key: 'company', label: 'Company' },
    { key: 'customerName', label: 'Party' },
    { key: 'claimAmount', label: 'Claim Amt' },
    { key: 'remainingAmount', label: 'Remaining' },
    { key: 'status', label: 'Status' },
  ],
  pdcs: [
    { key: 'chequeDate', label: 'Due Date' },
    { key: 'direction', label: 'Type' },
    { key: 'chequeNumber', label: 'Cheque #' },
    { key: 'bankName', label: 'Bank' },
    { key: 'partyName', label: 'Party' },
    { key: 'amount', label: 'Amount' },
    { key: 'status', label: 'Status' },
  ],
};

export function SmartAnalyticsView({
  extensions,
  onUpdateExtensions,
  distributionSales,
  stockBatches,
  products,
  customers,
  invoices,
  itemRates,
  expenses,
  claims,
  principalCompanies,
  companyName,
}: SmartAnalyticsViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<TabId>('forecast');
  const [silentThresholdDays, setSilentThresholdDays] = useState(30);
  const [maxDiscountPctAlert, setMaxDiscountPctAlert] = useState(12);

  // --- #1 Demand & Stock-Out Forecast ---
  const forecastRows = useMemo(() => {
    const stockMap = new Map<string, { name: string; company: string; units: number }>();
    for (const b of stockBatches) {
      const k = (b.prodCode || b.prodName || '').trim().toUpperCase();
      if (!k) continue;
      const cur = stockMap.get(k) || { name: b.prodName || b.prodCode, company: b.company || '', units: 0 };
      cur.units += Math.max(0, (Number(b.closingUnits) || 0) + (Number(b.closingBonus) || 0));
      stockMap.set(k, cur);
    }
    for (const p of products) {
      const k = (p.sku || p.name || '').trim().toUpperCase();
      if (!k || stockMap.has(k)) continue;
      stockMap.set(k, { name: p.name, company: p.category || '', units: Math.max(0, Number(p.stockQty) || 0) });
    }

    const salesQty = new Map<string, { name: string; company: string; units: number }>();
    let minDate = today;
    for (const s of distributionSales) {
      const d = (s.isoDate || '').slice(0, 10);
      if (d && d < minDate) minDate = d;
      if (d && daysBetweenIso(d, today) <= 90) {
        const k = (s.prodCode || s.prodName || '').trim().toUpperCase();
        if (!k) continue;
        const cur = salesQty.get(k) || { name: s.prodName, company: s.company || '', units: 0 };
        cur.units += Math.max(0, Number(s.unit) || 0);
        salesQty.set(k, cur);
      }
    }
    const windowDays = Math.max(15, Math.min(90, daysBetweenIso(minDate, today) || 30));

    return Array.from(salesQty.entries())
      .map(([code, sold]) => {
        const st = stockMap.get(code);
        const currentStock = st?.units || 0;
        const avgDaily = sold.units / windowDays;
        const daysLeft = avgDaily > 0 ? currentStock / avgDaily : 999;
        const suggestedReorder = Math.max(0, Math.ceil(avgDaily * 30 - currentStock));
        return {
          code,
          name: sold.name,
          company: sold.company || st?.company || '—',
          sold90d: sold.units,
          currentStock,
          avgDaily,
          daysLeft,
          suggestedReorder,
        };
      })
      .filter((r) => r.sold90d > 0)
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 80);
  }, [distributionSales, stockBatches, products, today]);

  // --- #2 Churn / Silent Party Detector ---
  const silentParties = useMemo(() => {
    const map = new Map<string, { name: string; salesman: string; phone: string; lastDate: string; totalValue: number; orders: number }>();
    for (const c of customers) {
      const key = (c.custCode || c.company || c.name || '').trim().toLowerCase();
      if (!key) continue;
      map.set(key, {
        name: c.company || c.name,
        salesman: '',
        phone: c.phone || '',
        lastDate: '',
        totalValue: 0,
        orders: 0,
      });
    }
    for (const s of distributionSales) {
      const key = (s.custCode || s.custName || '').trim().toLowerCase();
      if (!key) continue;
      const cur = map.get(key) || { name: s.custName, salesman: s.bookerName || '', phone: s.custPhone || '', lastDate: '', totalValue: 0, orders: 0 };
      const d = (s.isoDate || '').slice(0, 10);
      if (d && d > cur.lastDate) {
        cur.lastDate = d;
        cur.salesman = s.bookerName || cur.salesman;
      }
      cur.totalValue += Number(s.netValue) || 0;
      cur.orders += 1;
      map.set(key, cur);
    }
    for (const inv of invoices) {
      const key = (inv.customerName || '').trim().toLowerCase();
      if (!key) continue;
      const cur = map.get(key) || { name: inv.customerName, salesman: inv.salesmanName || '', phone: '', lastDate: '', totalValue: 0, orders: 0 };
      const d = (inv.issueDate || '').slice(0, 10);
      if (d && d > cur.lastDate) {
        cur.lastDate = d;
        cur.salesman = inv.salesmanName || cur.salesman;
      }
      cur.totalValue += Number(inv.totalAmount) || 0;
      cur.orders += 1;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .filter((p) => p.lastDate && p.totalValue > 0)
      .map((p) => ({ ...p, silentDays: daysBetweenIso(p.lastDate, today) }))
      .filter((p) => p.silentDays >= silentThresholdDays)
      .sort((a, b) => b.totalValue - a.totalValue)
      .slice(0, 80);
  }, [customers, distributionSales, invoices, silentThresholdDays, today]);

  // --- #3 Cross-Sell / Gap Analysis ---
  const crossSellRows = useMemo(() => {
    const companies = Array.from(
      new Set([
        ...principalCompanies.map((c) => c.toUpperCase()),
        ...distributionSales.map((s) => (s.company || '').toUpperCase()).filter(Boolean),
      ])
    ).slice(0, 6);

    const partyMap = new Map<string, { name: string; totalValue: number; bought: Set<string> }>();
    for (const s of distributionSales) {
      const comp = (s.company || '').toUpperCase();
      if (!comp) continue;
      const key = (s.custCode || s.custName).trim().toLowerCase();
      const cur = partyMap.get(key) || { name: s.custName, totalValue: 0, bought: new Set<string>() };
      cur.totalValue += Number(s.netValue) || 0;
      cur.bought.add(comp);
      partyMap.set(key, cur);
    }
    return {
      companies,
      rows: Array.from(partyMap.values())
        .filter((p) => p.bought.size > 0 && p.bought.size < companies.length)
        .map((p) => ({ ...p, missing: companies.filter((c) => !p.bought.has(c)) }))
        .sort((a, b) => b.totalValue - a.totalValue)
        .slice(0, 80),
    };
  }, [distributionSales, principalCompanies]);

  // --- #4 Price & Margin Leakage ---
  const marginLeakRows = useMemo(() => {
    const costMap = new Map<string, number>();
    for (const ir of itemRates) {
      if (ir.netCostRate > 0) costMap.set((ir.prodCode || ir.prodName).trim().toUpperCase(), ir.netCostRate);
    }
    for (const p of products) {
      const k = (p.sku || p.name).trim().toUpperCase();
      if (p.costPrice > 0 && !costMap.has(k)) costMap.set(k, p.costPrice);
    }

    const leaks: Array<{
      date: string;
      invoiceNo: string;
      party: string;
      item: string;
      gross: number;
      discountPct: number;
      netUnitRate: number;
      costRate: number;
      reason: string;
    }> = [];

    for (const s of distributionSales) {
      const gross = (Number(s.tradePrice) || Number(s.price) || 0) * Math.max(0, Number(s.unit) || 0);
      if (gross <= 0) continue;
      const disc = Math.max(0, Number(s.discount) || 0);
      const discPct = (disc / gross) * 100;
      const netUnitRate = (Number(s.netValue) || 0) / Math.max(1, (Number(s.unit) || 0) + (Number(s.bonus) || 0));
      const costRate = costMap.get((s.prodCode || s.prodName).trim().toUpperCase()) || 0;
      const belowCost = costRate > 0 && netUnitRate > 0 && netUnitRate < costRate * 1.02;
      const highDisc = discPct >= maxDiscountPctAlert;
      if (belowCost || highDisc) {
        leaks.push({
          date: (s.isoDate || s.date || '').slice(0, 10),
          invoiceNo: s.invoiceNo,
          party: s.custName,
          item: s.prodName,
          gross,
          discountPct: discPct,
          netUnitRate,
          costRate,
          reason: belowCost ? 'Below / Near Cost' : `Discount ${discPct.toFixed(1)}%`,
        });
      }
    }
    return leaks.sort((a, b) => b.discountPct - a.discountPct).slice(0, 100);
  }, [distributionSales, itemRates, products, maxDiscountPctAlert]);

  // --- #5 Custom Report Builder ---
  const [rbDataset, setRbDataset] = useState<DatasetKey>('distribution_sales');
  const [rbColumns, setRbColumns] = useState<string[]>(DATASET_COLUMNS.distribution_sales.slice(0, 6).map((c) => c.key));
  const [rbSearch, setRbSearch] = useState('');
  const [rbCompany, setRbCompany] = useState('');
  const [rbFrom, setRbFrom] = useState('');
  const [rbTo, setRbTo] = useState('');
  const [tplName, setTplName] = useState('');

  const handleChangeDataset = (ds: DatasetKey) => {
    setRbDataset(ds);
    setRbColumns(DATASET_COLUMNS[ds].slice(0, 6).map((c) => c.key));
  };

  const toggleColumn = (key: string) => {
    setRbColumns((prev) => (prev.includes(key) ? (prev.length > 1 ? prev.filter((k) => k !== key) : prev) : [...prev, key]));
  };

  const builtReport = useMemo(() => {
    const sourceMap: Record<DatasetKey, Array<Record<string, unknown>>> = {
      distribution_sales: distributionSales as unknown as Array<Record<string, unknown>>,
      invoices: invoices as unknown as Array<Record<string, unknown>>,
      stock_batches: stockBatches as unknown as Array<Record<string, unknown>>,
      customers: customers as unknown as Array<Record<string, unknown>>,
      expenses: expenses as unknown as Array<Record<string, unknown>>,
      claims: claims as unknown as Array<Record<string, unknown>>,
      pdcs: extensions.pdcs as unknown as Array<Record<string, unknown>>,
    };
    const dateKeyMap: Record<DatasetKey, string> = {
      distribution_sales: 'isoDate',
      invoices: 'issueDate',
      stock_batches: 'date',
      customers: '',
      expenses: 'expenseDate',
      claims: 'claimDate',
      pdcs: 'chequeDate',
    };
    const q = rbSearch.trim().toLowerCase();
    const dateField = dateKeyMap[rbDataset];
    const activeCols = DATASET_COLUMNS[rbDataset].filter((c) => rbColumns.includes(c.key));
    const filtered = sourceMap[rbDataset].filter((row) => {
      if (rbCompany && String(row.company || '').toUpperCase() !== rbCompany.toUpperCase()) return false;
      if (dateField && (rbFrom || rbTo)) {
        const d = String(row[dateField] || '').slice(0, 10);
        if (rbFrom && d < rbFrom) return false;
        if (rbTo && d > rbTo) return false;
      }
      if (q) {
        const hit = activeCols.some((c) => String(row[c.key] ?? '').toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
    const headers = activeCols.map((c) => c.label);
    const rows = filtered.map((r) => activeCols.map((c) => (r[c.key] === undefined || r[c.key] === null ? '' : String(r[c.key]))));
    return { headers, rows, total: filtered.length };
  }, [rbDataset, rbColumns, rbSearch, rbCompany, rbFrom, rbTo, distributionSales, invoices, stockBatches, customers, expenses, claims, extensions.pdcs]);

  const handleSaveTemplate = async () => {
    if (!tplName.trim()) return;
    const tpl: SavedReportTemplate = {
      id: makeExtId('rpt'),
      name: tplName.trim(),
      dataset: rbDataset,
      selectedColumns: rbColumns,
      companyFilter: rbCompany || undefined,
      dateFrom: rbFrom || undefined,
      dateTo: rbTo || undefined,
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, reportTemplates: [tpl, ...extensions.reportTemplates] });
    setTplName('');
  };

  const applyTemplate = (tpl: SavedReportTemplate) => {
    setRbDataset(tpl.dataset);
    setRbColumns(tpl.selectedColumns);
    setRbCompany(tpl.companyFilter || '');
    setRbFrom(tpl.dateFrom || '');
    setRbTo(tpl.dateTo || '');
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Smart Analytics &amp; Custom Report Builder</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Live forecasting, silent party detection, cross-sell gaps, margin leakage &amp; exportable custom reports — computed directly from ERP data
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'forecast', label: 'Demand & Stock-Out', icon: TrendingUp },
          { id: 'churn', label: 'Silent Parties (Churn)', icon: TrendingDown },
          { id: 'cross_sell', label: 'Cross-Sell Gaps', icon: Grid },
          { id: 'margin_leak', label: 'Margin Leakage', icon: AlertTriangle },
          { id: 'report_builder', label: 'Custom Report Builder', icon: SlidersHorizontal },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as TabId)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ${
                tab === t.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'forecast' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">Items Closest to Stock-Out (30-Day Reorder Forecast)</span>
            <button
              type="button"
              onClick={() =>
                exportRowsToCsv(
                  `stock-forecast-${today}.csv`,
                  ['Code', 'Product', 'Company', 'Sold (90d)', 'Stock', 'Avg/Day', 'Days Left', 'Suggested Reorder'],
                  forecastRows.map((r) => [r.code, r.name, r.company, r.sold90d, r.currentStock, r.avgDaily.toFixed(1), r.daysLeft < 999 ? Math.round(r.daysLeft) : 'N/A', r.suggestedReorder])
                )
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4">Item</th>
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4 text-right">Current Stock</th>
                  <th className="py-2.5 px-4 text-right">Avg / Day</th>
                  <th className="py-2.5 px-4 text-right">Days Left</th>
                  <th className="py-2.5 px-4 text-right">Suggested 30d PO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {forecastRows.map((r) => (
                  <tr key={r.code}>
                    <td className="py-2 px-4 font-medium text-slate-900">{r.name} <span className="font-mono text-[10px] text-slate-500">{r.code}</span></td>
                    <td className="py-2 px-4 text-slate-600">{r.company}</td>
                    <td className="py-2 px-4 text-right font-mono">{r.currentStock}</td>
                    <td className="py-2 px-4 text-right font-mono">{r.avgDaily.toFixed(1)}</td>
                    <td className={`py-2 px-4 text-right font-mono font-bold ${r.daysLeft <= 10 ? 'text-red-700' : r.daysLeft <= 25 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {r.daysLeft < 999 ? `${Math.round(r.daysLeft)}d` : '—'}
                    </td>
                    <td className="py-2 px-4 text-right font-mono font-semibold text-slate-900">{r.suggestedReorder}</td>
                  </tr>
                ))}
                {forecastRows.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-500">Not enough sales history yet to forecast demand.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'churn' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-slate-700">Silent for at least:</label>
            <select value={silentThresholdDays} onChange={(e) => setSilentThresholdDays(Number(e.target.value))} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              <option value={30}>30+ Days</option>
              <option value={45}>45+ Days</option>
              <option value={60}>60+ Days</option>
              <option value={90}>90+ Days</option>
            </select>
            <span className="text-xs text-slate-500">{silentParties.length} silent parties found</span>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Party</th>
                    <th className="py-2.5 px-4">Last Salesman</th>
                    <th className="py-2.5 px-4">Last Order</th>
                    <th className="py-2.5 px-4 text-right">Silent Days</th>
                    <th className="py-2.5 px-4 text-right">Historical Value</th>
                    <th className="py-2.5 px-4 text-right">Nudge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {silentParties.map((p) => (
                    <tr key={`${p.name}-${p.lastDate}`}>
                      <td className="py-2 px-4 font-medium text-slate-900">{p.name}</td>
                      <td className="py-2 px-4 text-slate-600">{p.salesman || '—'}</td>
                      <td className="py-2 px-4 font-mono">{p.lastDate}</td>
                      <td className="py-2 px-4 text-right font-mono font-bold text-red-700">{p.silentDays}d</td>
                      <td className="py-2 px-4 text-right font-mono">{formatPkr(p.totalValue)}</td>
                      <td className="py-2 px-4 text-right">
                        <a
                          href={`https://wa.me/${normalizeWhatsAppPhone(p.phone || '')}?text=${encodeURIComponent(
                            `Assalam-o-Alaikum ${p.name},\nIt has been ${p.silentDays} days since your last order with ${companyName}. Let us know if you need fresh stock or latest offers!`
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100"
                        >
                          <MessageSquare className="w-3 h-3" /> WhatsApp
                        </a>
                      </td>
                    </tr>
                  ))}
                  {silentParties.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No parties silent for {silentThresholdDays}+ days.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'cross_sell' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
            Cross-Sell Opportunities (Parties Missing Principal Companies)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4">Party</th>
                  <th className="py-2.5 px-4 text-right">Current Sales</th>
                  <th className="py-2.5 px-4">Already Buying</th>
                  <th className="py-2.5 px-4">Opportunity (Not Buying Yet)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {crossSellRows.rows.map((r) => (
                  <tr key={r.name}>
                    <td className="py-2 px-4 font-medium text-slate-900">{r.name}</td>
                    <td className="py-2 px-4 text-right font-mono">{formatPkr(r.totalValue)}</td>
                    <td className="py-2 px-4 text-emerald-800 font-mono text-[11px]">{Array.from(r.bought).join(', ')}</td>
                    <td className="py-2 px-4 text-amber-800 font-mono text-[11px] font-medium">{r.missing.join(', ')}</td>
                  </tr>
                ))}
                {crossSellRows.rows.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-slate-500">No cross-sell gaps detected yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'margin_leak' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-slate-700">Flag discount above (%):</label>
            <input type="number" min="1" max="50" value={maxDiscountPctAlert} onChange={(e) => setMaxDiscountPctAlert(Number(e.target.value) || 12)} className="w-20 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg" />
            <span className="text-xs text-slate-500">{marginLeakRows.length} flagged line items</span>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Date / Inv</th>
                    <th className="py-2.5 px-4">Party</th>
                    <th className="py-2.5 px-4">Item</th>
                    <th className="py-2.5 px-4 text-right">Net Unit Rate</th>
                    <th className="py-2.5 px-4 text-right">Cost Rate</th>
                    <th className="py-2.5 px-4 text-right">Disc %</th>
                    <th className="py-2.5 px-4">Flag</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {marginLeakRows.map((l, i) => (
                    <tr key={`${l.invoiceNo}-${i}`}>
                      <td className="py-2 px-4 font-mono">{l.date}<div className="text-[10px] text-slate-500">{l.invoiceNo}</div></td>
                      <td className="py-2 px-4 text-slate-900">{l.party}</td>
                      <td className="py-2 px-4 text-slate-700">{l.item}</td>
                      <td className="py-2 px-4 text-right font-mono">{l.netUnitRate.toFixed(2)}</td>
                      <td className="py-2 px-4 text-right font-mono text-slate-500">{l.costRate > 0 ? l.costRate.toFixed(2) : '—'}</td>
                      <td className="py-2 px-4 text-right font-mono font-bold text-red-700">{l.discountPct.toFixed(1)}%</td>
                      <td className="py-2 px-4"><span className="px-2 py-0.5 text-[10px] font-medium bg-red-50 text-red-800 border border-red-200 rounded">{l.reason}</span></td>
                    </tr>
                  ))}
                  {marginLeakRows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No high-discount or below-cost invoices detected.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'report_builder' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <select value={rbDataset} onChange={(e) => handleChangeDataset(e.target.value as DatasetKey)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="distribution_sales">Distribution Sales</option>
                <option value="invoices">Invoices</option>
                <option value="stock_batches">Inventory Stock Batches</option>
                <option value="customers">Customers / Parties</option>
                <option value="expenses">Expenses</option>
                <option value="claims">Customer Claims</option>
                <option value="pdcs">PDC Cheques</option>
              </select>
              <input placeholder="Search text..." value={rbSearch} onChange={(e) => setRbSearch(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <select value={rbCompany} onChange={(e) => setRbCompany(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="">All Companies</option>
                {principalCompanies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input type="date" value={rbFrom} onChange={(e) => setRbFrom(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input type="date" value={rbTo} onChange={(e) => setRbTo(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>

            <div className="flex flex-wrap gap-2">
              {DATASET_COLUMNS[rbDataset].map((col) => {
                const selected = rbColumns.includes(col.key);
                return (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => toggleColumn(col.key)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded border ${
                      selected ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {col.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <input placeholder="Save template name..." value={tplName} onChange={(e) => setTplName(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg" />
                <button type="button" onClick={() => void handleSaveTemplate()} className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg">Save Template</button>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => exportRowsToCsv(`custom-${rbDataset}-${today}.csv`, builtReport.headers, builtReport.rows)} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-50">
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button type="button" onClick={() => exportRowsToExcel(`custom-${rbDataset}-${today}.xlsx`, rbDataset, builtReport.headers, builtReport.rows)} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-emerald-300 bg-emerald-50 text-emerald-900 rounded-lg hover:bg-emerald-100">
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
                <button type="button" onClick={() => exportRowsToPdf(`custom-${rbDataset}-${today}.pdf`, `${companyName} — Custom Report`, `Dataset: ${rbDataset} | Rows: ${builtReport.total} | Generated: ${today}`, builtReport.headers, builtReport.rows.slice(0, 500))} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800">
                  <FileText className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            </div>

            {extensions.reportTemplates.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {extensions.reportTemplates.map((tpl) => (
                  <button key={tpl.id} type="button" onClick={() => applyTemplate(tpl)} className="px-2.5 py-1 text-[11px] font-medium bg-blue-50 text-blue-900 border border-blue-200 rounded hover:bg-blue-100">
                    {tpl.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 text-xs text-slate-600">
              Previewing <span className="font-mono font-semibold text-slate-900">{Math.min(50, builtReport.total)}</span> of{' '}
              <span className="font-mono font-semibold text-slate-900">{builtReport.total}</span> matching rows
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    {builtReport.headers.map((h) => <th key={h} className="py-2 px-3 whitespace-nowrap">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {builtReport.rows.slice(0, 50).map((row, idx) => (
                    <tr key={idx}>
                      {row.map((cell, ci) => <td key={ci} className="py-1.5 px-3 whitespace-nowrap font-mono text-[11px] text-slate-700">{cell}</td>)}
                    </tr>
                  ))}
                  {builtReport.rows.length === 0 && <tr><td colSpan={builtReport.headers.length} className="py-8 text-center text-slate-500">No rows match the selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
