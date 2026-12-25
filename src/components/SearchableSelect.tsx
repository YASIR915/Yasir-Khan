import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X } from 'lucide-react';

export interface SearchableOption {
  value: string;
  label: string;
  subLabel?: string;
  keywords?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  value: string;
  onChange: (nextValue: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  className?: string;
  inputClassName?: string;
  dataPosField?: string;
  ariaLabel?: string;
  maxVisible?: number;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Search and select...',
  emptyText = 'No matches found',
  disabled = false,
  required = false,
  allowClear = true,
  className = '',
  inputClassName = '',
  dataPosField,
  ariaLabel,
  maxVisible = 80,
}: SearchableSelectProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});

  const updatePosition = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 220 && rect.top > spaceBelow;
    const width = Math.max(rect.width, 240);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);
    if (openUp) {
      setDropdownStyle({
        position: 'fixed',
        left,
        width,
        bottom: window.innerHeight - rect.top + 4,
        maxHeight: Math.min(260, Math.max(120, rect.top - 12)),
        zIndex: 9999,
      });
    } else {
      setDropdownStyle({
        position: 'fixed',
        left,
        width,
        top: rect.bottom + 4,
        maxHeight: Math.min(260, Math.max(120, spaceBelow - 12)),
        zIndex: 9999,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, updatePosition]);

  // Close when clicking outside both trigger and portal dropdown
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!listRef.current || !listRef.current.contains(target))
      ) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const tokens = q.split(/\s+/).filter(Boolean);
    return options.filter((o) => {
      const hay = `${o.label} ${o.subLabel || ''} ${o.keywords || ''} ${o.value}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [options, query]);

  const visible = useMemo(() => filtered.slice(0, maxVisible), [filtered, maxVisible]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-option-idx="${highlightIndex}"]`) as HTMLElement | null;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightIndex, open]);

  const handleSelect = (opt: SearchableOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    setQuery('');
  };

  const handleClear = () => {
    onChange('');
    setQuery('');
    setOpen(true);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setHighlightIndex((prev) => Math.min(visible.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setHighlightIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      if (open && visible[highlightIndex] && !visible[highlightIndex].disabled) {
        e.preventDefault();
        handleSelect(visible[highlightIndex]);
      } else if (!open) {
        e.preventDefault();
        setOpen(true);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery('');
      }
    }
  };

  const displayText = open ? query : selectedOption ? selectedOption.label : '';

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-2.5 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-label={ariaLabel || placeholder}
          data-pos-field={dataPosField}
          disabled={disabled}
          value={displayText}
          placeholder={open && selectedOption ? selectedOption.label : placeholder}
          onFocus={() => {
            if (!disabled) {
              setOpen(true);
              setQuery('');
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full pl-8 pr-12 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-500 ${inputClassName}`}
        />
        {required && (
          <input
            tabIndex={-1}
            aria-hidden="true"
            required
            value={value}
            onChange={() => {}}
            className="sr-only"
          />
        )}
        <div className="absolute right-2 flex items-center gap-0.5">
          {allowClear && value && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              onClick={handleClear}
              aria-label="Clear selection"
              className="p-0.5 text-slate-400 hover:text-slate-700 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              if (open) {
                setOpen(false);
                setQuery('');
              } else {
                setOpen(true);
                inputRef.current?.focus();
              }
            }}
            aria-label="Toggle options"
            className="p-0.5 text-slate-400 hover:text-slate-700 rounded"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open &&
        !disabled &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            style={dropdownStyle}
            className="overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-xl py-1"
          >
            {visible.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 text-center">{emptyText}</div>
            ) : (
              <>
                {visible.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightIndex;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      data-option-idx={idx}
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelect(opt);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs flex flex-col gap-0.5 transition-colors ${
                        opt.disabled
                          ? 'opacity-50 cursor-not-allowed text-slate-400'
                          : isHighlighted
                          ? 'bg-blue-50 text-slate-900'
                          : isSelected
                          ? 'bg-slate-50 text-blue-800'
                          : 'text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <span className={`truncate ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                        {opt.label}
                      </span>
                      {opt.subLabel && (
                        <span className="text-[11px] text-slate-500 truncate">{opt.subLabel}</span>
                      )}
                    </button>
                  );
                })}
                {filtered.length > visible.length && (
                  <div className="px-3 py-1.5 text-[11px] text-slate-500 border-t border-slate-100 bg-slate-50">
                    Showing {visible.length} of {filtered.length} — type to narrow results
                  </div>
                )}
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
