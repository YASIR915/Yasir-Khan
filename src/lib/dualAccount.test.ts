import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomMedRepParty,
  buildMedRepSettlementParties,
  buildUnifiedPartyList,
  getAccountOnDisplayLabel,
  getAccountOnSelectMode,
  isMedRepSettlement,
  matchesPartyFilter,
  MED_REP_SETTLEMENT_TYPE,
  resolveInvoiceParties,
} from './dualAccount';
import {
  appendSettlementPartiesFromInvoices,
  buildPartyLedger,
  buildUnifiedInvoices,
} from './recoveryEngine';
import { ORG_ID, type Customer, type Invoice, type SalesRep } from '../types/erp';

const sampleCustomer: Customer = {
  id: 'cust_dr_asghar',
  orgId: ORG_ID,
  custCode: '3877',
  name: 'DR ASGHAR',
  company: 'DR ASGHAR. TEERAH, OFFICE',
  email: 'dr.asghar@example.local',
  custType: 'Doctor',
  creditLimit: 500000,
  balance: 0,
  status: 'active',
  accountOn: 'normal',
  createdBy: 'admin',
};

const sampleRep: SalesRep = {
  id: 'rep_ahmed',
  orgId: ORG_ID,
  repCode: 'MR-07',
  repName: 'AHMED KHAN EVECEENA',
  email: 'ahmed.khan@example.local',
  companies: ['EVECEENA'],
  areas: ['TEERAH'],
  allItems: false,
  selectedProdCodes: [],
  dailyEmailTime: '17:00',
  autoEmailEnabled: false,
  status: 'active',
  createdBy: 'admin',
};

test('Med.Rep helpers classify normal, fake party, and med.rep modes accurately', () => {
  assert.equal(isMedRepSettlement({ accountOn: 'normal', settlementPartyType: 'Pharmacy' }), false);
  assert.equal(isMedRepSettlement({ accountOn: 'fake', settlementPartyType: 'Pharmacy' }), false);
  assert.equal(isMedRepSettlement({ accountOn: 'fake', settlementPartyType: 'Med.Rep' }), true);
  assert.equal(isMedRepSettlement({ accountOn: 'fake', settlementPartyType: 'med.rep' }), true);

  assert.equal(getAccountOnSelectMode({ accountOn: 'normal' }), 'normal');
  assert.equal(getAccountOnSelectMode({ accountOn: 'fake', settlementPartyType: 'Pharmacy' }), 'fake');
  assert.equal(getAccountOnSelectMode({ accountOn: 'fake', settlementPartyType: 'Med.Rep' }), 'med_rep');

  assert.equal(getAccountOnDisplayLabel({ accountOn: 'normal' }), 'Normal');
  assert.equal(getAccountOnDisplayLabel({ accountOn: 'fake', settlementPartyType: 'Pharmacy' }), 'Fake Party');
  assert.equal(getAccountOnDisplayLabel({ accountOn: 'fake', settlementPartyType: 'Med.Rep' }), 'Med.Rep');
});

test('buildMedRepSettlementParties and buildCustomMedRepParty produce Med.Rep UnifiedParty items', () => {
  const reps = buildMedRepSettlementParties([
    { ...sampleRep, id: 'rep_inactive', repName: 'ZAFAR', status: 'inactive' },
    sampleRep,
  ]);
  assert.equal(reps.length, 2);
  assert.equal(reps[0].company, 'AHMED KHAN EVECEENA');
  assert.equal(reps[0].custType, MED_REP_SETTLEMENT_TYPE);
  assert.equal(reps[0].custCode, 'MR-07');

  const custom = buildCustomMedRepParty('AHMED KHAN EVECEENA');
  assert.ok(custom.id.startsWith('mr_'));
  assert.equal(custom.custType, MED_REP_SETTLEMENT_TYPE);
  assert.equal(custom.company, 'AHMED KHAN EVECEENA');
});

test('resolveInvoiceParties keeps original sales party and routes Med.Rep invoice settlement cleanly', () => {
  const allParties = buildUnifiedPartyList([sampleCustomer], []);
  const medRepInvoice: Partial<Invoice> & { customerName: string } = {
    id: 'inv_42640',
    orgId: ORG_ID,
    invoiceNumber: '42640',
    customerId: sampleCustomer.id,
    partyCode: sampleCustomer.custCode,
    customerName: sampleCustomer.company,
    partyType: 'Doctor',
    accountOn: 'fake',
    settlementPartyId: sampleRep.id,
    settlementPartyCode: sampleRep.repCode,
    settlementPartyName: sampleRep.repName,
    settlementPartyType: MED_REP_SETTLEMENT_TYPE,
  };

  const resolved = resolveInvoiceParties(medRepInvoice, allParties);
  assert.equal(resolved.accountOn, 'fake');
  assert.equal(resolved.isFake, true);
  assert.equal(resolved.isMedRep, true);
  assert.equal(resolved.accountModeLabel, 'Med.Rep');
  assert.equal(resolved.originalCode, '3877');
  assert.equal(resolved.originalName, 'DR ASGHAR. TEERAH, OFFICE');
  assert.equal(resolved.settlementCode, 'MR-07');
  assert.equal(resolved.settlementName, 'AHMED KHAN EVECEENA');
  assert.equal(resolved.printedName, 'AHMED KHAN EVECEENA');
  assert.equal(resolved.printedType, 'Med.Rep');
});

test('matchesPartyFilter separates normal, fake party, and med.rep modes accurately', () => {
  const normalCand = { accountOn: 'normal' as const, originalName: 'A', settlementName: 'A' };
  const fakeCand = {
    accountOn: 'fake' as const,
    settlementPartyType: 'Pharmacy',
    originalName: 'B',
    settlementName: 'C',
  };
  const medRepCand = {
    accountOn: 'fake' as const,
    settlementPartyType: 'Med.Rep',
    originalName: 'DR ASGHAR',
    settlementName: 'AHMED KHAN EVECEENA',
  };

  assert.equal(matchesPartyFilter(normalCand, { accountOnFilter: 'ALL' }), true);
  assert.equal(matchesPartyFilter(fakeCand, { accountOnFilter: 'ALL' }), true);
  assert.equal(matchesPartyFilter(medRepCand, { accountOnFilter: 'ALL' }), true);

  assert.equal(matchesPartyFilter(medRepCand, { accountOnFilter: 'normal' }), false);
  assert.equal(matchesPartyFilter(medRepCand, { accountOnFilter: 'fake' }), false);
  assert.equal(matchesPartyFilter(medRepCand, { accountOnFilter: 'med_rep' }), true);
  assert.equal(matchesPartyFilter(fakeCand, { accountOnFilter: 'med_rep' }), false);
  assert.equal(matchesPartyFilter(fakeCand, { accountOnFilter: 'fake' }), true);
});

test('Med.Rep invoice debits ONLY the Medical Rep ledger while preserving original party for company sales', () => {
  const invoice: Invoice = {
    id: 'inv_42640',
    orgId: ORG_ID,
    invoiceNumber: '42640',
    customerId: sampleCustomer.id,
    partyCode: sampleCustomer.custCode,
    customerName: sampleCustomer.company,
    partyType: 'Doctor',
    salesmanName: '08-YASIR JUNAID',
    status: 'issued',
    issueDate: '2026-12-29',
    dueDate: '2027-01-12',
    subtotal: 10000,
    taxRate: 0,
    taxAmount: 0,
    whtRate: 2.5,
    whtAmount: 250,
    discountTotal: 0,
    totalAmount: 10250,
    itemCount: 1,
    accountOn: 'fake',
    settlementPartyId: sampleRep.id,
    settlementPartyCode: sampleRep.repCode,
    settlementPartyName: sampleRep.repName,
    settlementPartyType: MED_REP_SETTLEMENT_TYPE,
    createdBy: 'admin',
  };

  const unified = buildUnifiedInvoices({
    distributionSales: [],
    invoices: [invoice],
    customers: [sampleCustomer],
    recoveryVouchers: [],
    cashBookEntries: [],
    salesReps: [sampleRep],
    asOfDate: '2026-12-29',
  });

  assert.equal(unified.length, 1);
  // Original party remains preserved for company sales reporting
  assert.equal(unified[0].custName, 'DR ASGHAR. TEERAH, OFFICE');
  assert.equal(unified[0].custCode, '3877');
  // Payment / balance ledger routes strictly to the Med.Rep
  assert.equal(unified[0].ledgerCustName, 'AHMED KHAN EVECEENA');
  assert.equal(unified[0].ledgerCustCode, 'MR-07');
  assert.equal(unified[0].settlementPartyType, 'Med.Rep');

  // Original Party Ledger has ZERO debit
  const originalLedger = buildPartyLedger({
    partyCodeOrName: '3877',
    unifiedInvoices: unified,
    recoveryVouchers: [],
    partyLedgerNotes: [],
    cashBookEntries: [],
    customers: [sampleCustomer],
    distributionSales: [],
    salesReps: [sampleRep],
  });
  assert.equal(originalLedger.closingBalance, 0);
  assert.equal(originalLedger.rows.length, 0);

  // Med.Rep Ledger receives FULL debit even with no Customer record
  const medRepLedger = buildPartyLedger({
    partyCodeOrName: 'MR-07',
    unifiedInvoices: unified,
    recoveryVouchers: [],
    partyLedgerNotes: [],
    cashBookEntries: [],
    customers: [sampleCustomer],
    distributionSales: [],
    salesReps: [sampleRep],
  });
  assert.equal(medRepLedger.partyName, 'AHMED KHAN EVECEENA');
  assert.equal(medRepLedger.closingBalance, 10250);
  assert.equal(medRepLedger.rows.length, 1);
  assert.equal(medRepLedger.rows[0].originalPartyName, 'DR ASGHAR. TEERAH, OFFICE');

  // Party picker automatically includes Med.Rep account
  const baseParties = buildUnifiedPartyList([sampleCustomer], []);
  const expanded = appendSettlementPartiesFromInvoices(baseParties, unified);
  assert.ok(expanded.some((p) => p.custCode === 'MR-07' && p.company === 'AHMED KHAN EVECEENA'));
});
