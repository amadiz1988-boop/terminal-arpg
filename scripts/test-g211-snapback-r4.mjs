// G8L-211 snapback r4: Native send time vs relay receive time, client position watermark.
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import { freshestPosition } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const context = { setTimeout, clearTimeout };
context.globalThis = context;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});

test('a delayed Native full remains authoritative over a newer API body timestamp', () => {
  const T = 1_800_000_000_000;
  let now = T + 2500;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now });
  const live = createLiveProjection({ relay, clock: () => now });
  transport.up(true);
  relay.subscribe(7, 'tok-1-aaaaaa');
  transport.emit({ ...full(1, { map: 'field', x: 97, y: 174 }), ts: T + 1500 });
  const body = { character: { charId: 7, x: 120, y: 180 }, derived: { map: 'field', playerX: 120, playerY: 180, updatedAt: T + 2000 } };
  const picked = freshestPosition(live.mirror(7), body);
  assert.deepEqual([picked.f.x, picked.f.y, picked.pt], [97, 174, T + 1500], 'body timestamps never confer Native position authority');
});
// PK-W4: 'identified wake received while an unchanged read is in flight keeps a fast reload' removed: the result-wake /api/state
// read it timed is retired (the Native delta/command frame is the update; see scripts/test-pk-w4-no-wake-reread.mjs).
