import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPortalWritable,
  getPortalReadOnlyMode,
  isBlockedByPortalReadOnly,
  isModuleAllowedInPortalMode,
  PORTAL_READ_ONLY_MESSAGE,
  resolveInitialPortalReadOnly,
  setPortalReadOnlyMode,
} from './devotechPortalMode.ts';

test('setPortalReadOnlyMode and assertPortalWritable enforce lock cleanly', () => {
  setPortalReadOnlyMode(false);
  assert.equal(getPortalReadOnlyMode(), false);
  assert.doesNotThrow(() => assertPortalWritable('New Invoice'));

  setPortalReadOnlyMode(true);
  assert.equal(getPortalReadOnlyMode(), true);
  assert.throws(
    () => assertPortalWritable('New Invoice'),
    (err: unknown) => err instanceof Error && err.message.includes('New Invoice') && err.message.includes(PORTAL_READ_ONLY_MESSAGE)
  );

  // Reset to false after test
  setPortalReadOnlyMode(false);
});

test('resolveInitialPortalReadOnly honors explicit server flag over snapshot default', () => {
  assert.equal(resolveInitialPortalReadOnly(true, false), true);
  assert.equal(resolveInitialPortalReadOnly(false, true), false);
  assert.equal(resolveInitialPortalReadOnly(undefined, true), true);
});

test('isBlockedByPortalReadOnly blocks operational entry routes and allows reads/sync/import/auth/portal toggle', () => {
  // Blocked operational mutations
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/mutate'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/recovery-requests'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/recovery-requests/req_1/review'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/workplace-attendance/check-in'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/workplace-attendance/check-out'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/workplace-attendance/att_1/review'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/invoice-discounts'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/invoice-discounts/inv_1/status'), true);
  assert.equal(isBlockedByPortalReadOnly('DELETE', '/api/erp/invoice-discounts/inv_1'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/credit-policy/clear-ledger'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/warehouse-receipts'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/field-recoveries'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/field-recoveries/fr_1/decision'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/returns/create-batch'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/returns/summary-approve'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/ccv/action'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/salesman-portal-booking'), true);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/salesman-portal-return'), true);

  // Allowed reads, reports, auth, Devotech SQL sync, backups, settings, portal toggle
  assert.equal(isBlockedByPortalReadOnly('GET', '/api/erp/workspace'), false);
  assert.equal(isBlockedByPortalReadOnly('GET', '/api/erp/workspace-gz'), false);
  assert.equal(isBlockedByPortalReadOnly('GET', '/api/erp/devotech-status'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/sync'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/sync-gzip'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/portal-mode'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/backup'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/auth/login'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/automail/send'), false);
  assert.equal(isBlockedByPortalReadOnly('POST', '/api/erp/repo-sync/create-pr'), false);
  assert.equal(isBlockedByPortalReadOnly('PUT', '/api/erp/credit-policy'), false);
});

test('isModuleAllowedInPortalMode allows reporting/tracking/import and blocks invoicing/cash entry modules', () => {
  // Allowed reporting, tracking, import
  assert.equal(isModuleAllowedInPortalMode('devotech_reports'), true);
  assert.equal(isModuleAllowedInPortalMode('devotech_import'), true);
  assert.equal(isModuleAllowedInPortalMode('party_ledger'), true);
  assert.equal(isModuleAllowedInPortalMode('deep_accounting'), true);
  assert.equal(isModuleAllowedInPortalMode('sales_drops'), true);
  assert.equal(isModuleAllowedInPortalMode('short_expiry'), true);
  assert.equal(isModuleAllowedInPortalMode('recovery_reports'), true);
  assert.equal(isModuleAllowedInPortalMode('tracking'), true);
  assert.equal(isModuleAllowedInPortalMode('backup'), true);

  // Blocked entry / operational modules
  assert.equal(isModuleAllowedInPortalMode('sales'), false);
  assert.equal(isModuleAllowedInPortalMode('cashbook'), false);
  assert.equal(isModuleAllowedInPortalMode('cash_receipt'), false);
  assert.equal(isModuleAllowedInPortalMode('invoice_receipt'), false);
  assert.equal(isModuleAllowedInPortalMode('payment_out'), false);
  assert.equal(isModuleAllowedInPortalMode('procurement'), false);
  assert.equal(isModuleAllowedInPortalMode('ccv_new'), false);
  assert.equal(isModuleAllowedInPortalMode('returns_hub'), false);
  assert.equal(isModuleAllowedInPortalMode('dashboard'), false);
});
