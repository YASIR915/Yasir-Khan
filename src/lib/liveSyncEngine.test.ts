import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLiveSyncEvent,
  parseSseChunk,
  shouldApplyLiveEvent,
} from './liveSyncEngine.ts';

describe('liveSyncEngine', () => {
  it('parses SSE frames split across TCP chunks and ignores keepalive comments', () => {
    const part1 = ': keepalive\n\nevent: erp_change\ndata: {"id":"e1","module":"sales",';
    const res1 = parseSseChunk(part1);
    assert.equal(res1.events.length, 0);
    assert.ok(res1.remainder.includes('e1'));

    const part2 =
      res1.remainder +
      '"action":"invoice.create","serverSeq":4,"ts":"2026-12-24T06:00:00Z"}\n\n' +
      'event: connected\ndata: {"serverSeq":4}\n\n';
    const res2 = parseSseChunk(part2);
    assert.equal(res2.events.length, 1);
    assert.equal(res2.events[0].id, 'e1');
    assert.equal(res2.events[0].module, 'sales');
    assert.equal(res2.events[0].serverSeq, 4);
    assert.equal(res2.remainder, '');
  });

  it('deduplicates replayed events and skips self-echo from same tab', () => {
    const seen = new Set<string>();
    const selfId = 'tab_abc12345';

    const ownEvt = normalizeLiveSyncEvent({
      id: 'e_own',
      module: 'booker',
      action: 'order.create',
      sourceClientId: selfId,
      ts: '2026-12-24T06:00:00Z',
    })!;
    assert.equal(shouldApplyLiveEvent(ownEvt, selfId, seen), false);

    const peerEvt = normalizeLiveSyncEvent({
      id: 'e_peer',
      module: 'booker',
      action: 'order.create',
      sourceClientId: 'tab_other999',
      ts: '2026-12-24T06:00:01Z',
    })!;
    assert.equal(shouldApplyLiveEvent(peerEvt, selfId, seen), true);
    // Replaying exact same event ID is ignored (idempotent)
    assert.equal(shouldApplyLiveEvent(peerEvt, selfId, seen), false);
  });

  it('drops invalid or incomplete event payloads cleanly', () => {
    assert.equal(normalizeLiveSyncEvent(null), null);
    assert.equal(normalizeLiveSyncEvent({ id: 'only_id' }), null);
    const badChunk = 'event: erp_change\ndata: {not-json}\n\n';
    assert.equal(parseSseChunk(badChunk).events.length, 0);
  });
});
