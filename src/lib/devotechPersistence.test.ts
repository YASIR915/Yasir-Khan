import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterPostImportItems,
  isDevotechInvoiceId,
  mergeCollectionWithSnapshot,
  mergeDatasetWithDevotechSnapshot,
  synthesizeInvoiceItemsFromDistributionSales,
} from './devotechPersistence.ts';
import type { ErpBackupDataset } from './backupService.ts';
import type { DistributionSale, Invoice } from '../types/erp.ts';

test('mergeCollectionWithSnapshot preserves Devotech snapshot across Firestore reloads and overlays newer live docs', () => {
  const importedAtMs = Date.parse('2026-12-31T10:00:00.000Z');
  const snap = [
    { id: 'devo_inv_1', updatedAt: '2026-12-31T10:00:00.000Z', total: 500 },
    { id: 'devo_inv_2', updatedAt: '2026-12-31T10:00:00.000Z', total: 900 },
  ];
  const liveOldAndNew = [
    { id: 'old_fs_inv', updatedAt: '2026-12-30T08:00:00.000Z', total: 100 }, // pre-import
    { id: 'new_fs_inv', updatedAt: '2026-12-31T12:00:00.000Z', total: 750 }, // post-import
    { id: 'devo_inv_1', updatedAt: '2026-12-31T12:05:00.000Z', total: 550 }, // edited after import
  ];

  // Replace mode drops pre-import Firestore docs, keeps snapshot, overlays post-import live edits/adds
  const replaced = mergeCollectionWithSnapshot(liveOldAndNew, snap, importedAtMs, true);
  assert.deepEqual(
    replaced.map((r) => [r.id, r.total]).sort(),
    [
      ['devo_inv_1', 550],
      ['devo_inv_2', 900],
      ['new_fs_inv', 750],
    ]
  );

  // Merge mode keeps everything (pre-import + snapshot + post-import)
  const merged = mergeCollectionWithSnapshot(liveOldAndNew, snap, importedAtMs, false);
  assert.equal(merged.length, 4);
  assert.equal(merged.find((r) => r.id === 'devo_inv_1')?.total, 550);
});

test('mergeDatasetWithDevotechSnapshot restores banks, invoices, cashbook, salesmen, and customers', () => {
  const emptyLive = {
    settings: {} as ErpBackupDataset['settings'],
    customers: [],
    vendors: [],
    products: [],
    invoices: [],
    purchaseOrders: [],
    expenses: [],
    distributionSales: [],
    stockBatches: [],
    itemRates: [],
    customerTargets: [],
    investments: [],
    cashBookEntries: [],
    salesReps: [],
    salesRepTargets: [],
    bookerOrders: [],
    attendanceLogs: [],
    repLocations: [],
    recoveryVouchers: [],
    partyLedgerNotes: [],
    salesmen: [],
    pharmaReturns: [],
    banks: [],
  } as ErpBackupDataset;

  const snap: ErpBackupDataset = {
    ...emptyLive,
    devotechMeta: {
      importedAt: '2026-12-31T10:00:00.000Z',
      sourceFiles: ['real_full.sql.gz'],
      applyMode: 'replace',
      replacedModules: { banks: true, customers: true, sales: true, cashbook: true, salesmanCredit: true },
    },
    banks: [{ id: 'devo_bank_342' } as NonNullable<ErpBackupDataset['banks']>[number]],
    invoices: [{ id: 'devo_inv_1' } as Invoice],
    cashBookEntries: [{ id: 'devo_cr_1' } as ErpBackupDataset['cashBookEntries'][number]],
    customers: [{ id: 'devo_cust_101' } as ErpBackupDataset['customers'][number]],
    salesmen: [{ id: 'devo_sm_201' } as NonNullable<ErpBackupDataset['salesmen']>[number]],
    recoveryVouchers: [{ id: 'devo_rv_1' } as NonNullable<ErpBackupDataset['recoveryVouchers']>[number]],
  };

  const merged = mergeDatasetWithDevotechSnapshot(emptyLive, snap);
  assert.equal(merged.banks?.length, 1);
  assert.equal(merged.invoices.length, 1);
  assert.equal(merged.cashBookEntries.length, 1);
  assert.equal(merged.customers.length, 1);
  assert.equal(merged.salesmen?.length, 1);
  assert.equal(merged.recoveryVouchers?.length, 1);
  assert.equal(merged.devotechMeta?.sourceFiles[0], 'real_full.sql.gz');
});

test('synthesizeInvoiceItemsFromDistributionSales rebuilds line items for Devotech invoices', () => {
  const inv = {
    id: 'devo_inv_55',
    invoiceNumber: 'INV-1005',
    issueDate: '2026-03-10',
    createdAt: '2026-03-10T00:00:00.000Z',
    updatedAt: '2026-03-10T00:00:00.000Z',
  } as Invoice;

  const dist = [
    {
      id: 'devo_sl_55_1',
      invoiceNo: 'INV-1005',
      isoDate: '2026-03-10',
      prodCode: 'H75',
      prodName: 'HILIN 75MG',
      batch: 'B-01',
      price: 100,
      tradePrice: 85,
      unit: 10,
      bonus: 1,
      discount: 50,
      netValue: 800,
    },
    {
      id: 'devo_sl_99_1',
      invoiceNo: 'INV-9999',
      isoDate: '2026-03-10',
      prodCode: 'OTHER',
      prodName: 'OTHER ITEM',
      batch: 'B-02',
      price: 50,
      tradePrice: 40,
      unit: 2,
      bonus: 0,
      discount: 0,
      netValue: 80,
    },
  ] as DistributionSale[];

  const items = synthesizeInvoiceItemsFromDistributionSales(inv, dist);
  assert.equal(items.length, 1);
  assert.equal(items[0].sku, 'H75');
  assert.equal(items[0].productName, 'HILIN 75MG');
  assert.equal(items[0].quantity, 10);
  assert.equal(items[0].bonus, 1);
  assert.equal(items[0].unitPrice, 100);
  assert.equal(items[0].mrp, 85);
  assert.equal(items[0].discountAmount, 50);
  assert.equal(items[0].lineTotal, 800);
});

test('isDevotechInvoiceId and saleId prefix matching preserve sno order and billed rate accurately', () => {
  assert.equal(isDevotechInvoiceId('devo_inv_230217'), true);
  assert.equal(isDevotechInvoiceId('inv_manual_123'), false);
  assert.equal(isDevotechInvoiceId(undefined), false);

  const inv = {
    id: 'devo_inv_229304',
    invoiceNumber: '39425',
    issueDate: '2026-12-01',
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  } as Invoice;

  const dist = [
    {
      id: 'devo_sl_229304_3',
      invoiceNo: '39425',
      isoDate: '2026-12-01',
      prodCode: '380',
      prodName: 'KRACKSAF CREAM',
      batch: 'SK0001',
      price: 144.5,
      tradePrice: 144.5,
      unit: 16,
      bonus: 2,
      discount: 115.6,
      netValue: 2196.4,
    },
    {
      id: 'devo_sl_229304_2',
      invoiceNo: '39425',
      isoDate: '2026-12-01',
      prodCode: '1988',
      prodName: 'VAPORUN (VICKS) 10+2',
      batch: '014',
      price: 1140,
      tradePrice: 1275,
      unit: 18,
      bonus: 0,
      discount: 1026,
      netValue: 19494,
    },
    {
      id: 'devo_sl_999999_1',
      invoiceNo: '39425',
      isoDate: '2026-12-01',
      prodCode: 'COLLIDE',
      prodName: 'DIFFERENT SALE SAME INV NO',
      price: 10,
      tradePrice: 10,
      unit: 1,
      bonus: 0,
      discount: 0,
      netValue: 10,
    },
  ] as DistributionSale[];

  const items = synthesizeInvoiceItemsFromDistributionSales(inv, dist);
  assert.deepEqual(items.map((i) => i.sku), ['1988', '380']);
  assert.equal(items[0].unitPrice, 1140);
  assert.equal(items[0].grossAmount, 20520);
  assert.equal(items[0].lineTotal, 19494);
  assert.equal(items[1].unitPrice, 144.5);
  assert.equal(items[1].lineTotal, 2196.4);
});

test('filterPostImportItems keeps only records created/updated strictly after import timestamp', () => {
  const cutoff = '2026-12-31T10:00:00.000Z';
  const rows = [
    { id: 'old_1', createdAt: '2026-12-30T09:00:00.000Z' },
    { id: 'same_1', updatedAt: '2026-12-31T10:00:00.000Z' },
    { id: 'new_1', updatedAt: '2026-12-31T10:00:01.000Z' },
    { id: 'new_2', createdAt: '2027-01-01T00:00:00.000Z' },
  ];
  assert.deepEqual(
    filterPostImportItems(rows, cutoff).map((r) => r.id),
    ['new_1', 'new_2']
  );
  assert.deepEqual(filterPostImportItems([], cutoff), []);
});

test('mergeDatasetWithDevotechSnapshot with replaceAll clears pre-import demo/ERP collections and preserves post-import items', () => {
  const importedAt = '2026-12-31T10:00:00.000Z';
  const live = {
    settings: {} as ErpBackupDataset['settings'],
    customers: [{ id: 'old_c', updatedAt: '2026-12-01T00:00:00.000Z' }],
    vendors: [],
    products: [],
    invoices: [{ id: 'old_i', updatedAt: '2026-12-01T00:00:00.000Z' }],
    purchaseOrders: [],
    expenses: [],
    distributionSales: [],
    stockBatches: [],
    itemRates: [],
    customerTargets: [
      { id: 'old_tgt', updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'new_tgt', updatedAt: '2026-12-31T12:00:00.000Z' },
    ],
    investments: [{ id: 'old_inv', updatedAt: '2026-12-01T00:00:00.000Z' }],
    cashBookEntries: [],
    salesReps: [],
    salesRepTargets: [{ id: 'old_srt', updatedAt: '2026-12-01T00:00:00.000Z' }],
    bookerOrders: [
      { id: 'old_ord', updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'new_ord', updatedAt: '2026-12-31T11:00:00.000Z' },
    ],
    attendanceLogs: [{ id: 'old_att', updatedAt: '2026-12-01T00:00:00.000Z' }],
    repLocations: [],
    recoveryVouchers: [],
    partyLedgerNotes: [{ id: 'old_pln', updatedAt: '2026-12-01T00:00:00.000Z' }],
    salarySlips: [{ id: 'old_slip', updatedAt: '2026-12-01T00:00:00.000Z' }],
    ccvs: [{ id: 'old_ccv', updatedAt: '2026-12-01T00:00:00.000Z' }],
    ccvInvoiceLocks: [{ id: 'old_lock', updatedAt: '2026-12-01T00:00:00.000Z' }],
    ccvNotifications: [{ id: 'old_notif', updatedAt: '2026-12-01T00:00:00.000Z' }],
    salesmen: [],
    warehouseReceipts: [{ id: 'old_wr', updatedAt: '2026-12-01T00:00:00.000Z' }],
    pharmaReturns: [],
    banks: [],
  } as unknown as ErpBackupDataset;

  const snap = {
    ...live,
    devotechMeta: {
      importedAt,
      sourceFiles: ['real_full.sql.gz'],
      applyMode: 'replace' as const,
      replaceAll: true,
      replacedModules: { customers: true, sales: true },
    },
    customers: [{ id: 'devo_cust_1', updatedAt: importedAt }],
    invoices: [{ id: 'devo_inv_1', updatedAt: importedAt }],
    customerTargets: [],
    investments: [],
    salesRepTargets: [],
    bookerOrders: [],
    attendanceLogs: [],
    salarySlips: [],
    ccvs: [],
    ccvInvoiceLocks: [],
    ccvNotifications: [],
    warehouseReceipts: [],
    partyLedgerNotes: [{ id: 'devo_pln_1', updatedAt: importedAt }],
  } as unknown as ErpBackupDataset;

  const out = mergeDatasetWithDevotechSnapshot(live, snap);
  assert.deepEqual(out.customers.map((r) => r.id), ['devo_cust_1']);
  assert.deepEqual(out.invoices.map((r) => r.id), ['devo_inv_1']);
  assert.deepEqual((out.customerTargets || []).map((r) => r.id), ['new_tgt']);
  assert.deepEqual((out.investments || []).length, 0);
  assert.deepEqual((out.salesRepTargets || []).length, 0);
  assert.deepEqual((out.bookerOrders || []).map((r) => r.id), ['new_ord']);
  assert.deepEqual((out.attendanceLogs || []).length, 0);
  assert.deepEqual((out.salarySlips || []).length, 0);
  assert.deepEqual((out.ccvs || []).length, 0);
  assert.deepEqual((out.ccvInvoiceLocks || []).length, 0);
  assert.deepEqual((out.ccvNotifications || []).length, 0);
  assert.deepEqual((out.warehouseReceipts || []).length, 0);
  assert.deepEqual((out.partyLedgerNotes || []).map((r) => r.id), ['devo_pln_1']);
});

