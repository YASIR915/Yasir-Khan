import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CREDIT_POLICY,
  computeOutstandingMaps,
  evaluateCreditAndClosingPolicy,
  getEffectiveClosingDayInMonth,
  isClosingDayReached,
  sanitizeCreditPolicy,
  type CreditPolicyConfig,
} from './creditPolicyEngine';
import type { Customer, Invoice } from '../types/erp';

const baseCustomer: Pick<Customer, 'id' | 'name' | 'company' | 'custCode' | 'balance' | 'creditLimit'> = {
  id: 'c-1',
  name: 'City Pharmacy',
  company: 'City Pharmacy',
  custCode: 'P-101',
  balance: 0,
  creditLimit: 50000,
};

function makeInv(overrides: Partial<Invoice> & Record<string, unknown>): Invoice {
  return {
    id: 'inv-1',
    orgId: 'atlas-hq',
    invoiceNumber: 'INV-0001',
    customerId: 'c-1',
    customerName: 'City Pharmacy',
    salesmanName: 'Yasir Junaid',
    status: 'issued',
    issueDate: '2026-12-01',
    dueDate: '2026-12-15',
    subtotal: 10000,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: 10000,
    createdBy: 'admin',
    createdByName: 'Admin',
    ...overrides,
  } as Invoice;
}

test('getEffectiveClosingDayInMonth clamps day 31 in February (leap and non-leap)', () => {
  assert.equal(getEffectiveClosingDayInMonth('2026-02-10', 31), 28);
  assert.equal(getEffectiveClosingDayInMonth('2024-02-10', 31), 29);
  assert.equal(getEffectiveClosingDayInMonth('2026-04-10', 31), 30);
  assert.equal(getEffectiveClosingDayInMonth('2026-12-10', 31), 31);
});

test('isClosingDayReached checks clamped closing day accurately', () => {
  assert.equal(isClosingDayReached('2026-02-27', 31), false);
  assert.equal(isClosingDayReached('2026-02-28', 31), true);
  assert.equal(isClosingDayReached('2026-12-19', 20), false);
  assert.equal(isClosingDayReached('2026-12-20', 20), true);
  assert.equal(isClosingDayReached('2026-12-25', null), false);
});

test('computeOutstandingMaps tracks Party, Salesman (name+code) and Med.Rep (accountOn=fake + settlementPartyType=Med.Rep)', () => {
  const invoices: Invoice[] = [
    makeInv({
      id: 'i1',
      totalAmount: 12000,
      salesmanName: 'Yasir Junaid',
      salesmanCode: 'SM-0008',
      accountOn: 'fake',
      settlementPartyType: 'Med.Rep',
      settlementPartyName: 'Ahmed Khan',
    }),
    makeInv({
      id: 'i2',
      status: 'paid',
      totalAmount: 50000,
      salesmanName: 'Yasir Junaid',
      accountOn: 'fake',
      settlementPartyType: 'Med.Rep',
      settlementPartyName: 'Ahmed Khan',
    }),
    makeInv({
      id: 'i3',
      status: 'void',
      totalAmount: 90000,
    }),
  ];
  const maps = computeOutstandingMaps(invoices);
  assert.equal(maps.byParty.get('c-1'), 12000);
  assert.equal(maps.bySalesman.get('yasir junaid'), 12000);
  assert.equal(maps.bySalesman.get('sm-0008'), 12000);
  assert.equal(maps.byMedRep.get('ahmed khan'), 12000);
});

test('evaluateCreditAndClosingPolicy enforces Party, Salesman, and Med.Rep credit limits', () => {
  const outstanding = computeOutstandingMaps([
    makeInv({
      id: 'i1',
      totalAmount: 40000,
      salesmanName: 'Yasir Junaid',
      salesmanCode: 'SM-0008',
      accountOn: 'fake',
      settlementPartyType: 'Med.Rep',
      settlementPartyName: 'Ahmed Khan',
    }),
  ]);
  const policy: CreditPolicyConfig = {
    globalClosingDay: null,
    blockOperatorAfterClosingDay: true,
    partyLimits: [{ key: 'c-1', name: 'City Pharmacy', creditLimit: 45000 }],
    salesmanLimits: [{ key: 'sm-0008', code: 'SM-0008', name: 'Yasir Junaid', creditLimit: 42000 }],
    medRepLimits: [{ key: 'ahmed khan', name: 'Ahmed Khan', creditLimit: 41000 }],
  };

  const evalBlocked = evaluateCreditAndClosingPolicy({
    policy,
    refDateIso: '2026-12-10',
    invoiceAmount: 10000,
    customer: baseCustomer,
    salesmanName: 'Yasir Junaid',
    salesmanCode: 'SM-0008',
    medRepName: 'Ahmed Khan',
    isMedRepMode: true,
    outstanding,
  });

  assert.equal(evalBlocked.allowed, false);
  assert.equal(evalBlocked.closingDayBlocked, false);
  assert.equal(evalBlocked.blockedReasons.length, 3);

  const evalAllowed = evaluateCreditAndClosingPolicy({
    policy,
    refDateIso: '2026-12-10',
    invoiceAmount: 500,
    customer: baseCustomer,
    salesmanName: 'Yasir Junaid',
    salesmanCode: 'SM-0008',
    medRepName: 'Ahmed Khan',
    isMedRepMode: true,
    outstanding,
  });
  assert.equal(evalAllowed.allowed, true);
});

test('evaluateCreditAndClosingPolicy blocks on/after closing day with unpaid ledger and unlocks when cleared for month or balance=0', () => {
  const unpaidMaps = computeOutstandingMaps([makeInv({ id: 'i1', totalAmount: 8000 })]);
  const zeroMaps = computeOutstandingMaps([]);

  const policy: CreditPolicyConfig = {
    globalClosingDay: 25,
    blockOperatorAfterClosingDay: true,
    partyLimits: [],
    salesmanLimits: [],
    medRepLimits: [],
  };

  // Before closing day: allowed
  const before = evaluateCreditAndClosingPolicy({
    policy,
    refDateIso: '2026-12-24',
    invoiceAmount: 1000,
    customer: baseCustomer,
    outstanding: unpaidMaps,
  });
  assert.equal(before.allowed, true);

  // On closing day with unpaid balance: blocked
  const onDay = evaluateCreditAndClosingPolicy({
    policy,
    refDateIso: '2026-12-25',
    invoiceAmount: 1000,
    customer: baseCustomer,
    outstanding: unpaidMaps,
  });
  assert.equal(onDay.allowed, false);
  assert.equal(onDay.closingDayBlocked, true);

  // Zero balance after closing day: allowed
  const zeroBal = evaluateCreditAndClosingPolicy({
    policy,
    refDateIso: '2026-12-28',
    invoiceAmount: 1000,
    customer: baseCustomer,
    outstanding: zeroMaps,
  });
  assert.equal(zeroBal.allowed, true);

  // Cleared for 2026-12: allowed
  const clearedPolicy: CreditPolicyConfig = {
    ...policy,
    partyLimits: [{ key: 'c-1', name: 'City Pharmacy', creditLimit: 0, clearedMonthKey: '2026-12' }],
  };
  const clearedRes = evaluateCreditAndClosingPolicy({
    policy: clearedPolicy,
    refDateIso: '2026-12-28',
    invoiceAmount: 1000,
    customer: baseCustomer,
    outstanding: unpaidMaps,
  });
  assert.equal(clearedRes.allowed, true);
});

test('sanitizeCreditPolicy clamps invalid values and deduplicates entries', () => {
  const sanitized = sanitizeCreditPolicy({
    globalClosingDay: 99,
    blockOperatorAfterClosingDay: true,
    partyLimits: [
      { key: 'p1', name: 'Alpha', creditLimit: -500, closingDay: 15, clearedMonthKey: 'bad' },
      { key: 'p1', name: 'Alpha Dup', creditLimit: 1000 },
    ],
  });
  assert.equal(sanitized.globalClosingDay, null);
  assert.equal(sanitized.partyLimits.length, 1);
  assert.equal(sanitized.partyLimits[0].creditLimit, 0);
  assert.equal(sanitized.partyLimits[0].closingDay, 15);
  assert.equal(sanitized.partyLimits[0].clearedMonthKey, undefined);

  assert.deepEqual(sanitizeCreditPolicy(null), DEFAULT_CREDIT_POLICY);
});
