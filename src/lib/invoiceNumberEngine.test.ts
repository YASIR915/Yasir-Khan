import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertInvoiceNumberMandatory,
  formatAnnualInvoiceNumber,
  getInvoiceCounterDocId,
  getInvoiceYearFromDate,
  getNextLocalInvoiceSequence,
  isAnnualInvoiceNumberFormat,
  parseAnnualInvoiceSequence,
  previewNextInvoiceNumber,
  sanitizeInvoicePrefix,
} from './invoiceNumberEngine.ts';

test('sanitizeInvoicePrefix strips unsafe characters and falls back to INV', () => {
  assert.equal(sanitizeInvoicePrefix('inv'), 'INV');
  assert.equal(sanitizeInvoicePrefix('AH-INV /'), 'AHINV');
  assert.equal(sanitizeInvoicePrefix(''), 'INV');
  assert.equal(sanitizeInvoicePrefix('A'), 'INV');
});

test('getInvoiceYearFromDate extracts year cleanly', () => {
  assert.equal(getInvoiceYearFromDate('2026-12-31'), 2026);
  assert.equal(getInvoiceYearFromDate('2027-01-01'), 2027);
  assert.equal(getInvoiceYearFromDate('', new Date('2027-03-10')), 2027);
});

test('formatAnnualInvoiceNumber produces mandatory yearly Firestore-safe IDs', () => {
  assert.equal(formatAnnualInvoiceNumber('INV', 2026, 1), 'INV-2026-0001');
  assert.equal(formatAnnualInvoiceNumber('INV', 2027, 1), 'INV-2027-0001');
  assert.equal(formatAnnualInvoiceNumber('AH', 2027, 42), 'AH-2027-0042');
  assert.equal(formatAnnualInvoiceNumber('INV', 2027, 12345), 'INV-2027-12345');
  assert.equal(getInvoiceCounterDocId(2027), 'invoice_2027');
  assert.equal(isAnnualInvoiceNumberFormat('INV-2027-0001'), true);
  assert.equal(isAnnualInvoiceNumberFormat('40872'), false);
});

test('yearly reset: 2027 starts fresh at 0001 even when 2026 has invoices', () => {
  const existing = [
    { invoiceNumber: '40872', issueDate: '2026-11-10' },
    { invoiceNumber: 'INV-2026-0001', invoiceYear: 2026, invoiceSequence: 1, issueDate: '2026-12-01' },
    { invoiceNumber: 'INV-2026-0018', invoiceYear: 2026, invoiceSequence: 18, issueDate: '2026-12-31' },
  ];

  assert.equal(getNextLocalInvoiceSequence(existing, 2026), 19);
  assert.equal(getNextLocalInvoiceSequence(existing, 2027), 1);

  const preview2027 = previewNextInvoiceNumber(existing, 'INV', '2027-01-01');
  assert.equal(preview2027.year, 2027);
  assert.equal(preview2027.sequence, 1);
  assert.equal(preview2027.invoiceNumber, 'INV-2027-0001');
  assert.equal(preview2027.counterId, 'invoice_2027');

  const with2027 = [
    ...existing,
    { invoiceNumber: 'INV-2027-0001', invoiceYear: 2027, invoiceSequence: 1, issueDate: '2027-01-01' },
  ];
  assert.equal(getNextLocalInvoiceSequence(with2027, 2027), 2);
  assert.equal(getNextLocalInvoiceSequence(with2027, 2026), 19);
});

test('parseAnnualInvoiceSequence and mandatory validation', () => {
  assert.deepEqual(parseAnnualInvoiceSequence('INV-2027-0007', 2027), { year: 2027, sequence: 7 });
  assert.equal(parseAnnualInvoiceSequence('INV-2026-0007', 2027), null);
  assert.equal(parseAnnualInvoiceSequence('INV-1001', 2027), null);
  assert.equal(assertInvoiceNumberMandatory('INV-2027-0001'), 'INV-2027-0001');
  assert.throws(() => assertInvoiceNumberMandatory(''));
  assert.throws(() => assertInvoiceNumberMandatory('12'));
});
