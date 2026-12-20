import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTaxRegisterRows,
  cleanNtnValue,
  hasValidNtn,
  NO_NTN_WHT_RATE,
  NTN_SAVED_WHT_RATE,
  resolveInvoiceEffectiveNtn,
  resolveWhtRateForParty,
  summarizeTaxRegister,
  type TaxCustomerInput,
  type TaxInvoiceInput,
} from './taxEngine.ts';

test('cleanNtnValue and hasValidNtn treat blank and placeholders as missing', () => {
  assert.equal(cleanNtnValue(''), '');
  assert.equal(cleanNtnValue('   '), '');
  assert.equal(cleanNtnValue('-'), '');
  assert.equal(cleanNtnValue('N/A'), '');
  assert.equal(cleanNtnValue('na'), '');
  assert.equal(cleanNtnValue('0'), '');
  assert.equal(cleanNtnValue('None'), '');
  assert.equal(hasValidNtn(undefined), false);
  assert.equal(hasValidNtn('---'), false);
  assert.equal(cleanNtnValue('  42101-1234567-1  '), '42101-1234567-1');
  assert.equal(hasValidNtn('42101-1234567-1'), true);
});

test('resolveWhtRateForParty applies 0.55% when NTN is saved and 2.5% when missing', () => {
  const filer = resolveWhtRateForParty('1234567-8');
  assert.equal(filer.hasNtn, true);
  assert.equal(filer.whtRate, NTN_SAVED_WHT_RATE);
  assert.equal(filer.whtRate, 0.55);
  assert.equal(filer.ntn, '1234567-8');

  const nonFiler = resolveWhtRateForParty('');
  assert.equal(nonFiler.hasNtn, false);
  assert.equal(nonFiler.whtRate, NO_NTN_WHT_RATE);
  assert.equal(nonFiler.whtRate, 2.5);
  assert.equal(nonFiler.ntn, '');

  const placeholder = resolveWhtRateForParty('N/A');
  assert.equal(placeholder.hasNtn, false);
  assert.equal(placeholder.whtRate, 2.5);
});

test('resolveInvoiceEffectiveNtn uses settlement party NTN in fake dual account mode', () => {
  assert.equal(
    resolveInvoiceEffectiveNtn({
      accountOn: 'normal',
      customerNtn: '1111111-1',
      settlementPartyName: 'Other Party',
      settlementPartyNtn: '9999999-9',
    }),
    '1111111-1'
  );
  assert.equal(
    resolveInvoiceEffectiveNtn({
      accountOn: 'fake',
      customerNtn: '1111111-1',
      settlementPartyName: 'Printed Party',
      settlementPartyNtn: '',
    }),
    ''
  );
  assert.equal(
    resolveInvoiceEffectiveNtn({
      accountOn: 'fake',
      customerNtn: '',
      settlementPartyName: 'Printed Party',
      settlementPartyNtn: '7654321-0',
    }),
    '7654321-0'
  );
});

test('buildTaxRegisterRows and summarizeTaxRegister aggregate filer, non-filer, void exclusion, and dual account', () => {
  const customers: TaxCustomerInput[] = [
    { id: 'c1', custCode: 'P-01', company: 'Filer Pharmacy', ntn: '1112223-4' },
    { id: 'c2', custCode: 'P-02', company: 'Cash Medicos', ntn: '' },
    { id: 'c3', custCode: 'P-03', company: 'Settlement Mart', ntn: '5556667-8' },
  ];
  const invoices: TaxInvoiceInput[] = [
    {
      id: 'i1',
      invoiceNumber: 'INV-2026-0001',
      customerId: 'c1',
      partyCode: 'P-01',
      customerName: 'Filer Pharmacy',
      partyNtn: '1112223-4',
      salesmanId: 'sm1',
      salesmanCode: 'SM-0001',
      salesmanName: 'Ali',
      issueDate: '2026-12-01',
      status: 'issued',
      subtotal: 10000,
      whtRate: 0.55,
      whtAmount: 55,
      totalAmount: 10055,
    },
    {
      id: 'i2',
      invoiceNumber: 'INV-2026-0002',
      customerId: 'c2',
      partyCode: 'P-02',
      customerName: 'Cash Medicos',
      salesmanId: 'sm2',
      salesmanCode: 'SM-0002',
      salesmanName: 'Bilal',
      issueDate: '2026-12-02',
      status: 'paid',
      subtotal: 20000,
      whtRate: 2.5,
      whtAmount: 500,
      totalAmount: 20500,
    },
    {
      id: 'i3',
      invoiceNumber: 'INV-2026-0003',
      customerId: 'c2',
      customerName: 'Cash Medicos',
      accountOn: 'fake',
      settlementPartyId: 'c3',
      settlementPartyCode: 'P-03',
      settlementPartyName: 'Settlement Mart',
      settlementPartyNtn: '5556667-8',
      salesmanId: 'sm1',
      salesmanCode: 'SM-0001',
      salesmanName: 'Ali',
      issueDate: '2026-12-03',
      status: 'issued',
      subtotal: 10000,
      whtRate: 0.55,
      whtAmount: 55,
      totalAmount: 10055,
    },
    {
      id: 'i4',
      invoiceNumber: 'INV-2026-0004',
      customerId: 'c2',
      customerName: 'Cash Medicos',
      issueDate: '2026-12-04',
      status: 'void',
      subtotal: 50000,
      whtRate: 2.5,
      whtAmount: 1250,
      totalAmount: 51250,
    },
  ];

  const rows = buildTaxRegisterRows(invoices, customers);
  assert.equal(rows.length, 3); // void excluded
  assert.equal(rows[0].invoiceNumber, 'INV-2026-0003');
  assert.equal(rows[0].partyName, 'Settlement Mart');
  assert.equal(rows[0].hasNtn, true);

  const summary = summarizeTaxRegister(rows);
  assert.equal(summary.invoiceCount, 3);
  assert.equal(summary.filerCount, 2);
  assert.equal(summary.nonFilerCount, 1);
  assert.equal(summary.totalTaxableSubtotal, 40000);
  assert.equal(summary.totalWhtAmount, 610);
  assert.equal(summary.filerWhtAmount, 110);
  assert.equal(summary.nonFilerWhtAmount, 500);
  assert.equal(summary.partySummary.length, 3);
  assert.equal(summary.partySummary[0].partyName, 'Cash Medicos');

  const nonFilerOnly = buildTaxRegisterRows(invoices, customers, { filerFilter: 'non_filer' });
  assert.equal(nonFilerOnly.length, 1);
  assert.equal(nonFilerOnly[0].invoiceNumber, 'INV-2026-0002');

  const withVoid = buildTaxRegisterRows(invoices, customers, { includeVoid: true });
  assert.equal(withVoid.length, 4);

  const aliOnly = buildTaxRegisterRows(invoices, customers, { salesmanId: 'sm1' });
  assert.equal(aliOnly.length, 2);
});
