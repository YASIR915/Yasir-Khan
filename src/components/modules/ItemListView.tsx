import { useMemo, useState } from 'react';
import { Check, Download, FileText, FolderPlus, Layers, Lock, MessageCircle, Plus, Search, Trash2, X } from 'lucide-react';
import {
  DistributionSale,
  ItemNetRate,
  OrgSettings,
  PRINCIPAL_COMPANIES,
  Product,
  StockBatch,
  UserRole,
} from '../../types/erp';
import { calcMarginPct, calcMrpFromTp, calcTpFromMrp, formatMoney, rbac } from '../../lib/rbac';
import {
  ActorContext,
  reassignItemSalesAndStockCompany,
  saveItemNetRate,
  saveProduct,
} from '../../lib/erpService';
import { isItemNarcotic } from '../../lib/narcoticsEngine';
import {
  buildItemGroupLookup,
  cleanGroupName,
  decodeGroupKey,
  decodeItemGroupMapping,
  encodeGroupKey,
  encodeItemGroupMapping,
} from '../../lib/itemGroups';
import { createReportPdfFile, exportReportToExcel, exportReportToPdf } from '../../lib/importExport';
import { useUnsavedWorkGuard } from '../../lib/updateManager';
import { useWhatsAppShare } from '../../context/WhatsAppShareContext';
import { EditItemBatchesModal } from './EditItemBatchesModal';

interface ItemListViewProps {
  role: UserRole;
  actor: ActorContext;
  companyName: string;
  companies?: string[];
  settings?: OrgSettings;
  sales: DistributionSale[];
  stockBatches: StockBatch[];
  products: Product[];
  itemRates: ItemNetRate[];
  onReload: () => Promise<void>;
  onAddCompany?: (name: string) => Promise<void>;
  onSaveItemGroups?: (input: { itemGroups?: string[]; itemGroupMappings?: string[] }) => Promise<void>;
}

interface ItemRow {
  prodCode: string;
  prodName: string;
  company: string;
  itemGroup: string;
  isCompanyFixed: boolean;
  mrp: number;
  tpRate: number;
  netCostRate: number;
  marginPct: number;
  closingStock: number;
  supplier: string;
  isNarcotic: boolean;
}

export function ItemListView({
  role,
  actor,
  companyName,
  companies,
  settings,
  sales,
  stockBatches,
  products,
  itemRates,
  onReload,
  onAddCompany,
  onSaveItemGroups,
}: ItemListViewProps) {
  const { openWhatsAppPdf } = useWhatsAppShare();
  const canView = rbac.canViewProfit(role);
  const canEdit = rbac.canEditNetRates(role);

  const [companyFilter, setCompanyFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [narcoticsFilter, setNarcoticsFilter] = useState<'ALL' | 'YES' | 'NO'>('ALL');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [migrateExistingRows, setMigrateExistingRows] = useState(true);
  const [editingBatchesRow, setEditingBatchesRow] = useState<ItemRow | null>(null);

  const [newCompanyInput, setNewCompanyInput] = useState('');
  const [addingCompany, setAddingCompany] = useState(false);

  const [groupCompanyInput, setGroupCompanyInput] = useState<string>(companies?.[0] || 'LISKO');
  const [newGroupInput, setNewGroupInput] = useState('');
  const [savingGroups, setSavingGroups] = useState(false);

  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        company: string;
        itemGroup: string;
        mrp: string;
        tpRate: string;
        netCostRate: string;
        isNarcotic: boolean;
      }
    >
  >({});

  // Add New Item inline form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newComp, setNewComp] = useState<string>(companies?.[0] || 'LISKO');
  const [newItemGroup, setNewItemGroup] = useState('');
  const [newMrp, setNewMrp] = useState('');
  const [newTp, setNewTp] = useState('');
  const [newCost, setNewCost] = useState('');
  const [newIsNarcotic, setNewIsNarcotic] = useState(false);
  const [creatingItem, setCreatingItem] = useState(false);

  useUnsavedWorkGuard(
    'item_list_view',
    'Item List / Rate Editor',
    showAddForm || Object.keys(drafts).length > 0
  );

  const availableCompanies = useMemo(() => {
    const base = companies && companies.length > 0 ? companies : [...PRINCIPAL_COMPANIES];
    const set = new Set<string>(base.map((c) => c.toUpperCase()));
    itemRates.forEach((r) => r.company && set.add(r.company.toUpperCase()));
    sales.forEach((s) => s.company && set.add(s.company.toUpperCase()));
    stockBatches.forEach((b) => b.company && set.add(b.company.toUpperCase()));
    return Array.from(set);
  }, [companies, itemRates, sales, stockBatches]);

  const batchesByItemCode = useMemo(() => {
    const map = new Map<string, StockBatch[]>();
    stockBatches.forEach((b) => {
      const code = String(b.prodCode || '').trim().toUpperCase();
      if (!code) return;
      const list = map.get(code) || [];
      list.push(b);
      map.set(code, list);
    });
    return map;
  }, [stockBatches]);

  const groupLookup = useMemo(
    () => buildItemGroupLookup(itemRates, settings),
    [itemRates, settings]
  );

  const visibleGroupKeys = useMemo(() => {
    if (companyFilter === 'ALL') return groupLookup.allGroupKeys;
    const list = groupLookup.groupsByCompany[companyFilter] || [];
    return list.map((g) => encodeGroupKey(companyFilter, g));
  }, [groupLookup, companyFilter]);

  const itemRows = useMemo<ItemRow[]>(() => {
    const map = new Map<
      string,
      {
        prodCode: string;
        prodName: string;
        company: string;
        stockUnits: number;
        stockBonus: number;
        batchPrice: number;
        saleTpSum: number;
        saleTpCount: number;
        saleMrp: number;
        supplier: string;
      }
    >();

    const rateMap = new Map<string, ItemNetRate>();
    itemRates.forEach((r) => {
      if (r.prodCode) rateMap.set(r.prodCode, r);
    });

    products.forEach((p) => {
      const code = p.sku || p.id;
      if (!code) return;
      map.set(code, {
        prodCode: code,
        prodName: p.name || `Item ${code}`,
        company: (p.category || 'LISKO').toUpperCase(),
        stockUnits: p.stockQty || 0,
        stockBonus: 0,
        batchPrice: p.unitPrice || 0,
        saleTpSum: 0,
        saleTpCount: 0,
        saleMrp: p.mrp || 0,
        supplier: '',
      });
    });

    stockBatches.forEach((b) => {
      if (!b.prodCode) return;
      const prev = map.get(b.prodCode) || {
        prodCode: b.prodCode,
        prodName: b.prodName || `Item ${b.prodCode}`,
        company: (b.company || 'LISKO').toUpperCase(),
        stockUnits: 0,
        stockBonus: 0,
        batchPrice: 0,
        saleTpSum: 0,
        saleTpCount: 0,
        saleMrp: 0,
        supplier: '',
      };
      if (b.prodName && prev.prodName.startsWith('Item ')) prev.prodName = b.prodName;
      if (b.company) prev.company = b.company.toUpperCase();
      prev.stockUnits += b.closingUnits || 0;
      prev.stockBonus += b.closingBonus || 0;
      if (b.batchPrice > 0) prev.batchPrice = b.batchPrice;
      if (b.supplier && !prev.supplier) prev.supplier = b.supplier;
      map.set(b.prodCode, prev);
    });

    sales.forEach((s) => {
      if (!s.prodCode) return;
      const prev = map.get(s.prodCode) || {
        prodCode: s.prodCode,
        prodName: s.prodName || `Item ${s.prodCode}`,
        company: (s.company || 'LISKO').toUpperCase(),
        stockUnits: 0,
        stockBonus: 0,
        batchPrice: 0,
        saleTpSum: 0,
        saleTpCount: 0,
        saleMrp: 0,
        supplier: '',
      };
      if (s.prodName && prev.prodName.startsWith('Item ')) prev.prodName = s.prodName;
      if (s.company) prev.company = s.company.toUpperCase();
      if (s.tradePrice > 0) {
        prev.saleTpSum += s.tradePrice;
        prev.saleTpCount += 1;
      }
      if (s.price > 0) prev.saleMrp = s.price;
      map.set(s.prodCode, prev);
    });

    itemRates.forEach((r) => {
      if (!r.prodCode) return;
      const prev = map.get(r.prodCode) || {
        prodCode: r.prodCode,
        prodName: r.prodName || `Item ${r.prodCode}`,
        company: (r.company || 'LISKO').toUpperCase(),
        stockUnits: 0,
        stockBonus: 0,
        batchPrice: 0,
        saleTpSum: 0,
        saleTpCount: 0,
        saleMrp: 0,
        supplier: r.supplier || '',
      };
      if (r.prodName) prev.prodName = r.prodName;
      if (r.company) prev.company = r.company.toUpperCase();
      if (r.supplier) prev.supplier = r.supplier;
      map.set(r.prodCode, prev);
    });

    const q = search.trim().toLowerCase();

    return Array.from(map.values())
      .map((item) => {
        const saved = rateMap.get(item.prodCode);
        const avgSaleTp = item.saleTpCount > 0 ? Number((item.saleTpSum / item.saleTpCount).toFixed(2)) : 0;
        const tpRate =
          saved?.tpRate && saved.tpRate > 0
            ? saved.tpRate
            : avgSaleTp > 0
              ? avgSaleTp
              : item.batchPrice > 0
                ? item.batchPrice
                : 0;
        const mrp =
          saved?.mrp && saved.mrp > 0
            ? saved.mrp
            : item.saleMrp > 0
              ? item.saleMrp
              : tpRate > 0
                ? calcMrpFromTp(tpRate)
                : 0;
        const netCostRate = saved?.netCostRate ?? 0;
        const marginPct = calcMarginPct(tpRate, netCostRate);
        const company = (saved?.company || item.company || 'LISKO').toUpperCase();
        const mappedFromSettings = groupLookup.prodCodeToMeta.get(item.prodCode);
        const itemGroup = cleanGroupName(
          saved?.itemGroup ||
            (mappedFromSettings && mappedFromSettings.company === company ? mappedFromSettings.itemGroup : '')
        );

        const matchedProd = products.find((p) => p.sku.trim().toUpperCase() === item.prodCode.trim().toUpperCase());
        const isNarcotic = isItemNarcotic({
          product: matchedProd,
          itemRates,
          prodCode: item.prodCode,
        });

        return {
          prodCode: item.prodCode,
          prodName: item.prodName,
          company,
          itemGroup,
          isCompanyFixed: Boolean(saved?.company?.trim()),
          mrp,
          tpRate,
          netCostRate,
          marginPct,
          closingStock: item.stockUnits + item.stockBonus,
          supplier: saved?.supplier || item.supplier || '',
          isNarcotic,
        };
      })
      .filter((row) => {
        if (companyFilter !== 'ALL' && row.company !== companyFilter) return false;
        if (groupFilter === 'UNASSIGNED') {
          if (row.itemGroup) return false;
        } else if (groupFilter !== 'ALL') {
          const dec = decodeGroupKey(groupFilter);
          if (dec) {
            if (dec.company && row.company !== dec.company) return false;
            if (row.itemGroup !== dec.groupName) return false;
          }
        }
        if (narcoticsFilter === 'YES' && !row.isNarcotic) return false;
        if (narcoticsFilter === 'NO' && row.isNarcotic) return false;
        if (!q) return true;
        return `${row.prodCode} ${row.prodName} ${row.company} ${row.itemGroup} ${row.isNarcotic ? 'narcotic narcotics' : ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.prodName.localeCompare(b.prodName));
  }, [itemRates, products, stockBatches, sales, groupLookup, companyFilter, groupFilter, narcoticsFilter, search]);

  const summary = useMemo(() => {
    const totalItems = itemRows.length;
    const costed = itemRows.filter((r) => r.netCostRate > 0 && r.tpRate > 0);
    const avgMarginPct =
      costed.length > 0 ? costed.reduce((s, r) => s + r.marginPct, 0) / costed.length : 0;
    const totalClosingStock = itemRows.reduce((s, r) => s + r.closingStock, 0);
    return {
      totalItems,
      costedCount: costed.length,
      avgMarginPct,
      totalClosingStock,
    };
  }, [itemRows]);

  const newPreviewMarginPct = useMemo(
    () => calcMarginPct(Number(newTp) || 0, Number(newCost) || 0),
    [newTp, newCost]
  );

  const handleAddCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddCompany) return;
    const clean = newCompanyInput.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!clean) {
      setFeedback({ kind: 'error', text: 'Enter a Company name first (e.g. GETZ, ABBOTT).' });
      return;
    }
    setFeedback(null);
    setAddingCompany(true);
    try {
      await onAddCompany(clean);
      setNewCompanyInput('');
      setNewComp(clean);
      setFeedback({
        kind: 'success',
        text: `Company "${clean}" added. You can now fix items to ${clean} and upload ${clean} Excel files.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to add company.',
      });
    } finally {
      setAddingCompany(false);
    }
  };

  const syncGroupMappingsForItems = async (
    updates: Array<{ prodCode: string; company: string; itemGroup: string }>
  ) => {
    if (!onSaveItemGroups || updates.length === 0) return;
    const existingMap = new Map<string, { company: string; groupName: string }>();
    (settings?.itemGroupMappings || []).forEach((entry) => {
      const dec = decodeItemGroupMapping(entry);
      if (dec) existingMap.set(dec.prodCode, { company: dec.company, groupName: dec.groupName });
    });
    const nextGroupsSet = new Set<string>(settings?.itemGroups || []);

    updates.forEach(({ prodCode, company, itemGroup }) => {
      const cleanGrp = cleanGroupName(itemGroup);
      const cleanComp = company.trim().toUpperCase() || 'LISKO';
      if (cleanGrp) {
        existingMap.set(prodCode, { company: cleanComp, groupName: cleanGrp });
        const gk = encodeGroupKey(cleanComp, cleanGrp);
        if (gk) nextGroupsSet.add(gk);
      } else {
        existingMap.delete(prodCode);
      }
    });

    const nextMappings = Array.from(existingMap.entries())
      .map(([prodCode, meta]) => encodeItemGroupMapping(meta.company, meta.groupName, prodCode))
      .filter(Boolean);

    await onSaveItemGroups({
      itemGroups: Array.from(nextGroupsSet),
      itemGroupMappings: nextMappings,
    });
  };

  const handleAddGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveItemGroups) return;
    const targetComp =
      companyFilter !== 'ALL' ? companyFilter : groupCompanyInput.trim().toUpperCase() || 'LISKO';
    const cleanGrp = cleanGroupName(newGroupInput);
    if (!cleanGrp) {
      setFeedback({ kind: 'error', text: 'Enter an Item Group name (e.g. CARDIO, ANTIBIOTIC, GROUP 1).' });
      return;
    }
    const key = encodeGroupKey(targetComp, cleanGrp);
    const currentGroups = new Set<string>(settings?.itemGroups || []);
    Object.entries(groupLookup.groupsByCompany).forEach(([comp, groups]) => {
      groups.forEach((g) => {
        const k = encodeGroupKey(comp, g);
        if (k) currentGroups.add(k);
      });
    });
    currentGroups.add(key);

    setSavingGroups(true);
    setFeedback(null);
    try {
      await onSaveItemGroups({ itemGroups: Array.from(currentGroups) });
      setNewGroupInput('');
      setFeedback({
        kind: 'success',
        text: `Group "${cleanGrp}" added under ${targetComp}. Assign items to this group in the table below.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save item group.',
      });
    } finally {
      setSavingGroups(false);
    }
  };

  const handleRemoveGroup = async (groupKey: string) => {
    if (!onSaveItemGroups) return;
    const dec = decodeGroupKey(groupKey);
    if (!dec) return;
    setSavingGroups(true);
    setFeedback(null);
    try {
      const nextGroups = (settings?.itemGroups || []).filter((g) => g.toUpperCase() !== groupKey.toUpperCase());
      const nextMappings = (settings?.itemGroupMappings || []).filter((m) => {
        const mDec = decodeItemGroupMapping(m);
        if (!mDec) return false;
        return !(mDec.company === dec.company && mDec.groupName === dec.groupName);
      });
      await onSaveItemGroups({ itemGroups: nextGroups, itemGroupMappings: nextMappings });
      if (groupFilter.toUpperCase() === groupKey.toUpperCase()) setGroupFilter('ALL');
      setFeedback({
        kind: 'success',
        text: `Removed group "${dec.groupName}" from ${dec.company}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove group.',
      });
    } finally {
      setSavingGroups(false);
    }
  };

  const handleSaveRow = async (row: ItemRow) => {
    setFeedback(null);
    const draft = drafts[row.prodCode];
    const nextComp = (draft?.company ?? row.company).trim().toUpperCase() || 'LISKO';
    const nextGroup = cleanGroupName(draft?.itemGroup ?? row.itemGroup);
    const nextMrp = Number(draft?.mrp ?? row.mrp);
    const nextTp = Number(draft?.tpRate ?? row.tpRate);
    const nextCost = Number(draft?.netCostRate ?? row.netCostRate);
    const nextNarcotic = draft?.isNarcotic ?? row.isNarcotic;

    if (!Number.isFinite(nextTp) || nextTp < 0 || !Number.isFinite(nextCost) || nextCost < 0) {
      setFeedback({ kind: 'error', text: 'Enter valid non-negative TP and Cost values.' });
      return;
    }

    setSavingCode(row.prodCode);
    try {
      await saveItemNetRate(actor, {
        company: nextComp,
        itemGroup: nextGroup,
        prodCode: row.prodCode,
        prodName: row.prodName,
        mrp: Number.isFinite(nextMrp) && nextMrp >= 0 ? nextMrp : calcMrpFromTp(nextTp),
        tpRate: nextTp,
        netCostRate: nextCost,
        supplier: row.supplier,
        isNarcotic: nextNarcotic,
      });

      const matchingProd = products.find(
        (p) => p.sku.trim().toUpperCase() === row.prodCode.trim().toUpperCase()
      );
      if (matchingProd && Boolean(matchingProd.isNarcotic) !== nextNarcotic) {
        await saveProduct(actor, {
          id: matchingProd.id,
          sku: matchingProd.sku,
          name: matchingProd.name,
          category: matchingProd.category,
          unit: matchingProd.unit,
          costPrice: matchingProd.costPrice,
          unitPrice: matchingProd.unitPrice,
          mrp: matchingProd.mrp,
          distributionPct: matchingProd.distributionPct,
          stockQty: matchingProd.stockQty,
          reorderLevel: matchingProd.reorderLevel,
          warehouseLocation: matchingProd.warehouseLocation,
          batchNo: matchingProd.batchNo,
          expiryDate: matchingProd.expiryDate,
          isNarcotic: nextNarcotic,
          status: matchingProd.status,
        });
      }

      await syncGroupMappingsForItems([{ prodCode: row.prodCode, company: nextComp, itemGroup: nextGroup }]);

      let movedNote = '';
      if (migrateExistingRows && navigator.onLine && (nextComp !== row.company || !row.isCompanyFixed)) {
        const moved = await reassignItemSalesAndStockCompany(actor, row.prodCode, row.prodName, nextComp);
        if (moved.salesUpdated > 0 || moved.batchesUpdated > 0) {
          movedNote = ` · Moved ${moved.salesUpdated} sales & ${moved.batchesUpdated} stock rows to ${nextComp}`;
        }
      }

      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.prodCode];
        return next;
      });

      const livePct = calcMarginPct(nextTp, nextCost);
      setFeedback({
        kind: 'success',
        text: `Saved ${row.prodName} (${row.prodCode}) -> ${nextComp}${nextGroup ? ` / ${nextGroup}` : ''} · TP ${formatMoney(nextTp, 'PKR')} · Narcotics: ${nextNarcotic ? 'YES' : 'NO'} · Margin ${livePct.toFixed(2)}%${movedNote}`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save item rate.',
      });
    } finally {
      setSavingCode(null);
    }
  };

  const dirtyRows = useMemo(
    () => itemRows.filter((r) => Boolean(drafts[r.prodCode])),
    [itemRows, drafts]
  );

  const handleSaveAllEdits = async () => {
    if (dirtyRows.length === 0) return;
    setFeedback(null);
    setSavingAll(true);
    let savedCount = 0;
    let movedSales = 0;
    let movedBatches = 0;
    const mappingUpdates: Array<{ prodCode: string; company: string; itemGroup: string }> = [];
    try {
      for (const row of dirtyRows) {
        const draft = drafts[row.prodCode];
        if (!draft) continue;
        const nextComp = (draft.company ?? row.company).trim().toUpperCase() || 'LISKO';
        const nextGroup = cleanGroupName(draft.itemGroup ?? row.itemGroup);
        const nextMrp = Number(draft.mrp ?? row.mrp);
        const nextTp = Number(draft.tpRate ?? row.tpRate);
        const nextCost = Number(draft.netCostRate ?? row.netCostRate);
        const nextNarcotic = draft.isNarcotic ?? row.isNarcotic;
        if (!Number.isFinite(nextTp) || nextTp < 0 || !Number.isFinite(nextCost) || nextCost < 0) {
          continue;
        }
        await saveItemNetRate(actor, {
          company: nextComp,
          itemGroup: nextGroup,
          prodCode: row.prodCode,
          prodName: row.prodName,
          mrp: Number.isFinite(nextMrp) && nextMrp >= 0 ? nextMrp : calcMrpFromTp(nextTp),
          tpRate: nextTp,
          netCostRate: nextCost,
          supplier: row.supplier,
          isNarcotic: nextNarcotic,
        });
        const matchingProd = products.find(
          (p) => p.sku.trim().toUpperCase() === row.prodCode.trim().toUpperCase()
        );
        if (matchingProd && Boolean(matchingProd.isNarcotic) !== nextNarcotic) {
          await saveProduct(actor, {
            id: matchingProd.id,
            sku: matchingProd.sku,
            name: matchingProd.name,
            category: matchingProd.category,
            unit: matchingProd.unit,
            costPrice: matchingProd.costPrice,
            unitPrice: matchingProd.unitPrice,
            mrp: matchingProd.mrp,
            distributionPct: matchingProd.distributionPct,
            stockQty: matchingProd.stockQty,
            reorderLevel: matchingProd.reorderLevel,
            warehouseLocation: matchingProd.warehouseLocation,
            batchNo: matchingProd.batchNo,
            expiryDate: matchingProd.expiryDate,
            isNarcotic: nextNarcotic,
            status: matchingProd.status,
          });
        }
        mappingUpdates.push({ prodCode: row.prodCode, company: nextComp, itemGroup: nextGroup });
        savedCount += 1;
        if (migrateExistingRows && navigator.onLine && (nextComp !== row.company || !row.isCompanyFixed)) {
          const moved = await reassignItemSalesAndStockCompany(actor, row.prodCode, row.prodName, nextComp);
          movedSales += moved.salesUpdated;
          movedBatches += moved.batchesUpdated;
        }
      }
      await syncGroupMappingsForItems(mappingUpdates);
      setDrafts({});
      setFeedback({
        kind: 'success',
        text: `Saved ${savedCount} item company/group assignment(s)${movedSales > 0 || movedBatches > 0 ? ` and moved ${movedSales} sales / ${movedBatches} stock batches.` : '.'}`,
      });
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed while saving batch edits.',
      });
    } finally {
      setSavingAll(false);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const code = newCode.trim().toUpperCase();
    const name = newName.trim();
    const comp = newComp.trim().toUpperCase() || 'LISKO';
    const grp = cleanGroupName(newItemGroup);
    const mrpVal = Number(newMrp) || calcMrpFromTp(Number(newTp) || 0);
    const tpVal = Number(newTp) || calcTpFromMrp(mrpVal);
    const costVal = Number(newCost) || 0;

    if (!code || !name) {
      setFeedback({ kind: 'error', text: 'Item Code and Item Name are required.' });
      return;
    }
    if (tpVal < 0 || costVal < 0 || mrpVal < 0) {
      setFeedback({ kind: 'error', text: 'MRP, TP, and Cost must be non-negative numbers.' });
      return;
    }

    setCreatingItem(true);
    try {
      await saveItemNetRate(actor, {
        company: comp,
        itemGroup: grp,
        prodCode: code,
        prodName: name,
        mrp: mrpVal,
        tpRate: tpVal,
        netCostRate: costVal,
        isNarcotic: newIsNarcotic,
      });
      const matchingProd = products.find((p) => p.sku.trim().toUpperCase() === code);
      if (matchingProd && Boolean(matchingProd.isNarcotic) !== newIsNarcotic) {
        await saveProduct(actor, {
          id: matchingProd.id,
          sku: matchingProd.sku,
          name: matchingProd.name,
          category: matchingProd.category,
          unit: matchingProd.unit,
          costPrice: matchingProd.costPrice,
          unitPrice: matchingProd.unitPrice,
          mrp: matchingProd.mrp,
          distributionPct: matchingProd.distributionPct,
          stockQty: matchingProd.stockQty,
          reorderLevel: matchingProd.reorderLevel,
          warehouseLocation: matchingProd.warehouseLocation,
          batchNo: matchingProd.batchNo,
          expiryDate: matchingProd.expiryDate,
          isNarcotic: newIsNarcotic,
          status: matchingProd.status,
        });
      }
      await syncGroupMappingsForItems([{ prodCode: code, company: comp, itemGroup: grp }]);
      if (migrateExistingRows && navigator.onLine) {
        await reassignItemSalesAndStockCompany(actor, code, name, comp);
      }
      setFeedback({
        kind: 'success',
        text: `Fixed ${name} (${code}) under ${comp}${grp ? ` / ${grp}` : ''} — TP ${formatMoney(tpVal, 'PKR')}, Cost ${formatMoney(costVal, 'PKR')}, Narcotics: ${newIsNarcotic ? 'YES' : 'NO'}, Margin ${calcMarginPct(tpVal, costVal).toFixed(2)}%.`,
      });
      setNewCode('');
      setNewName('');
      setNewItemGroup('');
      setNewMrp('');
      setNewTp('');
      setNewCost('');
      setNewIsNarcotic(false);
      setShowAddForm(false);
      await onReload();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to add item.',
      });
    } finally {
      setCreatingItem(false);
    }
  };

  const handleExport = (kind: 'excel' | 'pdf' | 'whatsapp') => {
    const headers = ['Item Code', 'Item Name', 'Company', 'Item Group', 'Narcotics', 'MRP', 'TP', 'Cost', '%', 'Closing Stock'];
    const rows = itemRows.map((r) => [
      r.prodCode,
      r.prodName,
      r.company,
      r.itemGroup || 'Unassigned',
      r.isNarcotic ? 'Yes' : 'No',
      r.mrp.toFixed(2),
      r.tpRate.toFixed(2),
      r.netCostRate.toFixed(2),
      r.tpRate > 0 ? `${r.marginPct.toFixed(2)}%` : '0.00%',
      r.closingStock,
    ]);
    const file = `item_list_rates_${new Date().toISOString().slice(0, 10)}`;
    const subtitle = `Company: ${companyFilter} · Group: ${groupFilter} · Narcotics: ${narcoticsFilter} · Items: ${itemRows.length}`;
    if (kind === 'excel') {
      exportReportToExcel(file, 'Item List', headers, rows);
    } else if (kind === 'pdf') {
      exportReportToPdf(
        file,
        companyName,
        'Item List · MRP, TP (-15%), Cost & Margin %',
        subtitle,
        headers,
        rows
      );
    } else {
      openWhatsAppPdf({
        title: 'Item List & Rate Sheet',
        subtitle,
        buildFile: () =>
          createReportPdfFile(
            file,
            companyName,
            'Item List · MRP, TP (-15%), Cost & Margin %',
            subtitle,
            headers,
            rows
          ),
      });
    }
  };

  if (!canView) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">Item Cost &amp; Margin List Restricted</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Only Administrators and Managers can inspect or update Item MRP, TP, Cost, and Margin %.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Item List, Company Assignment &amp; Auto Margin %
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Fix each item to its Company here. Even if Excel/CSV data is later uploaded under a different company, fixed items auto-route to their assigned company.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={companyFilter}
              onChange={(e) => {
                const nextComp = e.target.value;
                setCompanyFilter(nextComp);
                setGroupFilter('ALL');
                if (nextComp !== 'ALL') setGroupCompanyInput(nextComp);
              }}
              aria-label="Filter company"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              <option value="ALL">All Companies</option>
              {availableCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              aria-label="Filter item group"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              <option value="ALL">All Item Groups</option>
              <option value="UNASSIGNED">Unassigned Only</option>
              {visibleGroupKeys.map((gk) => {
                const dec = decodeGroupKey(gk);
                if (!dec) return null;
                return (
                  <option key={gk} value={gk}>
                    {companyFilter === 'ALL' ? `${dec.company} · ${dec.groupName}` : dec.groupName}
                  </option>
                );
              })}
            </select>

            <select
              value={narcoticsFilter}
              onChange={(e) => setNarcoticsFilter(e.target.value as 'ALL' | 'YES' | 'NO')}
              aria-label="Filter narcotics"
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              <option value="ALL">All Items (Narcotics)</option>
              <option value="YES">Narcotics Only (Yes)</option>
              <option value="NO">Non-Narcotics (No)</option>
            </select>

            {canEdit && (
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{showAddForm ? 'Close Form' : 'Add Item'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Dynamic Company Management Bar */}
        <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500 mr-1">Companies:</span>
            {availableCompanies.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  const next = companyFilter === c ? 'ALL' : c;
                  setCompanyFilter(next);
                  setGroupFilter('ALL');
                  if (next !== 'ALL') setGroupCompanyInput(next);
                }}
                className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md border transition-colors ${
                  companyFilter === c
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          {canEdit && onAddCompany && (
            <form onSubmit={handleAddCompany} className="flex items-center gap-2">
              <input
                type="text"
                value={newCompanyInput}
                onChange={(e) => setNewCompanyInput(e.target.value)}
                placeholder="New Company (e.g. GETZ)"
                maxLength={40}
                className="w-44 px-3 py-1.5 text-xs font-mono uppercase border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={addingCompany || !newCompanyInput.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{addingCompany ? 'Adding...' : 'Add Company'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Company Item Groups Bar (Create & Filter Groups per Company) */}
        <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-slate-500 mr-1">
              Item Groups{companyFilter !== 'ALL' ? ` (${companyFilter})` : ''}:
            </span>
            {visibleGroupKeys.length === 0 ? (
              <span className="text-xs text-slate-400">
                No groups created yet. Add groups per company (e.g. LISKO: GROUP 1, GROUP 2, GROUP 3).
              </span>
            ) : (
              visibleGroupKeys.map((gk) => {
                const dec = decodeGroupKey(gk);
                if (!dec) return null;
                const active = groupFilter === gk;
                return (
                  <span
                    key={gk}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-mono rounded-md border ${
                      active
                        ? 'bg-indigo-700 text-white border-indigo-700'
                        : 'bg-indigo-50/70 text-indigo-900 border-indigo-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setGroupFilter((prev) => (prev === gk ? 'ALL' : gk))}
                      className="font-medium hover:underline"
                    >
                      {companyFilter === 'ALL' ? `${dec.company}: ${dec.groupName}` : dec.groupName}
                    </button>
                    {canEdit && onSaveItemGroups && (
                      <button
                        type="button"
                        disabled={savingGroups}
                        onClick={() => void handleRemoveGroup(gk)}
                        title={`Delete group ${dec.groupName}`}
                        className="opacity-70 hover:opacity-100 ml-0.5"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                );
              })
            )}
          </div>

          {canEdit && onSaveItemGroups && (
            <form onSubmit={handleAddGroup} className="flex flex-wrap items-center gap-2">
              {companyFilter === 'ALL' && (
                <select
                  value={groupCompanyInput}
                  onChange={(e) => setGroupCompanyInput(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
                >
                  {availableCompanies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={newGroupInput}
                onChange={(e) => setNewGroupInput(e.target.value)}
                placeholder="New Group (e.g. CARDIO)"
                maxLength={60}
                className="w-44 px-3 py-1.5 text-xs font-mono uppercase border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={savingGroups || !newGroupInput.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>{savingGroups ? 'Saving...' : 'Add Group'}</span>
              </button>
            </form>
          )}
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm ${
            feedback.kind === 'success'
              ? 'bg-green-50 border-green-200 text-green-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Add Item Inline Panel */}
      {showAddForm && canEdit && (
        <form onSubmit={handleCreateItem} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Add / Fix Item to Company &amp; Cost</h3>
            <span className="text-xs font-mono text-slate-600 tabular-nums">
              Live Margin %:{' '}
              <strong className={newPreviewMarginPct >= 0 ? 'text-green-700' : 'text-red-700'}>
                {newPreviewMarginPct.toFixed(2)}%
              </strong>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Code</label>
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="e.g. LSK-101"
                required
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Name</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Product / Medicine Name"
                required
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Fixed Company</label>
              <select
                value={newComp}
                onChange={(e) => {
                  setNewComp(e.target.value);
                  setNewItemGroup('');
                }}
                className="w-full px-3 py-2 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
              >
                {availableCompanies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Group ({newComp})</label>
              <select
                value={newItemGroup}
                onChange={(e) => setNewItemGroup(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
              >
                <option value="">-- Unassigned --</option>
                {(groupLookup.groupsByCompany[newComp.toUpperCase()] || []).map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">MRP</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={newMrp}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewMrp(val);
                  const n = Number(val);
                  if (val !== '' && Number.isFinite(n) && n >= 0) {
                    setNewTp(String(calcTpFromMrp(n)));
                  }
                }}
                placeholder="100"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">TP (-15%)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={newTp}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewTp(val);
                  const n = Number(val);
                  if (val !== '' && Number.isFinite(n) && n >= 0) {
                    setNewMrp(String(calcMrpFromTp(n)));
                  }
                }}
                placeholder="85"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cost</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={newCost}
                onChange={(e) => setNewCost(e.target.value)}
                placeholder="20"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Narcotics Item</label>
              <select
                value={newIsNarcotic ? 'yes' : 'no'}
                onChange={(e) => setNewIsNarcotic(e.target.value === 'yes')}
                aria-label="Narcotics item"
                className={`w-full px-3 py-2 text-xs font-semibold border rounded-lg ${
                  newIsNarcotic
                    ? 'bg-rose-50 border-rose-400 text-rose-800'
                    : 'bg-white border-slate-300 text-slate-800'
                }`}
              >
                <option value="no">No (Regular Item)</option>
                <option value="yes">Yes (Narcotics — Valid License Only)</option>
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={creatingItem}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{creatingItem ? 'Saving...' : 'Save New Item'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* KPI Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Catalog Items</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.totalItems.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">Across {companyFilter === 'ALL' ? 'all companies' : companyFilter}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Items with Cost Entered</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.costedCount.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">Ready for Profit &amp; Loss engine</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Average Margin %</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-green-700 tabular-nums">
            {summary.avgMarginPct.toFixed(2)}%
          </div>
          <div className="mt-1 text-xs text-slate-500">Calculated between TP and Cost</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Closing Stock</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.totalClosingStock.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">Units + closing bonus</div>
        </div>
      </section>

      {/* Main Item List Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by Item Code, Item Name, or Comp..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            {canEdit && (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={migrateExistingRows}
                  onChange={(e) => setMigrateExistingRows(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>Also move existing Sales &amp; Stock to fixed company</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEdit && dirtyRows.length > 0 && (
              <button
                type="button"
                onClick={handleSaveAllEdits}
                disabled={savingAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{savingAll ? 'Saving...' : `Save All Edits (${dirtyRows.length})`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={itemRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={itemRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('whatsapp')}
              disabled={itemRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>WhatsApp PDF</span>
            </button>
          </div>
        </div>

        {itemRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No items found. Upload distribution Sales/Stock data or click Add Item above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600 uppercase tracking-wide">
                <tr>
                  <th className="py-3 px-3 font-semibold">Item Code</th>
                  <th className="py-3 px-3 font-semibold">Item Name</th>
                  <th className="py-3 px-3 font-semibold">Fixed Comp</th>
                  <th className="py-3 px-3 font-semibold">Item Group</th>
                  <th className="py-3 px-3 font-semibold">Narcotics</th>
                  <th className="py-3 px-3 font-semibold text-right">MRP</th>
                  <th className="py-3 px-3 font-semibold text-right">TP</th>
                  <th className="py-3 px-3 font-semibold text-right">Cost</th>
                  <th className="py-3 px-3 font-semibold text-right">%</th>
                  <th className="py-3 px-3 font-semibold text-right">Closing Stock</th>
                  {canEdit && <th className="py-3 px-3 font-semibold text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {itemRows.map((row) => {
                  const d = drafts[row.prodCode];
                  const compVal = (d?.company ?? row.company).toUpperCase();
                  const groupVal = cleanGroupName(d?.itemGroup ?? row.itemGroup);
                  const narcoticVal = d?.isNarcotic ?? row.isNarcotic;
                  const mrpStr = d?.mrp ?? (row.mrp > 0 ? String(row.mrp) : '');
                  const tpStr = d?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : '');
                  const costStr = d?.netCostRate ?? (row.netCostRate > 0 ? String(row.netCostRate) : '');

                  const liveTp = Number(tpStr) || 0;
                  const liveCost = Number(costStr) || 0;
                  const livePct = calcMarginPct(liveTp, liveCost);
                  const compOptions = availableCompanies.includes(compVal)
                    ? availableCompanies
                    : [...availableCompanies, compVal];
                  const companyGroups = groupLookup.groupsByCompany[compVal] || [];
                  const groupOptions =
                    groupVal && !companyGroups.includes(groupVal)
                      ? [...companyGroups, groupVal]
                      : companyGroups;

                  return (
                    <tr key={row.prodCode} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-700">{row.prodCode}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{row.prodName}</td>
                      <td className="py-2.5 px-3">
                        {canEdit ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={compVal}
                              onChange={(e) => {
                                const nextComp = e.target.value;
                                const nextAllowedGroups = groupLookup.groupsByCompany[nextComp.toUpperCase()] || [];
                                const keptGroup = nextAllowedGroups.includes(groupVal) ? groupVal : '';
                                setDrafts((prev) => ({
                                  ...prev,
                                  [row.prodCode]: {
                                    company: nextComp,
                                    itemGroup: keptGroup,
                                    mrp: prev[row.prodCode]?.mrp ?? (row.mrp > 0 ? String(row.mrp) : ''),
                                    tpRate: prev[row.prodCode]?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : ''),
                                    netCostRate:
                                      prev[row.prodCode]?.netCostRate ??
                                      (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                    isNarcotic: prev[row.prodCode]?.isNarcotic ?? row.isNarcotic,
                                  },
                                }));
                              }}
                              aria-label={`Company for ${row.prodName}`}
                              className={`w-28 px-2 py-1 text-xs font-mono uppercase bg-white border rounded-md ${
                                row.isCompanyFixed && !d
                                  ? 'border-green-400 text-green-900 bg-green-50/40'
                                  : 'border-slate-300 text-slate-900'
                              }`}
                            >
                              {compOptions.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                            {row.isCompanyFixed && (
                              <span
                                title="Company fixed in catalog — future uploads auto-route here"
                                className="text-[10px] font-semibold text-green-700"
                              >
                                Fixed
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="font-mono text-xs text-slate-700">{row.company}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {canEdit ? (
                          <select
                            value={groupVal}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.prodCode]: {
                                  company: prev[row.prodCode]?.company ?? row.company,
                                  itemGroup: e.target.value,
                                  mrp: prev[row.prodCode]?.mrp ?? (row.mrp > 0 ? String(row.mrp) : ''),
                                  tpRate: prev[row.prodCode]?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : ''),
                                  netCostRate:
                                    prev[row.prodCode]?.netCostRate ??
                                    (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                  isNarcotic: prev[row.prodCode]?.isNarcotic ?? row.isNarcotic,
                                },
                              }))
                            }
                            aria-label={`Group for ${row.prodName}`}
                            className={`w-32 px-2 py-1 text-xs font-mono uppercase bg-white border rounded-md ${
                              groupVal && !d
                                ? 'border-indigo-300 text-indigo-950 bg-indigo-50/30'
                                : 'border-slate-300 text-slate-700'
                            }`}
                          >
                            <option value="">-- Unassigned --</option>
                            {groupOptions.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-mono text-xs text-slate-700">
                            {row.itemGroup || 'Unassigned'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {canEdit ? (
                          <select
                            value={narcoticVal ? 'yes' : 'no'}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.prodCode]: {
                                  company: prev[row.prodCode]?.company ?? row.company,
                                  itemGroup: prev[row.prodCode]?.itemGroup ?? row.itemGroup,
                                  mrp: prev[row.prodCode]?.mrp ?? (row.mrp > 0 ? String(row.mrp) : ''),
                                  tpRate: prev[row.prodCode]?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : ''),
                                  netCostRate:
                                    prev[row.prodCode]?.netCostRate ??
                                    (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                  isNarcotic: e.target.value === 'yes',
                                },
                              }))
                            }
                            aria-label={`Narcotics for ${row.prodName}`}
                            className={`w-20 px-2 py-1 text-xs font-semibold border rounded-md ${
                              narcoticVal
                                ? 'bg-rose-50 border-rose-400 text-rose-800'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            <option value="no">No</option>
                            <option value="yes">Yes</option>
                          </select>
                        ) : (
                          <span
                            className={`text-xs font-semibold ${
                              row.isNarcotic ? 'text-rose-700' : 'text-slate-500'
                            }`}
                          >
                            {row.isNarcotic ? 'Yes' : 'No'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canEdit ? (
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={mrpStr}
                            onChange={(e) => {
                              const val = e.target.value;
                              const num = Number(val);
                              const nextTp =
                                val !== '' && Number.isFinite(num) && num >= 0
                                  ? String(calcTpFromMrp(num))
                                  : '';
                              setDrafts((prev) => ({
                                ...prev,
                                [row.prodCode]: {
                                  company: prev[row.prodCode]?.company ?? row.company,
                                  itemGroup: prev[row.prodCode]?.itemGroup ?? row.itemGroup,
                                  mrp: val,
                                  tpRate: nextTp,
                                  netCostRate:
                                    prev[row.prodCode]?.netCostRate ??
                                    (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                  isNarcotic: prev[row.prodCode]?.isNarcotic ?? row.isNarcotic,
                                },
                              }));
                            }}
                            placeholder="0.00"
                            aria-label={`MRP for ${row.prodName}`}
                            className="w-20 px-2 py-1 text-right text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                          />
                        ) : (
                          <span className="font-mono text-xs tabular-nums">
                            {row.mrp > 0 ? row.mrp.toFixed(2) : '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canEdit ? (
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={tpStr}
                            onChange={(e) => {
                              const val = e.target.value;
                              const num = Number(val);
                              const nextMrp =
                                val !== '' && Number.isFinite(num) && num >= 0
                                  ? String(calcMrpFromTp(num))
                                  : '';
                              setDrafts((prev) => ({
                                ...prev,
                                [row.prodCode]: {
                                  company: prev[row.prodCode]?.company ?? row.company,
                                  itemGroup: prev[row.prodCode]?.itemGroup ?? row.itemGroup,
                                  mrp: nextMrp,
                                  tpRate: val,
                                  netCostRate:
                                    prev[row.prodCode]?.netCostRate ??
                                    (row.netCostRate > 0 ? String(row.netCostRate) : ''),
                                  isNarcotic: prev[row.prodCode]?.isNarcotic ?? row.isNarcotic,
                                },
                              }));
                            }}
                            placeholder="0.00"
                            aria-label={`TP for ${row.prodName}`}
                            className="w-20 px-2 py-1 text-right text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                          />
                        ) : (
                          <span className="font-mono text-xs tabular-nums">
                            {row.tpRate > 0 ? row.tpRate.toFixed(2) : '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canEdit ? (
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={costStr}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [row.prodCode]: {
                                  company: prev[row.prodCode]?.company ?? row.company,
                                  itemGroup: prev[row.prodCode]?.itemGroup ?? row.itemGroup,
                                  mrp: prev[row.prodCode]?.mrp ?? (row.mrp > 0 ? String(row.mrp) : ''),
                                  tpRate: prev[row.prodCode]?.tpRate ?? (row.tpRate > 0 ? String(row.tpRate) : ''),
                                  netCostRate: e.target.value,
                                  isNarcotic: prev[row.prodCode]?.isNarcotic ?? row.isNarcotic,
                                },
                              }))
                            }
                            placeholder="0.00"
                            aria-label={`Cost for ${row.prodName}`}
                            className="w-20 px-2 py-1 text-right text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                          />
                        ) : (
                          <span className="font-mono text-xs tabular-nums">
                            {row.netCostRate > 0 ? row.netCostRate.toFixed(2) : '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {liveTp > 0 ? (
                          <span className={livePct >= 0 ? 'text-green-700' : 'text-red-700'}>
                            {livePct.toFixed(2)}%
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => setEditingBatchesRow(row)}
                            title="Click to edit Batch #, Expiry, TP & MRP for available stock"
                            className="font-mono text-xs font-semibold text-emerald-800 hover:underline tabular-nums"
                          >
                            {row.closingStock.toLocaleString()}
                          </button>
                        ) : (
                          row.closingStock.toLocaleString()
                        )}
                      </td>
                      {canEdit && (
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {(() => {
                              const itemBatches = batchesByItemCode.get(row.prodCode.trim().toUpperCase()) || [];
                              const liveBatchCount = itemBatches.filter(
                                (b) => (Number(b.closingUnits) || 0) > 0 || (Number(b.closingBonus) || 0) > 0
                              ).length;
                              return (
                                <button
                                  type="button"
                                  onClick={() => setEditingBatchesRow(row)}
                                  title="Edit Batch #, TP, MRP & Expiry"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap"
                                >
                                  <Layers className="w-3 h-3" />
                                  <span>Batch{liveBatchCount > 0 ? ` (${liveBatchCount})` : ''}</span>
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => handleSaveRow(row)}
                              disabled={savingCode === row.prodCode}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md"
                            >
                              <Check className="w-3 h-3" />
                              <span>{savingCode === row.prodCode ? '...' : 'Save'}</span>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editingBatchesRow && (
        <EditItemBatchesModal
          actor={actor}
          prodCode={editingBatchesRow.prodCode}
          prodName={editingBatchesRow.prodName}
          company={editingBatchesRow.company}
          batches={
            batchesByItemCode.get(editingBatchesRow.prodCode.trim().toUpperCase()) || []
          }
          onClose={() => setEditingBatchesRow(null)}
          onSaved={onReload}
        />
      )}
    </div>
  );
}
