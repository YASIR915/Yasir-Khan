import { useEffect, useMemo, useState } from 'react';
import { Keyboard, RotateCcw, Save, X } from 'lucide-react';
import { ALL_MODULES_META, ModuleId, UserRole } from '../types/erp';
import {
  DEFAULT_MODULE_SHORTCUTS,
  clearLocalShortcutOverrides,
  findShortcutConflicts,
  normalizeShortcutCode,
  saveLocalShortcutOverrides,
  serializeShortcutBindings,
} from '../lib/shortcuts';
import { canAccessModule } from '../lib/rbac';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  role: UserRole;
  customModules?: ModuleId[];
  currentMap: Record<ModuleId, string>;
  onSaveGlobal?: (bindings: string[]) => Promise<void>;
  onLocalChanged: () => void;
  onJumpToModule: (mod: ModuleId) => void;
}

export function ShortcutsModal({
  open,
  onClose,
  role,
  customModules,
  currentMap,
  onSaveGlobal,
  onLocalChanged,
  onJumpToModule,
}: ShortcutsModalProps) {
  const [draft, setDraft] = useState<Record<ModuleId, string>>(currentMap);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft({ ...currentMap });
      setNotice(null);
    }
  }, [open, currentMap]);

  const visibleModules = useMemo(
    () => ALL_MODULES_META.filter((m) => canAccessModule(role, m.id, customModules)),
    [role, customModules]
  );

  const conflicts = useMemo(() => findShortcutConflicts(draft), [draft]);
  const hasConflicts = Object.keys(conflicts).length > 0;

  if (!open) return null;

  const handleSave = async () => {
    if (hasConflicts) return;
    setSaving(true);
    setNotice(null);
    try {
      const normalized: Record<ModuleId, string> = { ...DEFAULT_MODULE_SHORTCUTS };
      for (const mod of ALL_MODULES_META) {
        normalized[mod.id] = normalizeShortcutCode(draft[mod.id]);
      }
      saveLocalShortcutOverrides(normalized);
      if (onSaveGlobal) {
        await onSaveGlobal(serializeShortcutBindings(normalized));
      }
      onLocalChanged();
      setNotice('Short keys saved. Press any code (e.g. A then 1 for Invoices) anywhere outside input fields.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Saved locally; cloud sync will retry when online.');
      onLocalChanged();
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setNotice(null);
    try {
      clearLocalShortcutOverrides();
      setDraft({ ...DEFAULT_MODULE_SHORTCUTS });
      if (onSaveGlobal) {
        await onSaveGlobal(serializeShortcutBindings(DEFAULT_MODULE_SHORTCUTS));
      }
      onLocalChanged();
      setNotice('Reset all short keys to system defaults (A1 = Invoices, A4 = Reports, I1 = Item List).');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-900 text-white">
          <div className="flex items-center gap-2.5">
            <Keyboard className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold">Menu Short Keys Manager</h2>
              <p className="text-[11px] text-slate-300">
                Type a short key anywhere outside typing boxes (example: press <strong className="font-mono text-white">A</strong> then <strong className="font-mono text-white">1</strong> to open Sales &amp; Invoices).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts dialog"
            className="p-1.5 text-slate-300 hover:text-white rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1">
            <div>
              <strong>Quick Guide:</strong> Press <kbd className="px-1.5 py-0.5 bg-slate-900 text-white rounded font-mono text-[11px]">F</kbd> anytime to open the <strong>Feature Search Engine</strong>, <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">A</kbd> + <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">1</kbd> for Invoices, <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">A</kbd> + <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">4</kbd> for Distribution Reports, <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">I</kbd> + <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">1</kbd> for Item List &amp; Groups, <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">E</kbd> + <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">1</kbd> for Finance, or <kbd className="px-1.5 py-0.5 bg-white border border-slate-300 rounded font-mono text-[11px]">?</kbd> for this list.
            </div>
            <div className="text-slate-500">
              You can change any code below (2 to 4 letters/digits like <span className="font-mono">A1</span>, <span className="font-mono">R1</span>, <span className="font-mono">M2</span>) and click Save. Key <span className="font-mono font-semibold text-slate-700">F</span> is reserved for Global Feature Search.
            </div>
          </div>

          {hasConflicts && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
              Duplicate short keys detected:{' '}
              {Object.entries(conflicts)
                .map(([code, mods]) => `${code} (${mods.join(', ')})`)
                .join(' · ')}. Assign a unique code to each menu before saving.
            </div>
          )}

          {notice && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
              {notice}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {visibleModules.map((mod) => {
              const val = draft[mod.id] || '';
              const isDup = Boolean(val && conflicts[val]?.length > 1);
              return (
                <div
                  key={mod.id}
                  className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border ${
                    isDup ? 'border-red-400 bg-red-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToModule(mod.id);
                      onClose();
                    }}
                    className="text-left min-w-0 flex-1 hover:underline"
                    title="Click to open this screen"
                  >
                    <div className="text-xs font-semibold text-slate-900 truncate">{mod.label}</div>
                    <div className="text-[11px] text-slate-500">{mod.category}</div>
                  </button>
                  <input
                    type="text"
                    value={val}
                    maxLength={4}
                    onChange={(e) => {
                      const clean = normalizeShortcutCode(e.target.value);
                      setDraft((prev) => ({ ...prev, [mod.id]: clean }));
                    }}
                    placeholder="e.g. A1"
                    aria-label={`Short key for ${mod.label}`}
                    className={`w-20 px-2 py-1 text-center text-xs font-mono font-bold uppercase border rounded-md ${
                      isDup ? 'border-red-500 text-red-800 bg-white' : 'border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleReset}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || hasConflicts}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Short Keys'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
