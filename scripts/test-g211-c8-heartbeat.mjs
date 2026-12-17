// G8L-211 C-8: the state stream heartbeat must land inside the 15 s window (window itself unchanged).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { playerPageSource } from './lib/player-page-source.mjs';
const src = readFileSync(new URL('../ops/ro-stack/state-sse.mjs', import.meta.url), 'utf8');
const ms = Number(src.match(/heartbeatMs = ([\d_]+),/)[1].replaceAll('_', ''));
assert.ok(ms <= 10_000, `heartbeatMs ${ms} must leave margin under 15000`);
const app = playerPageSource();
assert.match(app, /const stateStreamHeartbeatMs = 15_000;/, 'client window unchanged');
console.log('PASS test-g211-c8-heartbeat', ms);