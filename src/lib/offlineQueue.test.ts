import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOutboxOverlayToDataset, OfflineOutboxAction } from './offlineQueue';
import type { ErpBackupDataset } from './backupService';
import { ORG_ID } from '../types/erp';

function createBaseDataset(): ErpBackupDataset {
  return {
    settings: {
      orgId: ORG_ID,
      erpName: 'AL-HARRAM MANAGEMENT SYSTEM',
      companyName: 'AL-HARRAM ENTERPRISES, KOHAT.',
      currency: 'PKR',
      defaultTaxRate: 0,
      invoicePrefix: 'INV',
      poPrefix: 'PO',
      principalCompanies: ['LISKO', 'STERIES', 'UNIHEB'],
      ccvLabel: 'CCV',
      updatedBy: 'admin_1',
    },
    customers: [
      {
        id: 'cust_1',
        orgId: ORG_ID,
        custCode: 'C001',
        name: 'Ali Medical',
        company: 'Ali Medical Store',
        email: 'ali@medical.local',
        creditLimit: 500000,
        balance: 0,
        status: 'active',
        createdBy: 'admin_1',
      },
    ],
    vendors: [
      {
        id: 'vend_1',
        orgId: ORG_ID,
        name: 'Lisko Pharma',
        company: 'LISKO PHARMA',
        email: 'lisko@vendor.local',
        category: 'Pharma',
        paymentTerms: 'Net 30',
        balance: 0,
        status: 'active',
        createdBy: 'admin_1',
      },
    ],
    products: [
      {
        id: 'prod_1',
        orgId: ORG_ID,
        sku: 'LSK-001',
        name: 'Panadol Syrup',
        category: 'LISKO',
        unit: 'pack',
        costPrice: 100,
        unitPrice: 120,
        mrp: 150,
        stockQty: 50,
        reorderLevel: 10,
        status: 'active',
        createdBy: 'admin_1',
      },
    ],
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
    salarySlips: [],
    ccvs: [],
    ccvInvoiceLocks: [],
    ccvNotifications: [],
  };
}

test('offline invoice overlay adds invoice, prevents duplicate IDs, and logs paid Cash Book receipt', () => {
  const base = createBaseDataset();
  const queue: OfflineOutboxAction[] = [
    {
      id: 'q1',
      dedupeKey: 'inv_off_1',
      kind: 'create_invoice',
      createdAt: '2026-12-18T10:00:00.000Z',
      payload: {
        clientDocId: 'inv_off_1',
        invoiceNumber: 'INV-9001',
        customerId: 'cust_1',
        customerName: 'Ali Medical Store',
        partyCode: 'C001',
        salesmanName: 'Imran',
        status: 'paid',
        issueDate: '2026-12-18',
        dueDate: '2026-12-18',
        subtotal: 1200,
        taxRate: 0,
        taxAmount: 0,
        whtRate: 0,
        whtAmount: 0,
        discountTotal: 0,
        totalUnits: 10,
        totalBonus: 0,
        totalCartons: 1,
        totalPackets: 10,
        totalAmount: 1200,
        amountInWords: 'One Thousand Two Hundred Rupees Only',
        accountOn: 'normal',
        items: [
          {
            id: 'line_1',
            productId: 'prod_1',
            sku: 'LSK-001',
            productName: 'Panadol Syrup',
            quantity: 10,
            unitPrice: 120,
            lineTotal: 1200,
          },
        ],
      },
    },
  ];

  const patched = applyOutboxOverlayToDataset(base, queue, 'u_1', 'Admin');
  assert.equal(patched.invoices.length, 1);
  assert.equal(patched.invoices[0].invoiceNumber, 'INV-9001');
  assert.equal(patched.cashBookEntries.length, 1);
  assert.equal(patched.cashBookEntries[0].linkedInvoiceId, 'inv_off_1');

  // Re-applying same queue against an already-synced dataset with the same ID must not create duplicates
  const reapplied = applyOutboxOverlayToDataset(patched, queue, 'u_1', 'Admin');
  assert.equal(reapplied.invoices.length, 1);
  assert.equal(reapplied.cashBookEntries.length, 1);
});

test('offline purchase order creation and receipt status update adjust stockQty accurately', () => {
  const base = createBaseDataset();
  const queue: OfflineOutboxAction[] = [
    {
      id: 'q_po_1',
      dedupeKey: 'po_off_1',
      kind: 'create_purchase_order',
      createdAt: '2026-12-18T10:01:00.000Z',
      payload: {
        clientDocId: 'po_off_1',
        poNumber: 'PO-4001',
        vendorId: 'vend_1',
        vendorName: 'LISKO PHARMA',
        status: 'approved',
        orderDate: '2026-12-18',
        expectedDate: '2026-12-25',
        totalAmount: 2500,
        items: [
          {
            productId: 'prod_1',
            sku: 'LSK-001',
            productName: 'Panadol Syrup',
            quantity: 25,
            unitCost: 100,
            lineTotal: 2500,
          },
        ],
      },
    },
    {
      id: 'q_po_2',
      dedupeKey: 'po_stat_po_off_1',
      kind: 'update_purchase_order_status',
      createdAt: '2026-12-18T10:02:00.000Z',
      payload: {
        poId: 'po_off_1',
        poNumber: 'PO-4001',
        prevStatus: 'approved',
        newStatus: 'received',
        items: [{ productId: 'prod_1', quantity: 25 }],
      },
    },
  ];

  const patched = applyOutboxOverlayToDataset(base, queue, 'u_1', 'Admin');
  assert.equal(patched.purchaseOrders.length, 1);
  assert.equal(patched.purchaseOrders[0].status, 'received');
  assert.equal(patched.products[0].stockQty, 75);
});

test('offline booker order, stock adjustment, and recovery voucher overlay cleanly', () => {
  const base = createBaseDataset();
  const queue: OfflineOutboxAction[] = [
    {
      id: 'q_bk_1',
      dedupeKey: 'bk_off_1',
      kind: 'booker_order',
      createdAt: '2026-12-18T10:03:00.000Z',
      payload: {
        clientDocId: 'bk_off_1',
        custCode: 'C001',
        custName: 'Ali Medical Store',
        companies: ['LISKO'],
        orderDate: '2026-12-18',
        items: [
          {
            company: 'LISKO',
            prodCode: 'LSK-001',
            prodName: 'Panadol Syrup',
            qty: 5,
            bonus: 1,
            mrp: 150,
            tpRate: 120,
            lineTotalTp: 600,
          },
        ],
      },
    },
    {
      id: 'q_stk_1',
      dedupeKey: 'prod_stk_prod_1',
      kind: 'adjust_product_stock',
      createdAt: '2026-12-18T10:04:00.000Z',
      payload: {
        productId: 'prod_1',
        sku: 'LSK-001',
        unit: 'pack',
        prevStockQty: 50,
        newQty: 88,
      },
    },
    {
      id: 'q_rv_1',
      dedupeKey: 'rv_off_1',
      kind: 'post_recovery_voucher',
      createdAt: '2026-12-18T10:05:00.000Z',
      payload: {
        clientDocId: 'rv_off_1',
        cashBookEntryId: 'cb_rv_off_1',
        idempotencyKey: 'rv_off_1',
        voucherNo: 'RV-1001',
        voucherType: 'single',
        voucherDate: '2026-12-18',
        salesmanName: 'Imran',
        accountType: 'cash',
        accountName: 'Main Cash Drawer',
        paymentMethod: 'Cash',
        allowAdvance: false,
        totalAmount: 1500,
        partyCount: 1,
        invoiceCount: 1,
        allocations: [],
        partyBreakdowns: [],
        cashBookEntry: {
          id: 'cb_rv_off_1',
          orgId: ORG_ID,
          entryDate: '2026-12-18',
          type: 'in',
          category: 'Customer Receipt',
          partyName: 'Ali Medical Store',
          amount: 1500,
          createdBy: 'u_1',
        },
      },
    },
  ];

  const patched = applyOutboxOverlayToDataset(base, queue, 'u_1', 'Staff');
  assert.equal(patched.bookerOrders.length, 1);
  assert.equal(patched.bookerOrders[0].totalPacks, 5);
  assert.equal(patched.products[0].stockQty, 88);
  assert.equal(patched.recoveryVouchers?.length, 1);
  assert.equal(patched.cashBookEntries.length, 1);
});
