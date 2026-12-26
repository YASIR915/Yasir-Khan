import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateCcvReportGroup,
  assertNoDuplicateLockedInvoices,
  buildCcvInvoicePool,
  buildConsolidatedStockSummary,
  filterEligibleCcvInvoices,
  formatCcvCopyBadge,
  formatCcvNumber,
  formatCcvTimestamp,
  getCcvPrintStats,
  makeCcvItemCheckKey,
  makeCcvLockDocId,
  parseCcvChecklistFromAudit,
  resolveAvailabilityClosedCcv,
  resolveInvoiceClosedCcv,
  checkBillSummaryDeleteProtection,
  serializeCcvChecklistState,
  splitBatchAndExpiry,
  summarizeCcvChecklist,
  validateCcvTransition,
} from './ccvEngine';
import {
  CCVAuditEntry,
  CCVDocument,
  CCVInvoiceLock,
  CCVInvoiceRef,
  DistributionSale,
  ORG_ID,
  Product,
  StockBatch,
} from '../types/erp';

function makeDistSale(overrides: Partial<DistributionSale>): DistributionSale {
  return {
    id: 'sale_1',
    orgId: ORG_ID,
    company: 'LISKO',
    custCode: 'C001',
    custName: 'Al-Shifa Pharmacy',
    custAdd1: 'Kohat',
    custAdd2: 'Main Bazar',
    custType: 'Retailer',
    prodCode: 'P001',
    prodName: 'Zincovit Syrup',
    price: 100,
    invoiceNo: '1001',
    date: '2026-04-10',
    isoDate: '2026-04-10',
    monthKey: '2026-04',
    batch: 'B1',
    tradePrice: 85,
    unit: 10,
    bonus: 1,
    discount: 0,
    netValue: 850,
    bookerCode: 'MR01',
    bookerName: 'Ali',
    createdBy: 'u1',
    ...overrides,
  };
}

test('formatCcvNumber generates CCV-YYYY-00001 format safely', () => {
  assert.equal(formatCcvNumber(2026, 1), 'CCV-2026-00001');
  assert.equal(formatCcvNumber(2026, 42), 'CCV-2026-00042');
  assert.equal(formatCcvNumber(2026, 12345), 'CCV-2026-12345');
});

test('makeCcvLockDocId produces deterministic Firestore-safe IDs', () => {
  const id1 = makeCcvLockDocId('dist:INV-1001__C001');
  const id2 = makeCcvLockDocId('dist:inv-1001__c001');
  assert.equal(id1, id2);
  assert.match(id1, /^[a-zA-Z0-9_-]{1,120}$/);
});

test('Duplicate invoice rule: active CCV excludes invoice from eligible list & rejects duplicate lock', () => {
  const sales: DistributionSale[] = [
    makeDistSale({ id: 's1', invoiceNo: '1001', prodName: 'Zestril', unit: 5, netValue: 500 }),
    makeDistSale({ id: 's2', invoiceNo: '1002', prodName: 'Augmentin', unit: 8, netValue: 800 }),
  ];

  const poolBefore = buildCcvInvoicePool({ distributionSales: sales });
  assert.equal(poolBefore.eligibleInvoices.length, 2);

  const lock1001: CCVInvoiceLock = {
    id: poolBefore.eligibleInvoices[0].lockId,
    orgId: ORG_ID,
    invoiceKey: poolBefore.eligibleInvoices.find((i) => i.invoiceNo === '1001')!.invoiceKey,
    invoiceNo: '1001',
    source: 'distribution',
    ccvId: 'ccv_1',
    ccvNumber: 'CCV-2026-00001',
    ccvStatus: 'Generated',
    lockedByUid: 'u1',
    lockedAt: '2026-04-10T10:00:00Z',
  };

  const poolAfter = buildCcvInvoicePool({
    distributionSales: sales,
    activeLocks: [lock1001],
  });

  assert.equal(poolAfter.eligibleInvoices.length, 1);
  assert.equal(poolAfter.eligibleInvoices[0].invoiceNo, '1002');

  const inv1001Ref = poolBefore.allInvoices.find((i) => i.invoiceNo === '1001')!;
  assert.throws(
    () => assertNoDuplicateLockedInvoices([inv1001Ref], [lock1001], []),
    /already locked in active CCV CCV-2026-00001/
  );
});

test('Two users saving at the same time with overlapping invoice fails deterministically', () => {
  const invRef: CCVInvoiceRef = {
    invoiceKey: 'dist:1005__C009',
    lockId: makeCcvLockDocId('dist:1005__C009'),
    source: 'distribution',
    invoiceNo: '1005',
    invoiceDate: '2026-04-10',
    custCode: 'C009',
    custName: 'City Medicos',
    area: 'Kohat',
    salesmanName: 'Ali',
    amount: 1200,
    items: [{ prodCode: 'P1', prodName: 'Calpol', company: 'LISKO', qty: 12, bonus: 0, amount: 1200 }],
  };

  const simulatedLockTable: CCVInvoiceLock[] = [];

  // User A claims invoice 1005 first
  assertNoDuplicateLockedInvoices([invRef], simulatedLockTable, []);
  simulatedLockTable.push({
    id: invRef.lockId,
    orgId: ORG_ID,
    invoiceKey: invRef.invoiceKey,
    invoiceNo: invRef.invoiceNo,
    source: 'distribution',
    ccvId: 'ccv_user_a',
    ccvNumber: 'CCV-2026-00001',
    ccvStatus: 'Generated',
    lockedByUid: 'user_a',
    lockedAt: '2026-04-10T10:00:00Z',
  });

  // User B concurrently attempts to save CCV with invoice 1005
  assert.throws(
    () => assertNoDuplicateLockedInvoices([invRef], simulatedLockTable, []),
    /CCV-2026-00001/
  );
});

test('Cancel releases invoice lock so invoice becomes unassigned and assignable to a new CCV', () => {
  const sales = [makeDistSale({ id: 's1', invoiceNo: '2001', custCode: 'C1', custName: 'Khyber Med' })];
  const initialPool = buildCcvInvoicePool({ distributionSales: sales });
  const inv2001 = initialPool.eligibleInvoices[0];

  const cancelledCcv: CCVDocument = {
    id: 'ccv_old',
    orgId: ORG_ID,
    ccvNumber: 'CCV-2026-00001',
    year: 2026,
    sequence: 1,
    ccvDate: '2026-04-10',
    area: 'Kohat',
    salesmanName: 'Ali',
    status: 'Cancelled',
    isLocked: false,
    invoices: [inv2001],
    invoiceCount: 1,
    totalAmount: inv2001.amount,
    totalUnits: 10,
    totalBonus: 1,
    auditTrail: [],
    createdBy: 'u1',
    createdByName: 'Admin',
  };

  // Locks are deleted upon cancellation
  const poolAfterCancel = buildCcvInvoicePool({
    distributionSales: sales,
    activeLocks: [],
    ccvs: [cancelledCcv],
  });

  assert.equal(poolAfterCancel.eligibleInvoices.length, 1);
  assert.equal(poolAfterCancel.eligibleInvoices[0].invoiceNo, '2001');
  assert.doesNotThrow(() => assertNoDuplicateLockedInvoices([inv2001], [], [cancelledCcv]));
});

test('Handover locks CCV against edits/cancel; Reopen requires ccv_reopen permission and mandatory reason', () => {
  const handedOverCcv: Pick<CCVDocument, 'ccvNumber' | 'status' | 'isLocked'> = {
    ccvNumber: 'CCV-2026-00005',
    status: 'Handed Over',
    isLocked: true,
  };

  assert.throws(
    () =>
      validateCcvTransition({
        ccv: handedOverCcv,
        operation: 'edit',
        actorRole: 'admin',
      }),
    /Handed Over and locked/
  );

  // Manager without ccv_reopen cannot reopen
  assert.throws(
    () =>
      validateCcvTransition({
        ccv: handedOverCcv,
        operation: 'reopen',
        actorRole: 'manager',
        ccvPermissions: ['ccv_create', 'ccv_edit', 'ccv_handover'],
        reason: 'Wrong item packed',
      }),
    /Permission denied/
  );

  // Admin without reason cannot reopen
  assert.throws(
    () =>
      validateCcvTransition({
        ccv: handedOverCcv,
        operation: 'reopen',
        actorRole: 'admin',
        reason: '  ',
      }),
    /mandatory reason/
  );

  // Admin (or authorized manager) with mandatory reason succeeds
  assert.doesNotThrow(() =>
    validateCcvTransition({
      ccv: handedOverCcv,
      operation: 'reopen',
      actorRole: 'admin',
      reason: '1 carton returned damaged by salesman',
    })
  );
});

test('Consolidated Stock Summary groups items separately by COMPANY (LISKO then STERIES) sorted A-Z inside each company', () => {
  const sales: DistributionSale[] = [
    makeDistSale({
      id: '1',
      invoiceNo: '101',
      company: 'STERIES',
      prodCode: 'ST-2',
      prodName: 'Zeclear Drops',
      unit: 5,
      bonus: 1,
      netValue: 500,
    }),
    makeDistSale({
      id: '2',
      invoiceNo: '101',
      company: 'LISKO',
      prodCode: 'LK-2',
      prodName: 'Liskoclav 625',
      unit: 10,
      bonus: 0,
      netValue: 1000,
    }),
    makeDistSale({
      id: '3',
      invoiceNo: '102',
      company: 'LISKO',
      prodCode: 'LK-1',
      prodName: 'Amoxil 250',
      unit: 12,
      bonus: 2,
      netValue: 1200,
    }),
    makeDistSale({
      id: '4',
      invoiceNo: '102',
      company: 'LISKO',
      prodCode: 'LK-2',
      prodName: 'Liskoclav 625',
      unit: 4,
      bonus: 1,
      netValue: 400,
    }),
    makeDistSale({
      id: '5',
      invoiceNo: '102',
      company: 'STERIES',
      prodCode: 'ST-1',
      prodName: 'Acepan Syrup',
      unit: 6,
      bonus: 0,
      netValue: 600,
    }),
  ];

  const pool = buildCcvInvoicePool({ distributionSales: sales });
  const summary = buildConsolidatedStockSummary(pool.eligibleInvoices, ['LISKO', 'STERIES']);

  assert.equal(summary.companies.length, 2);
  // First company heading: LISKO
  assert.equal(summary.companies[0].company, 'LISKO');
  assert.deepEqual(
    summary.companies[0].items.map((i) => i.prodName),
    ['Amoxil 250', 'Liskoclav 625']
  );
  // Liskoclav aggregated across invoice 101 (10+0) and 102 (4+1)
  assert.equal(summary.companies[0].items[1].totalQty, 14);
  assert.equal(summary.companies[0].items[1].totalBonus, 1);
  assert.equal(summary.companies[0].items[1].breakup.length, 2);

  // Second company heading: STERIES
  assert.equal(summary.companies[1].company, 'STERIES');
  assert.deepEqual(
    summary.companies[1].items.map((i) => i.prodName),
    ['Acepan Syrup', 'Zeclear Drops']
  );

  // Bottom invoice list & grand total
  assert.equal(summary.invoiceList.length, 2);
  assert.equal(summary.grandTotalAmount, 3700);
});

test('Combinable filters + Receiver-wise report aggregation work accurately', () => {
  const sales: DistributionSale[] = [
    makeDistSale({ id: '1', invoiceNo: '501', custAdd1: 'Kohat', bookerName: 'Ali', isoDate: '2026-04-05' }),
    makeDistSale({ id: '2', invoiceNo: '502', custAdd1: 'Hangu', bookerName: 'Bilal', isoDate: '2026-04-06' }),
    makeDistSale({ id: '3', invoiceNo: '503', custAdd1: 'Kohat', bookerName: 'Ali', isoDate: '2026-04-09' }),
  ];
  const pool = buildCcvInvoicePool({ distributionSales: sales });
  const filtered = filterEligibleCcvInvoices(pool.eligibleInvoices, {
    salesman: 'Ali',
    area: 'Kohat',
    dateFrom: '2026-04-06',
    dateTo: '2026-04-10',
    invoiceRangeFrom: '502',
    invoiceRangeTo: '510',
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].invoiceNo, '503');

  const ccvs: CCVDocument[] = [
    {
      id: 'c1',
      orgId: ORG_ID,
      ccvNumber: 'CCV-2026-00001',
      year: 2026,
      sequence: 1,
      ccvDate: '2026-04-08',
      area: 'Kohat',
      salesmanName: 'Ali',
      status: 'Handed Over',
      isLocked: true,
      invoices: [],
      invoiceCount: 2,
      totalAmount: 15000,
      totalUnits: 100,
      totalBonus: 5,
      handover: {
        receiverName: 'Ali (Salesman)',
        receiverType: 'salesman',
        handoverAt: '2026-04-08T15:00:00Z',
        handedOverByUid: 'u1',
        handedOverByName: 'Warehouse Keeper',
      },
      auditTrail: [],
      createdBy: 'u1',
      createdByName: 'Admin',
    },
  ];

  const receiverRows = aggregateCcvReportGroup(ccvs, 'receiver');
  assert.equal(receiverRows.length, 1);
  assert.equal(receiverRows[0].groupKey, 'Ali (Salesman)');
  assert.equal(receiverRows[0].totalAmount, 15000);
});

test('resolveInvoiceClosedCcv shows Unposted until closed in a CCV and ignores orphan legacy ccv values', () => {
  const baseInvRef: CCVInvoiceRef = {
    invoiceKey: 'inv:i1',
    lockId: makeCcvLockDocId('inv:i1'),
    source: 'manual_invoice',
    invoiceId: 'i1',
    invoiceNo: 'INV-2026-0001',
    invoiceDate: '2026-12-20',
    custCode: 'C1',
    custName: 'Al-Shifa',
    area: 'Kohat',
    salesmanName: 'Ali',
    amount: 5000,
    items: [],
  };

  // No CCV and legacy hardcoded 23785 -> Unposted
  const legacyOnly = resolveInvoiceClosedCcv(
    { id: 'i1', invoiceNumber: 'INV-2026-0001', ccv: '23785' },
    [],
    []
  );
  assert.equal(legacyOnly.isClosed, false);
  assert.equal(legacyOnly.label, 'Unposted');

  // Draft CCV -> still Unposted, with pendingCcvNumber metadata
  const draftCcv: CCVDocument = {
    id: 'ccv_draft',
    orgId: ORG_ID,
    ccvNumber: 'CCV-2026-00010',
    year: 2026,
    sequence: 10,
    ccvDate: '2026-12-20',
    area: 'Kohat',
    salesmanName: 'Ali',
    status: 'Draft',
    isLocked: false,
    invoices: [baseInvRef],
    invoiceCount: 1,
    totalAmount: 5000,
    totalUnits: 10,
    totalBonus: 0,
    auditTrail: [],
    createdBy: 'u1',
    createdByName: 'Admin',
  };
  const inDraft = resolveInvoiceClosedCcv(
    { id: 'i1', invoiceNumber: 'INV-2026-0001', ccv: '' },
    [draftCcv],
    []
  );
  assert.equal(inDraft.isClosed, false);
  assert.equal(inDraft.isAssigned, false);
  assert.equal(inDraft.label, 'Unposted');
  assert.equal(inDraft.pendingCcvNumber, 'CCV-2026-00010');

  // Finalized active CCV (Generated / Ready) -> shows CCV-2026-00010 (isAssigned: true, isClosed: false)
  const readyCcv: CCVDocument = { ...draftCcv, status: 'Ready', isLocked: false };
  const inReady = resolveInvoiceClosedCcv(
    { id: 'i1', invoiceNumber: '#inv-2026-0001', ccv: '' },
    [readyCcv],
    []
  );
  assert.equal(inReady.isClosed, false);
  assert.equal(inReady.isAssigned, true);
  assert.equal(inReady.ccvNumber, 'CCV-2026-00010');
  assert.equal(inReady.label, 'CCV-2026-00010');

  // Closed CCV (Handed Over / locked) -> displays CCV-2026-00010 (isClosed: true)
  const closedCcv: CCVDocument = { ...draftCcv, status: 'Handed Over', isLocked: true };
  const inClosed = resolveInvoiceClosedCcv(
    { id: 'i1', invoiceNumber: 'INV-2026-0001', ccv: '' },
    [closedCcv],
    []
  );
  assert.equal(inClosed.isClosed, true);
  assert.equal(inClosed.isAssigned, true);
  assert.equal(inClosed.ccvNumber, 'CCV-2026-00010');
  assert.equal(inClosed.label, 'CCV-2026-00010');

  // Real invoice.ccv fallback pointing to closed CCV (even if ref differs) -> displays CCV-2026-00010
  const byFallback = resolveInvoiceClosedCcv(
    { id: 'other', invoiceNumber: 'OTHER-1', ccv: 'CCV-2026-00010' },
    [{ ...closedCcv, invoices: [] }],
    []
  );
  assert.equal(byFallback.isClosed, true);
  assert.equal(byFallback.label, 'CCV-2026-00010');

  // Cancelled CCV -> Unposted again
  const cancelledCcv: CCVDocument = { ...draftCcv, status: 'Cancelled', isLocked: false };
  const inCancelled = resolveInvoiceClosedCcv(
    { id: 'i1', invoiceNumber: 'INV-2026-0001', ccv: 'CCV-2026-00010' },
    [cancelledCcv],
    []
  );
  assert.equal(inCancelled.isClosed, false);
  assert.equal(inCancelled.isAssigned, false);
  assert.equal(inCancelled.label, 'Unposted');
});

test('CCV splits batch & expiry, separates distinct batches, and pulls live remaining stock at print time', () => {
  assert.deepEqual(splitBatchAndExpiry('B-104 / 12-2027'), { batch: 'B-104', expiry: '12-2027' });
  assert.deepEqual(splitBatchAndExpiry('LOT9 (Exp: 2028-03)'), { batch: 'LOT9', expiry: '2028-03' });
  assert.deepEqual(splitBatchAndExpiry('X1', '05-2029'), { batch: 'X1', expiry: '05-2029' });

  const invoices: CCVInvoiceRef[] = [
    {
      invoiceKey: 'inv:1',
      lockId: 'l1',
      source: 'manual_invoice',
      invoiceNo: 'INV-1',
      invoiceDate: '2026-12-24',
      custCode: 'C1',
      custName: 'City Pharmacy',
      area: 'Kohat',
      salesmanName: 'Ali',
      amount: 3000,
      items: [
        { prodCode: 'P-1', prodName: 'Amoxil 250', company: 'LISKO', qty: 10, bonus: 1, amount: 1100, batch: 'B-101 / 08-2027' },
        { prodCode: 'P-1', prodName: 'Amoxil 250', company: 'LISKO', qty: 5, bonus: 0, amount: 500, batch: 'B-202' },
        { prodCode: 'P-2', prodName: 'NoBatch Item', company: 'LISKO', qty: 4, bonus: 0, amount: 400 },
      ],
    },
  ];

  const batchesAtPrintTime: StockBatch[] = [
    {
      id: 'sb1',
      orgId: ORG_ID,
      prodCode: 'P-1',
      prodName: 'Amoxil 250',
      batchCode: 'B-101',
      expiryDate: '08-2027',
      batchPrice: 100,
      closingUnits: 42,
      closingBonus: 0,
      date: '2026-12-24',
      createdBy: 'u1',
    },
    {
      id: 'sb2',
      orgId: ORG_ID,
      prodCode: 'P-1',
      prodName: 'Amoxil 250',
      batchCode: 'B-202',
      expiryDate: '11-2028',
      batchPrice: 100,
      closingUnits: 19,
      closingBonus: 0,
      date: '2026-12-24',
      createdBy: 'u1',
    },
  ];
  const products: Product[] = [
    {
      id: 'p2',
      orgId: ORG_ID,
      sku: 'P-2',
      name: 'NoBatch Item',
      category: 'LISKO',
      unit: 'pack',
      costPrice: 80,
      unitPrice: 100,
      stockQty: 7,
      reorderLevel: 5,
      status: 'active',
      createdBy: 'u1',
    },
  ];

  const summary = buildConsolidatedStockSummary(invoices, ['LISKO'], {
    stockBatches: batchesAtPrintTime,
    products,
  });
  const rows = summary.companies[0].items;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].batch, 'B-101');
  assert.equal(rows[0].expiry, '08-2027');
  assert.equal(rows[0].remainingStock, 42);
  assert.equal(rows[0].totalUnits, 11);
  assert.equal(rows[0].totalAmount, 1100);

  assert.equal(rows[1].batch, 'B-202');
  assert.equal(rows[1].expiry, '11-2028');
  assert.equal(rows[1].remainingStock, 19);

  // Missing batch & expiry detected and counted, live fallback stock still shown
  assert.equal(rows[2].prodCode, 'P-2');
  assert.equal(rows[2].remainingStock, 7);
  assert.equal(summary.missingBatchCount, 1);

  // When stock updates before re-printing, summary immediately reflects new live stock
  const updatedBatches = [{ ...batchesAtPrintTime[0], closingUnits: 25 }, batchesAtPrintTime[1]];
  const reprinted = buildConsolidatedStockSummary(invoices, ['LISKO'], {
    stockBatches: updatedBatches,
    products,
  });
  assert.equal(reprinted.companies[0].items[0].remainingStock, 25);

  // Compact timestamp formatting
  assert.ok(formatCcvTimestamp('2026-12-24T06:55:00Z').includes('24-Dec-26'));
  assert.equal(formatCcvTimestamp(null), '—');
});

test('Reprint watermark stats track ORIGINAL vs COPY #N and merge local fallback counts', () => {
  assert.equal(formatCcvCopyBadge(1), 'ORIGINAL');
  assert.equal(formatCcvCopyBadge(2), 'COPY #2');
  assert.equal(formatCcvCopyBadge(4), 'COPY #4');

  const initial = getCcvPrintStats([]);
  assert.equal(initial.printCount, 0);
  assert.equal(initial.nextCopyNumber, 1);
  assert.equal(initial.isReprint, false);

  const audit: CCVAuditEntry[] = [
    {
      id: 'a1',
      action: 'create',
      actorUid: 'u1',
      actorName: 'Admin',
      actorRole: 'admin',
      at: '2026-12-24T08:00:00Z',
      details: 'Created',
    },
    {
      id: 'a2',
      action: 'print',
      actorUid: 'u1',
      actorName: 'Admin',
      actorRole: 'admin',
      at: '2026-12-24T08:10:00Z',
      details: 'ORIGINAL (Sheet Print)',
    },
  ];
  const afterFirst = getCcvPrintStats(audit);
  assert.equal(afterFirst.printCount, 1);
  assert.equal(afterFirst.nextCopyNumber, 2);
  assert.equal(afterFirst.isReprint, true);
  assert.equal(afterFirst.lastPrintedBy, 'Admin');

  const withLocal = getCcvPrintStats(audit, {
    count: 3,
    lastPrintedAt: '2026-12-24T09:00:00Z',
    lastPrintedBy: 'Store Keeper',
  });
  assert.equal(withLocal.printCount, 3);
  assert.equal(withLocal.nextCopyNumber, 4);
  assert.equal(withLocal.lastPrintedBy, 'Store Keeper');
});

test('Pick/Pack checklist serializes, replays from auditTrail, and computes verification progress', () => {
  const k1 = makeCcvItemCheckKey('LISKO', 'P-1', 'Amoxil 250', 'B-101');
  const k2 = makeCcvItemCheckKey('LISKO', 'P-2', 'Calpol', 'B-202');

  const firstDetails = serializeCcvChecklistState({
    checkedKeys: [k1],
    stages: {
      picked: { done: true, byName: 'Usman', at: '2026-12-24T08:15:00Z' },
    },
  });
  const secondDetails = serializeCcvChecklistState({
    checkedKeys: [k1, k2],
    stages: {
      picked: { done: true, byName: 'Usman', at: '2026-12-24T08:15:00Z' },
      checked: { done: true, byName: 'Bilal', at: '2026-12-24T08:25:00Z' },
    },
  });

  const audit: CCVAuditEntry[] = [
    {
      id: 'c1',
      action: 'checklist',
      actorUid: 'u2',
      actorName: 'Usman',
      actorRole: 'manager',
      at: '2026-12-24T08:15:00Z',
      details: firstDetails,
    },
    {
      id: 'c2',
      action: 'checklist',
      actorUid: 'u3',
      actorName: 'Bilal',
      actorRole: 'manager',
      at: '2026-12-24T08:25:00Z',
      details: secondDetails,
    },
  ];

  const replayed = parseCcvChecklistFromAudit(audit);
  assert.deepEqual(replayed.checkedKeys, [k1, k2]);
  assert.equal(replayed.stages.picked?.byName, 'Usman');
  assert.equal(replayed.stages.checked?.byName, 'Bilal');
  assert.equal(replayed.stages.packed, undefined);

  const invoices: CCVInvoiceRef[] = [
    {
      invoiceKey: 'inv:1',
      lockId: 'l1',
      source: 'manual_invoice',
      invoiceNo: 'INV-1',
      invoiceDate: '2026-12-24',
      custCode: 'C1',
      custName: 'City Pharmacy',
      area: 'Kohat',
      salesmanName: 'Ali',
      amount: 1000,
      items: [
        { prodCode: 'P-1', prodName: 'Amoxil 250', company: 'LISKO', qty: 5, bonus: 0, amount: 500, batch: 'B-101 / 08-2027' },
        { prodCode: 'P-2', prodName: 'Calpol', company: 'LISKO', qty: 5, bonus: 0, amount: 500, batch: 'B-202 / 09-2027' },
      ],
    },
  ];
  const summary = buildConsolidatedStockSummary(invoices, ['LISKO']);
  const partialProgress = summarizeCcvChecklist(summary, { checkedKeys: [k1], stages: replayed.stages });
  assert.equal(partialProgress.totalItems, 2);
  assert.equal(partialProgress.checkedItems, 1);
  assert.equal(partialProgress.remainingItems, 1);
  assert.equal(partialProgress.percent, 50);
  assert.equal(partialProgress.isFullyVerified, false);
  assert.equal(partialProgress.stagesDoneCount, 2);

  const fullProgress = summarizeCcvChecklist(summary, replayed);
  assert.equal(fullProgress.isFullyVerified, true);
  assert.equal(fullProgress.percent, 100);

  // Newer local fallback overrides older audit entry (for locked/offline CCVs)
  const localNewer = parseCcvChecklistFromAudit(audit, {
    checkedKeys: [k1],
    stages: { packed: { done: true, byName: 'Offline Store', at: '2026-12-24T09:30:00Z' } },
    updatedAt: '2026-12-24T09:30:00Z',
    updatedByName: 'Offline Store',
  });
  assert.equal(localNewer.stages.packed?.byName, 'Offline Store');
});

test('checkBillSummaryDeleteProtection blocks deleting bills in Draft, Active, or Closed CCV summaries and allows Unposted', () => {
  const closed = checkBillSummaryDeleteProtection(
    { isClosed: true, isAssigned: true, ccvNumber: 'CCV-2026-00010', ccvStatus: 'Handed Over', label: 'CCV-2026-00010' },
    'Invoice #INV-1'
  );
  assert.equal(closed.allowed, false);
  assert.ok(closed.reason?.includes('CCV-2026-00010'));

  const assigned = checkBillSummaryDeleteProtection(
    { isClosed: false, isAssigned: true, ccvNumber: 'CCV-2026-00011', ccvStatus: 'Ready', label: 'CCV-2026-00011' },
    'Invoice #INV-2'
  );
  assert.equal(assigned.allowed, false);
  assert.ok(assigned.reason?.includes('CCV-2026-00011'));

  const draft = checkBillSummaryDeleteProtection(
    { isClosed: false, isAssigned: false, ccvNumber: '', label: 'Unposted', pendingCcvNumber: 'CCV-2026-00012' },
    'Invoice #INV-3'
  );
  assert.equal(draft.allowed, false);
  assert.ok(draft.reason?.includes('CCV-2026-00012'));

  const unposted = checkBillSummaryDeleteProtection(
    { isClosed: false, isAssigned: false, ccvNumber: '', label: 'Unposted' },
    'Invoice #INV-4'
  );
  assert.equal(unposted.allowed, true);

  // Availability slip closed in CCV
  const availMeta = resolveAvailabilityClosedCcv(
    { id: 'av1', availNumber: 'AVAIL-1', ccv: 'CCV-2026-00015' },
    [
      {
        id: 'ccv15',
        orgId: ORG_ID,
        ccvNumber: 'CCV-2026-00015',
        year: 2026,
        sequence: 15,
        ccvDate: '2026-12-26',
        area: 'Kohat',
        salesmanName: 'Ali',
        status: 'Handed Over',
        isLocked: true,
        invoices: [
          {
            invoiceKey: 'avail:av1',
            lockId: 'lock_avail_av1',
            source: 'availability',
            invoiceId: 'av1',
            invoiceNo: 'AVAIL-1',
            invoiceDate: '2026-12-26',
            custCode: 'C1',
            custName: 'Test Pharmacy',
            area: 'Kohat',
            salesmanName: 'Ali',
            amount: 1000,
            items: [],
          },
        ],
        invoiceCount: 1,
        totalAmount: 1000,
        totalUnits: 1,
        totalBonus: 0,
        auditTrail: [],
        createdBy: 'u1',
        createdByName: 'Admin',
      },
    ],
    []
  );
  assert.equal(availMeta.isClosed, true);
  assert.equal(checkBillSummaryDeleteProtection(availMeta, 'AVAIL-1').allowed, false);
});



