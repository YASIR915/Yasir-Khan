import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSalesmanMigration,
  assertAutoCodeNotProvidedOnCreate,
  assertSalesmanCodeImmutable,
  filterSelectableSalesmen,
  formatSalesmanCode,
  formatSalesmanLabel,
  validateSalesmanSelection,
} from './salesmanEngine.ts';
import type { SalesmanDocument } from '../types/erp.ts';

function makeSalesman(overrides: Partial<SalesmanDocument>): SalesmanDocument {
  return {
    id: overrides.id || 'sm_1',
    orgId: 'atlas-hq',
    salesmanCode: overrides.salesmanCode || 'SM-0001',
    sequence: overrides.sequence || 1,
    name: overrides.name || 'Ali Khan',
    mobile: overrides.mobile || '0300-1234567',
    joiningDate: overrides.joiningDate || '2026-01-01',
    type: overrides.type || 'Salesman',
    status: overrides.status || 'active',
    createdBy: 'admin_1',
    createdByName: 'Admin',
    ...overrides,
  };
}

test('formatSalesmanCode formats monotonic SM-0001 sequence without gaps', () => {
  assert.equal(formatSalesmanCode(1), 'SM-0001');
  assert.equal(formatSalesmanCode(23), 'SM-0023');
  assert.equal(formatSalesmanCode(1045), 'SM-1045');
  assert.equal(formatSalesmanCode(12500), 'SM-12500');
});

test('simulated concurrent sequence generator produces unique codes', () => {
  let seq = 0;
  const allocated = new Set<string>();
  const allocateNext = () => {
    seq += 1;
    return formatSalesmanCode(seq);
  };
  const results = Array.from({ length: 25 }, () => allocateNext());
  results.forEach((code) => allocated.add(code));
  assert.equal(allocated.size, 25);
  assert.equal(results[0], 'SM-0001');
  assert.equal(results[24], 'SM-0025');
});

test('assertSalesmanCodeImmutable and create guard reject manual edits', () => {
  assert.doesNotThrow(() => assertSalesmanCodeImmutable('SM-0003', 'SM-0003'));
  assert.doesNotThrow(() => assertSalesmanCodeImmutable('SM-0003', undefined));
  assert.throws(() => assertSalesmanCodeImmutable('SM-0003', 'SM-0099'), /permanently locked/i);
  assert.throws(() => assertAutoCodeNotProvidedOnCreate('SM-9999'), /auto-generated/i);
  assert.doesNotThrow(() => assertAutoCodeNotProvidedOnCreate(''));
});

test('validateSalesmanSelection rejects manual free text and inactive records on new entry', () => {
  const activeSm = makeSalesman({ id: 'sm_active', salesmanCode: 'SM-0001', name: 'Ali', type: 'Salesman', status: 'active' });
  const activeBooker = makeSalesman({ id: 'sm_booker', salesmanCode: 'SM-0002', name: 'Bilal', type: 'Booker', status: 'active' });
  const inactiveSm = makeSalesman({ id: 'sm_old', salesmanCode: 'SM-0003', name: 'Usman', type: 'Both', status: 'inactive' });
  const list = [activeSm, activeBooker, inactiveSm];

  // Reject manual unknown string
  assert.throws(() => validateSalesmanSelection('Random Manual Name', list, { required: true }), /manual typing is not allowed/i);

  // Reject inactive on new entry
  assert.throws(() => validateSalesmanSelection('sm_old', list, { required: true }), /inactive/i);

  // Allow inactive when explicitly inspecting historical record
  const historical = validateSalesmanSelection('sm_old', list, { required: true, allowInactive: true });
  assert.equal(historical?.salesmanCode, 'SM-0003');
  assert.equal(formatSalesmanLabel(historical!), 'SM-0003 - Usman (Inactive)');

  // Role filter enforcement
  assert.throws(() => validateSalesmanSelection('sm_active', list, { roleFilter: 'Booker' }), /not valid for Booker/i);
  assert.equal(validateSalesmanSelection('sm_booker', list, { roleFilter: 'Booker' })?.name, 'Bilal');
});

test('filterSelectableSalesmen shows active only unless historical id is referenced', () => {
  const list = [
    makeSalesman({ id: 'sm_1', salesmanCode: 'SM-0001', name: 'Ali', type: 'Salesman', status: 'active' }),
    makeSalesman({ id: 'sm_2', salesmanCode: 'SM-0002', name: 'Usman', type: 'Salesman', status: 'inactive' }),
    makeSalesman({ id: 'sm_3', salesmanCode: 'SM-0003', name: 'Sara', type: 'Both', status: 'active' }),
  ];

  const newEntryList = filterSelectableSalesmen(list, { roleFilter: 'Booker' });
  assert.deepEqual(
    newEntryList.map((s) => s.salesmanCode),
    ['SM-0003']
  );

  const editOldRecordList = filterSelectableSalesmen(list, {
    roleFilter: 'Salesman',
    includeInactiveIds: ['sm_2'],
  });
  assert.deepEqual(
    editOldRecordList.map((s) => s.salesmanCode),
    ['SM-0001', 'SM-0003', 'SM-0002']
  );
});

test('analyzeSalesmanMigration separates matched records and unmatched legacy names', () => {
  const master = [
    makeSalesman({ id: 'sm_1', salesmanCode: 'SM-0001', name: 'Ali Khan', status: 'active', legacyRepId: 'rep_1' }),
  ];

  const report = analyzeSalesmanMigration({
    salesmen: master,
    salesReps: [
      {
        id: 'rep_1',
        orgId: 'atlas-hq',
        repCode: 'MR-01',
        repName: 'Ali Khan',
        email: 'ali@example.com',
        companies: [],
        areas: [],
        allItems: true,
        selectedProdCodes: [],
        dailyEmailTime: '17:00',
        autoEmailEnabled: false,
        status: 'active',
        createdBy: 'admin_1',
      },
      {
        id: 'rep_2',
        orgId: 'atlas-hq',
        repCode: 'MR-02',
        repName: 'Tariq Mahmood',
        email: 'tariq@example.com',
        companies: [],
        areas: ['Cantt'],
        allItems: true,
        selectedProdCodes: [],
        dailyEmailTime: '17:00',
        autoEmailEnabled: false,
        status: 'active',
        createdBy: 'admin_1',
      },
    ],
    invoices: [
      {
        id: 'inv_1',
        orgId: 'atlas-hq',
        invoiceNumber: 'INV-1',
        customerId: 'c1',
        customerName: 'Clinic',
        salesmanName: 'Ali Khan',
        bookerName: 'Kamran Legacy',
        status: 'issued',
        issueDate: '2026-01-01',
        dueDate: '2026-01-15',
        subtotal: 100,
        taxRate: 0,
        taxAmount: 0,
        totalAmount: 100,
        itemCount: 1,
        createdBy: 'admin_1',
      },
    ],
    ccvs: [
      {
        id: 'ccv_1',
        orgId: 'atlas-hq',
        ccvNumber: 'CCV-2026-00001',
        year: 2026,
        sequence: 1,
        ccvDate: '2026-01-01',
        area: 'Cantt',
        salesmanName: 'Kamran Legacy',
        status: 'Generated',
        isLocked: false,
        invoices: [],
        invoiceCount: 0,
        totalAmount: 0,
        totalUnits: 0,
        totalBonus: 0,
        auditTrail: [],
        createdBy: 'admin_1',
        createdByName: 'Admin',
      },
    ],
  });

  assert.equal(report.matched.length, 1);
  assert.equal(report.matched[0].salesmanCode, 'SM-0001');
  assert.equal(report.unlinkedSalesReps.length, 1);
  assert.equal(report.unlinkedSalesReps[0].repName, 'Tariq Mahmood');

  const kamran = report.unmatched.find((u) => u.name === 'Kamran Legacy');
  assert.ok(kamran);
  assert.equal(kamran.totalCount, 2);
  assert.equal(kamran.suggestedType, 'Both');
});
