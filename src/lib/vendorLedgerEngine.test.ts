import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVendorLedger } from './vendorLedgerEngine.ts';

test('vendor ledger computes opening balance, running balance, and vendor summary accurately', () => {
  const vendors = [
    { id: 'v1', company: 'Lisko Pharma', name: 'Ali' },
    { id: 'v2', company: 'MedCorp Labs', name: 'Sara' },
  ];
  const purchaseOrders = [
    {
      id: 'po1',
      vendorId: 'v1',
      vendorName: 'Lisko Pharma',
      poNumber: 'PO-4001',
      grnNumber: 'GRN-2026-0001',
      companyInvoiceNo: 'LK-101',
      orderDate: '2026-11-10',
      status: 'received',
      salesTaxAmount: 1800,
      wht236gAmount: 11.8,
      totalAmount: 11811.8,
    },
    {
      id: 'po2',
      vendorId: 'v1',
      vendorName: 'Lisko Pharma',
      poNumber: 'PO-4002',
      grnNumber: 'GRN-2026-0002',
      companyInvoiceNo: 'LK-102',
      orderDate: '2026-12-05',
      status: 'received',
      salesTaxAmount: 900,
      wht236gAmount: 5.9,
      totalAmount: 5905.9,
      cartonAdjustmentTotal: -1,
    },
    {
      id: 'po3',
      vendorId: 'v1',
      vendorName: 'Lisko Pharma',
      poNumber: 'PO-4003',
      orderDate: '2026-12-07',
      status: 'cancelled',
      totalAmount: 9999,
    },
  ];
  const cashBookEntries = [
    {
      id: 'cb_1',
      entryDate: '2026-11-20',
      type: 'out' as const,
      category: 'Supplier Payment',
      partyName: 'Lisko Pharma',
      amount: 5000,
      notes: 'Cheque #101',
    },
    {
      id: 'cb_2',
      entryDate: '2026-12-10',
      type: 'out' as const,
      category: 'Supplier Payment',
      partyName: 'lisko pharma',
      originalPartyId: 'v1',
      amount: 4000,
      notes: 'Bank transfer',
    },
    {
      id: 'cb_3',
      entryDate: '2026-12-11',
      type: 'out' as const,
      category: 'Operating Expense',
      partyName: 'Lisko Pharma',
      amount: 700,
    },
  ];

  const ledger = buildVendorLedger({
    vendors,
    purchaseOrders,
    cashBookEntries,
    vendorId: 'v1',
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  });

  // Opening = Nov purchase (11811.8) - Nov payment (5000) = 6811.8
  assert.equal(ledger.openingBalance, 6811.8);
  assert.equal(ledger.rows.length, 2);
  assert.equal(ledger.rows[0].refNo, 'GRN-2026-0002');
  assert.equal(ledger.rows[0].runningBalance, 12717.7);
  assert.equal(ledger.rows[1].type, 'payment');
  assert.equal(ledger.rows[1].runningBalance, 8717.7);
  assert.equal(ledger.totalPurchases, 5905.9);
  assert.equal(ledger.totalPayments, 4000);
  assert.equal(ledger.totalSalesTax, 900);
  assert.equal(ledger.totalWht236g, 5.9);
  assert.equal(ledger.closingBalance, 8717.7);
  assert.equal(ledger.vendorSummaries.length, 1);
  assert.equal(ledger.vendorSummaries[0].closingBalance, 8717.7);
});

test('receivedOnly excludes pending_approval and draft POs', () => {
  const res = buildVendorLedger({
    vendors: [{ id: 'v1', company: 'Alpha Pharma' }],
    purchaseOrders: [
      {
        id: 'p1',
        vendorId: 'v1',
        vendorName: 'Alpha Pharma',
        poNumber: 'PO-1',
        orderDate: '2026-12-01',
        status: 'pending_approval',
        totalAmount: 1000,
      },
      {
        id: 'p2',
        vendorId: 'v1',
        vendorName: 'Alpha Pharma',
        poNumber: 'PO-2',
        orderDate: '2026-12-02',
        status: 'received',
        totalAmount: 2500,
      },
    ],
    cashBookEntries: [],
    receivedOnly: true,
  });

  assert.equal(res.rows.length, 1);
  assert.equal(res.totalPurchases, 2500);
  assert.equal(res.closingBalance, 2500);
});
