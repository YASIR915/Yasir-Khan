import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  RotateCcw,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { formatMoney } from '../../lib/rbac';
import {
  computeBookerMobileKpis,
  type BookerMobileKpiPeriod,
  type SalesmanAreaSnapshot,
} from '../../lib/salesmanPortalEngine';
import type {
  CurrencyCode,
  DistributionSale,
  PharmaReturn,
  RecoveryVoucher,
} from '../../types/erp';

interface BookerMobileKpiStripProps {
  snapshot: SalesmanAreaSnapshot;
  distributionSales: DistributionSale[];
  recoveryVouchers: RecoveryVoucher[];
  pharmaReturns?: PharmaReturn[];
  pendingFieldRecoveryAmount?: number;
  currency: CurrencyCode;
  title?: string;
  onTapRecovery?: () => void;
  onTapMarketDebit?: () => void;
  onTapReturns?: () => void;
}

export function BookerMobileKpiStrip({
  snapshot,
  distributionSales,
  recoveryVouchers,
  pharmaReturns = [],
  pendingFieldRecoveryAmount = 0,
  currency,
  title = 'Area Business Summary',
  onTapRecovery,
  onTapMarketDebit,
  onTapReturns,
}: BookerMobileKpiStripProps) {
  const [period, setPeriod] = useState<BookerMobileKpiPeriod>('this_month');

  const kpis = useMemo(
    () =>
      computeBookerMobileKpis({
        snapshot,
        distributionSales,
        recoveryVouchers,
        pharmaReturns,
        pendingFieldRecoveryAmount,
        period,
      }),
    [snapshot, distributionSales, recoveryVouchers, pharmaReturns, pendingFieldRecoveryAmount, period]
  );

  const returnTone =
    kpis.returnRatioPct <= 3
      ? {
          card: 'border-emerald-200 bg-emerald-50/60',
          label: 'text-emerald-800',
          value: 'text-emerald-950',
          badge: 'bg-emerald-600 text-white',
          sub: 'text-emerald-700',
        }
      : kpis.returnRatioPct <= 7
      ? {
          card: 'border-amber-200 bg-amber-50/70',
          label: 'text-amber-800',
          value: 'text-amber-950',
          badge: 'bg-amber-600 text-white',
          sub: 'text-amber-800',
        }
      : {
          card: 'border-rose-200 bg-rose-50/70',
          label: 'text-rose-800',
          value: 'text-rose-950',
          badge: 'bg-rose-600 text-white',
          sub: 'text-rose-700',
        };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm space-y-3">
      {/* Header + Period Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs sm:text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-[11px] text-slate-500">
            {period === 'this_month' ? `Month: ${kpis.monthKey}` : 'All Time'} · {kpis.partyCount} parties · {kpis.areaCount} area{kpis.areaCount === 1 ? '' : 's'}
          </p>
        </div>
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setPeriod('this_month')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              period === 'this_month'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => setPeriod('all_time')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              period === 'all_time'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Time
          </button>
        </div>
      </div>

      {/* 4 Core Mobile KPI Cards (2x2 on mobile, 4 across on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* 1. Total Sales */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-600">
            <span>Total Sales</span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          </div>
          <div className="mt-1.5 font-mono text-base sm:text-lg font-extrabold tabular-nums text-slate-900 break-words">
            {formatMoney(kpis.totalSales, currency)}
          </div>
          <div className="mt-1 text-[10.5px] text-slate-500">
            Net: {formatMoney(kpis.netSales, currency)}
          </div>
        </div>

        {/* 2. Total Recovery / Payment */}
        <button
          type="button"
          onClick={onTapRecovery}
          disabled={!onTapRecovery}
          className={`text-left rounded-xl border border-blue-200 bg-blue-50/60 p-3 flex flex-col justify-between transition-colors ${
            onTapRecovery ? 'hover:bg-blue-50 active:scale-[0.99]' : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-blue-800">
            <span>Total Recovery / Payment</span>
            <ArrowDownLeft className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          </div>
          <div className="mt-1.5 font-mono text-base sm:text-lg font-extrabold tabular-nums text-blue-950 break-words">
            {formatMoney(kpis.totalRecovery, currency)}
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-blue-700">
            <span className="font-semibold">{kpis.recoveryRatioPct}% of sales</span>
            {kpis.pendingRecovery > 0 && (
              <span className="text-amber-700 font-medium">
                +{formatMoney(kpis.pendingRecovery, currency)} pend.
              </span>
            )}
          </div>
        </button>

        {/* 3. Market Debit */}
        <button
          type="button"
          onClick={onTapMarketDebit}
          disabled={!onTapMarketDebit}
          className={`text-left rounded-xl border border-amber-200 bg-amber-50/60 p-3 flex flex-col justify-between transition-colors ${
            onTapMarketDebit ? 'hover:bg-amber-50 active:scale-[0.99]' : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber-900">
            <span>Market Debit</span>
            <Wallet className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          </div>
          <div className="mt-1.5 font-mono text-base sm:text-lg font-extrabold tabular-nums text-amber-950 break-words">
            {formatMoney(kpis.marketDebit, currency)}
          </div>
          <div className="mt-1 text-[10.5px] text-amber-800">
            {kpis.marketDebit >= 0 ? 'Receivable Balance' : 'Net Advance (Cr)'}
          </div>
        </button>

        {/* 4. Return Ratio % against Sales */}
        <button
          type="button"
          onClick={onTapReturns}
          disabled={!onTapReturns}
          className={`text-left rounded-xl border p-3 flex flex-col justify-between transition-colors ${returnTone.card} ${
            onTapReturns ? 'hover:opacity-95 active:scale-[0.99]' : 'cursor-default'
          }`}
        >
          <div className={`flex items-center justify-between gap-1 text-[11px] font-semibold ${returnTone.label}`}>
            <span>Return Ratio %</span>
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
            <span className={`font-mono text-base sm:text-lg font-extrabold tabular-nums ${returnTone.value}`}>
              {kpis.returnRatioPct.toFixed(2)}%
            </span>
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${returnTone.badge}`}>
              {kpis.returnRatioPct <= 3 ? 'OK' : kpis.returnRatioPct <= 7 ? 'WATCH' : 'HIGH'}
            </span>
          </div>
          <div className={`mt-1 text-[10.5px] font-medium ${returnTone.sub}`}>
            Return: {formatMoney(kpis.totalReturns, currency)}
          </div>
        </button>
      </div>
    </section>
  );
}
