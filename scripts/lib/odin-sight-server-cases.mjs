// G8L-211 S11-A (M36): what the real queueOwnershipCommand does with an odin_eye body, and which sight traces the real observatory takes.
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
    payload: insert ? /'odin_eye','((?:[^']|'')*)'/.exec(insert)?.[1] ?? null : null,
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
