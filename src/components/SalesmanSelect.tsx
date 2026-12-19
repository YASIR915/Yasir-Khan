import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, UserCheck, X } from 'lucide-react';
import { SalesmanDocument } from '../types/erp';
import {
  filterSelectableSalesmen,
  formatSalesmanLabel,
  normalizePersonName,
} from '../lib/salesmanEngine';

export interface SalesmanSelectProps {
  salesmen: SalesmanDocument[];
  /** Currently selected Salesman document ID (preferred) */
  valueId?: string;
  /** Fallback name when displaying historical records created before Salesman Master */
  fallbackName?: string;
  onChange: (salesman: SalesmanDocument | null) => void;
  roleFilter?: 'Salesman' | 'Booker' | 'all';
  allowInactiveIds?: string[];
  includeAllInactive?: boolean;
  allowClear?: boolean;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  emptyOptionLabel?: string;
  className?: string;
  testId?: string;
}

export const SalesmanSelect: React.FC<SalesmanSelectProps> = ({
  salesmen,
  valueId,
  fallbackName,
  onChange,
  roleFilter = 'all',
  allowInactiveIds = [],
  includeAllInactive = false,
  allowClear = false,
  required = false,
  disabled = false,
  placeholder = 'Select from Salesman Master...',
  emptyOptionLabel,
  className = '',
  testId,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    if (open) document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
    }
  }, [open]);

  const selected = useMemo(() => {
    if (valueId) {
      const byId = salesmen.find((s) => s.id === valueId);
      if (byId) return byId;
    }
    if (fallbackName) {
      const norm = normalizePersonName(fallbackName);
      if (norm) {
        return salesmen.find(
          (s) =>
            normalizePersonName(s.name) === norm ||
            normalizePersonName(`${s.salesmanCode} - ${s.name}`) === norm
        );
      }
    }
    return undefined;
  }, [salesmen, valueId, fallbackName]);

  const options = useMemo(() => {
    const includeInactiveIds = [...allowInactiveIds];
    if (selected && selected.status === 'inactive') includeInactiveIds.push(selected.id);
    const list = filterSelectableSalesmen(salesmen, {
      roleFilter,
      includeInactiveIds,
      includeAllInactive,
    });
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.salesmanCode.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        (s.areaRoute || '').toLowerCase().includes(q) ||
        s.mobile.toLowerCase().includes(q)
    );
  }, [salesmen, roleFilter, allowInactiveIds, includeAllInactive, selected, query]);

  const displayLabel = selected
    ? formatSalesmanLabel(selected)
    : fallbackName && fallbackName.trim()
      ? `${fallbackName.trim()} (Unlinked Legacy)`
      : '';

  return (
    <div ref={wrapperRef} className={`relative ${className}`} data-testid={testId}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg border text-left transition-colors ${
          disabled
            ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
            : 'bg-white border-slate-200 text-slate-900 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500'
        }`}
      >
        <span className={`truncate ${displayLabel ? 'font-medium' : 'text-slate-400'}`}>
          {displayLabel || placeholder}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {allowClear && selected && !disabled && (
            <span
              role="button"
              tabIndex={0}
              title="Clear selection"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  onChange(null);
                }
              }}
              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
        </span>
      </button>

      {/* Hidden native input for basic HTML required validation feedback when needed */}
      {required && (
        <input
          type="text"
          value={selected ? selected.id : ''}
          onChange={() => {}}
          required
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only pointer-events-none"
        />
      )}

      {open && !disabled && (
        <div
          role="listbox"
          className="absolute z-50 mt-1 w-full min-w-[240px] rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden"
        >
          <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search code or name (strict master list)..."
              className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-50">
            {(allowClear || emptyOptionLabel) && (
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                  setQuery('');
                }}
                className="w-full px-3 py-2 text-left text-xs text-slate-500 hover:bg-slate-50"
              >
                {emptyOptionLabel || '— None / Clear —'}
              </button>
            )}
            {options.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-slate-500">
                No matching active record in Salesman Master.
                <div className="mt-1 text-[10px] text-slate-400">
                  Manual entry is disabled — add under Salesman &gt; New Salesman.
                </div>
              </div>
            ) : (
              options.map((s) => {
                const isSelected = selected?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(s);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                      isSelected ? 'bg-indigo-50 text-indigo-800' : 'hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        <span className="font-mono text-[11px] text-indigo-600 mr-1.5">
                          {s.salesmanCode}
                        </span>
                        <span>{s.name}</span>
                        {s.status === 'inactive' && (
                          <span className="ml-1.5 text-[10px] text-rose-600 font-semibold">
                            (Inactive)
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {s.type}
                        {s.areaRoute ? ` • ${s.areaRoute}` : ''}
                        {s.mobile ? ` • ${s.mobile}` : ''}
                      </div>
                    </div>
                    {isSelected && <UserCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
