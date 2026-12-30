import assert from 'node:assert/strict';
import test from 'node:test';
import type { CCVDocument, DistributionSale, Invoice, InvoiceItem, PharmaReturn, StockBatch } from '../types/erp';
import { buildCcvItemDistribution, buildItemLedger, buildItemLedgerOptions } from './itemLedgerEngine';

const sampleBatches: StockBatch[] = [
  {
    id: 'b1',
    orgId: 'atlas-hq',
    company: 'LISKO',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    batchCode: '1272',
    expiryDate: '2028-06-30',
    batchPrice: 200,
    closingUnits: 600,
    closingBonus: 2,
    date: '2026-12-01',
    createdBy: 'u1',
  },
  {
    id: 'b2',
    orgId: 'atlas-hq',
    company: 'LISKO',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    batchCode: '1261',
    expiryDate: '2027-11-30',
    batchPrice: 200,
    closingUnits: 390,
    closingBonus: 0,
    date: '2026-11-01',
    createdBy: 'u1',
  },
];

const sampleSales: DistributionSale[] = [
  {
    id: 's1',
    orgId: 'atlas-hq',
    company: 'LISKO',
    custCode: 'C1',
    custName: 'SAIF MED',
    custAdd1: 'KOHAT-1',
    custAdd2: 'KOHAT-1',
    custType: 'Pharmacy',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    price: 200,
    invoiceNo: '42677',
    date: '30/12/2026',
    isoDate: '2026-12-30',
    monthKey: '2026-12',
    batch: '1272',
    tradePrice: 200,
    unit: 7,
    bonus: 1,
    discount: 0,
    netValue: 1400,
    bookerCode: 'B1',
    bookerName: 'Ali',
    createdBy: 'u1',
  },
  {
    id: 's2',
    orgId: 'atlas-hq',
    company: 'LISKO',
    custCode: 'C1',
    custName: 'SAIF MED',
    custAdd1: 'KOHAT-1',
    custAdd2: 'KOHAT-1',
    custType: 'Pharmacy',
    prodCode: 'FORO-B12',
    prodName: 'FORO B12 120ML',
    price: 200,
    invoiceNo: '42677',
    date: '30/12/2026',
    isoDate: '2026-12-30',
    monthKey: '2026-12',
    batch: '1261',
    tradePrice: 200,
    unit: 3,
    bonus: 0,
    discount: 0,
    netValue: 600,
    bookerCode: 'B1',
    bookerName: 'Ali',
    createdBy: 'u1',
  },
];

test('buildItemLedger reconciles opening balance, resolves expiry from stock batches, and shows bonus', () => {
  const options = buildItemLedgerOptions({
    products: [],
    stockBatches: sampleBatches,
    distributionSales: sampleSales,
  });
  assert.equal(options.length, 1);
  assert.equal(options[0].batchCount, 2);

  const ledger = buildItemLedger({
    itemKey: options[0].key,
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    ledgerType: 'normal',
    products: [],
    stockBatches: sampleBatches,
    distributionSales: sampleSales,
  });

  // Live stock = (600 + 2) + 390 = 992
  // Issued = 10, Bonus = 1 => Opening = 992 + 11 = 1003
  assert.equal(ledger.liveStockTotal, 992);
  assert.equal(ledger.openingBalance, 1003);
  assert.equal(ledger.closingBalance, 992);
  assert.equal(ledger.totalIssued, 10);
  assert.equal(ledger.totalBonus, 1);
  assert.equal(ledger.rows.length, 2);

  // Expiry auto-resolved from matching stock batch codes
  assert.equal(ledger.rows[0].batch, '1272');
  assert.equal(ledger.rows[0].expiry, '30/06/2028');
  assert.equal(ledger.rows[0].bonus, 1);
  assert.equal(ledger.rows[0].balance, 995);

  assert.equal(ledger.rows[1].batch, '1261');
  assert.equal(ledger.rows[1].expiry, '30/11/2027');
  assert.equal(ledger.rows[1].bonus, 0);
  assert.equal(ledger.rows[1].balance, 992);
});

test('buildItemLedger deduplicates normal ERP invoices against distribution sales and filters fake ledger', () => {
  const invoices: Invoice[] = [
    {
      id: 'inv-normal',
      orgId: 'atlas-hq',
      invoiceNumber: '42677',
      customerId: 'c1',
      customerName: 'SAIF MED',
      status: 'issued',
      issueDate: '2026-12-30',
      dueDate: '2026-12-30',
      subtotal: 1400,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 1400,
      itemCount: 1,
      accountOn: 'normal',
      createdBy: 'u1',
    },
    {
      id: 'inv-fake',
      orgId: 'atlas-hq',
      invoiceNumber: 'MR-901',
      customerId: 'mr1',
      customerName: 'MedRep Kamran',
      settlementPartyName: 'MedRep Kamran',
      status: 'issued',
      issueDate: '2026-12-30',
      dueDate: '2026-12-30',
      subtotal: 500,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 500,
      itemCount: 1,
      accountOn: 'fake',
      createdBy: 'u1',
    },
  ];
  const invoiceItemsById: Record<string, InvoiceItem[]> = {
    'inv-normal': [
      {
        id: 'li1',
        productId: 'p1',
        sku: 'FORO-B12',
        productName: 'FORO B12 120ML',
        batchExp: '1272 / 30-06-2028',
        quantity: 7,
        bonus: 1,
        unitPrice: 200,
        lineTotal: 1400,
      },
    ],
    'inv-fake': [
      {
        id: 'li2',
        productId: 'p1',
        sku: 'FORO-B12',
        productName: 'FORO B12 120ML',
        batchExp: '1261',
        quantity: 2,
        bonus: 1,
        unitPrice: 200,
        lineTotal: 400,
      },
    ],
  };

  const normalLedger = buildItemLedger({
    itemKey: 'CODE:FORO-B12',
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    ledgerType: 'normal',
    products: [],
    stockBatches: sampleBatches,
    distributionSales: sampleSales,
    invoices,
    invoiceItemsById,
  });
  // Duplicate normal invoice 42677 not double-counted, fake excluded
  assert.equal(normalLedger.rows.length, 2);

  const fakeLedger = buildItemLedger({
    itemKey: 'CODE:FORO-B12',
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    ledgerType: 'fake',
    products: [],
    stockBatches: sampleBatches,
    distributionSales: sampleSales,
    invoices,
    invoiceItemsById,
  });
  assert.equal(fakeLedger.rows.length, 1);
  assert.equal(fakeLedger.rows[0].batch, '1261');
  assert.equal(fakeLedger.rows[0].expiry, '30/11/2027');
  assert.equal(fakeLedger.rows[0].bonus, 1);
});

test('buildItemLedger includes approved sales returns in RECEIVED and supports batch filter', () => {
  const returns: PharmaReturn[] = [
    {
      id: 'r1',
      orgId: 'atlas-hq',
      returnNumber: 'SR-11',
      returnType: 'sales_return',
      returnDate: '2026-12-30',
      company: 'LISKO',
      partyName: 'AL-SHIFA PHARMACY',
      prodCode: 'FORO-B12',
      prodName: 'FORO B12 120ML',
      batchCode: '1272',
      qty: 5,
      rate: 200,
      totalAmount: 1000,
      condition: 'resaleable',
      status: 'approved',
      createdBy: 'u1',
      createdByName: 'Admin',
    },
  ];

  const batchOnly = buildItemLedger({
    itemKey: 'CODE:FORO-B12',
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    ledgerType: 'normal',
    batchFilter: '1272',
    products: [],
    stockBatches: sampleBatches,
    distributionSales: sampleSales,
    pharmaReturns: returns,
  });

  // Live stock batch 1272 = 602, received 5, issued 7 + bonus 1 = 8 => net -3 => opening 605
  assert.equal(batchOnly.liveStockTotal, 602);
  assert.equal(batchOnly.totalReceived, 5);
  assert.equal(batchOnly.totalIssued, 7);
  assert.equal(batchOnly.totalBonus, 1);
  assert.equal(batchOnly.openingBalance, 605);
  assert.equal(batchOnly.closingBalance, 602);
  assert.equal(batchOnly.rows.length, 2);
});

test('buildCcvItemDistribution shows which parties received an item inside CCV 1001 with Expiry & Bonus', () => {
  const ccv: CCVDocument = {
    id: 'ccv-1001',
    orgId: 'atlas-hq',
    ccvNumber: 'CCV-1001',
    year: 2026,
    sequence: 1001,
    ccvDate: '2026-12-30',
    area: 'KOHAT-1',
    salesmanName: 'Ali',
    status: 'Ready',
    isLocked: false,
    invoiceCount: 2,
    totalAmount: 3000,
    totalUnits: 15,
    totalBonus: 2,
    auditTrail: [],
    createdBy: 'u1',
    createdByName: 'Admin',
    invoices: [
      {
        invoiceKey: 'inv1',
        lockId: 'l1',
        source: 'distribution',
        invoiceNo: '42677',
        invoiceDate: '2026-12-30',
        custCode: 'C1',
        custName: 'SAIF MED',
        area: 'KOHAT-1',
        salesmanName: 'Ali',
        amount: 1400,
        items: [
          {
            prodCode: 'FORO-B12',
            prodName: 'FORO B12 120ML',
            company: 'LISKO',
            qty: 7,
            bonus: 1,
            amount: 1400,
            batch: '1272',
          },
        ],
      },
      {
        invoiceKey: 'inv2',
        lockId: 'l2',
        source: 'distribution',
        invoiceNo: '42678',
        invoiceDate: '2026-12-30',
        custCode: 'C2',
        custName: 'AL-SHIFA PHARMACY',
        area: 'KOHAT-1',
        salesmanName: 'Ali',
        amount: 1600,
        items: [
          {
            prodCode: 'FORO-B12',
            prodName: 'FORO B12 120ML',
            company: 'LISKO',
            qty: 8,
            bonus: 1,
            amount: 1600,
            batch: '1261',
          },
        ],
      },
    ],
  };

  const res = buildCcvItemDistribution({
    ccv,
    itemKey: 'CODE:FORO-B12',
    stockBatches: sampleBatches,
  });

  assert.equal(res.totalParties, 2);
  assert.equal(res.totalInvoices, 2);
  assert.equal(res.totalIssued, 15);
  assert.equal(res.totalBonus, 2);
  assert.equal(res.totalUnits, 17);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].expiry, '30/11/2027');
  assert.equal(res.rows[1].expiry, '30/06/2028');
  assert.equal(res.partySummaries[0].party, 'AL-SHIFA PHARMACY, KOHAT-1');
  assert.equal(res.partySummaries[1].party, 'SAIF MED, KOHAT-1');

  // Also check CCV# tagging in full Item Ledger
  const full = buildItemLedger({
    itemKey: 'CODE:FORO-B12',
    fromDate: '2026-12-30',
    toDate: '2026-12-30',
    ledgerType: 'normal',
    products: [],
    stockBatches: sampleBatches,
    distributionSales: sampleSales,
    ccvs: [ccv],
  });
  assert.equal(full.rows[0].ccvNumber, 'CCV-1001');
  assert.equal(full.rows[0].ccvId, 'ccv-1001');
});
