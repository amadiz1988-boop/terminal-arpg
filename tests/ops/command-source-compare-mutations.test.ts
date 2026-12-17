import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// G8L-211 W-RESULT-b1: in-memory (registerHooks) mutants of the both-period comparison; the exercise must kill each one.
const root = fileURLToPath(new URL('../../', import.meta.url));
const target = new URL('../../ops/ro-stack/command-result-push.mjs', import.meta.url).href;
const exercise = `
import assert from 'node:assert/strict';
import {createCommandResultPush} from './ops/ro-stack/command-result-push.mjs';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
function harness(globalLimit = 4096) {
  const listeners = [], logs = [], settled = [], rows = new Map();
  const broker = {settings: {commandSource: 'both'}, byCharacter: new Map([[7, new Set([{delta: true, closed: false, accountId: 9}])]]),
    publish() {}, relay: {onEvent: (listener) => listeners.push(listener)}};
  let now = 1e6;
  const push = createCommandResultPush({broker, clock: () => now, ttlMs: 1000, globalLimit, log: (line) => logs.push(line),
    onSettled: (row) => settled.push(row.commandId),
    sql: async (text) => [...text.matchAll(/'([0-9a-f-]{36})'/g)].map((m) => rows.get(m[1])).filter(Boolean).join('\\n')});
  const native = (n, status, reasonCode = null) => listeners.forEach((listener) =>
    listener({type: 'command', cid: 7, command: {commandId: id(n), charId: 7, action: 'start_farm', status, reasonCode}}));
  const web = async (n, status) => {
    push.register(7, id(n), 'start_farm');
    rows.set(id(n), [id(n), 7, 'start_farm', 3, status, '', '', '', '', 5, ''].join('\\t'));
    await push.readView({accountId: 9}, 7, id(n)); // PK-W4: the Web side is its GET read, not a wake read
  };
  return {push, logs, settled, native, web, sweep() { now += 1000; push.has(7, id(999)); }};
}
{ const h = harness(); h.native(1, 'CONFIRMED');
  assert.deepEqual(h.settled, [id(1)], 'native frame settles'); }
{ const h = harness(); await h.web(1, 'CONFIRMED'); h.native(1, 'REJECTED', 'FARM_MAP_LOCKED');
  assert.equal(h.push.metrics.sourceMismatch, 1, 'mismatch counted');
  assert.equal(h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_MISMATCH')).length, 1, 'mismatch logged'); }
{ const h = harness(2); for (const n of [1, 2, 3]) h.native(n, 'CONFIRMED');
  assert.equal(h.push.metrics.sourceRejected, 1, 'table capped'); }
{ const h = harness(); await h.web(1, 'REJECTED'); h.native(1, 'REJECTED', 'FARM_MAP_LOCKED');
  assert.equal(h.push.metrics.sourceMismatch, 1, 'reason mismatch counted');
  assert.equal(h.logs.filter((line) => line.startsWith('COMMAND_SOURCE_MISMATCH')).length, 1, 'reason mismatch logged'); }
{ const h = harness(); await h.web(1, 'CONFIRMED'); await h.web(1, 'REJECTED'); h.native(1, 'CONFIRMED');
  assert.deepEqual([h.push.metrics.sourceMatched, h.push.metrics.sourceMismatch], [1, 0], 'first value of a side wins'); }
{ const h = harness(); h.push.publishAbandoned({commandId: id(1), charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED', confirmedAt: 1e6});
  h.push.has(7, id(2)); h.sweep();
  assert.equal(h.push.metrics.webOnly, 0, 'tombstone is not WEB_ONLY');
  assert.deepEqual(h.settled, [id(1)], 'tombstone still settles'); }
`;

const cases = [
  {name: 'control', from: '', to: '', expected: ''},
  {name: 'no comparison', from: 'if (!web || !native) return entry;', to: 'return entry;', expected: 'mismatch counted'},
  {name: 'no cap', from: 'if (sources.size >= globalLimit) { metrics.sourceRejected += 1; return null; }', to: '', expected: 'table capped'},
  {name: 'native frame skips onSettled', from: "settledOnce(command, 'native');", to: "observe('native', command);", expected: 'native frame settles'},
  {name: 'status-only comparison', from: 'web.status === native.status && web.reasonCode === native.reasonCode', to: 'web.status === native.status', expected: 'reason mismatch counted'},
  {name: 'last value of a side wins', from: 'if (entry[side]) return entry;', to: '', expected: 'first value of a side wins'},
  {name: 'tombstone compared as WEB_ONLY', from: '!comparing() || isAbandonTombstone(command)', to: '!comparing()', expected: 'tombstone is not WEB_ONLY'},
];
for (const mutation of cases) it('W-RESULT-b1 reverse mutation: ' + mutation.name, () => {
  if (mutation.from) expect(readFileSync(fileURLToPath(target), 'utf8').split(mutation.from)).toHaveLength(2);
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){
    const result=next(url,context);return url===${JSON.stringify(target)}?{...result,
    source:String(result.source).replace(${JSON.stringify(mutation.from)},${JSON.stringify(mutation.to)})}:result;}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512',
    '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
    '--input-type=module', '-e', exercise], {cwd: root, encoding: 'utf8', timeout: 15_000, windowsHide: true});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  expect(child.error).toBeUndefined();
  expect(output).not.toMatch(/SyntaxError|ReferenceError|TypeError/);
  expect(child.status, output).toBe(mutation.from ? 1 : 0);
  if (mutation.from) {expect(output).toContain('AssertionError'); expect(output).toContain(mutation.expected);}
}, 20_000);
