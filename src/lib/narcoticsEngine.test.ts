import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNarcoticsCodeMap,
  checkNarcoticsSaleLock,
  evaluateCustomerNarcoticsLicense,
  isItemNarcotic,
} from './narcoticsEngine.ts';

test('isItemNarcotic respects itemRates override and falls back to product flag', () => {
  assert.equal(
    isItemNarcotic({
      product: { id: 'p1', sku: 'NR-01', name: 'Morphine 10mg', isNarcotic: true },
      itemRates: [],
    }),
    true
  );

  // Toggling Yes -> No in Item List overrides older Product flag
  assert.equal(
    isItemNarcotic({
      product: { id: 'p1', sku: 'NR-01', name: 'Morphine 10mg', isNarcotic: true },
      itemRates: [{ prodCode: 'nr-01', isNarcotic: false }],
    }),
    false
  );

  // Marking Yes in Item List enforces lock even if Product didn't have it set
  assert.equal(
    isItemNarcotic({
      product: { id: 'p2', sku: 'TR-50', name: 'Tramadol 50mg' },
      itemRates: [{ prodCode: 'TR-50', isNarcotic: true }],
    }),
    true
  );

  assert.equal(
    isItemNarcotic({
      product: { id: 'p3', sku: 'PC-500', name: 'Paracetamol 500mg' },
      itemRates: [{ prodCode: 'PC-500' }],
    }),
    false
  );
});

test('buildNarcoticsCodeMap lets itemRates override product flags', () => {
  const map = buildNarcoticsCodeMap(
    [
      { sku: 'A1', isNarcotic: true },
      { sku: 'B1', isNarcotic: false },
    ],
    [
      { prodCode: 'a1', isNarcotic: false },
      { prodCode: 'c1', isNarcotic: true },
    ]
  );
  assert.equal(map.get('A1'), false);
  assert.equal(map.get('B1'), false);
  assert.equal(map.get('C1'), true);
});

test('evaluateCustomerNarcoticsLicense validates license number and expiry date', () => {
  const today = '2026-12-26';

  const missingNo = evaluateCustomerNarcoticsLicense(
    { name: 'City Pharmacy', company: 'City Pharmacy', narcoticsLicenseExpiry: '2027-06-30' },
    today
  );
  assert.equal(missingNo.isValid, false);
  assert.equal(missingNo.statusLabel, 'No Narcotics License');

  const missingExp = evaluateCustomerNarcoticsLicense(
    { name: 'City Pharmacy', company: 'City Pharmacy', narcoticsLicenseNo: 'NRC-101' },
    today
  );
  assert.equal(missingExp.isValid, false);
  assert.equal(missingExp.statusLabel, 'Expiry Missing');

  const invalidExp = evaluateCustomerNarcoticsLicense(
    {
      name: 'City Pharmacy',
      company: 'City Pharmacy',
      narcoticsLicenseNo: 'NRC-101',
      narcoticsLicenseExpiry: 'not-a-date',
    },
    today
  );
  assert.equal(invalidExp.isValid, false);
  assert.equal(invalidExp.statusLabel, 'Invalid Expiry Date');

  const expiredYesterday = evaluateCustomerNarcoticsLicense(
    {
      name: 'City Pharmacy',
      company: 'City Pharmacy',
      narcoticsLicenseNo: 'NRC-101',
      narcoticsLicenseExpiry: '2026-12-25',
    },
    today
  );
  assert.equal(expiredYesterday.isValid, false);
  assert.equal(expiredYesterday.isExpired, true);
  assert.equal(expiredYesterday.statusLabel, 'Expired');

  const validToday = evaluateCustomerNarcoticsLicense(
    {
      name: 'City Pharmacy',
      company: 'City Pharmacy',
      narcoticsLicenseNo: 'NRC-101',
      narcoticsLicenseExpiry: '2026-12-26',
    },
    today
  );
  assert.equal(validToday.isValid, true);
  assert.equal(validToday.daysLeft, 0);

  const validSlashDate = evaluateCustomerNarcoticsLicense(
    {
      name: 'City Pharmacy',
      company: 'City Pharmacy',
      narcoticsLicenseNo: 'NRC-202',
      narcoticsLicenseExpiry: '31/12/2027',
    },
    today
  );
  assert.equal(validSlashDate.isValid, true);
  assert.equal(validSlashDate.expiryIso, '2027-12-31');
});

test('checkNarcoticsSaleLock allows non-narcotics always and blocks narcotics without valid license', () => {
  const today = '2026-12-26';
  const normalItem = { id: 'p1', sku: 'PAN-1', name: 'Panadol', isNarcotic: false };
  const narcItem = { id: 'p2', sku: 'DIA-5', name: 'Diazepam 5mg', isNarcotic: true };

  // Non-narcotic item -> allowed even with no license
  const okNormal = checkNarcoticsSaleLock({
    customer: { name: 'Ali Medical', company: 'Ali Medical' },
    lineProducts: [normalItem],
    refDateIso: today,
  });
  assert.equal(okNormal.allowed, true);
  assert.equal(okNormal.hasNarcoticItems, false);

  // Narcotic item + no license -> blocked
  const blockedNoLic = checkNarcoticsSaleLock({
    customer: { name: 'Ali Medical', company: 'Ali Medical' },
    lineProducts: [normalItem, narcItem],
    refDateIso: today,
  });
  assert.equal(blockedNoLic.allowed, false);
  assert.deepEqual(blockedNoLic.narcoticItemNames, ['Diazepam 5mg']);
  assert.match(blockedNoLic.reason || '', /Diazepam 5mg/);

  // Narcotic item + expired license -> blocked
  const blockedExpired = checkNarcoticsSaleLock({
    customer: {
      name: 'Ali Medical',
      company: 'Ali Medical',
      narcoticsLicenseNo: 'NRC-77',
      narcoticsLicenseExpiry: '2026-01-01',
    },
    lineProducts: [narcItem],
    refDateIso: today,
  });
  assert.equal(blockedExpired.allowed, false);
  assert.match(blockedExpired.reason || '', /expired/i);

  // Narcotic item + valid license -> allowed
  const okValid = checkNarcoticsSaleLock({
    customer: {
      name: 'Shifa Hospital',
      company: 'Shifa Hospital',
      narcoticsLicenseNo: 'NRC-999',
      narcoticsLicenseExpiry: '2028-05-20',
    },
    lineProducts: [normalItem, narcItem],
    refDateIso: today,
  });
  assert.equal(okValid.allowed, true);
  assert.equal(okValid.hasNarcoticItems, true);
});
