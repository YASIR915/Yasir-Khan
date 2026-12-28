import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidBatchNo,
  parseExpiryDate,
  parseAndValidateBatchExp,
  validateBatchAndExpiry,
  checkStockBatchExpiryLines,
  assertValidBatchExpiryLines,
  formatBatchExpLabel,
} from './batchExpiryGuard.ts';

const REF_DATE = new Date(2026, 11, 28); // 2026-12-28

test('rejects blank, NIL, N/A, 0, and placeholder batch numbers', () => {
  const bad = [
    '',
    '   ',
    '0',
    '00',
    '000',
    '0000',
    '-',
    '--',
    'NIL',
    'nil',
    'N/A',
    'NA',
    'N / A',
    'NONE',
    'null',
    'DEFAULT',
    'PENDING',
    'TBD',
    'XXX',
    'NO BATCH',
    '0-0',
    '00/00',
  ];
  for (const val of bad) {
    assert.equal(isValidBatchNo(val), false, `Expected "${val}" to be rejected`);
  }
});

test('accepts genuine pharmaceutical batch numbers', () => {
  const good = ['B-102', '2026A', 'L2409', 'ST-44', 'PK26018', 'A1', '0123X', '7742'];
  for (const val of good) {
    assert.equal(isValidBatchNo(val), true, `Expected "${val}" to be accepted`);
  }
});

test('parses valid expiry formats and rejects invalid or placeholder expiries', () => {
  assert.equal(parseExpiryDate('2027-08', REF_DATE).valid, true);
  assert.equal(parseExpiryDate('2027-08-31', REF_DATE).formatted, '2027-08-31');
  assert.equal(parseExpiryDate('08/2027', REF_DATE).formatted, '2027-08');
  assert.equal(parseExpiryDate('08-27', REF_DATE).formatted, '2027-08');
  assert.equal(parseExpiryDate('Aug-27', REF_DATE).formatted, '2027-08');
  assert.equal(parseExpiryDate('Sep 2028', REF_DATE).formatted, '2028-09');
  assert.equal(parseExpiryDate('31/12/2027', REF_DATE).formatted, '2027-12-31');

  for (const bad of ['', '0', '00', 'NIL', 'N/A', 'NONE', '-', '2027-13', '13/2027', '1999-01', 'abc']) {
    assert.equal(parseExpiryDate(bad, REF_DATE).valid, false, `Expected expiry "${bad}" to be invalid`);
  }
});

test('detects expired and near-expiry batches accurately', () => {
  const expired = parseExpiryDate('2026-11', REF_DATE);
  assert.equal(expired.valid, true);
  assert.equal(expired.isExpired, true);

  const near = parseExpiryDate('2027-02', REF_DATE);
  assert.equal(near.valid, true);
  assert.equal(near.isExpired, false);
  assert.equal(near.isNearExpiry, true);

  const fresh = parseExpiryDate('2028-06', REF_DATE);
  assert.equal(fresh.valid, true);
  assert.equal(fresh.isExpired, false);
  assert.equal(fresh.isNearExpiry, false);

  const blocked = validateBatchAndExpiry('B-102', '2026-10', {
    referenceDate: REF_DATE,
    blockExpired: true,
  });
  assert.equal(blocked.valid, false);
  assert.match(blocked.error || '', /EXPIRED/i);
});

test('parses combined batchExp strings without breaking MM/YYYY slashes', () => {
  const ok1 = parseAndValidateBatchExp('B-102 · 08/2027', REF_DATE);
  assert.equal(ok1.valid, true);
  assert.equal(ok1.batchNo, 'B-102');
  assert.equal(ok1.expiryRaw, '2027-08');

  const ok2 = parseAndValidateBatchExp('L2409 (Aug-27)', REF_DATE);
  assert.equal(ok2.valid, true);
  assert.equal(ok2.batchNo, 'L2409');
  assert.equal(ok2.expiryRaw, '2027-08');

  const ok3 = parseAndValidateBatchExp('ST-44 / 2027-11-30', REF_DATE);
  assert.equal(ok3.valid, true);
  assert.equal(ok3.batchNo, 'ST-44');
  assert.equal(ok3.expiryRaw, '2027-11-30');

  // Matches batchLock.ts formatBatchExp() output: "DP5-002 09/27"
  const ok4 = parseAndValidateBatchExp('DP5-002 09/27', REF_DATE);
  assert.equal(ok4.valid, true);
  assert.equal(ok4.batchNo, 'DP5-002');
  assert.equal(ok4.expiryRaw, '2027-09');

  const ok5 = parseAndValidateBatchExp('B12-03 08/27', REF_DATE);
  assert.equal(ok5.valid, true);
  assert.equal(ok5.batchNo, 'B12-03');
  assert.equal(ok5.expiryRaw, '2027-08');

  const ok6 = parseAndValidateBatchExp('L24-09 / 11/2028', REF_DATE);
  assert.equal(ok6.valid, true);
  assert.equal(ok6.batchNo, 'L24-09');
  assert.equal(ok6.expiryRaw, '2028-11');

  const ok7 = parseAndValidateBatchExp('ST-10-22 2027-05', REF_DATE);
  assert.equal(ok7.valid, true);
  assert.equal(ok7.batchNo, 'ST-10-22');
  assert.equal(ok7.expiryRaw, '2027-05');

  assert.equal(parseAndValidateBatchExp('B-102', REF_DATE).valid, false);
  assert.equal(parseAndValidateBatchExp('0 · 08/2027', REF_DATE).valid, false);
  assert.equal(parseAndValidateBatchExp('NIL · 08/2027', REF_DATE).valid, false);
  assert.equal(parseAndValidateBatchExp('B-102 · NIL', REF_DATE).valid, false);
  assert.equal(parseAndValidateBatchExp('0', REF_DATE).valid, false);
  assert.equal(parseAndValidateBatchExp('NIL 09/27', REF_DATE).valid, false);
});

test('checkStockBatchExpiryLines and assertValidBatchExpiryLines block bad stock lines', () => {
  const res = checkStockBatchExpiryLines(
    'SALES_INVOICE',
    [
      { itemName: 'Panadol 500mg', batchExp: 'B-102 · 08/2027', qty: 10 },
      { itemName: 'Amoxil 250mg', batchExp: 'NIL', qty: 5 },
      { itemName: 'Zero Qty Item', batchExp: '', qty: 0 },
    ],
    { referenceDate: REF_DATE, skipZeroQty: true },
  );
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0].itemName, /Amoxil/);

  assert.throws(
    () =>
      assertValidBatchExpiryLines(
        'PURCHASE',
        [{ itemName: 'Calpol Syrup', batchNo: '0', expiryDate: '2027-08' }],
        { referenceDate: REF_DATE },
      ),
    /Purchase \/ GRN block/,
  );

  assert.equal(formatBatchExpLabel('B-102', '08/2027'), 'B-102 · 2027-08');
});
