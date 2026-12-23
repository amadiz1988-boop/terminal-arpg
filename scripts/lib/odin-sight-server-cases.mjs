// G8L-211 S11-A (M36): what the real queueOwnershipCommand does with an odin_eye or odin_strike body, and which sight traces the real observatory takes.
// Imported by the wiring test; run alone (`node odin-sight-server-cases.mjs`) under a mutated source by the mutation test. Exit 1 = a case failed.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {COMMAND_TABLE, ownershipActionsFrom} from '../../ops/ro-stack/command-table.mjs';
import {createPlayerWebObservatory} from '../../ops/ro-stack/web-experience/player-web-observatory.mjs';
import {entryFactoryFor} from '../g211-tt/entries.mjs';
import {createMemoryDb} from './g211-tt/memory-db.mjs';
import {createFakeNative, concretePath} from './g211-tt/runner.mjs';

const row = COMMAND_TABLE.find(item => item.id === 'sight.eye');
const ACCOUNT = {accountId: 3, characterId: 9, sessionHash: 'x'};
const MAX_TOKEN = 'a'.repeat(128);

async function submit(extra) {
  const db = createMemoryDb(), native = createFakeNative(), sqls = [];
  const original = db.sql;
  db.sql = text => { sqls.push(text); return original.call(db, text); };
  const entry = entryFactoryFor(row)({db, native});
  const body = {action: 'odin_eye', commandId: randomUUID(), ...extra};
  const reply = await entry.submit({account: ACCOUNT, method: row.method, path: concretePath(row.path, 9), body});
  const insert = sqls.find(text => /^INSERT IGNORE INTO persistent_agent_command/.test(text)) ?? null;
  return {status: reply.status, code: reply.data?.code ?? null,
    payload: insert ? new RegExp(`'${body.action}','((?:[^']|'')*)'`).exec(insert)?.[1] ?? null : null,
    expected: insert ? /',(\d+),'[A-Z_]+',/.exec(insert)?.[1] ?? null : null};
}
const invalid = extra => async () => {
  const reply = await submit(extra);
  assert.equal(reply.status, 422);
  assert.equal(reply.code, 'invalid_payload');
  assert.equal(reply.payload, null, 'nothing is written');
};
const accepted = (extra, payload) => async () => {
  const reply = await submit(extra);
  assert.ok(reply.status >= 200 && reply.status < 300, `status ${reply.status} ${reply.code}`);
  assert.deepEqual(JSON.parse(reply.payload), payload, 'exactly the strict payload of persistent_agent_commands.json');
  assert.equal(reply.expected, '0', 'a view switch compares no revision');
};
export const SERVER_CASES = [
  ['on missing', invalid({viewerToken: 't'})],
  ['on not a boolean', invalid({on: 'true', viewerToken: 't'})],
  ['token missing', invalid({on: true})],
  ['token not a string', invalid({on: true, viewerToken: 7})],
  ['token empty', invalid({on: true, viewerToken: ''})],
  ['token 129 characters', invalid({on: true, viewerToken: MAX_TOKEN + 'a'})],
  ['on true', accepted({on: true, viewerToken: 'page.a'}, {on: true, viewerToken: 'page.a'})],
  ['on false', accepted({on: false, viewerToken: 'page.a'}, {on: false, viewerToken: 'page.a'})],
  ['token 128 characters', accepted({on: true, viewerToken: MAX_TOKEN}, {on: true, viewerToken: MAX_TOKEN})],
  ['unknown fields never reach Native', accepted({on: true, viewerToken: 'page.a', sneak: 1, expectedRevision: 5}, {on: true, viewerToken: 'page.a'})],
  ['the generic route admits odin_eye', async () => {
    assert.ok(ownershipActionsFrom({AUCTION_ACTIONS: {}, CHAT_ACTIONS: [], VOICE_ACTION: 'social_voice'}).includes('odin_eye'));
  }],
  // 諸神黃昏斷界 (Native process_odin_strike)
  ...['std', 'slow', 'short'].map(tempo => [`strike ${tempo}`, accepted({action: 'odin_strike', tempo, viewerToken: 'page.a'}, {viewerToken: 'page.a', tempo})]),
  ['strike: unknown fields never reach Native', accepted({action: 'odin_strike', tempo: 'std', viewerToken: 'page.a', on: true, damage: 9, expectedRevision: 5}, {viewerToken: 'page.a', tempo: 'std'})],
  ['strike: no such version', invalid({action: 'odin_strike', tempo: 'fast', viewerToken: 'page.a'})],
  ['strike: version missing', invalid({action: 'odin_strike', on: true, viewerToken: 'page.a'})],
  ['strike: token missing', invalid({action: 'odin_strike', tempo: 'std'})],
  ['strike: token 129 characters', invalid({action: 'odin_strike', tempo: 'std', viewerToken: MAX_TOKEN + 'a'})],
  ['strike: the same command sent again is stored once and answered with the first', async () => {
    const db = createMemoryDb(), entry = entryFactoryFor(row)({db, native: createFakeNative()});
    const body = {action: 'odin_strike', commandId: randomUUID(), tempo: 'std', viewerToken: 'page.a'};
    const send = () => entry.submit({account: ACCOUNT, method: row.method, path: concretePath(row.path, 9), body});
    const [first, again] = [await send(), await send()];
    assert.deepEqual([first.status, again.status, db.rows.size], [202, 202, 1]);
    assert.equal(again.data.commandId, body.commandId);
  }],
  ['the generic route admits odin_strike', async () => {
    assert.ok(ownershipActionsFrom({AUCTION_ACTIONS: {}, CHAT_ACTIONS: [], VOICE_ACTION: 'social_voice'}).includes('odin_strike'));
  }],
  // 金色波利 (Native process_odin_gold): which one, and nothing a page says about tokens
  ['gold: which one', accepted({action: 'odin_gold', id: 7, expectedRevision: 0}, {id: 7})],
  ['gold: the highest number', accepted({action: 'odin_gold', id: 0x7fffffff, expectedRevision: 0}, {id: 0x7fffffff})],
  ['gold: a page cannot name how many tokens', accepted({action: 'odin_gold', id: 7, tokens: 100, wallet: 9999, viewerToken: 'page.a', expectedRevision: 0}, {id: 7})],
  ...[undefined, null, 0, -1, 1.5, '7', true, 0x80000000].map(id => [`gold: id ${JSON.stringify(id)}`, invalid({action: 'odin_gold', id, expectedRevision: 0})]),
  ['gold: the same command sent again is stored once and answered with the first', async () => {
    const db = createMemoryDb(), entry = entryFactoryFor(row)({db, native: createFakeNative()});
    const body = {action: 'odin_gold', commandId: randomUUID(), id: 7, expectedRevision: 0};
    const send = () => entry.submit({account: ACCOUNT, method: row.method, path: concretePath(row.path, 9), body});
    const [first, again] = [await send(), await send()];
    assert.deepEqual([first.status, again.status, db.rows.size], [202, 202, 1]);
    assert.equal(again.data.commandId, body.commandId);
  }],
  ['the generic route admits odin_gold', async () => {
    assert.ok(ownershipActionsFrom({AUCTION_ACTIONS: {}, CHAT_ACTIONS: [], VOICE_ACTION: 'social_voice'}).includes('odin_gold'));
  }],
  ...['hold_dropped', 'hold_oversize', 'hold_expired', 'link_load_failed', 'request_gave_up'].map(metric => [`the observatory takes ODIN_SIGHT/${metric}`, async () => {
    const result = createPlayerWebObservatory({}).ingest({kind: 'WEB_OBSERVABILITY', timestamp: Date.now(), sessionId: 's1', correlationId: 'c1', route: '/', domain: 'ODIN_SIGHT', metric, value: 1, unit: 'count', visibility: 'visible', context: {held: 3}});
    assert.equal(result.ok, true, result.error);
  }]),
];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0;
  for (const [name, run] of SERVER_CASES) {
    try { await run(); } catch (error) { failures += 1; console.log(`FAIL | ${name} | ${String(error.message).split('\n')[0]}`); }
  }
  process.exit(failures ? 1 : 0);
}
