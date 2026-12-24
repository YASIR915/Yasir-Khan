import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSafeStockDeltaMerge,
  formatOfflineProvisionalInvoiceNumber,
  isOfflineProvisionalNumber,
  pruneAndListMenuPeers,
} from './multiUserSafetyEngine';

describe('multiUserSafetyEngine', () => {
  it('generates distinct device-scoped provisional offline invoice numbers', () => {
    const devA = formatOfflineProvisionalInvoiceNumber('7f3a', 2026, 1);
    const devB = formatOfflineProvisionalInvoiceNumber('b209', 2026, 1);

    assert.equal(devA, 'OFF-7F3A26-0001');
    assert.equal(devB, 'OFF-B20926-0001');
    assert.notEqual(devA, devB);
    assert.equal(isOfflineProvisionalNumber(devA), true);
    assert.equal(isOfflineProvisionalNumber('INV-2026-0001'), false);
  });

  it('merges concurrent offline stock adjustments using deltas instead of overwriting', () => {
    // Both users saw stock = 100 offline. User A sold/removed 10 (-10).
    // User B already synced (-15), so server stock is now 85.
    const merge = computeSafeStockDeltaMerge({
      serverStock: 85,
      prevLocalStock: 100,
      nextLocalStock: 90,
    });

    assert.equal(merge.delta, -10);
    assert.equal(merge.mergedStock, 75);
    assert.equal(merge.hadConflict, true);
    assert.match(merge.note, /delta -10 -> 75/);

    // Non-conflicting case when server matches offline base
    const clean = computeSafeStockDeltaMerge({
      serverStock: 100,
      prevLocalStock: 100,
      nextLocalStock: 112,
      explicitDelta: 12,
    });
    assert.equal(clean.mergedStock, 112);
    assert.equal(clean.hadConflict, false);

    // Clamps safely at zero
    const clamped = computeSafeStockDeltaMerge({
      serverStock: 5,
      prevLocalStock: 20,
      nextLocalStock: 10,
    });
    assert.equal(clamped.mergedStock, 0);
  });

  it('filters active same-menu peers excluding self and expired heartbeats', () => {
    const now = 100_000;
    const peers = pruneAndListMenuPeers(
      {
        t1: { tabId: 't1', userName: 'Me', menuKey: 'sales', updatedAt: now },
        t2: { tabId: 't2', userName: 'Ali', menuKey: 'sales', updatedAt: now - 5_000 },
        t3: { tabId: 't3', userName: 'Stale', menuKey: 'sales', updatedAt: now - 25_000 },
        t4: { tabId: 't4', userName: 'OtherMenu', menuKey: 'inventory', updatedAt: now - 1_000 },
      },
      'sales',
      't1',
      now
    );

    assert.equal(peers.length, 1);
    assert.equal(peers[0].userName, 'Ali');
  });
});
