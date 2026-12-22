import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  Printer,
  TrendingUp,
} from 'lucide-react';
import type {
  CurrencyCode,
  Customer,
  DistributionSale,
  Invoice,
  ItemNetRate,
  RecoveryVoucher,
} from '../../types/erp';
import {
  buildOverdueWhatsAppMessage,
  computeOverdueAging,
  computeRouteProfitability,
} from '../../lib/agingProfitEngine';
import { formatMoney } from '../../lib/rbac';

interface AgingProfitViewProps {
  companyName: string;
  currency: CurrencyCode;
  customers: Customer[];
  invoices: Invoice[];
  recoveryVouchers: RecoveryVoucher[];
  distributionSales: DistributionSale[];
  itemRates: ItemNetRate[];
}

export function AgingProfitView({
  companyName,
  currency,
  customers,
  invoices,
  recoveryVouchers,
  distributionSales,
  itemRates,
}: AgingProfitViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [section, setSection] = useState<'aging' | 'profit'>('aging');
  const [profitGroup, setProfitGroup] = useState<'area' | 'booker' | 'company'>('area');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const aging = useMemo(
    () => computeOverdueAging(customers, invoices, recoveryVouchers, todayIso),
    [customers, invoices, recoveryVouchers, todayIso]
  );

  const profitRows = useMemo(
    () => computeRouteProfitability(distributionSales, itemRates, profitGroup),
    [distributionSales, itemRates, profitGroup]
  );

  const handleCopyReminder = async (key: string, message: string) => {
    try {
      await navigator.clipboard.writeText(message);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // clipboard blocked
    }
  };

  const handleExportCsv = () => {
    const lines: string[] = [];
    if (section === 'aging') {
      lines.push('Party,Code,Salesman,0-30 Days,31-60 Days,61-90 Days,90+ Days,Total Due,Oldest Days');
      for (const r of aging.rows) {
        lines.push(
          `"${r.partyName.replace(/"/g, '""')}","${r.partyCode}","${r.salesman}",${r.b0to30},${r.b31to60},${r.b61to90},${r.b90plus},${r.totalOutstanding},${r.oldestDays}`
        );
      }
    } else {
      lines.push(`${profitGroup.toUpperCase()},Invoices,Units,Bonus,Net Sales,Est COGS,Gross Profit,Margin %`);
      for (const r of profitRows) {
        lines.push(
          `"${r.label.replace(/"/g, '""')}",${r.invoicesCount},${r.units},${r.bonus},${r.netSales},${r.estimatedCogs},${r.grossProfit},${r.marginPct}`
        );
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${section === 'aging' ? 'overdue-aging' : `profit-by-${profitGroup}`}-${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
            {section === 'aging' ? <Clock className="w-5 h-5 text-rose-600" /> : <TrendingUp className="w-5 h-5 text-emerald-700" />}
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Overdue Recovery Aging (30/60/90+) &amp; Route Profitability
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Track unpaid balances by aging bucket with 1-click WhatsApp reminder text, and measure net profit (including bonus cost) by Area, Booker, or Company.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSection('aging')}
          className={`px-4 py-2 rounded-lg text-xs font-bold border ${
            section === 'aging' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          Overdue Aging (30/60/90+ Days)
        </button>
        <button
          type="button"
          onClick={() => setSection('profit')}
          className={`px-4 py-2 rounded-lg text-xs font-bold border ${
            section === 'profit' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          Area / Booker / Company Profit
        </button>
      </div>

      {section === 'aging' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-600">0–30 Days</div>
              <div className="mt-1.5 font-mono text-lg font-bold text-slate-900">{formatMoney(aging.total0to30, currency)}</div>
            </div>
            <div className="bg-white border border-amber-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-amber-700">31–60 Days</div>
              <div className="mt-1.5 font-mono text-lg font-bold text-amber-700">{formatMoney(aging.total31to60, currency)}</div>
            </div>
            <div className="bg-white border border-orange-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-orange-700">61–90 Days</div>
              <div className="mt-1.5 font-mono text-lg font-bold text-orange-700">{formatMoney(aging.total61to90, currency)}</div>
            </div>
            <div className="bg-white border border-rose-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-rose-700">90+ Days Overdue</div>
              <div className="mt-1.5 font-mono text-lg font-bold text-rose-700">{formatMoney(aging.total90plus, currency)}</div>
            </div>
            <div className="bg-white border border-slate-900 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-600">Total Pending</div>
              <div className="mt-1.5 font-mono text-lg font-bold text-slate-900">{formatMoney(aging.grandTotal, currency)}</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {aging.rows.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">No overdue or unpaid balances found.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 text-left">Party / Salesman</th>
                      <th className="px-3 py-2.5 text-right">0–30d</th>
                      <th className="px-3 py-2.5 text-right">31–60d</th>
                      <th className="px-3 py-2.5 text-right">61–90d</th>
                      <th className="px-3 py-2.5 text-right">90+d</th>
                      <th className="px-3 py-2.5 text-right">Total Due</th>
                      <th className="px-3 py-2.5 text-right print:hidden">Reminder</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {aging.rows.map((r) => (
                      <tr key={r.key} className={r.b90plus > 0 ? 'bg-rose-50/30' : 'hover:bg-slate-50'}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{r.partyName}</div>
                          <div className="text-[10px] text-slate-500">
                            {r.salesman}
                            {r.oldestDays > 0 ? ` · Oldest ${r.oldestDays}d` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.b0to30 ? formatMoney(r.b0to30, currency) : '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">{r.b31to60 ? formatMoney(r.b31to60, currency) : '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700">{r.b61to90 ? formatMoney(r.b61to90, currency) : '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-rose-700">{r.b90plus ? formatMoney(r.b90plus, currency) : '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">{formatMoney(r.totalOutstanding, currency)}</td>
                        <td className="px-3 py-2.5 text-right print:hidden whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void handleCopyReminder(r.key, buildOverdueWhatsAppMessage(r, companyName))}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800 rounded hover:bg-emerald-100"
                          >
                            {copiedKey === r.key ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedKey === r.key ? 'Copied' : 'Copy WhatsApp'}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
            {(['area', 'booker', 'company'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setProfitGroup(g)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  profitGroup === g ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                By {g === 'area' ? 'Area / Route' : g === 'booker' ? 'Booker / Rep' : 'Company'}
              </button>
            ))}
          </div>
          {profitRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">No distribution sales loaded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 text-left">{profitGroup === 'area' ? 'Area / Route' : profitGroup === 'booker' ? 'Booker / Rep' : 'Company'}</th>
                    <th className="px-3 py-2.5 text-right">Units + Bonus</th>
                    <th className="px-3 py-2.5 text-right">Net Sales</th>
                    <th className="px-3 py-2.5 text-right">Bonus-Adj. COGS</th>
                    <th className="px-3 py-2.5 text-right">Gross Profit</th>
                    <th className="px-3 py-2.5 text-right">Margin %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profitRows.map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{r.label}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {r.units.toLocaleString()}
                        {r.bonus > 0 && <span className="text-emerald-700 ml-1">+{r.bonus}B</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatMoney(r.netSales, currency)}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {r.estimatedCogs > 0 ? formatMoney(r.estimatedCogs, currency) : '—'}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${r.grossProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {r.estimatedCogs > 0 ? formatMoney(r.grossProfit, currency) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {r.estimatedCogs > 0 ? `${r.marginPct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
