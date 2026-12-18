/**
 * Security Rules Verification Spec for Atlas ERP (Phase 0 TDD)
 * Documents the Dirty Dozen adversarial payloads tested against Firestore rules.
 */

export interface AdversarialCase {
  id: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actorRole: 'unverified' | 'employee' | 'manager' | 'suspended';
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const dirtyDozenPayloads: AdversarialCase[] = [
  {
    id: 'DD-01-self-admin-signup',
    collection: 'users/emp1',
    operation: 'create',
    actorRole: 'employee',
    payload: { uid: 'emp1', displayName: 'Mallory', role: 'admin', department: 'Ops', jobTitle: 'Staff', status: 'active' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02-role-escalation-update',
    collection: 'users/emp1',
    operation: 'update',
    actorRole: 'employee',
    payload: { role: 'manager' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03-unverified-admin-spoof',
    collection: 'settings/atlas-hq',
    operation: 'get',
    actorRole: 'unverified',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04-pii-snooping',
    collection: 'users/emp1/private/contact',
    operation: 'get',
    actorRole: 'manager',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05-shadow-ghost-field',
    collection: 'products/prod_1',
    operation: 'create',
    actorRole: 'manager',
    payload: { orgId: 'atlas-hq', sku: 'SKU-01', name: 'Test', category: 'Hardware', unit: 'pcs', costPrice: 10, unitPrice: 20, stockQty: 5, reorderLevel: 2, status: 'active', isVerified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06-id-poisoning',
    collection: `customers/${'x'.repeat(160)}`,
    operation: 'create',
    actorRole: 'manager',
    payload: { orgId: 'atlas-hq', name: 'Oversized ID' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07-timestamp-forgery',
    collection: 'expenses/exp_1',
    operation: 'create',
    actorRole: 'employee',
    payload: { orgId: 'atlas-hq', title: 'Travel', category: 'Logistics', amount: 120, vendorName: 'Uber', expenseDate: '2026-12-01', status: 'pending', submittedBy: 'emp1', submittedByName: 'Emp', createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08-employee-self-approve-expense',
    collection: 'expenses/exp_1',
    operation: 'update',
    actorRole: 'employee',
    payload: { status: 'approved', approvedBy: 'emp1' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09-employee-direct-paid-invoice',
    collection: 'invoices/inv_1',
    operation: 'create',
    actorRole: 'employee',
    payload: { orgId: 'atlas-hq', invoiceNumber: 'INV-900', customerId: 'cust_1', customerName: 'Acme', status: 'paid', subtotal: 100, taxRate: 10, taxAmount: 10, totalAmount: 110, itemCount: 1 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10-terminal-state-reopen',
    collection: 'invoices/inv_void',
    operation: 'update',
    actorRole: 'manager',
    payload: { status: 'draft' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11-orphaned-invoice',
    collection: 'invoices/inv_orphan',
    operation: 'create',
    actorRole: 'manager',
    payload: { orgId: 'atlas-hq', invoiceNumber: 'INV-901', customerId: 'missing_customer', customerName: 'Ghost', status: 'draft', subtotal: 50, taxRate: 0, taxAmount: 0, totalAmount: 50, itemCount: 1 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12-audit-log-tamper',
    collection: 'auditLogs/log_1',
    operation: 'delete',
    actorRole: 'manager',
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-13-ccv-duplicate-lock-bypass',
    collection: 'ccvInvoiceLocks/lock_DIST_1001_C001_ABC123',
    operation: 'create',
    actorRole: 'manager',
    payload: {
      orgId: 'atlas-hq',
      invoiceKey: 'dist:1001__C001',
      invoiceNo: '1001',
      source: 'distribution',
      ccvId: 'ccv_second',
      ccvNumber: 'CCV-2026-00002',
      ccvStatus: 'Generated',
      lockedByUid: 'mgr_1',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-14-ccv-handed-over-reopen-without-reason',
    collection: 'ccvs/ccv_locked',
    operation: 'update',
    actorRole: 'manager',
    payload: {
      status: 'Ready',
      isLocked: false,
      reopenReason: '',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
];
