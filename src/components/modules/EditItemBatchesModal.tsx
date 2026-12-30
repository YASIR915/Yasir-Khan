import { useMemo, useState } from 'react';
import { Calendar, Check, Package, Save, X } from 'lucide-react';
import type { StockBatch } from '../../types/erp';
import { calcMrpFromTp, calcTpFromMrp } from '../../lib/rbac';
import { updateStockBatchDetails, type ActorContext } from '../../lib/erpService';

interface EditItemBatchesModalProps {
  actor: ActorContext;
  prodCode: string;
  prodName: string;
  company: string;
  batches: StockBatch[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

interface BatchDraft {
  batchCode: string;
  tp: string;
  mrp: string;
  expiryDate: string;
  closingUnits: string;
  closingBonus: string;
}

function toInputDateIfIso(raw?: string): string {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function makeInitialDraft(b: StockBatch): BatchDraft {
  const tpVal = Number(b.tp ?? b.batchPrice ?? 0);
  const mrpVal = Number(b.mrp ?? (tpVal > 0 ? calcMrpFromTp(tpVal) : 0));
  return {
    batchCode: String(b.batchCode || '').trim(),
    tp: tpVal > 0 ? String(tpVal) : '0',
    mrp: mrpVal > 0 ? String(mrpVal) : '0',
    expiryDate: String(b.expiryDate || '').trim(),
    closingUnits: String(b.closingUnits ?? 0),
    closingBonus: String(b.closingBonus ?? 0),
  };
}

export function EditItemBatchesModal({
  actor,
  prodCode,
  prodName,
  company,
  batches,
  onClose,
  onSaved,
}: EditItemBatchesModalProps) {
  const [showZeroStock, setShowZeroStock] = useState(false);
  const [allowEditQty, setAllowEditQty] = useState(false);
  const [autoCalcPair, setAutoCalcPair] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, BatchDraft>>(() => {
    const init: Record<string, BatchDraft> = {};
    batches.forEach((b) => {
      init[b.id] = makeInitialDraft(b);
    });
    return init;
  });

  const sortedBatches = useMemo(() => {
    return [...batches]
      .filter((b) => {
        if (showZeroStock) return true;
        return (Number(b.closingUnits) || 0) > 0 || (Number(b.closingBonus) || 0) > 0;
      })
      .sort((a, b) => {
        const aStock = (Number(a.closingUnits) || 0) + (Number(a.closingBonus) || 0);
        const bStock = (Number(b.closingUnits) || 0) + (Number(b.closingBonus) || 0);
        if ((aStock > 0) !== (bStock > 0)) return aStock > 0 ? -1 : 1;
        return String(a.expiryDate || '9999').localeCompare(String(b.expiryDate || '9999'));
      });
  }, [batches, showZeroStock]);

  const isDirty = (b: StockBatch): boolean => {
    const d = drafts[b.id];
    if (!d) return false;
    const orig = makeInitialDraft(b);
    return (
      d.batchCode.trim().toUpperCase() !== orig.batchCode.trim().toUpperCase() ||
      d.expiryDate.trim() !== orig.expiryDate.trim() ||
      Number(d.tp) !== Number(orig.tp) ||
      Number(d.mrp) !== Number(orig.mrp) ||
      Number(d.closingUnits) !== Number(orig.closingUnits) ||
      Number(d.closingBonus) !== Number(orig.closingBonus)
    );
  };

  const dirtyBatches = useMemo(() => sortedBatches.filter(isDirty), [sortedBatches, drafts]);
  const zeroStockCount = useMemo(
    () =>
      batches.filter(
        (b) => (Number(b.closingUnits) || 0) <= 0 && (Number(b.closingBonus) || 0) <= 0
      ).length,
    [batches]
  );

  const updateDraft = (batchId: string, patch: Partial<BatchDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [batchId]: {
        ...(prev[batchId] || {
          batchCode: '',
          tp: '0',
          mrp: '0',
          expiryDate: '',
          closingUnits: '0',
          closingBonus: '0',
        }),
        ...patch,
      },
    }));
  };

  const handleSaveOne = async (batch: StockBatch) => {
    const d = drafts[batch.id];
    if (!d) return;
    setFeedback(null);
    setSavingId(batch.id);
    try {
      const res = await updateStockBatchDetails(actor, batch, {
        batchCode: d.batchCode,
        expiryDate: d.expiryDate,
        tp: Number(d.tp),
        mrp: Number(d.mrp),
        closingUnits: allowEditQty ? Number(d.closingUnits) : undefined,
        closingBonus: allowEditQty ? Number(d.closingBonus) : undefined,
      });
      setFeedback({
        kind: 'success',
        text: `Batch ${res.batchCode} saved${res.renamed ? ` (renamed from ${batch.batchCode})` : ''}. TP, MRP & Expiry updated across billing, CCV & ledgers.`,
      });
      await onSaved();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save stock batch.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAll = async () => {
    if (dirtyBatches.length === 0) return;
    setFeedback(null);
    setSavingAll(true);
    let savedCount = 0;
    try {
      for (const b of dirtyBatches) {
        const d = drafts[b.id];
        if (!d) continue;
        await updateStockBatchDetails(actor, b, {
          batchCode: d.batchCode,
          expiryDate: d.expiryDate,
          tp: Number(d.tp),
          mrp: Number(d.mrp),
          closingUnits: allowEditQty ? Number(d.closingUnits) : undefined,
          closingBonus: allowEditQty ? Number(d.closingBonus) : undefined,
        });
        savedCount += 1;
      }
      setFeedback({
        kind: 'success',
        text: `Successfully updated ${savedCount} stock batch(es) for ${prodName}.`,
      });
      await onSaved();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed while saving batch edits.',
      });
    } finally {
      setSavingAll(false);
    }
  };

  const totalAvailUnits = batches.reduce(
    (s, b) => s + Math.max(0, Number(b.closingUnits) || 0),
    0
  );
  const totalAvailBonus = batches.reduce(
    (s, b) => s + Math.max(0, Number(b.closingBonus) || 0),
    0
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit Batches for ${prodName}`}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Edit Available Stock Batches — {prodName}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 font-mono">
                Code: {prodCode} · Company: {company} · Available Stock: {totalAvailUnits.toLocaleString()}
                {totalAvailBonus > 0 ? ` + ${totalAvailBonus} Bonus` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Options Toolbar */}
        <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showZeroStock}
                onChange={(e) => setShowZeroStock(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700"
              />
              <span>Show 0-Stock Batches ({zeroStockCount})</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoCalcPair}
                onChange={(e) => setAutoCalcPair(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700"
              />
              <span>Auto-sync MRP ↔ TP (-15%)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowEditQty}
                onChange={(e) => setAllowEditQty(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700"
              />
              <span>Unlock Qty / Bonus edit</span>
            </label>
          </div>

          {dirtyBatches.length > 0 && (
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={savingAll || savingId !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingAll ? 'Saving...' : `Save All (${dirtyBatches.length})`}</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`mx-5 mt-3 px-3.5 py-2.5 rounded-lg text-xs border ${
              feedback.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Batch Table */}
        <div className="p-5 overflow-auto flex-1">
          {sortedBatches.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 border border-dashed border-slate-300 rounded-xl">
              Is item ke paas koi available stock batch nahi hai.
              {zeroStockCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowZeroStock(true)}
                  className="ml-2 text-emerald-700 font-semibold underline"
                >
                  0-Stock Batches dikhayein ({zeroStockCount})
                </button>
              )}
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-[11px] font-bold uppercase text-slate-600">
                  <th className="py-2 px-2.5 text-left border-b border-slate-200">Batch #</th>
                  <th className="py-2 px-2.5 text-left border-b border-slate-200">Expiry Date</th>
                  <th className="py-2 px-2.5 text-right border-b border-slate-200">TP (Trade)</th>
                  <th className="py-2 px-2.5 text-right border-b border-slate-200">MRP</th>
                  <th className="py-2 px-2.5 text-right border-b border-slate-200">Avail Qty</th>
                  <th className="py-2 px-2.5 text-right border-b border-slate-200">Bonus</th>
                  <th className="py-2 px-2.5 text-right border-b border-slate-200">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {sortedBatches.map((b) => {
                  const d = drafts[b.id] || makeInitialDraft(b);
                  const dirty = isDirty(b);
                  const busy = savingId === b.id || savingAll;
                  return (
                    <tr
                      key={b.id}
                      className={dirty ? 'bg-amber-50/40' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-2.5 px-2.5">
                        <input
                          type="text"
                          value={d.batchCode}
                          onChange={(e) =>
                            updateDraft(b.id, { batchCode: e.target.value.toUpperCase() })
                          }
                          maxLength={40}
                          aria-label={`Batch code for ${b.batchCode}`}
                          className="w-32 px-2 py-1.5 text-xs font-mono font-bold uppercase bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                        />
                      </td>
                      <td className="py-2.5 px-2.5">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={d.expiryDate}
                            onChange={(e) => updateDraft(b.id, { expiryDate: e.target.value })}
                            placeholder="YYYY-MM-DD / MM/YY"
                            maxLength={20}
                            aria-label={`Expiry for ${b.batchCode}`}
                            className="w-32 px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                          />
                          <label
                            className="relative inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer text-slate-600"
                            title="Pick date"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                            <input
                              type="date"
                              value={toInputDateIfIso(d.expiryDate)}
                              onChange={(e) => {
                                if (e.target.value) {
                                  updateDraft(b.id, { expiryDate: e.target.value });
                                }
                              }}
                              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                            />
                          </label>
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={d.tp}
                          onChange={(e) => {
                            const val = e.target.value;
                            const num = Number(val);
                            const patch: Partial<BatchDraft> = { tp: val };
                            if (autoCalcPair && val !== '' && Number.isFinite(num) && num >= 0) {
                              patch.mrp = String(calcMrpFromTp(num));
                            }
                            updateDraft(b.id, patch);
                          }}
                          aria-label={`TP for ${b.batchCode}`}
                          className="w-24 px-2 py-1.5 text-right text-xs font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </td>
                      <td className="py-2.5 px-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={d.mrp}
                          onChange={(e) => {
                            const val = e.target.value;
                            const num = Number(val);
                            const patch: Partial<BatchDraft> = { mrp: val };
                            if (autoCalcPair && val !== '' && Number.isFinite(num) && num >= 0) {
                              patch.tp = String(calcTpFromMrp(num));
                            }
                            updateDraft(b.id, patch);
                          }}
                          aria-label={`MRP for ${b.batchCode}`}
                          className="w-24 px-2 py-1.5 text-right text-xs font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </td>
                      <td className="py-2.5 px-2.5 text-right">
                        {allowEditQty ? (
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={d.closingUnits}
                            onChange={(e) => updateDraft(b.id, { closingUnits: e.target.value })}
                            aria-label={`Qty for ${b.batchCode}`}
                            className="w-20 px-2 py-1.5 text-right text-xs font-mono bg-white border border-slate-300 rounded-md"
                          />
                        ) : (
                          <span className="font-mono font-semibold text-slate-900">
                            {Number(b.closingUnits || 0).toLocaleString()}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right">
                        {allowEditQty ? (
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={d.closingBonus}
                            onChange={(e) => updateDraft(b.id, { closingBonus: e.target.value })}
                            aria-label={`Bonus for ${b.batchCode}`}
                            className="w-16 px-2 py-1.5 text-right text-xs font-mono bg-white border border-slate-300 rounded-md"
                          />
                        ) : (
                          <span className="font-mono text-slate-600">
                            {Number(b.closingBonus || 0).toLocaleString()}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleSaveOne(b)}
                          disabled={busy || !dirty}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                            dirty
                              ? 'bg-slate-900 hover:bg-slate-800 text-white'
                              : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{savingId === b.id ? '...' : 'Save'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Note: Batch # change karne se naya batch record atomically create aur purana remove hota hai. TP hamesha batchPrice se sync rehta hai.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
