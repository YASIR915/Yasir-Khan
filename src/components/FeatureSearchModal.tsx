import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CornerDownLeft,
  FileText,
  Keyboard,
  Layers,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CCVDocument,
  Customer,
  DistributionSale,
  Invoice,
  ModuleId,
  Product,
  SalesRep,
  UserRole,
  Vendor,
} from '../types/erp';
import {
  FeatureSearchItem,
  SearchQuickActionId,
  buildFeatureSearchResults,
} from '../lib/featureSearchIndex';

interface FeatureSearchModalProps {
  open: boolean;
  onClose: () => void;
  role: UserRole;
  customModules?: ModuleId[];
  shortcutMap: Record<ModuleId, string>;
  customers: Customer[];
  invoices: Invoice[];
  salesReps: SalesRep[];
  products: Product[];
  vendors?: Vendor[];
  distributionSales: DistributionSale[];
  ccvs?: CCVDocument[];
  onSelectModule: (mod: ModuleId) => void;
  onTriggerAction: (action: SearchQuickActionId) => void;
}

const QUICK_SUGGESTIONS = [
  'payment out',
  'banks',
  'vendor ledger',
  'sale invoice',
  'party ledger',
  'cash summary multiple',
  'unpaid invoice',
  'short keys',
];

export function FeatureSearchModal({
  open,
  onClose,
  role,
  customModules,
  shortcutMap,
  customers,
  invoices,
  salesReps,
  products,
  vendors = [],
  distributionSales,
  ccvs = [],
  onSelectModule,
  onTriggerAction,
}: FeatureSearchModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      const t = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  const scoredResults = useMemo(
    () =>
      buildFeatureSearchResults({
        query,
        role,
        customModules,
        shortcutMap,
        customers,
        invoices,
        salesReps,
        products,
        vendors,
        distributionSales,
        ccvs,
        maxResults: 24,
      }),
    [query, role, customModules, shortcutMap, customers, invoices, salesReps, products, vendors, distributionSales, ccvs]
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-search-idx="${selectedIndex}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex, open]);

  if (!open) return null;

  const executeItem = (item?: FeatureSearchItem) => {
    if (!item) return;
    onClose();
    if (item.moduleId) {
      onSelectModule(item.moduleId);
    }
    if (item.actionId) {
      onTriggerAction(item.actionId);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (scoredResults.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % scoredResults.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (scoredResults.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + scoredResults.length) % scoredResults.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = scoredResults[selectedIndex]?.item || scoredResults[0]?.item;
      if (target) executeItem(target);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-start justify-center pt-12 sm:pt-20 px-4 pb-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global Feature Search Engine"
        className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
      >
        {/* Top Search Bar */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center gap-3 bg-white">
          <Search className="w-5 h-5 text-slate-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search any menu, report, invoice, party, item, or salesman (e.g. sale invoice)..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1"
            >
              Clear
            </button>
          )}
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 border border-slate-200 text-slate-600 rounded">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Search Engine"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Popular Search Suggestions when empty */}
        {!query.trim() && (
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">Try searching:</span>
            {QUICK_SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setQuery(s);
                  inputRef.current?.focus();
                }}
                className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-400 rounded-md transition-colors"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {/* Results List */}
        <div ref={listRef} className="overflow-y-auto flex-1 divide-y divide-slate-100">
          {scoredResults.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <p className="text-sm font-medium text-slate-700">
                No matching feature, menu, or record found for &ldquo;{query}&rdquo;
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Try keywords like <span className="font-mono">sale invoice</span>,{' '}
                <span className="font-mono">party ledger</span>,{' '}
                <span className="font-mono">cash summary</span>, or{' '}
                <span className="font-mono">salary</span>.
              </p>
            </div>
          ) : (
            scoredResults.map(({ item }, idx) => {
              const isSelected = idx === selectedIndex;
              const CategoryIcon =
                item.category === 'Quick Actions'
                  ? Sparkles
                  : item.category === 'Live Records'
                  ? FileText
                  : Layers;

              return (
                <button
                  key={item.id}
                  type="button"
                  data-search-idx={idx}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors ${
                    isSelected ? 'bg-slate-900 text-white' : 'bg-white text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <CategoryIcon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        isSelected ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold truncate">{item.title}</span>
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            isSelected ? 'text-slate-300' : 'text-slate-400'
                          }`}
                        >
                          · {item.category}
                        </span>
                      </div>
                      <div
                        className={`text-xs truncate mt-0.5 ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {item.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {(item.badgeText || item.shortKey) && (
                      <kbd
                        className={`px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded ${
                          isSelected
                            ? 'bg-slate-700 text-slate-100'
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {item.badgeText || item.shortKey}
                      </kbd>
                    )}
                    {isSelected ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
                        <span>Enter</span>
                        <CornerDownLeft className="w-3.5 h-3.5" />
                      </span>
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5 text-slate-300" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Controls Legend */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">
                ↑↓
              </kbd>{' '}
              Move
            </span>
            <span>
              <kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">
                Enter
              </kbd>{' '}
              Open Menu
            </span>
            <span>
              <kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded font-mono text-[10px]">
                Esc
              </kbd>{' '}
              Close
            </span>
          </div>
          <div className="inline-flex items-center gap-1 font-medium text-slate-600">
            <Keyboard className="w-3.5 h-3.5" />
            <span>
              Short Key: <strong className="font-mono text-slate-900">F</strong> anywhere
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
