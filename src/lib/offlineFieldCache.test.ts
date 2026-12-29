import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFieldScopeKey,
  enqueueFieldOutbox,
  flushFieldOutbox,
  isLikelyOfflineError,
  listFieldOutboxForScope,
  loadCachedSnapshot,
  loadFieldOutbox,
  saveCachedSnapshot,
  type StorageLike,
} from './offlineFieldCache.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('buildFieldScopeKey isolates roles, users, and selected salesmen', () => {
  const a = buildFieldScopeKey({ role: 'employee', actorName: 'Jahangir Khan', salesmanKey: '' });
  const b = buildFieldScopeKey({ role: 'employee', actorName: 'Ateeq Ahmed', salesmanKey: '' });
  const c = buildFieldScopeKey({ role: 'admin', actorName: 'Admin', salesmanKey: 'rep_1' });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.equal(a, 'employee:jahangir_khan:default');
});

test('saveCachedSnapshot and loadCachedSnapshot round-trip cleanly', () => {
  const storage = createMemoryStorage();
  const ok = saveCachedSnapshot(
    'portal:test',
    { assignedAreas: ['THALL', 'HANGU'], partyCount: 12 },
    storage,
    '2026-12-29T08:00:00.000Z'
  );
  assert.equal(ok, true);
  const loaded = loadCachedSnapshot<{ assignedAreas: string[]; partyCount: number }>('portal:test', storage);
  assert.deepEqual(loaded, {
    cachedAt: '2026-12-29T08:00:00.000Z',
    data: { assignedAreas: ['THALL', 'HANGU'], partyCount: 12 },
  });
});

test('isLikelyOfflineError only treats offline/network errors as queueable', () => {
  assert.equal(isLikelyOfflineError(new Error('HTTP 400'), false), true);
  assert.equal(isLikelyOfflineError(new TypeError('Failed to fetch'), true), true);
  assert.equal(isLikelyOfflineError(new Error('NetworkError when attempting to fetch'), true), true);
  assert.equal(isLikelyOfflineError(new Error('Party is outside your assigned areas'), true), false);
  assert.equal(isLikelyOfflineError(new Error('Batch & Expiry required'), true), false);
});

test('enqueueFieldOutbox deduplicates clientRef and preserves FIFO order', () => {
  const storage = createMemoryStorage();
  const scope = 'employee:jahangir:default';
  const first = enqueueFieldOutbox(
    {
      clientRef: 'bk-1',
      kind: 'salesman_booking',
      scopeKey: scope,
      label: 'Booking Al-Shifa',
      payload: { custCode: 'C1' },
      createdAt: '2026-12-29T08:01:00.000Z',
    },
    storage
  );
  const dup = enqueueFieldOutbox(
    {
      clientRef: 'bk-1',
      kind: 'salesman_booking',
      scopeKey: scope,
      label: 'Booking Al-Shifa',
      payload: { custCode: 'C1' },
      createdAt: '2026-12-29T08:02:00.000Z',
    },
    storage
  );
  enqueueFieldOutbox(
    {
      clientRef: 'rec-1',
      kind: 'salesman_recovery',
      scopeKey: scope,
      label: 'Recovery Al-Shifa',
      payload: { amount: 5000 },
      createdAt: '2026-12-29T08:03:00.000Z',
    },
    storage
  );
  enqueueFieldOutbox(
    {
      clientRef: 'req-other',
      kind: 'booker_recovery_request',
      scopeKey: 'employee:ateeq:default',
      label: 'Recovery Other',
      payload: { amount: 1500 },
      createdAt: '2026-12-29T08:04:00.000Z',
    },
    storage
  );

  assert.equal(first.id, dup.id);
  assert.equal(loadFieldOutbox(storage).length, 3);
  const scoped = listFieldOutboxForScope(scope, undefined, storage);
  assert.deepEqual(
    scoped.map((s) => s.clientRef),
    ['bk-1', 'rec-1']
  );
});

test('flushFieldOutbox syncs, retains retries, drops permanent errors, and respects scope', async () => {
  const storage = createMemoryStorage();
  const scopeA = 'employee:jahangir:default';
  const scopeB = 'employee:ateeq:default';

  enqueueFieldOutbox(
    { clientRef: 'ok-1', kind: 'salesman_booking', scopeKey: scopeA, label: 'OK Booking', payload: {} },
    storage
  );
  enqueueFieldOutbox(
    { clientRef: 'retry-1', kind: 'salesman_recovery', scopeKey: scopeA, label: 'Retry Recovery', payload: {} },
    storage
  );
  enqueueFieldOutbox(
    { clientRef: 'drop-1', kind: 'salesman_return', scopeKey: scopeA, label: 'Bad Return', payload: {} },
    storage
  );
  enqueueFieldOutbox(
    { clientRef: 'other-1', kind: 'salesman_booking', scopeKey: scopeB, label: 'Other User', payload: {} },
    storage
  );

  const summary = await flushFieldOutbox(
    async (entry) => {
      if (entry.clientRef === 'ok-1') return { status: 'synced' };
      if (entry.clientRef === 'drop-1') return { status: 'drop', error: 'Invalid area' };
      return { status: 'retry', error: 'Server unreachable' };
    },
    { scopeKey: scopeA, storage }
  );

  assert.equal(summary.syncedCount, 1);
  assert.equal(summary.droppedCount, 1);
  assert.equal(summary.remainingCount, 2);
  assert.equal(summary.errors.length, 2);
  assert.deepEqual(
    loadFieldOutbox(storage).map((e) => e.clientRef),
    ['retry-1', 'other-1']
  );
});
